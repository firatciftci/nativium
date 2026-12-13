import { Buffer } from "node:buffer";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { deflateRawSync } from "node:zlib";

type Json =
  | string
  | number
  | boolean
  | null
  | Array<Json>
  | { [key: string]: Json };

type Tree = Record<string, Json>;

type Plurals = (value: number, isOrdinal?: boolean) => string;

const FOUNDATION_UNITS = new Set(
  "acre bit byte celsius centimeter degree fahrenheit fluid-ounce foot gallon gigabit gigabyte gram hectare hour inch kilobit kilobyte kilogram kilometer kilometer-per-hour liter megabit megabyte meter meter-per-second microsecond mile mile-per-gallon mile-per-hour mile-scandinavian milliliter millimeter millisecond minute nanosecond ounce petabyte pound second stone terabit terabyte yard".split(
    " ",
  ),
);

const RELATIVE_UNITS = [
  "second",
  "minute",
  "hour",
  "day",
  "week",
  "month",
  "quarter",
  "year",
];

const require = createRequire(import.meta.url);

function folder(pkg: string): string {
  return path.join(
    path.dirname(require.resolve(`@formatjs/${pkg}/polyfill-force.js`)),
    "locale-data",
  );
}

function localeData(pkg: string, locale: string): Tree | undefined {
  const file = path.join(folder(pkg), `${locale}.js`);
  if (!existsSync(file)) return undefined;
  const text = readFileSync(file, "utf8");
  const json = text.slice(text.indexOf("})(") + 3, text.lastIndexOf(")"));
  return (JSON.parse(json) as { data: Tree }).data;
}

function pluralRules(locale: string): Plurals | undefined {
  const language = locale.split("-", 1)[0] ?? locale;
  for (const candidate of [locale, language]) {
    const file = path.join(folder("intl-pluralrules"), `${candidate}.js`);
    if (!existsSync(file)) continue;
    let fn: Plurals | undefined;
    runInNewContext(readFileSync(file, "utf8"), {
      Intl: {
        PluralRules: {
          __addLocaleData: (entry: { data: { fn: Plurals } }) => {
            fn = entry.data.fn;
          },
        },
      },
      globalThis: {},
    });
    return fn;
  }
  return undefined;
}

function tree(value: Json | undefined): Tree {
  return typeof value === "object" && value != null && !Array.isArray(value)
    ? value
    : {};
}

