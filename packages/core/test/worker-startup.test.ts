import { performance } from "node:perf_hooks";
import { expect, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";
import Echo from "./fixtures/workers/echo.ts?worker";

it("builds the worker runtime off the page's thread when the first worker starts", async () => {
  const app = launch(Counter);
  const start = performance.eventLoopUtilization();
  const worker = new Echo();
  const reply = new Promise<unknown>((resolve) => {
    worker.addEventListener("message", (event) => {
      resolve(event.data);
    });
  });
  worker.postMessage("ping");
  expect(await reply).toEqual({ echoed: "ping" });
  const { utilization } = performance.eventLoopUtilization(start);
  worker.terminate();
  await app.destroy();
  expect(utilization).toBeLessThan(0.3);
}, 60_000);
