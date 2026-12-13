import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import { installWindow } from "#dom/window";
import Resize from "./fixtures/Resize.svelte";

installWindow();

it("fires resize on the window when the viewport changes", () => {
  const app = render(Resize, { viewport: { width: 390, height: 844 } });
  expect(app.text()).toBe("390 0");
  app.prefer({ width: 402, height: 874 });
  app.settle();
  expect(app.text()).toBe("402 1");
  app.prefer({ width: 402, height: 874 });
  app.settle();
  expect(app.text()).toBe("402 1");
});

it("fires orientationchange before resize when the device rotates, as Chrome on Android does", async () => {
  const app = render(Resize, { viewport: { width: 390, height: 844 } });
  const fired: Array<string> = [];
  const record = (event: Event): void => {
    fired.push(
      `${event.type} ${String(Reflect.get(globalThis, "orientation"))}`,
    );
  };
  addEventListener("orientationchange", record);
  addEventListener("resize", record);
  expect(Reflect.get(globalThis, "orientation")).toBe(0);
  app.prefer({ width: 844, height: 390 });
  app.prefer({ width: 800, height: 390 });
  app.prefer({ width: 390, height: 844 });
  removeEventListener("orientationchange", record);
  removeEventListener("resize", record);
  expect(fired).toEqual([
    "orientationchange 90",
    "resize 90",
    "resize 90",
    "orientationchange 0",
    "resize 0",
  ]);
  await app.destroy();
});

it("fires online, offline, and languagechange on the window when the device reports them", async () => {
  const app = render(Resize);
  const fired: Array<string> = [];
  const record = (event: Event): void => {
    fired.push(
      `${event.type} ${navigator.onLine} ${navigator.languages.join(",")}`,
    );
  };
  for (const type of ["online", "offline", "languagechange"])
    addEventListener(type, record);
  app.setOnline(false);
  app.setOnline(false);
  app.setLanguages(["tr-TR", "en-US"]);
  app.setLanguages(["tr-TR", "en-US"]);
  app.setOnline(true);
  for (const type of ["online", "offline", "languagechange"])
    removeEventListener(type, record);
  expect(fired).toEqual([
    "offline false en-US",
    "languagechange false tr-TR,en-US",
    "online true tr-TR,en-US",
  ]);
  expect(navigator.language).toBe("tr-TR");
  app.setLanguages(["en-US"]);
  await app.destroy();
});
