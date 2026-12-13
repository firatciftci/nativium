import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import Counter from "./fixtures/Counter.svelte";

const app = render(Counter);
installWindow();

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage();
await page.setContent("<!doctype html><html><body></body></html>");

afterAll(async () => {
  await browser.close();
  await app.destroy();
});

function named(): Record<string, unknown> {
  const root = document.createElement("div");
  root.innerHTML =
    '<canvas id="canvas"></canvas><img name="pic"><img name="pic"><div name="divname"></div><form name="f"></form><svg id="svgid"></svg><input name="inp"><div id="location"></div><div id="toString"></div><div id="Array"></div><template><div id="intemplate"></div></template><div id="later"></div><img id="x1" name="x2">';
  document.body.append(root);
  const read = (name: string): unknown => Reflect.get(globalThis, name);
  const tag = (value: unknown): string => Object.prototype.toString.call(value);
  const out: Record<string, unknown> = {
    canvas: read("canvas") === document.querySelector("#canvas"),
    has: "canvas" in globalThis,
    keys: Object.keys(globalThis).includes("canvas"),
    pic: `${tag(read("pic"))} ${(read("pic") as HTMLCollection).length}`,
    divname: read("divname"),
    form: read("f") === document.forms[0],
    svg: tag(read("svgid")),
    input: read("inp"),
    location: read("location") === document.location,
    toString: typeof read("toString"),
    array: read("Array") === Array,
    template: read("intemplate"),
    x1: tag(read("x1")),
    x2: tag(read("x2")),
  };
  document.querySelector("#later")?.remove();
  out.removed = read("later");
  const fresh = document.createElement("div");
  fresh.id = "fresh";
  root.append(fresh);
  out.fresh = read("fresh") === fresh;
  fresh.id = "renamed";
  out.renamedOld = read("fresh");
  out.renamedNew = read("renamed") === fresh;
  Reflect.set(globalThis, "canvas", 5);
  out.assigned = read("canvas");
  out.assignedOwn = Object.hasOwn(globalThis, "canvas");
  Reflect.deleteProperty(globalThis, "canvas");
  root.remove();
  out.gone = read("canvas");
  return out;
}

async function messages(): Promise<Record<string, unknown>> {
  const got: Array<unknown> = [];
  const listener = (event: MessageEvent): void => {
    got.push([
      event.data instanceof ArrayBuffer ? event.data.byteLength : event.data,
      event.origin === location.origin,
      Object.is(event.source, globalThis),
      event.isTrusted,
      event.ports.length,
      event.cancelable,
      event.bubbles,
    ]);
  };
  addEventListener("message", listener);
  const order: Array<string> = [];
  const onOrder = (): void => {
    order.push("message");
  };
  addEventListener("message", onOrder, { once: true });
  queueMicrotask(() => {
    order.push("microtask");
  });
  postMessage("zero", "*");
  order.push("sync");
  postMessage({ a: 1 }, "/");
  postMessage("options", { targetOrigin: "*" });
  postMessage("default");
  postMessage("elsewhere", "https://example.com");
  postMessage("port", "*", [new MessageChannel().port1]);
  const buffer = new ArrayBuffer(8);
  postMessage(buffer, { transfer: [buffer] });
  const errors: Array<string> = [];
  for (const args of [[], [1, "nope"], [(): void => {}, "*"]])
    try {
      Reflect.apply(postMessage, globalThis, args);
    } catch (error) {
      errors.push(String(error));
    }
  await new Promise((resolve) => setTimeout(resolve, 50));
  removeEventListener("message", listener);
  return {
    got,
    order,
    errors,
    detached: buffer.byteLength,
    length: postMessage.length,
    name: postMessage.name,
  };
}

it("resolves named properties on Window like Chromium", async () => {
  expect(named()).toEqual(await page.evaluate(named));
});

it("posts messages to its own window like Chromium", async () => {
  expect(await messages()).toEqual(await page.evaluate(messages));
});

type Evaluate = (source: string) => unknown;

