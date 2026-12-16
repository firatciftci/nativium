import type { Headless } from "@nativium/core/headless";
import { HeadlessData, installWindow, launch } from "@nativium/core/headless";
import { afterEach, expect, it, vi } from "vitest";

installWindow();
const { default: start } = await import("./app.ts");

type App = Headless;
const apps: Array<App> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

function open(data?: HeadlessData): App {
  const app = launch(start, data == null ? {} : { data });
  apps.push(app);
  return app;
}

function byClass(app: App, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

function text(app: App, element: HTMLElement): string {
  return app.text(element).replaceAll(/\s+/g, " ").trim();
}

it("edits the profile in a native dialog and returns focus to the trigger", async () => {
  const app = open();
  const trigger = byClass(app, "dialog-trigger");
  trigger.focus();
  app.tap(trigger);
  await new Promise((resolve) => setTimeout(resolve, 40));
  app.settle();
  expect(app.surfaces().map((surface) => surface.name)).toContain("dialog");
  app.type(byClass(app, "name"), " Byron");
  app.tap(byClass(app, "save"));
  expect(text(app, byClass(app, "status"))).toBe("Last action: Saved profile");
  expect(app.text()).toContain("Name: Ada Lovelace Byron");
  expect(app.surfaces().map((surface) => surface.name)).not.toContain("dialog");
  expect(app.focused()).toBe(trigger);
});

it("confirms in a native alert that a tap outside can't dismiss", async () => {
  const app = open();
  app.tap(byClass(app, "alert-trigger"));
  await new Promise((resolve) => setTimeout(resolve, 40));
  app.settle();
  expect(app.surfaces().map((surface) => surface.name)).toContain("alert");
  expect(app.dismiss("outside")).toBe(false);
  app.tap(byClass(app, "confirm"));
  await new Promise((resolve) => setTimeout(resolve, 40));
  app.settle();
  expect(text(app, byClass(app, "status"))).toBe(
    "Last action: Deleted account",
  );
  expect(app.surfaces().map((surface) => surface.name)).not.toContain("alert");
});

it("opens the filters sheet without detents so it hugs its content", () => {
  const app = open();
  app.tap(byClass(app, "drawer-trigger"));
  const sheet = app.surfaces().find((surface) => surface.name === "sheet");
  expect(sheet).toBeDefined();
  expect(sheet?.props.detents ?? []).toEqual([]);
  expect(app.dismiss("outside")).toBe(true);
  expect(app.surfaces().map((surface) => surface.name)).not.toContain("sheet");
});

it("runs native menu selections synchronously", () => {
  const app = open();
  app.tap(byClass(app, "menu-trigger"));
  app.select("Bold");
  app.select("Large");
  expect(app.text()).toContain("Bold: on, size: large");
  app.longPress(byClass(app, "area"));
  app.select("Copy");
  expect(text(app, byClass(app, "status"))).toBe("Last action: Copied");
});

it("picks a city from the native select menu", () => {
  const app = open();
  app.tap(byClass(app, "select-trigger"));
  const [menu] = app.surfaces();
  expect(menu?.items).toMatchObject([{ kind: "section", title: "Cities" }]);
  app.select("Lisbon");
  expect(text(app, byClass(app, "picked"))).toBe("City: Lisbon, country: none");
});

it("keeps the combobox input focused while picking a suggestion", async () => {
  const app = open();
  const input = byClass(app, "combobox-input");
  app.tap(input);
  app.type(input, "au");
  for (let index = 0; index < 4; index++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    app.settle();
  }
  app.tap(byClass(app, "country-option"));
  expect(text(app, byClass(app, "picked"))).toBe(
    "City: none, country: Australia",
  );
  expect(app.focused()).toBe(input);
});

it("opens a context menu inside the filters sheet", () => {
  const app = open();
  app.tap(byClass(app, "drawer-trigger"));
  app.longPress(byClass(app, "saved"));
  const menu = app.surfaces().find((surface) => surface.name === "menu");
  expect(menu?.items).toMatchObject([{ title: "Rename" }]);
  app.select("Rename");
  expect(app.surfaces().map((surface) => surface.name)).toContain("sheet");
});

it("keeps the page usable behind the non-modal mini player sheet", () => {
  const app = open();
  app.tap(byClass(app, "player-trigger"));
  expect(app.surfaces().map((surface) => surface.name)).toContain("sheet");
  app.tap(byClass(app, "dialog-trigger"));
  expect(app.surfaces().map((surface) => surface.name)).toEqual(
    expect.arrayContaining(["sheet", "dialog"]),
  );
});

it("searches 100,000 items in a worker and on the main thread", async () => {
  const app = open();
  const status = async (): Promise<string> => {
    for (let index = 0; index < 200; index++) {
      app.settle();
      const current = text(app, byClass(app, "worker-status"));
      if (current !== "Searching…") return current;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return text(app, byClass(app, "worker-status"));
  };
  expect(await status()).toMatch(/^100,000 matches in \d+ ms$/);
  app.type(byClass(app, "worker-search"), "kalo");
  expect(await status()).toMatch(/^[\d,]+ matches in \d+ ms$/);
  const first = text(app, byClass(app, "worker-item"));
  expect(first).toContain("kalo");
  app.tap(byClass(app, "worker-main"));
  expect(await status()).toMatch(/^[\d,]+ matches in \d+ ms$/);
  expect(text(app, byClass(app, "worker-item"))).toBe(first);
});

it("keeps notes in IndexedDB across launches", async () => {
  const data = new HeadlessData();
  const first = open(data);
  await vi.waitFor(() => {
    first.settle();
    expect(first.text()).toContain("No notes yet.");
  });
  first.type(byClass(first, "note-input"), "Buy film\n");
  first.type(byClass(first, "note-input"), "Call Ada\n");
  await vi.waitFor(() => {
    first.settle();
    expect(first.text()).toContain("Call Ada");
  });
  first.tap(
    first.find(
      (element) => element.getAttribute("aria-label") === "Delete Buy film",
    ),
  );
  await vi.waitFor(() => {
    first.settle();
    expect(first.text()).not.toContain("Buy film");
  });
  await first.destroy();
  apps.length = 0;

  const second = open(data);
  await vi.waitFor(() => {
    second.settle();
    expect(
      [...second.elements()]
        .filter((element) =>
          (element.getAttribute("class") ?? "").split(" ").includes("note"),
        )
        .map((element) => text(second, element)),
    ).toEqual(["Call Ada"]);
  });
});

it("trades messages with the srcdoc frame", async () => {
  const { origin } = location;
  const app = open();
  const frame = byClass(app, "message-frame");
  if (!(frame instanceof HTMLIFrameElement))
    throw new TypeError("not an iframe");
  const messages = byClass(app, "frame-messages");
  await vi.waitFor(() => {
    app.settle();
    expect(text(app, messages)).toBe(`From the frame: ready (${origin})`);
  });
  app.tap(byClass(app, "ping"));
  await vi.waitFor(() => {
    app.settle();
    expect(text(app, messages)).toBe(
      `From the frame: ready (${origin}), pong (${origin})`,
    );
  });
  expect(frame.contentDocument?.getElementById("out")?.textContent).toBe(
    `Got ping from ${origin}`,
  );
});

function painted(canvas: HTMLElement): number {
  if (!(canvas instanceof HTMLCanvasElement)) return 0;
  const ctx = canvas.getContext("2d");
  if (ctx == null) return 0;
  const { data } = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
  let count = 0;
  for (let index = 3; index < data.length; index += 4)
    if (data[index] !== 0) count++;
  return count;
}

it("draws a Chart.js chart and a signature pad", async () => {
  const app = open();
  const chart = byClass(app, "graphics-chart");
  await vi.waitFor(() => {
    app.settle();
    expect(painted(chart)).toBeGreaterThan(500);
  });
  const pad = byClass(app, "graphics-pad");
  expect(app.style(pad, "touch-action")).toBe("none");
  const { left, top } = pad.getBoundingClientRect();
  app.drag(pad, [
    { x: left + 20, y: top + 20 },
    { x: left + 60, y: top + 40 },
    { x: left + 120, y: top + 30 },
  ]);
  expect(text(app, byClass(app, "graphics-strokes"))).toBe("1 strokes");
  expect(painted(pad)).toBeGreaterThan(50);
});

it("draws a WebGL 2 triangle, or reports that WebGL is missing", async () => {
  const app = open();
  const status = byClass(app, "graphics-webgl-status");
  await vi.waitFor(() => {
    app.settle();
    expect(text(app, status)).toMatch(/^(?:linked 102,75,77,255|no WebGL 2)$/);
  });
});

it("draws a WebGPU triangle, or reports that WebGPU is missing", async () => {
  const app = open();
  const status = byClass(app, "graphics-webgpu-status");
  await vi.waitFor(() => {
    app.settle();
    expect(text(app, status)).toMatch(/^(?:rendered 102,75,77,255|no WebGPU)$/);
  });
});

it("types and composes into the rich text box through the keyboard bridge", () => {
  const app = open();
  const note = byClass(app, "rich-note");
  app.tap(note);
  expect(app.editor()).toMatchObject({ text: "", start: 0, end: 0 });
  app.ime("insert", { text: "Hi" });
  app.ime("key", { key: "Enter" });
  app.ime("mark", { text: "に", start: 1, end: 1 });
  expect(text(app, byClass(app, "input-type"))).toBe(
    "Last input: insertCompositionText",
  );
  app.ime("insert", { text: "日本" });
  expect(note.getHTML()).toBe("Hi<div>日本</div>");
  expect(app.editor()).toMatchObject({ text: "Hi\n日本", start: 5, end: 5 });
  expect(app.textSelection()?.caret).toHaveLength(5);
});