function pick(source: Tree, keys: Array<string>): Tree {
  const out: Tree = {};
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function decimalOnly(rules: Plurals | undefined): Set<string> {
  const categories = new Set<string>();
  if (rules == null) return categories;
  const integers = new Set<string>();
  for (let value = 0; value <= 200; value++) integers.add(rules(value));
  for (const value of [0.5, 1.5, 2.5, 0.1, 1.1, 2.1, 1.25])
    if (!integers.has(rules(value))) categories.add(rules(value));
  return categories;
}

function decimalFields(entry: Tree, categories: Array<string>): Tree {
  const fields: Tree = {};
  for (const direction of ["future", "past"]) {
    const picked = pick(tree(entry[direction]), categories);
    if (Object.keys(picked).length > 0) fields[direction] = picked;
  }
  return fields;
}

function relativeGaps(data: Tree, categories: Set<string>): Tree {
  const out: Tree = {};
  const decimals = [...categories];
  for (const unit of RELATIVE_UNITS)
    for (const key of [unit, `${unit}-short`, `${unit}-narrow`]) {
      const entry = tree(data[key]);
      const fields =
        unit === "quarter" ? entry : decimalFields(entry, decimals);
      if (Object.keys(fields).length > 0) out[key] = fields;
    }
  return out;
}

function numberGaps(data: Tree): Tree {
  const narrow: Tree = {};
  const currencies = Object.entries(tree(data.currencies));
  for (const [code, value] of currencies) {
    const currency = tree(value);
    if (currency.narrow !== currency.symbol && currency.narrow != null)
      narrow[code] = currency.narrow;
  }
  const units: Tree = {};
  const perUnit: Tree = {};
  const simple = Object.entries(tree(tree(data.units).simple));
  for (const [unit, value] of simple)
    if (!FOUNDATION_UNITS.has(unit)) units[unit] = value;
    else if (Object.keys(tree(tree(value).perUnit)).length > 0)
      perUnit[unit] = tree(value).perUnit ?? {};
  const numbers = tree(data.numbers);
  const symbols = tree(tree(numbers.symbols).latn);
  return {
    narrow,
    long: tree(tree(tree(numbers.decimal).latn).long),
    units,
    perUnit,
    per: tree(tree(tree(data.units).compound).per),
    symbols: pick(symbols, [
      "approximatelySign",
      "rangeSign",
      "superscriptingExponent",
    ]),
    currencySpacing: tree(tree(tree(numbers.currency).latn).currencySpacing),
    minimumGroupingDigits: numbers.minimumGroupingDigits ?? 1,
  };
}

function nameGaps(data: Tree): Tree {
  const types = tree(data.types);
  const language = tree(types.language);
  const dialect = tree(language.dialect);
  const standard = tree(language.standard);
  const standardLong = tree(standard.long);
  const dialects: Tree = {};
  const dialectNames = Object.entries(tree(dialect.long));
  for (const [code, name] of dialectNames)
    if (standardLong[code] !== name) dialects[code] = name;
  return {
    patterns: tree(data.patterns),
    dialect: { long: dialects, ...pick(dialect, ["short"]) },
    standard: pick(standard, ["short"]),
    region: pick(tree(types.region), ["short"]),
    script: pick(tree(types.script), ["short"]),
    calendar: pick(tree(types.calendar), ["short", "narrow"]),
    dateTimeField: tree(types.dateTimeField),
  };
}

function gapOf(locale: string): Tree {
  const gap: Tree = {};
  const list = localeData("intl-listformat", locale);
  if (list != null) gap.list = list;
  const relative = localeData("intl-relativetimeformat", locale);
  if (relative != null)
    gap.relative = relativeGaps(relative, decimalOnly(pluralRules(locale)));
  const numbers = localeData("intl-numberformat", locale);
  if (numbers != null) gap.number = numberGaps(numbers);
  const names = localeData("intl-displaynames", locale);
  if (names != null) gap.names = nameGaps(names);
  return gap;
}

function difference(value: Json, base: Json | undefined): Json | undefined {
  if (typeof value !== "object" || value == null || Array.isArray(value))
    return JSON.stringify(value) === JSON.stringify(base) ? undefined : value;
  const parent = tree(base);
  const out: Tree = {};
  for (const [key, child] of Object.entries(value)) {
    const changed = difference(child, parent[key]);
    if (changed !== undefined) out[key] = changed;
  }
  for (const key of Object.keys(parent))
    if (!Object.hasOwn(value, key)) out[key] = null;
  return Object.keys(out).length === 0 ? undefined : out;
}

export type GapPlatform = "ios" | "android";

export const GAP_PLATFORMS: Array<GapPlatform> = ["ios", "android"];

function forAndroid(gap: Tree): Tree {
  const number = tree(gap.number);
  const names = tree(gap.names);
  return {
    list: tree(gap.list),
    number: {
      ...pick(number, ["narrow", "symbols", "minimumGroupingDigits"]),
      units: pick(tree(number.units), ["percent"]),
    },
    names: {
      patterns: tree(names.patterns),
      region: tree(names.region),
      dateTimeField: pick(tree(names.dateTimeField), ["short", "narrow"]),
    },
  };
}

function forIos(gap: Tree): Tree {
  const number = { ...tree(gap.number) };
  delete number.narrow;
  return { ...gap, list: pick(tree(gap.list), ["unit"]), number };
}

export function numberingSystems(): Array<string> {
  const systems = localeData("intl-numberformat", "en")?.nu;
  return Array.isArray(systems) ? systems.map(String) : ["latn"];
}

function gapTables(platform: GapPlatform): Map<string, Tree> {
  const locales = readdirSync(folder("intl-listformat"))
    .filter((file) => file.endsWith(".js"))
    .map((file) => file.slice(0, -3))
    .toSorted((left, right) => left.length - right.length);
  const trim = platform === "ios" ? forIos : forAndroid;
  const gaps = new Map<string, Tree>();
  const tables = new Map<string, Tree>();
  for (const locale of locales) {
    const gap = trim(gapOf(locale));
    gaps.set(locale, gap);
    let parent: Tree | undefined;
    for (
      let cut = locale.lastIndexOf("-");
      parent == null && cut > 0;
      cut = locale.lastIndexOf("-", cut - 1)
    )
      parent = gaps.get(locale.slice(0, cut));
    const changed = parent == null ? gap : difference(gap, parent);
    if (changed !== undefined) tables.set(locale, tree(changed));
  }
  return tables;
}

export function gapPack(platform: GapPlatform): {
  locales: Array<string>;
  pack: Uint8Array;
} {
  const index: Record<string, [number, number, number]> = {};
  const chunks: Array<Uint8Array> = [];
  let offset = 0;
  for (const [locale, table] of gapTables(platform)) {
    const json = Buffer.from(JSON.stringify(table));
    const chunk = deflateRawSync(json, { level: 9 });
    index[locale] = [offset, chunk.length, json.length];
    chunks.push(chunk);
    offset += chunk.length;
  }
  const header = Buffer.from(JSON.stringify(index));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(header.length);
  return {
    locales: Object.keys(index),
    pack: Buffer.concat([size, header, ...chunks]),
  };
}
