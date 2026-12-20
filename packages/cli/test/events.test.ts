import type { DevEvent } from "@nativium/core/internal/dev";
import { Controller, HeadlessHost } from "@nativium/core/internal/dev";
import { execFile } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createLogger, createServer } from "vite";
import { afterAll, expect, it } from "vitest";
import { recordServer } from "nativium/internal/servers";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixtures = new URL("../../core/test/fixtures/", import.meta.url);
mkdirSync(fileURLToPath(new URL(".scratch", fixtures)), { recursive: true });
const root = mkdtempSync(
  fileURLToPath(new URL(".scratch/dev-events-", fixtures)),
);
cpSync(fileURLToPath(new URL("errors", fixtures)), root, { recursive: true });

const server = await createServer({
  root,
  configFile: `${root}/vite.config.ts`,
  cacheDir: `${root}/.vite`,
  mode: "development",
  customLogger: createLogger("silent"),
  server: { port: 0 },
});
await server.listen();
const url = server.resolvedUrls?.local[0] ?? "";
const forget = recordServer(root, url);
const controller = await Controller.connect(url);
const events: Array<DevEvent> = [];
const thrown = Promise.withResolvers<void>();
controller.subscribe((event) => {
  events.push(event);
  if (isUncaught(event)) thrown.resolve();
});
const device = new HeadlessHost(url, { name: "phone" });
await device.start();
await thrown.promise;

afterAll(async () => {
  device.close();
  controller.close();
  forget();
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

function seen(type: DevEvent["type"]): Array<DevEvent> {
  return events.filter((event) => event.type === type);
}

function isUncaught(event: DevEvent): boolean {
  return (
    event.type === "log" &&
    event.level === "error" &&
    event.text.includes("Uncaught Error: boom!")
  );
}

it("streams device connections, errors, and hot updates to subscribers", async () => {
  await expect
    .poll(() => seen("connect").map((event) => event.device.name))
    .toEqual(["phone"]);
  expect(events.some((event) => isUncaught(event))).toBe(true);
  const file = `${root}/fail.ts`;
  writeFileSync(file, readFileSync(file, "utf8").replace('"!"', '"?"'));
  await expect
    .poll(() => seen("update").map((event) => event.device.name), {
      timeout: 10_000,
    })
    .toContain("phone");
});

it("lists the running dev server and its devices as JSON", async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [CLI, "ps", "--json"],
    { cwd: root },
  );
  const listed = JSON.parse(stdout) as {
    root: string;
    servers: Array<{
      url: string;
      pid: number;
      devices: Array<{ name: string }>;
    }>;
  };
  expect(listed.servers).toEqual([
    expect.objectContaining({
      url,
      pid: process.pid,
      devices: [expect.objectContaining({ name: "phone" })],
    }),
  ]);
});
