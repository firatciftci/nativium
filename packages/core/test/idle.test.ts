import { expect, it, vi } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

it("clamps the time remaining to the clock's resolution, so it never exceeds the period", async () => {
  const app = launch(Counter, { url: "https://app.test/" });
  const now = vi.spyOn(performance, "now").mockReturnValue(974.4);
  try {
    const remaining = await new Promise<number>((resolve) => {
      requestIdleCallback((deadline) => resolve(deadline.timeRemaining()));
    });
    expect([50, 16.6]).toContain(remaining);
  } finally {
    now.mockRestore();
    await app.destroy();
  }
});
