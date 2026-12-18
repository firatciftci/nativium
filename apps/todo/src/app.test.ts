import "./app.css";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { expect, it } from "vitest";
import start from "./app.ts";

type Rendered = Headless;

function root(element: Element): HTMLHtmlElement {
  const html = element.closest("html");
  if (html == null) throw new Error("the element is not in the page");
  return html;
}

function all(
  app: Rendered,
  isMatch: (element: HTMLElement) => boolean,
): Array<HTMLElement> {
  return [...app.elements()].filter((element) => isMatch(element));
}

function text(app: Rendered, element?: HTMLElement): string {
  return app.text(element).replaceAll(/\s+/g, " ").trim();
}

function titles(app: Rendered): Array<string> {
  return all(app, (element) => element.localName === "span").map((span) =>
    text(app, span),
  );
}

function span(app: Rendered, title: string): HTMLElement {
  return app.find(
    (element) => element.localName === "span" && text(app, element) === title,
  );
}

function byClass(app: Rendered, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

function input(app: Rendered): HTMLInputElement {
  return app.find(
    (element): element is HTMLInputElement =>
      element.localName === "input" && element.classList.contains("new"),
  );
}

function addButton(app: Rendered): HTMLButtonElement {
  return app.find(
    (element): element is HTMLButtonElement =>
      element.localName === "button" && element.classList.contains("add"),
  );
}

function checkbox(app: Rendered, title: string): HTMLInputElement {
  const label = span(app, title).parentElement;
  return app.find(
    (element): element is HTMLInputElement =>
      element.localName === "input" && element.parentElement === label,
  );
}

it("adds todos with Enter and the Add button, and ignores blank ones", async () => {
  const app = launch(start);
  const add = addButton(app);
  expect(add.disabled).toBe(true);
  expect(text(app)).toContain("Nothing to do yet.");

  app.type(input(app), "Buy milk\n");
  app.type(input(app), " ".repeat(3));
  expect(add.disabled).toBe(true);
  app.type(input(app), "Walk the dog");
  expect(add.disabled).toBe(false);
  app.tap(add);

  expect(titles(app)).toEqual(["Buy milk", "Walk the dog"]);
  expect(input(app).value).toBe("");
  expect(text(app, byClass(app, "remaining"))).toBe("2 items left");
  await app.destroy();
});

it("checks, filters, deletes, and clears todos", async () => {
  const app = launch(start);
  app.type(input(app), "One\nTwo\nThree\n");
  app.tap(span(app, "Two"));
  expect(checkbox(app, "Two").checked).toBe(true);
  expect(app.style(span(app, "Two"), "text-decoration-line")).toBe(
    "line-through",
  );
  expect(app.style(span(app, "One"), "text-decoration-line")).toBe("none");

  app.tap(
    app.find(
      (element) =>
        element.localName === "button" && text(app, element) === "Done",
    ),
  );
  expect(titles(app)).toEqual(["Two"]);
  app.tap(
    app.find(
      (element) =>
        element.localName === "button" && text(app, element) === "Active",
    ),
  );
  expect(titles(app)).toEqual(["One", "Three"]);
  app.tap(
    app.find(
      (element) =>
        element.localName === "button" && text(app, element) === "All",
    ),
  );

  app.tap(
    app.find(
      (element) => element.getAttribute("aria-label") === "Delete Three",
    ),
  );
  expect(titles(app)).toEqual(["One", "Two"]);
  app.tap(byClass(app, "clear"));
  expect(titles(app)).toEqual(["One"]);
  expect(text(app)).toContain("1 item left");
  await app.destroy();
});

it("keeps todos across launches", async () => {
  const storage = new Map<string, string>();
  const first = launch(start, { localStorage: storage });
  first.type(input(first), "Persist me\n");
  first.tap(span(first, "Persist me"));
  await first.destroy();

  const second = launch(start, { localStorage: storage });
  expect(titles(second)).toEqual(["Persist me"]);
  expect(checkbox(second, "Persist me").checked).toBe(true);
  await second.destroy();
});

function covered(body: HTMLElement): () => void {
  const meta = body.ownerDocument.createElement("meta");
  meta.name = "viewport";
  meta.content = "width=device-width, initial-scale=1, viewport-fit=cover";
  body.ownerDocument.head.append(meta);
  const stop = start(body);
  return () => {
    stop();
    meta.remove();
  };
}

it("pads the content past the safe areas and scrolls a long list", async () => {
  const app = launch(covered, {
    viewport: { width: 390, height: 844, safeArea: [59, 0, 34, 0] },
  });
  const main = app.byTag("main");
  expect(app.style(main, "padding-top")).toBe("83px");
  for (let index = 1; index <= 30; index++)
    app.type(input(app), `Todo ${index}\n`);
  expect(root(main).scrollHeight).toBeGreaterThan(844);
  await app.destroy();
});
