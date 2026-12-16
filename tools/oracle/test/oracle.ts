import "#window";
import type { SNElement } from "@nativium/core/internal/renderer";
import {
  dom,
  internals,
  nodeIdOf,
  own,
  pseudo,
} from "@nativium/core/internal/headless";
import { document as nativeDocument } from "@nativium/core/internal/renderer";
import { installWindow, render } from "@nativium/svelte/headless";
import process from "node:process";
import { afterAll, expect } from "vitest";
import type { Geometry, Measured } from "#properties";
import { supportedProperties } from "#css-probe";
import { fixtureNames } from "#fixtures";
import {
  GEOMETRY_TOLERANCE,
  HIT_AREA,
  HIT_STEP,
  isNearStyle,
  isSameStyle,
  PAINT_FIXTURES,
  PLATFORM_SHAPED,
  PROPERTIES,
  PSEUDO_PROPERTIES,
  PSEUDOS,
  SCROLL_FIXTURES,
  SCROLL_OFFSETS,
  SEEK_FIXTURES,
  SEEK_PROPERTIES,
  SEEK_TIMES,
  SHAPES,
  SKIPPED,
  TEXT_DERIVED,
  TEXT_GEOMETRY_TOLERANCE,
  TOLERANCE,
} from "#properties";
import { seekDifferences } from "#seek";
import { isolatedFixture, sharded, startOracle } from "./harness.ts";

installWindow();

const compared = new Set([...PROPERTIES, ...supportedProperties().keys()]);
for (const forced of ["font", "font-family"]) compared.delete(forced);
const COMPARED = [...compared];
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const SHAPED = Object.keys(PLATFORM_SHAPED).join(", ");
const RTL_SCROLL_FIXTURES = new Map([
  ["RtlScroll", "ltr"],
  ["RtlRoot", "rtl"],
]);

const POSITIONED_SCROLL_FIXTURES = new Set(["AnchorScroll", "Fixed", "Sticky"]);
const SIZE_SCROLL_FIXTURES = new Set(["ScrollSize"]);

const FALLBACK_FONT_FIXTURES = new Set(["SelectionWords"]);
const OWN_TEST_FIXTURES = new Set(["ShapeLoad", "Smil"]);

const SCALE = Number(process.env.SN_ORACLE_SCALE ?? 1);
const STYLE_TOLERANCE = SCALE === 1 ? 0 : 1 / (64 * SCALE) + 1e-3;
const oracle = await startOracle({ scale: SCALE });
const { group, test } = sharded();
const { page } = oracle;
const cdp = await page.context().newCDPSession(page);

type Pseudo = {
  where: string;
  rect: Array<number>;
  styles: Record<string, string>;
};
type DomNode = {
  nodeId: number;
  nodeType: number;
  nodeName: string;
  pseudoType?: string;
  shadowRootType?: string;
  children?: Array<DomNode>;
  shadowRoots?: Array<DomNode>;
  pseudoElements?: Array<DomNode>;
};

function elementsUnder(node: DomNode, out: Array<DomNode>): void {
  const children = node.children ?? [];
  for (const child of children) {
    if (child.nodeType !== 1) continue;
    out.push(child);
    const roots = child.shadowRoots ?? [];
    for (const root of roots)
      if (root.shadowRootType !== "user-agent") elementsUnder(root, out);
    elementsUnder(child, out);
  }
}

function bodyOf(node: DomNode): DomNode | null {
  if (node.nodeName === "BODY") return node;
  const children = node.children ?? [];
  for (const child of children) {
    const found = bodyOf(child);
    if (found != null) return found;
  }
  return null;
}

function bounds(quads: Array<Array<number>>): Array<number> | null {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const quad of quads) {
    for (const [index, value] of quad.entries()) {
      if (index % 2 === 0) {
        left = Math.min(left, value);
        right = Math.max(right, value);
      } else {
        top = Math.min(top, value);
        bottom = Math.max(bottom, value);
      }
    }
  }
  return left === Infinity ? null : [left, top, right - left, bottom - top];
}

async function quadsOf(nodeId: number): Promise<Array<Array<number>>> {
  try {
    const { quads } = await cdp.send("DOM.getContentQuads", { nodeId });
    return quads;
  } catch {
    return [];
  }
}

const BUTTON_MARK = "--oracle-scroll-button";

async function buttonKind(nodeId: number): Promise<string | undefined> {
  const { computedStyle } = (await cdp.send("CSS.getComputedStyleForNode", {
    nodeId,
  })) as { computedStyle: Array<{ name: string; value: string }> };
  const mark = computedStyle.find((entry) => entry.name === BUTTON_MARK);
  return mark == null ? undefined : `scroll-button(${mark.value.trim()})`;
}

