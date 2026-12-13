import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

type Scenario = () => Promise<unknown>;

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.setContent("<!doctype html><html><body></body></html>");

afterAll(async () => {
  await browser.close();
});

async function compare(scenario: Scenario): Promise<void> {
  const expected = await page.evaluate(scenario);
  const app = render(Counter);
  try {
    expect(await scenario()).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

it("runs srcdoc scripts in the frame's own realm", async () => {
  await compare(async () => {
    const log: Array<unknown> = [];
    Reflect.set(globalThis, "frameLog", log);
    const frame = document.createElement("iframe");
    frame.srcdoc = [
      "<!doctype html><body id=b><script>",
      "var declared = 1; let lexical = 2; function named() { return 3; }",
      "parent.frameLog.push(['first', typeof declared, window.declared, document.body.id, document.currentScript.tagName, window === self, parent === top, Object.is(Array, parent.Array), this === window, typeof setTimeout, typeof fetch, document.URL]);",
      "</script><script>",
      "parent.frameLog.push(['second', lexical, typeof window.lexical, named(), window.named === named]);",
      "</script>",
    ].join("");
    await new Promise((resolve) => {
      frame.addEventListener("load", resolve);
      document.body.append(frame);
    });
    const view = frame.contentWindow as (Window & typeof globalThis) | null;
    const result: Array<unknown> = [
      log,
      Reflect.get(view ?? {}, "declared"),
      view?.Array === Array,
      view?.document === frame.contentDocument,
      view?.eval("declared + lexical"),
      view?.eval("this === window"),
      [] instanceof (view?.Array ?? Array),
      Object.getPrototypeOf(view?.eval("[]")) === Array.prototype,
      Array.isArray(view?.eval("[]")),
      document.currentScript,
      frame.contentDocument?.currentScript,
    ];
    frame.remove();
    return result;
  });
});

it("runs a script that the parent inserts into a frame in the frame's realm", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const content = frame.contentDocument;
    const script = content?.createElement("script");
    if (content == null || script == null) return "no document";
    script.textContent =
      "var inserted = typeof document.body; window.seen = [Object.is(Object, parent.Object), document === parent.document, location.href];";
    content.body.append(script);
    const view = frame.contentWindow;
    const result: Array<unknown> = [
      Reflect.get(view ?? {}, "inserted"),
      Reflect.get(view ?? {}, "seen"),
      Reflect.has(globalThis, "inserted"),
    ];
    frame.remove();
    return result;
  });
});

it("compiles inline handlers in the frame's realm and scope", async () => {
  await compare(async () => {
    const log: Array<unknown> = [];
    Reflect.set(globalThis, "frameLog", log);
    const frame = document.createElement("iframe");
    frame.srcdoc = [
      "<!doctype html><body onload=\"parent.frameLog.push(['body onload', this === window, typeof event])\">",
      "<script>var secret = 'frame'; addEventListener('load', (event) => parent.frameLog.push(['window load', document.readyState, event.target === document, event.currentTarget === window, event.eventPhase, event.bubbles, event.composedPath().length]));</script>",
      "<form id=f><input name=field value=v><button id=go type=button onclick=\"parent.frameLog.push(['click', secret, this.id, field.value, typeof title, Object.is(Array, parent.Array)])\">Go</button></form>",
    ].join("");
    await new Promise((resolve) => {
      frame.addEventListener("load", () => {
        log.push(["iframe load"]);
        resolve(null);
      });
      document.body.append(frame);
    });
    frame.contentDocument?.getElementById("go")?.click();
    const view = frame.contentWindow;
    const result: Array<unknown> = [
      log,
      typeof Reflect.get(view ?? {}, "onload"),
      Reflect.has(globalThis, "secret"),
    ];
    frame.remove();
    return result;
  });
});

it("gives each side of a frame's messages the other side's window as their source", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    frame.srcdoc = [
      "<!doctype html><script>",
      "addEventListener('message', (event) => {",
      "event.source.postMessage(['echo', event.data, event.source === parent, event.source === top, parent.window === parent, parent.parent === parent], '*');",
      "setTimeout(() => parent.postMessage(['later'], '*'));",
      "});",
      "parent.postMessage('ready', '*');",
      "</script>",
    ].join("");
    const received: Array<unknown> = [];
    const done = new Promise((resolve) => {
      addEventListener("message", function listen(event) {
        received.push([event.data, event.source === frame.contentWindow]);
        if (received.length === 1)
          frame.contentWindow?.postMessage("ping", "*");
        else if (received.length === 3) {
          removeEventListener("message", listen);
          resolve(null);
        }
      });
    });
    document.body.append(frame);
    await done;
    frame.remove();
    return received
      .map((entry) => JSON.stringify(entry))
      .toSorted((left, right) => left.localeCompare(right));
  });
});

it("runs module scripts in the frame's realm with the frame's import map", async () => {
  await compare(async () => {
    const log: Array<unknown> = [];
    Reflect.set(globalThis, "frameLog", log);
    const frame = document.createElement("iframe");
    const lib =
      "data:text/javascript,export default [1, 2]; export const kind = 'lib';";
    frame.srcdoc = [
      `<!doctype html><script type=importmap>{"imports":{"lib":"${lib}"}}</script>`,
      "<script type=module>import list, { kind } from 'lib'; parent.frameLog.push(['module', kind, Array.isArray(list), Object.getPrototypeOf(list) === Array.prototype, Object.is(Array, parent.Array), typeof this, import.meta.url, document.currentScript]);</script>",
      "<script>parent.frameLog.push(['classic', document.readyState]); import('lib').then((m) => parent.frameLog.push(['dynamic', m.kind]));",
      "document.addEventListener('readystatechange', () => parent.frameLog.push(['readystatechange', document.readyState]));",
      "addEventListener('DOMContentLoaded', (event) => parent.frameLog.push(['DOMContentLoaded', document.readyState, event.target === document]));</script>",
      "<script type=module>parent.frameLog.push(['second module', document.readyState]);</script>",
    ].join("");
    await new Promise((resolve) => {
      frame.addEventListener("load", () => {
        log.push(["iframe load", frame.contentDocument?.readyState]);
        resolve(null);
      });
      document.body.append(frame);
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    frame.remove();
    return log;
  });
});
