import { HeadlessHost } from "@nativium/core/internal/dev";
import path from "node:path";
import { chromium } from "playwright-core";
import { expect, inject, it, vi } from "vitest";
import { inFrontOf } from "./front.ts";
import { SETTLE, stop, text } from "./harness.ts";
import { serveWebBuild } from "./web-builds.ts";

type Run = (code: string) => Promise<unknown>;

const SLOW = 1500;
const CASES: Array<
  [name: string, address: string, leave: string, positions: Array<number>]
> = [
  ["a page", "/list", "", [0, 700, 900]],
  ["a page that takes a while", "/slow-list", "", [0, 700, 900]],
  [
    "a page that restores its own scroll position",
    "/list",
    'history.scrollRestoration = "manual"',
    [0, 0, 0],
  ],
  [
    "a page that replaces its entry as it starts",
    "/replacing-list",
    "",
    [0, 700, 900],
  ],
  ["a page that adds an entry as it starts", "/adding-list", "", [0, 700, 900]],
  [
    "a page that adds an entry before the rest of it comes",
    "/growing-list",
    "",
    [0, 0, 900],
  ],
];
const STARTS = new Map([
  ["/list", ""],
  ["/slow-list", ""],
  ["/other", ""],
  ["/replacing-list", 'history.replaceState({}, "", "#replaced")'],
  ["/adding-list", 'history.pushState({}, "", "#added")'],
  [
    "/growing-list",
    `document.body.insertAdjacentHTML("beforeend", "<style>div { display: none }</style>");
    setTimeout(() => { history.pushState({}, "", "#added") }, 200);
    setTimeout(() => { document.querySelector("body > style").remove() }, 500);`,
  ],
]);

function page(address: string): string {
  return `<!doctype html><h1>${address}</h1><script>if (performance.getEntriesByType("navigation")[0].type === "back_forward") { ${STARTS.get(address) ?? ""} }</script><div style="height: 5000px"></div><p>end</p>`;
}

it("goes back over a full page load, and reloads, to the scroll position that Chromium does", async () => {
  const { build, child, origin } = await serveWebBuild("astro");
  const browser = await chromium.connect(inject("chromium"));
  const front = await inFrontOf(origin, (key, _, response) => {
    const address = key.replace("GET ", "");
    if (!STARTS.has(address)) return false;
    setTimeout(
      () => {
        response.writeHead(200, { "content-type": "text/html" });
        response.end(page(address));
      },
      address === "/slow-list" ? SLOW : 0,
    );
    return true;
  });
  const host = new HeadlessHost(front.origin, {
    script: path.join(build, "native/main.js"),
  });
  const app: Run = async (code) => {
    try {
      return host.evaluate(code);
    } catch {
      return null;
    }
  };
  const context = await browser.newContext(inject("phone").context);
  const tab = await context.newPage();
  const web: Run = async (code) => {
    try {
      return await tab.evaluate(code);
    } catch {
      return null;
    }
  };
  const go = async (run: Run, code: string, shown: string): Promise<void> => {
    await run(`globalThis.isOld = true; void setTimeout(() => { ${code} }, 0)`);
    await vi.waitFor(async () => {
      expect(
        await run(`[${text("h1")}, String(globalThis.isOld)].join(" ")`),
      ).toBe(`${shown} undefined`);
    }, SETTLE);
  };
  try {
    await host.start();
    await tab.goto(front.origin);
    for (const [name, address, leave, positions] of CASES) {
      const found = await Promise.all(
        [app, web].map(async (run) => {
          const seen: Array<unknown> = [];
          const settled = async (): Promise<void> => {
            await new Promise((resolve) => setTimeout(resolve, 1000));
            seen.push(await run("Math.round(scrollY)"));
          };
          await go(run, `location.href = "${address}"`, address);
          await run(`scrollTo(0, 700); ${leave}`);
          await go(run, 'location.href = "/other"', "/other");
          await settled();
          await go(run, "history.back()", address);
          await settled();
          await run("scrollTo(0, 900)");
          await go(run, "location.reload()", address);
          await settled();
          return seen;
        }),
      );
      expect(found[0], name).toEqual(found[1]);
      expect(found[1], name).toEqual(positions);
    }
  } finally {
    host.close();
    front.close();
    await browser.close();
    await stop(child);
  }
}, 600_000);
