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

function scenario(): Array<string> {
  const log: Array<string> = [];
  const record = (label: string, node: Element | null): void => {
    log.push(`${label}: ${node == null ? "none" : node.id || node.localName}`);
  };
  const hit = (label: string, element: Element | null): void => {
    const rect = element?.getBoundingClientRect();
    record(
      label,
      rect == null
        ? null
        : document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          ),
    );
  };
  const reset = (
    markup: string,
    host: string,
    inner: string,
  ): ShadowRoot | null => {
    for (const dialog of document.querySelectorAll("dialog")) dialog.close();
    document.body.innerHTML = markup;
    const root = document.querySelector(host)?.attachShadow({ mode: "open" });
    if (root == null) return null;
    root.innerHTML = inner;
    return root;
  };

  reset(
    `<button id="outside">Outside</button><div id="host"><input id="first"><button id="second">Second</button><span slot="nowhere"><button id="unassigned">Unassigned</button></span></div>`,
    "#host",
    `<dialog id="inner"><slot></slot></dialog>`,
  )
    ?.querySelector("dialog")
    ?.showModal();
  record("slotted initial focus", document.activeElement);
  document.querySelector<HTMLElement>("#second")?.focus();
  record("slotted focus()", document.activeElement);
  document.querySelector<HTMLElement>("#unassigned")?.focus();
  record("unassigned focus()", document.activeElement);
  document.querySelector<HTMLElement>("#outside")?.focus();
  record("outside focus()", document.activeElement);
  hit("slotted hit", document.querySelector("#second"));
  hit("outside hit", document.querySelector("#outside"));

  reset(
    `<div id="host"><input id="first"><button id="auto" autofocus>Auto</button></div>`,
    "#host",
    `<dialog><slot></slot></dialog>`,
  )
    ?.querySelector("dialog")
    ?.showModal();
  record("slotted autofocus", document.activeElement);

  reset(
    `<dialog id="plain"><div id="component"></div><input id="light"></dialog>`,
    "#component",
    `<button id="shadowed">Shadowed</button>`,
  );
  document.querySelector("dialog")?.showModal();
  const active = document.activeElement;
  record("nested shadow focus", active);
  record("inside it", active?.shadowRoot?.activeElement ?? null);
  document.body.replaceChildren();
  return log;
}

it("treats content slotted into a shadow modal dialog as inside it, as Chromium does", async () => {
  const expected = await page.evaluate(scenario);
  app.settle();
  expect(scenario()).toEqual(expected);
});

function stage(kind: "dialog" | "popover"): void {
  document.body.innerHTML = `<button id="outside">Outside</button><div id="host"><button id="inside">Inside</button></div>`;
  const root = document.querySelector("#host")?.attachShadow({ mode: "open" });
  if (root == null) return;
  if (kind === "dialog") {
    root.innerHTML = `<dialog closedby="any"><slot></slot></dialog>`;
    root.querySelector("dialog")?.showModal();
  } else {
    root.innerHTML = `<div popover><slot></slot></div>`;
    root.querySelector<HTMLElement>("[popover]")?.showPopover();
  }
}

function state(): string {
  const root = document.querySelector("#host")?.shadowRoot;
  const dialog = root?.querySelector("dialog");
  if (dialog != null) return dialog.open ? "open" : "closed";
  return root?.querySelector(":popover-open") == null ? "closed" : "open";
}

function center(selector: string): { x: number; y: number } {
  const rect = document.querySelector(selector)?.getBoundingClientRect();
  return rect == null
    ? { x: 0, y: 0 }
    : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

async function chromiumTaps(
  kind: "dialog" | "popover",
): Promise<Array<string>> {
  await page.evaluate(stage, kind);
  const log: Array<string> = [];
  for (const target of ["#inside", "#outside"]) {
    const point = await page.evaluate(center, target);
    await page.touchscreen.tap(point.x, point.y);
    log.push(`${kind} after ${target}: ${await page.evaluate(state)}`);
  }
  return log;
}

function engineTaps(kind: "dialog" | "popover"): Array<string> {
  stage(kind);
  app.settle();
  const log: Array<string> = [];
  for (const target of ["#inside", "#outside"]) {
    const point = center(target);
    app.tapAt(point.x, point.y);
    log.push(`${kind} after ${target}: ${state()}`);
  }
  document.body.replaceChildren();
  return log;
}

it("keeps a shadow dialog or popover open when a tap lands on its slotted content, as Chromium does", async () => {
  const expected = [
    ...(await chromiumTaps("dialog")),
    ...(await chromiumTaps("popover")),
  ];
  expect([...engineTaps("dialog"), ...engineTaps("popover")]).toEqual(expected);
});

function popoverFocus(): string {
  document.body.innerHTML = `<button id="opener">Open</button><div id="host"><input id="field"></div>`;
  const root = document.querySelector("#host")?.attachShadow({ mode: "open" });
  if (root == null) return "no shadow root";
  root.innerHTML = `<div popover><slot></slot></div>`;
  const popover = root.querySelector<HTMLElement>("[popover]");
  document.querySelector<HTMLElement>("#opener")?.focus();
  popover?.showPopover();
  document.querySelector<HTMLElement>("#field")?.focus();
  popover?.hidePopover();
  const active = document.activeElement;
  document.body.replaceChildren();
  return active == null ? "none" : active.id || active.localName;
}

it("returns focus from a shadow popover whose slotted content has it, as Chromium does", async () => {
  const expected = await page.evaluate(popoverFocus);
  app.settle();
  expect(popoverFocus()).toBe(expected);
});
