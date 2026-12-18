import { HeadlessHost } from "@nativium/core/internal/dev";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { releaseBuild } from "./frameworks/release.ts";

const counter = fileURLToPath(
  new URL("../../../apps/counter", import.meta.url),
);
const SETTLE = { timeout: 10_000, interval: 25 };
const TAP_PLUS =
  '{ const box = document.querySelector(".plus").getBoundingClientRect(); __nativium.tap(box.x + box.width / 2, box.y + box.height / 2); }';
const COUNT = 'document.querySelector(".count").textContent';
const FRAMES =
  "globalThis.drawn = 0; { const tick = () => { drawn++; requestAnimationFrame(tick); }; requestAnimationFrame(tick); }";

async function serve(
  bundle: string,
): Promise<{ close: () => void; port: number }> {
  const server = createServer((request, response) => {
    const file = path.join(
      bundle,
      new URL(request.url ?? "/", "http://localhost").pathname,
    );
    if (existsSync(file) && statSync(file).isFile())
      response.end(readFileSync(file));
    else {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  return {
    close: () => server.close(),
    port: typeof address === "object" && address != null ? address.port : 0,
  };
}

it("runs two windows of one app side by side, each with its own document, session storage, frames, and input, sharing local storage and broadcast channels", async () => {
  const bundle = path.join(await releaseBuild(counter), "native");
  const server = await serve(bundle);
  const first = new HeadlessHost(`http://localhost:${server.port}/`, {
    script: path.join(bundle, "main.js"),
  });
  await first.start();
  const second = await first.openWindow();
  try {
    await vi.waitFor(() => {
      expect([first.evaluate(COUNT), second.evaluate(COUNT)]).toEqual([
        "0",
        "0",
      ]);
    }, SETTLE);

    first.evaluate('globalThis.mark = "first"; document.title = "One"');
    expect(
      second.evaluate("[typeof globalThis.mark, document.title].join()"),
    ).toBe("undefined,Counter");
    expect(first.evaluate("document === globalThis.document")).toBe(true);

    second.evaluate(
      'globalThis.stored = []; addEventListener("storage", (event) => stored.push([event.key, event.oldValue, event.newValue, event.storageArea === localStorage, event.url].join()))',
    );
    first.evaluate(
      'globalThis.stored = []; addEventListener("storage", (event) => stored.push(event.key)); sessionStorage.setItem("tab", "first"); localStorage.setItem("shared", "yes")',
    );
    await vi.waitFor(() => {
      expect(second.evaluate('stored.join("|")')).toBe(
        `shared,,yes,true,http://localhost:${server.port}/`,
      );
    }, SETTLE);
    expect(first.evaluate('stored.join("|")')).toBe("");
    expect(
      second.evaluate(
        '[localStorage.getItem("shared"), sessionStorage.getItem("tab"), sessionStorage.length].join()',
      ),
    ).toBe("yes,,0");
    expect(first.evaluate('sessionStorage.getItem("tab")')).toBe("first");

    second.evaluate(
      'globalThis.heard = []; globalThis.channel = new BroadcastChannel("windows"); channel.onmessage = (event) => heard.push(event.data)',
    );
    first.evaluate(
      'globalThis.channel = new BroadcastChannel("windows"); globalThis.heard = []; channel.onmessage = (event) => heard.push(event.data); channel.postMessage({ from: "first" })',
    );
    await vi.waitFor(() => {
      expect(second.evaluate("JSON.stringify(heard)")).toBe(
        '[{"from":"first"}]',
      );
    }, SETTLE);
    expect(first.evaluate("heard.length")).toBe(0);

    first.evaluate(TAP_PLUS);
    first.evaluate(TAP_PLUS);
    second.evaluate(TAP_PLUS);
    await vi.waitFor(() => {
      expect([first.evaluate(COUNT), second.evaluate(COUNT)]).toEqual([
        "2",
        "1",
      ]);
    }, SETTLE);

    first.evaluate(FRAMES);
    second.evaluate(FRAMES);
    await vi.waitFor(() => {
      expect(first.evaluate("drawn")).toBeGreaterThan(3);
      expect(second.evaluate("drawn")).toBeGreaterThan(3);
    }, SETTLE);
  } finally {
    second.close();
    first.close();
    server.close();
  }
}, 180_000);
