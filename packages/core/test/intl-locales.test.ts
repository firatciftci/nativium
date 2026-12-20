import { intlSource } from "@nativium/vite/internal/intl";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "vitest";
import { formatPattern, intervalPattern, SAMPLE_ENDS } from "#intl-data";
import { factsFrom, rawDate } from "./intl-host.ts";

const DATE = new Date(Date.UTC(2026, 11, 10, 9, 30, 5));

const OPTIONS: Array<Intl.DateTimeFormatOptions> = [
  { dateStyle: "full" },
  { dateStyle: "long", timeStyle: "short" },
  { dateStyle: "short" },
  { timeStyle: "medium" },
  { year: "numeric", month: "long", day: "numeric" },
  { month: "short", day: "numeric", weekday: "long" },
  { hour: "numeric", minute: "2-digit" },
  { hour: "numeric", minute: "2-digit", hour12: true },
  {},
];

const PROBES: Array<Intl.DateTimeFormatOptions> = [
  { dateStyle: "full" },
  { dateStyle: "long" },
  { dateStyle: "medium" },
  { dateStyle: "short" },
  { timeStyle: "full" },
  { timeStyle: "medium" },
  { timeStyle: "short" },
  { dateStyle: "long", timeStyle: "short" },
  { dateStyle: "full", timeStyle: "medium" },
  { dateStyle: "short", timeStyle: "short" },
  {},
  { year: "numeric", month: "long", day: "numeric" },
  { month: "short", day: "numeric" },
  { weekday: "long", month: "long", day: "numeric" },
  { year: "numeric", month: "2-digit", day: "2-digit" },
  { hour: "numeric", minute: "2-digit" },
  { hour: "numeric", minute: "2-digit", hour12: true },
  { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false },
  { month: "long" },
  { era: "long", year: "numeric" },
  { hour: "numeric", dayPeriod: "long" },
  {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  },
];

const PROBE_LOCALES = ["de", "ar", "ja", "hi"];

const SKEWED_FROM_NODE_CLDR = new Set(["ja 13", "hi 11"]);

function probe(locale: string): Array<string> {
  return PROBES.filter(
    (_, index) => !SKEWED_FROM_NODE_CLDR.has(`${locale} ${index}`),
  ).map((options) =>
    chromium(
      new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(
        DATE,
      ),
    ),
  );
}

function chromium(text: string): string {
  return text.replaceAll(/[\u{2009}\u{202F}]/gu, " ");
}

function deficient(): unknown {
  const Native = Intl.DateTimeFormat;
  return Object.assign(
    (locales?: string, options?: object): object => {
      const instance = new Native(locales, options);
      return {
        format: (date: Date) => instance.format(date),
        resolvedOptions: () => instance.resolvedOptions(),
      };
    },
    {
      supportedLocalesOf: (locales: Array<string>) =>
        Native.supportedLocalesOf(locales),
    },
  );
}

const PATCHABLE: Array<object> = [
  Intl,
  String.prototype,
  Number.prototype,
  BigInt.prototype,
  Date.prototype,
  Array.prototype,
];

function snapshotGlobals(): () => void {
  const saved = PATCHABLE.map(
    (target) =>
      [
        target,
        new Map(
          Reflect.ownKeys(target).map((key) => [
            key,
            Object.getOwnPropertyDescriptor(target, key),
          ]),
        ),
      ] as const,
  );
  return () => {
    for (const [target, descriptors] of saved) {
      for (const key of Reflect.ownKeys(target))
        if (!descriptors.has(key)) Reflect.deleteProperty(target, key);
      for (const [key, descriptor] of descriptors)
        if (descriptor != null) Reflect.defineProperty(target, key, descriptor);
    }
  };
}

async function withHost(
  languages: Array<string>,
  intlData: (kind: string, locale: string, request: string) => string,
  run: () => void,
  platform?: string,
): Promise<void> {
  const restore = snapshotGlobals();
  const directory = mkdtempSync(path.join(tmpdir(), "sn-intl-locales-"));
  const file = path.join(directory, "intl.mjs");
  writeFileSync(file, await intlSource(["en"]));
  try {
    Reflect.set(globalThis, "__nativium", { languages, intlData, platform });
    Object.defineProperty(Intl, "DateTimeFormat", {
      value: deficient(),
      writable: true,
      configurable: true,
    });
    await import(pathToFileURL(file).href);
    run();
  } finally {
    Reflect.deleteProperty(globalThis, "__nativium");
    restore();
    rmSync(directory, { recursive: true, force: true });
  }
}

