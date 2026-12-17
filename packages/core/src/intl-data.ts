export type LocaleEntry = { data: unknown; locale: string };

type DayPeriodRule = {
  name: string;
  from?: number;
  before?: number;
  at?: number;
};

type Lookup<T> = { entries: Array<T>; locales: Record<string, number> };

export type Tables = {
  regional: Array<string>;
  zones: Array<string>;
  zoneIds: Record<string, string>;
  zoneList: Array<string>;
  gaps: Array<string>;
  numberingSystems: Array<string>;
  plurals: () => Lookup<unknown>;
  dayPeriods: () => Lookup<Array<DayPeriodRule>>;
};

type Widths<T> = [narrow: T, short: T, long: T];

type Styles = Record<"full" | "long" | "medium" | "short", string>;

type Ranges = Record<string, string>;

type CalendarDate = [
  era: number,
  year: number,
  month: number,
  day: number,
  weekday: number,
  leap?: number,
  ordinal?: number,
  related?: number,
];

type LeapMonth = {
  month: number;
  format: Widths<string>;
  standalone: Widths<string>;
  numeric: string;
};

export type DateFacts = {
  nu: string;
  digits: Array<string>;
  hourCycle: string;
  hourCycle12: string;
  hourCycle24: string;
  am: string;
  pm: string;
  periods: Widths<Record<string, string>>;
  months: Widths<Array<string>>;
  standaloneMonths: Widths<Array<string>>;
  weekdays: Widths<Array<string>>;
  standaloneWeekdays: Widths<Array<string>>;
  eras: Widths<Array<string>>;
  calendar?: string;
  dates?: Record<string, CalendarDate>;
  yearNames?: Array<string>;
  days?: Record<string, Array<string>>;
  styleDays?: Partial<Record<keyof Styles, Array<string>>>;
  leap?: LeapMonth;
  adarII?: { format: Widths<string>; standalone: Widths<string> };
  dateStyles: Styles;
  timeStyles: Styles;
  glue: Styles;
  atTime: Styles;
  formats: Record<string, string>;
  intervals?: Record<string, Ranges>;
  intervalSamples?: Record<string, Ranges>;
  fallback: string;
  gmt: string;
  gmtZero?: string;
  hourFormat: string;
};

type Context = {
  tables: Tables;
  tag: string;
  zone: (zone: string) => unknown;
  calendar: (type: string) => unknown;
  days: (table: DayTable) => number;
  isSafari: boolean;
};

export const SYNTHESIZED = new Set([
  "DateTimeFormat",
  "NumberFormat",
  "PluralRules",
  "RelativeTimeFormat",
  "ListFormat",
  "DisplayNames",
]);

const STYLES = ["full", "long", "medium", "short"] as const;

const SAMPLE_START = Date.UTC(2026, 2, 4, 8, 25, 47);

export const SAMPLE_ENDS: Record<string, number> = {
  y: Date.UTC(2031, 4, 27, 16, 46, 47),
  M: Date.UTC(2026, 4, 27, 16, 46, 47),
  d: Date.UTC(2026, 2, 27, 16, 46, 47),
  a: Date.UTC(2026, 2, 4, 16, 46, 47),
  B: Date.UTC(2026, 2, 4, 16, 46, 47),
  h: Date.UTC(2026, 2, 4, 11, 46, 47),
  H: Date.UTC(2026, 2, 4, 11, 46, 47),
  m: Date.UTC(2026, 2, 4, 8, 46, 47),
};

function chain(tag: string): Array<string> {
  const tags: Array<string> = [];
  for (const start of [tag, maximize(tag)]) {
    let candidate = start;
    while (candidate !== "") {
      if (!tags.includes(candidate)) tags.push(candidate);
      candidate = candidate.slice(0, Math.max(0, candidate.lastIndexOf("-")));
    }
  }
  return tags;
}

function maximize(tag: string): string {
  try {
    return new Intl.Locale(tag).maximize().toString();
  } catch {
    return tag;
  }
}

function find<T>(
  table: Lookup<T>,
  tag: string,
): { data: T; locale: string } | undefined {
  for (const candidate of chain(tag)) {
    const index = table.locales[candidate];
    if (index != null)
      return { data: table.entries[index] as T, locale: candidate };
  }
  return undefined;
}

function lookup<T>(table: Lookup<T>, tag: string): T | undefined {
  return find(table, tag)?.data;
}

export function pluralData(tables: Tables, tag: string): unknown {
  return lookup(tables.plurals(), tag) ?? null;
}

const WITHOUT_BROWSER_RULES = new Set([
  "cv",
  "ie",
  "kok",
  "kok-Latn",
  "sgs",
  "tg",
  "und",
]);

function rulesFor(
  plurals: Lookup<unknown>,
  tag: string,
): LocaleEntry | undefined {
  for (const candidate of chain(tag)) {
    const index = plurals.locales[candidate];
    if (index != null && !WITHOUT_BROWSER_RULES.has(candidate))
      return { data: plurals.entries[index], locale: candidate };
  }
  return undefined;
}

export function pluralEntry(
  tables: Tables,
  tag: string,
  hostLocales?: Set<string>,
): LocaleEntry | undefined {
  const plurals = tables.plurals();
  if (hostLocales == null) {
    const found = rulesFor(plurals, tag);
    return found != null && `${tag}-`.startsWith(`${found.locale}-`)
      ? found
      : undefined;
  }
  let locale = tag;
  while (!hostLocales.has(locale)) {
    const cut = locale.lastIndexOf("-");
    if (cut === -1) return undefined;
    locale = locale.slice(0, cut);
  }
  const root = plurals.locales.und;
  const data =
    rulesFor(plurals, locale)?.data ??
    (root == null ? undefined : plurals.entries[root]);
  return data == null ? undefined : { data, locale };
}