async function nodeStyles(nodeId: number): Promise<Record<string, string>> {
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { computedStyle } = (await cdp.send("CSS.getComputedStyleForNode", {
    nodeId,
  })) as { computedStyle: Array<{ name: string; value: string }> };
  const styles: Record<string, string> = {};
  for (const property of PSEUDO_PROPERTIES)
    styles[property] =
      computedStyle.find((entry) => entry.name === property)?.value ?? "";
  return styles;
}

function hasButtons(element: DomNode): boolean {
  return (element.pseudoElements ?? []).some(
    (node) => node.pseudoType === "scroll-button",
  );
}

async function buttonsOf(
  pseudos: Array<DomNode>,
): Promise<Map<string, DomNode>> {
  const buttons = new Map<string, DomNode>();
  for (const node of pseudos) {
    if (node.pseudoType !== "scroll-button") continue;
    const kind = await buttonKind(node.nodeId);
    if (kind != null) buttons.set(kind, node);
  }
  return buttons;
}

async function markButtons(): Promise<void> {
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  await page.evaluate(
    `{ const style = document.createElement("style"); style.id = "oracle-scroll-buttons"; style.textContent = ${JSON.stringify(
      ["block-start", "inline-start", "inline-end", "block-end"]
        .map((kind) => `*::scroll-button(${kind}) { ${BUTTON_MARK}: ${kind}; }`)
        .join("\n"),
    )}; document.head.append(style); }`,
  );
}

async function columnMarkers(
  index: number,
  pseudos: Array<DomNode>,
): Promise<Array<Pseudo>> {
  const out: Array<Pseudo> = [];
  const columns = pseudos.filter((node) => node.pseudoType === "column");
  for (const [column, node] of columns.entries()) {
    const marker = node.pseudoElements?.find(
      (child) => child.pseudoType === "scroll-marker",
    );
    const rect = marker == null ? null : bounds(await quadsOf(marker.nodeId));
    if (marker == null || rect == null) continue;
    out.push({
      where: `#${index} ::column::scroll-marker#${column}`,
      rect,
      styles: await nodeStyles(marker.nodeId),
    });
  }
  return out;
}

async function chromiumPseudos(): Promise<Array<Pseudo>> {
  const { root } = (await cdp.send("DOM.getDocument", {
    depth: -1,
    pierce: true,
  })) as { root: DomNode };
  const body = bodyOf(root);
  const elements: Array<DomNode> = [];
  if (body != null) elementsUnder(body, elements);
  const out: Array<Pseudo> = [];
  const isMarked = elements.some((element) => hasButtons(element));
  if (isMarked) await markButtons();
  for (const [index, element] of elements.entries()) {
    const pseudos = element.pseudoElements ?? [];
    const buttons = await buttonsOf(pseudos);
    for (const kind of PSEUDOS) {
      const pseudo = kind.startsWith("scroll-button(")
        ? buttons.get(kind)
        : pseudos.find((node) => node.pseudoType === kind);
      if (pseudo == null) continue;
      const rect = bounds(await quadsOf(pseudo.nodeId));
      if (rect == null) continue;
      const styles = await page.evaluate<Record<string, string>>(
        `pseudoStyles(${index}, ${JSON.stringify(kind)}, ${JSON.stringify(PSEUDO_PROPERTIES)})`,
      );
      out.push({ where: `#${index} ::${kind}`, rect, styles });
    }
    out.push(...(await columnMarkers(index, pseudos)));
  }
  await page.evaluate(
    `document.getElementById("oracle-scroll-buttons")?.remove()`,
  );
  return out;
}

afterAll(async () => {
  await oracle.close();
});

type Measurement = { boxes: Array<Measured>; pseudos: Array<Pseudo> };

async function chromiumMeasure(
  name: string,
): Promise<Measurement & { shaped: Array<boolean> }> {
  await oracle.open(name);
  const boxes = await page.evaluate<Array<Measured>>(
    `measure(${JSON.stringify(COMPARED)}, ${JSON.stringify(SHAPES)})`,
  );
  const shaped = await page.evaluate<Array<boolean>>(
    `shadowIncluding().map((element) => element.matches(${JSON.stringify(SHAPED)}))`,
  );
  return { boxes, pseudos: await chromiumPseudos(), shaped };
}

function isWithin(
  node: number | null | undefined,
  element: SNElement,
): boolean {
  if (node === nodeIdOf(element)) return true;
  for (const child of element.children) if (isWithin(node, child)) return true;
  return false;
}

