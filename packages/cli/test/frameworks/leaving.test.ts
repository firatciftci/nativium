import { HeadlessHost } from "@nativium/core/internal/dev";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { env } from "node:process";
import { expect, it, vi } from "vitest";
import type { HeadlessAuthSession } from "../../../core/src/headless-auth.ts";
import { inFrontOf, passOn } from "./front.ts";
import { SETTLE, stop, text } from "./harness.ts";
import { serveWebBuild } from "./web-builds.ts";

type App = {
  run: (code: string) => unknown;
  go: (code: string) => unknown;
  shows: (address: string) => Promise<void>;
  signIn: () => Promise<HeadlessAuthSession>;
  asksNothing: () => Promise<void>;
};

const HIDE = "__nativium.visibility(true);";
const SHOW = "__nativium.visibility(false);";
const TITLES: Record<string, string> = {
  astro: "Astro",
  next: "Next.js",
  "next-pages": "Next.js",
};
const OTHER = "https://other.example/";
const LEFT = "GET /left?";
const REPORT = `globalThis.__nativium.openURL = (url) => { void fetch("/left?" + url, { keepalive: true }); };\n`;
const RECORDED = /^"use strict";globalThis\.__nativium_routes = .*\n/mu;
const APP_FILE = /\.\w+$|^\/(?:_next|_astro|@)/u;
const picked = env.NATIVIUM_WALK ?? "next-pages";

it.for(picked === "all" ? Object.keys(TITLES) : [picked])(
  "still shows a page of frameworks/%s when the server of the next one sends people to another site",
  { timeout: 600_000 },
  async (name) => {
    const { build, child, origin, output } = await serveWebBuild(name);
    const out = mkdtempSync(path.join(tmpdir(), "nativium-leaving-"));
    const main = path.join(out, "main.js");
    cpSync(path.join(build, "native"), out, { recursive: true });
    writeFileSync(
      main,
      REPORT + readFileSync(main, "utf8").replace(RECORDED, ""),
    );
    const redirected = new Map<string, string>();
    const front = await inFrontOf(origin, (key, incoming, response) => {
      const { url = "/" } = incoming;
      const { pathname } = new URL(url, origin);
      if (key.startsWith(LEFT)) {
        response.writeHead(204);
        response.end();
        return true;
      }
      const location = redirected.get(pathname);
      if (APP_FILE.test(pathname)) return false;
      if (location == null)
        passOn(incoming, response, origin, {
          added: () => ({ "cache-control": "no-store" }),
        });
      else {
        response.writeHead(302, { location });
        response.end();
      }
      return true;
    });
    const hosts: Array<HeadlessHost> = [];
    const open = async (): Promise<App> => {
      const host = new HeadlessHost(front.origin, { script: main });
      hosts.push(host);
      await host.start();
      const run = (code: string): unknown => {
        try {
          return host.evaluate(code);
        } catch {
          return null;
        }
      };
      return {
        run,
        go: (code) => run(`void setTimeout(() => { ${code} }, 0)`),
        shows: async (address) => {
          await vi.waitFor(() => {
            expect(
              run(
                `[location.pathname + location.search, ${text("h1")}].join(" ")`,
              ),
            ).toBe(`${address} ${TITLES[name]}`);
          }, SETTLE);
        },
        signIn: async () =>
          vi.waitFor(() => {
            const sheet = host.web?.auth.sessions.at(-1);
            if (sheet?.state !== "pending") throw new Error("no sheet");
            return sheet;
          }, SETTLE),
        asksNothing: async () => {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          expect(
            host.web?.auth.sessions.filter(({ state }) => state === "pending"),
          ).toEqual([]);
          expect(run(text("h1"))).toBe(null);
        },
      };
    };
    const openThird = async (): Promise<App> => {
      const app = await open();
      await app.shows("/");
      app.go('location.href = "/about"');
      await vi.waitFor(() => {
        expect(
          app.run(
            "[location.pathname, document.body.childElementCount > 0].join()",
          ),
        ).toBe("/about,true");
      }, SETTLE);
      app.go('location.href = "/?a=1"');
      await app.shows("/?a=1");
      return app;
    };
    const signIn = `http://id.localhost:1/authorize?client_id=1&redirect_uri=${front.origin}/callback`;
    const left = (): Array<string> =>
      front.log.map(({ key }) => key).filter((key) => key.startsWith(LEFT));
    const leaves = async (times: number): Promise<void> => {
      await vi.waitFor(() => {
        expect(left().join(" ")).toBe(
          `${LEFT}${OTHER} `.repeat(times).trimEnd(),
        );
      }, SETTLE);
    };
    try {
      redirected.set("/about", OTHER);
      const app = await open();
      await app.shows("/");
      app.go('location.href = "/about"');
      await leaves(1);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await app.shows("/");
      expect(left()).toHaveLength(1);

      redirected.set("/", OTHER);
      const first = await open();
      await leaves(2);
      redirected.clear();
      first.run(`${HIDE} ${SHOW}`);
      await first.shows("/");
      expect(left()).toHaveLength(2);

      const back = await openThird();
      redirected.set("/about", OTHER);
      back.go("history.back()");
      await leaves(3);
      await back.shows("/");

      redirected.clear();
      const user = await openThird();
      redirected.set("/about", signIn);
      user.go("history.back()");
      const sheet = await user.signIn();
      redirected.set("/", signIn);
      sheet.cancel();
      await user.asksNothing();
      user.run(SHOW);
      await user.asksNothing();
      user.run(`${HIDE} ${SHOW} ${HIDE} ${SHOW}`);
      const again = await user.signIn();
      again.cancel();
      user.run(SHOW);
      await user.asksNothing();
      redirected.clear();
      user.run(`${HIDE} ${SHOW}`);
      await user.shows("/");
    } catch (error) {
      throw new Error([String(error), ...left(), output.join("")].join("\n"), {
        cause: error,
      });
    } finally {
      for (const host of hosts) host.close();
      front.close();
      await stop(child);
      rmSync(out, { recursive: true, force: true });
    }
  },
);
