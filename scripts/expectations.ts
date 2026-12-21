import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type Platform = "ios" | "android";

type Typing = { typed: Array<string>; elements: Array<string> };

export type Expectation = {
  item: string;
  bug: string;
  differences?: Array<string>;
  failing?: { rate: string; seen: string; symptoms: Array<string> };
  unstable?: { rate: string; seen: string } & (
    | Typing
    | { symptoms: Array<string> }
  );
};

export type Expectations = {
  items: Array<string>;
  symptoms: Record<string, string>;
  suites: Record<
    string,
    Partial<Record<Platform, Record<string, Expectation>>>
  >;
};

export const EXPECTATIONS = "tools/oracle/platform/device-expected.json";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function allExpectations(text?: string): Expectations {
  return JSON.parse(
    text ?? readFileSync(path.join(root, EXPECTATIONS), "utf8"),
  ) as Expectations;
}

export function expectedOf(
  { suites, symptoms }: Expectations,
  suite: string,
  platform: Platform,
): unknown {
  const entries = suites[suite]?.[platform] ?? {};
  const named = Object.values(entries).flatMap(({ failing, unstable }) => [
    ...(failing?.symptoms ?? []),
    ...(unstable != null && "symptoms" in unstable ? unstable.symptoms : []),
  ]);
  return [
    entries,
    [...new Set(named)]
      .toSorted((a, b) => a.localeCompare(b))
      .map((name) => [name, symptoms[name]]),
  ];
}

type Unstable = NonNullable<Expectation["unstable"]>;

function tolerated(unstable: Unstable): string {
  if ("symptoms" in unstable)
    return `failures by ${unstable.symptoms.join(" or ")}`;
  return `${unstable.typed.map((text) => `"${text}"`).join(" or ")} losing characters in ${unstable.elements.join(", ")}`;
}

export function unstableEntries(all: Expectations): Array<string> {
  const lines: Array<string> = [];
  for (const [suite, platforms] of Object.entries(all.suites))
    for (const [platform, units] of Object.entries(platforms))
      for (const [unit, { item, bug, unstable }] of Object.entries(units))
        if (unstable != null)
          lines.push(
            `${suite} unstable on ${platform}: ${unit === "*" ? "every unit" : unit} (${item}: ${bug}; seen in ${unstable.rate} on ${unstable.seen}); tolerated only: ${tolerated(unstable)}`,
          );
  return lines;
}

export function unstableRate(
  suite: string,
  platform: Platform,
  unit: string,
  all = allExpectations(),
): number | null {
  const rate = all.suites[suite]?.[platform]?.[unit]?.unstable?.rate ?? "";
  const match = /^(\d+) of (\d+)/.exec(rate);
  return match == null ? null : Number(match[1]) / Number(match[2]);
}

