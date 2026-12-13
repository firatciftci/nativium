import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import type { Area, Snapshot } from "#oracle/gaps/shared";
import { COMMANDS, FLAGS } from "#cli/commands";
import { OPERATIONS } from "#core/dev/protocol";
import { root, rustStrings } from "#oracle/css-probe";
import { readScope, readSnapshot } from "#oracle/gaps/shared";
import { css as webrefCss } from "#oracle/gaps/syntax";
import {
  DESCRIPTORS,
  UNSUPPORTED,
  UNSUPPORTED_CSS,
  UNSUPPORTED_HTML,
} from "#vite/web-support";
import { apiSections } from "./api.ts";

const reference = path.join(root, "documentation", "docs", "98-reference");

const LABELS = {
  property: "Property",
  values: "Values",
  rejected: "Not supported",
  shorthand: "Shorthand for {longhands}",
  noEffect: "Accepted, with no effect",
  unsupportedProperties: "These properties are not supported:",
  excluded:
    "These are left out on purpose, because iOS and Android have no equivalent:",
  feature: "Feature",
  reason: "Why",
  instead: "On iOS and Android",
  combinators: "These combinators are supported:",
  missingCombinators: "These combinators are not supported:",
  pseudoClasses: "These pseudo-classes are supported:",
  missingPseudoClasses: "These pseudo-classes are not supported:",
  pseudoElements: "These pseudo-elements are supported:",
  missingPseudoElements: "These pseudo-elements are not supported:",
  atRules: "The core applies these at-rules:",
  missingAtRules: "The core skips these at-rules and every rule inside them:",
  mediaFeatures: "Media queries support these features:",
  missingMediaFeatures: "Media queries don't support these features:",
  containerFeatures: "Container queries support these features:",
  missingContainerFeatures: "Container queries don't support these features:",
  display: "Elements whose default `display` is {display}:",
  missingElements: "These elements are not supported:",
  inputTypes: "`<input>` supports these types:",
  missingInputTypes: "`<input>` doesn't support these types:",
  missingAttributes: "These attributes and values are not supported:",
  svgElements: "Inline SVG supports these elements:",
  missingSvgElements: "Inline SVG doesn't support these elements:",
  mathmlElements: "These MathML elements are supported:",
  missingMathmlElements: "These MathML elements are not supported:",
  interfaces: "These interfaces are available:",
  missingInterfaces: "These interfaces are not available:",
  missingMembers: "These interfaces are available, but without these members:",
  interface: "Interface",
  members: "Missing members",
  warnedSelectors: "These selectors warn:",
  warnedAtRules: "These at-rules warn:",
  warnedMediaFeatures: "These media features warn:",
  warnedContainerFeatures: "These container features warn:",
  descriptors: "Declarations inside these at-rules never warn:",
  warnedElements: "These elements warn:",
  warnedAttributes: "These attributes warn:",
  warnedAttributeValues: "These attribute values warn:",
  flags: "Options:",
};

function code(values: Iterable<string>): string {
  return [...values].map((value) => `\`${value}\``).join(", ");
}

function cell(text: string): string {
  return text.replaceAll("|", String.raw`\|`);
}

function isVendor(name: string): boolean {
  return /^:{0,2}-/.test(name) || name.startsWith("@-");
}

function byName(a: string, b: string): number {
  return a.localeCompare(b);
}

type Entry = Snapshot["items"][string];

const snapshots = {
  css: snapshotOf("css"),
  html: snapshotOf("html"),
  api: snapshotOf("api"),
};

function snapshotOf(area: Area): Snapshot {
  const snapshot = readSnapshot(area);
  if (snapshot == null)
    throw new Error(`there is no ${area} snapshot: run pnpm web-gaps`);
  return snapshot;
}

function isMissing(entry: Entry): boolean {
  return entry.status === "gap";
}

function pick(area: Area, prefix: string): Array<[string, Entry]> {
  return Object.entries(snapshots[area].items)
    .filter(([id]) => id.startsWith(prefix))
    .map(([id, entry]): [string, Entry] => [id.slice(prefix.length), entry])
    .toSorted(([a], [b]) => byName(a, b));
}

function split(entries: Array<[string, Entry]>): {
  supported: Array<string>;
  missing: Array<string>;
} {
  return {
    supported: entries
      .filter(([, entry]) => entry.status === "supported")
      .map(([name]) => name),
    missing: entries
      .filter(([name, entry]) => isMissing(entry) && !isVendor(name))
      .map(([name]) => name),
  };
}