function union(
  commands: ReadonlyArray<{ bounds?: Array<number> | null }>,
): Array<number> {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { bounds } of commands) {
    const [x = NaN, y = NaN, width = NaN, height = NaN] = bounds ?? [];
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x + width);
    y1 = Math.max(y1, y + height);
  }
  return commands.length === 0 ? [] : [x0, y0, x1 - x0, y1 - y0];
}

function outerSvg(element: SNElement): SNElement | null {
  if (element.namespaceURI !== SVG_NAMESPACE) return null;
  let found: SNElement | null = null;
  let current = element.parentElement;
  while (
    current?.namespaceURI === SVG_NAMESPACE &&
    current.localName !== "foreignObject"
  ) {
    if (current.localName === "svg") found = current;
    current = current.parentElement;
  }
  return found;
}

function headlessPseudos(
  app: ReturnType<typeof render>,
  element: HTMLElement,
  index: number,
): Array<Pseudo> {
  const out: Array<Pseudo> = [];
  for (const kind of PSEUDOS) {
    const id = pseudo(app, element, `::${kind}`);
    const rect = id == null ? null : internals(app).core.rect(id);
    if (id == null || rect == null) continue;
    const styles: Record<string, string> = {};
    for (const property of PSEUDO_PROPERTIES)
      styles[property] =
        internals(app).core.computed(id, property) ?? "(unsupported)";
    out.push({ where: `#${index} ::${kind}`, rect, styles });
  }
  for (let column = 0; ; column++) {
    const where = `::column::scroll-marker#${column}`;
    const id = pseudo(app, element, where);
    const rect = id == null ? null : internals(app).core.rect(id);
    if (id == null || rect == null) break;
    const styles: Record<string, string> = {};
    for (const property of PSEUDO_PROPERTIES)
      styles[property] =
        internals(app).core.computed(id, property) ?? "(unsupported)";
    out.push({ where: `#${index} ${where}`, rect, styles });
  }
  return out;
}

function headlessStyles(
  app: ReturnType<typeof render>,
  element: HTMLElement,
): Record<string, string> {
  app.settle();
  const { core } = internals(app);
  const id = nodeIdOf(element);
  const styles: Record<string, string> = {};
  const isUnstyled = core.computed(id, "display") == null;
  for (const property of COMPARED)
    styles[property] = isUnstyled
      ? ""
      : (core.computed(id, property) ?? "(unsupported)");
  return styles;
}

async function settleMicrotasks(app: ReturnType<typeof render>): Promise<void> {
  for (let round = 0; round < 10; round++) await Promise.resolve();
  app.settle();
}

function headlessHit(
  app: ReturnType<typeof render>,
  elements: Array<Element>,
  ids: Array<number>,
  x: number,
  y: number,
): number {
  const target = internals(app).core.hitTest(x, y);
  const retargeted = nativeDocument.elementFromPoint(x, y);
  const isInFrame =
    target != null && retargeted != null && !ids.includes(target);
  const found = ids.indexOf(isInFrame ? nodeIdOf(retargeted) : (target ?? -1));
  const struck = elements[found];
  const svg = struck == null ? null : outerSvg(own(struck));
  return svg == null ? found : ids.indexOf(nodeIdOf(svg));
}

async function headlessMeasure(
  name: string,
  expected: Array<Measured> = [],
): Promise<Measurement> {
  const component = await isolatedFixture(name);
  const app = render(component, { url: page.url(), viewport: oracle.viewport });
  nativeDocument.documentElement.setAttribute("lang", "en");
  app.settle();
  await settleMicrotasks(app);
  const out: Array<Measured> = [];
  const pseudos: Array<Pseudo> = [];
  const elements = [...app.elements()];
  const ids = elements.map((element) => nodeIdOf(element));
  for (const [index, element] of elements.entries()) {
    const node = own(element);
    pseudos.push(...headlessPseudos(app, element, index));
    const { x, y, width, height } = app.rect(element);
    const styles = headlessStyles(app, element);
    const text: Array<[number, number, number, number]> = [];
    for (const rect of app.textRects(element)) {
      if (rect.width > 0) text.push([rect.x, rect.y, rect.width, rect.height]);
    }
    const rects = Array.from(
      app.rects(element),
      (rect): [number, number, number, number] => [
        rect.x,
        rect.y,
        rect.width,
        rect.height,
      ],
    );
    const [hx, hy, hw, hh] = expected[index]?.rect ?? [x, y, width, height];
    const hit = headlessHit(app, elements, ids, hx + hw / 2, hy + hh / 2);
    const owner = outerSvg(node);
    const commands =
      owner == null || !SHAPES.includes(node.localName)
        ? []
        : (internals(app)
            .core.svg(nodeIdOf(owner))
            ?.commands.filter((item) =>
              node.localName === "text" || node.localName === "tspan"
                ? item.kind === "text" && isWithin(item.node, node)
                : item.node === nodeIdOf(node),
            ) ?? []);
    const command = commands[0];
    const [bx = NaN, by = NaN, bw = NaN, bh = NaN] = union(commands);
    const [a = NaN, b = NaN, c = NaN, d = NaN, e = NaN, f = NaN] =
      command?.transform ?? [];
    out.push({
      tag: node.localName,
      rect: [x, y, width, height],
      rects,
      text,
      styles,
      hit,
      inSvg: owner != null,
      geometry:
        command == null
          ? null
          : commands.every((item) => item.kind === "image")
            ? "raster"
            : { bbox: [bx, by, bw, bh], ctm: [a, b, c, d, e, f] },
    });
  }
  await app.destroy();
  return { boxes: out, pseudos };
}

