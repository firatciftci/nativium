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

const errors: Array<string> = [];
const logger = createLogger("error");
logger.error = (message) => {
  errors.push(message);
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
  await expect
    .poll(() => errors.join("\n"), { timeout: 15_000 })
    .toContain("[phone] Uncaught Error: boom!");
  await expect.poll(overlay).toContain("boom!");
  expect(await overlay()).toContain("Tapping or saving a fix closes it.");
  const file = `${root}/fail.ts`;
  writeFileSync(file, readFileSync(file, "utf8").replace('"!"', '"?"'));
  await expect.poll(overlay, { timeout: 10_000 }).toBeNull();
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
  expect(mapped.frame).toBe(
    [
      "  1 | export function fail(message: string): void {",
      '  2 |   const reason = message.concat("?");',
      "> 3 |   throw new Error(reason);",
      "    |   ^",
      "  4 | }",
      "  5 | ",
    ].join("\n"),
  );
});
