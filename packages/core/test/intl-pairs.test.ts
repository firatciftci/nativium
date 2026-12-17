import { INTL_MODULE, intlPolyfills } from "@nativium/vite/internal/intl";
import { createRequire } from "node:module";
import { createContext, runInContext, runInNewContext, Script } from "node:vm";
import { build } from "vite";
import { expect, it } from "vitest";
import { workerRuntime } from "#script-build";
import { iosHost } from "./intl-host.ts";

const ENTRY = "\0nativium:intl-pairs";

const POLYFILLED = [
  "Locale",
  "PluralRules",
  "NumberFormat",
  "DateTimeFormat",
  "RelativeTimeFormat",
  "ListFormat",
  "DisplayNames",
  "Segmenter",
  "DurationFormat",
  "supportedValuesOf",
];

const PROBES: Record<string, string> = {
  Locale: `new Intl.Locale("ar-EG").maximize().toString()`,
  PluralRules: `new Intl.PluralRules("ar-EG").select(3)`,
  NumberFormat: `new Intl.NumberFormat("ar-EG").format(1234.5)`,
  DateTimeFormat: `new Intl.DateTimeFormat("ar-EG", { timeZone: "UTC", dateStyle: "long", timeStyle: "short" }).format(0)`,
  RelativeTimeFormat: `new Intl.RelativeTimeFormat("ar-EG").format(-3, "day")`,
  ListFormat: `new Intl.ListFormat("ar-EG").format(["a", "b", "c"])`,
  DisplayNames: `new Intl.DisplayNames("ar-EG", { type: "region" }).of("JP")`,
  Segmenter: `[...new Intl.Segmenter("ar-EG", { granularity: "word" }).segment("a b")].length`,
  DurationFormat: `new Intl.DurationFormat("ar-EG", { style: "long" }).format({ hours: 2, minutes: 5 })`,
  supportedValuesOf: `Intl.supportedValuesOf("calendar").length`,
  Collator: `new Intl.Collator("ar-EG").compare("a", "b")`,
  localeCompare: `"a".localeCompare("b", "ar-EG")`,
  "Number#toLocaleString": `(1234.5).toLocaleString("ar-EG")`,
  "Date#toLocaleString": `new Date(0).toLocaleString("ar-EG", { timeZone: "UTC" })`,
  "Date#toLocaleDateString": `new Date(0).toLocaleDateString("ar-EG", { timeZone: "UTC", month: "long" })`,
};

const ICU_LOCALES =
  "und ak ar ar-EG ba cv cy de de-DE en en-GB en-US fr fr-CA he ja ja-JP pt pt-PT ru ru-RU zh zh-Hans zh-Hans-CN".split(
    " ",
  );

type Bundle = { main: Script; lazy: Script; host: Record<string, unknown> };

type Call = (kind: string, tag: string, request: string) => string;

const COLLATOR = JSON.stringify({
  id: 1,
  collation: "default",
  tagged: "",
  caseFirst: "false",
  ignorePunctuation: false,
});

function icuData(call: Call): Call {
  return (kind, tag, request) => {
    if (kind === "collatorLocales") return JSON.stringify(["ar", "en", "he"]);
    if (kind === "locales") return JSON.stringify(ICU_LOCALES);
    if (kind === "collator") return COLLATOR;
    if (kind === "collationKey") return request;
    return call(kind, tag, request);
  };
}

async function deviceBundle(): Promise<Bundle> {
  const output = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "nativium:intl-pairs",
        resolveId: (id) => (id === ENTRY ? id : null),
        load: (id) =>
          id === ENTRY ? `import ${JSON.stringify(INTL_MODULE)};` : null,
      },
      intlPolyfills({ locales: ["en"] }),
    ],
    build: {
      write: false,
      minify: false,
      rolldownOptions: {
        input: ENTRY,
        output: { format: "iife", strict: true, codeSplitting: false },
      },
    },
  });
  const results = Array.isArray(output) ? output : [output];
  let main: string | undefined;
  let lazy: string | undefined;
  for (const result of results)
    if ("output" in result)
      for (const file of result.output)
        if (file.type === "chunk") main = file.code;
        else if (file.fileName === "intl.js") lazy = String(file.source);
  if (main == null || lazy == null)
    throw new Error("the device bundle did not build");
  return { main: new Script(main), lazy: new Script(lazy), host: iosHost() };
}

const WORKER_URL = "https://localhost/assets/worker.js";

