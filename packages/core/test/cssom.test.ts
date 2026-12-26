import { StyleSheet } from "@emotion/sheet";
import { afterEach, expect, it, vi } from "vitest";
import { installWindow } from "#dom/window";
import { flush, nativeHost, onFlush } from "#renderer";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

launch(Counter);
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
    fetched.push(new Request(input).url);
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

it("fetches @import rules relative to their sheet, applies them in order, and fires load after them", async () => {
  const sources: Record<string, string> = {
    "http://app.test/styles/app.css":
      '@import "parts/base.css"; .import-fetch { padding-top: 2px; }',
    "http://app.test/styles/parts/base.css":
      "@import url(more.css) layer(more); .import-fetch { color: rgb(7, 8, 9); padding-top: 1px; }",
    "http://app.test/styles/parts/more.css":
      ".import-fetch { margin-top: 3px; }",
  };
  const fetched: Array<string> = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const { url } = new Request(input);
    fetched.push(url);
    const source = sources[url];
    return source == null
      ? new Response("", { status: 404 })
      : new Response(source, { headers: { "content-type": "text/css" } });
  });
  const element = document.createElement("p");
  element.className = "import-fetch";
  document.body.append(element);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/styles/app.css";
  const loaded = new Promise((resolve) => {
    link.addEventListener("load", resolve);
  });
  document.head.append(link);
  await loaded;
  flush();
  expect(fetched).toEqual(Object.keys(sources));
  const style = getComputedStyle(element);
  expect([style.color, style.paddingTop, style.marginTop]).toEqual([
    "rgb(7, 8, 9)",
    "2px",
    "3px",
  ]);
  const rule = link.sheet?.cssRules[0];
  if (!(rule instanceof CSSImportRule)) throw new TypeError("no import rule");
  expect(rule.styleSheet?.href).toBe("http://app.test/styles/parts/base.css");
  expect(rule.styleSheet?.ownerRule).toBe(rule);
  expect(rule.styleSheet?.cssRules[1]?.cssText).toBe(
    ".import-fetch { color: rgb(7, 8, 9); padding-top: 1px; }",
  );
  const broken = document.createElement("style");
  const events: Array<string> = [];
  const fired = new Promise((resolve) => {
    for (const type of ["load", "error"])
      broken.addEventListener(type, () => {
        events.push(type);
        resolve(type);
      });
  });
  broken.textContent =
    '@import "/missing.css"; .import-fetch { color: rgb(1, 1, 1); }';
  document.head.append(broken);
  await fired;
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
  expect(events).toEqual(["error"]);
  expect(getComputedStyle(element).color).toBe("rgb(1, 1, 1)");
  const constructed = new CSSStyleSheet();
  constructed.replaceSync('@import "/styles/app.css"; .x { color: red; }');
  expect([...constructed.cssRules].map((each) => each.cssText)).toEqual([
    ".x { color: red; }",
  ]);
  broken.remove();
  link.remove();
  element.remove();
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

function field(target: unknown, key: string): unknown {
  return Reflect.get(new Object(target), key);
}

