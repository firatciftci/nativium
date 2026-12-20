import { expect, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";
import { inPage } from "./wpt-page.ts";

it("reports a WPT page's unhandled rejection to the page, as a browser does", async () => {
  const app = launch(Counter);
  const seen: Array<string> = [];
  const listen = (event: Event): void => {
    const reason: unknown = (event as PromiseRejectionEvent).reason;
    seen.push(`${event.type} ${(reason as Error).message}`);
  };
  addEventListener("unhandledrejection", listen);
  addEventListener("rejectionhandled", listen);
  const late = await inPage(async () => {
    const rejected = Promise.reject(new Error("closed"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await Promise.allSettled([rejected]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { status: 0, tests: [] };
  });
  removeEventListener("unhandledrejection", listen);
  removeEventListener("rejectionhandled", listen);
  expect(late).toEqual({ status: 0, tests: [] });
  expect(seen).toEqual([
    "unhandledrejection closed",
    "rejectionhandled closed",
  ]);
  await app.destroy();
});
