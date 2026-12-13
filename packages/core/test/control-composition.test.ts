import type { CDPSession } from "playwright-core";
import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, afterEach, describe, expect, inject, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { document as root } from "#renderer";
import Counter from "./fixtures/Counter.svelte";

type Step = ["mark", string] | ["commit", string];
type Case = { name: string; steps: Array<Step> };

const { context: PHONE, meta: PHONE_META } = inject("phone");
function asDocument(value: object): Document {
  return value as Document;
}

const document = asDocument(root);
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.setContent(
  `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
);
const cdp: CDPSession = await page.context().newCDPSession(page);

const apps: Array<Headless> = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

afterAll(async () => {
  await browser.close();
});

function prepare(tag: string): void {
  const field = document.createElement(tag) as HTMLInputElement;
  field.id = "field";
  document.body.replaceChildren(field);
  field.value = "abc";
  field.focus();
  field.setSelectionRange(3, 3);
  const log: Array<unknown> = [];
  Reflect.set(globalThis, "fieldLog", log);
  for (const type of [
    "keydown",
    "keyup",
    "beforeinput",
    "input",
    "compositionstart",
    "compositionupdate",
    "compositionend",
  ])
    field.addEventListener(type, (event) => {
      const value = (name: string): unknown => Reflect.get(event, name) ?? null;
      log.push([
        event.type,
        value("inputType") ?? value("key"),
        value("data") ?? value("keyCode"),
        event.cancelable,
        value("isComposing"),
        field.value,
      ]);
    });
}

function result(): unknown {
  const field = document.querySelector<HTMLInputElement>("#field");
  return {
    value: field?.value,
    log: Reflect.get(globalThis, "fieldLog") as Array<unknown>,
  };
}

async function chromiumRun(tag: string, steps: Array<Step>): Promise<unknown> {
  await page.evaluate(prepare, tag);
  for (const [kind, text] of steps)
    await (kind === "mark"
      ? cdp.send("Input.imeSetComposition", {
          text,
          selectionStart: text.length,
          selectionEnd: text.length,
        })
      : cdp.send("Input.insertText", { text }));
  return page.evaluate(result);
}

function nativeRun(
  profile: "android" | "ios",
  tag: string,
  steps: Array<Step>,
): unknown {
  const view = render(Counter, { profile });
  apps.push(view);
  prepare(tag);
  view.settle();
  const field = document.querySelector("#field")!;
  const marked: Array<string> = [];
  for (const [kind, text] of steps) {
    if (kind === "mark") {
      marked.push(text);
      continue;
    }
    view.compose(field, text, marked.splice(0));
  }
  if (marked.length > 0) view.compose(field, "", marked);
  return result();
}

function withoutKeys(found: unknown): unknown {
  const { value, log } = found as { value: string; log: Array<Array<unknown>> };
  return { value, log: log.filter((entry) => entry[2] !== 229) };
}

const CASES: Array<Case> = [
  {
    name: "composes and commits",
    steps: [
      ["mark", "に"],
      ["mark", "にほ"],
      ["commit", "日本"],
    ],
  },
  {
    name: "commits the marked text as it is",
    steps: [
      ["mark", "k"],
      ["mark", "ki"],
      ["commit", "ki"],
    ],
  },
  {
    name: "cancels a composition",
    steps: [
      ["mark", "に"],
      ["mark", ""],
    ],
  },
];

describe("composition in text controls on Android matches Chromium", () => {
  for (const tag of ["input", "textarea"])
    for (const sample of CASES)
      it(`${tag} ${sample.name}`, async () => {
        const expected = await chromiumRun(tag, sample.steps);
        expect(withoutKeys(nativeRun("android", tag, sample.steps))).toEqual(
          withoutKeys(expected),
        );
      });
});

describe("composition in text controls on iOS", () => {
  it("commits the way WebKit does", () => {
    expect(
      nativeRun("ios", "input", [
        ["mark", "に"],
        ["mark", "にほ"],
        ["commit", "日本"],
      ]),
    ).toEqual({
      value: "abc日本",
      log: [
        ["compositionstart", null, "", true, null, "abc"],
        ["compositionupdate", null, "に", true, null, "abc"],
        ["beforeinput", "insertCompositionText", "に", false, true, "abc"],
        ["input", "insertCompositionText", "に", false, true, "abcに"],
        ["compositionupdate", null, "にほ", true, null, "abcに"],
        ["beforeinput", "insertCompositionText", "にほ", false, true, "abcに"],
        ["input", "insertCompositionText", "にほ", false, true, "abcにほ"],
        ["beforeinput", "deleteCompositionText", null, false, true, "abcにほ"],
        ["input", "deleteCompositionText", null, false, true, "abc"],
        ["beforeinput", "insertFromComposition", "日本", true, false, "abc"],
        ["input", "insertFromComposition", "日本", false, false, "abc日本"],
        ["compositionend", null, "日本", true, null, "abc日本"],
      ],
    });
  });
});
