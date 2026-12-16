import { mount } from "svelte";
import type { Geometry, Measured } from "./properties.ts";
import { loadFixture } from "./fixtures.ts";
import { deepElementFromPoint, probes, shadowIncluding } from "./walk.ts";

type Box = [number, number, number, number];

function textRects(element: Element): Array<Box> {
  const out: Array<Box> = [];
  for (const child of element.childNodes) {
    if (child.nodeType !== Node.TEXT_NODE) continue;
    const range = document.createRange();
    range.selectNodeContents(child);
    for (const rect of range.getClientRects()) {
      if (rect.width > 0) out.push([rect.x, rect.y, rect.width, rect.height]);
    }
  }
  return out;
}

function clientRects(element: Element, isInline: boolean): Array<Box> {
  const out: Array<Box> = [];
  for (const rect of element.getClientRects()) {
    const previous = out.at(-1);
    const isCulledPiece =
      isInline &&
      previous?.[1] === rect.y &&
      previous[3] === rect.height &&
      Math.abs(previous[0] + previous[2] - rect.x) < 1e-3;
    if (previous != null && isCulledPiece) previous[2] += rect.width;
    else out.push([rect.x, rect.y, rect.width, rect.height]);
  }
  return out;
}

function geometry(
  element: Element,
  computed: CSSStyleDeclaration,
  shapes: ReadonlyArray<string>,
): Geometry | null {
  if (
    !(element instanceof SVGGraphicsElement) ||
    !shapes.includes(element.localName) ||
    element.closest("defs, clipPath, mask, pattern, symbol, marker") != null ||
    computed.display === "none" ||
    computed.vectorEffect !== "none" ||
    (computed.fill === "none" && computed.stroke === "none")
  )
    return null;
  const box = element.getBBox();
  let outer = element.ownerSVGElement;
  while (outer?.ownerSVGElement != null) outer = outer.ownerSVGElement;
  const screen = element.getScreenCTM();
  const origin = outer?.getBoundingClientRect();
  const matrix =
    screen == null || origin == null || outer === element.ownerSVGElement
      ? element.getCTM()
      : new DOMMatrix([1, 0, 0, 1, -origin.left, -origin.top]).multiply(screen);
  if (matrix == null) return null;
  return {
    bbox: [box.x, box.y, box.width, box.height],
    ctm: [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f],
  };
}

function measure(
  properties: ReadonlyArray<string>,
  shapes: ReadonlyArray<string>,
): Array<Measured> {
  const out: Array<Measured> = [];
  const all = shadowIncluding();
  for (const element of all) {
    const { x, y, width, height } = element.getBoundingClientRect();
    const computed = getComputedStyle(element);
    const styles: Record<string, string> = {};
    for (const property of properties)
      styles[property] = computed.getPropertyValue(property);
    let target = deepElementFromPoint(x + width / 2, y + height / 2);
    while (target instanceof SVGElement && target.ownerSVGElement != null)
      target = target.ownerSVGElement;
    out.push({
      tag: element.localName,
      rect: [x, y, width, height],
      rects: clientRects(element, computed.display === "inline"),
      text: textRects(element),
      styles,
      hit: target == null ? -1 : all.indexOf(target),
      inSvg: element instanceof SVGElement && element.ownerSVGElement != null,
      geometry: geometry(element, computed, shapes),
    });
  }
  return out;
}

Object.assign(globalThis, { measure, ...probes });

const name = new URLSearchParams(location.search).get("fixture") ?? "";
const component = await loadFixture(name);
await document.fonts.load("16px Ahem");
document.body.replaceChildren();
mount(component, { target: document.body });
await Promise.allSettled(
  [
    ...document.images,
    ...document.querySelectorAll<
      SVGImageElement & Pick<HTMLImageElement, "decode">
    >("image"),
  ].map(async (image) => image.decode()),
);
if (
  [...document.querySelectorAll("*")].some((element) => {
    const computed = getComputedStyle(element);
    return (
      computed.contentVisibility === "auto" ||
      computed.getPropertyValue("scroll-target-group") === "auto" ||
      computed.getPropertyValue("scroll-marker-group") !== "none" ||
      computed.getPropertyValue("anchor-name") !== "none" ||
      ["left", "right", "up", "down"].some(
        (direction) =>
          getComputedStyle(element, `::scroll-button(${direction})`).content !==
          "normal",
      )
    );
  })
)
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );
document.body.dataset.ready = "";