function dayPeriodRules(tables: Tables, tag: string): Array<DayPeriodRule> {
  return lookup(tables.dayPeriods(), tag) ?? [];
}

const SKELETONS =
  "Bh Bhm Bhms E EBh EBhm EBhms EEEEd EHm EHms Ed Eh Ehm Ehms Gy GyM GyMEd GyMMM GyMMMEEEEd GyMMMEd GyMMMM GyMMMMEd GyMMMMd GyMMMd GyMd H HHmm HHmmO HHmmOOOO HHmmss HHmmssO HHmmssOOOO HHmmssv HHmmssvvvv HHmmssz HHmmsszzzz HHmmv HHmmvvvv HHmmz HHmmzzzz Hm HmmO HmmOOOO HmmssO HmmssOOOO Hmmssv Hmmssvvvv Hmmssz Hmmsszzzz Hmmv Hmmvvvv Hmmz Hmmzzzz Hms Hmsv Hmsvvvv Hmv Hmvvvv Hv M MEEEEd MEd MMM MMMEEEEd MMMEd MMMM MMMMEEEEd MMMMEd MMMMd MMMMdd MMMd MMMdd MMd MMdd Md Mdd S SS SSS d h hm hmmO hmmOOOO hmmssO hmmssOOOO hmmssv hmmssvvvv hmmssz hmmsszzzz hmmv hmmvvvv hmmz hmmzzzz hms hmsv hmsvvvv hmv hmvvvv hv m mmss ms s y yM yMEEEEd yMEd yMM yMMM yMMMEEEEd yMMMEd yMMMM yMMMMEEEEd yMMMMEd yMMMMd yMMMd yMMdd yMd yy yyMMM yyMMMd".split(
    " ",
  );

const INTERVAL_SKELETONS =
  "Bh Bhm Bhms Gy GyM GyMEd GyMMM GyMMMEEEEd GyMMMEd GyMMMM GyMMMMEd GyMMMMd GyMMMd GyMd H HHmm HHmmO HHmmOOOO HHmmss HHmmssO HHmmssOOOO HHmmssv HHmmssvvvv HHmmssz HHmmsszzzz HHmmv HHmmvvvv HHmmz HHmmzzzz Hm Hmm HmmO HmmOOOO Hmmss HmmssO HmmssOOOO Hmmssv Hmmssvvvv Hmmssz Hmmsszzzz Hmmv Hmmvvvv Hmmz Hmmzzzz Hms Hmsv Hmsvvvv Hmv Hmvvvv Hv Hvvvv Kmm Kmmss Kmmssz Kmmsszzzz M MEd MMM MMMEEEEd MMMEd MMMM MMMMEd MMMMd MMMd Md S SS SSS d h hm hmm hmmO hmmOOOO hmmss hmmssO hmmssOOOO hmmssv hmmssvvvv hmmssz hmmsszzzz hmmv hmmvvvv hmmz hmmzzzz hms hmsv hmsvvvv hmv hmvvvv hv hvvvv m mmss ms s y yM yMEd yMMM yMMMEEEEd yMMMEd yMMMM yMMMMEEEEd yMMMMEd yMMMMd yMMMd yMd".split(
    " ",
  );

const HOUR_CYCLES: Record<string, string> = {
  h: "h12",
  H: "h23",
  K: "h11",
  k: "h24",
};

function styleCycle(styles: Styles): string | undefined {
  const hour = /[hHkK]/u.exec(styles.short)?.[0];
  return hour == null ? undefined : HOUR_CYCLES[hour];
}

const PATTERN_FIELD = /'(?:[^']|'')*'|([A-Za-z])\1*|[^A-Za-z']+/gu;

function skeletonOf(pattern: string): string {
  let skeleton = "";
  for (const match of pattern.matchAll(PATTERN_FIELD))
    if (match[1] != null) skeleton += match[0];
  return skeleton;
}

function spaced(pattern: string): string {
  return pattern.replaceAll(/[\u{202F}\u{2009}]/gu, " ");
}

function matchHourLength(skeleton: string, pattern: string): string {
  const hour = /[hHkKj]+/u.exec(skeleton)?.[0].length;
  if (
    hour == null ||
    (hour === 1 && (!skeleton.includes("m") || /[sBb]/u.test(skeleton)))
  )
    return pattern;
  return pattern.replaceAll(
    PATTERN_FIELD,
    (token, letter: string | undefined) =>
      letter != null && "hHkK".includes(letter) ? letter.repeat(hour) : token,
  );
}

function intervalFields(skeleton: string): Array<string> {
  const letters = new Set(skeleton);
  const fields: Array<string> = [];
  const hasMonth = letters.has("M") || letters.has("L");
  const isDate = (hasMonth || letters.has("d")) && !/[BhHkKms]/u.test(skeleton);
  if (isDate || letters.has("G") || letters.has("y")) fields.push("y");
  if (hasMonth || isDate) fields.push("M");
  if (letters.has("d")) fields.push("d");
  const isTwelve = letters.has("h") || letters.has("K");
  if (letters.has("B")) fields.push("B");
  else if (isTwelve) fields.push("a");
  if (isTwelve) fields.push("h");
  if (letters.has("H") || letters.has("k")) fields.push("H");
  if (letters.has("m")) fields.push("m");
  return fields;
}

