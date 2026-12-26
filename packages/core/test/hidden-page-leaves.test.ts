import { expect, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

it("fires no second visibilitychange when a page that's already hidden leaves", async () => {
  const app = launch(Counter, { url: "http://localhost/" });
  try {
    app.setHidden(true);
    const events: Array<string> = [];
    for (const type of ["beforeunload", "pagehide", "visibilitychange"])
      addEventListener(type, () => {
        events.push(`${type} ${document.visibilityState}`);
      });
    location.reload();
    expect(events).toEqual(["beforeunload hidden", "pagehide hidden"]);
  } finally {
    await app.destroy();
  }
});