function runtime(
  bundle: Bundle,
  platform: string,
  worker?: Script,
): (code: string) => string {
  const context = createContext(
    worker == null
      ? { URL, location: { href: "https://localhost/" } }
      : { TextEncoder, TextDecoder },
  );
  runInContext(
    `for (const name of ${JSON.stringify(POLYFILLED)}) delete Intl[name];`,
    context,
  );
  const call = bundle.host.intlData as Call;
  const intlData = icuData(call);
  const hasLoaded = (url: string): boolean => {
    if (url === WORKER_URL) return true;
    if (url !== "https://localhost/intl.js") return false;
    bundle.lazy.runInContext(context);
    return true;
  };
  if (worker == null) {
    Reflect.set(context, "__nativium", {
      ...bundle.host,
      platform,
      intlData,
      load: hasLoaded,
    });
    bundle.main.runInContext(context);
  } else {
    Reflect.set(context, "__nativium", {
      intlData,
      load: hasLoaded,
      portChannel: () => [2, 3],
      portStart: () => {},
      worker: JSON.stringify({
        url: WORKER_URL,
        name: "",
        type: "classic",
        runtime: "https://localhost/__nativium/worker-runtime.js",
        port: 1,
        languages: bundle.host.languages,
        intl: true,
        identity: null,
        platform,
      }),
    });
    worker.runInContext(context);
  }
  return (code) =>
    runInContext(
      `(() => { try { return String(${code}); } catch (error) { return "error " + error.message; } })()`,
      context,
    ) as string;
}

const bundle = deviceBundle();
const worker = (async () => new Script(await workerRuntime()))();

it.each(["ios", "android"])(
  "gives every Intl API on %s the same answer whichever API a fresh runtime used first",
  async (platform) => {
    const fresh = runtime.bind(null, await bundle, platform);
    const names = Object.keys(PROBES);
    const probe = (run: (code: string) => string, name: string): string =>
      `${name}: ${run(PROBES[name] ?? "")}`;
    const alone = names.map((name) => probe(fresh(), name));
    expect(alone.filter((line) => line.includes(": error "))).toEqual([]);
    const ordered = names.flatMap((first) =>
      names
        .filter((second) => second !== first)
        .map((second) => [first, second]),
    );
    const after: Array<string> = [];
    const expected: Array<string> = [];
    for (const [first = "", second = ""] of ordered) {
      const run = fresh();
      after.push(`${probe(run, first)} | ${probe(run, second)}`);
      expected.push(
        `${alone[names.indexOf(first)]} | ${alone[names.indexOf(second)]}`,
      );
    }
    expect(after).toEqual(expected);
    expect(
      fresh()(
        `new Intl.DateTimeFormat("zh-u-nu-hanidec", { timeZone: "UTC", dateStyle: "long" }).format(Date.UTC(2026, 1, 20))`,
      ),
    ).toBe("二〇二六年二月二〇日");
    expect(fresh()(`Intl.supportedValuesOf("timeZone").join()`)).toBe(
      [
        ...Intl.supportedValuesOf("timeZone"),
        ...(platform === "ios" ? ["UTC"] : []),
      ].join(","),
    );
    expect(
      fresh()(
        `new Intl.DateTimeFormat("ja-JP-u-ca-japanese", { timeZone: "UTC", dateStyle: "long" }).formatToParts(Date.UTC(2019, 4, 1)).map((part) => part.value).join("|")`,
      ),
    ).toContain("元|年");
  },
  120_000,
);

it.each(["ios", "android"])(
  "gives every Intl API in a worker on %s the window's answer",
  async (platform) => {
    const window = runtime(await bundle, platform);
    const scope = runtime(await bundle, platform, await worker);
    const probes = [
      ...Object.values(PROBES),
      `new Intl.DateTimeFormat().resolvedOptions().locale`,
      `new Intl.DateTimeFormat("ja-JP-u-ca-japanese", { timeZone: "UTC", dateStyle: "long" }).format(Date.UTC(2019, 4, 1))`,
      `Intl.supportedValuesOf("timeZone").length`,
    ];
    expect(probes.map((probe) => scope(probe))).toEqual(
      probes.map((probe) => window(probe)),
    );
  },
  120_000,
);

it.each(["ios", "android"])(
  "takes Intl.Collator from the host on %s, in workers too",
  async (platform) => {
    const probe = `[new Intl.Collator("en-US").resolvedOptions().locale, "B".localeCompare("a", "en-US")].join()`;
    const window = runtime(await bundle, platform);
    const scope = runtime(await bundle, platform, await worker);
    expect([window(probe), scope(probe)]).toEqual(["en,-1", "en,-1"]);
  },
  120_000,
);

it.each([
  ["ios", "he,id,ak,bho,ekc,cls,nsl,dek-US,ak-GH,jv;ak;he;he"],
  ["android", "he,id,tw,bh,gll,sa,nsl,dek-US,ak-GH,jv;ak;he;he"],
])(
  "maps deprecated locale tags on %s the way its browser does",
  async (platform, expected) => {
    const probe = `[Intl.getCanonicalLocales(["iw", "in", "tw", "bh", "nbx", "cls", "sgn-NO", "dek-US", "fat-GH", "jaw", "iw"]), new Intl.Locale("tw"), Intl.Collator.supportedLocalesOf("iw"), new Intl.Collator("iw").resolvedOptions().locale].join(";")`;
    const window = runtime(await bundle, platform);
    const scope = runtime(await bundle, platform, await worker);
    expect([window(probe), scope(probe)]).toEqual([expected, expected]);
  },
  120_000,
);