it("builds a device locale's date data from the host's facts, as Chromium formats it", async () => {
  const expected = OPTIONS.map((options) =>
    new Intl.DateTimeFormat("tr-TR", { ...options, timeZone: "UTC" }).format(
      DATE,
    ),
  );
  const expectedRange = new Intl.DateTimeFormat("tr-TR", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  })
    .formatRange(DATE, new Date(Date.UTC(2026, 11, 14)))
    .replaceAll(/[\u{2009}\u{202F}]/gu, " ");
  const probed = PROBE_LOCALES.map((locale) => probe(locale));
  const raws = new Map(
    ["tr", ...PROBE_LOCALES].map((locale) => [locale, rawDate(locale)]),
  );
  const calls: Array<string> = [];
  await withHost(
    ["tr-TR", "en-US"],
    (kind, locale, request) => {
      calls.push(`${kind} ${locale}`);
      const raw = raws.get(locale.split("-", 1)[0] ?? "");
      if (kind === "zone" && raw != null) {
        const { zone } = JSON.parse(request) as { zone: string };
        return JSON.stringify(raw.timeZoneName[zone] ?? null);
      }
      if (kind !== "DateTimeFormat" || raw == null) return "";
      return JSON.stringify(
        factsFrom(raw, JSON.parse(request) as { skeletons: Array<string> }),
      );
    },
    () => {
      expect(
        OPTIONS.map((options) =>
          new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" })
            .format(DATE)
            .replaceAll("\u{202F}", " "),
        ),
      ).toEqual(expected);
      expect(new Intl.DateTimeFormat().resolvedOptions().locale).toBe("tr-TR");
      expect(
        new Intl.DateTimeFormat("tr-TR", {
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        }).formatRange(DATE, new Date(Date.UTC(2026, 11, 14))),
      ).toBe(expectedRange);
      expect(DATE.toLocaleDateString("tr", { timeZone: "UTC" })).toBe(
        expected[2],
      );
      expect(
        new Intl.DateTimeFormat("en-US", { timeZone: "UTC" }).format(DATE),
      ).toBe("12/10/2026");
      expect(new Intl.DateTimeFormat("en-US").resolvedOptions().locale).toBe(
        "en-US",
      );
      expect(PROBE_LOCALES.map((locale) => probe(locale))).toEqual(probed);
      expect(
        calls.filter((call) => call === "DateTimeFormat tr-TR"),
      ).toHaveLength(1);
      expect(calls).toContain("DateTimeFormat en-US");
      expect(Intl.DateTimeFormat.supportedLocalesOf(["ja", "xx"])).toEqual([
        "ja",
      ]);
    },
  );
}, 60_000);

function buddhist(time: number): Array<number> {
  const date = new Date(time);
  return [
    0,
    date.getUTCFullYear() + 543,
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCDay(),
  ];
}

it("formats in a locale's default calendar with the host's calendar facts", async () => {
  const raw = rawDate("th");
  await withHost(
    ["th-TH"],
    (kind, _, request) => {
      const parsed = JSON.parse(request) as {
        calendar?: string;
        skeletons: Array<string>;
        start: number;
        ends: Record<string, number>;
        time: number;
      };
      if (kind === "calendarDate") return JSON.stringify(buddhist(parsed.time));
      if (kind !== "DateTimeFormat") return "";
      const facts = factsFrom(raw, parsed);
      if (parsed.calendar == null)
        return JSON.stringify({ ...facts, calendar: "buddhist" });
      const dates: Record<string, Array<number>> = {};
      for (const time of [parsed.start, ...Object.values(parsed.ends)])
        dates[String(time)] = buddhist(time);
      return JSON.stringify({
        ...facts,
        eras: [["พ.ศ."], ["พ.ศ."], ["พุทธศักราช"]],
        dates,
      });
    },
    () => {
      const long = { dateStyle: "long", timeZone: "UTC" } as const;
      expect(
        new Intl.DateTimeFormat("th", long).resolvedOptions().calendar,
      ).toBe("buddhist");
      expect(new Intl.DateTimeFormat("th", long).format(DATE)).toBe(
        "10 ธันวาคม พ.ศ. 2569",
      );
      expect(
        new Intl.DateTimeFormat("th-u-ca-gregory", long).format(DATE),
      ).toBe("10 ธันวาคม ค.ศ. 2026");
      expect(
        new Intl.DateTimeFormat("th", {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }).formatRange(DATE, new Date(Date.UTC(2027, 0, 14))),
      ).toBe("ธันวาคม 2569 – มกราคม 2570");
    },
  );
}, 60_000);

