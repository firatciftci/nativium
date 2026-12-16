import { render } from "@nativium/svelte/headless";
import { afterAll, describe, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "HiddenScroll";

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type Box = {
  id: string;
  scrollTop: number;
  scrollLeft: number;
  getBoundingClientRect: () => { x: number; y: number };
};

type Hits = Array<string | null>;

function hits(
  shut: Box,
  sideways: Box,
  at: (x: number, y: number) => { id: string } | null,
): Hits {
  shut.scrollTop = 12;
  sideways.scrollLeft = 30;
  const probe = (box: Box, dx: number, dy: number): string | null => {
    const rect = box.getBoundingClientRect();
    return at(rect.x + dx, rect.y + dy)?.id ?? null;
  };
  return [
    probe(shut, 15, 6),
    probe(shut, 15, 11),
    probe(sideways, 5, 6),
    probe(sideways, 29, 6),
    String(shut.scrollTop),
    String(sideways.scrollLeft),
  ];
}

async function chromium(): Promise<Hits> {
  await oracle.open(FIXTURE);
  return page.evaluate(
    `(${hits.toString()})(document.getElementById("shut"), document.getElementById("sideways"), (x, y) => document.elementFromPoint(x, y))`,
  );
}

async function headless(): Promise<Hits> {
  const component = await isolatedFixture(FIXTURE);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  const all = [...app.elements()];
  const shut = all.find((element) => element.id === "shut");
  const sideways = all.find((element) => element.id === "sideways");
  if (shut == null || sideways == null) throw new Error("no boxes");
  const result = hits(shut, sideways, (x, y) => {
    app.settle();
    return document.elementFromPoint(x, y);
  });
  await app.destroy();
  return result;
}

describe("programmatic scroll on overflow: hidden", () => {
  it(
    "hit tests the scrolled content where Chromium does",
    async () => {
      const expected = await chromium();
      expect(expected).toEqual([
        "second",
        "second",
        "right",
        "right",
        "12",
        "30",
      ]);
      expect(await headless()).toEqual(expected);
    },
    ORACLE_TIMEOUT,
  );
});
