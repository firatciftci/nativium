import { readOn } from "#web/events";
import type { Emit, Nodes } from "./dom.ts";

type Range = {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
};

type Located = {
  rule: CSSStyleRule;
  sheetId: string;
  line: number;
  selectorRange: Range;
  styleRange: Range;
  order: number;
};

type Sheet = { id: string; text: string; rules: Array<Located> };

const INLINE = "inline:";

function grouped(rule: CSSRule): Array<CSSRule> | null {
  const inner: unknown = Reflect.get(rule, "cssRules");
  if (inner == null || typeof inner !== "object") return null;
  const media: unknown = Reflect.get(rule, "media");
  const condition =
    media == null ? null : String(Reflect.get(media, "mediaText"));
  if (
    condition != null &&
    condition !== "" &&
    typeof matchMedia === "function" &&
    !matchMedia(condition).matches
  )
    return [];
  return [...(inner as CSSRuleList)];
}

function flatten(rules: Iterable<CSSRule>): Array<CSSStyleRule> {
  const flat: Array<CSSStyleRule> = [];
  for (const rule of rules) {
    if ("selectorText" in rule) {
      flat.push(rule as CSSStyleRule);
      continue;
    }
    const inner = grouped(rule);
    if (inner != null) flat.push(...flatten(inner));
  }
  return flat;
}

function rulesOf(sheet: CSSStyleSheet): Array<CSSRule> {
  try {
    return [...sheet.cssRules];
  } catch {
    return [];
  }
}

