import { binding } from "@nativium/core/internal/binding";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ChromiumSide, Item } from "./shared.ts";
import { headless, load, root } from "./shared.ts";
import { css, example, tokens } from "./syntax.ts";

type Binding = {
  supports: (name: string, value: string) => boolean;
  Core: new () => {
    query: (scope: number, selector: string) => Array<number> | null;
  };
};
export type CssPlan = {
  properties: Array<[string, string | null]>;
  values: Array<[string, string, string]>;
  selectors: Array<[string, Array<string>]>;
  atRules: Array<[string, Array<string>]>;
  media: Array<string>;
  container: Array<[string, Array<string>]>;
  descriptors: Array<[string, string, string]>;
};
type CssResult = {
  properties: Array<[string, boolean]>;
  extra: Array<[string, string]>;
  values: Array<boolean>;
  selectors: Array<Array<string>>;
  atRules: Array<[string, boolean]>;
  media: Array<boolean>;
  container: Array<boolean>;
  descriptors: Array<boolean>;
};

const ARGUMENTS = [
  "a",
  "2n+1",
  "en",
  "ltr",
  "--a",
  "select",
  "*",
  "left",
  "1",
  "a, b",
];
const PRELUDES = [
  "",
  " a",
  " --a",
  " (min-width: 1px)",
  " (width > 1px)",
  " a b",
  " --a()",
  ' "a"',
  " url(a.css)",
];
const DESCRIPTOR_SAMPLES: Record<string, string> = {
  "@font-face font-variation-settings": '"wght" 400',
  "@property syntax": '"<length>"',
};
const mdnProperties = load<Record<string, { groups: Array<string> }>>(
  path.join(root, "node_modules", "mdn-data", "css", "properties.json"),
);