it("exposes the CSSOM rule interfaces and descriptors as Chromium does", () => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`@counter-style thumbs { system: cyclic; symbols: "a" b; suffix: " "; fallback: Decimal; range: 1 10, 20 infinite; pad: "0" 3; }
@counter-style bad { system: bogus; symbols: ; negative: "(" ")"; prefix: a b; speak-as: bullets; }
@counter-style f { symbols: "a"   "b"; system: FIXED; speak-as: Spell-Out; }
@layer x.y, z;
@layer w { p { color: red; } }
@keyframes k { from { opacity: 0 } 50% { opacity: .5 } to { opacity: 1 } }
@container card (min-width: 400px) { p { color: red; } }
@container a (min-width: 1px), b (max-width: 2px) { p { color: red; } }
@font-feature-values Font One { @styleset { nice: 12; } @swash { s: 0; bad: 1 2; } @character-variant { c: 1 2; } @bogus { x: 1; } }
@font-feature-values serif { @swash { s: 1; } }
@font-palette-values --p { font-family: Bixa; base-palette: dark; override-colors: 0 #f00, 1 blue; }
@font-palette-values nodash { font-family: Bixa; }
@function --g(--a, --b <length>: 2px) returns <length> { --x: 1; result: var(--a); @media (width > 1px) { result: 2 } }
@function --c(--x <bogus>) { result: 1; }
@position-try --top { top: anchor(bottom); margin: 4px; }`);
  expect(
    [...sheet.cssRules].map((rule) => [
      rule.constructor.name,
      field(rule, "type"),
      rule.cssText,
    ]),
  ).toEqual([
    [
      "CSSCounterStyleRule",
      11,
      '@counter-style thumbs { system: cyclic; symbols: "a" b; suffix: " "; pad: 3 "0"; range: 1 10, 20 infinite; fallback: decimal; }',
    ],
    [
      "CSSCounterStyleRule",
      11,
      '@counter-style bad { negative: "(" ")"; speak-as: bullets; }',
    ],
    [
      "CSSCounterStyleRule",
      11,
      '@counter-style f { system: fixed 1; symbols: "a" "b"; speak-as: Spell-Out; }',
    ],
    ["CSSLayerStatementRule", 0, "@layer x.y, z;"],
    ["CSSLayerBlockRule", 0, "@layer w {\n  p { color: red; }\n}"],
    [
      "CSSKeyframesRule",
      7,
      "@keyframes k { \n  0% { opacity: 0; }\n  50% { opacity: 0.5; }\n  100% { opacity: 1; }\n}",
    ],
    [
      "CSSContainerRule",
      0,
      "@container card (min-width: 400px) {\n  p { color: red; }\n}",
    ],
    [
      "CSSContainerRule",
      0,
      "@container a (min-width: 1px), b (max-width: 2px) {\n  p { color: red; }\n}",
    ],
    [
      "CSSFontFeatureValuesRule",
      14,
      '@font-feature-values "Font One" { @character-variant { c: 1 2; } @styleset { nice: 12; } }',
    ],
    [
      "CSSFontPaletteValuesRule",
      0,
      "@font-palette-values --p { font-family: Bixa; base-palette: dark; override-colors: 0 rgb(255, 0, 0), 1 blue; }",
    ],
    [
      "CSSFunctionRule",
      0,
      "@function --g(--a, --b <length>: 2px) returns <length> { --x: 1; result: var(--a); @media (width > 1px) {\n  result: 2;\n} }",
    ],
    [
      "CSSPositionTryRule",
      0,
      "@position-try --top { top: anchor(bottom); margin: 4px; }",
    ],
  ]);
  const [statement, block, frames, one, two, values, palette, fn, place] = [
    ...sheet.cssRules,
  ].slice(3);
  const thumbs = sheet.cssRules[0];
  expect(
    ["system", "symbols", "pad", "range", "fallback", "speakAs"].map((key) =>
      field(thumbs, key),
    ),
  ).toEqual(["cyclic", '"a" b', '3 "0"', "1 10, 20 infinite", "decimal", ""]);
  for (const [key = "", value] of [
    ["name", "none"],
    ["system", "numeric"],
    ["symbols", "p q"],
    ["range", "5 1"],
    ["negative", "'-'"],
    ["name", "renamed"],
  ])
    if (thumbs != null) Reflect.set(thumbs, key, value);
  expect(thumbs?.cssText).toBe(
    '@counter-style renamed { system: cyclic; symbols: p q; negative: "-"; suffix: " "; pad: 3 "0"; range: 1 10, 20 infinite; fallback: decimal; }',
  );
  expect([field(statement, "nameList"), field(block, "name")]).toEqual([
    ["x.y", "z"],
    "w",
  ]);
  expect([
    field(frames, "length"),
    field(field(frames, "1"), "keyText"),
  ]).toEqual([3, "50%"]);
  expect(
    [one, two].map((rule) => [
      field(rule, "containerName"),
      field(rule, "containerQuery"),
      field(rule, "conditions"),
    ]),
  ).toEqual([
    [
      "card",
      "(min-width: 400px)",
      [{ name: "card", query: "(min-width: 400px)" }],
    ],
    [
      "",
      "",
      [
        { name: "a", query: "(min-width: 1px)" },
        { name: "b", query: "(max-width: 2px)" },
      ],
    ],
  ]);
  expect(Object.isFrozen(field(two, "conditions"))).toBe(true);
  const swash = field(values, "swash") as Map<string, Array<number>>;
  const styleset = field(values, "styleset") as Map<string, Array<number>>;
  expect([field(values, "fontFamily"), [...styleset], swash.size]).toEqual([
    '"Font One"',
    [["nice", [12]]],
    0,
  ]);
  expect(Object.prototype.toString.call(swash)).toBe(
    "[object CSSFontFeatureValuesMap]",
  );
  swash.set("t", [2]);
  styleset.delete("nice");
  expect(values?.cssText).toBe(
    '@font-feature-values "Font One" { @swash { t: 2; } @character-variant { c: 1 2; } }',
  );
  expect(
    ["name", "fontFamily", "basePalette", "overrideColors"].map((key) =>
      field(palette, key),
    ),
  ).toEqual(["--p", "Bixa", "dark", "0 rgb(255, 0, 0), 1 blue"]);
  const parameters = field(fn, "getParameters") as () => unknown;
  expect([
    field(fn, "name"),
    field(fn, "returnType"),
    parameters.call(fn),
  ]).toEqual([
    "--g",
    "<length>",
    [
      { name: "--a", type: "*" },
      { defaultValue: "2px", name: "--b", type: "<length>" },
    ],
  ]);
  const declarations = (field(fn, "cssRules") as CSSRuleList)[0];
  const descriptors = field(declarations, "style") as CSSStyleDeclaration;
  expect([
    descriptors.constructor.name,
    descriptors.length,
    field(descriptors, "result"),
    descriptors.getPropertyValue("--x"),
    descriptors.parentRule === declarations,
  ]).toEqual(["CSSFunctionDescriptors", 2, "var(--a)", "1", true]);
  const style = field(place, "style") as CSSStyleDeclaration;
  Reflect.set(style, "positionArea", "top");
  expect([
    style.constructor.name,
    style instanceof CSSStyleDeclaration,
    Object.hasOwn(Object.getPrototypeOf(style) as object, "marginTop"),
    field(style, "top"),
    field(style, "marginTop"),
    field(place, "cssText"),
  ]).toEqual([
    "CSSPositionTryDescriptors",
    true,
    true,
    "anchor(bottom)",
    "4px",
    "@position-try --top { top: anchor(bottom); margin: 4px; position-area: top; }",
  ]);
  expect([
    Object.hasOwn(CSSRule.prototype, "type"),
    Object.hasOwn(
      field(globalThis.StyleSheet, "prototype") as object,
      "disabled",
    ),
    Object.hasOwn(CSSKeyframesRule.prototype, "length"),
    "CONTAINER_RULE" in CSSRule,
    "CSSFontFeatureValuesMap" in globalThis,
  ]).toEqual([true, true, true, false, false]);
  const added = new CSSStyleSheet();
  added.insertRule("@font-palette-values --q { base-palette: 2; }");
  added.insertRule("@function --h() { result: 1; }", 1);
  expect([...added.cssRules].map((rule) => rule.cssText)).toEqual([
    "@font-palette-values --q { base-palette: 2; }",
    "@function --h() { result: 1; }",
  ]);
  const nested = new CSSStyleSheet();
  nested.replaceSync(
    "p { @font-palette-values --n { base-palette: 1; } color: red; } @media screen { @font-palette-values --m { base-palette: 1; } }",
  );
  expect(nested.cssRules[0]?.cssText).toBe("p { color: red; }");
});

