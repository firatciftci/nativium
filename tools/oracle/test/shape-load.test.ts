import "#window";
import type { AddressInfo } from "node:net";
import { installWindow, render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { afterAll, expect, it, vi } from "vitest";
import {
  IMAGE_DELAY,
  isolatedFixture,
  ORACLE_TIMEOUT,
  startOracle,
} from "./harness.ts";

installWindow();

const FIXTURE = "ShapeLoad";
const IMAGE = "/delayed/triangle.svg";

type Lines = Array<[number, number]>;

const realFetch = fetch;
const oracle = await startOracle();
const { page } = oracle;

const TRIANGLE = readFileSync(
  new URL("../fixtures/assets/triangle.svg", import.meta.url),
);
const served = new Map<string, () => void>();
const other = createServer((request, response) => {
  response.on("finish", () => served.get(request.url ?? "")?.());
  response.writeHead(200, {
    "content-type": "image/svg+xml",
    ...(request.url?.startsWith("/open/") === true && {
      "access-control-allow-origin": "*",
    }),
  });
  response.end(TRIANGLE);
});
await new Promise<void>((resolve) => {
  other.listen(0, "127.0.0.1", resolve);
});
const OTHER = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;

afterAll(async () => {
  await oracle.close();
  other.close();
});

await page.addInitScript(() => {
  Object.assign(globalThis, {
    lines: () => {
      const out: Array<[number, number]> = [];
      const text = document.querySelector("p")?.firstChild;
      if (text == null) return out;
      const range = document.createRange();
      range.selectNodeContents(text);
      for (const rect of range.getClientRects())
        if (rect.width > 0) out.push([rect.x, rect.y]);
      return out;
    },
  });
});

declare function lines(): Lines;

async function chromiumLines(): Promise<Lines> {
  return page.evaluate<Lines>("lines()");
}

function headlessLines(app: ReturnType<typeof render>): Lines {
  const paragraph = app.find((element) => element.localName === "p");
  return Array.from(app.textRects(paragraph), (rect): [number, number] => [
    rect.x,
    rect.y,
  ]);
}

it(
  "reflows text around a shape image that arrives after the first layout",
  async () => {
    await oracle.open(FIXTURE);
    const chromiumBefore = await chromiumLines();
    await page.waitForFunction(
      (before) => JSON.stringify(lines()) !== before,
      JSON.stringify(chromiumBefore),
      { timeout: IMAGE_DELAY * 5 },
    );
    const chromiumAfter = await chromiumLines();

    const base = new URL(page.url());
    const arrived = new Map<string, Uint8Array | null>();
    const component = await isolatedFixture(FIXTURE);
    const app = render(component, {
      viewport: oracle.viewport,
      cssImages: (url) => arrived.get(url),
    });
    await Promise.resolve();
    app.settle();
    const headlessBefore = headlessLines(app);
    const response = await realFetch(new URL(IMAGE, base));
    arrived.set(IMAGE, new Uint8Array(await response.arrayBuffer()));
    app.settle();
    const headlessAfter = headlessLines(app);
    await app.destroy();

    expect(chromiumAfter).not.toEqual(chromiumBefore);
    expect(headlessBefore).toEqual(chromiumBefore);
    expect(headlessAfter).toEqual(chromiumAfter);
  },
  ORACLE_TIMEOUT,
);

it(
  "ignores a cross-origin shape image that the server doesn't share with CORS",
  async () => {
    const results: Record<string, { chromium: Lines; headless: Lines }> = {};
    for (const access of ["open", "closed"]) {
      const path = `/${access}/triangle.svg`;
      const url = `${OTHER}${path}`;
      await oracle.open(FIXTURE);
      const before = await chromiumLines();
      const delivered = new Promise<void>((resolve) => {
        served.set(path, resolve);
      });
      await page.evaluate(
        `document.querySelector(".float").style.shapeOutside = "url(${url})"`,
      );
      await delivered;
      if (access === "open")
        await page.waitForFunction(
          (old) => JSON.stringify(lines()) !== old,
          JSON.stringify(before),
        );
      else
        await page.evaluate(
          "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
        );
      const chromium = await chromiumLines();

      const component = await isolatedFixture(FIXTURE);
      vi.stubGlobal("location", new URL(page.url()));
      vi.stubGlobal("fetch", async (input: URL) =>
        input.pathname.startsWith("/open/")
          ? new Response(TRIANGLE)
          : Promise.reject(new TypeError("Failed to fetch")),
      );
      const app = render(component, {
        viewport: oracle.viewport,
        cssImages: (wanted) => (wanted === url ? TRIANGLE : undefined),
      });
      const float = app.find((element) => element.className.includes("float"));
      float.style.setProperty("shape-outside", `url(${url})`);
      app.settle();
      await new Promise((resolve) => setTimeout(resolve, 0));
      app.settle();
      const headless = headlessLines(app);
      await app.destroy();
      vi.unstubAllGlobals();
      results[access] = { chromium, headless };
    }
    expect(results.open?.chromium).not.toEqual(results.closed?.chromium);
    expect(results.open?.headless).toEqual(results.open?.chromium);
    expect(results.closed?.headless).toEqual(results.closed?.chromium);
  },
  ORACLE_TIMEOUT,
);