function isOff(
  a: ReadonlyArray<number>,
  b: ReadonlyArray<number>,
  tolerance = TOLERANCE,
): boolean {
  return a.some((value, axis) => {
    const other = b[axis];
    return other == null || Math.abs(value - other) > tolerance;
  });
}

function geometryTolerance(tag: string): number {
  return tag === "text" || tag === "tspan"
    ? TEXT_GEOMETRY_TOLERANCE
    : GEOMETRY_TOLERANCE;
}

function listDifference(
  wanted: ReadonlyArray<ReadonlyArray<number>>,
  found: ReadonlyArray<ReadonlyArray<number>>,
): string | null {
  const isListOff =
    wanted.length !== found.length ||
    wanted.some((rect, index) => isOff(rect, found[index] ?? []));
  if (!isListOff) return null;
  const list = (rects: ReadonlyArray<ReadonlyArray<number>>): string =>
    rects.map((rect) => rect.join(", ")).join(" | ");
  return `chromium ${list(wanted)}; core ${list(found)}`;
}

function geometryValues(geometry: Geometry): Array<number> {
  return [...geometry.bbox, ...geometry.ctm];
}

function geometryDifference(want: Measured, got: Measured): string | null {
  if (
    want.geometry == null ||
    want.geometry === "raster" ||
    got.geometry === "raster"
  )
    return null;
  const expected = geometryValues(want.geometry);
  const actual = got.geometry == null ? null : geometryValues(got.geometry);
  const isWrong =
    actual == null ||
    actual.some((value, index) => {
      const off = Math.abs(value - (expected[index] ?? NaN));
      return Number.isNaN(off) || off > geometryTolerance(want.tag);
    });
  if (!isWrong) return null;
  return `geometry: chromium ${expected.join(", ")}; core ${actual?.join(", ") ?? "none"}`;
}

function boxDifferences(want: Measured, got: Measured): Array<string> {
  if (want.inSvg !== got.inSvg)
    return [`chromium inSvg ${want.inSvg}; core ${got.inSvg}`];
  if (want.inSvg) {
    const geometry = geometryDifference(want, got);
    const rect =
      SHAPES.includes(want.tag) &&
      isOff(
        want.rect,
        got.rect,
        Math.max(TOLERANCE, 2 * geometryTolerance(want.tag)),
      )
        ? `rect: chromium ${want.rect.join(", ")}; core ${got.rect.join(", ")}`
        : null;
    return [geometry, rect].filter((difference) => difference != null);
  }
  const out: Array<string> = [];
  if (isOff(want.rect, got.rect))
    out.push(
      `rect: chromium ${want.rect.join(", ")}; core ${got.rect.join(", ")}`,
    );
  for (const key of ["rects", "text"] as const) {
    const difference = listDifference(want[key], got[key]);
    if (difference != null) out.push(`${key}: ${difference}`);
  }
  if (want.hit !== got.hit)
    out.push(`hit at center: chromium #${want.hit}; core #${got.hit}`);
  return out;
}

function styleDifferences(want: Measured, got: Measured): Array<string> {
  const skipped = SKIPPED[want.tag] ?? [];
  const isText = want.tag === "text";
  return COMPARED.filter(
    (property) =>
      !skipped.includes(property) &&
      !(isText && TEXT_DERIVED.includes(property)
        ? isNearStyle(
            want.styles[property],
            got.styles[property],
            TEXT_GEOMETRY_TOLERANCE,
          )
        : isSameStyle(want.styles[property], got.styles[property]) ||
          (STYLE_TOLERANCE > 0 &&
            isNearStyle(
              want.styles[property],
              got.styles[property],
              STYLE_TOLERANCE,
            ))),
  ).map(
    (property) =>
      `${property}: chromium ${want.styles[property]}; core ${got.styles[property]}`,
  );
}

