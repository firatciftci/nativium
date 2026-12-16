import { render } from "@nativium/svelte/headless";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.svelte";
import Shared from "./fixtures/workers/shared.ts?worker";

const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

function failure(run: () => unknown): string {
  try {
    return String(run());
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : "";
  }
}

describe.skipIf(process.platform === "win32")("cross-origin isolation", () => {
  it("hides SharedArrayBuffer from a document that isn't isolated", () => {
    session.app = render(Counter);
    expect(typeof Reflect.get(globalThis, "SharedArrayBuffer")).toBe(
      "undefined",
    );
    expect(Reflect.get(globalThis, "crossOriginIsolated")).toBe(false);
    expect(failure(() => Atomics.wait(new Int32Array(4), 0, 0, 0))).toBe(
      "TypeError: Atomics.wait cannot be called in this context",
    );
  });

  it("shares memory with a worker in an isolated document", async () => {
    session.app = render(Counter, { crossOriginIsolated: true });
    expect(Reflect.get(globalThis, "crossOriginIsolated")).toBe(true);
    const buffer = new SharedArrayBuffer(16);
    const shared = new Int32Array(buffer);
    expect(failure(() => Atomics.wait(shared, 0, 0, 0))).toBe(
      "TypeError: Atomics.wait cannot be called in this context",
    );
    const worker = new Shared();
    const replied = new Promise<unknown>((resolve) => {
      worker.addEventListener("message", (event) => resolve(event.data), {
        once: true,
      });
    });
    worker.postMessage({ buffer });
    const notified = Atomics.waitAsync(shared, 1, 0);
    expect(notified.async).toBe(true);
    expect(await notified.value).toBe("ok");
    expect(Atomics.load(shared, 1)).toBe(42);
    expect(await replied).toBe("timed-out 1 function true");
    expect(Atomics.load(shared, 2)).toBe(7);
    worker.terminate();
  });

  it("clones a SharedArrayBuffer only where Chromium shares it", () => {
    session.app = render(Counter, { crossOriginIsolated: true });
    const buffer = new SharedArrayBuffer(8);
    const clone = structuredClone({ first: buffer, second: buffer });
    expect(clone.first === clone.second).toBe(true);
    expect(clone.first === buffer).toBe(false);
    new Int32Array(clone.first)[1] = 5;
    expect(new Int32Array(buffer)[1]).toBe(5);
    expect(failure(() => structuredClone(buffer, { transfer: [buffer] }))).toBe(
      "DataCloneError: Failed to execute 'structuredClone' on 'Window': Value at index 0 does not have a transferable type.",
    );
    expect(failure(() => history.pushState({ buffer }, ""))).toBe(
      "DataCloneError: Failed to execute 'pushState' on 'History': A SharedArrayBuffer can not be serialized for storage.",
    );
  });
});
