import { chromium } from "playwright-core";
import { afterAll, afterEach, expect, inject, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { didHostKey, document as root } from "#renderer";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const document = root as object as Document;
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(inject("phone").context);

const apps: Array<Headless> = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

afterAll(async () => {
  await browser.close();
});

function prepare(markup: string): void {
  document.body.innerHTML = markup;
  const field = document.querySelector<HTMLInputElement>("#field");
  if (field == null) throw new Error("no field");
  const log: Array<unknown> = [];
  Reflect.set(globalThis, "fieldLog", log);
  for (const type of ["beforeinput", "input", "submit"])
    field.form?.addEventListener(type, (event) => {
      if (type === "submit") event.preventDefault();
      log.push([type, Reflect.get(event, "inputType") ?? null]);
    });
  field.focus();
  field.setSelectionRange(1, 3);
}

function result(): unknown {
  const field = document.querySelector<HTMLInputElement>("#field");
  return {
    value: field?.value,
    caret: [field?.selectionStart, field?.selectionEnd],
    log: Reflect.get(globalThis, "fieldLog") as Array<unknown>,
  };
}

const KEYS = [
  ["Enter", "Enter"],
  ["KeyX", "x"],
  ["Backspace", "Backspace"],
  ["Delete", "Delete"],
] as const;

it.each(
  [
    '<form><textarea id="field" readonly>abcd</textarea></form>',
    '<form><textarea id="field">abcd</textarea></form>',
    '<form><input id="field" value="abcd" readonly></form>',
    '<form><input id="field" value="abcd"></form>',
  ].flatMap((markup) =>
    KEYS.map(([code, key]) => [code, markup, key] as const),
  ),
)("takes %s in %s as Chromium does", async (code, markup, key) => {
  const app = launch(Counter);
  apps.push(app);
  prepare(markup);
  app.settle();
  didHostKey(code, key, true);
  didHostKey(code, key, false);
  app.settle();
  const here = result();
  await page.evaluate(prepare, markup);
  await page.keyboard.press(key);
  expect(here).toEqual(await page.evaluate(result));
});