function specOf(href: string): string {
  return /\/\/[^/]+\/(?:csswg\/)?([^/#]+)/.exec(href)?.[1] ?? "other";
}

function series(spec: string): string {
  return spec.replace(/-\d+$/, "");
}

function propertyGroups(): (name: string) => string {
  const specs = new Map(
    css.properties.map((property) => [property.name, specOf(property.href)]),
  );
  const votes = new Map<string, Map<string, number>>();
  const vote = (key: string, group: string): void => {
    const tally = votes.get(key) ?? new Map<string, number>();
    tally.set(group, (tally.get(group) ?? 0) + 1);
    votes.set(key, tally);
  };
  for (const [name, spec] of specs) {
    const group = mdnProperties[name]?.groups.at(-1);
    if (group == null) continue;
    vote(spec, group);
    vote(series(spec), group);
  }
  const winner = (key: string): string | undefined =>
    [...(votes.get(key) ?? [])].toSorted((a, b) => b[1] - a[1])[0]?.[0];
  return (name) => {
    const spec = specs.get(name) ?? "";
    return (
      mdnProperties[name]?.groups.at(-1) ??
      winner(spec) ??
      winner(series(spec)) ??
      "Other"
    );
  };
}

function selectorKey(name: string): string {
  return name.replace(/^:+/, "").replace(/\(\)$/, "");
}

function valuePlan(): Array<[string, string, string]> {
  const values: Array<[string, string, string]> = [];
  for (const property of css.properties) {
    const { syntax } = property;
    if (
      syntax == null ||
      property.legacyAliasOf != null ||
      property.longhands != null
    )
      continue;
    const found = tokens(property.name, syntax);
    for (const token of found) {
      const sample = example(property.name, syntax, token);
      if (sample != null) values.push([property.name, token, sample]);
    }
  }
  return values;
}

function conditions(name: string, syntax: string | undefined): Array<string> {
  const sample = syntax == null ? null : example(name, syntax);
  return [
    `(${name})`,
    `scroll-state(${name})`,
    ...(sample == null ? [] : [`scroll-state(${name}: ${sample})`]),
  ];
}

export function cssPlan(): CssPlan {
  const descriptors: Array<[string, string, string]> = [];
  const media: Array<string> = [];
  const container: Array<[string, Array<string>]> = [];
  const pairs = css.atrules.flatMap((rule) =>
    (rule.descriptors ?? []).map((descriptor) => ({ rule, descriptor })),
  );
  for (const { rule, descriptor } of pairs) {
    const { name, syntax } = descriptor;
    const sample =
      DESCRIPTOR_SAMPLES[`${rule.name} ${name}`] ??
      (syntax == null ? null : example(name, syntax));
    if (rule.name === "@media") media.push(name);
    else if (rule.name === "@container")
      container.push([name, conditions(name, syntax)]);
    else if (sample != null) descriptors.push([rule.name, name, sample]);
  }
  return {
    properties: [
      ...new Map(
        css.properties.map((property) => {
          const syntax =
            property.syntax ??
            css.properties.find(
              (entry) => entry.name === property.legacyAliasOf,
            )?.syntax;
          return [
            property.name,
            syntax == null ? null : example(property.name, syntax),
          ];
        }),
      ),
    ],
    values: valuePlan(),
    selectors: css.selectors.map((selector) => [
      selector.name,
      selector.name.endsWith("()")
        ? ARGUMENTS.map(
            (argument) => `${selector.name.slice(0, -2)}(${argument})`,
          )
        : [
            /^[:&]/.test(selector.name)
              ? selector.name
              : `a ${selector.name} b`,
          ],
    ]),
    atRules: css.atrules.map((rule) => [
      rule.name,
      PRELUDES.flatMap((prelude) => [
        `${rule.name}${prelude} {}`,
        `${rule.name}${prelude} { syntax: "*"; inherits: false; }`,
        `${rule.name}${prelude};`,
      ]),
    ]),
    media,
    container,
    descriptors,
  };
}

export function cssChromium(plan: CssPlan): CssResult {
  const style = document.createElement("style");
  document.head.append(style);
  const sheet = style.sheet!;
  const canParse = (text: string): boolean => {
    try {
      sheet.insertRule(text, 0);
      const rule = sheet.cssRules[0];
      sheet.deleteRule(0);
      return rule != null;
    } catch {
      return false;
    }
  };
  const known = new Set(plan.properties.map(([name]) => name));
  const computed = getComputedStyle(document.documentElement);
  const initialOf = (name: string): string => {
    const value = computed.getPropertyValue(name);
    return CSS.supports(name, value) ? value : "initial";
  };
  const runtime = new Set<string>(getComputedStyle(document.documentElement));
  for (const key of Object.keys(CSSStyleDeclaration.prototype))
    runtime.add(
      key.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
    );
  const extra = [...runtime]
    .filter((name) => !known.has(name) && CSS.supports(name, "initial"))
    .map((name): [string, string] => [name, initialOf(name)]);
  const host = document.createElement("div");
  host.style.cssText =
    "container-type: size scroll-state; width: 100px; height: 100px";
  const probe = document.createElement("i");
  host.append(probe);
  document.body.append(host);
  const isMatching = (condition: string): boolean => {
    style.textContent = `@container ${condition} { i { --m: 1 } }`;
    return getComputedStyle(probe).getPropertyValue("--m") !== "";
  };
  const container = plan.container.map(([, conditions]) =>
    conditions.some(
      (condition) => isMatching(condition) !== isMatching(`not ${condition}`),
    ),
  );
  style.textContent = "";
  return {
    properties: plan.properties.map(([name, value]): [string, boolean] => [
      value != null && CSS.supports(name, value) ? value : initialOf(name),
      CSS.supports(name, "initial"),
    ]),
    extra,
    values: plan.values.map(([name, , value]) => CSS.supports(name, value)),
    selectors: plan.selectors.map(([, candidates]) =>
      candidates.filter(
        (candidate) =>
          CSS.supports(`selector(${candidate})`) ||
          canParse(`${candidate} {}`) ||
          canParse(`@page ${candidate} {}`),
      ),
    ),
    atRules: plan.atRules.map(([, candidates]) => {
      for (const candidate of candidates)
        if (canParse(candidate)) return [candidate, true];
      return [candidates[0] ?? "", false];
    }),
    media: plan.media.map(
      (name) =>
        matchMedia(`(${name})`).matches !== matchMedia(`not (${name})`).matches,
    ),
    container,
    descriptors: cssDescriptors(plan.descriptors),
  };
}

export function cssDescriptors(
  descriptors: Array<[string, string, string]>,
): Array<boolean> {
  const style = document.createElement("style");
  document.head.append(style);
  const sheet = style.sheet!;
  const preludes: Record<string, string> = {
    "@property": ' --a { syntax: "*"; inherits: false; initial-value: 0px;',
    "@counter-style": " a {",
    "@font-palette-values": " --a {",
  };
  const serialize = (rule: string, body: string): string | null => {
    try {
      sheet.insertRule(`${rule}${preludes[rule] ?? " {"}${body} }`, 0);
      const text = sheet.cssRules[0]?.cssText ?? null;
      sheet.deleteRule(0);
      return text;
    } catch {
      return null;
    }
  };
  const out = descriptors.map(([rule, name, value]) => {
    const text = serialize(rule, ` ${name}: ${value};`);
    return text != null && text !== serialize(rule, "");
  });
  style.remove();
  return out;
}

export function cssSide(plan: CssPlan, result: CssResult): ChromiumSide {
  const items: Array<Item> = [];
  const chromium: Array<boolean> = [];
  const add = (item: Item, isShipped: boolean): void => {
    items.push(item);
    chromium.push(isShipped);
  };
  const group = propertyGroups();
  for (const [index, [name]] of plan.properties.entries()) {
    const [value = "", isShipped = false] = result.properties[index] ?? [];
    add(
      {
        id: `property:${name}`,
        ...(value !== "" && { example: value }),
        bcd: `css.properties.${name}`,
        group: group(name),
      },
      isShipped,
    );
  }
  for (const [name, value] of result.extra)
    add(
      {
        id: `property:${name}`,
        ...(value !== "" && { example: value }),
        bcd: `css.properties.${name}`,
        group: group(name),
      },
      true,
    );
  for (const [index, [name, token, value]] of plan.values.entries())
    add(
      {
        id: `value:${name} ${token}`,
        example: value,
        parent: `property:${name}`,
        ...(/^[a-z-]+$/.test(token) && {
          bcd: `css.properties.${name}.${token}`,
        }),
      },
      result.values[index] ?? false,
    );
  for (const [index, [name, candidates]] of plan.selectors.entries()) {
    const accepted = result.selectors[index] ?? [];
    add(
      {
        id: `selector:${name}`,
        example: accepted[0] ?? candidates[0] ?? name,
        ...(accepted.length > 1 && { examples: accepted }),
        ...(name.startsWith(":") && {
          bcd: `css.selectors.${selectorKey(name)}`,
        }),
      },
      accepted.length > 0,
    );
  }
  for (const [index, [name]] of plan.atRules.entries()) {
    const [chosen = name, isShipped = false] = result.atRules[index] ?? [];
    add(
      {
        id: `at-rule:${name}`,
        example: chosen,
        bcd: `css.at-rules.${name.slice(1)}`,
      },
      isShipped,
    );
  }
  for (const [index, name] of plan.media.entries())
    add(
      { id: `media-feature:${name}`, bcd: `css.at-rules.media.${name}` },
      result.media[index] ?? false,
    );
  for (const [index, [name]] of plan.container.entries())
    add(
      {
        id: `container-feature:${name}`,
        bcd: `css.at-rules.container.${name}`,
      },
      result.container[index] ?? false,
    );
  for (const [index, [rule, name, value]] of plan.descriptors.entries())
    add(
      {
        id: `descriptor:${rule} ${name}`,
        example: value,
        bcd: `css.at-rules.${rule.slice(1)}.${name}`,
      },
      result.descriptors[index] ?? false,
    );
  return { items, chromium };
}

function rustStrings(file: string, start: string, end: string): Array<string> {
  const source = readFileSync(path.join(root, file), "utf8");
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from === -1 || to === -1)
    throw new Error(`${file}: cannot find ${start} … ${end}`);
  return [...source.slice(from, to).matchAll(/"([^"\\]+)"/g)].map(
    ([, value = ""]) => value,
  );
}

