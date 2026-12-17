const SVG = "http://www.w3.org/2000/svg";

function svgElement(
  tag: string,
  attributes: Record<string, string>,
  text?: string,
): SVGElement {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes))
    element.setAttribute(name, value);
  if (text != null) element.append(text);
  return element;
}

function strayShapes(node: HTMLElement): void {
  const rect = svgElement("rect", { width: "30", height: "30" }, "stray text");
  const text = svgElement("text", { x: "0", y: "10" }, "loose");
  node.append(rect, text, "after");
}

function scriptedIcon(node: HTMLElement): void {
  const svg = svgElement("svg", {
    width: "40",
    height: "20",
    viewBox: "0 0 40 20",
  });
  svg.append(
    svgElement("circle", { cx: "10", cy: "10", r: "8" }),
    svgElement("text", { x: "20", y: "15" }, "ok"),
  );
  node.append(svg);
}

function htmlInSvg(node: Element): void {
  const div = document.createElement("div");
  div.className = "lost";
  div.append("not drawn");
  const object = svgElement("foreignObject", {
    x: "5",
    y: "5",
    width: "100",
    height: "40",
  });
  const card = document.createElement("p");
  card.className = "card";
  card.append("inside");
  object.append(card);
  node.append(div, object);
}

export default function setup(root: HTMLElement): void {
  const [stray, icon] = root.querySelectorAll<HTMLElement>(":scope > .row");
  if (stray != null) strayShapes(stray);
  if (icon != null) scriptedIcon(icon);
  const host = root.querySelector(":scope > svg");
  if (host != null) htmlInSvg(host);
}
