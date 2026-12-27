import "./setup.ts";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { afterEach, expect, it } from "vitest";
import "@nativium/ui/combobox";

const apps: Array<Headless> = [];
const COUNTRIES = ["Australia", "Austria", "Brazil"];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

function open(): Headless {
  const app = launch((body) => {
    body.innerHTML = `<form><input id="country" class="input"><nv-combobox for="country" name="country"></nv-combobox><p class="picked"></p></form>`;
    const input = body.querySelector("input");
    const combobox = body.querySelector("nv-combobox");
    const render = (query: string): void => {
      combobox?.replaceChildren(
        ...COUNTRIES.filter((name) =>
          name.toLowerCase().includes(query.toLowerCase()),
        ).map((name) => {
          const option = document.createElement("option");
          option.className = "option";
          option.textContent = name;
          return option;
        }),
      );
    };
    render("");
    input?.addEventListener("input", () => {
      render(input.value);
    });
    combobox?.addEventListener("change", () => {
      const picked = body.querySelector(".picked");
      if (picked != null) picked.textContent = combobox.value;
    });
  });
  apps.push(app);
  return app;
}

it("filters as the user types and picks with a tap, keeping the input focused", () => {
  const app = open();
  const input = app.find((element) => element.matches(".input"));
  const combobox = app.find(
    (element) => element.localName === "nv-combobox",
  ) as HTMLElementTagNameMap["nv-combobox"];
  app.tap(input);
  app.type(input, "au");
  expect(combobox.open).toBe(true);
  expect(input.getAttribute("aria-expanded")).toBe("true");
  expect(
    [...app.elements()]
      .filter((element) => element.matches(".option"))
      .map((element) => app.text(element)),
  ).toEqual(["Australia", "Austria"]);
  app.tap(app.find((element) => element.matches(".option")));
  expect(combobox.value).toBe("Australia");
  expect((input as HTMLInputElement).value).toBe("Australia");
  expect(app.text(app.find((element) => element.matches(".picked")))).toBe(
    "Australia",
  );
  expect(combobox.open).toBe(false);
  expect(app.focused()).toBe(input);
  const form = app.find((element) => element.localName === "form");
  expect(new FormData(form as HTMLFormElement).get("country")).toBe(
    "Australia",
  );
});

it("moves through options with the arrow keys and picks with Enter", () => {
  const app = open();
  const input = app.find((element) => element.matches(".input"));
  const combobox = app.find(
    (element) => element.localName === "nv-combobox",
  ) as HTMLElementTagNameMap["nv-combobox"];
  app.tap(input);
  app.press(input, "ArrowDown");
  app.press(input, "ArrowDown");
  expect(
    app.find((element) => element.dataset.state === "active").textContent,
  ).toBe("Austria");
  app.press(input, "Enter");
  expect(combobox.value).toBe("Austria");
  expect(combobox.open).toBe(false);
  combobox.value = null;
  expect(combobox.value).toBe("");
});

it.each([3, 60])(
  "keeps %i options in the room the keyboard leaves, above the input when below is covered",
  (count) => {
    const app = launch((body) => {
      body.style.margin = "0";
      body.innerHTML = `<div style="height: 480px"></div><input id="country" class="input" style="display: block; height: 40px"><nv-combobox for="country">${"<option>Austria</option>".repeat(count)}</nv-combobox>`;
    });
    apps.push(app);
    const input = app.find((element) => element.matches(".input"));
    app.tap(input);
    app.keyboard(300);
    app.type(input, "a");
    const combobox = app.find((element) => element.localName === "nv-combobox");
    const surface = combobox.shadowRoot?.querySelector("[popover]");
    const field = input.getBoundingClientRect();
    const rect = surface?.getBoundingClientRect() ?? new DOMRect();
    expect(rect.height).toBeGreaterThan(0);
    expect(rect.bottom).toBe(field.top);
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(rect.height < field.top).toBe(count === 3);
  },
);
