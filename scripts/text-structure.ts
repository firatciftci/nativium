export type Box = [x: number, y: number, width: number, height: number];

export type TextStructure = {
  breaks: Array<number>;
  lines: Array<Box>;
  baseline: number;
  carets: Array<Box | null>;
};

export function measureStructure(selector: string, origin?: string): string {
  return `JSON.stringify((() => {
    const fixed = ${origin == null ? "null" : `document.querySelector(${JSON.stringify(origin)})`};
    return [...document.querySelectorAll(${JSON.stringify(selector)})].map((element) => {
      const base = (fixed ?? element).getBoundingClientRect();
      const box = (r) => [r.x - base.x, r.y - base.y, r.width, r.height];
      const texts = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node != null; node = walker.nextNode()) texts.push(node);
      const range = document.createRange();
      const carets = [];
      const breaks = [];
      let at = 0;
      let top = null;
      for (const text of texts) {
        for (let offset = 0; offset <= text.data.length; offset++) {
          range.setStart(text, offset);
          range.setEnd(text, offset);
          const rect = range.getClientRects()[0];
          carets.push(rect == null ? null : box(rect));
          if (rect == null) continue;
          if (top != null && rect.y > top + rect.height / 2) breaks.push(at + offset);
          top = rect.y;
        }
        at += text.data.length;
      }
      range.selectNodeContents(element);
      const lines = [...range.getClientRects()].filter((r) => r.width > 0).map(box);
      const marker = document.createElement("span");
      marker.setAttribute("style", "display: inline-block; width: 0; height: 0; vertical-align: baseline");
      element.append(marker);
      const baseline = marker.getBoundingClientRect().y - base.y;
      marker.remove();
      return { breaks, lines, baseline, carets };
    });
  })())`;
}

function boxes(
  name: string,
  mine: Array<Box | null>,
  theirs: Array<Box | null>,
  tolerance: number,
  reference: string,
): Array<string> {
  if (mine.length !== theirs.length)
    return [`${name}: ${mine.length} boxes, ${reference} has ${theirs.length}`];
  const out: Array<string> = [];
  for (const [index, box] of theirs.entries()) {
    const other = mine[index];
    if (box == null || other == null) {
      if (box !== other) out.push(`${name} ${index}: only one of us has a box`);
      continue;
    }
    const drift = Math.max(
      ...box.map((value, at) => Math.abs(value - (other[at] ?? Infinity))),
    );
    if (drift > tolerance)
      out.push(
        `${name} ${index}: [${other.map((value) => value.toFixed(2)).join(", ")}], ${reference} [${box.map((value) => value.toFixed(2)).join(", ")}]`,
      );
  }
  return out;
}

export function compareStructure(
  mine: Array<TextStructure>,
  theirs: Array<TextStructure>,
  tolerance = 1,
  reference = "Chromium",
): Array<string> {
  if (mine.length !== theirs.length)
    return [`${mine.length} text blocks, ${reference} has ${theirs.length}`];
  const out: Array<string> = [];
  for (const [index, want] of theirs.entries()) {
    const got = mine[index];
    if (got == null) continue;
    if (got.breaks.join(",") !== want.breaks.join(","))
      out.push(
        `block ${index}: lines break at ${got.breaks.join(", ") || "none"}, ${reference} at ${want.breaks.join(", ") || "none"}`,
      );
    if (Math.abs(got.baseline - want.baseline) > tolerance)
      out.push(
        `block ${index}: baseline ${got.baseline.toFixed(2)}, ${reference} ${want.baseline.toFixed(2)}`,
      );
    out.push(
      ...boxes(
        `block ${index} line`,
        got.lines,
        want.lines,
        tolerance,
        reference,
      ),
      ...boxes(
        `block ${index} caret`,
        got.carets,
        want.carets,
        tolerance,
        reference,
      ),
    );
  }
  return out;
}
