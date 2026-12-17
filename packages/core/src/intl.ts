import type { Canonicalize } from "./intl-canonical.ts";
import type {
  DayTable,
  FormatRequest,
  FormatSource,
  LocaleEntry,
  Tables,
} from "./intl-data.ts";
import type { Call } from "./intl-hosted.ts";
import {
  installCanonicalLocales,
  withoutListAliases,
} from "./intl-canonical.ts";
import { installCollator } from "./intl-collator.ts";
import {
  ADAR_II,
  assemble,
  calendarKey,
  calendarPatch,
  calendarType,
  DAY_MARK,
  factsRequest,
  formatsOf,
  HOSTED,
  isCyclic,
  isoFacts,
  pluralEntry,
  ranksFor,
  requestOf,
  SYNTHESIZED,
} from "./intl-data.ts";
import { assembleHosted, gapLoader } from "./intl-hosted.ts";
import { INTL_APIS, INTL_SCRIPT } from "./intl-specs.ts";

type Payload = {
  canonicalize: Canonicalize;
  checks: Record<string, () => boolean>;
  runs: Record<string, Array<() => void>>;
  tables: Tables;
};

type IntlHost = {
  platform?: string;
  languages?: Array<string>;
  intlData?: Call;
  load?: (url: string, global?: object) => boolean;
  intl?: boolean;
};

type CalendarDay = {
  era: number;
  year: number;
  month: number;
  day: number;
  leapMonth: boolean;
  monthNumber: number;
  monthNameIndex: number;
  relatedYear?: number;
  yearName?: number;
};

type Part = { type: string; value: string };

type DateEntry = {
  data: Record<string, unknown>;
  sources: Map<string, FormatSource>;
  patches: Map<string, Record<string, unknown>>;
  ranks: Map<string, Set<number>>;
};

type DateKind = ["any" | "date" | "time", "all" | "date" | "time"];

function dateKind(trigger: string): DateKind {
  if (trigger === "toLocaleDateString") return ["date", "date"];
  if (trigger === "toLocaleTimeString") return ["time", "time"];
  return ["any", "all"];
}

type Polyfilled = {
  __addLocaleData: (...entries: Array<LocaleEntry>) => void;
  __hostDefault?: boolean;
  __defaultLocale?: string;
  __addCalendarLocaleData?: (
    ...entries: Array<{
      locale: string;
      calendar: string;
      formats: Record<string, string>;
      data: Record<string, unknown>;
    }>
  ) => void;
  __addCalendarData?: (
    ...entries: Array<{
      calendar: string;
      dateFromTime: (time: number) => CalendarDay;
    }>
  ) => void;
  availableLocales?: Set<string>;
  localeData?: Record<string, unknown>;
};

function replace(
  target: object,
  key: string,
  descriptor: PropertyDescriptor,
): () => void {
  const original = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, ...descriptor });
  return () => {
    if (original == null) Reflect.deleteProperty(target, key);
    else Object.defineProperty(target, key, original);
  };
}

function placeholder(): void {}

const HOST_DEFAULT_LOCALE = Symbol.for("@formatjs/intlHostDefaultLocale");

Object.defineProperty(Intl, HOST_DEFAULT_LOCALE, {
  value: undefined,
  writable: true,
  configurable: true,
});

function host(): IntlHost | undefined {
  return Reflect.get(globalThis, "__nativium") as IntlHost | undefined;
}

export function defaultLocale(language: string | undefined): string {
  if (language == null || language === "") return "en-US";
  try {
    return Intl.getCanonicalLocales(language)[0] ?? "en-US";
  } catch {
    return "en-US";
  }
}

function deviceLanguage(): string | undefined {
  const languages = host()?.languages;
  if (languages != null && languages.length > 0) return languages[0];
  const navigator = Reflect.get(globalThis, "navigator") as
    | { language?: string }
    | undefined;
  return navigator?.language;
}