const FIELD_BITS: Record<string, number> = {
  G: 1,
  y: 2,
  Y: 2,
  u: 2,
  U: 2,
  r: 2,
  M: 4,
  L: 4,
  d: 8,
  E: 16,
  c: 16,
  e: 16,
  B: 32,
  b: 32,
  h: 64,
  H: 64,
  K: 64,
  k: 64,
  j: 64,
  m: 128,
  s: 256,
  S: 512,
  z: 1024,
  Z: 1024,
  O: 1024,
  v: 1024,
  V: 1024,
  X: 1024,
  x: 1024,
};

const OPTION_BITS: Record<string, number> = {
  era: 1,
  year: 2,
  month: 4,
  day: 8,
  weekday: 16,
  dayPeriod: 32,
  hour: 64,
  minute: 128,
  second: 256,
  fractionalSecondDigits: 512,
  timeZoneName: 1024,
};

const DATE_BITS = 31;
const LOOSE_BITS = 512 | 1024;

function maskOf(key: string): number {
  let mask = 0;
  for (const letter of skeletonOf(key)) mask |= FIELD_BITS[letter] ?? 0;
  return mask;
}

type Entry = [key: string, pattern: string, mask: number];

export type FormatSource = {
  entries: Array<Entry>;
  dates: Array<
    [key: string, pattern: string, mask: number, glue: string, atTime: string]
  >;
  times: Array<Entry>;
  timeStyles: Styles;
  hasOtherCycle: boolean;
};

export type FormatRequest =
  | { mask: number }
  | { timeStyle: string | undefined; hasHourCycle: boolean };

function entry(key: string, pattern: string): Entry {
  return [key, pattern, maskOf(key)];
}

function formatSource(facts: DateFacts): FormatSource {
  const entries = [
    ...SKELETONS.flatMap((skeleton): Array<Entry> => {
      const pattern = facts.formats[skeleton];
      return pattern == null
        ? []
        : [entry(skeleton, matchHourLength(skeleton, pattern))];
    }),
    ...STYLES.map((style) =>
      entry(facts.dateStyles[style], facts.dateStyles[style]),
    ),
    ...STYLES.map((style) =>
      entry(facts.timeStyles[style], facts.timeStyles[style]),
    ),
  ];
  const source: FormatSource = {
    entries,
    dates: [],
    times: [],
    timeStyles: facts.timeStyles,
    hasOtherCycle: styleCycle(facts.timeStyles) !== facts.hourCycle,
  };
  for (const [key, pattern, mask] of entries) {
    const fields = skeletonOf(key);
    const hasDate = /[GyYuMLdEcDQqUW]/u.test(fields);
    const hasTime = /[hHkKjmsaBbzvVOX]/u.test(fields);
    if (hasDate && !hasTime) {
      const width = widthOfDate(fields);
      source.dates.push([
        key,
        pattern,
        mask,
        facts.glue[width],
        facts.atTime[width],
      ]);
    } else if (
      hasTime &&
      !hasDate &&
      (/[hHkK]/u.test(fields) || new Set(fields).size > 1)
    )
      source.times.push([key, pattern, mask]);
  }
  return source;
}

export function requestOf(
  options: unknown,
  required: "any" | "date" | "time",
  defaults: "all" | "date" | "time",
): FormatRequest {
  const value = (name: string): unknown =>
    typeof options === "object" && options != null
      ? Reflect.get(options, name)
      : undefined;
  const timeStyle = value("timeStyle");
  if (timeStyle !== undefined || value("dateStyle") !== undefined)
    return {
      timeStyle: typeof timeStyle === "string" ? timeStyle : undefined,
      hasHourCycle:
        value("hour12") !== undefined || value("hourCycle") !== undefined,
    };
  let mask = 0;
  for (const [name, bit] of Object.entries(OPTION_BITS))
    if (value(name) !== undefined) mask |= bit;
  const hasDate = required !== "time" && (mask & 30) !== 0;
  const hasTime = required !== "date" && (mask & 992) !== 0;
  if (!hasDate && !hasTime) {
    if (defaults !== "time") mask |= 14;
    if (defaults !== "date") mask |= 448;
  }
  return { mask };
}

function candidateCount(source: FormatSource): number {
  return source.entries.length + source.dates.length * source.times.length;
}

function maskAt(source: FormatSource, rank: number): number {
  const direct = source.entries[rank];
  if (direct != null) return direct[2];
  const combo = rank - source.entries.length;
  const date = source.dates[Math.floor(combo / source.times.length)];
  const time = source.times[combo % source.times.length];
  return (date?.[2] ?? 0) | (time?.[2] ?? 0);
}

function candidate(source: FormatSource, rank: number): Entry {
  const direct = source.entries[rank];
  if (direct != null) return direct;
  const combo = rank - source.entries.length;
  const date = source.dates[Math.floor(combo / source.times.length)];
  const time = source.times[combo % source.times.length];
  if (date == null || time == null) return ["", "", 0];
  const [dateKey, datePattern, dateMask, glue, atTime] = date;
  const [timeKey, timePattern, timeMask] = time;
  return [
    fill(glue, timeKey, dateKey),
    fill(atTime, timePattern, datePattern),
    dateMask | timeMask,
  ];
}

function extraBits(mask: number, allowed: number): number {
  let extra = mask & ~allowed;
  let count = 0;
  while (extra !== 0) {
    extra &= extra - 1;
    count += 1;
  }
  return count;
}

function styleMask(
  source: FormatSource,
  request: FormatRequest,
): number | null {
  if ("mask" in request) return request.mask;
  if (
    request.timeStyle == null ||
    (!request.hasHourCycle && !source.hasOtherCycle)
  )
    return null;
  return maskOf(source.timeStyles[request.timeStyle as keyof Styles]);
}

