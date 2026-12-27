import "./setup.ts";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { nodeIdOf } from "@nativium/core/internal/headless";
import { afterEach, expect, it } from "vitest";
import "@nativium/ui/select";

const apps: Array<Headless> = [];
const log: Array<string> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
  log.length = 0;
});

function open(): Headless {
  const app = launch((body) => {
    body.innerHTML = `<form class="form">
<button type="button" id="city">City</button>
<nv-select for="city" name="city" required>
  <optgroup label="Cities">
    <option value="paris">Paris</option>
    <option value="rome" selected>Rome</option>
    <option value="oslo" disabled>Oslo</option>
  </optgroup>
</nv-select>
<button type="button" id="toppings">Toppings</button>
<nv-select for="toppings" name="toppings" multiple>
  <option>Nuts</option>
  <option>Honey</option>
</nv-select>
</form>`;
    const form = body.querySelector("form");
    for (const type of ["input", "change"])
      form?.addEventListener(type, (event) => {
        const target = event.target as HTMLElementTagNameMap["nv-select"];
        log.push(`${type}:${target.values.join("+")}`);
      });
  });
  apps.push(app);
  return app;
}

function selectOf(
  app: Headless,
  name: string,
): HTMLElementTagNameMap["nv-select"] {
  return app.find(
    (element) =>
      element.localName === "nv-select" &&
      element.getAttribute("name") === name,
  ) as HTMLElementTagNameMap["nv-select"];
}

it("presents one value as a native radio menu anchored to its trigger", () => {
  const app = open();
  const trigger = app.find((element) => element.id === "city");
  const select = selectOf(app, "city");
  expect(select.value).toBe("rome");
  expect(trigger.getAttribute("aria-haspopup")).toBe("listbox");
  app.tap(trigger);
  const [menu] = app.surfaces();
  expect(menu?.name).toBe("menu");
  expect(menu?.props).toMatchObject({
    mode: "select",
    anchor: nodeIdOf(trigger),
  });
  expect(menu?.items).toMatchObject([
    {
      kind: "section",
      title: "Cities",
      children: [
        { kind: "radio", title: "Paris", checked: false },
        { kind: "radio", title: "Rome", checked: true },
        { kind: "radio", title: "Oslo", disabled: true },
      ],
    },
  ]);
  app.select("Paris");
  expect(select.value).toBe("paris");
  expect(log).toEqual(["input:paris", "change:paris"]);
  expect(app.surfaces()).toEqual([]);
  const form = app.find(
    (element) => element.localName === "form",
  ) as HTMLFormElement;
  expect(new FormData(form).get("city")).toBe("paris");
  app.tap(trigger);
  app.select("Paris");
  expect(log).toHaveLength(2);
});

it("reads null as no value", () => {
  const app = open();
  const city = selectOf(app, "city");
  city.value = null;
  expect([city.value, city.checkValidity()]).toEqual(["", false]);
  const toppings = selectOf(app, "toppings");
  toppings.values = ["Nuts", "Honey"];
  expect(toppings.values).toEqual(["Nuts", "Honey"]);
  toppings.values = null;
  expect(toppings.values).toEqual([]);
});

it("toggles several values as native checkbox items and stays open", () => {
  const app = open();
  const select = selectOf(app, "toppings");
  app.tap(app.find((element) => element.id === "toppings"));
  app.select("Nuts");
  app.select("Honey");
  expect(app.surfaces()[0]?.items).toMatchObject([
    { kind: "checkbox", title: "Nuts", checked: true },
    { kind: "checkbox", title: "Honey", checked: true },
  ]);
  app.select("Nuts");
  expect(select.values).toEqual(["Honey"]);
  const form = app.find(
    (element) => element.localName === "form",
  ) as HTMLFormElement;
  expect(new FormData(form).getAll("toppings")).toEqual(["Honey"]);
});

it("stays closed when its button is tapped while it's disabled, by itself or by its fieldset", () => {
  const app = open();
  const select = selectOf(app, "city");
  const trigger = app.find((element) => element.id === "city");
  select.disabled = true;
  app.tap(trigger);
  expect([select.open, app.surfaces()]).toEqual([false, []]);
  select.disabled = false;
  const fieldset = document.createElement("fieldset");
  fieldset.disabled = true;
  select.replaceWith(fieldset);
  fieldset.append(select);
  app.tap(trigger);
  expect([select.open, app.surfaces()]).toEqual([false, []]);
  fieldset.disabled = false;
  app.tap(trigger);
  expect([select.open, app.surfaces().length]).toEqual([true, 1]);
});
