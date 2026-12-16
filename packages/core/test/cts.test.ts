import type { Plugin } from "vite";
import { render } from "@nativium/svelte/headless";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { describe, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { DOMException } from "#web/events";
import * as webgpu from "#web/parts/webgpu";
import Canvas from "./fixtures/canvas/Canvas.svelte";

const ROOT = process.env.SN_CTS ?? "";
const QUERIES = (
  process.env.SN_CTS_QUERIES ??
  "webgpu:idl,* webgpu:api,operation,buffers,* webgpu:api,validation,buffer,* webgpu:api,operation,command_buffer,* webgpu:web_platform,canvas,configure:*"
).split(" ");

type Status = "pass" | "fail" | "warn" | "skip";
type Listing = Array<{ file: Array<string>; readme?: string }>;
type Case = {
  query: { toString: () => string };
  run: (rec: unknown, expectations: Array<unknown>) => Promise<void>;
};
type Loader = {
  loadCases: (query: unknown) => Promise<Iterable<Case>>;
  listing: (suite: string) => Promise<Listing>;
};

const RUNNER = `
import { TestFileLoader } from "/common/internal/file_loader.ts";
import { Logger } from "/common/internal/logging/logger.ts";
import { parseQuery } from "/common/internal/query/parseQuery.ts";

export async function run(listing, queries) {
  const Loader = class extends TestFileLoader {
    async listing() {
      return listing;
    }

    import(file) {
      return import(\`/\${file.replace(/\\.js$/, ".ts")}\`);
    }
  };
  const loader = new Loader();
  const log = new Logger();
  const statuses = {};
  for (const text of queries)
    for (const testcase of await loader.loadCases(parseQuery(text))) {
      const name = testcase.query.toString();
      const [rec, result] = log.record(name);
      await testcase.run(rec, []);
      statuses[name] = result.status;
    }
  return statuses;
}
`;

function runner(): Plugin {
  return {
    name: "cts-runner",
    resolveId: (id) => (id === "/@cts-runner" ? id : undefined),
    load: (id) => (id === "/@cts-runner" ? RUNNER : undefined),
  };
}

async function load<T>(file: string): Promise<T> {
  return (await import(path.join(ROOT, "src", file))) as T;
}

async function ours(): Promise<{
  statuses: Record<string, Status>;
  logs: Record<string, string>;
  listing: Listing;
}> {
  installWindow();
  Reflect.set(globalThis, "DOMException", DOMException);
  for (const [name, value] of Object.entries(webgpu))
    if (name.startsWith("GPU") || name.startsWith("WGSL"))
      Reflect.set(globalThis, name, value);
  render(Canvas);
  const gpu = (navigator as Navigator & { gpu: GPU }).gpu;
  const { setGPUProvider } = await load<{
    setGPUProvider: (provider: () => GPU) => void;
  }>("common/util/navigator_gpu.ts");
  const { TestFileLoader } = await load<{
    TestFileLoader: new () => Loader & {
      dispatchEvent: (event: unknown) => boolean;
    };
  }>("common/internal/file_loader.ts");
  const { parseQuery } = await load<{ parseQuery: (text: string) => unknown }>(
    "common/internal/query/parseQuery.ts",
  );
  const { Logger } = await load<{
    Logger: new () => {
      record: (
        name: string,
      ) => [
        unknown,
        { status: Status; logs?: Array<{ toJSON: () => string }> },
      ];
    };
  }>("common/internal/logging/logger.ts");
  setGPUProvider(() => gpu);
  const Suite = class extends TestFileLoader {
    override dispatchEvent = (): boolean => true;

    override listing = async (suite: string): Promise<Listing> => {
      const file = await load<{ listing: Promise<Listing> }>(
        `${suite}/listing.ts`,
      );
      return file.listing;
    };

    async import(file: string): Promise<unknown> {
      return load(file.replace(/\.js$/, ".ts"));
    }
  };
  const loader = new Suite();
  const log = new Logger();
  const statuses: Record<string, Status> = {};
  const logs: Record<string, string> = {};
  for (const text of QUERIES) {
    const cases = await loader.loadCases(parseQuery(text));
    for (const testcase of cases) {
      const name = testcase.query.toString();
      const [rec, result] = log.record(name);
      await testcase.run(rec, []);
      statuses[name] = result.status;
      logs[name] = (result.logs ?? [])
        .map((entry) => entry.toJSON())
        .filter((line) => !line.includes("INFO: subcase ran"))
        .join("\n");
    }
  }
  return { statuses, logs, listing: await loader.listing("webgpu") };
}

async function chromes(listing: Listing): Promise<Record<string, Status>> {
  const server = await createServer({
    root: path.join(ROOT, "src"),
    configFile: false,
    logLevel: "silent",
    plugins: [runner()],
    server: { port: 0, fs: { allow: [ROOT] } },
    optimizeDeps: { noDiscovery: true },
  });
  await server.listen();
  const chromiumServer = await chromium.launchServer({
    args: [
      ...inject("phone").args,
      "--enable-unsafe-webgpu",
      "--use-webgpu-adapter=swiftshader",
      "--use-angle=swiftshader",
    ],
  });
  const browser = await chromium.connect(chromiumServer.wsEndpoint());
  try {
    const page = await browser.newPage();
    const url = server.resolvedUrls?.local[0] ?? "";
    await page.route(url, async (route) =>
      route.fulfill({
        body: "<!doctype html><html><body></body></html>",
        contentType: "text/html",
      }),
    );
    await page.goto(url);
    return await page.evaluate<Record<string, Status>>(
      `import("/@cts-runner").then((module) => module.run(${JSON.stringify(listing)}, ${JSON.stringify(QUERIES)}))`,
    );
  } finally {
    await chromiumServer.close();
    await server.close();
  }
}

describe.runIf(ROOT !== "")("the WebGPU CTS against Chromium", () => {
  it(
    "gives every case the status it has in Chromium",
    { timeout: 3_600_000 },
    async () => {
      const { statuses, logs, listing } = await ours();
      const expected = await chromes(listing);
      const differences: Array<string> = [];
      for (const [name, status] of Object.entries(expected))
        if (statuses[name] !== status)
          differences.push(
            `${name}: ${statuses[name] ?? "missing"} (Chromium ${status})\n${logs[name] ?? ""}`,
          );
      process.stdout.write(
        `CTS ${Object.keys(expected).length} cases, ${differences.length} differ\n${differences.join("\n")}\n`,
      );
      expect(differences).toEqual([]);
    },
  );
});