function isSameFields(left: number, right: number): boolean {
  return (left & ~LOOSE_BITS) === (right & ~LOOSE_BITS);
}

function comboRanks(source: FormatSource, mask: number): Array<number> {
  const dateMask = mask & DATE_BITS;
  const timeMask = mask & ~DATE_BITS;
  const ranks: Array<number> = [];
  if (dateMask === 0 || (timeMask & ~LOOSE_BITS) === 0) return ranks;
  const { dates, entries, times } = source;
  for (const [dateIndex, date] of dates.entries()) {
    if ((date[2] & ~dateMask) !== 0) continue;
    for (const [timeIndex, time] of times.entries())
      if ((time[2] & ~timeMask) === 0)
        ranks.push(entries.length + dateIndex * times.length + timeIndex);
  }
  return ranks;
}

export function ranksFor(
  source: FormatSource,
  request: FormatRequest,
): Array<number> {
  const mask = styleMask(source, request);
  const { entries } = source;
  if (mask == null)
    return entries.flatMap(([key], rank) => (key === "yMd" ? rank : []));
  const ranks: Array<number> = [];
  for (const [rank, found] of entries.entries())
    if (extraBits(found[2], mask) <= 1) ranks.push(rank);
  ranks.push(...comboRanks(source, mask));
  const isExact = ranks.some((rank) =>
    isSameFields(maskAt(source, rank), mask),
  );
  return isExact
    ? ranks
    : Array.from({ length: candidateCount(source) }, (_, rank) => rank);
}

export function formatsOf(
  source: FormatSource,
  ranks: Iterable<number>,
): Record<string, string> {
  const formats: Record<string, string> = {};
  const sorted = [...ranks].toSorted((left, right) => left - right);
  for (const rank of sorted) {
    const [key, pattern] = candidate(source, rank);
    formats[key] = pattern;
  }
  return formats;
}

export function factsRequest(
  name: string,
  tables: Tables,
  tag: string,
  calendar = "gregorian",
): unknown {
  if (name !== "DateTimeFormat") return {};
  const intervals: Record<string, Array<string>> = {};
  for (const skeleton of INTERVAL_SKELETONS)
    intervals[skeleton] = intervalFields(skeleton);
  const periods = [
    { name: "midnight", at: 0 },
    { name: "am", at: 9 * 3_600_000 },
    { name: "noon", at: 12 * 3_600_000 },
    { name: "pm", at: 15 * 3_600_000 },
  ];
  for (const rule of dayPeriodRules(tables, tag))
    if (rule.from != null)
      periods.push({ name: rule.name, at: rule.from + 60_000 });
  return {
    ...(calendar !== "gregorian" && { calendar }),
    skeletons: SKELETONS,
    intervals,
    periods,
    start: SAMPLE_START,
    ends: SAMPLE_ENDS,
  };
}

function digitsOf(text: string, digits: Array<string>): string {
  let out = "";
  for (const char of text)
    out += /\d/u.test(char) ? (digits[Number(char)] ?? char) : char;
  return out;
}

