import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

type Scenario = () => Promise<unknown>;

function withVmGlobalThis(expected: unknown): unknown {
  const [log, ...rest] = expected as [Array<Array<unknown>>, ...Array<unknown>];
  const [first, ...others] = log;
  return [[(first ?? []).with(8, false), ...others], ...rest.with(4, false)];
}

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.setContent("<!doctype html><html><body></body></html>");

afterAll(async () => {
  await browser.close();
});

async function compare(
  scenario: Scenario,
  inNodeVm: (expected: unknown) => unknown = (expected) => expected,
): Promise<void> {
  const expected = inNodeVm(await page.evaluate(scenario));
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
  }, withVmGlobalThis);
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
      "(async () => { await null; await new Promise((resolve) => setTimeout(resolve)); parent.postMessage(['after await'], '*'); })();",
      "Promise.resolve().then(() => parent.postMessage(['then'], '*'));",
      "</script>",
    ].join("");
    const received: Array<unknown> = [];
    const done = new Promise((resolve) => {
      addEventListener("message", function listen(event) {
        received.push([event.data, event.source === frame.contentWindow]);
        if (event.data === "ready")
          frame.contentWindow?.postMessage("ping", "*");
        else if (received.length === 5) {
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

it("gives each frame document its own Selection", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    frame.srcdoc =
      "<!doctype html><p id=p>frame text</p><input id=i value=hello>";
    await new Promise((resolve) => {
      frame.addEventListener("load", resolve, { once: true });
      document.body.append(frame);
    });
    const view = frame.contentWindow;
    const content = frame.contentDocument;
    const paragraph = content?.getElementById("p");
    const input = content?.getElementById("i") as HTMLInputElement | null;
    const main = getSelection();
    const own = view?.getSelection();
    if (
      view == null ||
      content == null ||
      paragraph == null ||
      input == null ||
      main == null ||
      own == null
    )
      return "missing";
    const text = paragraph.firstChild ?? paragraph;
    const result: Record<string, Array<unknown>> = {
      steps: [
        own === main,
        own === content.getSelection(),
        Object.prototype.toString.call(own),
        own.type,
        own.rangeCount,
      ],
    };
    const events: Array<unknown> = [];
    document.addEventListener("selectionchange", (event) => {
      events.push(["main", event.target === document]);
    });
    content.addEventListener("selectionchange", (event) => {
      events.push(["frame", event.target === content]);
    });
    main.removeAllRanges();
    own.selectAllChildren(paragraph);
    result.steps?.push(
      own.toString(),
      own.rangeCount,
      main.rangeCount,
      main.toString(),
      own.anchorNode === paragraph,
    );
    const outside = document.createRange();
    outside.selectNodeContents(document.body);
    own.removeAllRanges();
    own.addRange(outside);
    result.steps?.push(own.rangeCount);
    const inside = content.createRange();
    inside.selectNodeContents(paragraph);
    main.addRange(inside);
    result.steps?.push(main.rangeCount);
    own.collapse(document.body, 0);
    main.collapse(paragraph, 0);
    result.steps?.push(own.rangeCount, main.rangeCount);
    own.setBaseAndExtent(text, 0, text, 5);
    result.steps?.push(own.toString(), own.direction);
    own.extend(document.body, 0);
    result.steps?.push(own.toString());
    own.extend(text, 2);
    result.steps?.push(own.toString());
    own.selectAllChildren(document.body);
    result.steps?.push(
      own.toString(),
      own.containsNode(document.body, true),
      own.containsNode(paragraph, true),
    );
    own.setPosition(document.body, 0);
    result.steps?.push(own.rangeCount, own.type);
    own.setBaseAndExtent(document.body, 0, paragraph, 0);
    result.steps?.push(own.rangeCount, own.type, String(own));
    await new Promise((resolve) => setTimeout(resolve, 50));
    result.events = events.splice(0);
    input.focus();
    input.setSelectionRange(1, 3);
    result.focused = [
      own.type,
      own.rangeCount,
      String(own),
      own.anchorNode === content.body,
      own.anchorOffset,
      main.type,
      String(main),
    ];
    await new Promise((resolve) => setTimeout(resolve, 50));
    result.focusEvents = events.splice(0);
    input.blur();
    frame.srcdoc = "<p>two</p>";
    await new Promise((resolve) => {
      frame.addEventListener("load", resolve, { once: true });
    });
    const next = frame.contentWindow?.getSelection();
    result.replaced = [
      next === own,
      next?.rangeCount,
      next === frame.contentDocument?.getSelection(),
    ];
    frame.remove();
    result.removed = [view.getSelection()];
    const blank = document.createElement("iframe");
    document.body.append(blank);
    const empty = blank.contentWindow?.getSelection();
    result.blank = [
      empty === main,
      empty?.type,
      blank.contentDocument?.getSelection() === empty,
    ];
    blank.remove();
    return result;
  });
});

it("gives the frame realm's built-ins the runtime's fixes", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    frame.srcdoc =
      '<!doctype html><button id=b onclick="return  1 +\n 2">b</button>';
    await new Promise((resolve) => {
      frame.addEventListener("load", resolve, { once: true });
      document.body.append(frame);
    });
    const view = frame.contentWindow as (Window & typeof globalThis) | null;
    const button = frame.contentDocument?.getElementById("b");
    if (view == null || button == null) return "missing";
    const toString: unknown = Reflect.get(view.Function.prototype, "toString");
    const result: Array<unknown> = [
      String(button.onclick),
      view.eval("String(document.getElementById('b').onclick)"),
      String(toString),
      Object.getPrototypeOf(toString) === view.Function.prototype,
      toString === Reflect.get(Function.prototype, "toString"),
      String(view.Function),
      view.Function.length,
      view.eval(
        "(() => { try { Function('a b'); return 'none'; } catch (error) { return error.constructor === SyntaxError; } })()",
      ),
      view.eval(
        "Object.getPrototypeOf(Object.getPrototypeOf(function* () {}).constructor) === Function",
      ),
      view.eval(
        "Function('return 1')() + Function.prototype.constructor.length",
      ),
    ];
    frame.remove();
    return result;
  });
});

