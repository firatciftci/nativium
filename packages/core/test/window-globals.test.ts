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