function padded(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

type Moment = {
  era: number;
  relatedYear: number;
  ordinal: number;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
};

function widthOf(count: number): 0 | 1 | 2 {
  if (count >= 5) return 0;
  return count === 4 ? 2 : 1;
}

function numeric(facts: DateFacts, value: number, count: number): string {
  return digitsOf(padded(value, Math.min(count, 2)), facts.digits);
}

function weekdayName(facts: DateFacts, count: number, weekday: number): string {
  return facts.weekdays[widthOf(Math.max(count, 3))][weekday] ?? "";
}

function weekdayField(facts: DateFacts, count: number, moment: Moment): string {
  return count <= 2
    ? numeric(facts, moment.weekday + 1, count)
    : weekdayName(facts, count, moment.weekday);
}

const FIELDS: Record<
  string,
  (facts: DateFacts, count: number, moment: Moment) => string
> = {
  y: (facts, count, { year }) =>
    digitsOf(count === 2 ? padded(year % 100, 2) : String(year), facts.digits),
  M: (facts, count, { month, ordinal }) =>
    count <= 2
      ? numeric(facts, ordinal + 1, count)
      : (facts.months[widthOf(count)][month] ?? ""),
  L: (facts, count, { month, ordinal }) =>
    count <= 2
      ? numeric(facts, ordinal + 1, count)
      : (facts.standaloneMonths[widthOf(count)][month] ?? ""),
  d: (facts, count, { day }) => numeric(facts, day, count),
  E: (facts, count, { weekday }) => weekdayName(facts, count, weekday),
  c: weekdayField,
  e: weekdayField,
  G: (facts, count, { era }) => facts.eras[widthOf(count)][era] ?? "",
  r: (facts, _, { relatedYear }) => digitsOf(String(relatedYear), facts.digits),
  U: (facts, _, { year }) =>
    facts.yearNames?.[year - 1] ?? digitsOf(String(year), facts.digits),
  a: (facts, count, { hour }) => {
    const half = hour < 12 ? "am" : "pm";
    if (count >= 4) return facts.periods[widthOf(count)][half] ?? "";
    return facts[half];
  },
  h: (facts, count, { hour }) =>
    numeric(facts, hour % 12 === 0 ? 12 : hour % 12, count),
  K: (facts, count, { hour }) => numeric(facts, hour % 12, count),
  H: (facts, count, { hour }) => numeric(facts, hour, count),
  k: (facts, count, { hour }) => numeric(facts, hour === 0 ? 24 : hour, count),
  m: (facts, count, { minute }) => numeric(facts, minute, count),
  s: (facts, count, { second }) => numeric(facts, second, count),
};

function literalOf(token: string): string {
  if (!token.startsWith("'")) return token;
  return token.slice(1, -1).replaceAll("''", "'") || "'";
}

export function formatPattern(
  facts: DateFacts,
  pattern: string,
  time: number,
): Array<[token: string, value: string]> {
  const date = new Date(time);
  const year = date.getUTCFullYear();
  const [
    era,
    calendarYear,
    month,
    day,
    weekday,
    ,
    ordinal = month,
    related = calendarYear,
  ] = facts.dates?.[String(time)] ?? [
    year > 0 ? 1 : 0,
    year,
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCDay(),
  ];
  const moment: Moment = {
    era,
    relatedYear: related,
    ordinal,
    year: calendarYear,
    month,
    day,
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    weekday,
  };
  const pieces: Array<[string, string]> = [];
  for (const [token, letter] of pattern.matchAll(PATTERN_FIELD)) {
    if (letter == null) pieces.push(["", literalOf(token)]);
    else
      pieces.push([
        token,
        FIELDS[letter]?.(facts, token.length, moment) ?? token,
      ]);
  }
  return pieces;
}

function quoted(literal: string): string {
  if (literal === "") return "";
  return /[A-Za-z']/u.test(literal)
    ? `'${literal.replaceAll("'", "''")}'`
    : literal;
}

function addedTokens(pattern: string): Array<string> {
  const letters = skeletonOf(pattern);
  return [
    ...(/[yrU]/u.test(letters) ? [] : ["y", "r", "U"]),
    ...(/[ML]/u.test(letters) ? [] : ["M", "MM", "MMM", "MMMM"]),
  ];
}

const tokenValues = new WeakMap<DateFacts, Map<string, string>>();

function tokenValue(facts: DateFacts, token: string, time: number): string {
  const values = tokenValues.get(facts) ?? new Map<string, string>();
  tokenValues.set(facts, values);
  const key = `${time} ${token}`;
  const known = values.get(key);
  if (known != null) return known;
  const value = spaced(formatPattern(facts, token, time)[0]?.[1] ?? "");
  values.set(key, value);
  return value;
}

function intervalCandidates(
  facts: DateFacts,
  pattern: string,
  end: number,
): Array<[token: string, value: string]> {
  const tokens = new Set(addedTokens(pattern));
  for (const [token, letter] of pattern.matchAll(PATTERN_FIELD)) {
    if (letter == null) continue;
    tokens.add(token);
    if (token.length === 1 && "dMLHhKkms".includes(letter))
      tokens.add(token + token);
    if (token.length >= 3 && "ML".includes(letter))
      tokens.add(letter + letter).add(letter);
  }
  const candidates: Array<[token: string, value: string]> = [];
  for (const time of [SAMPLE_START, end])
    for (const token of tokens) {
      const value = tokenValue(facts, token, time);
      if (value !== "") candidates.push([token, value]);
    }
  return candidates.toSorted((left, right) => right[1].length - left[1].length);
}

export function intervalPattern(
  facts: DateFacts,
  pattern: string,
  sample: string,
  end: number,
): string | null {
  const candidates = intervalCandidates(facts, pattern, end);
  let out = "";
  let literal = "";
  let at = 0;
  const used = new Set<string>();
  while (at < sample.length) {
    const longest = candidates.find(([, value]) =>
      sample.startsWith(value, at),
    );
    const found =
      candidates.find(
        ([token, value]) => used.has(token) && value === longest?.[1],
      ) ?? longest;
    if (found == null) {
      literal += sample[at];
      at += 1;
      continue;
    }
    out += quoted(literal) + found[0];
    literal = "";
    at += found[1].length;
    used.add(found[0]);
  }
  out += quoted(literal);
  return used.size === 0 ? null : out;
}

function widthOfDate(skeleton: string): keyof Styles {
  if (skeleton.includes("MMMM") || skeleton.includes("LLLL"))
    return /[Ec]/u.test(skeleton) ? "full" : "long";
  return skeleton.includes("MMM") ? "medium" : "short";
}

function fill(connector: string, time: string, date: string): string {
  return connector.replace("{0}", () => time).replace("{1}", () => date);
}

function sampledRanges(facts: DateFacts): Record<string, Ranges> {
  const ranges: Record<string, Ranges> = { ...facts.intervals };
  const sampled = Object.entries(facts.intervalSamples ?? {});
  for (const [skeleton, samples] of sampled) {
    const pattern = facts.formats[skeleton];
    if (pattern == null) continue;
    const found: Ranges = {};
    for (const [field, sample] of Object.entries(samples)) {
      const end = SAMPLE_ENDS[field];
      const derived =
        end == null ? null : intervalPattern(facts, pattern, sample, end);
      if (derived != null) found[field] = derived;
    }
    ranges[skeleton] = found;
  }
  return ranges;
}

function dateIntervals(facts: DateFacts): Record<string, unknown> {
  const intervals: Record<string, unknown> = {
    intervalFormatFallback: facts.fallback,
  };
  const ranges = sampledRanges(facts);
  const shortDate = facts.formats.yMd ?? facts.dateStyles.short;
  for (const [skeleton, fields] of Object.entries(ranges)) {
    if (Object.keys(fields).length === 0) continue;
    const pattern = facts.formats[skeleton] ?? skeleton;
    const isTime = !/[GyMLdEc]/u.test(skeleton);
    intervals[skeleton] = isTime
      ? {
          ...fields,
          date: fill(
            facts.fallback,
            fill(facts.glue.short, pattern, shortDate),
            fill(facts.glue.short, pattern, shortDate),
          ),
        }
      : fields;
  }
  for (const style of STYLES) {
    const pattern = facts.timeStyles[style];
    const fields = ranges[skeletonOf(pattern)];
    if (fields != null && intervals[pattern] == null)
      intervals[pattern] = fields;
  }
  return intervals;
}

function intervalTemplates(facts: DateFacts): unknown {
  const dates: Array<[string, string, string, string]> = [];
  for (const [skeleton, pattern] of Object.entries(facts.formats)) {
    if (/[^GyMLdEc]/u.test(skeleton)) continue;
    const width = widthOfDate(skeleton);
    dates.push([skeleton, pattern, facts.glue[width], facts.atTime[width]]);
  }
  const times: Array<[string, string, Ranges]> = [];
  const add = (key: string, pattern: string): void => {
    const fields =
      facts.intervals?.[skeletonOf(pattern)] ?? facts.intervals?.[key] ?? {};
    times.push([
      key,
      pattern,
      { ...fields, fallback: fill(facts.fallback, pattern, pattern) },
    ]);
  };
  for (const style of STYLES)
    add(facts.timeStyles[style], facts.timeStyles[style]);
  return { dates, times };
}

function timeZoneNames(context: Context): object {
  const cache = new Map<string, unknown>();
  const named = (zone: string): unknown => {
    if (!cache.has(zone)) cache.set(zone, context.zone(zone));
    return cache.get(zone);
  };
  return new Proxy(
    {},
    {
      get: (_, key) => (typeof key === "string" ? named(key) : undefined),
      has: (_, key) => typeof key === "string" && named(key) != null,
      getOwnPropertyDescriptor: (_, key) => {
        if (typeof key !== "string") return;
        const value = named(key);
        return value == null
          ? undefined
          : { value, enumerable: true, configurable: true, writable: false };
      },
    },
  );
}

function rewritten(
  facts: DateFacts,
  map: (pattern: string) => string,
): DateFacts {
  const styles = (values: Styles): Styles =>
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, map(value)]),
    ) as Styles;
  const ranges = (
    values: Record<string, Ranges> = {},
  ): Record<string, Ranges> =>
    Object.fromEntries(
      Object.entries(values).map(([key, fields]) => [
        key,
        Object.fromEntries(
          Object.entries(fields).map(([field, value]) => [
            field,
            spaced(value),
          ]),
        ),
      ]),
    );
  return {
    ...facts,
    dateStyles: styles(facts.dateStyles),
    timeStyles: styles(facts.timeStyles),
    glue: styles(facts.glue),
    atTime: styles(facts.atTime),
    formats: Object.fromEntries(
      Object.entries(facts.formats).map(([skeleton, pattern]) => [
        skeleton,
        map(pattern),
      ]),
    ),
    intervals: ranges(facts.intervals),
    intervalSamples: ranges(facts.intervalSamples),
    fallback: map(facts.fallback),
  };
}

