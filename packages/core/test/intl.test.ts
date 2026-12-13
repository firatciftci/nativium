import { intlSource } from "@nativium/vite/internal/intl";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { defaultLocale } from "#intl";

const MISSING = [
  "Locale",
  "PluralRules",
  "RelativeTimeFormat",
  "ListFormat",
  "DisplayNames",
  "Segmenter",
  "DurationFormat",
  "supportedValuesOf",
] as const;

type DurationFormat = new (
  locale: string,
  options: { style: string },
) => { format: (duration: Record<string, number>) => string };

function durationFormat(): DurationFormat {
  return Reflect.get(Intl, "DurationFormat") as DurationFormat;
}

function sample(): Array<unknown> {
  return [
    new Intl.Locale("tr-TR").region,
    new Intl.PluralRules("tr").select(1),
    new Intl.RelativeTimeFormat("tr").format(-1, "day"),
    new Intl.ListFormat("tr").format(["a", "b", "c"]),
    new Intl.DisplayNames("tr", { type: "language" }).of("en"),
    [...new Intl.Segmenter("tr", { granularity: "grapheme" }).segment("çğ")]
      .length,
    Intl.supportedValuesOf("currency").includes("TRY"),
    new (durationFormat())("tr", { style: "long" }).format({
      hours: 1,
      minutes: 46,
      seconds: 40,
    }),
    new (durationFormat())("en", { style: "digital" }).format({
      hours: 1,
      minutes: 5,
      seconds: 7,
    }),
    new Intl.NumberFormat("tr")
      .formatToParts(1234.5)
      .map((part) => part.type)
      .join(","),
    (1234.5).toLocaleString("tr"),
  ];
}

const DATE = new Date(Date.UTC(2026, 11, 7, 15, 5, 9));

function deficientOf<T extends object>(
  Native: new (locales?: string, options?: object) => T,
  methods: Array<string>,
): unknown {
  return Object.assign(
    (locales?: string, options?: object): object => {
      const instance = new Native(locales, options);
      return Object.fromEntries(
        methods.map((method) => [
          method,
          (...args: Array<unknown>) =>
            Reflect.apply(
              Reflect.get(instance, method) as (
                ...values: Array<unknown>
              ) => unknown,
              instance,
              args,
            ),
        ]),
      );
    },
    {
      supportedLocalesOf: (locales: Array<string>) =>
        Reflect.apply(
          Reflect.get(Native, "supportedLocalesOf") as (
            values: Array<string>,
          ) => Array<string>,
          Native,
          [locales],
        ),
    },
  );
}

it("takes the device's first language as the default locale, as a browser does", () => {
  expect(defaultLocale("tr-TR")).toBe("tr-TR");
  expect(defaultLocale("fr-fr")).toBe("fr-FR");
  expect(defaultLocale("zh-Hant-TW")).toBe("zh-Hant-TW");
  expect(defaultLocale(undefined)).toBe("en-US");
});

it("installs the missing Intl APIs lazily, with the app's locale data", async () => {
  const expected = sample();
  const saved = new Map(
    [...MISSING, "NumberFormat", "DateTimeFormat"].map((name) => [
      name,
      Object.getOwnPropertyDescriptor(Intl, name),
    ]),
  );
  const toLocaleString = Object.getOwnPropertyDescriptor(
    Number.prototype,
    "toLocaleString",
  );
  const directory = mkdtempSync(path.join(tmpdir(), "sn-intl-"));
  const file = path.join(directory, "intl.mjs");
  writeFileSync(file, await intlSource(["tr"]));
  const deficient = {
    NumberFormat: deficientOf(Intl.NumberFormat, ["format", "resolvedOptions"]),
    DateTimeFormat: deficientOf(Intl.DateTimeFormat, [
      "format",
      "formatToParts",
      "resolvedOptions",
    ]),
  };
  const expectedDefault = new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(DATE);
  const navigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const NativeLocale = Intl.Locale;
  const hostDefault = Symbol.for("@formatjs/intlHostDefaultLocale");
  try {
    for (const name of MISSING) Reflect.deleteProperty(Intl, name);
    for (const [name, value] of Object.entries(deficient))
      Object.defineProperty(Intl, name, {
        value,
        writable: true,
        configurable: true,
      });
    Object.defineProperty(globalThis, "navigator", {
      value: { language: "fr-FR", languages: ["fr-FR", "tr-TR"] },
      configurable: true,
    });
    await import(pathToFileURL(file).href);
    const stubs = new Map(
      [...MISSING, "NumberFormat", "DateTimeFormat"].map((name) => [
        name,
        Object.getOwnPropertyDescriptor(Intl, name)?.value as unknown,
      ]),
    );
    for (const [name, stub] of stubs)
      expect(typeof stub, name).toBe("function");
    Reflect.set(Intl, "Locale", NativeLocale);
    expect(
      new Intl.DateTimeFormat("tr", {
        dateStyle: "long",
        timeZone: "UTC",
      }).format(DATE),
    ).toBe(expectedDefault);
    expect(Intl.ListFormat).toBe(stubs.get("ListFormat"));
    expect(Intl.DateTimeFormat).not.toBe(stubs.get("DateTimeFormat"));
    expect((1234.5).toLocaleString("tr")).toBe(expected.at(-1));
    expect(Intl.NumberFormat).not.toBe(deficient.NumberFormat);
    expect(sample()).toEqual(expected);
    expect(Intl.Locale).toBe(NativeLocale);
    expect(Intl.ListFormat).not.toBe(stubs.get("ListFormat"));
    expect(new Intl.PluralRules().resolvedOptions().locale).toBe("fr-FR");
    expect(new Intl.PluralRules().select(1.5)).toBe("one");
    expect(
      new Intl.DateTimeFormat(undefined, {
        dateStyle: "long",
        timeZone: "UTC",
      }).format(DATE),
    ).toBe(expectedDefault);
  } finally {
    Reflect.deleteProperty(Intl, hostDefault);
    if (navigator == null) Reflect.deleteProperty(globalThis, "navigator");
    else Reflect.defineProperty(globalThis, "navigator", navigator);
    for (const [name, descriptor] of saved)
      if (descriptor == null) Reflect.deleteProperty(Intl, name);
      else Reflect.defineProperty(Intl, name, descriptor);
    if (toLocaleString != null)
      Reflect.defineProperty(
        Number.prototype,
        "toLocaleString",
        toLocaleString,
      );
    rmSync(directory, { recursive: true, force: true });
  }
}, 60_000);