function differences(
  expected: Array<Measured>,
  actual: Array<Measured>,
): Array<string> {
  const out: Array<string> = [];
  if (expected.length !== actual.length)
    out.push(
      `element count: chromium ${expected.length}, core ${actual.length}`,
    );
  for (const [index, want] of expected.entries()) {
    const got = actual[index];
    if (got == null) break;
    const where = `#${index} <${want.tag}>`;
    if (got.tag !== want.tag) {
      out.push(`${where}: core has <${got.tag}>`);
      break;
    }
    for (const difference of [
      ...boxDifferences(want, got),
      ...styleDifferences(want, got),
    ])
      out.push(`${where} ${difference}`);
  }
  return out;
}

function pseudoDifferences(
  expected: Array<Pseudo>,
  actual: Array<Pseudo>,
): Array<string> {
  const out: Array<string> = [];
  const found = new Map(actual.map((pseudo) => [pseudo.where, pseudo]));
  for (const want of expected) {
    const got = found.get(want.where);
    found.delete(want.where);
    if (got == null) {
      out.push(`${want.where}: missing in core`);
      continue;
    }
    if (isOff(want.rect, got.rect))
      out.push(
        `${want.where} rect: chromium ${want.rect.join(", ")}; core ${got.rect.join(", ")}`,
      );
    for (const property of PSEUDO_PROPERTIES) {
      if (!isSameStyle(want.styles[property], got.styles[property]))
        out.push(
          `${want.where} ${property}: chromium ${want.styles[property]}; core ${got.styles[property]}`,
        );
    }
  }
  for (const where of found.keys()) out.push(`${where}: missing in chromium`);
  return out;
}

type Seeked = Array<Record<string, string>>;

async function chromiumSeek(name: string, time: number): Promise<Seeked> {
  const session = await page.context().newCDPSession(page);
  await session.send("Animation.enable");
  await session.send("Animation.setPlaybackRate", { playbackRate: 0 });
  try {
    await oracle.open(name);
    return await page.evaluate<Seeked>(`(() => {
      for (const element of document.querySelectorAll("[data-seek]")) element.classList.add("on");
      for (const animation of document.getAnimations()) {
        animation.pause();
        animation.currentTime = ${time};
      }
      return shadowIncluding().map((element) => {
        const computed = getComputedStyle(element);
        return Object.fromEntries(${JSON.stringify(SEEK_PROPERTIES)}.map((name) => [name, computed.getPropertyValue(name)]));
      });
    })()`);
  } finally {
    await session.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await session.detach();
  }
}

async function headlessSeek(name: string, time: number): Promise<Seeked> {
  const component = await isolatedFixture(name);
  const app = render(component, { viewport: oracle.viewport });
  for (const element of app.elements())
    if (Object.hasOwn(element.dataset, "seek")) element.classList.add("on");
  for (const animation of nativeDocument.getAnimations() as Array<Animation>) {
    animation.pause();
    animation.currentTime = time;
  }
  app.settle();
  const out: Seeked = [];
  for (const element of app.elements()) {
    const styles: Record<string, string> = {};
    for (const property of SEEK_PROPERTIES)
      styles[property] = app.style(element, property) ?? "(unsupported)";
    out.push(styles);
  }
  await app.destroy();
  return out;
}

group("seeked animations", () => {
  for (const name of SEEK_FIXTURES) {
    for (const time of SEEK_TIMES) {
      test(`${name} at ${time}ms`, async () => {
        const diff = seekDifferences(
          await chromiumSeek(name, time),
          await headlessSeek(name, time),
        );
        expect(diff).toEqual([]);
      });
    }
  }
});

async function chromiumScroll(name: string, offset: number): Promise<Seeked> {
  await oracle.open(name);
  return page.evaluate<Seeked>(`(async () => {
    for (const element of document.querySelectorAll("[data-scroll]")) element.scrollTop = ${offset};
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return shadowIncluding().map((element) => {
      const computed = getComputedStyle(element);
      return Object.fromEntries(${JSON.stringify(SEEK_PROPERTIES)}.map((name) => [name, computed.getPropertyValue(name)]));
    });
  })()`);
}

