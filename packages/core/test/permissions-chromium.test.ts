import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "https://app.test/";
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(ORIGIN);

afterAll(async () => {
  await browser.close();
});

const NAMES = [
  "accelerometer",
  "ambient-light-sensor",
  "background-fetch",
  "background-sync",
  "bluetooth",
  "camera",
  "captured-surface-control",
  "clipboard-read",
  "clipboard-write",
  "contacts",
  "display-capture",
  "fullscreen",
  "geolocation",
  "gyroscope",
  "idle-detection",
  "keyboard-lock",
  "local-fonts",
  "local-network",
  "local-network-access",
  "loopback-network",
  "magnetometer",
  "microphone",
  "midi",
  "nfc",
  "notifications",
  "payment-handler",
  "periodic-background-sync",
  "pointer-lock",
  "push",
  "screen-wake-lock",
  "speaker-selection",
  "storage-access",
  "system-wake-lock",
  "top-level-storage-access",
  "web-app-installation",
  "window-management",
];

async function probe(names: Array<string>): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = {};
  const run = async (descriptor: unknown): Promise<unknown> => {
    try {
      const status = await navigator.permissions.query(
        descriptor as PermissionDescriptor,
      );
      return [status.name, status.state];
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  for (const name of names) result[name] = await run({ name });
  result.visiblePush = await run({ name: "push", userVisibleOnly: true });
  result.sysex = await run({ name: "midi", sysex: true });
  result.pan = await run({ name: "camera", panTiltZoom: true });
  result.nothing = await run(undefined);
  result.empty = await run({});
  result.text = await run("geolocation");
  const first = await navigator.permissions.query({ name: "geolocation" });
  const second = await navigator.permissions.query({ name: "geolocation" });
  result.fresh = first !== second;
  result.tag = Object.prototype.toString.call(first);
  result.handler = first.onchange;
  result.status = Object.getOwnPropertyNames(
    PermissionStatus.prototype,
  ).toSorted((a, b) => a.localeCompare(b));
  result.permissions = Object.getOwnPropertyNames(
    Permissions.prototype,
  ).toSorted((a, b) => a.localeCompare(b));
  return result;
}

it("answers navigator.permissions.query like Chromium on a phone", async () => {
  const expected = await page.evaluate(
    `(${probe.toString()})(${JSON.stringify(NAMES)})`,
  );
  const app = render(Counter);
  expect(await probe(NAMES)).toEqual(expected);
  await app.destroy();
});