function lists(parts: Array<[string, Array<string>]>): Array<string> {
  return parts.flatMap(([label, items]) =>
    items.length === 0 ? [] : ["", label, "", code(items)],
  );
}

function feature(id: string): string {
  const [kind = "", rest = ""] = id.split(/:(.*)/s, 2);
  if (kind === "element") return `<${rest.replace(/^(?:svg|mathml) /, "")}>`;
  if (kind === "attribute" || kind === "attribute-value") {
    const [tag = "", attribute = ""] = rest.split(" ", 2);
    const [name, value] = attribute.split("=", 2);
    const shown = value == null ? name : `${name}="${value}"`;
    return tag === "*" ? (shown ?? "") : `<${tag} ${shown}>`;
  }
  if (kind === "media-feature" || kind === "container-feature")
    return `(${rest})`;
  if (kind === "descriptor") return rest;
  return rest.replace(/^(?:interface|member|static):/, "");
}

function excluded(area: Area, prefix: RegExp | string = ""): Array<string> {
  const rows = new Map<string, Array<string>>();
  const scope = Object.entries(readScope(area));
  for (const [id, entry] of scope) {
    if (entry.class === "BEYOND") continue;
    if (typeof prefix === "string" ? !id.startsWith(prefix) : !prefix.test(id))
      continue;
    const key = `${cell(entry.reason)} | ${cell(entry.fallback ?? "")}`;
    rows.set(key, [...(rows.get(key) ?? []), feature(id)]);
  }
  if (rows.size === 0) return [];
  return [
    "",
    "## Left out on purpose",
    "",
    LABELS.excluded,
    "",
    `| ${LABELS.feature} | ${LABELS.reason} | ${LABELS.instead} |`,
    "| --- | --- | --- |",
    ...[...rows].map(
      ([key, features]) => `| ${cell(code(new Set(features)))} | ${key} |`,
    ),
  ];
}

function propertyRow(
  name: string,
  entry: Entry,
  values: Array<[string, Entry]>,
  { isInert, parts }: { isInert: boolean; parts: Array<string> },
): string {
  const { supported, missing } = split(values);
  let shown = code(supported.length > 0 ? supported : [entry.example ?? ""]);
  let rejected = code(missing);
  if (isInert) {
    shown = LABELS.noEffect;
    rejected = "";
  } else if (parts.length > 0) {
    shown = LABELS.shorthand.replaceAll("{longhands}", () => code(parts));
    rejected = "";
  }
  return `| \`${name}\` | ${cell(shown)} | ${cell(rejected)} |`;
}

function cssProperties(): string {
  const noEffect = new Set(
    rustStrings("crates/core/src/style.rs", "const NO_EFFECT", "];"),
  );
  const longhands = new Map(
    webrefCss.properties.map((property) => [
      property.name,
      property.longhands ?? [],
    ]),
  );
  const properties = pick("css", "property:").filter(
    ([, entry]) => entry.chromium,
  );
  const supportedNames = new Set(
    properties
      .filter(([, entry]) => entry.status === "supported")
      .map(([name]) => name),
  );
  const values = new Map<string, Array<[string, Entry]>>();
  for (const [id, entry] of pick("css", "value:")) {
    const [name = "", token = ""] = id.split(" ", 2);
    values.set(name, [...(values.get(name) ?? []), [token, entry]]);
  }
  const groups = new Map<
    string,
    { rows: Array<string>; missing: Array<string> }
  >();
  for (const [name, entry] of properties) {
    const group = entry.group ?? "Other";
    const found = groups.get(group) ?? { rows: [], missing: [] };
    groups.set(group, found);
    if (entry.status !== "supported") {
      if (isMissing(entry) && !isVendor(name)) found.missing.push(name);
      continue;
    }
    const parts = (longhands.get(name) ?? []).filter((longhand) =>
      supportedNames.has(longhand),
    );
    found.rows.push(
      propertyRow(name, entry, values.get(name) ?? [], {
        isInert: noEffect.has(name),
        parts,
      }),
    );
  }
  const lines = [];
  for (const group of [...groups.keys()].toSorted(byName)) {
    const { rows, missing } = groups.get(group) ?? { rows: [], missing: [] };
    if (rows.length === 0 && missing.length === 0) continue;
    lines.push("", `## ${group}`);
    if (rows.length > 0)
      lines.push(
        "",
        `| ${LABELS.property} | ${LABELS.values} | ${LABELS.rejected} |`,
        "| --- | --- | --- |",
        ...rows,
      );
    lines.push(...lists([[LABELS.unsupportedProperties, missing]]));
  }
  return [...lines, ...excluded("css", "property:")].join("\n");
}

