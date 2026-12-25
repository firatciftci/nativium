import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";
import Counter from "./fixtures/Counter.ts";

const CSSOM = "@acemir/cssom";
const require = createRequire(new URL("../package.json", import.meta.url));

function anotherCSSOM(): object {
  for (const file of Object.keys(require.cache))
    if (file.replaceAll("\\", "/").includes(CSSOM))
      Reflect.deleteProperty(require.cache, file);
  return { ...(require(CSSOM) as object) };
}

function assign(holder: object, url: string): void {
  Reflect.set(holder, "location", url);
}

it("hands location to the engine's second copy in one process", async () => {
  const first = await import("@nativium/core/headless");
  const before = first.launch(Counter, { url: "https://app.test/first" });
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "location");
  const old = location;
  assign(globalThis, "#one");
  expect(location.href).toBe("https://app.test/first#one");
  await before.destroy();

  vi.resetModules();
  vi.doMock(CSSOM, anotherCSSOM);
  const second = await import("@nativium/core/headless");
  expect(second.launch).not.toBe(first.launch);
  const app = second.launch(Counter, { url: "https://app.test/second" });
  try {
    expect(location).not.toBe(old);
    expect(document.location).toBe(location);
    assign(globalThis, "#two");
    expect(location.href).toBe("https://app.test/second#two");
    assign(document, "#three");
    expect(location.href).toBe("https://app.test/second#three");
    expect(old.href).toBe("https://app.test/first#one");
    expect(Object.getOwnPropertyDescriptor(globalThis, "location")).toEqual(
      descriptor,
    );
    expect(descriptor?.configurable).toBe(false);
    const frame = document.createElement("iframe");
    document.body.append(frame);
    expect(frame.contentWindow?.location.href).toBe("about:blank");
    expect(descriptor?.get?.call(frame.contentWindow)).toBe(
      frame.contentWindow?.location,
    );
  } finally {
    await app.destroy();
    vi.doUnmock(CSSOM);
  }
});
