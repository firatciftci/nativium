import type { Page } from "playwright-core";
import { readFileSync } from "node:fs";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const { context: PHONE, meta: PHONE_META } = inject("phone");

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

const ORIGIN = "https://app.test/";
const browser = await chromium.connect(inject("chromium"));
const context = await browser.newContext(PHONE);

async function open(): Promise<Page> {
  const opened = await context.newPage();
  await opened.route(`${ORIGIN}**`, async (route) =>
    route.fulfill({
      body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
      contentType: "text/html",
    }),
  );
  await opened.goto(ORIGIN);
  return opened;
}

const page = await open();

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;
function fixture(name: string): string {
  return readFileSync(
    new URL(`fixtures/file-system/${name}`, import.meta.url),
    "utf8",
  )
    .trim()
    .replace(/;$/u, "");
}

afterAll(async () => {
  await browser.close();
});

async function compare(source: string, oracle = source): Promise<void> {
  const expected: unknown = await page.evaluate(oracle);
  expect(String(expected)).not.toMatch(/"fail"|"THROWN"/u);
  const app = launch(Counter, { url: ORIGIN });
  try {
    expect(JSON.parse(String(await evaluate(source)))).toEqual(
      JSON.parse(String(expected)),
    );
  } finally {
    await app.destroy();
  }
}

function inWorker(body: string): string {
  const source = `${body}.then((value) => postMessage(JSON.stringify(value)), (error) => postMessage(JSON.stringify({ fail: String(error) })));`;
  return `(async () => {
  const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(source)}], { type: "text/javascript" })));
  const result = await new Promise((resolve) => {
    worker.onmessage = (event) => resolve(event.data);
    setTimeout(() => resolve(JSON.stringify({ fail: "timeout" })), 10000);
  });
  worker.terminate();
  return result;
})()`;
}

for (const name of ["shape", "behavior"]) {
  it(`runs the origin private file system ${name} probe in a window as Chromium does`, async () => {
    await compare(
      `${fixture(`${name}.js`)}.then((value) => JSON.stringify(value))`,
    );
  }, 30_000);

  it(`runs the origin private file system ${name} probe in a worker as Chromium does`, async () => {
    await compare(inWorker(fixture(`${name}.js`)));
  }, 30_000);
}

it("releases a terminated worker's sync access handle at once, as Chromium does", async () => {
  const probe = (canWait: boolean): string =>
    `(${fixture("terminate.js")})(${String(canWait)}).then((value) => JSON.stringify(value))`;
  await compare(probe(false), probe(true));
}, 30_000);

const LEAK = `(async (name) => {
  const root = await navigator.storage.getDirectory();
  const file = await root.getFileHandle(name, { create: true });
  const stream = await file.createWritable();
  await stream.write({ data: "x" }).catch(() => null);
  globalThis.kept = await (await root.getFileHandle(name + "2", { create: true })).createWritable();
})`;

const TAKE = `(async (name) => {
  const root = await navigator.storage.getDirectory();
  const out = [];
  for (const each of [name, name + "2"]) {
    const file = await root.getFileHandle(each);
    try {
      const stream = await file.createWritable({ mode: "exclusive" });
      await stream.write("y");
      await stream.close();
      out.push([each === name, await (await file.getFile()).text()]);
    } catch (error) {
      out.push([each === name, error.name]);
    }
    await root.removeEntry(each);
  }
  return JSON.stringify(out);
})`;

const RELEASED = `(async (name) => {
  const root = await navigator.storage.getDirectory();
  const started = Date.now();
  for (const each of [name, name + "2"])
    for (;;)
      try {
        const file = await root.getFileHandle(each);
        await (await file.createWritable({ mode: "exclusive" })).abort();
        break;
      } catch (error) {
        if (Date.now() - started > 5000) throw error;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
})`;

it("releases a closed window's writables at once, which takes Chromium a few milliseconds", async () => {
  const name = `leak-${String(Math.random()).slice(2)}`;
  const first = await open();
  await first.evaluate(`${LEAK}(${JSON.stringify(name)})`);
  await first.close();
  await page.evaluate(`${RELEASED}(${JSON.stringify(name)})`);
  const expected: unknown = await page.evaluate(
    `${TAKE}(${JSON.stringify(name)})`,
  );
  const app = launch(Counter, { url: ORIGIN });
  await evaluate(`${LEAK}(${JSON.stringify(name)})`);
  Reflect.deleteProperty(globalThis, "kept");
  await app.destroy();
  const next = launch(Counter, { url: ORIGIN });
  try {
    for (let round = 0; round < 5; round++) {
      gc();
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(
      JSON.parse(String(await evaluate(`${TAKE}(${JSON.stringify(name)})`))),
    ).toEqual(JSON.parse(String(expected)));
  } finally {
    await next.destroy();
  }
}, 30_000);
