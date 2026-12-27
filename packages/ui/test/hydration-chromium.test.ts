import { chromium } from "playwright-core";
import { afterAll, afterEach, beforeEach, expect, inject, it } from "vitest";
import type { render as Render } from "./fixtures/hydration.ts";
import { webBundle } from "./web.ts";

const { context, meta } = inject("phone");
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(context);
const code = await webBundle("../test/fixtures/hydration.ts", [
  {
    name: "development",
    config: () => ({
      define: { "process.env.NODE_ENV": JSON.stringify("development") },
    }),
  },
]);
const errors: Array<string> = [];

page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});

const slow = { load: (): void => {} };

await page.route("http://localhost/**", async (route) => {
  const { pathname } = new URL(route.request().url());
  if (pathname === "/slow.png") {
    const { promise, resolve } = Promise.withResolvers<void>();
    slow.load = resolve;
    await promise;
  }
  await route.fulfill({
    contentType: "text/html",
    body:
      pathname === "/"
        ? `<!doctype html><html><head>${meta}</head><body><div id="root"></div><img src="/slow.png"></body></html>`
        : "",
  });
});

beforeEach(async () => {
  errors.length = 0;
  await page.goto("http://localhost/", { waitUntil: "commit" });
  await page.locator("#root").waitFor({ state: "attached" });
  await page.addScriptTag({ content: code });
});

afterEach(() => {
  slow.load();
});

afterAll(async () => {
  await browser.close();
});

async function render(markup: string): Promise<void> {
  await page.evaluate((value) => {
    const start = (Reflect.get(globalThis, "render") as typeof Render)(value);
    Object.assign(globalThis, { start });
  }, markup);
}

async function hydrate(): Promise<void> {
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    (Reflect.get(globalThis, "start") as () => void)();
  });
  await page.waitForTimeout(100);
}

const MENU = `<button id="menu">Open</button><nv-menu for="menu"><nv-menuitem>Copy</nv-menuitem></nv-menu>`;

it.each([
  [
    "a navigation bar",
    `<nv-navigation-bar heading="Inbox"><nv-bar-item symbol="plus">Add</nv-bar-item><nv-bar-item disabled>Edit</nv-bar-item></nv-navigation-bar>`,
  ],
  [
    "a menu",
    `<button id="menu">Open</button><nv-menu for="menu"><nv-menuitem>Copy</nv-menuitem><nv-menuitem disabled>Paste</nv-menuitem><nv-menuitemcheckbox checked>Bold</nv-menuitemcheckbox><nv-menuitemradio>Small</nv-menuitemradio><nv-submenu label="More"><nv-menuitem>Move</nv-menuitem></nv-submenu></nv-menu>`,
  ],
  [
    "a context menu",
    `<p id="context">Hold</p><nv-menu for="context" context><nv-menuitem>Copy</nv-menuitem></nv-menu>`,
  ],
  [
    "a select",
    `<button id="select">Pick</button><nv-select for="select"><option value="a">A</option></nv-select>`,
  ],
  [
    "a combobox",
    `<input id="combobox"><nv-combobox for="combobox"><option value="a">A</option></nv-combobox>`,
  ],
  [
    "a popover",
    `<button id="popover">Open</button><nv-popover for="popover">Hi</nv-popover>`,
  ],
  [
    "a tooltip",
    `<button id="tooltip">Open</button><nv-tooltip for="tooltip">Hi</nv-tooltip>`,
  ],
  [
    "a link preview",
    `<a id="link" href="/">Home</a><nv-link-preview for="link">Hi</nv-link-preview>`,
  ],
  ["a dialog", `<nv-dialog id="dialog">Hi</nv-dialog>`],
  ["an alert dialog", `<nv-alertdialog>Hi</nv-alertdialog>`],
  ["a sheet", `<nv-sheet closedby="none">Hi</nv-sheet>`],
])(
  "%s hydrates in React without a warning, also when React comes late",
  async (_name, markup) => {
    await render(markup);
    await hydrate();
    expect(errors).toEqual([]);
  },
);

it("describes the app's button and the items once the page has loaded", async () => {
  await render(MENU);
  await hydrate();
  const button = page.locator("#menu");
  const item = page.locator("nv-menuitem");
  expect(await button.getAttribute("aria-haspopup")).toBeNull();
  slow.load();
  await expect
    .poll(async () => button.getAttribute("aria-haspopup"))
    .toBe("menu");
  expect(await item.getAttribute("role")).toBe("menuitem");
  expect(errors).toEqual([]);
});

it.each([
  ["focus", "focusin"],
  ["a finger", "pointerdown"],
  ["opening", "open"],
])("describes them at once on %s", async (_name, first) => {
  await render(MENU);
  const found = await page.evaluate((type) => {
    const button = document.querySelector<HTMLElement>("#menu");
    if (type === "focusin") button?.focus();
    else if (type === "pointerdown")
      button?.dispatchEvent(new PointerEvent(type, { bubbles: true }));
    else document.querySelector("nv-menu")?.setAttribute("open", "");
    return [
      button?.getAttribute("aria-haspopup"),
      document.querySelector("nv-menuitem")?.getAttribute("role"),
    ];
  }, first);
  expect(found).toEqual(["menu", "menuitem"]);
});

it("leaves an attribute that the markup already has", async () => {
  await render(MENU.replace("<button", `<button aria-haspopup="menu"`));
  await page.evaluate(() => {
    const changes: Array<string | null> = [];
    const button = document.querySelector("#menu");
    if (button != null)
      new MutationObserver((records) => {
        for (const { attributeName } of records) changes.push(attributeName);
      }).observe(button, { attributes: true });
    Object.assign(globalThis, { changes });
  });
  await hydrate();
  slow.load();
  await expect
    .poll(async () => page.locator("nv-menuitem").getAttribute("role"))
    .toBe("menuitem");
  expect(
    await page.evaluate(
      () => Reflect.get(globalThis, "changes") as Array<string>,
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
});