const LEGACY_ELEMENTS = new Set([
  "after",
  "before",
  "first-letter",
  "first-line",
]);

async function coreDescriptors(
  descriptors: Array<[string, [string, string, string]]>,
): Promise<Record<string, boolean>> {
  if (descriptors.length === 0) return {};
  await headless();
  const found = cssDescriptors(descriptors.map(([, check]) => check));
  return Object.fromEntries(
    descriptors.map(([id], index) => [id, found[index] ?? false]),
  );
}

export async function cssCore(
  items: Array<Item>,
): Promise<Record<string, boolean | null>> {
  const native = binding as Binding;
  const core = new native.Core();
  const never = new Set(
    rustStrings(
      "crates/core/src/select.rs",
      "const NEVER_PSEUDO_CLASSES",
      "];",
    ),
  );
  const unrendered = new Set(
    rustStrings(
      "crates/core/src/select.rs",
      "const UNRENDERED_PSEUDO_ELEMENTS",
      "];",
    ),
  );
  const named = new Set(
    rustStrings(
      "crates/core/src/select.rs",
      "fn parse_pseudo_element",
      "other =>",
    ),
  );
  const pages = new Set(
    rustStrings(
      "crates/core/src/css.rs",
      "fn page_selector",
      "_ => return Err",
    ).map((name) => `:${name}`),
  );
  const applied = new Set([
    ...rustStrings(
      "crates/core/src/css.rs",
      "impl<'i> AtRuleParser<'i> for SheetParser",
      "fn rule_without_block",
    ).map((name) => `@${name}`),
    "@import",
  ]);
  const container = new Set(
    rustStrings("crates/core/src/container.rs", "fn feature(", "fn value("),
  );
  const media = new Set(
    rustStrings("crates/core/src/style.rs", "fn media_feature", "fn media_op"),
  );
  const out: Record<string, boolean | null> = {};
  const properties: Array<string> = [];
  const descriptors: Array<[string, [string, string, string]]> = [];
  for (const item of items) {
    const [kind = "", ...rest] = item.id.split(":");
    const name = rest.join(":");
    const sample = item.example ?? "";
    switch (kind) {
      case "property": {
        out[item.id] =
          item.example == null ? null : native.supports(name, sample);
        properties.push(item.id);
        break;
      }
      case "value": {
        out[item.id] = native.supports(name.split(" ", 1)[0] ?? "", sample);
        break;
      }
      case "selector": {
        const key = selectorKey(name);
        const isElement = name.startsWith("::") || LEGACY_ELEMENTS.has(key);
        const isInert = isElement
          ? unrendered.has(key) ||
            (key.startsWith("-webkit-") && !named.has(key))
          : never.has(key);
        out[item.id] =
          pages.has(name) ||
          (!isInert &&
            (item.examples ?? [sample]).some(
              (candidate) => core.query(0, candidate) != null,
            ));
        break;
      }
      case "at-rule": {
        out[item.id] = applied.has(name);
        break;
      }
      case "media-feature": {
        out[item.id] = media.has(name.replace(/^(?:min|max)-/, ""));
        break;
      }
      case "container-feature": {
        out[item.id] = container.has(name);
        break;
      }
      case "descriptor": {
        const [rule = "", descriptor = ""] = name.split(" ", 2);
        descriptors.push([item.id, [rule, descriptor, sample]]);
        break;
      }
      default: {
        out[item.id] = null;
      }
    }
  }
  Object.assign(out, await coreDescriptors(descriptors));
  const valued = new Set(
    items
      .filter((item) => item.parent != null && out[item.id] === true)
      .map((item) => item.parent),
  );
  for (const id of properties) if (valued.has(id)) out[id] = true;
  return out;
}
