import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.setContent("<!doctype html><html><head></head><body></body></html>");

afterAll(async () => {
  await browser.close();
});

async function scenario(): Promise<Array<string>> {
  const log: Array<string> = [];
  const settle = async (): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  const styled = (owner: Document, label: string): void => {
    const element = owner.createElement("div");
    element.setAttribute("style", "color: red");
    element.id = label;
    owner.body.append(element);
  };
  const policy = (directive: string): string =>
    `<meta http-equiv="Content-Security-Policy" content="${directive}">`;
  document.addEventListener("securitypolicyviolation", (event) => {
    log.push(`${event.violatedDirective} ${(event.target as Element).id}`);
  });
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = "style-src-attr 'none'";
  document.body.append(meta);
  styled(document, "in-body");
  await settle();
  document.head.append(meta);
  styled(document, "moved-to-head");
  await settle();
  const frame = document.createElement("iframe");
  const loaded = new Promise((resolve) => {
    frame.addEventListener("load", resolve, { once: true });
  });
  frame.srcdoc = `${policy("style-src-attr 'none'")}<p>frame</p>`;
  document.body.append(frame);
  await loaded;
  const inner = frame.contentDocument;
  if (inner == null) return log;
  inner.addEventListener("securitypolicyviolation", (event) => {
    log.push(
      `frame ${event.violatedDirective} ${(event.target as Element).id}`,
    );
  });
  styled(inner, "in-srcdoc");
  await settle();
  const own = inner.head;
  const second = inner.createElement("meta");
  second.httpEquiv = "Content-Security-Policy";
  second.content = "img-src 'none'";
  Object.defineProperty(inner, "head", { value: inner.createElement("head") });
  own.append(second);
  const blocked = inner.createElement("img");
  blocked.id = "after-another-head";
  blocked.src = "https://example.test/inner.png";
  inner.body.append(blocked);
  await settle();
  const parsed = document.createElement("div");
  parsed.innerHTML = policy("img-src 'none'");
  document.head.append(...parsed.childNodes);
  const image = document.createElement("img");
  image.id = "after-parsed-meta";
  image.src = "https://example.test/image.png";
  document.body.append(image);
  await settle();
  return log;
}

it("applies meta policies when they are inserted into head, from markup and in srcdoc frames", async () => {
  const expected = await page.evaluate(scenario);
  const app = launch(Counter);
  try {
    expect(await scenario()).toEqual(expected);
  } finally {
    await app.destroy();
  }
});
