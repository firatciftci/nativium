import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const URL_ = "https://app.test/";
const browser = await chromium.connect(inject("chromium"));
const context = await browser.newContext(PHONE);
const page = await context.newPage();
await page.route("https://app.test/**", async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(URL_);

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
});

function probe(): string {
  const host = document.createElement("section");
  host.innerHTML =
    '<p>text</p><input value="field"><button>button</button><select><option>choice</option></select><div class="light" style="color-scheme: light"><input><div style="color-scheme: normal"><button>normal</button></div></div>';
  document.body.append(host);
  const read = (): Array<string> =>
    [
      document.documentElement,
      ...host.querySelectorAll("p, input, button, select, div"),
    ].map((element) => {
      const style = getComputedStyle(element);
      return `${element.localName} ${style.colorScheme} ${style.color} ${style.backgroundColor}`;
    });
  const meta = (): HTMLMetaElement => {
    const element = document.createElement("meta");
    element.name = "color-scheme";
    element.content = "dark";
    return element;
  };
  const out: Record<string, Array<string>> = { none: read() };
  const first = meta();
  document.head.append(first);
  out.dark = read();
  first.content = "light dark";
  out.lightDark = read();
  first.content = "only";
  out.invalid = read();
  const second = meta();
  host.append(second);
  out.secondInBody = read();
  first.content = "normal";
  out.normalFirst = read();
  first.removeAttribute("content");
  out.withoutContent = read();
  first.name = "COLOR-SCHEME";
  first.content = "only light";
  out.upperCaseName = read();
  first.name = "theme-color";
  out.renamed = read();
  first.remove();
  second.remove();
  out.removed = read();
  const template = document.createElement("template");
  template.content.append(meta());
  host.append(template);
  const shadow = host.attachShadow({ mode: "open" });
  shadow.append(meta(), document.createElement("slot"));
  out.templateAndShadow = read();
  const root = meta();
  document.head.append(root);
  document.documentElement.style.colorScheme = "light";
  out.rootLight = read();
  document.documentElement.style.colorScheme = "normal";
  out.rootNormal = read();
  document.documentElement.style.removeProperty("color-scheme");
  root.remove();
  host.remove();
  return JSON.stringify(out);
}

it("follows meta name=color-scheme as Chromium does", async () => {
  const source = `(${probe.toString()})()`;
  const expected = JSON.parse(String(await page.evaluate(source))) as unknown;
  const app = launch(Counter, { url: URL_ });
  try {
    expect(JSON.parse(String(evaluate(source)))).toEqual(expected);
  } finally {
    await app.destroy();
  }
}, 30_000);