async function headlessScroll(name: string, offset: number): Promise<Seeked> {
  const component = await isolatedFixture(name);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  for (const element of app.elements())
    if (Object.hasOwn(element.dataset, "scroll")) element.scrollTop = offset;
  app.settle();
  const out: Seeked = [];
  for (const element of app.elements()) {
    const styles: Record<string, string> = {};
    for (const property of SEEK_PROPERTIES)
      styles[property] = app.style(element, property) ?? "(unsupported)";
    out.push(styles);
  }
  await app.destroy();
  return out;
}

group("scroll-driven animations", () => {
  for (const name of SCROLL_FIXTURES) {
    for (const offset of SCROLL_OFFSETS) {
      test(`${name} at ${offset}px`, async () => {
        const diff = seekDifferences(
          await chromiumScroll(name, offset),
          await headlessScroll(name, offset),
        );
        expect(diff).toEqual([]);
      });
    }
  }
});

group("chromium oracle", () => {
  for (const name of fixtureNames) {
    if (
      name.startsWith("a11y:") ||
      SEEK_FIXTURES.includes(name) ||
      SCROLL_FIXTURES.includes(name) ||
      RTL_SCROLL_FIXTURES.has(name) ||
      POSITIONED_SCROLL_FIXTURES.has(name) ||
      SIZE_SCROLL_FIXTURES.has(name) ||
      FALLBACK_FONT_FIXTURES.has(name) ||
      OWN_TEST_FIXTURES.has(name)
    )
      continue;
    test(name, async () => {
      const expected = await chromiumMeasure(name);
      const actual = await headlessMeasure(name, expected.boxes);
      const isShaped = (difference: string): boolean =>
        expected.shaped[Number(/^#(\d+) /.exec(difference)?.[1])] === true;
      expect(
        [
          ...differences(expected.boxes, actual.boxes),
          ...pseudoDifferences(expected.pseudos, actual.pseudos),
        ].filter((difference) => !isShaped(difference)),
      ).toEqual([]);
    });
  }
});

type Painted = {
  layers: Array<number>;
  hits: Array<Array<number>>;
  sorted?: Array<boolean>;
};

const PIXEL = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
] as const;

type Snapshot = {
  strings: Array<string>;
  documents: Array<{
    nodes: { attributes: Array<Array<number>> };
    layout: { nodeIndex: Array<number>; paintOrders: Array<number> };
  }>;
};

function ranks(values: Array<number>): Array<number> {
  const order = [...new Set(values)].toSorted((a, b) => a - b);
  return values.map((value) => order.indexOf(value));
}

function gridPoints(): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let y = 2; y < HIT_AREA.height; y += HIT_STEP)
    for (let x = 2; x < HIT_AREA.width; x += HIT_STEP) out.push([x, y]);
  return out;
}

async function chromiumPaint(name: string): Promise<Painted> {
  await oracle.open(name);
  const { hits, sorted } = await page.evaluate<{
    hits: Array<Array<number>>;
    sorted: Array<boolean>;
  }>(`paintHits(${JSON.stringify(gridPoints())})`);
  const snapshot = (await cdp.send("DOMSnapshot.captureSnapshot", {
    computedStyles: [],
    includePaintOrder: true,
  })) as Snapshot;
  const [captured] = snapshot.documents;
  const layers: Array<number | undefined> = [];
  const indices = captured?.layout.nodeIndex ?? [];
  for (const [at, node] of indices.entries()) {
    const attributes = captured?.nodes.attributes[node] ?? [];
    for (let index = 0; index < attributes.length; index += 2) {
      if (snapshot.strings[attributes[index] ?? -1] !== "data-paint") continue;
      const element = Number(snapshot.strings[attributes[index + 1] ?? -1]);
      layers[element] ??= captured?.layout.paintOrders[at] ?? -1;
    }
  }
  return {
    layers: ranks(Array.from(layers, (layer = -1) => layer)),
    hits,
    sorted,
  };
}

async function headlessPaint(
  name: string,
  expected: Array<Array<number>>,
): Promise<Painted> {
  const component = await isolatedFixture(name);
  const app = render(component, { viewport: oracle.viewport });
  const ids = [...app.elements()].map((element) => nodeIdOf(element));
  const pairs = internals(app).core.paintLayers();
  const byId = new Map<number, number>();
  for (let index = 0; index < pairs.length; index += 2)
    byId.set(pairs[index] ?? -1, pairs[index + 1] ?? -1);
  const layers = ranks(ids.map((id) => byId.get(id) ?? -1));
  const hits = gridPoints().map(([x, y], index) => {
    const found: Array<number> = [];
    for (const [dx, dy] of PIXEL) {
      const target = internals(app).core.hitTest(x + dx, y + dy);
      found.push(target == null ? -1 : ids.indexOf(target));
      if (found.at(-1) === expected[index]?.[0]) break;
    }
    return found;
  });
  await app.destroy();
  return { layers, hits };
}