export const ADAR_II = 13;

function withMonth(
  months: Widths<Array<string>>,
  names: Widths<string>,
): Widths<Array<string>> {
  return months.map((list, width) => [
    ...Array.from({ length: ADAR_II }, (_, index) => list[index] ?? ""),
    names[width as 0 | 1 | 2],
  ]) as Widths<Array<string>>;
}

function withAdarII(facts: DateFacts): DateFacts {
  const { adarII } = facts;
  if (adarII == null) return facts;
  return {
    ...facts,
    months: withMonth(facts.months, adarII.format),
    standaloneMonths: withMonth(facts.standaloneMonths, adarII.standalone),
  };
}

function spacedFacts(facts: DateFacts): DateFacts {
  return withAdarII(rewritten(facts, spaced));
}

export const DAY_MARK = "\u{2063}";

export type DayTable = { digits: Array<string>; names: Array<string> };

function isNamed(
  facts: DateFacts,
  names: Array<string>,
  length: number,
): boolean {
  return names.some(
    (name, index) => name !== numeric(facts, index + 1, length),
  );
}

function dayMark(token: string, index: number): string {
  return `${token}'${DAY_MARK}${String.fromCodePoint(0xe0_00 + index)}'`;
}

function styledDays(
  facts: DateFacts,
  register: (table: DayTable) => number,
): DateFacts {
  const dateStyles = { ...facts.dateStyles };
  const styles = Object.entries(facts.styleDays ?? {});
  for (const [style, names] of styles) {
    if (!isNamed(facts, names, 1)) continue;
    const key = style as keyof Styles;
    const index = register({ digits: facts.digits, names });
    dateStyles[key] = dateStyles[key].replaceAll(PATTERN_FIELD, (token) =>
      token === "d" || token === "dd" ? dayMark(token, index) : token,
    );
  }
  return { ...facts, dateStyles };
}

function markedDays(
  facts: DateFacts,
  register: (table: DayTable) => number,
): DateFacts {
  const marks = new Map<string, string>();
  const days = Object.entries(facts.days ?? {});
  for (const [token, names] of days)
    if (isNamed(facts, names, token.length))
      marks.set(
        token,
        dayMark(
          token.length > 2 ? "d" : token,
          register({ digits: facts.digits, names }),
        ),
      );
  if (marks.size === 0) return styledDays(facts, register);
  return rewritten(facts, (pattern) =>
    pattern.replaceAll(PATTERN_FIELD, (token) => marks.get(token) ?? token),
  );
}

function named<T>([narrow, short, long]: Widths<T>): Record<string, T> {
  return { narrow, short, long };
}

function gregorianEras([BC = "", AD = ""]: Array<string>): Record<
  string,
  string
> {
  return { BC, AD };
}

const CALENDAR_KEYS: Record<string, string> = {
  gregorian: "gregory",
  "ethiopic-amete-alem": "ethioaa",
};

