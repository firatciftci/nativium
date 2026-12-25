import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { parsePolicies } from "#web/csp";
import { markupOf } from "#web/page";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const LONG = `a${" ".repeat(100_000)}b`;
const LIMIT = 1000;

const server = createServer((request, response) => {
  response.writeHead(200, { "content-type": "text/html" });
  response.end(
    request.url === "/echo"
      ? JSON.stringify(request.headers["x-value"])
      : "<!doctype html><html><body></body></html>",
  );
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.goto(url);

afterAll(async () => {
  await browser.close();
  await new Promise((resolve) => {
    server.close(resolve);
  });
});

async function edges(): Promise<Record<string, Array<unknown>>> {
  const attempt = async (run: () => unknown): Promise<unknown> => {
    try {
      return await run();
    } catch (error) {
      return (error as Error).name;
    }
  };
  const out: Record<string, Array<unknown>> = {};
  for (const code of [9, 10, 11, 12, 13, 32, 0xa0]) {
    const edge = String.fromCodePoint(code);
    const around = `${edge}a b${edge}`;
    out[code] = [
      await attempt(() => new Headers({ "x-value": around }).get("x-value")),
      await attempt(async () => {
        const request = new XMLHttpRequest();
        request.open("GET", "/echo");
        request.setRequestHeader("x-value", around);
        const done = new Promise((resolve) => {
          request.addEventListener("loadend", resolve);
        });
        request.send();
        await done;
        return request.responseText;
      }),
      await attempt(async () => {
        if ([9, 10, 13].includes(code)) return null;
        const response = await fetch(`data:${edge}text/css${edge},x`);
        return response.headers.get("content-type");
      }),
      await attempt(async () => {
        if (code === 0xa0) return null;
        await cookieStore.set(`${edge}edge${edge}`, around);
        const found = await cookieStore.get("edge");
        await cookieStore.delete(`${edge}edge${edge}`);
        return [found?.value, (await cookieStore.get("edge")) == null];
      }),
      await attempt(async () => {
        const frame = document.createElement("iframe");
        const loaded = new Promise((resolve) => {
          frame.addEventListener("load", resolve, { once: true });
        });
        frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="${`&#${code};`}style-src-attr 'none'"><p>x</p>`;
        document.body.append(frame);
        await loaded;
        const text = frame.contentDocument?.querySelector("p");
        text?.setAttribute("style", "color: red");
        const color = text == null ? null : getComputedStyle(text).color;
        frame.remove();
        return color;
      }),
    ];
  }
  return out;
}

it("trims the characters Chromium trims from header values, data: types, cookies, and policies", async () => {
  const expected = await page.evaluate(edges);
  const app = launch(Counter, { url });
  try {
    expect(await edges()).toEqual(expected);
  } finally {
    await app.destroy();
  }
});

const places: Record<string, () => unknown> = {
  "a header value": () => {
    expect(new Headers({ x: ` ${LONG} ` }).get("x")).toBe(LONG);
  },
  "an XMLHttpRequest header value": () => {
    const request = new XMLHttpRequest();
    request.open("GET", "/echo");
    request.setRequestHeader("x-value", ` ${LONG} `);
    request.abort();
  },
  "a data: URL's type": async () => {
    const response = await fetch(`data:${LONG},x`);
    expect(response.headers.get("content-type")).toBe(
      "text/plain;charset=US-ASCII",
    );
  },
  "a cookie's value": async () => {
    await expect(cookieStore.set("long", ` ${LONG} `)).rejects.toThrow(
      TypeError,
    );
  },
  "a policy directive": () => {
    expect(parsePolicies(` img-src ${LONG} `, "enforce", false)).toHaveLength(
      1,
    );
  },
};

for (const [place, run] of Object.entries(places))
  it(`trims ${place} with a long run of inner spaces in linear time`, async () => {
    const app = launch(Counter, { url });
    try {
      const begun = performance.now();
      await run();
      expect(performance.now() - begun).toBeLessThan(LIMIT);
    } finally {
      await app.destroy();
    }
  });

it("reads a Content-Type with an unclosed quote full of escapes in linear time", () => {
  const begun = performance.now();
  expect(
    markupOf(`text/html;a="${String.raw`\"`.repeat(100_000)}\\`, "<p>x"),
  ).toBe("<p>x");
  expect(performance.now() - begun).toBeLessThan(LIMIT);
});