function requestedTags(locales: unknown): Array<string> {
  if (locales === undefined) return [];
  try {
    return Intl.getCanonicalLocales(
      locales as string | ReadonlyArray<string>,
    ).map((tag) => tag.replace(/-u-.*$/u, ""));
  } catch {
    return [];
  }
}

function maximized(tag: string): string {
  try {
    return new Intl.Locale(tag).maximize().toString();
  } catch {
    return tag;
  }
}

const dayTables: Array<DayTable> = [];

function registerDays(table: DayTable): number {
  dayTables.push(table);
  return dayTables.length - 1;
}

function dayName(digits: string, mark: string): string {
  const table = dayTables[(mark.codePointAt(0) ?? 0) - 0xe0_00];
  if (table == null) return digits;
  let day = 0;
  for (const digit of digits)
    day = day * 10 + Math.max(table.digits.indexOf(digit), 0);
  return table.names[day - 1] ?? digits;
}

const MARKED = /(\p{Nd}+)\u{2063}(.)/gu;

function unmarked(text: string): string {
  if (!text.includes(DAY_MARK)) return text;
  return text.replaceAll(MARKED, (_, digits: string, mark: string) =>
    dayName(digits, mark),
  );
}

function unmarkedParts(parts: Array<Part>): Array<Part> {
  if (parts.every((part) => !part.value.includes(DAY_MARK))) return parts;
  const out: Array<Part> = [];
  for (const part of parts) {
    const at = part.value.indexOf(DAY_MARK);
    const previous = out.at(-1);
    if (at === -1) {
      out.push(part);
      continue;
    }
    if (previous?.type === "day" || previous?.type === "year")
      out[out.length - 1] = {
        ...previous,
        value: dayName(previous.value, part.value.slice(at + 1, at + 2)),
      };
    const value = part.value.slice(0, at) + part.value.slice(at + 2);
    if (value !== "") out.push({ ...part, value });
  }
  return out;
}

function unmarkDates(): void {
  const { prototype } = Reflect.get(Intl, "DateTimeFormat") as {
    prototype: object;
  };
  const format = Object.getOwnPropertyDescriptor(prototype, "format");
  const getter =
    format == null
      ? undefined
      : (Reflect.get(format, "get") as (() => unknown) | undefined);
  if (format != null && getter != null) {
    const bound = new WeakMap<object, (date?: unknown) => string>();
    Object.defineProperty(prototype, "format", {
      ...format,
      get(this: object): (date?: unknown) => string {
        let formatted = bound.get(this);
        if (formatted == null) {
          const inner = getter.call(this) as (date?: unknown) => string;
          formatted = (date?: unknown): string => unmarked(inner(date));
          bound.set(this, formatted);
        }
        return formatted;
      },
    });
  }
  for (const [key, clean] of [
    ["formatRange", unmarked],
    ["formatToParts", unmarkedParts],
    ["formatRangeToParts", unmarkedParts],
  ] as const) {
    const method = Reflect.get(prototype, key) as unknown;
    if (typeof method !== "function") continue;
    Object.defineProperty(prototype, key, {
      configurable: true,
      writable: true,
      enumerable: false,
      value(this: unknown, ...args: Array<unknown>): unknown {
        return clean(Reflect.apply(method, this, args) as never);
      },
    });
  }
}

const RTL_SCRIPTS = new Set([
  "Adlm",
  "Arab",
  "Hebr",
  "Mand",
  "Mend",
  "Nkoo",
  "Rohg",
  "Samr",
  "Syrc",
  "Thaa",
  "Yezi",
]);

function isRightToLeft(locale: string): boolean {
  try {
    return RTL_SCRIPTS.has(new Intl.Locale(locale).maximize().script ?? "");
  } catch {
    return false;
  }
}

