import { HeadlessHost } from "@nativium/core/internal/dev";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { expect, inject, it, vi } from "vitest";
import { SETTLE, stop, tap, text, webServer } from "./harness.ts";
import { bundle, copyApp, holdWatchdog, root } from "./release.ts";

const STATE = `JSON.stringify([
  location.pathname,
  document.title,
  document.body.className,
  [...document.querySelectorAll("h1")].map((title) => title.textContent),
  document.querySelectorAll("body").length,
])`;
const STEPS: Array<[act: string, name: string]> = [
  ["0", "first"],
  [tap(".next"), "second"],
  ["history.back()", "first"],
  ["history.forward()", "second"],
  [tap(".next"), "first"],
];

function pageOf(name: string, next: string): string {
  return `---
import { ClientRouter } from "astro:transitions";
import { Counter } from "../components/Counter";
---
<html lang="en">
  <head><title>The ${name} page</title><ClientRouter /></head>
  <body class="${name}">
    <h1>${name}</h1>
    <Counter client:load />
    <a class="next" href="${next}">Next</a>
  </body>
</html>
`;
}

async function walk(run: (code: string) => unknown): Promise<Array<unknown>> {
  const states: Array<unknown> = [];
  for (const [act, name] of STEPS) {
    await run(act);
    await vi.waitFor(async () => {
      expect(await run(text("h1"))).toBe(name);
      if ((await run(text(".count"))) === "Count: 0") await run(tap(".count"));
      expect(await run(text(".count"))).toBe("Count: 1");
    }, SETTLE);
    states.push(await run(STATE));
  }
  return states;
}

it("shows each page that Astro's ClientRouter goes to, Back included, as Chromium does", async () => {
  holdWatchdog(900_000);
  const parent = path.join(import.meta.dirname, "../.scratch");
  mkdirSync(parent, { recursive: true });
  const scratch = mkdtempSync(path.join(parent, "client-router-"));
  try {
    const copy = path.join(scratch, "app");
    copyApp(path.join(root, "frameworks/astro"), copy);
    const pages = path.join(copy, "src/pages");
    writeFileSync(path.join(pages, "index.astro"), pageOf("first", "/second"));
    writeFileSync(path.join(pages, "second.astro"), pageOf("second", "/"));
    const out = path.join(scratch, "out");
    await bundle(copy, out);
    const { child, output, started } = webServer(copy, [], {
      script: path.join(copy, "dist/server/entry.mjs"),
      variables: { PORT: "0", HOST: "127.0.0.1" },
      isAnnounced: true,
    });
    const browser = await chromium.connect(inject("chromium"));
    let host: HeadlessHost | null = null;
    try {
      const origin = await started;
      const context = await browser.newContext(inject("phone").context);
      const page = await context.newPage();
      await page.goto(origin);
      const theirs = await walk(async (code) => page.evaluate(code));
      const app = new HeadlessHost(origin, {
        script: path.join(out, "native/main.js"),
      });
      host = app;
      await app.start();
      expect(await walk((code) => app.evaluate(code))).toEqual(theirs);
    } catch (error) {
      throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
    } finally {
      host?.close();
      await browser.close();
      await stop(child);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}, 900_000);
