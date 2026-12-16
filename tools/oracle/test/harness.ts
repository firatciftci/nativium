import "#window";
import type { Page } from "playwright-core";
import type { Component } from "svelte";
import {
  importedStyles,
  removeImportedStyle,
  updateImportedStyle,
} from "@nativium/core/internal/headless";
import { addStyle } from "@nativium/core/internal/renderer";
import { nativium } from "@nativium/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { Buffer } from "node:buffer";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { describe, expect, inject, it, vi } from "vitest";
import { ahem } from "#ahem";
import { fixtureNames, loadFixture } from "#fixtures";
import { phone, PHONE_ARGS, PHONE_VIEWPORT } from "#phone";

export type Oracle = {
  page: Page;
  viewport: { width: number; height: number; scale: number };
  open: (name: string) => Promise<void>;
  close: () => Promise<void>;
};

function testFile(): string {
  const file = expect.getState().testPath;
  if (file == null) throw new Error("the oracle runs only inside a test file");
  return file;
}

export const ORACLE_TIMEOUT = 20_000;

export const IMAGE_DELAY = 1000;

export const AHEM_STYLE = addStyle("* { font-family: Ahem !important; }");

const owned = new Map<string, Array<[string, string]>>();
const active: Array<string> = [];

export async function isolatedFixture(name: string): Promise<Component> {
  for (const id of active) removeImportedStyle(id);
  const before = new Set(importedStyles().keys());
  const component = await loadFixture(name);
  const added = [...importedStyles()].filter(([id]) => !before.has(id));
  for (const [id] of added) removeImportedStyle(id);
  if (!owned.has(name)) owned.set(name, added);
  const sheets = owned.get(name) ?? [];
  for (const [id, css] of sheets) updateImportedStyle(id, css);
  active.splice(0, active.length, ...sheets.map(([id]) => id));
  return component;
}

type Test = (name: string, body: () => Promise<void>, timeout?: number) => void;

function shardOf(file: string): [part: number, parts: number] {
  const match = /^(.+)\.(\d+)\.test\.ts$/.exec(path.basename(file));
  if (match == null) return [0, 1];
  const [, stem = "", part = ""] = match;
  const parts = readdirSync(path.dirname(file)).filter(
    (name) =>
      name.startsWith(`${stem}.`) &&
      /^\d+\.test\.ts$/.test(name.slice(stem.length + 1)),
  ).length;
  return [Number(part), parts];
}

export function sharded(): {
  group: (name: string, register: () => void) => void;
  test: Test;
  fails: Test;
} {
  const [part, parts] = shardOf(testFile());
  let index = 0;
  let mine: Array<() => void> = [];
  return {
    fails: (name, body, timeout = ORACLE_TIMEOUT) => {
      if (index++ % parts === part)
        mine.push(() => it.fails(name, body, timeout));
    },
    group: (name, register) => {
      mine = [];
      register();
      const tests = mine;
      if (tests.length > 0)
        describe(name, () => {
          for (const add of tests) add();
        });
    },
    test: (name, body, timeout = ORACLE_TIMEOUT) => {
      if (index++ % parts === part) mine.push(() => it(name, body, timeout));
    },
  };
}

export async function withClipboard<T>(run: () => Promise<T>): Promise<T> {
  const lock = path.join(os.tmpdir(), "nativium-clipboard");
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (
        Date.now() -
          (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) >
        30_000
      )
        rmSync(lock, { recursive: true, force: true });
      await delay(5);
    }
  }
  try {
    return await run();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

export async function startOracle({
  emulatedScale = 1,
  scale = 1,
  hasOwnBrowser = false,
}: {
  emulatedScale?: number;
  scale?: number;
  hasOwnBrowser?: boolean;
} = {}): Promise<Oracle> {
  const font = Buffer.from(ahem());
  const server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    cacheDir: fileURLToPath(
      new URL(
        `../node_modules/.vite/${path.basename(testFile(), ".test.ts")}`,
        import.meta.url,
      ),
    ),
    configFile: false,
    logLevel: "error",
    mode: "development",
    plugins: [
      svelte(),
      nativium(),
      {
        name: "oracle",
        configureServer: ({ middlewares }) => {
          middlewares.use((request, response, next) => {
            if (request.url?.startsWith("/delayed/") === true) {
              const file = new URL(
                `../fixtures/assets/${path.basename(request.url)}`,
                import.meta.url,
              );
              void delay(IMAGE_DELAY).then(() => {
                response.setHeader("Content-Type", "image/svg+xml");
                response.end(readFileSync(file));
              });
              return;
            }
            if (request.url === "/ahem.ttf") {
              response.setHeader("Content-Type", "font/ttf");
              response.end(font);
              return;
            }
            const setHeader = response.setHeader.bind(response);
            response.setHeader = (name, value) =>
              setHeader(
                name,
                name.toLowerCase() === "cache-control"
                  ? "max-age=3600, immutable"
                  : value,
              );
            next();
          });
        },
      },
    ],
    server: {
      port: 0,
      hmr: false,
      fs: { allow: [fileURLToPath(new URL("../../..", import.meta.url))] },
    },
  });
  await server.listen();
  const launched =
    scale === 1 && !hasOwnBrowser
      ? null
      : await chromium.launchServer({
          args: [...PHONE_ARGS, `--force-device-scale-factor=${scale}`],
        });
  const browser = await chromium.connect(
    launched?.wsEndpoint() ?? inject("chromium"),
  );
  const page = await browser.newPage(phone(scale === 1 ? emulatedScale : 0));
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "fetch", {
      value: async () => new Promise<Response>(() => {}),
    });
  });
  vi.stubGlobal("fetch", async () => new Promise<Response>(() => {}));
  const base = server.resolvedUrls?.local[0] ?? "";
  const open = async (fixture: string): Promise<void> => {
    await page.goto(`${base}?fixture=${encodeURIComponent(fixture)}`);
    await page.waitForSelector("body[data-ready]", { state: "attached" });
  };
  const [first = ""] = fixtureNames;
  await open(first);
  return {
    page,
    viewport: {
      width: Math.round(PHONE_VIEWPORT.width * scale) / scale,
      height: Math.round(PHONE_VIEWPORT.height * scale) / scale,
      scale,
    },
    open,
    close: async () => {
      await (launched == null ? browser.close() : launched.close());
      await server.close();
    },
  };
}
