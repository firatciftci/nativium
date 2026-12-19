import { mapStack } from "@nativium/vite/internal/stack";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { createLogger, createServer } from "vite";
import { afterAll, expect, it } from "vitest";
import { Controller, HeadlessHost } from "#dev/index";
import { MODULE_PREFIX } from "@nativium/core/internal/build";

mkdirSync(fileURLToPath(new URL("fixtures/.scratch", import.meta.url)), {
  recursive: true,
});
const root = mkdtempSync(
  fileURLToPath(new URL("fixtures/.scratch/dev-errors-", import.meta.url)),
);
cpSync(fileURLToPath(new URL("fixtures/errors", import.meta.url)), root, {
  recursive: true,
});

const UNCAUGHT = "[phone] Uncaught Error: boom!";
const errors: Array<string> = [];
const thrown = Promise.withResolvers<void>();
const logger = createLogger("error");
logger.error = (message) => {
  errors.push(message);
  if (message.includes(UNCAUGHT)) thrown.resolve();
};

const server = await createServer({
  root,
  configFile: `${root}/vite.config.ts`,
  cacheDir: `${root}/.vite`,
  mode: "development",
  customLogger: logger,
  server: { port: 0 },
});
await server.listen();
const url = server.resolvedUrls?.local[0] ?? "";
const controller = await Controller.connect(url);
const device = new HeadlessHost(url, { name: "phone" });
await device.start();
await thrown.promise;

afterAll(async () => {
  device.close();
  controller.close();
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

async function overlay(): Promise<unknown> {
  return controller.drive(
    "eval",
    ["document.querySelector('[role=alert]')?.textContent ?? null"],
    "phone",
  );
}

it("prints an uncaught error with the device's name and shows it on the device until the next hot update", async () => {
  expect(errors.join("\n")).toContain(UNCAUGHT);
  await expect.poll(overlay, { timeout: 20_000 }).toContain("boom!");
  expect(await overlay()).toContain("Tapping or saving a fix closes it.");
  const file = `${root}/fail.ts`;
  writeFileSync(file, readFileSync(file, "utf8").replace('"!"', '"?"'));
  await expect.poll(overlay, { timeout: 20_000 }).toBeNull();
});

it("maps a device's stack to the source and prints a code frame", async () => {
  const environment = server.environments.native;
  if (environment == null) throw new Error("no native environment");
  const result = await environment.transformRequest("/fail.ts");
  const lines = result?.code.split("\n") ?? [];
  const index = lines.findIndex((line) => line.includes("throw new"));
  const column = (lines[index] ?? "").indexOf("throw") + 1;
  const line = index + 1;
  const reported = line === 1 ? column + MODULE_PREFIX.length : column;
  const mapped = await mapStack(
    environment,
    `Error: boom!\n    at fail (${url}fail.ts:${line}:${reported})`,
  );
  expect(mapped.text).toBe("Error: boom!\n    at fail (fail.ts:3:3)");
  const source = readFileSync(`${root}/fail.ts`, "utf8").split("\n");
  expect(mapped.frame).toBe(
    [
      `  1 | ${source[0]}`,
      `  2 | ${source[1]}`,
      `> 3 | ${source[2]}`,
      "    |   ^",
      `  4 | ${source[3]}`,
      `  5 | ${source[4]}`,
    ].join("\n"),
  );
});
