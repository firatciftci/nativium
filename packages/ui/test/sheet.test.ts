import "./setup.ts";
import type { Headless } from "@nativium/core/headless";
import { launch, walk } from "@nativium/core/headless";
import { internals } from "@nativium/core/internal/headless";
import { afterEach, expect, it } from "vitest";
import "@nativium/ui/sheet";

const apps: Array<Headless> = [];
const log: Array<string> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
  log.length = 0;
});

function open(attributes: string): Headless {
  const app = launch((body) => {
    body.innerHTML = `
<button class="page">Page</button>
<nv-sheet aria-label="Filters" ${attributes}><p>Filters</p></nv-sheet>`;
    const sheet = body.querySelector("nv-sheet");
    sheet?.addEventListener("snap", () => {
      log.push(`snap:${sheet.snapPoint ?? ""}`);
    });
    sheet?.show();
  });
  apps.push(app);
  return app;
}

function sheetOf(app: Headless): HTMLElementTagNameMap["nv-sheet"] {
  return app.find(
    (element) => element.localName === "nv-sheet",
  ) as HTMLElementTagNameMap["nv-sheet"];
}

async function frame(app: Headless): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
  app.settle();
}

function isPageExposed(app: Headless): boolean {
  for (const node of walk(app.a11y()))
    if (node.role === "button" && node.name === "Page") return true;
  return false;
}

it("presents a native sheet with detents and follows the one the user picks", async () => {
  const app = open(`snap-points="0.5 355px"`);
  await frame(app);
  const [sheet] = app.surfaces();
  expect(sheet?.name).toBe("sheet");
  expect(sheet?.props).toMatchObject({
    detents: [{ fraction: 0.5 }, { height: 355 }],
    selected: 0,
    modal: true,
    fade: 1,
    grabber: true,
    dismissible: true,
  });
  expect(sheet?.props.overlay).toEqual(expect.any(Number));
  const natives = internals(app).natives;
  const top = natives.top();
  if (top == null) throw new Error("nothing is presented");
  natives.send(top.handle, "detent", { index: 1 });
  app.settle();
  expect(sheetOf(app).snapPoint).toBe("355px");
  expect(log).toEqual(["snap:355px"]);
  expect(app.surfaces()[0]?.props.selected).toBe(1);
  expect(isPageExposed(app)).toBe(false);
  expect(app.dismiss("outside")).toBe(true);
});

it("leaves the page usable and ignores taps outside when it isn't modal", async () => {
  const app = open(`modal="false"`);
  await frame(app);
  expect(app.surfaces()[0]?.props.modal).toBe(false);
  expect(isPageExposed(app)).toBe(true);
  expect(app.dismiss("outside")).toBe(false);
  expect(app.dismiss("escape")).toBe(true);
});
