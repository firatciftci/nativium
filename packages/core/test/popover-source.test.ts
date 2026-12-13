import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { launch } from "@nativium/core/headless";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const app = launch(() => null);
installWindow();

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.setContent(
  `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
);

afterAll(async () => {
  await browser.close();
  await app.destroy();
});

type Case = "source" | "popovertarget" | "commandfor";

function stage(kind: Case): void {
  const attributes = {
    source: "",
    popovertarget: `popovertarget="menu" popovertargetaction="show"`,
    commandfor: `commandfor="menu" command="show-popover"`,
  }[kind];
  document.body.innerHTML = `<button id="anchor" ${attributes}>Anchor</button><div id="menu" popover>Menu</div>`;
  const menu = document.querySelector<HTMLElement>("#menu");
  const anchor = document.querySelector<HTMLElement>("#anchor");
  if (menu != null && anchor != null) menu.showPopover({ source: anchor });
}

function state(kind: Case): string {
  const isOpen = document.querySelector("#menu")?.matches(":popover-open");
  return `${kind}: ${isOpen === true ? "open" : "closed"}`;
}

function center(): { x: number; y: number } {
  const rect = document.querySelector("#anchor")?.getBoundingClientRect();
  return rect == null
    ? { x: 0, y: 0 }
    : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

const CASES: Array<Case> = ["source", "popovertarget", "commandfor"];

it("light-dismisses a popover on a tap on its source, but not on its declarative invoker, as Chromium does", async () => {
  const expected: Array<string> = [];
  for (const kind of CASES) {
    await page.evaluate(stage, kind);
    const point = await page.evaluate(center);
    await page.touchscreen.tap(point.x, point.y);
    expected.push(await page.evaluate(state, kind));
  }
  const actual: Array<string> = [];
  for (const kind of CASES) {
    stage(kind);
    app.settle();
    const point = center();
    app.tapAt(point.x, point.y);
    actual.push(state(kind));
    document.body.replaceChildren();
  }
  expect(actual).toEqual(expected);
});
