import "./setup.ts";
import type { Headless } from "@nativium/core/headless";
import { launch, walk } from "@nativium/core/headless";
import { afterEach, expect, it } from "vitest";
import "@nativium/ui/alert-dialog";

const apps: Array<Headless> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

function open(): Headless {
  const app = launch((body) => {
    body.innerHTML = `
<nv-alert-dialog id="confirm" aria-label="Delete your account?">
  <form method="dialog"><button class="cancel" value="cancel">Cancel</button></form>
</nv-alert-dialog>`;
    body.querySelector("nv-alert-dialog")?.show();
  });
  apps.push(app);
  return app;
}

async function frame(app: Headless): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
  app.settle();
}

it("presents as a native alert with the alertdialog role", async () => {
  const app = open();
  await frame(app);
  expect(app.surfaces().map((surface) => surface.name)).toEqual(["alert"]);
  const roles: Array<string> = Array.from(
    walk(app.a11y()),
    (node) => node.role,
  );
  expect(roles).toContain("alertdialog");
});

it("ignores taps outside but closes on escape", async () => {
  const app = open();
  await frame(app);
  expect(app.dismiss("outside")).toBe(false);
  expect(app.dismiss("escape")).toBe(true);
  await frame(app);
  expect(app.surfaces()).toEqual([]);
});
