import { afterEach, expect, it, vi } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { extensionStorage } from "@nativium/core/native";
import Counter from "./fixtures/Counter.ts";

const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  vi.unstubAllGlobals();
  await session.app?.destroy();
  session.app = null;
});

it("keeps strings, numbers, and booleans for the app's extensions and asks them to reload", () => {
  const app = launch(Counter);
  session.app = app;
  extensionStorage.set("title", "Today");
  extensionStorage.set("count", 3);
  extensionStorage.set("done", false);
  expect(extensionStorage.supported).toBe(true);
  expect(extensionStorage.get("title")).toBe("Today");
  expect(extensionStorage.get("count")).toBe(3);
  expect(extensionStorage.get("done")).toBe(false);
  expect(extensionStorage.get("missing")).toBeUndefined();
  expect(extensionStorage.keys()).toEqual(["title", "count", "done"]);
  extensionStorage.delete("title");
  expect(app.extensionStorage.values.has("title")).toBe(false);
  expect(() => {
    extensionStorage.set("list", [1] as never);
  }).toThrow(TypeError);
  expect(() => {
    extensionStorage.set("ratio", NaN);
  }).toThrow(TypeError);
  extensionStorage.reloadWidgets();
  extensionStorage.reloadWidgets("Score");
  expect(app.extensionStorage.reloads).toEqual(["", "Score"]);
});

it("keeps the values in localStorage on the web", async () => {
  const items = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return items.size;
    },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  });
  items.set("theme", "dark");
  const { extensionStorage: web } =
    await import("../src/native/web-extension-storage.ts");
  expect(web.supported).toBe(false);
  web.set("count", 3);
  web.set("title", "3");
  expect(web.get("count")).toBe(3);
  expect(web.get("title")).toBe("3");
  expect(web.keys()).toEqual(["count", "title"]);
  web.delete("count");
  expect(web.get("count")).toBeUndefined();
});
