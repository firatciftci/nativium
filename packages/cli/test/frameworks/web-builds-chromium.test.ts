import { chromium } from "playwright-core";
import { inject, it, vi } from "vitest";
import { SETTLE, stop, tap, text } from "./harness.ts";
import { APPS, serveWebBuild } from "./web-builds.ts";

it.concurrent.for(Object.entries(APPS))(
  "runs the web build of frameworks/%s in Chromium",
  { timeout: 600_000 },
  async ([name, { title, server }], { expect: check }) => {
    const { child, origin, output } = await serveWebBuild(name);
    const browser = await chromium.connect(inject("chromium"));
    const errors: Array<string> = [];
    try {
      const page = await browser.newPage(inject("phone").context);
      page.on("pageerror", (error) => {
        errors.push(String(error));
      });
      await vi.waitFor(async () => page.goto(origin), SETTLE);
      const read = async (selector: string): Promise<unknown> => {
        try {
          return await page.evaluate(text(selector));
        } catch {
          return null;
        }
      };
      const shows = async (selector: string, value: string): Promise<void> =>
        vi.waitFor(async () => {
          check(await read(selector)).toBe(value);
        }, SETTLE);
      await shows("h1", title);
      await vi.waitFor(async () => {
        if ((await read(".count")) === "Count: 0")
          await page.evaluate(tap(".count"));
        check(await read(".count")).toMatch(/^Count: [1-9]/);
      }, SETTLE);
      if (name.startsWith("next")) {
        await page.evaluate(tap(".greet"));
        await shows(".greeting", "Hello from the server, Ada");
      }
      if (server != null) {
        await page.evaluate(tap(".about"));
        await shows(".message", "From the server");
        await page.evaluate(tap(".home"));
        await shows("h1", title);
      }
      check(errors).toEqual([]);
    } catch (error) {
      throw new Error([String(error), ...errors, output.join("")].join("\n"), {
        cause: error,
      });
    } finally {
      await browser.close();
      await stop(child);
    }
  },
);
