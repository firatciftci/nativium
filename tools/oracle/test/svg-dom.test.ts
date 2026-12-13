import { installWindow, render } from "@nativium/svelte/headless";
import { afterAll, describe, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

installWindow();

const oracle = await startOracle();

afterAll(async () => {
  await oracle.close();
});

type Tools = {
  round: (value: number) => number;
  attempt: (run: () => unknown) => unknown;
  call: (target: object, name: string, args: Array<unknown>) => unknown;
};

type Probe = (document: Document, tools: Tools) => unknown;

function tools(): Tools {
  return {
    round: (value) => Math.round(value * 10) / 10 + 0,
    attempt: (run) => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as DOMException;
        return `${name}: ${message}`;
      }
    },
    call: (target, name, args) => {
      const method = Reflect.get(target, name) as (
        ...values: Array<unknown>
      ) => unknown;
      return method.apply(target, args);
    },
  };
}

function textContent(
  document: Document,
  { round, attempt, call }: Tools,
): unknown {
  const out: Array<unknown> = [];
  for (const element of document.querySelectorAll<SVGTextContentElement>(
    "text, tspan, textPath",
  )) {
    const count = element.getNumberOfChars();
    const chars: Array<unknown> = [];
    for (let index = 0; index < count; index += 1) {
      const start = element.getStartPositionOfChar(index);
      const end = element.getEndPositionOfChar(index);
      const extent = element.getExtentOfChar(index);
      chars.push(
        [
          start.x,
          start.y,
          end.x,
          end.y,
          extent.x,
          extent.y,
          extent.width,
          extent.height,
          element.getRotationOfChar(index),
        ].map((value) => round(value)),
      );
    }
    out.push({
      count,
      length: round(element.getComputedTextLength()),
      sub: count > 1 ? round(element.getSubStringLength(1, count - 1)) : null,
      chars,
      past: [
        attempt(() => element.getStartPositionOfChar(count)),
        attempt(() => element.getEndPositionOfChar(-1)),
        attempt(() => element.getExtentOfChar(count + 2)),
        attempt(() => element.getRotationOfChar(count)),
        attempt(() => element.getSubStringLength(count, 1)),
        attempt(() => element.getSubStringLength(count + 1, 1)),
        attempt(() => round(element.getSubStringLength(0, 1000))),
        attempt(() => round(element.getSubStringLength(1, -1))),
        attempt(() => call(element, "getSubStringLength", [0])),
        attempt(() => call(element, "getCharNumAtPosition", [])),
        attempt(() => element.getCharNumAtPosition({ x: 1e9 })),
      ],
    });
  }
  return out;
}

function charHits(document: Document): unknown {
  const out: Array<unknown> = [];
  const svg = document.querySelector("svg");
  if (svg == null) return out;
  const box = svg.getBoundingClientRect();
  for (const element of document.querySelectorAll<SVGTextContentElement>(
    "text, tspan, textPath",
  )) {
    const row: Array<number> = [];
    for (let y = 0; y < box.height; y += 7)
      for (let x = 0; x < box.width; x += 7) {
        const point = new DOMPoint(x, y);
        const at = element.getCharNumAtPosition(point);
        if (at >= 0) row.push(x, y, at);
      }
    out.push(row);
  }
  return out;
}

function extentHits(document: Document): unknown {
  const out: Array<unknown> = [];
  for (const element of document.querySelectorAll<SVGTextElement>("text")) {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let index = 0; index < element.getNumberOfChars(); index += 1) {
      const extent = element.getExtentOfChar(index);
      left = Math.min(left, extent.x);
      top = Math.min(top, extent.y);
      right = Math.max(right, extent.x + extent.width);
      bottom = Math.max(bottom, extent.y + extent.height);
    }
    const row: Array<number> = [];
    for (let y = Math.round(top) - 3; y <= bottom + 3; y += 3)
      for (let x = Math.round(left) - 3; x <= right + 3; x += 3) {
        const at = element.getCharNumAtPosition(new DOMPoint(x + 0.5, y + 0.5));
        if (at >= 0) row.push(x, y, at);
      }
    out.push(row);
  }
  return out;
}

const FIXTURES: Record<string, Record<string, Probe>> = {
  SvgTextHits: { textContent, charHits },
  SvgTextChars: { textContent, charHits },
  SvgTextOrientation: { textContent, charHits },
  SvgTextBaseline: { textContent, extentHits },
};

async function chromium(fixture: string, probe: Probe): Promise<unknown> {
  await oracle.open(fixture);
  return oracle.page.evaluate(
    `(${probe.toString()})(document, (${tools.toString()})())`,
  );
}

async function headless(fixture: string, probe: Probe): Promise<unknown> {
  const component = await isolatedFixture(fixture);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  const result = probe(document, tools());
  await app.destroy();
  return result;
}

for (const [fixture, probes] of Object.entries(FIXTURES))
  describe(`${fixture} text content methods match Chromium`, () => {
    for (const [name, probe] of Object.entries(probes))
      it(
        name,
        async () => {
          const theirs = await chromium(fixture, probe);
          const ours = await headless(fixture, probe);
          expect(ours).toEqual(theirs);
        },
        ORACLE_TIMEOUT,
      );
  });
