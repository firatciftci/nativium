import { Controller } from "@nativium/core/internal/dev";
import { nativium } from "@nativium/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { afterAll, expect, it } from "vitest";
import { WebDevice } from "#web";

const server = await createServer({
  root: fileURLToPath(new URL("fixtures/verify", import.meta.url)),
  configFile: false,
  mode: "development",
  logLevel: "error",
  plugins: [svelte(), nativium({ entry: "/main.js" })],
  server: { port: 0 },
});
await server.listen();
const url = server.resolvedUrls?.local[0] ?? "";
const controller = await Controller.connect(url);
const device = new WebDevice(url);
await device.start();
const connected = await controller.devices();

afterAll(async () => {
  controller.close();
  await device.close();
  await server.close();
});

async function path(op: "back" | "forward" | "url"): Promise<string> {
  const { url: href } = (await controller.drive(op, [], "web")) as {
    url: string;
  };
  return new URL(href).pathname;
}

it("is connected to the hub once it has started", () => {
  expect(connected).toEqual([
    expect.objectContaining({ name: "chromium", platform: "web" }),
  ]);
});

it("goes back and forward through same-document history entries", async () => {
  await controller.drive(
    "eval",
    [
      'history.pushState(null, "", "/first"); history.pushState(null, "", "/second")',
    ],
    "web",
  );
  expect(await path("back")).toBe("/first");
  expect(await path("back")).toBe("/");
  await expect(controller.drive("back", [], "web")).rejects.toThrow(
    "there is no page to go back to",
  );
  expect(await path("forward")).toBe("/first");
}, 60_000);
