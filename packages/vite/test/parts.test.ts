import type { Plugin } from "vite";
import { modulePath } from "@nativium/core/internal/build";
import { createContext, runInContext } from "node:vm";
import { expect, it } from "vitest";
import { lazyParts, lazyPartsModule } from "#parts";
import { emitWorkers } from "#workers";
import { throwOnEarlyReads } from "./early-reads.ts";

type Hooks = {
  buildStart: () => void;
  load: (id: string) => Promise<unknown>;
  generateBundle: (
    this: { emitFile: (file: Asset) => void },
    options: object,
    bundle: object,
  ) => Promise<void>;
};
type Asset = { fileName: string; source: string | Uint8Array };

const WORKER = "https://localhost/assets/worker.js";
const PARTS = modulePath("web/parts");

async function emitted(): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const emitFile = (file: Asset): string => {
    files.set(file.fileName, String(file.source));
    return file.fileName;
  };
  const plugin = lazyParts("es2024") as Plugin & Hooks;
  plugin.buildStart();
  await plugin.load(PARTS);
  await plugin.generateBundle.call({ emitFile }, {}, {});
  await emitWorkers(
    { emitFile },
    {
      workers: new Set(),
      assets: new Map(),
      canReachRuntime: true,
      serve: (file) => file,
    },
  );
  return files;
}

it.each(["/", "\\"])(
  "keeps the parts out of a worker whose modules Rolldown names with %s",
  async (separator) => {
    const native = (name: string): string =>
      modulePath(name).replaceAll("/", () => separator);
    const plugin = lazyPartsModule("es2024") as Plugin & Hooks;
    expect(await plugin.load(native("web/dom-parts"))).toBe("");
    expect(await plugin.load(native("web/parts"))).toContain("whenPartLoads");
    expect(() => {
      void plugin.generateBundle.call(
        { emitFile: () => {} },
        {},
        { main: { moduleIds: [native("web/parts/streams")] } },
      );
    }).toThrow("belongs to the streams part");
  },
  120_000,
);

it("loads the web streams and EventSource polyfills in a worker on first use", async () => {
  const files = await emitted();
  const runtime = files.get("__nativium/worker-runtime.js") ?? "";
  expect(runtime).not.toContain("can only be used on a ReadableStream");
  const loads: Array<string> = [];
  const context = createContext({ TextEncoder, TextDecoder });
  Reflect.set(context, "__nativium", {
    load: (url: string) => {
      if (url === WORKER) return true;
      loads.push(url);
      const source = files.get(new URL(url).pathname.slice(1));
      if (source == null) return false;
      runInContext(source, context);
      return true;
    },
    request: () => ["{}", new ArrayBuffer(0)],
    randomBytes: (length: number) => new ArrayBuffer(length),
    portChannel: () => [2, 3],
    portStart: () => {},
    worker: JSON.stringify({
      url: WORKER,
      name: "",
      type: "classic",
      runtime: "https://localhost/__nativium/worker-runtime.js",
      port: 1,
      languages: ["en-US"],
      intl: false,
      identity: null,
      platform: "ios",
    }),
  });
  runInContext(throwOnEarlyReads(runtime), context);
  expect(loads).toEqual([]);
  expect(
    await (runInContext(
      `new Response("streamed").text()`,
      context,
    ) as Promise<string>),
  ).toBe("streamed");
  expect(loads).toEqual(["https://localhost/__nativium/streams.js"]);
  expect(
    runInContext(
      `[typeof Object.getOwnPropertyDescriptor(globalThis, "ReadableStream").value, new Response("x").body instanceof ReadableStream, "from" in ReadableStream]`,
      context,
    ),
  ).toEqual(["function", true, false]);
  expect(runInContext(`typeof EventSource`, context)).toBe("function");
  expect(loads).toEqual([
    "https://localhost/__nativium/streams.js",
    "https://localhost/__nativium/eventsource.js",
  ]);
  expect(
    await (runInContext(
      `crypto.subtle.digest("SHA-0", new Uint8Array(1)).catch((error) => [error instanceof DOMException, error.name, Object.getPrototypeOf(crypto.subtle) === SubtleCrypto.prototype, String(crypto.subtle), CryptoKey.name, (() => { try { new CryptoKey(); } catch (error) { return error.message; } })()])`,
      context,
    ) as Promise<Array<unknown>>),
  ).toEqual([
    true,
    "NotSupportedError",
    true,
    "[object SubtleCrypto]",
    "CryptoKey",
    "Failed to construct 'CryptoKey': Illegal constructor",
  ]);
  expect(loads.at(-1)).toBe("https://localhost/__nativium/subtle.js");
  expect(files.get("__nativium/subtle.js")).toContain("__nativiumShared");
  expect(
    runInContext(
      `[String(performance), performance.now() >= 0, typeof PerformanceTiming]`,
      context,
    ),
  ).toEqual(["[object Performance]", true, "undefined"]);
  expect(loads.at(-1)).toBe("https://localhost/__nativium/subtle.js");
  expect(
    runInContext(
      `[performance.mark("a").name, PerformanceObserver.supportedEntryTypes.join(), performance.getEntriesByType("mark").length, (() => { try { performance.measure("m", "navigationStart"); } catch (error) { return error.message; } })()]`,
      context,
    ),
  ).toEqual([
    "a",
    "mark,measure,resource",
    1,
    "Failed to execute 'measure' on 'Performance': When converting a mark name ('navigationStart') to a timestamp given a name that is a read only attribute in the PerformanceTiming interface, the global object has to be a Window object.",
  ]);
  expect(loads.at(-1)).toBe("https://localhost/__nativium/timing.js");
  expect(
    runInContext(
      `Object.getOwnPropertyNames(globalThis).filter((key) => /^[A-Z]/.test(key) && typeof globalThis[key] === "function" && Object.hasOwn(globalThis[key], "prototype") && globalThis[key].name !== key)`,
      context,
    ),
  ).toEqual([]);
}, 120_000);
