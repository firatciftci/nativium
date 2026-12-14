import { StyleSheet } from "@emotion/sheet";
import { render } from "@nativium/svelte/headless";
import { afterEach, expect, it, vi } from "vitest";
import { installWindow } from "#dom/window";
import { flush, nativeHost, onFlush } from "#renderer";
import Counter from "./fixtures/Counter.svelte";

render(Counter);
const host = nativeHost();
if (host == null) throw new Error("the headless host is not connected");
host.url = "http://app.test/";
installWindow();

afterEach(() => {
  vi.unstubAllGlobals();
});

function probe(className: string): () => string {
  const element = document.createElement("p");
  element.className = className;
  document.body.append(element);
  return () => getComputedStyle(element).color;
}

it("styles through emotion's sheet in speedy mode, which inserts rules with insertRule", () => {
  const sheet = new StyleSheet({
    key: "probe",
    speedy: true,
    container: document.head,
  });
  sheet.insert(".probe-a{color:rgb(1, 2, 3);padding-top:5px;}");
  sheet.insert(".probe-a>span{color:rgb(4, 5, 6);}");
  const element = document.createElement("div");
  element.className = "probe-a";
  const child = document.createElement("span");
  element.append(child);
  document.body.append(element);
  expect(getComputedStyle(element).color).toBe("rgb(1, 2, 3)");
  expect(getComputedStyle(element).paddingTop).toBe("5px");
  expect(getComputedStyle(child).color).toBe("rgb(4, 5, 6)");
  const tag = document.head.querySelector<HTMLStyleElement>(
    'style[data-emotion="probe"]',
  );
  expect(tag?.textContent).toBe("");
  expect([...(tag?.sheet?.cssRules ?? [])].map((rule) => rule.cssText)).toEqual(
    [
      ".probe-a { color: rgb(1, 2, 3); padding-top: 5px; }",
      ".probe-a > span { color: rgb(4, 5, 6); }",
    ],
  );
  sheet.flush();
  expect(getComputedStyle(element).color).toBe("rgb(0, 0, 0)");
  element.remove();
});

it("sends one sheet update per flush, however many edits it batches", () => {
  const color = probe("batch-probe");
  const style = document.createElement("style");
  document.head.append(style);
  flush();
  const sheet = style.sheet!;
  const flushes: Array<number> = [];
  const stop = onFlush(({ words }) => {
    flushes.push(words);
  });
  for (let index = 0; index < 100; index += 1)
    sheet.insertRule(
      `.batch-probe { color: rgb(${index}, 0, 0); }`,
      sheet.cssRules.length,
    );
  expect(color()).toBe("rgb(99, 0, 0)");
  stop();
  expect(flushes).toEqual([3]);
  style.remove();
});

it("loads link stylesheets with fetch, applies them, and hides rules of other origins", async () => {
  const fetched: Array<string> = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    fetched.push(String(input));
    return new Response(".link-fetch { color: rgb(7, 8, 9); }", {
      headers: { "content-type": "text/css" },
    });
  });
  const color = probe("link-fetch");
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/styles/app.css";
  const loaded = new Promise((resolve) => {
    link.addEventListener("load", resolve);
  });
  document.head.append(link);
  expect(link.sheet).toBeNull();
  await loaded;
  expect(fetched).toEqual([new URL("/styles/app.css", document.URL).href]);
  expect(color()).toBe("rgb(7, 8, 9)");
  expect(link.sheet?.href).toBe(fetched[0]);
  expect(link.sheet?.cssRules[0]?.cssText).toBe(
    ".link-fetch { color: rgb(7, 8, 9); }",
  );
  const foreign = document.createElement("link");
  foreign.rel = "stylesheet";
  foreign.href = "https://cdn.example/other.css";
  const foreignLoaded = new Promise((resolve) => {
    foreign.addEventListener("load", resolve);
  });
  document.head.append(foreign);
  await foreignLoaded;
  expect(() => foreign.sheet?.cssRules).toThrow(
    expect.objectContaining({ name: "SecurityError" }),
  );
  link.remove();
  foreign.remove();
  expect(color()).toBe("rgb(0, 0, 0)");
});

it("applies one adopted sheet in every scope that adopts it, and edits reach each", () => {
  const color = probe("shared-probe");
  const shadow = document.createElement("div").attachShadow({ mode: "open" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(".shared-probe { color: rgb(1, 1, 1); }");
  document.adoptedStyleSheets = [sheet];
  shadow.adoptedStyleSheets = [sheet];
  flush();
  const flushes: Array<number> = [];
  const stop = onFlush(({ words }) => {
    flushes.push(words);
  });
  sheet.insertRule(".shared-probe { color: rgb(2, 2, 2); }", 1);
  expect(color()).toBe("rgb(2, 2, 2)");
  stop();
  expect(flushes).toEqual([11]);
  shadow.adoptedStyleSheets = [];
  document.adoptedStyleSheets = [];
  expect(color()).toBe("rgb(0, 0, 0)");
});

it("parses @view-transition into CSSViewTransitionRule as Chromium does", () => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`@view-transition { navigation: auto; types: slide forwards; }
@view-transition { navigation: bogus; types: none; }
@view-transition { types: a, b; }
@view-transition { foo: bar; navigation: auto; navigation: none }
@view-transition x { navigation: auto; }
@view-transition { types: x; navigation: AUTO; }
@view-transition { types: -ua-x; }
@view-transition { navigation: auto !important; }
@media screen { @view-transition { navigation: auto; } }`);
  const rules = [...sheet.cssRules].map((rule) =>
    rule instanceof CSSViewTransitionRule
      ? [rule.cssText, rule.navigation, [...rule.types]]
      : [rule.constructor.name],
  );
  expect(rules).toEqual([
    [
      "@view-transition { navigation: auto; types: slide forwards; }",
      "auto",
      ["slide", "forwards"],
    ],
    ["@view-transition { types: none; }", "", []],
    ["@view-transition { }", "", []],
    ["@view-transition { navigation: none; }", "none", []],
    ["@view-transition { navigation: auto; types: x; }", "auto", ["x"]],
    ["@view-transition { }", "", []],
    ["@view-transition { }", "", []],
    ["CSSMediaRule"],
  ]);
  const rule = sheet.cssRules[0] as CSSViewTransitionRule;
  expect(Object.isFrozen(rule.types)).toBe(true);
  expect(rule.types).toBe(rule.types);
  expect(Reflect.get(rule, "type")).toBe(0);
  expect(Object.prototype.toString.call(rule)).toBe(
    "[object CSSViewTransitionRule]",
  );
});