it("registers custom properties with CSS.registerProperty as Chromium does", () => {
  const failures = [
    {},
    { name: "a", inherits: false },
    { name: "--rp-b", syntax: "<length>", inherits: false },
    {
      name: "--rp-b",
      syntax: "<length>",
      inherits: false,
      initialValue: "1em",
    },
    { name: "--rp-c", syntax: "<bogus>", inherits: false, initialValue: "1" },
  ].map((definition) => {
    try {
      CSS.registerProperty(definition as PropertyDefinition);
      return "ok";
    } catch (error) {
      return error instanceof Error ? error.name : "";
    }
  });
  expect(failures).toEqual([
    "TypeError",
    "SyntaxError",
    "SyntaxError",
    "SyntaxError",
    "SyntaxError",
  ]);
  CSS.registerProperty({
    name: "--rp-b",
    syntax: "<length>",
    inherits: false,
    initialValue: "10px",
  });
  expect(() =>
    CSS.registerProperty({ name: "--rp-b", inherits: false }),
  ).toThrow(expect.objectContaining({ name: "InvalidModificationError" }));
  const element = document.createElement("p");
  document.body.append(element);
  expect(getComputedStyle(element).getPropertyValue("--rp-b")).toBe("10px");
});

it("serializes the offset shorthand on element.style as Chromium does", () => {
  const { style } = document.createElement("div");
  style.offset = "10px 20px path('M0 0') 30% auto 20deg / left top";
  expect(style.offset).toBe(
    '10px 20px path("M 0 0") 30% auto 20deg / left top',
  );
  expect(style.offsetPath).toBe('path("M 0 0")');
  expect(style.offsetRotate).toBe("auto 20deg");
  style.offset = "none / center";
  expect(style.offset).toBe("normal / center center");
  expect(style.cssText).toBe("offset: normal / center center;");
});
