import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";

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

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
});

const OPEN = {
  "a modal dialog": ["<dialog id=top>top</dialog>", "top.showModal()"],
  "a popover": ["<div id=top popover>top</div>", "top.showPopover()"],
  "a modal dialog deep in it": [
    "<section><p><dialog id=top>top</dialog></p></section>",
    "top.showModal()",
  ],
} as const;

const UNSLOT = {
  "its slot takes another name": "slot.name = 'other'",
  "it takes another slot's name": "light.slot = 'other'",
  "its slot leaves": "slot.remove()",
  "it moves into a host without a slot": "closed.moveBefore(light, null)",
  "its host gets a shadow root without a slot":
    "light.firstElementChild.before(late); late.moveBefore(late.nextSibling, null); late.attachShadow({ mode: 'open' }).innerHTML = '<p></p>'",
} as const;

function program(
  html: string,
  open: string,
  unslot: string,
  display: string,
): string {
  return `(async () => {
    document.body.style.display = "${display}";
    document.body.innerHTML = ${JSON.stringify(`<div id=host><div id=light>${html}</div></div><div id=closed></div><div id=hidden style="display: none"></div>`)};
    const [host, light, top, closed, hidden] = ["host", "light", "top", "closed", "hidden"].map((id) => document.querySelector("#" + id));
    const late = document.createElement("div");
    host.attachShadow({ mode: "open" }).innerHTML = "<div><slot></slot></div>";
    closed.attachShadow({ mode: "open" }).innerHTML = "<p></p>";
    const slot = host.shadowRoot.querySelector("slot");
    const measure = () => [host, light, top].map((element) => {
      const { width, height } = element.getBoundingClientRect();
      return [width > 0, height > 0, element.isConnected, element.matches(":modal, :popover-open")].join(" ");
    });
    ${open};
    const lines = [measure()];
    globalThis.draw?.();
    ${unslot};
    lines.push(measure());
    globalThis.draw?.();
    document.body.append("later");
    lines.push(measure(), document.elementFromPoint(195, 420)?.id ?? null);
    host.moveBefore(light, null);
    slot.name = "";
    light.slot = "";
    host.shadowRoot.append(slot);
    lines.push(measure());
    return JSON.stringify(lines);
  })()`;
}

const CASES = ["block", "inline-block"].flatMap((display) =>
  Object.entries(OPEN).map(
    ([name, [html, open]]) => [name, display, html, open] as const,
  ),
);

async function compare(source: string): Promise<void> {
  await page.goto(URL_);
  const expected = JSON.parse(String(await page.evaluate(source))) as unknown;
  const app = launch(() => {}, { url: URL_ });
  Reflect.set(globalThis, "draw", () => {
    app.settle();
    app.a11y();
  });
  try {
    expect(JSON.parse(String(await evaluate(source)))).toEqual(expected);
    app.settle();
  } finally {
    Reflect.deleteProperty(globalThis, "draw");
    await app.destroy();
  }
}

describe.for(CASES)(
  "%s in slotted content, in a body that is %s",
  ([, display, html, open]) => {
    it.for(Object.entries(UNSLOT))(
      "isn't drawn as in Chromium once %s",
      async ([, unslot]) => compare(program(html, open, unslot, display)),
    );
  },
);

it("a slot shows the slot that showed it", async () =>
  compare(`(async () => {
    document.body.innerHTML = "<div id=outer></div>";
    const outer = document.querySelector("#outer");
    outer.attachShadow({ mode: "open" }).innerHTML = "<div><slot>one</slot></div><p><slot name=other></slot></p>";
    const inner = outer.shadowRoot.querySelector("div");
    const first = inner.querySelector("slot");
    inner.attachShadow({ mode: "open" }).innerHTML = "<slot>two</slot>";
    const second = inner.shadowRoot.querySelector("slot");
    const lines = [];
    const measure = () => {
      globalThis.draw?.();
      const range = document.createRange();
      lines.push([outer.offsetHeight > 0, inner.offsetHeight > 0, ...[first, second].map((slot) => {
        range.selectNodeContents(slot);
        return range.getBoundingClientRect().width > 0;
      }), first.assignedNodes().length, second.assignedNodes().length]);
    };
    measure();
    outer.append(second);
    measure();
    outer.shadowRoot.append(first);
    measure();
    inner.shadowRoot.append(second);
    inner.append(first);
    measure();
    return JSON.stringify(lines);
  })()`));

it.for([
  "<b><dialog>top</dialog></b>",
  "<b><i style='display: contents'><dialog>top</dialog></i></b>",
  "<ruby><dialog>top</dialog><rt>note</rt></ruby>",
])("a modal dialog leaves inline content for good: %s", async (html) =>
  compare(`(async () => {
    document.body.innerHTML = ${JSON.stringify(`<div id=box>text ${html}</div>`)};
    const box = document.querySelector("#box");
    const dialog = document.querySelector("dialog");
    const lines = [];
    const measure = () => {
      globalThis.draw?.();
      lines.push([box.offsetHeight > 0, dialog.offsetWidth > 0, ...[...document.querySelectorAll("iframe")].map((frame) => [frame.offsetWidth, frame.offsetHeight])]);
    };
    dialog.showModal();
    measure();
    document.createElement("ul").append(dialog);
    measure();
    for (let count = 0; count < 3; count += 1) {
      document.body.append(document.createElement("iframe"));
      measure();
    }
    return JSON.stringify(lines);
  })()`),
);