group("painted order", () => {
  for (const name of PAINT_FIXTURES) {
    test(
      name,
      async () => {
        const expected = await chromiumPaint(name);
        const actual = await headlessPaint(name, expected.hits);
        const out: Array<string> = [];
        const flat = (layers: Array<number>): Array<number> =>
          ranks(
            layers.map((layer, index) =>
              expected.sorted?.[index] === true ? -1 : layer,
            ),
          );
        const actualLayers = flat(actual.layers);
        for (const [index, layer] of flat(expected.layers).entries())
          if (
            expected.sorted?.[index] !== true &&
            actualLayers[index] !== layer
          )
            out.push(
              `#${index} layer: chromium ${layer}; core ${actualLayers[index]}`,
            );
        const points = gridPoints();
        for (const [index, [hit]] of expected.hits.entries()) {
          const near = actual.hits[index] ?? [];
          if (hit == null || near.includes(hit)) continue;
          out.push(
            `hit at ${points[index]?.join(", ")}: chromium #${hit}; core #${near[0]}`,
          );
        }
        expect(out).toEqual([]);
      },
      20_000,
    );
  }
});

type ScrollStep =
  | { left: number }
  | { top: number }
  | { by: number }
  | { to: number }
  | { into: true }
  | { reveal: true };

type Scrolled = {
  scrollers: Array<Array<number>>;
  rects: Array<Array<number>>;
  heights: Array<string>;
  hits: Array<number>;
};

type Scrollable = {
  scrollLeft: number;
  scrollTop: number;
  scrollBy: (x: number, y: number) => void;
  scrollTo: (options: { left: number }) => void;
};

function scrollStep(
  scrollers: Array<Scrollable>,
  targets: Array<{ scrollIntoView: () => void }>,
  hidden: Array<{ removeAttribute: (name: string) => void }>,
  step: ScrollStep,
): void {
  if ("into" in step) {
    for (const target of targets) target.scrollIntoView();
    return;
  }
  if ("reveal" in step) {
    for (const element of hidden) element.removeAttribute("hidden");
    return;
  }
  for (const scroller of scrollers) {
    if ("left" in step) scroller.scrollLeft = step.left;
    else if ("top" in step) scroller.scrollTop = step.top;
    else if ("by" in step) scroller.scrollBy(step.by, step.by);
    else scroller.scrollTo({ left: step.to });
  }
}

async function chromiumScrolled(
  name: string,
  dir: string,
  steps: Array<ScrollStep>,
): Promise<Scrolled> {
  await oracle.open(name);
  await page.evaluate(`document.documentElement.dir = ${JSON.stringify(dir)}`);
  for (const step of steps)
    await page.evaluate(
      `(${scrollStep.toString()})([document.documentElement, ...document.querySelectorAll("[data-scroll]")], [...document.querySelectorAll("[data-target]")], [...document.querySelectorAll("[data-reveal]")], ${JSON.stringify(step)})`,
    );
  return page.evaluate(async () => {
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    const all = [...document.body.querySelectorAll<HTMLElement>("*")];
    return {
      scrollers: [
        document.documentElement,
        ...all.filter((element) => element.dataset.scroll != null),
      ].map((element) => [
        element.scrollLeft,
        element.scrollTop,
        element.scrollWidth,
        element.scrollHeight,
      ]),
      rects: all.map((element) => {
        const rect = element.getBoundingClientRect();
        return [rect.x, rect.y, rect.width, rect.height];
      }),
      heights: all.map((element) => getComputedStyle(element).height),
      hits: all.map((element) => {
        if (element.dataset.hit == null) return -2;
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.x + rect.width / 2,
          rect.y + rect.height / 2,
        );
        return hit == null ? -1 : all.indexOf(hit as HTMLElement);
      }),
    };
  });
}