it("derives interval patterns from the formatted samples a platform gives back", () => {
  const raw = rawDate("tr");
  const facts = factsFrom(raw, { skeletons: Object.keys(raw.formats.gregory) });
  const pattern = facts.formats.MMMd ?? "";
  expect(formatPattern(facts, pattern, Date.UTC(2026, 2, 4))).toEqual([
    ["d", "4"],
    ["", " "],
    ["MMM", "Mar"],
  ]);
  expect(intervalPattern(facts, pattern, "4–27 Mar", SAMPLE_ENDS.d ?? 0)).toBe(
    "d–d MMM",
  );
  expect(
    intervalPattern(facts, pattern, "4 Mar – 27 May", SAMPLE_ENDS.M ?? 0),
  ).toBe("d MMM – d MMM");
  expect(
    intervalPattern(
      facts,
      "d MMMM y",
      "4 Mart – 27 Mayıs 2026",
      SAMPLE_ENDS.M ?? 0,
    ),
  ).toBe("d MMMM – d MMMM y");
  expect(
    intervalPattern(
      facts,
      "d.MM",
      "04.03.2026 – 27.05.2031",
      SAMPLE_ENDS.y ?? 0,
    ),
  ).toBe("dd.MM.y – dd.MM.y");
});

it("formats each sample field once per locale while deriving interval patterns", () => {
  const raw = rawDate("tr");
  const facts = factsFrom(raw, { skeletons: Object.keys(raw.formats.gregory) });
  const derive = (): Array<string | null> =>
    ["d MMM", "d MMMM y", "d.MM.y", "HH:mm"].flatMap((pattern) =>
      Object.values(SAMPLE_ENDS).map((end) =>
        intervalPattern(facts, pattern, "4 Mar – 27 May", end),
      ),
    );
  const first = derive();
  const formatted = vi.spyOn(Date.prototype, "getUTCFullYear");
  const second = derive();
  const count = formatted.mock.calls.length;
  formatted.mockRestore();
  expect(second).toEqual(first);
  expect(count).toBe(0);
});

const NativeDateTimeFormat = Intl.DateTimeFormat;

function byName(a: string, b: string): number {
  return a.localeCompare(b);
}

function offsetAt(zone: Intl.DateTimeFormat, time: number): number {
  const name =
    zone.formatToParts(time).find((part) => part.type === "timeZoneName")
      ?.value ?? "";
  const match = /GMT(?:([+-])(\d\d):(\d\d)(?::(\d\d))?)?/.exec(name);
  if (match?.[1] == null) return 0;
  const seconds =
    Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0);
  return match[1] === "-" ? -seconds : seconds;
}

function platformOffsets(name: string, from: number, to: number): string {
  const zone = new NativeDateTimeFormat("en-US", {
    timeZone: name,
    timeZoneName: "longOffset",
  });
  const rows: Array<[number | null, number, number]> = [
    [null, offsetAt(zone, from), 0],
  ];
  const week = 7 * 86_400_000;
  for (let time = from; time < to; time += week) {
    const before = offsetAt(zone, time);
    if (offsetAt(zone, time + week) === before) continue;
    let low = time;
    let high = time + week;
    while (high - low > 1000) {
      const middle = Math.floor((low + high) / 2000) * 1000;
      if (offsetAt(zone, middle) === before) low = middle;
      else high = middle;
    }
    const offset = offsetAt(zone, high);
    rows.push([high / 1000, offset, offset > before ? 1 : 0]);
  }
  return JSON.stringify(rows);
}