function isolateLists(installed: object): void {
  const prototype = Reflect.get(installed, "prototype") as object;
  const directions = new WeakMap<object, boolean>();
  for (const key of ["format", "formatToParts"]) {
    const method = Reflect.get(prototype, key) as unknown;
    if (typeof method !== "function") continue;
    Object.defineProperty(prototype, key, {
      configurable: true,
      writable: true,
      enumerable: false,
      value(this: object, list: unknown): unknown {
        let isRtl = directions.get(this);
        if (isRtl == null) {
          const { locale } = (
            Reflect.get(prototype, "resolvedOptions") as (this: object) => {
              locale: string;
            }
          ).call(this);
          isRtl = isRightToLeft(locale);
          directions.set(this, isRtl);
        }
        if (!isRtl || list == null) return Reflect.apply(method, this, [list]);
        const items: Array<unknown> = Array.from(
          list as Iterable<unknown>,
          (item) =>
            typeof item === "string" ? `\u{2068}${item}\u{2069}` : item,
        );
        return Reflect.apply(method, this, [items]);
      },
    });
  }
}

function listZones(zones: Array<string>): void {
  const values = Reflect.get(Intl, "supportedValuesOf") as (
    key: unknown,
  ) => Array<string>;
  const replaced = {
    supportedValuesOf(this: void, key: unknown): Array<string> {
      return String(key) === "timeZone"
        ? [...zones]
        : Reflect.apply(values, Intl, [key]);
    },
  };
  Object.defineProperty(Intl, "supportedValuesOf", {
    value: replaced.supportedValuesOf,
    writable: true,
    configurable: true,
  });
}

const SAFARI_CALENDARS: Record<string, string> = { islamic: "islamic-tbla" };

function calendarFor(key: string): string {
  return (isSafari() ? SAFARI_CALENDARS[key] : undefined) ?? key;
}

function canonicalOptions(
  installed: object,
  ids: Record<string, string>,
): void {
  const prototype = Reflect.get(installed, "prototype") as object;
  const resolve = Reflect.get(prototype, "resolvedOptions") as (
    this: object,
  ) => { timeZone?: string; calendar?: string };
  Object.defineProperty(prototype, "resolvedOptions", {
    configurable: true,
    writable: true,
    enumerable: false,
    value(this: object): object {
      const options = resolve.call(this);
      const zone = options.timeZone ?? "";
      const id = Object.hasOwn(ids, zone) ? ids[zone] : undefined;
      if (id != null) options.timeZone = id;
      if (options.calendar != null)
        options.calendar = calendarFor(options.calendar);
      return options;
    },
  });
}

type ZoneRow = [
  start: number,
  name: string,
  offset: number,
  isDaylight: boolean,
];

function zoneRows(call: Call, zone: string): Array<ZoneRow> {
  const text = call("zoneOffsets", "", JSON.stringify({ zone }));
  if (text === "") return [[-Infinity, "", 0, false]];
  const rows = JSON.parse(text) as Array<[number | null, number, number]>;
  return rows.map(([start, offset, isDaylight]) => [
    start ?? -Infinity,
    "",
    offset,
    isDaylight === 1,
  ]);
}

const NUMERIC = new Set([
  "DateTimeFormat",
  "RelativeTimeFormat",
  "DurationFormat",
]);

function isSafari(): boolean {
  return host()?.platform === "ios";
}

function safariPlurals(entry: LocaleEntry): LocaleEntry {
  const call = host()?.intlData;
  const keywords = (type: string): Array<string> | undefined => {
    const text = call?.("pluralKeywords", entry.locale, type) ?? "";
    return text === "" ? undefined : (JSON.parse(text) as Array<string>);
  };
  const cardinal = keywords("c");
  const ordinal = keywords("o");
  if (call == null || cardinal == null || ordinal == null) return entry;
  return {
    locale: entry.locale,
    data: {
      ...(entry.data as object),
      categories: { cardinal, ordinal },
      fn: (value: string, isOrdinal: boolean, exponent = 0): string =>
        call(
          "plural",
          entry.locale,
          `${isOrdinal ? "o" : "c"} ${exponent} ${value}`,
        ),
    },
  };
}

