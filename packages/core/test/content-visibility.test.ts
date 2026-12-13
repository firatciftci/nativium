import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const app = render(Counter);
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

async function autoStates(): Promise<Array<unknown>> {
  const frames = async (): Promise<void> => {
    for (let index = 0; index < 3; index += 1)
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          setTimeout(resolve, 0);
        });
      });
  };
  const root = document.createElement("div");
  const box = "content-visibility:auto;width:100px";
  root.innerHTML = `<div class="near" style="${box}"><div style="height:50px"></div></div><div style="height:3000px"></div><div class="far" style="${box}"><div class="inner" style="height:50px"></div><button style="display:block;height:21px;padding:0;border:0">b</button></div><div style="height:3000px"></div>`;
  const events: Array<[string, boolean, boolean]> = [];
  const near = root.querySelector<HTMLElement>(".near");
  const far = root.querySelector<HTMLElement>(".far");
  const inner = root.querySelector<HTMLElement>(".inner");
  const button = root.querySelector<HTMLElement>("button");
  if (near == null || far == null || inner == null || button == null) return [];
  for (const element of [near, far])
    element.addEventListener("contentvisibilityautostatechange", (event) => {
      events.push([
        element.className,
        (event as ContentVisibilityAutoStateChangeEvent).skipped,
        event.bubbles,
      ]);
    });
  document.body.append(root);
  await frames();
  const read = (): Array<unknown> => [
    Math.round(far.getBoundingClientRect().height),
    inner.checkVisibility({ contentVisibilityAuto: true }),
    inner.checkVisibility(),
    events.splice(0),
  ];
  const out: Array<unknown> = [read()];
  button.focus({ preventScroll: true });
  await frames();
  out.push(read());
  button.blur();
  await frames();
  out.push(read());
  scrollTo(0, far.getBoundingClientRect().top - 100);
  await frames();
  out.push(read());
  scrollTo(0, 0);
  await frames();
  out.push(read(), Math.round(far.getBoundingClientRect().height));
  root.remove();
  return out;
}

it("content-visibility: auto skips far content and reports state changes like Chromium", async () => {
  const expected: unknown = await page.evaluate(`(${autoStates.toString()})()`);
  expect(await autoStates()).toEqual(expected);
});