it("gives each frame window its own Window, named properties, and child frames", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    frame.name = "outer";
    frame.srcdoc =
      "<!doctype html><div id=box></div><iframe name=inner srcdoc='<!doctype html><p id=deep>'></iframe>";
    await new Promise((resolve) => {
      frame.addEventListener("load", resolve, { once: true });
      document.body.append(frame);
    });
    const view = frame.contentWindow as (Window & typeof globalThis) | null;
    const box = frame.contentDocument?.getElementById("box");
    if (view == null || box == null) return "missing";
    const inner = view.eval(
      "new Promise((resolve) => document.querySelector('iframe').contentDocument.readyState === 'complete' ? resolve() : document.querySelector('iframe').addEventListener('load', resolve))",
    ) as Promise<void>;
    await inner;
    const result: Array<unknown> = [
      view.eval(
        "[Object.prototype.toString.call(window), String(window), Object.getPrototypeOf(window) === Window.prototype, window instanceof Window, window instanceof parent.Window, Window === parent.Window, Object.prototype.toString.call(Object.getPrototypeOf(Window.prototype)), Object.getPrototypeOf(Object.getPrototypeOf(Window.prototype)) === EventTarget.prototype, Object.getPrototypeOf(Window) === EventTarget, Window.TEMPORARY, box === document.getElementById('box'), Object.hasOwn(window, 'box'), typeof parent.box, frames.length, length, inner === frames[0], inner === window[0], inner.deep === inner.document.getElementById('deep'), inner.parent === window, inner.top === top, typeof addEventListener]",
      ),
      Reflect.get(view, "box") === box,
      view.length,
      Object.keys(view).includes("0"),
      Reflect.get(globalThis, "outer") === view,
      typeof Reflect.get(globalThis, "inner"),
    ];
    frame.remove();
    return JSON.stringify(result);
  });
});

it("checks the options of import() in a classic script as Chromium does", async () => {
  await compare(async () => {
    const script = document.createElement("script");
    script.textContent = [
      "window.importResults = Promise.all(",
      "  [undefined, null, 1, { with: null }, { with: 1 }, { with: { type: 1 } }, { with: {} }].map((options) =>",
      "    import('data:text/javascript,export default 1', options).then(",
      "      (module) => module.default,",
      "      (error) => error.constructor.name + ': ' + error.message,",
      "    ),",
      "  ),",
      ");",
    ].join("\n");
    document.body.append(script);
    script.remove();
    const results: unknown = await Reflect.get(globalThis, "importResults");
    return results;
  });
});
