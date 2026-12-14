import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import type { SNText } from "#renderer";
import { flush, nativeHost, slots } from "#renderer";
import Counter from "./fixtures/Counter.svelte";

type Scenario = () => unknown;

const { context: PHONE } = inject("phone");
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route("http://localhost/", async (route) =>
  route.fulfill({
    body: "<!doctype html><html><body></body></html>",
    contentType: "text/html",
  }),
);
await page.goto("http://localhost/");

afterAll(async () => {
  await browser.close();
});

async function compare(scenario: Scenario): Promise<void> {
  const expected = await page.evaluate(scenario);
  const app = render(Counter);
  try {
    expect(scenario()).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

it("shapes Highlight, HighlightRegistry, and CSS.highlights like Chromium", async () => {
  await compare(() => {
    const out: Record<string, unknown> = {};
    const attempt = (name: string, run: () => unknown): void => {
      try {
        out[name] = ["ok", run()];
      } catch (error) {
        out[name] = error instanceof Error ? [error.name, error.message] : [];
      }
    };
    const own = (target: object): Array<string> =>
      Object.getOwnPropertyNames(target)
        .filter((name) => name !== "constructor")
        .sort();
    const registry = CSS.highlights;
    const call = (target: object, key: string, args: Array<unknown>): unknown =>
      Reflect.apply(
        Reflect.get(target, key) as (...values: Array<unknown>) => unknown,
        target,
        args,
      );
    out.highlight = own(Highlight.prototype);
    out.registry = own(HighlightRegistry.prototype);
    out.tags = [
      Object.prototype.toString.call(new Highlight()),
      Object.prototype.toString.call(registry),
    ];
    out.descriptor = Object.keys(
      Object.getOwnPropertyDescriptor(CSS, "highlights") ?? {},
    );
    out.same = registry === CSS.highlights;
    attempt("ctor", () => new Highlight(1 as unknown as Range));
    attempt("call", () => Reflect.apply(Highlight, null, []));
    attempt("add", () => call(new Highlight(), "add", [{}]));
    attempt("set", () => call(registry, "set", ["a", {}]));
    attempt("setArgs", () => call(registry, "set", ["a"]));
    attempt("get", () => call(registry, "get", []));
    attempt("registry", () => Reflect.construct(HighlightRegistry, []));
    attempt("point", () => call(registry, "highlightsFromPoint", [1]));
    attempt("pointNaN", () => call(registry, "highlightsFromPoint", [NaN, 0]));
    attempt("pointOptions", () =>
      call(registry, "highlightsFromPoint", [0, 0, 5]),
    );
    attempt("pointRoots", () =>
      call(registry, "highlightsFromPoint", [0, 0, { shadowRoots: [1] }]),
    );
    const highlight = new Highlight();
    const priorities: Array<number> = [];
    for (const value of [1.7, -1.5, "3", NaN, 2 ** 32 + 5, -(2 ** 31) - 1]) {
      Reflect.set(highlight, "priority", value);
      priorities.push(highlight.priority);
    }
    out.priorities = priorities;
    Reflect.set(highlight, "type", "bogus");
    out.bogus = highlight.type;
    highlight.type = "spelling-error";
    out.type = highlight.type;
    const range = new Range();
    const fixed = new StaticRange({
      startContainer: document.body,
      startOffset: 0,
      endContainer: document.body,
      endOffset: 0,
    });
    const both = new Highlight(range, fixed, range);
    out.size = both.size;
    out.added = both.add(range) === both;
    out.deleted = [both.delete(range), both.delete(range)];
    out.values = [...both].map((value) => value === fixed);
    out.chained = registry.set("x", both).set("y", highlight) === registry;
    out.keys = [...registry.keys()];
    out.entries = [...registry].map(([name, value]) => [name, value === both]);
    const seen: Array<string> = [];
    registry.forEach((value, name, map) => {
      seen.push(`${name}:${value.size}:${String(map === registry)}`);
    });
    out.seen = seen;
    out.removed = [registry.delete("x"), registry.delete("x"), registry.size];
    registry.clear();
    out.cleared = registry.size;
    return out;
  });
});

it("finds highlights at a point like Chromium", async () => {
  await compare(() => {
    const paragraph = document.createElement("p");
    paragraph.style.cssText = "margin: 0; font: 20px monospace";
    paragraph.textContent = "hello world";
    document.body.style.margin = "0";
    document.body.append(paragraph);
    const text = paragraph.firstChild as Text;
    const word = (start: number, end: number): StaticRange =>
      new StaticRange({
        startContainer: text,
        startOffset: start,
        endContainer: text,
        endOffset: end,
      });
    const hello = word(0, 5);
    const world = new Range();
    world.setStart(text, 6);
    world.setEnd(text, 11);
    const low = new Highlight(hello, world);
    const high = new Highlight(world);
    high.priority = 2;
    const same = new Highlight(world);
    CSS.highlights.set("low", low).set("high", high).set("same", same);
    const names = new Map<Highlight, string>([
      [low, "low"],
      [high, "high"],
      [same, "same"],
    ]);
    const box = world.getBoundingClientRect();
    const fromPoint = Reflect.get(CSS.highlights, "highlightsFromPoint") as (
      x: number,
      y: number,
    ) => Array<{ highlight: Highlight; ranges: Array<AbstractRange> }>;
    const at = (x: number, y: number): Array<unknown> =>
      Reflect.apply(fromPoint, CSS.highlights, [x, y]).map((result) => [
        names.get(result.highlight),
        result.ranges.map((range) => range === world),
      ]);
    const out = {
      inside: at(box.left + 1, box.top + box.height / 2),
      hello: at(1, box.top + box.height / 2),
      outside: at(box.right + 50, box.top + box.height / 2),
    };
    CSS.highlights.clear();
    paragraph.remove();
    return out;
  });
});

it("computes ::highlight() styles like Chromium", async () => {
  await compare(() => {
    const style = document.createElement("style");
    style.textContent = [
      "::highlight(mark) { color: rgb(1, 2, 3); background-color: rgb(4, 5, 6) }",
      "p::highlight(only) { background-color: rgb(7, 8, 9) }",
      ".x::highlight(mark) { color: rgb(10, 11, 12) }",
    ].join("\n");
    document.head.append(style);
    const paragraph = document.createElement("p");
    paragraph.style.color = "rgb(20, 30, 40)";
    const span = document.createElement("span");
    span.className = "x";
    paragraph.append(span);
    document.body.append(paragraph);
    const read = (element: Element, name: string): Array<string> => {
      const computed = getComputedStyle(element, `::highlight(${name})`);
      return [computed.color, computed.backgroundColor];
    };
    const out = {
      mark: read(paragraph, "mark"),
      spanMark: read(span, "mark"),
      only: read(paragraph, "only"),
      spanOnly: read(span, "only"),
      none: read(paragraph, "none"),
      rules: [...(style.sheet?.cssRules ?? [])].map(
        (rule) => (rule as CSSStyleRule).selectorText,
      ),
    };
    style.remove();
    paragraph.remove();
    return out;
  });
});

it("paints ::highlight() spans with the text, topmost priority first", async () => {
  const app = render(Counter);
  const style = document.createElement("style");
  style.textContent = [
    "::highlight(low) { color: rgb(255, 0, 0); background-color: rgb(0, 0, 255) }",
    "::highlight(high) { color: rgb(0, 128, 0) }",
    "::highlight(plain) { background-color: rgb(9, 9, 9) }",
  ].join("\n");
  document.head.append(style);
  const paragraph = document.createElement("p");
  paragraph.textContent = "abcdefghij";
  document.body.append(paragraph);
  const text = paragraph.firstChild as Text;
  const rangeOf = (start: number, end: number): Range => {
    const range = new Range();
    range.setStart(text, start);
    range.setEnd(text, end);
    return range;
  };
  const edges = (start: number, end: number): Array<number> => {
    const rect = rangeOf(start, end).getBoundingClientRect();
    return [rect.left, rect.width];
  };
  const spans = (): Array<[number, number, number, number, number, string]> =>
    JSON.parse(
      nativeHost()?.text?.(
        JSON.stringify({
          op: "highlightSpans",
          node: slots(text as unknown as SNText).nodeId,
        }),
      ) ?? "[]",
    ) as Array<[number, number, number, number, number, string]>;
  try {
    const low = new Highlight(rangeOf(1, 6));
    const high = new Highlight(
      new StaticRange({
        startContainer: text,
        startOffset: 4,
        endContainer: text,
        endOffset: 8,
      }),
    );
    high.priority = 1;
    CSS.highlights.set("high", high);
    CSS.highlights.set("low", low);
    CSS.highlights.set("unstyled", new Highlight(rangeOf(0, 2)));
    flush();
    const round = (
      list: Array<[number, number, number, number, number, string]>,
    ) =>
      list.map(([kind, x, , width, , color]) => [
        kind,
        Math.round(x * 100) / 100,
        Math.round(width * 100) / 100,
        color,
      ]);
    const at = (start: number, end: number): Array<number> =>
      edges(start, end).map((value) => Math.round(value * 100) / 100);
    expect(round(spans())).toEqual([
      [0, ...at(1, 6), "rgb(0, 0, 255)"],
      [1, ...at(1, 4), "rgb(255, 0, 0)"],
      [1, ...at(4, 8), "rgb(0, 128, 0)"],
    ]);
    high.priority = -1;
    flush();
    expect(round(spans())).toEqual([
      [0, ...at(1, 6), "rgb(0, 0, 255)"],
      [1, ...at(1, 6), "rgb(255, 0, 0)"],
      [1, ...at(6, 8), "rgb(0, 128, 0)"],
    ]);
    low.add(rangeOf(9, 10));
    CSS.highlights.set("plain", new Highlight(rangeOf(0, 1)));
    flush();
    expect(round(spans())).toEqual([
      [0, ...at(1, 6), "rgb(0, 0, 255)"],
      [0, ...at(9, 10), "rgb(0, 0, 255)"],
      [0, ...at(0, 1), "rgb(9, 9, 9)"],
      [1, ...at(1, 6), "rgb(255, 0, 0)"],
      [1, ...at(6, 8), "rgb(0, 128, 0)"],
      [1, ...at(9, 10), "rgb(255, 0, 0)"],
    ]);
    const range = [...low][0] as Range;
    range.setEnd(text, 3);
    await Promise.resolve();
    expect(round(spans()).slice(0, 1)).toEqual([
      [0, ...at(1, 3), "rgb(0, 0, 255)"],
    ]);
    CSS.highlights.clear();
    flush();
    expect(spans()).toEqual([]);
  } finally {
    CSS.highlights.clear();
    style.remove();
    paragraph.remove();
    await app.destroy();
  }
});