const CYCLIC = new Set(["chinese", "dangi"]);

export function calendarKey(type: string): string {
  return CALENDAR_KEYS[type] ?? type;
}

export function calendarType(key: string): string {
  if (key === "islamicc") return "islamic-civil";
  for (const [type, value] of Object.entries(CALENDAR_KEYS))
    if (value === key) return type;
  return key;
}

export function isCyclic(type: string): boolean {
  return CYCLIC.has(type);
}

function leapPatterns(facts: DateFacts): unknown {
  const { leap } = facts;
  if (leap == null) return undefined;
  const pattern = (
    names: Widths<Array<string>>,
    values: Widths<string>,
  ): Record<string, string> =>
    named(
      [0, 1, 2].map((width) => {
        const name = names[width as 0 | 1 | 2][leap.month] ?? "";
        const value = values[width as 0 | 1 | 2];
        return name === "" ? value : value.replace(name, "{0}");
      }) as Widths<string>,
    );
  return {
    format: pattern(facts.months, leap.format),
    standalone: pattern(facts.standaloneMonths, leap.standalone),
    numeric: leap.numeric.replace(
      digitsOf(String(leap.month + 1), facts.digits),
      "{0}",
    ),
  };
}

const ISO_FORMATS: Record<string, string> = {
  Bh: "h B",
  Bhm: "h:mm B",
  Bhms: "h:mm:ss B",
  E: "ccc",
  EBh: "E, h B",
  EBhm: "E h:mm B",
  EBhms: "E h:mm:ss B",
  EEEEd: "d, EEEE",
  EHm: "E HH:mm",
  EHms: "E HH:mm:ss",
  Ed: "d, E",
  Eh: "E, h a",
  Ehm: "E h:mm a",
  Ehms: "E h:mm:ss a",
  Gy: "G y",
  GyM: "G y MMM",
  GyMEd: "G y MMM d, E",
  GyMMM: "G y MMM",
  GyMMMEEEEd: "G y MMM d, EEEE",
  GyMMMEd: "G y MMM d, E",
  GyMMMM: "G y MMMM",
  GyMMMMEd: "G y MMMM d, E",
  GyMMMMd: "G y MMMM d",
  GyMMMd: "G y MMM d",
  GyMd: "G y-MM-dd",
  H: "HH",
  HHmm: "HH:mm",
  HHmmO: "HH:mm O",
  HHmmOOOO: "HH:mm OOOO",
  HHmmss: "HH:mm:ss",
  HHmmssO: "HH:mm:ss O",
  HHmmssOOOO: "HH:mm:ss OOOO",
  HHmmssv: "HH:mm:ss v",
  HHmmssvvvv: "HH:mm:ss vvvv",
  HHmmssz: "HH:mm:ss z",
  HHmmsszzzz: "HH:mm:ss zzzz",
  HHmmv: "HH:mm v",
  HHmmvvvv: "HH:mm vvvv",
  HHmmz: "HH:mm z",
  HHmmzzzz: "HH:mm zzzz",
  Hm: "HH:mm",
  HmmO: "HH:mm O",
  HmmOOOO: "HH:mm OOOO",
  HmmssO: "H:mm:ss O",
  HmmssOOOO: "H:mm:ss OOOO",
  Hmmssv: "HH:mm:ss v",
  Hmmssvvvv: "HH:mm:ss vvvv",
  Hmmssz: "H:mm:ss z",
  Hmmsszzzz: "H:mm:ss zzzz",
  Hmmv: "HH:mm v",
  Hmmvvvv: "HH:mm vvvv",
  Hmmz: "HH:mm z",
  Hmmzzzz: "HH:mm zzzz",
  Hms: "HH:mm:ss",
  Hmsv: "HH:mm:ss v",
  Hmsvvvv: "HH:mm:ss vvvv",
  Hmv: "HH:mm v",
  Hmvvvv: "HH:mm vvvv",
  Hv: "HH v",
  M: "L",
  MEEEEd: "MM-dd, EEEE",
  MEd: "MM-dd, E",
  MMM: "LLL",
  MMMEEEEd: "MMM d, EEEE",
  MMMEd: "MMM d, E",
  MMMM: "LLLL",
  MMMMEEEEd: "MMMM d, EEEE",
  MMMMEd: "MMMM d, E",
  MMMMd: "MMMM d",
  MMMMdd: "MMMM dd",
  MMMd: "MMM d",
  MMMdd: "MMM dd",
  MMd: "MM-dd",
  MMdd: "MM-dd",
  Md: "MM-dd",
  Mdd: "MM-dd",
  S: "S",
  SS: "SS",
  SSS: "SSS",
  d: "d",
  h: "h a",
  hm: "h:mm a",
  hmmO: "h:mm a O",
  hmmOOOO: "h:mm a OOOO",
  hmmssO: "h:mm:ss a O",
  hmmssOOOO: "h:mm:ss a OOOO",
  hmmssv: "h:mm:ss a v",
  hmmssvvvv: "h:mm:ss a vvvv",
  hmmssz: "h:mm:ss a z",
  hmmsszzzz: "h:mm:ss a zzzz",
  hmmv: "h:mm a v",
  hmmvvvv: "h:mm a vvvv",
  hmmz: "h:mm a z",
  hmmzzzz: "h:mm a zzzz",
  hms: "h:mm:ss a",
  hmsv: "h:mm:ss a v",
  hmsvvvv: "h:mm:ss a vvvv",
  hmv: "h:mm a v",
  hmvvvv: "h:mm a vvvv",
  hv: "h a v",
  m: "m",
  mmss: "mm:ss",
  ms: "mm:ss",
  s: "s",
  y: "y",
  yM: "y-MM",
  yMEEEEd: "y-MM-dd, EEEE",
  yMEd: "y-MM-dd, E",
  yMM: "y-MM",
  yMMM: "y MMM",
  yMMMEEEEd: "y MMM d, EEEE",
  yMMMEd: "y MMM d, E",
  yMMMM: "y MMMM",
  yMMMMEEEEd: "y MMMM d, EEEE",
  yMMMMEd: "y MMMM d, E",
  yMMMMd: "y MMMM d",
  yMMMd: "y MMM d",
  yMMdd: "y-MM-dd",
  yMd: "y-MM-dd",
  yy: "yy",
  yyMMM: "yy MMM",
  yyMMMd: "yy MMM d",
};

