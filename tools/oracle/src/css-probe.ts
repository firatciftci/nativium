import { binding } from "@nativium/core/internal/binding";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

type MdnProperty = {
  syntax: string;
  status: string;
  groups: Array<string>;
  computed: string | Array<string>;
};
type Core = {
  query: (scope: number, selector: string) => Array<number> | null;
};
export type Binding = {
  supports: (name: string, value: string) => boolean;
  Core: new () => Core;
};
type Probe = { label: string; value: string };
export type Support = { accepted: Set<string>; refused: Set<string> };

export const root = path.resolve(import.meta.dirname, "../../..");
const require = createRequire(import.meta.url);
export const native = binding as Binding;
const properties = require("mdn-data/css/properties.json") as Record<
  string,
  MdnProperty
>;
const syntaxes = require("mdn-data/css/syntaxes.json") as Record<
  string,
  { syntax: string }
>;

const TYPES: Record<string, Array<string>> = {
  length: ["10px"],
  percentage: ["10%"],
  "length-percentage": ["10px", "10%"],
  number: ["1.5"],
  integer: ["2"],
  color: ["red"],
  time: ["1s"],
  angle: ["45deg"],
  string: ['"a"'],
  url: ['url("a.png")'],
  image: ["linear-gradient(red, blue)"],
  "custom-ident": ["name"],
  "dashed-ident": ["--name"],
  ratio: ["16 / 9"],
  flex: ["1fr"],
  resolution: ["2x"],
  "transform-list": ["rotate(45deg)"],
  "easing-function": ["ease-in", "cubic-bezier(0.1, 0.7, 1, 0.1)"],
  "family-name": ["Inter"],
  "generic-family": ["sans-serif"],
  shadow: ["0 1px 2px red"],
  "filter-function-list": ["blur(2px)"],
  "basic-shape": ["circle(50%)"],
  position: ["center"],
  "bg-position": ["center"],
  "counter-style-name": ["decimal"],
  "track-list": ["1fr 2fr"],
  "auto-track-list": ["repeat(auto-fill, 100px)"],
  "track-size": ["100px"],
  "line-names": ["[a]"],
  "grid-line": ["2"],
  "single-animation-name": ["spin"],
  "single-transition-property": ["opacity"],
};
const SAMPLES: Record<string, Array<string>> = {
  font: ["16px sans-serif"],
  "grid-template-areas": ['"a b"'],
  "grid-template": ['"a" 100px / 1fr'],
  grid: ["100px / 1fr"],
  "grid-area": ["1 / 2"],
  "grid-row": ["1 / 3"],
  "grid-column": ["1 / 3"],
  "border-radius": ["4px"],
  transition: ["opacity 1s"],
  animation: ["spin 1s"],
  "list-style": ["square inside"],
  "text-decoration": ["underline"],
  border: ["1px solid red"],
  outline: ["1px solid red"],
  background: ["red"],
  "font-family": ["Inter, sans-serif"],
  quotes: ['"a" "b"'],
  content: ['"a"'],
};

const CSS_WIDE_KEYWORDS = new Set([
  "inherit",
  "initial",
  "unset",
  "revert",
  "revert-layer",
]);

export function rustStrings(
  file: string,
  start: string,
  end: string,
): Array<string> {
  const source = readFileSync(path.join(root, file), "utf8");
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from === -1 || to === -1)
    throw new Error(`${file}: cannot find ${start} … ${end}`);
  const found = [...source.slice(from, to).matchAll(/"([^"\\]+)"/g)].map(
    ([, value = ""]) => value,
  );
  if (found.length === 0) throw new Error(`${file}: no strings after ${start}`);
  return found;
}

function tokens(syntax: string): Array<string> {
  return (syntax.match(/<'[^']+'>|<[^>]+>|[a-z][a-z0-9-]*\(?/gi) ?? []).filter(
    (token) => !token.endsWith("(") && !token.endsWith("()>"),
  );
}

const MODIFIERS: Record<string, string> = {
  safe: "safe center",
  unsafe: "unsafe center",
  first: "first baseline",
  last: "last baseline",
  mandatory: "x mandatory",
  proximity: "x proximity",
};

function tokenProbes(token: string, seen: Set<string>): Array<Probe> {
  if (token.startsWith("<'")) {
    const referenced = properties[token.slice(2, -2)];
    if (referenced == null || seen.has(token)) return [];
    return probes(referenced.syntax, new Set([...seen, token]));
  }
  if (!token.startsWith("<"))
    return CSS_WIDE_KEYWORDS.has(token)
      ? []
      : [{ label: token, value: MODIFIERS[token] ?? token }];
  const name = token.slice(1, -1).replace(/\s*\[.*$/, "");
  const samples = TYPES[name];
  if (samples != null)
    return samples.map((value) => ({ label: `<${name}>`, value }));
  const nested = syntaxes[name];
  if (nested == null || seen.has(name) || seen.size > 6) return [];
  return probes(nested.syntax, new Set([...seen, name]));
}

function probes(syntax: string, seen = new Set<string>()): Array<Probe> {
  return tokens(syntax).flatMap((token) => tokenProbes(token, seen));
}

function support(name: string, property: MdnProperty): Support | null {
  const accepted = new Set<string>();
  const refused = new Set<string>();
  for (const { label, value } of probes(property.syntax)) {
    const isPrefix = value === "auto" && name.startsWith("contain-intrinsic-");
    if (native.supports(name, isPrefix ? "auto 10px" : value)) {
      accepted.add(label);
      refused.delete(label);
    } else if (!accepted.has(label)) refused.add(label);
  }
  const samples = SAMPLES[name] ?? [];
  const passing = samples.filter((value) => native.supports(name, value));
  if (accepted.size === 0 && passing.length === 0) return null;
  if (accepted.size === 0) for (const value of passing) accepted.add(value);
  return { accepted, refused };
}

export function supportedProperties(
  isObsoleteIncluded = false,
): Map<string, Support> {
  const supported = new Map<string, Support>();
  const names = Object.keys(properties).toSorted((a, b) => a.localeCompare(b));
  for (const name of names) {
    const property = properties[name];
    if (
      property == null ||
      (!isObsoleteIncluded && property.status === "obsolete")
    )
      continue;
    const found = support(name, property);
    if (found != null) supported.set(name, found);
  }
  return supported;
}
