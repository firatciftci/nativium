import { HeadlessHost } from "@nativium/core/internal/dev";
import { readdirSync } from "node:fs";
import path from "node:path";
import { env } from "node:process";
import { chromium } from "playwright-core";
import { expect, inject, it, vi } from "vitest";
import { SETTLE, stop, tap, text } from "./harness.ts";
import { APPS, FRAMEWORKS, serveWebBuild } from "./web-builds.ts";

type Run = (code: string) => Promise<unknown>;

const STEPS: Record<string, { taps: Array<string>; shows: Array<string> }> = {
  start: { taps: [], shows: ["/ | "] },
  "own form": { taps: [".send"], shows: ["Sent by Ada"] },
  link: { taps: [".about"], shows: ["/about | About", "From the server"] },
  form: {
    taps: [".about", ".to-form", ".send"],
    shows: ["/form | Form", "Hello from the action, Ada", "Signed in: Ada"],
  },
  post: {
    taps: [".about", ".to-form", ".post"],
    shows: ["/form | Form", "Bob"],
  },
  redirect: { taps: [".about", ".to-moved"], shows: ["/form | Form"] },
  error: { taps: [".about", ".to-broken"], shows: ["/broken | Failed"] },
  "missing page": {
    taps: [".about", ".to-missing"],
    shows: ["/missing | Not found"],
  },
  "sign-in": {
    taps: [".about", ".to-sign-in", ".again"],
    shows: ["/form?again=1 | Form", "Signed in: Ada"],
  },
};
const OWN = ["start", "own form"];
const SERVED = [
  "start",
  "link",
  "redirect",
  "error",
  "missing page",
  "sign-in",
];
const WALKS: Record<string, Array<string>> = {
  astro: [...SERVED, "post"],
  "astro-static": [...OWN, "link"],
  next: [...SERVED, "form"],
  nuxt: [...SERVED, "form", "post"],
  "react-router": [...SERVED, "form", "post"],
  sveltekit: [...SERVED, "form", "post"],
  "tanstack-start": [...SERVED, "form"],
};
const KNOWN_DIFFERENCES: Record<string, Array<string>> = {
  "frameworks/next-web-build-error-page": ["next"],
  "webapi/release-form-data": [
    "own form",
    "form",
    "nuxt post",
    "sveltekit post",
  ],
  "webapi/form-answer-not-shown": ["astro post", "react-router post"],
  "webapi/navigation-asks-the-server": [
    "nuxt sign-in",
    "sveltekit sign-in",
    "tanstack-start sign-in",
  ],
};
const KNOWN_WAIT = { ...SETTLE, timeout: 5000 };

const STATE = String.raw`(() => {
  const shown = (root) => [...root.querySelectorAll("*")].flatMap((element) => [
    ...(element.matches("h1, p") ? [element.textContent.replaceAll(/\s+/g, " ").trim()] : []),
    ...(element.shadowRoot == null ? [] : shown(element.shadowRoot)),
  ]);
  return location.pathname + location.search + " | " + shown(document).join(" / ");
})()`;

async function takeStep(
  run: Run,
  title: string,
  taps: Array<string>,
  isLast: (state: string) => boolean,
  wait: typeof SETTLE,
): Promise<void> {
  try {
    await vi.waitFor(async () => {
      expect(await run(text("h1"))).toBe(title);
      if ((await run(text(".count"))) === "Count: 0") await run(tap(".count"));
      expect(await run(text(".count"))).toMatch(/^Count: [1-9]/);
    }, wait);
    for (const selector of taps) {
      await vi.waitFor(async () => {
        expect(await run(text(selector))).not.toBeNull();
      }, wait);
      await run(tap(selector));
    }
    await vi.waitFor(async () => {
      expect(isLast(String(await run(STATE)))).toBe(true);
    }, wait);
  } catch {}
}

const picked = env.NATIVIUM_WALK ?? "react-router";

it("walks every framework's app", () => {
  expect(new Set(Object.keys(APPS))).toEqual(new Set(readdirSync(FRAMEWORKS)));
});

it.for(picked === "all" ? Object.keys(APPS) : [picked])(
  "ends each step in frameworks/%s where Chromium does, with its finished native and web builds",
  { timeout: 600_000 },
  async (name) => {
    const title = APPS[name]?.title ?? "";
    const { build, child, origin, output } = await serveWebBuild(name);
    const browser = await chromium.connect(inject("chromium"));
    const hosts: Array<HeadlessHost> = [];
    const errors: Array<string> = [];
    try {
      const openEngine = async (): Promise<Run> => {
        const host = new HeadlessHost(origin, {
          script: path.join(build, "native/main.js"),
        });
        hosts.push(host);
        await host.start();
        return async (code) => {
          try {
            return host.evaluate(code);
          } catch (error) {
            errors.push(`app: ${String(error)}`);
            return null;
          }
        };
      };
      const openChromium = async (): Promise<Run> => {
        const context = await browser.newContext(inject("phone").context);
        const page = await context.newPage();
        page.on("pageerror", (error) => {
          errors.push(`web: ${String(error)}`);
        });
        await vi.waitFor(async () => page.goto(origin), SETTLE);
        return async (code) => {
          try {
            return await page.evaluate(code);
          } catch {
            return null;
          }
        };
      };
      const walked = await Promise.all(
        (WALKS[name] ?? OWN).map(async (step) => {
          const { taps = [], shows = [] } = STEPS[step] ?? {};
          const item = Object.entries(KNOWN_DIFFERENCES).find(([, marked]) =>
            [name, step, `${name} ${step}`].some((mark) =>
              marked.includes(mark),
            ),
          )?.[0];
          const wait = item == null ? SETTLE : KNOWN_WAIT;
          const isDone = (state: string): boolean =>
            shows.every((shown) => state.includes(shown));
          const web = await openChromium();
          await takeStep(web, title, taps, isDone, wait);
          const theirs = await web(STATE);
          const app = await openEngine();
          await takeStep(app, title, taps, (state) => state === theirs, wait);
          return { step, item, shows, web, app };
        }),
      );
      for (const { step, item, shows, web, app } of walked) {
        const theirs = String(await web(STATE));
        const ours = String(await app(STATE));
        const missing = shows.filter((shown) => !theirs.includes(shown));
        if (item == null || !KNOWN_DIFFERENCES[item]?.includes(name))
          expect(missing, `${step} on the web, which shows ${theirs}`).toEqual(
            [],
          );
        if (item == null) expect(ours, `${step} in the app`).toBe(theirs);
        else
          expect(
            missing.length > 0 || ours !== theirs,
            `${step} works now: take its mark out of ${item} in KNOWN_DIFFERENCES`,
          ).toBe(true);
      }
    } catch (error) {
      throw new Error([String(error), ...errors, output.join("")].join("\n"), {
        cause: error,
      });
    } finally {
      for (const host of hosts) host.close();
      await browser.close();
      await stop(child);
    }
  },
);