it("takes time zone offsets from the platform instead of bundled zone data", async () => {
  const zones = ["America/New_York", "Asia/Kolkata", "Australia/Lord_Howe"];
  const times = [
    Date.UTC(1880, 0, 1, 12),
    Date.UTC(1944, 5, 6, 9, 30),
    Date.UTC(2026, 0, 15, 15, 5),
    Date.UTC(2026, 6, 15, 15, 5),
    Date.UTC(2150, 6, 1, 1, 0),
  ];
  const options = {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  } as const;
  const format = (zone: string, time: number): string =>
    new Intl.DateTimeFormat("en-US", { ...options, timeZone: zone }).format(
      time,
    );
  const expected = zones.flatMap((zone) =>
    times.map((time) => format(zone, time)),
  );
  const asked: Array<string> = [];
  const raw = rawDate("en");
  await withHost(
    ["en-US"],
    (kind, _, request) => {
      const parsed = JSON.parse(request) as {
        zone: string;
        skeletons: Array<string>;
      };
      if (kind === "zoneOffsets") {
        asked.push(parsed.zone);
        return platformOffsets(
          parsed.zone,
          Date.UTC(1800, 0, 1),
          Date.UTC(2200, 0, 1),
        );
      }
      if (kind === "DateTimeFormat")
        return JSON.stringify(factsFrom(raw, parsed));
      return "";
    },
    () => {
      expect(
        zones.flatMap((zone) => times.map((time) => format(zone, time))),
      ).toEqual(expected);
      expect(asked.toSorted(byName)).toEqual(zones.toSorted(byName));
      for (const zone of [
        "Asia/Kolkata",
        "US/Eastern",
        "Etc/UTC",
        "europe/kyiv",
        "Atlantic/Reykjavik",
      ])
        expect(
          new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions()
            .timeZone,
        ).toBe(
          new NativeDateTimeFormat("en-US", {
            timeZone: zone,
          }).resolvedOptions().timeZone,
        );
      expect(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "UTC",
          timeZoneName: "shortOffset",
        }).format(0),
      ).toBe("1/1/1970, GMT");
    },
  );
}, 60_000);

const STEMS = [..."甲乙丙丁戊己庚辛壬癸"];
const BRANCHES = [..."子丑寅卯辰巳午未申酉戌亥"];
const CHINESE_DAYS = [
  "初一",
  "初二",
  "初三",
  "初四",
  "初五",
  "初六",
  "初七",
  "初八",
  "初九",
  "初十",
  "十一",
  "十二",
  "十三",
  "十四",
  "十五",
  "十六",
  "十七",
  "十八",
  "十九",
  "二十",
  "廿一",
  "廿二",
  "廿三",
  "廿四",
  "廿五",
  "廿六",
  "廿七",
  "廿八",
  "廿九",
  "三十",
];

function safariCalendar(
  tag: string,
  calendar: string,
  facts: ReturnType<typeof factsFrom>,
): object {
  if (calendar === "iso8601")
    return {
      ...facts,
      dateStyles: { ...facts.dateStyles, short: "y-MM-dd" },
      timeStyles: {
        full: "HH:mm:ss zzzz",
        long: "HH:mm:ss z",
        medium: "HH:mm:ss",
        short: "HH:mm",
      },
      formats: { ...facts.formats, Gy: "G y" },
    };
  if (calendar === "buddhist")
    return { ...facts, eras: [["BE"], ["BE"], ["仏暦"]] };
  if (calendar === "islamic-tbla")
    return {
      ...facts,
      eras: [["AH"], ["AH"], ["Anno Hegirae"]],
      dateStyles: { ...facts.dateStyles, long: "MMMM d, y G" },
      months: [0, 1, 2].map(() => [
        "Muharram",
        "Safar",
        "Rabiʻ I",
        "Rabiʻ II",
        "Jumada I",
        "Jumada II",
        "Rajab",
        "Shaʻban",
        "Ramadan",
        "Shawwal",
        "Dhuʻl-Qiʻdah",
        "Dhuʻl-Hijjah",
      ]),
    };
  if (calendar === "chinese" && tag.split("-", 1)[0] === "zh")
    return {
      ...facts,
      eras: [["0"], ["0"], ["0"]],
      dateStyles: { ...facts.dateStyles, long: "rU年MMMddd" },
      months: [0, 1, 2].map(() => [
        "正月",
        "二月",
        "三月",
        "四月",
        "五月",
        "六月",
        "七月",
        "八月",
        "九月",
        "十月",
        "冬月",
        "腊月",
      ]),
      yearNames: Array.from(
        { length: 60 },
        (_, index) => `${STEMS[index % 10]}${BRANCHES[index % 12]}`,
      ),
      days: {
        d: Array.from({ length: 30 }, (_, index) => String(index + 1)),
        ddd: CHINESE_DAYS,
      },
    };
  return facts;
}

