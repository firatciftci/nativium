import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type Platform = "ios" | "android";

export type Expectation = {
  item: string;
  bug: string;
  differences?: Array<string>;
  unstable?: {
    rate: string;
    seen: string;
    typed: Array<string>;
    elements: Array<string>;
  };
};

export type Expectations = {
  items: Array<string>;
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

export function unstableEntries(all: Expectations): Array<string> {
  const lines: Array<string> = [];
  for (const [suite, platforms] of Object.entries(all.suites))
    for (const [platform, units] of Object.entries(platforms))
      for (const [unit, { item, bug, unstable }] of Object.entries(units))
        if (unstable != null)
          lines.push(
            `${suite} unstable on ${platform}: ${unit === "*" ? "every unit" : unit} (${item}: ${bug}; seen in ${unstable.rate} on ${unstable.seen}); tolerated only: ${unstable.typed.map((text) => `"${text}"`).join(" or ")} losing characters in ${unstable.elements.join(", ")}`,
          );
  return lines;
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
  { typed, elements }: NonNullable<Expectation["unstable"]>,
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

export function judge(
  lines: Array<string>,
  expectation: Expectation | undefined,
): { counted: Array<string>; note: string } {
  if (expectation == null) return { counted: lines, note: "" };
  const about = `${expectation.item}: ${expectation.bug}`;
  const { unstable } = expectation;
  if (unstable != null) {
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
  if (lines.length === 0)
    return {
      counted: [`unexpected pass: delete this entry in ${EXPECTATIONS}`],
      note: "",
    };
  if (JSON.stringify(lines) === JSON.stringify(expectation.differences ?? []))
    return { counted: [], note: `expected failure (${about})` };
  return { counted: lines, note: `differs from its expectation (${about})` };
}

export function expectations(
  suite: string,
  platform: Platform,
): {
  judge: (unit: string, lines: Array<string>) => Array<string>;
  noted: Array<string>;
} {
  const units = allExpectations().suites[suite]?.[platform] ?? {};
  const noted: Array<string> = [];
  return {
    noted,
    judge: (unit, lines) => {
      const { counted, note } = judge(lines, units[unit] ?? units["*"]);
      if (note !== "") noted.push(`${unit}: ${note}`);
      return counted;
    },
  };
}