export function isoFacts(raw: unknown): DateFacts {
  const facts = raw as DateFacts;
  return {
    ...facts,
    dateStyles: {
      full: "y MMMM d, EEEE",
      long: "y MMMM d",
      medium: "y MMM d",
      short: "y-MM-dd",
    },
    timeStyles: {
      full: "HH:mm:ss zzzz",
      long: "HH:mm:ss z",
      medium: "HH:mm:ss",
      short: "HH:mm",
    },
    formats: ISO_FORMATS,
  };
}

function calendarFields(
  facts: DateFacts,
  isGregorian: boolean,
  isSafari: boolean,
): Record<string, unknown> {
  const [narrow, short, long] = facts.eras;
  const cycle = styleCycle(facts.timeStyles);
  const eras: Widths<Record<string, string> | Array<string>> = isGregorian
    ? [gregorianEras(narrow), gregorianEras(short), gregorianEras(long)]
    : facts.eras;
  return {
    ...(isSafari && cycle != null && { hourCycle: cycle }),
    yearNames: facts.yearNames,
    leapMonthPatterns: leapPatterns(facts),
    era: named(eras),
    month: named(facts.months),
    monthStandalone: named(facts.standaloneMonths),
    dateFormat: facts.dateStyles,
    timeFormat: facts.timeStyles,
    dateTimeFormat: facts.glue,
    dateTimeFormatAtTime: facts.atTime,
    intervalFormats: dateIntervals(facts),
    intervalFormatTemplates: intervalTemplates(facts),
  };
}

function dateData(raw: DateFacts, context: Context): unknown {
  const facts = spacedFacts(raw);
  const [narrowEras, shortEras, longEras] = facts.eras;
  const eras = named([
    gregorianEras(narrowEras),
    gregorianEras(shortEras),
    gregorianEras(longEras),
  ]);
  const nu = [
    ...new Set([facts.nu, "latn", ...context.tables.numberingSystems]),
  ];
  const type = facts.calendar ?? "gregorian";
  const key = calendarKey(type);
  const overlay = type === "gregorian" ? null : context.calendar(type);
  const patch =
    overlay == null
      ? null
      : calendarPatch(
          overlay,
          context.days,
          type,
          context.tag,
          context.isSafari,
        );
  return {
    am: facts.am,
    pm: facts.pm,
    dayPeriods: named(facts.periods),
    dayPeriodRules: dayPeriodRules(context.tables, context.tag),
    weekday: named(facts.weekdays),
    weekdayStandalone: named(facts.standaloneWeekdays),
    era: eras,
    month: named(facts.months),
    timeZoneName: timeZoneNames(context),
    gmtFormat: facts.gmt,
    gmtZeroFormat: facts.gmtZero,
    hourFormat: facts.hourFormat,
    dateFormat: facts.dateStyles,
    timeFormat: facts.timeStyles,
    dateTimeFormat: facts.glue,
    dateTimeFormatAtTime: facts.atTime,
    intervalFormats: dateIntervals(facts),
    intervalFormatTemplates: intervalTemplates(facts),
    hourCycle: facts.hourCycle,
    hourCycle12: facts.hourCycle12,
    hourCycle24: facts.hourCycle24,
    nu,
    ca: patch == null ? ["gregory", "iso8601"] : [key, "gregory", "iso8601"],
    hc: [null, "h11", "h12", "h23", "h24"],
    monthStandalone: named(facts.standaloneMonths),
    formats: {
      gregory: formatSource(facts),
      ...(patch != null && { [key]: patch.formats }),
    },
    ...(patch != null && { calendarData: { [key]: patch.data } }),
  };
}

function gannen(
  facts: DateFacts,
  register: (table: DayTable) => number,
): DateFacts {
  const mark = dayMark("y", register({ digits: facts.digits, names: ["元"] }));
  return rewritten(facts, (pattern) =>
    pattern.includes("年")
      ? pattern.replaceAll(PATTERN_FIELD, (token) =>
          token === "y" ? mark : token,
        )
      : pattern,
  );
}

export function calendarPatch(
  raw: unknown,
  register: (table: DayTable) => number,
  type: string,
  tag: string,
  isSafari: boolean,
): { formats: FormatSource; data: Record<string, unknown> } {
  const marked = markedDays(spacedFacts(raw as DateFacts), register);
  const facts =
    type === "japanese" && tag.split("-", 1)[0] === "ja"
      ? gannen(marked, register)
      : marked;
  return {
    formats: formatSource(facts),
    data: calendarFields(facts, type === "iso8601", isSafari),
  };
}

export const HOSTED = new Set([
  "DateTimeFormat",
  "NumberFormat",
  "RelativeTimeFormat",
  "ListFormat",
  "DisplayNames",
]);

export function assemble(
  name: string,
  facts: unknown,
  context: Context,
): unknown {
  if (name === "DateTimeFormat") return dateData(facts as DateFacts, context);
  return null;
}
