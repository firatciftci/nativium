import process from "node:process";
import { trackRejection } from "#dom/window-target";
import type { WptResult } from "./wasm-wpt.ts";

export async function inPage(
  run: () => Promise<WptResult>,
): Promise<WptResult> {
  const listeners = process.listeners("unhandledRejection");
  const rejected = (reason: unknown, promise: Promise<unknown>): void => {
    trackRejection(promise, "reject", reason);
  };
  const handled = (promise: Promise<unknown>): void => {
    trackRejection(promise, "handle", undefined);
  };
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", rejected);
  process.on("rejectionHandled", handled);
  try {
    return await run();
  } finally {
    process.off("unhandledRejection", rejected);
    process.off("rejectionHandled", handled);
    for (const listener of listeners)
      process.on("unhandledRejection", listener);
  }
}
