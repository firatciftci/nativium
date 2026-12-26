import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { didHostKey } from "#renderer";
import { launch } from "@nativium/core/headless";

const { context: PHONE, meta: PHONE_META } = inject("phone");
const server = createServer((_, response) => {
  response.writeHead(200, { "content-type": "text/html" });
  response.end(
    `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
  );
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
const browser = await chromium.connect(inject("chromium"));
const context = await browser.newContext(PHONE);
const page = await context.newPage();

afterAll(async () => {
  await browser.close();
  await new Promise((resolve) => {
    server.close(resolve);
  });
});

function lookup(): Array<unknown> {
  const out: Array<unknown> = [];
  const log = (label: string): void => {
    const { body, head } = document as {
      body: HTMLElement | null;
      head: HTMLElement | null;
    };
    out.push([
      label,
      body === null ? null : `${body.tagName}#${body.id}`,
      head === null ? null : `${head.tagName}#${head.id}`,
      document.activeElement === null
        ? null
        : `${document.activeElement.tagName}#${document.activeElement.id}`,
    ]);
  };
  const make = (tag: string, id: string): HTMLElement => {
    const element = document.createElement(tag);
    element.id = id;
    return element;
  };
  const root = document.documentElement;
  const first = document.body;
  first.id = "first";
  log("start");
  const second = make("body", "second");
  first.replaceWith(second);
  log("replaced");
  out.push([first.isConnected, second.isConnected]);
  const third = make("body", "third");
  second.after(third);
  log("added after");
  third.after(second);
  log("moved behind");
  third.remove();
  log("first removed");
  second.replaceWith(first);
  log("original again");
  const set = make("frameset", "set");
  first.before(set);
  log("frameset first");
  set.remove();
  const box = make("div", "box");
  box.append(make("body", "inner"));
  first.before(
    box,
    document.createElementNS("http://www.w3.org/2000/svg", "body"),
  );
  log("not a child, and not HTML");
  first.remove();
  log("none");
  root.append(second);
  log("appended");
  const head = make("head", "head2");
  document.head.replaceWith(head);
  log("head replaced");
  head.append(document.createElement("title"));
  document.title = "A title";
  out.push(document.title, head.getHTML());
  head.remove();
  log("no head");
  root.prepend(head);
  log("head back");
  return out;
}

function assigned(): Array<unknown> {
  const out: Array<unknown> = [];
  const root = document.documentElement;
  const assign = (label: string, value: unknown): void => {
    try {
      Reflect.set(document, "body", value);
      out.push([
        label,
        document.body.tagName,
        document.body === value,
        [...root.childNodes].map((node) => node.nodeName),
      ]);
    } catch (error) {
      const { name, message } = error as Error;
      out.push([label, name, message]);
    }
  };
  const first = document.body;
  assign("same", first);
  assign("another", document.createElement("body"));
  assign("div", document.createElement("div"));
  assign("null", null);
  assign("undefined", undefined);
  assign("string", "body");
  assign("text", document.createTextNode("body"));
  assign("svg", document.createElementNS("http://www.w3.org/2000/svg", "body"));
  const made: unknown = Reflect.apply(
    Reflect.get(document, "createElement"),
    document,
    ["frameset"],
  );
  assign("frameset", made);
  assign("first", first);
  const parsed = new DOMParser().parseFromString("<p>p</p>", "text/html");
  const theirs = parsed.body;
  assign("another document's", theirs);
  out.push(theirs.ownerDocument === document, parsed.body);
  document.body.remove();
  document.head.after(document.createElement("p"));
  assign("without one", first);
  Reflect.set(parsed, "body", parsed.createElement("body"));
  out.push(parsed.documentElement.outerHTML);
  const empty = document.implementation.createDocument(null, null);
  try {
    Reflect.set(empty, "body", document.createElement("body"));
    out.push(empty.childNodes.length);
  } catch (error) {
    out.push([(error as Error).name, (error as Error).message]);
  }
  return out;
}

function nothing(): Array<unknown> {
  const out: Array<unknown> = [];
  const input = document.createElement("input");
  document.body.append(input);
  input.focus();
  document.body.remove();
  const active = document.activeElement;
  out.push(
    document.body,
    active === null ? null : active.tagName,
    Reflect.get(document, "bgColor"),
    document.hasFocus(),
    getComputedStyle(document.documentElement).display,
    document.documentElement.scrollHeight > 0,
  );
  Reflect.set(document, "bgColor", "red");
  out.push(Reflect.get(document, "bgColor"));
  const text = document.createElement("p");
  text.textContent = "beside no body";
  document.documentElement.append(text);
  out.push(text.getBoundingClientRect().height > 0);
  getSelection()?.selectAllChildren(text);
  out.push(String(getSelection()));
  document.documentElement.append(document.createElement("body"));
  out.push(document.body.tagName);
  return out;
}