async function headlessScrolled(
  name: string,
  dir: string,
  steps: Array<ScrollStep>,
): Promise<Scrolled> {
  const component = await isolatedFixture(name);
  const app = render(component, { viewport: oracle.viewport });
  const html = dom(nativeDocument.documentElement);
  html.setAttribute("dir", dir);
  app.settle();
  const all = [...app.elements()];
  const scrollers = [
    html,
    ...all.filter((element) => Object.hasOwn(element.dataset, "scroll")),
  ];
  for (const step of steps) {
    scrollStep(
      scrollers,
      all.filter((element) => Object.hasOwn(element.dataset, "target")),
      all.filter((element) => Object.hasOwn(element.dataset, "reveal")),
      step,
    );
    app.settle();
  }
  const out: Scrolled = {
    scrollers: scrollers.map((element) => [
      element.scrollLeft,
      element.scrollTop,
      element.scrollWidth,
      element.scrollHeight,
    ]),
    rects: all.map((element) => {
      const { x, y, width, height } = app.rect(element);
      return [x, y, width, height];
    }),
    heights: all.map((element) => app.style(element, "height") ?? ""),
    hits: all.map((element) => {
      if (!Object.hasOwn(element.dataset, "hit")) return -2;
      const { x, y, width, height } = app.rect(element);
      return headlessHit(
        app,
        all,
        all.map((item) => nodeIdOf(item)),
        x + width / 2,
        y + height / 2,
      );
    }),
  };
  html.removeAttribute("dir");
  await app.destroy();
  return out;
}

function scrolledDifferences(want: Scrolled, got: Scrolled): Array<string> {
  const out: Array<string> = [];
  for (const [index, values] of want.scrollers.entries()) {
    const found = got.scrollers[index] ?? [];
    if (isOff(values, found))
      out.push(
        `scroller #${index}: chromium ${values.join(", ")}; core ${found.join(", ")}`,
      );
  }
  for (const [index, rect] of want.rects.entries()) {
    const found = got.rects[index] ?? [];
    if (isOff(rect, found))
      out.push(
        `#${index} rect: chromium ${rect.join(", ")}; core ${found.join(", ")}`,
      );
    if (want.heights[index] !== got.heights[index])
      out.push(
        `#${index} height: chromium ${want.heights[index]}; core ${got.heights[index]}`,
      );
    if (want.hits[index] !== got.hits[index])
      out.push(
        `#${index} hit at center: chromium #${want.hits[index]}; core #${got.hits[index]}`,
      );
  }
  return out;
}

const RTL_SCROLL_CASES: Array<[string, Array<ScrollStep>]> = [
  ["at rest", []],
  ["scrollLeft -60", [{ left: -60 }]],
  ["scrollLeft -10_000", [{ left: -10_000 }]],
  ["scrollLeft 50", [{ left: -100 }, { left: 50 }]],
  ["scrollTop -30", [{ top: -30 }]],
  ["scrollBy", [{ left: -100 }, { by: 40 }]],
  ["scrollTo", [{ to: -75 }]],
  ["scrollIntoView", [{ into: true }]],
];

group("rtl scrolling", () => {
  for (const fixture of RTL_SCROLL_FIXTURES.keys()) {
    for (const [name, steps] of RTL_SCROLL_CASES) {
      test(`${fixture} ${name}`, async () => {
        const dir = RTL_SCROLL_FIXTURES.get(fixture) ?? "ltr";
        expect(
          scrolledDifferences(
            await chromiumScrolled(fixture, dir, steps),
            await headlessScrolled(fixture, dir, steps),
          ),
        ).toEqual([]);
      });
    }
  }
});

const POSITIONED_SCROLL_CASES: Array<[string, Array<ScrollStep>]> = [
  ["at rest", []],
  ["scrollTop 30", [{ top: 30 }]],
  ["scrollTop 150", [{ top: 150 }]],
  ["scrollTop 500", [{ top: 500 }]],
  ["scrollTop 10_000", [{ top: 10_000 }]],
  ["scrollLeft 100", [{ top: 200 }, { left: 100 }]],
  ["revealed after scrolling", [{ top: 400 }, { reveal: true }]],
];

group("fixed and sticky scrolling", () => {
  for (const fixture of POSITIONED_SCROLL_FIXTURES) {
    for (const [name, steps] of POSITIONED_SCROLL_CASES) {
      test(`${fixture} ${name}`, async () => {
        expect(
          scrolledDifferences(
            await chromiumScrolled(fixture, "ltr", steps),
            await headlessScrolled(fixture, "ltr", steps),
          ),
        ).toEqual([]);
      });
    }
  }
});

const SIZE_SCROLL_CASES: Array<[string, Array<ScrollStep>]> = [
  ["at rest", []],
  ["scrolled to the end", [{ top: 10_000 }, { left: 10_000 }]],
];

group("scrollable overflow", () => {
  for (const fixture of SIZE_SCROLL_FIXTURES) {
    for (const [name, steps] of SIZE_SCROLL_CASES) {
      test(`${fixture} ${name}`, async () => {
        expect(
          scrolledDifferences(
            await chromiumScrolled(fixture, "ltr", steps),
            await headlessScrolled(fixture, "ltr", steps),
          ),
        ).toEqual([]);
      });
    }
  }
});