function byLookup(name: string, options: unknown): unknown {
  if (name !== "PluralRules" || options === null) return options;
  if (
    typeof options === "object" &&
    Reflect.get(options, "localeMatcher") !== undefined
  )
    return options;
  if (options !== undefined && typeof options !== "object") return options;
  return Object.create(options ?? null, {
    localeMatcher: { value: "lookup" },
  }) as object;
}

function dropAliases(installed: Polyfilled, keep: Set<string>): void {
  const available = installed.availableLocales ?? new Set<string>();
  for (const locale of available)
    if (!keep.has(locale)) available.delete(locale);
}

function constructorOf(name: string): Polyfilled {
  return Reflect.get(Intl, name) as Polyfilled;
}

function hasLocale(name: string, tag: string): boolean {
  return (
    constructorOf(name).availableLocales?.has(tag) === true ||
    Object.hasOwn(constructorOf(name).localeData ?? {}, tag)
  );
}

export function scriptPayload(base: string): () => Payload | undefined {
  return () => {
    host()?.load?.(new URL(INTL_SCRIPT, base).href, globalThis);
    return Reflect.get(globalThis, "__nativiumIntl") as Payload | undefined;
  };
}

export function installIntl(loadPayload: () => Payload | undefined): void {
  const pending = new Map(
    INTL_APIS.filter(
      ({ name, scope }) =>
        scope === "constructor" ||
        typeof Reflect.get(Intl, name) !== "function",
    ).map((api) => [
      api.name,
      {
        name: api.name,
        after: api.after,
        triggers: api.triggers.map(
          ([type, key]) =>
            [(type === "Number" ? Number : Date).prototype, key] as const,
        ),
      },
    ]),
  );
  let payload: Payload | undefined;
  const loaded = (): Payload => {
    payload ??= loadPayload();
    if (payload == null)
      throw new TypeError("the Intl polyfills could not be loaded");
    return payload;
  };
  const device = defaultLocale(deviceLanguage());
  Reflect.set(Intl, HOST_DEFAULT_LOCALE, device);
  const native = host();
  const platform = native?.platform;
  const isDevice = platform === "android" || platform === "ios";
  const claimCanonical = isDevice
    ? installCanonicalLocales(platform, () => loaded().canonicalize)
    : undefined;
  const restores = new Map<string, Array<() => void>>();
  const stubs = new Map<string, unknown>();
  const bundled = new Map<string, Map<string, LocaleEntry>>();
  const ready = new Map<string, Map<string, boolean>>();

  const isAliased = (name: string, tag: string): boolean => {
    if (loaded().tables.regional.includes(tag)) return false;
    const target = maximized(tag);
    const entries = bundled.get(name) ?? new Map<string, LocaleEntry>();
    for (const [locale, entry] of entries)
      if (maximized(locale) === target) {
        constructorOf(name).__addLocaleData({ ...entry, locale: tag });
        return true;
      }
    return false;
  };

  const calendars = new Set<string>();

  const addCalendar = (
    call: Call,
    type: string,
    key = calendarKey(type),
  ): void => {
    if (calendars.has(key)) return;
    calendars.add(key);
    const days = new Map<number, CalendarDay>();
    constructorOf("DateTimeFormat").__addCalendarData?.({
      calendar: key,
      dateFromTime: (time: number): CalendarDay => {
        const day = Math.floor(time / 86_400_000);
        let date = days.get(day);
        if (date == null) {
          const text = call(
            "calendarDate",
            "",
            JSON.stringify({ calendar: type, time: day * 86_400_000 }),
          );
          const [
            era = 0,
            year = 0,
            month = 0,
            dayOfMonth = 1,
            ,
            leap = 0,
            ordinal = month,
            related = year,
          ] = text === "" ? [] : (JSON.parse(text) as Array<number>);
          date = {
            era,
            year,
            month,
            day: dayOfMonth,
            leapMonth: leap === 1,
            monthNumber: ordinal,
            monthNameIndex:
              type === "hebrew" && month === 6 && (7 * year + 1) % 19 < 7
                ? ADAR_II
                : month,
            ...(isCyclic(type) && { relatedYear: related, yearName: year - 1 }),
          };
          days.set(day, date);
        }
        return date;
      },
    });
  };

  const hostFacts = (
    call: Call,
    name: string,
    tag: string,
    type?: string,
  ): unknown => {
    const text = call(
      name,
      tag,
      JSON.stringify(factsRequest(name, loaded().tables, tag, type)),
    );
    return text === "" ? null : (JSON.parse(text) as unknown);
  };

  let gaps: ((tag: string) => Record<string, unknown>) | undefined;
  const gapFor = (tag: string): Record<string, unknown> => {
    gaps ??= gapLoader(loaded().tables.gaps, (locale) => {
      const text = host()?.intlData?.("gap", locale, "{}") ?? "";
      return text === "" ? {} : (JSON.parse(text) as unknown);
    });
    return gaps(tag);
  };

  const fromHost = (name: string, tag: string): unknown => {
    const call = host()?.intlData;
    if (call == null || !HOSTED.has(name)) return null;
    if (name !== "DateTimeFormat")
      return (
        assembleHosted(name, {
          call,
          tables: loaded().tables,
          tag,
          gap: () => gapFor(tag),
        }) ?? null
      );
    const base = hostFacts(call, name, tag);
    if (base == null) return null;
    return assemble(name, base, {
      tables: loaded().tables,
      tag,
      zone: (zone: string): unknown => {
        const named = call("zone", tag, JSON.stringify({ zone }));
        return named === "" ? undefined : (JSON.parse(named) as unknown);
      },
      calendar: (type: string): unknown => {
        addCalendar(call, type);
        return hostFacts(call, name, tag, type);
      },
      days: registerDays,
      isSafari: isSafari(),
    });
  };

  const dates = new Map<string, DateEntry>();

  const registerDates = (
    tag: string,
    entry: DateEntry,
    changed: Set<string>,
  ): void => {
    const formats = (calendar: string): Record<string, string> => {
      const source = entry.sources.get(calendar);
      return source == null
        ? {}
        : formatsOf(source, entry.ranks.get(calendar) ?? []);
    };
    const installed = constructorOf("DateTimeFormat");
    const base = Object.keys(entry.data.formats as object);
    if (base.some((calendar) => changed.has(calendar)))
      installed.__addLocaleData({
        locale: tag,
        data: {
          ...entry.data,
          formats: Object.fromEntries(
            base.map((calendar) => [calendar, formats(calendar)]),
          ),
        },
      });
    for (const [calendar, data] of entry.patches)
      if (changed.has(calendar))
        installed.__addCalendarLocaleData?.({
          locale: tag,
          calendar,
          formats: formats(calendar),
          data,
        });
  };

  const prepareFormats = (tag: string, request: FormatRequest): void => {
    const entry = dates.get(tag);
    if (entry == null) return;
    const changed = new Set<string>();
    for (const [calendar, source] of entry.sources) {
      const known = entry.ranks.get(calendar) ?? new Set<number>();
      entry.ranks.set(calendar, known);
      for (const rank of ranksFor(source, request))
        if (!known.has(rank)) {
          known.add(rank);
          changed.add(calendar);
        }
    }
    if (changed.size > 0) registerDates(tag, entry, changed);
  };

  let icuLocales: Set<string> | undefined;
  const hostLocales = (): Set<string> | undefined => {
    if (icuLocales != null || !isSafari()) return icuLocales;
    const text = host()?.intlData?.("locales", "", "{}") ?? "";
    if (text === "") return undefined;
    icuLocales = new Set<string>();
    for (const locale of JSON.parse(text) as Array<string>) {
      if (locale === "und") continue;
      icuLocales.add(locale);
      const scriptless = /^([a-z]{2,3})-[A-Z][a-z]{3}-([A-Z]{2}|\d{3})$/u.exec(
        locale,
      );
      if (scriptless != null)
        icuLocales.add(`${scriptless[1]}-${scriptless[2]}`);
    }
    return icuLocales;
  };

  const isSynthesized = (name: string, tag: string): boolean => {
    if (name === "PluralRules") {
      const entry = pluralEntry(loaded().tables, tag, hostLocales());
      if (entry == null) return false;
      const installed = constructorOf(name);
      if (isSafari()) {
        installed.__addLocaleData(safariPlurals(entry));
        return true;
      }
      const keep = new Set(installed.availableLocales).add(entry.locale);
      installed.__addLocaleData(entry);
      dropAliases(installed, keep);
      return true;
    }
    const data = fromHost(name, tag);
    if (data == null) return false;
    if (name !== "DateTimeFormat") {
      constructorOf(name).__addLocaleData({ data, locale: tag });
      return true;
    }
    const record = data as Record<string, unknown>;
    const sources = new Map(
      Object.entries(record.formats as Record<string, FormatSource>),
    );
    const entry: DateEntry = {
      data: record,
      sources,
      patches: new Map(),
      ranks: new Map(),
    };
    dates.set(tag, entry);
    registerDates(tag, entry, new Set(sources.keys()));
    return true;
  };

  const isPrepared = (name: string, tag: string): boolean => {
    if (!bundled.has(name)) return true;
    let known = ready.get(name);
    if (known == null) {
      known = new Map();
      ready.set(name, known);
    }
    const cached = known.get(tag);
    if (cached != null) return cached;
    const isBundled = (): boolean =>
      hasLocale(name, tag) || isAliased(name, tag);
    const isReady =
      name === "PluralRules"
        ? isSynthesized(name, tag)
        : HOSTED.has(name)
          ? isSynthesized(name, tag) || isBundled()
          : isBundled() || isSynthesized(name, tag);
    known.set(tag, isReady);
    return isReady;
  };

  const ensure = (name: string, locales: unknown, isEvery = false): unknown => {
    const tags = requestedTags(locales);
    const candidates = tags.length === 0 ? [device] : tags;
    for (const tag of candidates) {
      if (name !== "PluralRules" && name !== "DisplayNames")
        isPrepared("PluralRules", tag);
      if (NUMERIC.has(name)) isPrepared("NumberFormat", tag);
      if (name === "DurationFormat") isPrepared("ListFormat", tag);
      const isReady = isPrepared(name, tag);
      if (isReady && !isEvery) return locales;
    }
    if (isEvery || isPrepared(name, device)) return locales;
    return tags.length === 0 ? ["en-US"] : [...tags, "en-US"];
  };

  const requested = new Set<string>();

  const dateTag = (locales: unknown): string => {
    const known = ready.get("DateTimeFormat") ?? new Map<string, boolean>();
    return (
      [...requestedTags(locales), device].find(
        (candidate) => known.get(candidate) === true,
      ) ?? "en-US"
    );
  };

  const withCalendar = (locales: unknown, options: unknown): void => {
    const option: unknown =
      typeof options === "object" && options != null
        ? Reflect.get(options, "calendar")
        : undefined;
    const first: unknown = Array.isArray(locales) ? locales[0] : locales;
    let fromTag: string | undefined;
    try {
      fromTag =
        typeof first === "string" ? new Intl.Locale(first).calendar : undefined;
    } catch {
      fromTag = undefined;
    }
    const key = typeof option === "string" ? option.toLowerCase() : fromTag;
    const call = host()?.intlData;
    if (key == null || key === "gregory" || call == null) return;
    const tag = dateTag(locales);
    const entry = dates.get(tag);
    if (
      entry == null ||
      entry.sources.has(key) ||
      requested.has(`${tag} ${key}`)
    )
      return;
    requested.add(`${tag} ${key}`);
    const type = calendarType(calendarFor(key));
    const isIso = key === "iso8601" && !isSafari();
    const facts = hostFacts(
      call,
      "DateTimeFormat",
      tag,
      isIso ? undefined : type,
    );
    if (facts == null) return;
    addCalendar(call, type, key);
    const patch = calendarPatch(
      isIso ? isoFacts(facts) : facts,
      registerDays,
      type,
      tag,
      isSafari(),
    );
    entry.sources.set(key, patch.formats);
    entry.patches.set(key, patch.data);
  };

  const given = (name: string, locales: unknown): unknown =>
    name === "PluralRules" && platform != null
      ? withoutListAliases(platform, locales)
      : locales;

  const withLocales = (
    name: string,
    args: Array<unknown>,
    kind: DateKind = ["any", "date"],
  ): Array<unknown> => {
    const locales = ensure(name, given(name, args[0]));
    if (name === "DateTimeFormat") {
      withCalendar(args[0], args[1]);
      prepareFormats(dateTag(args[0]), requestOf(args[1], ...kind));
    }
    const options = byLookup(name, args[1]);
    if (locales === args[0] && options === args[1]) return args;
    const copy = [...args];
    copy[0] = locales;
    if (options !== args[1]) copy[1] = options;
    return copy;
  };

  const wrap = (name: string): void => {
    const target = Reflect.get(Intl, name) as (new (
      ...args: Array<unknown>
    ) => object) &
      ((...args: Array<unknown>) => unknown);
    const wrapped: object = new Proxy(target, {
      apply: (inner, self: unknown, args: Array<unknown>): unknown =>
        Reflect.apply<unknown, Array<unknown>, unknown>(
          inner,
          self,
          withLocales(name, args),
        ),
      construct: (inner, args: Array<unknown>, newTarget: unknown): object => {
        return Reflect.construct<Array<unknown>, object>(
          inner,
          withLocales(name, args),
          newTarget === wrapped ? inner : (newTarget as typeof inner),
        );
      },
      get: (inner, key): unknown => {
        const value = Reflect.get(inner, key) as unknown;
        if (key !== "supportedLocalesOf" || typeof value !== "function")
          return value;
        return (requested: unknown, options: unknown): unknown => {
          const locales = given(name, requested);
          ensure(name, locales, true);
          return Reflect.apply(value, inner, [
            locales,
            byLookup(name, options),
          ]) as unknown;
        };
      },
    });
    Object.defineProperty(Intl, name, {
      value: wrapped,
      writable: true,
      configurable: true,
    });
  };

  const wrapTrigger = (name: string, target: object, key: string): void => {
    const original = Reflect.get(target, key) as (
      ...values: Array<unknown>
    ) => unknown;
    Object.defineProperty(target, key, {
      configurable: true,
      writable: true,
      enumerable: false,
      value(this: unknown, ...args: Array<unknown>): unknown {
        const result = Reflect.apply(
          original,
          this,
          withLocales(name, args, dateKind(key)),
        );
        return typeof result === "string" ? unmarked(result) : result;
      },
    });
  };

  const hostZones = (installed: object): void => {
    const call = host()?.intlData;
    if (call == null) return;
    const zones: Record<string, unknown> = {};
    const define = (zone: string, rows: Array<ZoneRow>): void => {
      Object.defineProperty(zones, zone, {
        value: rows,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    };
    const { tables } = loaded();
    const names = new Set([...tables.zones, ...tables.zoneList]);
    for (const zone of names)
      Object.defineProperty(zones, zone, {
        enumerable: true,
        configurable: true,
        get: (): Array<ZoneRow> => {
          const rows = zoneRows(call, zone);
          define(zone, rows);
          return rows;
        },
      });
    for (let hour = -12; hour <= 14; hour++) {
      const zone = hour < 0 ? `Etc/GMT+${-hour}` : `Etc/GMT-${hour}`;
      if (hour !== 0 && !Object.hasOwn(zones, zone))
        define(zone, [
          [
            -Infinity,
            hour < 0 ? `GMT${hour}` : `GMT+${hour}`,
            hour * 3600,
            false,
          ],
        ]);
    }
    Reflect.set(installed, "tzData", zones);
    canonicalOptions(installed, loaded().tables.zoneIds);
  };

  const adjust = (
    name: string,
    installed: Polyfilled,
    locales: Set<string>,
  ): void => {
    if (name === "PluralRules" && !isSafari()) {
      dropAliases(installed, locales);
      installed.__hostDefault = false;
      installed.__defaultLocale = device;
    } else if (name === "DateTimeFormat") hostZones(installed);
    else if (name === "ListFormat" && isSafari()) isolateLists(installed);
    else if (name === "supportedValuesOf")
      listZones(
        isSafari()
          ? [...loaded().tables.zoneList, "UTC"]
          : loaded().tables.zoneList,
      );
  };

  const install = (name: string): void => {
    const polyfill = pending.get(name);
    if (polyfill == null) return;
    pending.delete(name);
    const current: unknown = Reflect.get(Intl, name);
    const undo = restores.get(name) ?? [];
    for (const restore of undo) restore();
    if (current !== stubs.get(name)) {
      Object.defineProperty(Intl, name, {
        value: current,
        writable: true,
        configurable: true,
      });
      return;
    }
    const { checks, runs } = loaded();
    if (checks[name]?.() !== true) return;
    for (const dependency of polyfill.after) install(dependency);
    const [first, ...rest] = runs[name] ?? [];
    first?.();
    const installed = constructorOf(name);
    const add = installed.__addLocaleData;
    if (typeof add === "function") {
      const entries = new Map<string, LocaleEntry>();
      bundled.set(name, entries);
      installed.__addLocaleData = (...added: Array<LocaleEntry>): void => {
        for (const entry of added) entries.set(entry.locale, entry);
        Reflect.apply(add, installed, added);
      };
    }
    for (const run of rest) run();
    claimCanonical?.();
    if (typeof add === "function") installed.__addLocaleData = add;
    adjust(name, installed, new Set(bundled.get(name)?.keys()));
    const isComposed = name === "DurationFormat";
    if (!isComposed && (!SYNTHESIZED.has(name) || !bundled.has(name))) return;
    if (name === "DateTimeFormat") unmarkDates();
    wrap(name);
    for (const [target, key] of polyfill.triggers)
      wrapTrigger(name, target, key);
  };

  const load = (name: string): object => {
    install(name);
    const value: unknown = Reflect.get(Intl, name);
    if (typeof value !== "function" || value === stubs.get(name))
      throw new TypeError(`Intl.${name} could not be installed`);
    return value;
  };

  for (const { name, triggers } of pending.values()) {
    const stub: object = new Proxy(placeholder, {
      apply: (_, self: unknown, args: Array<unknown>): unknown =>
        Reflect.apply(load(name) as () => unknown, self, args) as unknown,
      construct: (_, args: Array<unknown>, target: unknown): object => {
        const value = load(name) as new () => object;
        return Reflect.construct(
          value,
          args,
          target === stub ? value : (target as new () => object),
        ) as object;
      },
      get: (_, key) => Reflect.get(load(name), key) as unknown,
      has: (_, key) => Reflect.has(load(name), key),
    });
    stubs.set(name, stub);
    const restoreIntl = replace(Intl, name, {
      value: stub,
      writable: true,
      enumerable: false,
    });
    const restoreTriggers = triggers.map(([target, key]) =>
      replace(target, key, {
        writable: true,
        enumerable: false,
        value(this: unknown, ...args: Array<unknown>): unknown {
          install(name);
          return Reflect.apply(
            Reflect.get(target, key) as (...values: Array<unknown>) => unknown,
            this,
            args,
          );
        },
      }),
    );
    restores.set(name, [restoreIntl, ...restoreTriggers]);
  }

  if (native != null) native.intl = true;
  const call = native?.intlData;
  if (isDevice && call != null) installCollator(call, () => device);
}