async function scrolled(): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  const make = (height: number, overflow = ""): HTMLElement => {
    const body = document.createElement("body");
    body.style.margin = "0";
    body.style.overflow = overflow;
    const box = document.createElement("div");
    box.style.height = `${height}px`;
    body.append(box);
    return body;
  };
  const frame = async (): Promise<void> => {
    await new Promise((resolve) => {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    });
  };
  const log = (label: string): void => {
    const root = document.documentElement;
    out.push([label, scrollY, root.scrollTop, root.scrollHeight]);
  };
  document.body = make(3000);
  scrollTo(0, 500);
  log("tall");
  document.body.replaceWith(make(2500));
  log("another tall one");
  await frame();
  log("a frame later");
  document.body = make(100);
  log("short");
  await frame();
  log("short, a frame later");
  const clipped = make(3000, "hidden auto");
  const bar = document.createElement("div");
  bar.style.position = "sticky";
  bar.style.top = "0";
  bar.style.height = "10px";
  clipped.prepend(bar);
  document.body = clipped;
  scrollTo(0, 700);
  log("its overflow goes to the page");
  out.push(bar.getBoundingClientRect().top);
  const other = make(1000, "auto");
  other.style.height = "200px";
  clipped.after(other);
  other.scrollTop = 40;
  out.push([other.clientHeight, other.scrollHeight, other.scrollTop]);
  scrollTo(0, 0);
  return out;
}

function handlers(): Array<unknown> {
  const out: Array<unknown> = [];
  Reflect.set(globalThis, "bodyLog", out);
  const make = (name: string): HTMLElement => {
    const body = document.createElement("body");
    body.setAttribute("onhashchange", `bodyLog.push("${name} hashchange")`);
    body.setAttribute("onclick", `bodyLog.push("${name} click")`);
    body.append(document.createElement("button"));
    return body;
  };
  const fire = (): void => {
    dispatchEvent(new Event("hashchange"));
    document
      .querySelector("button")
      ?.dispatchEvent(new Event("click", { bubbles: true }));
    out.push(typeof globalThis.onhashchange);
  };
  const first = make("first");
  document.body = first;
  fire();
  const second = make("second");
  document.body = second;
  fire();
  document.body = first;
  fire();
  Reflect.set(document.body, "onhashchange", () => out.push("property"));
  fire();
  document.body.removeAttribute("onhashchange");
  fire();
  for (const type of ["touchstart", "touchmove", "wheel"]) {
    const isPrevented = (target: Element): boolean => {
      const event = new Event(type, { cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const stop = (event: Event): void => {
      event.preventDefault();
    };
    const detached = document.createElement("body");
    detached.addEventListener(type, stop);
    const before = document.body;
    document.body = detached;
    const isAfter = isPrevented(detached);
    detached.removeEventListener(type, stop);
    detached.addEventListener(type, stop);
    before.addEventListener(type, stop);
    out.push([type, isAfter, isPrevented(detached), isPrevented(before)]);
  }
  Reflect.deleteProperty(globalThis, "bodyLog");
  return out;
}

function focused(): Array<unknown> {
  const out: Array<unknown> = [];
  const input = document.createElement("input");
  for (const type of ["blur", "focusout", "change"])
    input.addEventListener(type, () => out.push(type));
  document.body.append(input);
  input.focus();
  out.push(document.activeElement === input);
  const next = document.createElement("body");
  const field = document.createElement("input");
  next.append(field);
  document.body.replaceWith(next);
  out.push(document.activeElement === next);
  field.focus();
  out.push(document.activeElement === field, field.matches(":focus"));
  field.blur();
  out.push(document.activeElement === next);
  const kept = document.createElement("body");
  field.focus();
  kept.append(field);
  document.body = kept;
  out.push(document.activeElement === kept);
  return out;
}

async function observed(): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  const observer = new MutationObserver((records) => {
    for (const { type, addedNodes, removedNodes, target } of records)
      out.push([
        type,
        target.nodeName,
        [...addedNodes].map((node) => node.nodeName),
        [...removedNodes].map((node) => node.nodeName),
      ]);
  });
  observer.observe(document.documentElement, { childList: true });
  const first = document.body;
  document.body = document.createElement("body");
  document.body.replaceWith(first);
  first.remove();
  document.body = first;
  await Promise.resolve();
  observer.disconnect();
  const range = document.createRange();
  range.selectNodeContents(document.body);
  document.body = document.createElement("body");
  out.push(
    range.startContainer.nodeName,
    range.commonAncestorContainer.nodeName,
  );
  return out;
}

const cases: Record<string, () => unknown> = {
  "looks up the body and the head on every read": lookup,
  "assigns document.body": assigned,
  "has a document without a body": nothing,
  "keeps the page's scrolling with a new body": scrolled,
  "runs a new body's handlers": handlers,
  "moves focus to the new body": focused,
  "reports a replaced body to observers and ranges": observed,
};

for (const [name, run] of Object.entries(cases))
  it(`${name}, as Chromium does`, async () => {
    await page.goto(url);
    const expected = await page.evaluate(run as () => Array<unknown>);
    for (const _ of [1, 2]) {
      const app = launch(() => {}, { url });
      try {
        expect(await run()).toEqual(expected);
      } finally {
        await app.destroy();
      }
    }
  });

it("sends keys to the new body, and starts the next page with the first one", async () => {
  const keys: Array<string> = [];
  const app = launch(() => {}, { url });
  const { body } = document;
  try {
    const next = document.createElement("body");
    next.addEventListener("keydown", (event) => keys.push(event.key));
    document.body = next;
    didHostKey("KeyA", "a", true);
    expect(keys).toEqual(["a"]);
  } finally {
    await app.destroy();
  }
  const again = launch(() => {}, { url });
  try {
    expect(document.body).toBe(body);
    expect(document.documentElement.childNodes).toHaveLength(2);
  } finally {
    await again.destroy();
  }
});