const CALENDAR_DATES: Record<string, Array<number>> = {
  buddhist: [0, 2569, 11, 10, 4],
  chinese: [78, 43, 9, 21, 4, 0, 9, 2026],
  "islamic-tbla": [0, 1448, 5, 20, 4],
};

function inUtc(
  tag: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(tag, { ...options, timeZone: "UTC" });
}

it("formats non-Gregorian calendars as Safari does on iOS", async () => {
  const requested: Array<string> = [];
  await withHost(
    ["en-US"],
    (kind, tag, request) => {
      const parsed = JSON.parse(request) as {
        calendar?: string;
        skeletons: Array<string>;
      };
      if (kind === "calendarDate")
        return JSON.stringify(CALENDAR_DATES[parsed.calendar ?? ""] ?? []);
      if (kind !== "DateTimeFormat") return "";
      requested.push(parsed.calendar ?? "");
      const facts = factsFrom(rawDate(tag.split("-", 1)[0] ?? tag), parsed);
      return JSON.stringify(
        parsed.calendar == null
          ? facts
          : safariCalendar(tag, parsed.calendar, facts),
      );
    },
    () => {
      expect(
        inUtc("en-u-ca-iso8601", {
          dateStyle: "short",
          timeStyle: "short",
        }).format(DATE),
      ).toBe("2026-12-10, 09:30");
      expect(
        inUtc("ja-u-ca-iso8601", { era: "short", year: "numeric" }).format(
          DATE,
        ),
      ).toBe("西暦 2026");
      expect(
        inUtc("ja-u-ca-buddhist", { era: "short", year: "numeric" }).format(
          DATE,
        ),
      ).toBe("BE2569年");
      expect(inUtc("zh-u-ca-chinese", { dateStyle: "long" }).format(DATE)).toBe(
        "2026丙午年十月廿一",
      );
      const islamic = inUtc("en-u-ca-islamic", { dateStyle: "long" });
      expect(islamic.resolvedOptions().calendar).toBe("islamic-tbla");
      expect(islamic.format(DATE)).toBe("Jumada II 20, 1448 AH");
      expect(requested).toContain("islamic-tbla");
    },
    "ios",
  );
}, 60_000);

it("formats the ISO 8601 calendar as Chromium does", async () => {
  const locales = ["en", "de", "ja", "ko", "hi"];
  const probes = PROBES.filter((options) => options.era == null);
  const expected = locales.flatMap((locale) =>
    probes.map((options) =>
      chromium(
        new Intl.DateTimeFormat(`${locale}-u-ca-iso8601`, {
          ...options,
          timeZone: "UTC",
        }).format(DATE),
      ),
    ),
  );
  await withHost(
    ["en-US"],
    (kind, tag, request) => {
      const raw = rawDate(tag.split("-", 1)[0] ?? tag);
      const parsed = JSON.parse(request) as {
        skeletons: Array<string>;
        zone: string;
      };
      if (kind === "zone")
        return JSON.stringify(raw.timeZoneName[parsed.zone] ?? null);
      return kind === "DateTimeFormat"
        ? JSON.stringify(factsFrom(raw, parsed))
        : "";
    },
    () => {
      expect(
        locales.flatMap((locale) =>
          probes.map((options) =>
            chromium(
              new Intl.DateTimeFormat(`${locale}-u-ca-iso8601`, {
                ...options,
                timeZone: "UTC",
              }).format(DATE),
            ),
          ),
        ),
      ).toEqual(expected);
      expect(
        new Intl.DateTimeFormat("en-u-ca-iso8601", {
          era: "long",
          year: "numeric",
          timeZone: "UTC",
        }).format(DATE),
      ).toBe("Anno Domini 2026");
    },
  );
}, 60_000);
