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

it("points a bare word that is an element's text at its text selector", async () => {
  await controller.drive(
    "eval",
    [
      'document.body.append(Object.assign(document.createElement("button"), { textContent: "Done" }))',
    ],
    "web",
  );
  await expect(controller.drive("tap", ["Done"], "web")).rejects.toThrow(
    "no element matches Done, but an element has that exact text: select it with text=Done",
  );
}, 60_000);

it("taps an element inside an open shadow root, as on the devices", async () => {
  await controller.drive(
    "eval",
    [
      'const host = document.body.appendChild(document.createElement("div")); const button = host.attachShadow({ mode: "open" }).appendChild(document.createElement("button")); button.className = "inside"; button.textContent = "Inside"; button.addEventListener("click", () => { button.textContent = "Tapped"; })',
    ],
    "web",
  );
  await controller.drive("tap", [".inside"], "web");
  expect(
    await controller.drive(
      "eval",
      [
        'document.querySelector("div").shadowRoot.querySelector(".inside").textContent',
      ],
      "web",
    ),
  ).toBe("Tapped");
}, 60_000);