export function splitSelectors(text: string): Array<string> {
  const parts: Array<string> = [];
  let depth = 0;
  let start = 0;
  for (const [index, character] of [...text].entries()) {
    if (character === "(" || character === "[") depth++;
    else if (character === ")" || character === "]") depth--;
    else if (character === "," && depth === 0) {
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts;
}

export function specificity(selector: string): Weight {
  const plain = selector
    .replaceAll(/\[[^\]]*\]/g, ".a")
    .replaceAll(/::?(?:before|after|first-line|first-letter)\b/g, " e")
    .replaceAll(/:(?:not|is|has)\(([^)]*)\)/g, " $1")
    .replaceAll(/:where\([^)]*\)/g, "")
    .replaceAll(/\([^)]*\)/g, "");
  const ids = plain.match(/#[\w-]+/g)?.length ?? 0;
  const classes = plain.match(/[.:][\w-]+/g)?.length ?? 0;
  const types =
    plain.replaceAll(/[#.:][\w-]+/g, " ").match(/(?:^|[\s>+~])[a-z][\w-]*/gi)
      ?.length ?? 0;
  return [ids, classes, types];
}

type Weight = [number, number, number];

function compare(a: Weight, b: Weight): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function line(index: number, start: number, end: number): Range {
  return {
    startLine: index,
    startColumn: start,
    endLine: index,
    endColumn: end,
  };
}

type Match = {
  selectors: Array<string>;
  indices: Array<number>;
  weight: Weight;
};

function isMatching(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
}

function matchRule(element: Element, text: string): Match | null {
  const selectors = splitSelectors(text);
  const indices: Array<number> = [];
  let weight: Weight = [0, 0, 0];
  for (const [index, selector] of selectors.entries()) {
    if (!isMatching(element, selector)) continue;
    indices.push(index);
    const own = specificity(selector);
    if (compare(own, weight) > 0) weight = own;
  }
  return indices.length === 0 ? null : { selectors, indices, weight };
}

export class Styles {
  private sheets: Array<Sheet> = [];
  private readonly nodes: Nodes;
  private readonly emit: Emit;
  private isEnabled = false;

  constructor(nodes: Nodes, emit: Emit) {
    this.nodes = nodes;
    this.emit = emit;
  }

  private collect(): Array<Sheet> {
    const known = new Set(this.sheets.map((sheet) => sheet.id));
    const documentSheets = [...document.styleSheets];
    this.sheets = documentSheets.map((sheet, index) => {
      const id = `sheet:${index}`;
      const lines: Array<string> = [];
      const rules: Array<Located> = [];
      const flat = flatten(rulesOf(sheet));
      for (const rule of flat) {
        const selector = rule.selectorText;
        const style = rule.style.cssText;
        const at = lines.length;
        const open = selector.length + 3;
        lines.push(`${selector} { ${style} }`);
        rules.push({
          rule,
          sheetId: id,
          line: at,
          selectorRange: line(at, 0, selector.length),
          styleRange: line(at, open, open + style.length),
          order: rules.length,
        });
      }
      return { id, text: lines.join("\n"), rules };
    });
    if (this.isEnabled)
      for (const sheet of this.sheets)
        if (!known.has(sheet.id)) this.announce(sheet);
    return this.sheets;
  }

  private announce(sheet: Sheet): void {
    const lines = sheet.text.split("\n");
    this.emit("CSS.styleSheetAdded", {
      header: {
        styleSheetId: sheet.id,
        frameId: "main",
        sourceURL: "",
        origin: "regular",
        title: "",
        disabled: false,
        isInline: true,
        isMutable: false,
        isConstructed: false,
        startLine: 0,
        startColumn: 0,
        length: sheet.text.length,
        endLine: Math.max(0, lines.length - 1),
        endColumn: lines.at(-1)?.length ?? 0,
      },
    });
  }

  private style(
    declaration: CSSStyleDeclaration,
    sheetId?: string,
    range?: Range,
  ): object {
    const properties: Array<object> = [];
    for (let index = 0; index < declaration.length; index++) {
      const name = declaration.item(index);
      const value = declaration.getPropertyValue(name);
      const isImportant = declaration.getPropertyPriority(name) === "important";
      properties.push({
        name,
        value,
        important: isImportant,
        text: `${name}: ${value}${isImportant ? " !important" : ""};`,
        parsedOk: true,
        implicit: false,
        disabled: false,
      });
    }
    return {
      cssProperties: properties,
      shorthandEntries: [],
      cssText: declaration.cssText,
      ...(sheetId != null && { styleSheetId: sheetId }),
      ...(range != null && { range }),
    };
  }

  private matched(element: Element, sheets: Array<Sheet>): Array<object> {
    const matches: Array<Match & { located: Located; sheet: number }> = [];
    for (const [sheet, { rules }] of sheets.entries())
      for (const located of rules) {
        const match = matchRule(element, located.rule.selectorText);
        if (match != null) matches.push({ ...match, located, sheet });
      }
    const ordered = matches.toSorted(
      (a, b) =>
        compare(a.weight, b.weight) ||
        a.sheet - b.sheet ||
        a.located.order - b.located.order,
    );
    return ordered.map(({ located, selectors, indices }) => ({
      rule: {
        styleSheetId: located.sheetId,
        selectorList: {
          selectors: selectors.map((text) => {
            const [a, b, c] = specificity(text);
            return { text, specificity: { a, b, c } };
          }),
          text: located.rule.selectorText,
        },
        origin: "regular",
        style: this.style(
          located.rule.style,
          located.sheetId,
          located.styleRange,
        ),
      },
      matchingSelectors: indices,
    }));
  }

  private inline(element: Element): object | undefined {
    if (!(element instanceof HTMLElement || element instanceof SVGElement))
      return undefined;
    const { style } = element;
    const id = `${INLINE}${this.nodes.idOf(element)}`;
    return this.style(style, id, line(0, 0, style.cssText.length));
  }

  enable(): void {
    this.isEnabled = true;
    for (const sheet of this.collect()) this.announce(sheet);
  }
  matchedStyles(element: Element): object {
    const sheets = this.collect();
    const inherited: Array<object> = [];
    for (
      let parent = readOn(element, "parentElement") as Element | null;
      parent != null;
      parent = readOn(parent, "parentElement") as Element | null
    )
      inherited.push({
        inlineStyle: this.inline(parent),
        matchedCSSRules: this.matched(parent, sheets),
      });
    return {
      inlineStyle: this.inline(element),
      matchedCSSRules: this.matched(element, sheets),
      pseudoElements: [],
      inherited,
      cssKeyframesRules: [],
    };
  }

  computed(element: Element): Array<{ name: string; value: string }> {
    const style = getComputedStyle(element);
    const properties: Array<{ name: string; value: string }> = [];
    for (let index = 0; index < style.length; index++) {
      const name = style.item(index);
      properties.push({ name, value: style.getPropertyValue(name) });
    }
    return properties;
  }

  setStyleText(sheetId: string, range: Range, text: string): object {
    if (sheetId.startsWith(INLINE)) {
      const element = this.nodes.element(Number(sheetId.slice(INLINE.length)));
      if (!(element instanceof HTMLElement || element instanceof SVGElement))
        throw new TypeError("the node has no inline style");
      element.style.cssText = text;
      return this.style(
        element.style,
        sheetId,
        line(0, 0, element.style.cssText.length),
      );
    }
    const sheet = this.sheets.find(({ id }) => id === sheetId);
    const located = sheet?.rules.find((rule) => rule.line === range.startLine);
    if (located == null) throw new Error("no style sheet with given id found");
    located.rule.style.cssText = text;
    const updated = this.collect()
      .find(({ id }) => id === sheetId)
      ?.rules.find((rule) => rule.line === range.startLine);
    return this.style(
      located.rule.style,
      sheetId,
      updated?.styleRange ?? located.styleRange,
    );
  }

  text(sheetId: string): string {
    if (sheetId.startsWith(INLINE)) {
      const element = this.nodes.element(Number(sheetId.slice(INLINE.length)));
      return element.getAttribute("style") ?? "";
    }
    const sheet = this.collect().find(({ id }) => id === sheetId);
    if (sheet == null) throw new Error("no style sheet with given id found");
    return sheet.text;
  }
}

type Params = Record<string, unknown>;

export function cssCommand(
  styles: Styles,
  nodes: Nodes,
  method: string,
  params: Params,
): object | undefined {
  switch (method) {
    case "enable": {
      styles.enable();
      return {};
    }
    case "disable":
    case "trackComputedStyleUpdates":
    case "trackComputedStyleUpdatesForNode":
    case "setLocalFontsEnabled":
    case "startRuleUsageTracking": {
      return {};
    }
    case "takeComputedStyleUpdates": {
      return { nodeIds: [] };
    }
    case "getComputedStyleForNode": {
      return {
        computedStyle: styles.computed(nodes.element(Number(params.nodeId))),
      };
    }
    case "getMatchedStylesForNode": {
      return styles.matchedStyles(nodes.element(Number(params.nodeId)));
    }
    case "getInlineStylesForNode": {
      const matched = styles.matchedStyles(
        nodes.element(Number(params.nodeId)),
      ) as { inlineStyle?: object };
      return { inlineStyle: matched.inlineStyle };
    }
    case "getPlatformFontsForNode": {
      return { fonts: [] };
    }
    case "getBackgroundColors": {
      return {};
    }
    case "getStyleSheetText": {
      return { text: styles.text(String(params.styleSheetId)) };
    }
    case "setStyleTexts": {
      const edits =
        (params.edits as
          | Array<{ styleSheetId: string; range: Range; text: string }>
          | undefined) ?? [];
      return {
        styles: edits.map((edit) =>
          styles.setStyleText(edit.styleSheetId, edit.range, edit.text),
        ),
      };
    }
    default: {
      return undefined;
    }
  }
}