const SIGHTING = /^(.+): unstable entry (seen|absent) \(/;

export function unstableSightings(output: string): Record<string, boolean> {
  const sightings: Record<string, boolean> = {};
  for (const line of output.split("\n")) {
    const match = SIGHTING.exec(line);
    if (match?.[1] != null) sightings[match[1]] = match[2] === "seen";
  }
  return sightings;
}

function isLossy(text: string, typed: string): boolean {
  if (text.length >= typed.length) return false;
  let at = 0;
  for (const character of typed) if (text[at] === character) at += 1;
  return at === text.length;
}

function escape(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

type Typed = { element: string; side: string; text: string };

function typedIn(line: string, elements: Array<string>): Typed | null {
  for (const element of elements) {
    const [before = "", after = ""] = element.split("{typed}", 2);
    const match = new RegExp(
      String.raw`^([+-])\s+> ${escape(before)}([^"]*)${escape(after)}(?: \[.*\])?$`,
    ).exec(line);
    if (match != null)
      return { element, side: match[1] ?? "", text: match[2] ?? "" };
  }
  return null;
}

function typingLosses(
  lines: Array<string>,
  { typed, elements }: Typing,
): Set<string> {
  const found = new Map(lines.map((line) => [line, typedIn(line, elements)]));
  const losses = new Set<string>();
  for (const [line, one] of found) {
    if (one?.side !== "+") continue;
    for (const [other, two] of found)
      if (
        two?.side === "-" &&
        two.element === one.element &&
        typed.includes(two.text) &&
        isLossy(one.text, two.text)
      ) {
        losses.add(line);
        losses.add(other);
      }
    if (typed.some((text) => isLossy(one.text, text))) losses.add(line);
  }
  return losses;
}

type Judged = { counted: Array<string>; note: string };

function outsideSymptoms(
  lines: Array<string>,
  names: Array<string>,
  symptoms: Record<string, string>,
): Array<string> {
  const patterns = names.map((name) => new RegExp(symptoms[name] ?? "(?!)"));
  return lines.filter((line) =>
    patterns.every((pattern) => !pattern.test(line)),
  );
}

function judgeUnstable(
  lines: Array<string>,
  unstable: Unstable,
  about: string,
  symptoms: Record<string, string>,
): Judged {
  if ("symptoms" in unstable) {
    const counted = outsideSymptoms(lines, unstable.symptoms, symptoms);
    return {
      counted,
      note:
        counted.length > 0
          ? `differs outside its unstable entry (${about})`
          : `unstable entry ${lines.length > 0 ? "seen" : "absent"} (${about})`,
    };
  }
  const losses = typingLosses(lines, unstable);
  const counted = lines.filter((line) => !losses.has(line));
  return {
    counted,
    note:
      lines.length === 0
        ? ""
        : counted.length === 0
          ? `unstable, only typed characters lost (${about})`
          : `differs outside its unstable entry (${about})`,
  };
}

export function judge(
  lines: Array<string>,
  expectation: Expectation | undefined,
  symptoms: Record<string, string> = {},
): Judged {
  if (expectation == null) return { counted: lines, note: "" };
  const about = `${expectation.item}: ${expectation.bug}`;
  const { failing, unstable } = expectation;
  if (unstable != null) return judgeUnstable(lines, unstable, about, symptoms);
  if (lines.length === 0)
    return {
      counted: [`unexpected pass: delete this entry in ${EXPECTATIONS}`],
      note: "",
    };
  const isExact =
    JSON.stringify(lines) === JSON.stringify(expectation.differences ?? []);
  const counted =
    failing != null
      ? outsideSymptoms(lines, failing.symptoms, symptoms)
      : isExact
        ? []
        : lines;
  return {
    counted,
    note: `${counted.length > 0 ? "differs from its expectation" : "expected failure"} (${about})`,
  };
}

export function expectations(
  suite: string,
  platform: Platform,
): {
  judge: (unit: string, lines: Array<string>) => Array<string>;
  noted: Array<string>;
} {
  const all = allExpectations();
  const units = all.suites[suite]?.[platform] ?? {};
  const noted: Array<string> = [];
  return {
    noted,
    judge: (unit, lines) => {
      const { counted, note } = judge(
        lines,
        units[unit] ?? units["*"],
        all.symptoms,
      );
      if (note !== "") noted.push(`${unit}: ${note}`);
      return counted;
    },
  };
}

export function isNotRun(line: string): boolean {
  return /^(?: {2})?step \d+ of \d+ not run: /.test(line);
}

export function notRunLine(unit: string, steps: number): string {
  return `steps not run: ${steps} in ${unit}`;
}

export function stepsNotRun(output: string): Record<string, number> {
  const found: Record<string, number> = {};
  for (const [, steps, unit = ""] of output.matchAll(
    /^steps not run: (\d+) in (.+)$/gm,
  ))
    found[unit] = (found[unit] ?? 0) + Number(steps);
  return found;
}

export function failedChecks(
  unit: string,
  lines: Array<string>,
): Array<string> {
  const failed = lines
    .filter(
      (line) =>
        /^ {2}\S.*: wanted .*, got /.test(line) ||
        /^ {2}step \d+ of \d+ failed$/.test(line) ||
        isNotRun(line) ||
        /^\S.* FAILED(?: \(uiWaits \d+\))?$/.test(line),
    )
    .map((line) => line.trim().replace(/ \(uiWaits \d+\)$/, ""));
  return failed.length > 0 ? failed : [`${unit} FAILED`];
}
