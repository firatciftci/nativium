import { render } from "@nativium/svelte/headless";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { restoreFormState, saveFormState } from "#dom/form-state";
import { installWindow } from "#dom/window";
import { deserialize, serialize } from "#web/clone";
import Counter from "./fixtures/Counter.svelte";

function build(): void {
  if (customElements.get("x-face") == null) {
    const log: Array<unknown> = [];
    Reflect.set(globalThis, "faceLog", log);
    customElements.define(
      "x-face",
      class extends HTMLElement {
        static formAssociated = true;
        internals = this.attachInternals();
        formStateRestoreCallback(state: unknown, mode: string): void {
          log.push([this.id, state, mode]);
        }
      },
    );
  }
  document.querySelector("#root")?.remove();
  const root = document.createElement("div");
  root.id = "root";
  root.innerHTML = `<form id="f1">
  <input name="a" id="a"><input type="checkbox" name="c" id="c">
  <input type="radio" name="r" value="1" id="r1" checked><input type="radio" name="r" value="2" id="r2">
  <select name="s" id="s"><option>x</option><option>y</option><option>z</option></select>
  <select name="m" id="m" multiple><option>x</option><option>y</option><option>z</option></select>
  <textarea name="t" id="t"></textarea><input type="password" name="p" id="p">
  <input type="hidden" name="h" id="h" value="h0">
  <input name="o" id="o" autocomplete="off"><input name="d" id="d" disabled>
  <input name="ro" id="ro" readonly><input type="number" name="num" id="num">
  <input name="dv" id="dv" value="default">
  <x-face id="f" name="f"></x-face><x-face id="g" name="g"></x-face><x-face id="n" name="n"></x-face>
</form>
<form id="f2" autocomplete="off"><input name="a" id="f2a"><x-face id="off" name="off"></x-face></form>
<form id="f3" action="/send?session=1"><input name="a" id="f3a"></form>
<input name="a" id="sa"><input name="n2" id="n2" form="f1">
<input name="dup" id="dup0"><input name="dup" id="dup1">`;
  document.body.append(root);
}

function edit(): void {
  const root = document;
  const input = (id: string): HTMLInputElement =>
    root.querySelector<HTMLInputElement>(`#${id}`)!;
  for (const id of [
    "a",
    "t",
    "p",
    "h",
    "o",
    "d",
    "ro",
    "f2a",
    "f3a",
    "sa",
    "n2",
  ])
    input(id).value = id.toUpperCase();
  input("dup0").value = "D0";
  input("dup1").value = "D1";
  input("num").value = "5";
  input("c").checked = true;
  input("r2").checked = true;
  const select = (id: string): HTMLSelectElement =>
    root.querySelector<HTMLSelectElement>(`#${id}`)!;
  select("s").value = "z";
  for (const option of select("m").options)
    option.selected = option.text !== "y";
  const internals = (id: string): ElementInternals =>
    Reflect.get(input(id), "internals") as ElementInternals;
  internals("f").setFormValue("fv", "fs");
  internals("g").setFormValue("gv");
  internals("off").setFormValue("ov", "os");
}

function snapshot(): unknown {
  const controls = [
    ...document.querySelectorAll<HTMLInputElement>("input, textarea"),
  ].map((control) => [
    control.id,
    control.type === "checkbox" || control.type === "radio"
      ? control.checked
      : control.value,
  ]);
  const selects = [...document.querySelectorAll("select")].map((select) => [
    select.id,
    [...select.selectedOptions].map((option) => option.text),
  ]);
  const form = document.querySelector<HTMLFormElement>("#f1")!;
  return {
    controls,
    selects,
    data: [...new FormData(form)].filter(([name]) =>
      ["f", "g", "n"].includes(name),
    ),
    log: Reflect.get(globalThis, "faceLog") as unknown,
  };
}

const app = render(Counter);
installWindow();

const server = createServer((_, response) => {
  response.setHeader("content-type", "text/html");
  response.setHeader("cache-control", "no-store");
  response.end(
    `<!doctype html><html><body><script>addEventListener("unload", () => {});(${build.toString()})();setTimeout(() => { globalThis.ready = true; }, 50);</script></body></html>`,
  );
}).listen(0);
const { port } = server.address() as { port: number };
const browser = await chromium.connect(inject("chromium"));

afterAll(async () => {
  await browser.close();
  server.close();
  await app.destroy();
});

it("restores form state on a back navigation like Chromium", async () => {
  const page = await browser.newPage();
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction("globalThis.ready");
  await page.evaluate(edit);
  await page.goto(`http://localhost:${port}/?other`);
  await page.waitForFunction("globalThis.ready");
  await page.goBack();
  await page.waitForFunction("globalThis.ready");
  const expected: unknown = await page.evaluate(snapshot);
  await page.close();

  build();
  edit();
  const saved = deserialize(serialize(saveFormState())) as ReturnType<
    typeof saveFormState
  >;
  build();
  restoreFormState(saved);
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(snapshot()).toEqual(expected);
});