function shape(): Record<string, unknown> {
  const root = document.createElement("div");
  root.innerHTML =
    '<div id="foo"></div><iframe name="fr"></iframe><div id="addEventListener"></div><div id="Window"></div><div id="constructor"></div><div id="TEMPORARY"></div><div id="dispatchEvent"></div>';
  document.body.append(root);
  const tag = (value: unknown): string => Object.prototype.toString.call(value);
  const attempt = (run: () => unknown): Array<string> => {
    try {
      return ["ok", String(run())];
    } catch (error) {
      return error instanceof Error ? [error.name, error.message] : ["?"];
    }
  };
  const properties = Object.getPrototypeOf(Window.prototype) as object;
  const keys = (value: object): Array<string> =>
    Reflect.ownKeys(value)
      .map(String)
      .toSorted((left, right) => left.localeCompare(right));
  const foo = document.querySelector("#foo");
  const read = (name: string): unknown => Reflect.get(globalThis, name);
  const described = Object.getOwnPropertyDescriptor(properties, "foo");
  const out: Record<string, unknown> = {
    tag: tag(globalThis),
    string: String(globalThis),
    chain: [
      Object.getPrototypeOf(globalThis) === Window.prototype,
      tag(properties),
      Object.getPrototypeOf(properties) === EventTarget.prototype,
    ],
    prototypeKeys: keys(Window.prototype),
    interfaceKeys: keys(Window),
    propertiesKeys: keys(properties),
    isExtensible: Object.isExtensible(properties),
    instances: [
      globalThis instanceof Window,
      globalThis instanceof EventTarget,
    ],
    listeners: [
      Object.hasOwn(globalThis, "addEventListener"),
      read("addEventListener") ===
        Reflect.get(EventTarget.prototype, "addEventListener"),
      typeof read("addEventListener"),
      typeof read("dispatchEvent"),
    ],
    constructor: read("constructor") === Window,
    interface: [
      Window.name,
      Window.length,
      Object.getPrototypeOf(Window) === EventTarget,
      Reflect.get(Window, "TEMPORARY"),
      Reflect.get(Window.prototype, "PERSISTENT"),
    ],
    call: attempt(() => Reflect.apply(Window, undefined, [])),
    construct: attempt(() => Reflect.construct(Window, [])),
    sameParent: Reflect.setPrototypeOf(globalThis, Window.prototype),
    propertiesParent: Reflect.setPrototypeOf(properties, {}),
    propertiesSameParent: Reflect.setPrototypeOf(
      properties,
      EventTarget.prototype,
    ),
    define: attempt(() =>
      Object.defineProperty(properties, "zz", { value: 1 }),
    ),
    assignNamed: attempt(() => {
      const assign = (Reflect.get(globalThis, "eval") as Evaluate)(
        '"use strict"; (function (target) { target.foo = 1; })',
      ) as (target: object) => void;
      assign(properties);
    }),
    deleteNamed: Reflect.deleteProperty(properties, "foo"),
    preventExtensions: Reflect.preventExtensions(properties),
    descriptor:
      described == null
        ? null
        : [
            described.value === foo,
            described.writable,
            described.enumerable,
            described.configurable,
          ],
    has: [
      "foo" in globalThis,
      Object.hasOwn(globalThis, "foo"),
      "foo" in properties,
      Object.hasOwn(properties, "foo"),
      Object.getOwnPropertyNames(globalThis).includes("foo"),
    ],
    hidden: ["addEventListener", "constructor", "dispatchEvent"].map(
      (name) => Object.getOwnPropertyDescriptor(properties, name) == null,
    ),
    shown: ["Window", "TEMPORARY"].map(
      (name) =>
        Object.getOwnPropertyDescriptor(properties, name)?.value instanceof
        Element,
    ),
    reads: [read("Window") === Window, typeof read("TEMPORARY")],
    frame: read("fr") === root.querySelector("iframe")?.contentWindow,
    missing: Object.getOwnPropertyDescriptor(properties, "nope") == null,
    unresolved: attempt(() =>
      (Reflect.get(globalThis, "eval") as Evaluate)("nopeName"),
    ),
    resolved: attempt(
      () => (Reflect.get(globalThis, "eval") as Evaluate)("foo") === foo,
    ),
    toString: attempt(() => String(properties)),
  };
  Reflect.set(globalThis, "foo", 1);
  out.assigned = [read("foo"), Object.hasOwn(globalThis, "foo")];
  Reflect.deleteProperty(globalThis, "foo");
  out.deleted = read("foo") === foo;
  root.remove();
  out.gone = [typeof read("foo"), "foo" in globalThis];
  return out;
}

it("puts named properties on WindowProperties in the prototype chain like Chromium", async () => {
  expect(shape()).toEqual(await page.evaluate(shape));
});

function listenOnWindow(): Array<unknown> {
  const seen: Array<string> = [];
  const listener = (event: Event): void => {
    seen.push(
      `${event.type} ${event.currentTarget === globalThis} ${event.target === globalThis}`,
    );
  };
  const method = (name: string): ((...args: Array<unknown>) => unknown) =>
    Reflect.get(EventTarget.prototype, name) as (
      ...args: Array<unknown>
    ) => unknown;
  Reflect.apply(method("addEventListener"), undefined, ["custom", listener]);
  Reflect.apply(method("addEventListener"), globalThis, ["other", listener]);
  dispatchEvent(new Event("custom"));
  Reflect.apply(method("dispatchEvent"), globalThis, [new Event("other")]);
  Reflect.apply(method("removeEventListener"), undefined, ["custom", listener]);
  removeEventListener("other", listener);
  dispatchEvent(new Event("custom"));
  dispatchEvent(new Event("other"));
  return seen;
}

it("adds listeners to the window through EventTarget.prototype like Chromium", async () => {
  expect(listenOnWindow()).toEqual(await page.evaluate(listenOnWindow));
});

function originProbe(): unknown {
  const shape = (target: object): unknown => {
    const descriptor = Object.getOwnPropertyDescriptor(target, "origin");
    if (descriptor == null) return null;
    return [
      descriptor.get?.name,
      descriptor.get?.length,
      descriptor.set?.name,
      descriptor.set?.length,
      descriptor.enumerable,
      descriptor.configurable,
    ];
  };
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const inner = frame.contentWindow as Window & { origin: string };
  const out: Record<string, unknown> = {
    window: shape(globalThis),
    prototype: shape(Window.prototype),
    frame: shape(inner),
    isString: typeof origin === "string",
  };
  inner.origin = "replaced";
  out.frameAfter = [
    inner.origin,
    Object.keys(Object.getOwnPropertyDescriptor(inner, "origin") ?? {}),
  ];
  frame.remove();
  return out;
}

it("gives window and frame windows a replaceable origin accessor like Chromium", async () => {
  expect(originProbe()).toEqual(await page.evaluate(originProbe));
});