function isElement(name: string): boolean {
  return (
    name.startsWith("::") ||
    [":after", ":before", ":first-letter", ":first-line"].includes(name)
  );
}

function cssSelectors(): string {
  const selectors = pick("css", "selector:");
  const kind = (isKind: (name: string) => boolean): ReturnType<typeof split> =>
    split(selectors.filter(([name]) => isKind(name)));
  const combinators = kind((name) => !name.startsWith(":"));
  const classes = kind((name) => name.startsWith(":") && !isElement(name));
  const elements = kind(isElement);
  return [
    "",
    "## Combinators",
    ...lists([
      [LABELS.combinators, combinators.supported],
      [LABELS.missingCombinators, combinators.missing],
    ]),
    "",
    "## Pseudo-classes",
    ...lists([
      [LABELS.pseudoClasses, classes.supported],
      [LABELS.missingPseudoClasses, classes.missing],
    ]),
    "",
    "## Pseudo-elements",
    ...lists([
      [LABELS.pseudoElements, elements.supported],
      [LABELS.missingPseudoElements, elements.missing],
    ]),
    ...excluded("css", "selector:"),
  ].join("\n");
}

function cssAtRules(): string {
  const rules = split(pick("css", "at-rule:"));
  const media = split(pick("css", "media-feature:"));
  const container = split(pick("css", "container-feature:"));
  return [
    "",
    "## At-rules",
    ...lists([
      [LABELS.atRules, rules.supported],
      [LABELS.missingAtRules, rules.missing],
    ]),
    "",
    "## Media queries",
    ...lists([
      [LABELS.mediaFeatures, media.supported],
      [LABELS.missingMediaFeatures, media.missing],
    ]),
    "",
    "## Container queries",
    ...lists([
      [LABELS.containerFeatures, container.supported],
      [LABELS.missingContainerFeatures, container.missing],
    ]),
    ...excluded("css", /^(?:at-rule|media-feature|container-feature):/),
  ].join("\n");
}

function htmlElements(): string {
  const elements = pick("html", "element:");
  const byDisplay = new Map<string, Array<string>>();
  for (const [name, entry] of elements) {
    if (name.includes(" ") || entry.status !== "supported") continue;
    const display = entry.example?.split("|", 2)[1] ?? "inline";
    byDisplay.set(display, [...(byDisplay.get(display) ?? []), `<${name}>`]);
  }
  const namespace = (prefix: string): ReturnType<typeof split> => {
    const found = split(
      elements
        .filter(([name]) => name.startsWith(prefix))
        .map(([name, entry]): [string, Entry] => [
          `<${name.slice(prefix.length)}>`,
          entry,
        ]),
    );
    return prefix === ""
      ? {
          ...found,
          missing: found.missing.filter((name) => !name.includes(" ")),
        }
      : found;
  };
  const html = namespace("");
  const svg = namespace("svg ");
  const mathml = namespace("mathml ");
  const types = split(pick("html", "attribute-value:input type="));
  const attributes = Object.entries(snapshots.html.items)
    .filter(
      ([id, entry]) =>
        /^attribute(?:-value)?:/.test(id) &&
        isMissing(entry) &&
        !id.startsWith("attribute-value:input type="),
    )
    .map(([id]) => feature(id));
  return [
    "## Default display",
    ...[...byDisplay.keys()]
      .toSorted(byName)
      .flatMap((display) =>
        lists([
          [
            LABELS.display.replaceAll("{display}", () => `\`${display}\``),
            byDisplay.get(display) ?? [],
          ],
        ]),
      ),
    ...lists([[LABELS.missingElements, html.missing]]),
    "",
    "## Attributes",
    ...lists([
      [LABELS.inputTypes, types.supported],
      [LABELS.missingInputTypes, types.missing],
      [LABELS.missingAttributes, attributes],
    ]),
    "",
    "## SVG",
    ...lists([
      [LABELS.svgElements, svg.supported],
      [LABELS.missingSvgElements, svg.missing],
    ]),
    "",
    "## MathML",
    ...lists([
      [LABELS.mathmlElements, mathml.supported],
      [LABELS.missingMathmlElements, mathml.missing],
    ]),
    ...excluded("html"),
  ].join("\n");
}