it.each(["ios", "android"])(
  "keeps the device's default locale on %s after a formatter for another locale loads the polyfills",
  async (platform) => {
    const probe = `[new Intl.DateTimeFormat("ja-JP").resolvedOptions().locale, new Intl.DateTimeFormat().resolvedOptions().locale, new Intl.NumberFormat("de").resolvedOptions().locale, new Intl.NumberFormat().resolvedOptions().locale].join()`;
    const window = runtime(await bundle, platform);
    const scope = runtime(await bundle, platform, await worker);
    expect([window(probe), scope(probe)]).toEqual([
      "ja-JP,de-DE,de,de-DE",
      "ja-JP,de-DE,de,de-DE",
    ]);
  },
  120_000,
);

it.each(["ios", "android"])(
  "resolves PluralRules on %s without matching a locale an earlier formatter registered",
  async (platform) => {
    const probe = `[new Intl.PluralRules("aa").resolvedOptions().locale, new Intl.PluralRules("cy").resolvedOptions().locale, new Intl.PluralRules("aa").resolvedOptions().locale].join()`;
    const window = runtime(await bundle, platform);
    expect(window(probe)).toBe("de-DE,cy,de-DE");
  },
  120_000,
);

it.each([
  [
    "ios",
    "ba:other:other:ba de-DE:other:one: cv:zero:one:cv pt-PT:other:one:pt-PT de:other:one:de-XX zh-CN:other:other:zh-CN de-DE:other:one: de-DE:other:one: ak:one:one:ak ak:one:one:ak",
  ],
  [
    "android",
    "de-DE:other:one: ssy:other:one:ssy cv:zero:one:cv pt-PT:other:one:pt-PT de:other:one:de-XX zh:other:other:zh-CN de-DE:other:one: de-DE:other:one: de-DE:other:one: ak:one:one:ak",
  ],
])(
  "supports PluralRules on %s for the locales its browser does",
  async (platform, expected) => {
    const probe = `["ba", "ssy", "cv", "pt-PT", "de-XX", "zh-CN", "und", "ab", "tw", "fat"].map((tag) => { const rules = new Intl.PluralRules(tag); return [rules.resolvedOptions().locale, rules.select(0), rules.select(1), Intl.PluralRules.supportedLocalesOf(tag).join()].join(":"); }).join(" ")`;
    const window = runtime(await bundle, platform);
    const scope = runtime(await bundle, platform, await worker);
    expect([window(probe), scope(probe)]).toEqual([expected, expected]);
  },
  120_000,
);

it.each([
  ["ios", "de-DE,de-DE,en-US"],
  ["android", "de,de-DE,en"],
])(
  "resolves PluralRules for the device's own locale on %s as its browser does",
  async (platform, expected) => {
    const probe = `[new Intl.PluralRules("de-DE").resolvedOptions().locale, new Intl.NumberFormat("de-DE").resolvedOptions().locale, new Intl.PluralRules("en-US").resolvedOptions().locale].join()`;
    const window = runtime(await bundle, platform);
    const scope = runtime(await bundle, platform, await worker);
    expect([window(probe), scope(probe)]).toEqual([expected, expected]);
  },
  120_000,
);

it("selects plural categories as Chromium does for every CLDR plural locale", async () => {
  const load = createRequire(
    createRequire(import.meta.url).resolve("@nativium/vite/package.json"),
  );
  const { supplemental } = load("cldr-core/supplemental/plurals.json") as {
    supplemental: { "plurals-type-cardinal": Record<string, unknown> };
  };
  const locales = Intl.PluralRules.supportedLocalesOf(
    Object.keys(supplemental["plurals-type-cardinal"]),
  );
  const numbers = [0, 1, 2, 3, 5, 7, 11, 21, 101, 1e6, 0.5, 1.5, 2.1];
  const probe = `${JSON.stringify(locales)}.map((tag) => ["cardinal", "ordinal"].map((type) => { const rules = new Intl.PluralRules(tag, { type }); return [rules.resolvedOptions().pluralCategories.toSorted(), ${JSON.stringify(numbers)}.map((n) => rules.select(n))].join(); }).join(" ")).join("|")`;
  const window = runtime(await bundle, "android");
  expect(window(probe)).toBe(runInNewContext(probe, { Intl, JSON }));
}, 120_000);

it("selects plural categories with the platform's ICU on iOS, as Safari does", async () => {
  const base = await bundle;
  const call = base.host.intlData as Call;
  const requests: Array<string> = [];
  const host = {
    ...base,
    host: {
      ...base.host,
      intlData: (kind: string, tag: string, request: string): string => {
        if (kind === "pluralKeywords")
          return tag === "cy" ? JSON.stringify(["many", "other"]) : "";
        if (kind !== "plural") return call(kind, tag, request);
        requests.push(`${tag} ${request}`);
        return request.endsWith(" 3") ? "many" : "other";
      },
    },
  };
  const probe = `[new Intl.PluralRules("cy").select(3), new Intl.PluralRules("cy", { type: "ordinal" }).resolvedOptions().pluralCategories.join(), new Intl.PluralRules("de").select(1)].join(" ")`;
  expect(runtime(host, "ios")(probe)).toBe("many many,other one");
  expect(requests).toEqual(["cy c 0 3"]);
  expect(runtime(host, "android")(probe)).toBe(
    "few zero,one,two,few,many,other one",
  );
}, 120_000);
