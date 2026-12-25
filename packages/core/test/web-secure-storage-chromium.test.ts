import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build } from "vite";
import { afterAll, expect, inject, it } from "vitest";
import type { SecureStorage } from "@nativium/core/native";

const ORIGIN = "https://app.test/";

async function bundle(): Promise<string> {
  const output = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      lib: {
        entry: fileURLToPath(
          new URL("../src/native/web-secure-storage.ts", import.meta.url),
        ),
        formats: ["iife"],
        name: "storage",
      },
    },
  });
  const results = Array.isArray(output) ? output : [output];
  for (const result of results)
    if ("output" in result)
      for (const file of result.output)
        if (file.type === "chunk") return file.code;
  throw new Error("web-secure-storage.ts did not build");
}

const code = await bundle();
const browser = await chromium.connect(inject("chromium"));
const context = await browser.newContext(inject("phone").context);
const page = await context.newPage();
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({
    contentType: "text/html",
    body: "<!doctype html><html><body></body></html>",
  }),
);

async function open(): Promise<void> {
  await page.goto(ORIGIN);
  await page.addScriptTag({ content: code });
}

afterAll(async () => {
  await context.close();
  await browser.close();
});

it("runs writes to one key that aren't awaited in the order they were called", async () => {
  await open();
  const got = await page.evaluate(async () => {
    const { secureStorage } = Reflect.get(globalThis, "storage") as {
      secureStorage: SecureStorage;
    };
    const large = "a".repeat(20_000_000);
    void secureStorage.set("order", large);
    void secureStorage.set("order", "newer");
    const newer = await secureStorage.get("order");
    void secureStorage.set("order", large);
    void secureStorage.delete("order");
    const deleted = await secureStorage.get("order");
    await new Promise((resolve) => {
      setTimeout(resolve, 500);
    });
    return [newer, deleted, await secureStorage.get("order")].map(
      (value) => value?.slice(0, 5) ?? null,
    );
  });
  expect(got).toEqual(["newer", null, null]);
});

it("keeps encrypted values in IndexedDB under a key that can't be exported", async () => {
  await open();
  const first = await page.evaluate(async () => {
    const { secureStorage } = Reflect.get(globalThis, "storage") as {
      secureStorage: SecureStorage;
    };
    const missing = await secureStorage.get("token");
    await secureStorage.set("token", "first");
    await secureStorage.set("token", "second");
    return {
      supported: secureStorage.supported,
      authenticationSupported: secureStorage.authenticationSupported,
      missing,
      value: await secureStorage.get("token"),
    };
  });
  expect(first).toEqual({
    supported: true,
    authenticationSupported: false,
    missing: null,
    value: "second",
  });
  await open();
  const stored = await page.evaluate(async () => {
    const { secureStorage } = Reflect.get(globalThis, "storage") as {
      secureStorage: SecureStorage;
    };
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("nativium-secure-storage");
      request.addEventListener("success", () => {
        resolve(request.result);
      });
    });
    const read = async (store: string, key: string): Promise<unknown> =>
      new Promise((resolve) => {
        const request = database.transaction(store).objectStore(store).get(key);
        request.addEventListener("success", () => {
          resolve(request.result);
        });
      });
    const sealed = (await read("values", "token")) as { data: ArrayBuffer };
    const key = (await read("keys", "aes")) as CryptoKey;
    database.close();
    const raw = new TextDecoder().decode(sealed.data);
    let rejected = "";
    try {
      await secureStorage.set("token", "x", { requireAuthentication: true });
    } catch (error) {
      rejected = (error as DOMException).name;
    }
    const value = await secureStorage.get("token");
    await secureStorage.delete("token");
    return {
      value,
      plaintext: raw.includes("second"),
      extractable: key.extractable,
      algorithm: key.algorithm.name,
      rejected,
      deleted: await secureStorage.get("token"),
    };
  });
  expect(stored).toEqual({
    value: "second",
    plaintext: false,
    extractable: false,
    algorithm: "AES-GCM",
    rejected: "NotSupportedError",
    deleted: null,
  });
});