function apiScope(prefix: string, title: string): Array<string> {
  const interfaces = split(pick("api", `${prefix}interface:`));
  const members = new Map<string, Array<string>>();
  for (const kind of ["member:", "static:"])
    for (const [id, entry] of pick("api", `${prefix}${kind}`)) {
      if (!isMissing(entry)) continue;
      const dot = id.lastIndexOf(".");
      const owner = id.slice(0, dot);
      members.set(owner, [...(members.get(owner) ?? []), id.slice(dot + 1)]);
    }
  const rows = [...members]
    .toSorted(([a], [b]) => byName(a, b))
    .map(([owner, names]) => `| \`${owner}\` | ${cell(code(names))} |`);
  return [
    "",
    `## ${title}`,
    ...lists([
      [LABELS.interfaces, interfaces.supported],
      [LABELS.missingInterfaces, interfaces.missing],
    ]),
    ...(rows.length === 0
      ? []
      : [
          "",
          LABELS.missingMembers,
          "",
          `| ${LABELS.interface} | ${LABELS.members} |`,
          "| --- | --- |",
          ...rows,
        ]),
  ];
}

function webApis(): string {
  return [
    ...apiScope("", "Window"),
    ...apiScope("worker-", "Workers"),
    ...excluded("api"),
  ].join("\n");
}

function cli(): string {
  const lines = [];
  for (const [name, command] of Object.entries(COMMANDS)) {
    const usage = ["nativium", name, command.args]
      .filter((part) => part !== "")
      .join(" ");
    lines.push(
      "",
      `## nativium ${name}`,
      "",
      command.summary,
      "",
      "```sh",
      usage,
      "```",
    );
    if (command.flags.length === 0) continue;
    lines.push("", LABELS.flags, "");
    for (const flag of command.flags) {
      const { value, summary } = FLAGS[flag];
      lines.push(
        `- \`--${flag}${value == null ? "" : ` ${value}`}\`: ${summary}`,
      );
    }
  }
  return lines.join("\n");
}

function driver(): string {
  const lines = [];
  for (const [name, operation] of Object.entries(OPERATIONS)) {
    const usage = ["nativium drive", name, operation.args]
      .filter((part) => part !== "")
      .join(" ");
    lines.push(
      "",
      `## ${name}`,
      "",
      operation.summary,
      "",
      "```sh",
      usage,
      "```",
    );
  }
  return lines.join("\n");
}

function warned(prefix: string): Array<string> {
  return [...UNSUPPORTED]
    .filter((id) => id.startsWith(prefix))
    .map((id) => feature(id));
}

function warnings(): Record<string, string> {
  return {
    "warning-unsupported-css": [
      "",
      "```",
      UNSUPPORTED_CSS,
      "```",
      ...lists([
        [LABELS.warnedSelectors, warned("selector:")],
        [LABELS.warnedAtRules, warned("at-rule:")],
        [LABELS.warnedMediaFeatures, warned("media-feature:")],
        [LABELS.warnedContainerFeatures, warned("container-feature:")],
        [LABELS.descriptors, [...DESCRIPTORS].map((name) => `@${name}`)],
      ]),
    ].join("\n"),
    "warning-unsupported-html": [
      "",
      "```",
      UNSUPPORTED_HTML,
      "```",
      ...lists([
        [LABELS.warnedElements, warned("element:")],
        [LABELS.warnedAttributes, warned("attribute:")],
        [LABELS.warnedAttributeValues, warned("attribute-value:")],
      ]),
    ].join("\n"),
  };
}

const sections: Record<string, string> = {
  "css-properties": cssProperties(),
  "css-selectors": cssSelectors(),
  "css-at-rules": cssAtRules(),
  "html-elements": htmlElements(),
  "web-apis": webApis(),
  cli: cli(),
  driver: driver(),
  ...warnings(),
  ...(await apiSections()),
};
const unplaced = new Set(Object.keys(sections));
for (const name of readdirSync(reference)) {
  if (!name.endsWith(".md")) continue;
  const file = path.join(reference, name);
  const text = readFileSync(file, "utf8");
  const filled = text.replaceAll(
    /(<!-- generated: ([\w-]+) -->\n)[\s\S]*?(<!-- end generated -->)/g,
    (_, start: string, key: string, end: string) => {
      const section = sections[key];
      if (section == null) throw new Error(`${name} names no section ${key}`);
      unplaced.delete(key);
      return `${start}\n${section.trim()}\n\n${end}`;
    },
  );
  if (filled === text) continue;
  writeFileSync(file, filled);
  process.stdout.write(`${path.relative(root, file)}\n`);
}
if (unplaced.size > 0)
  throw new Error(`no page has a place for ${[...unplaced].join(", ")}`);
