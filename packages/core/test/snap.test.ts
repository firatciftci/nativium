import { render } from "@nativium/svelte/headless";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { dom } from "#headless-internals";
import { document } from "#renderer";
import Counter from "./fixtures/Counter.svelte";

type Snap = Event & {
  snapTargetBlock: { className: string } | null;
  snapTargetInline: { className: string } | null;
};

const setup: { app?: Headless; box?: { remove: () => void } } = {};

beforeEach(() => {
  setup.app = render(Counter, { viewport: { width: 390, height: 844 } });
});

afterEach(async () => {
  setup.box?.remove();
  await setup.app?.destroy();
});

function scroller(css: string, items: Array<string>): HTMLElement {
  const box = document.createElement("div");
  box.innerHTML = `<div class="port" style="height: 200px; overflow-y: auto; ${css}">${items
    .map((style, index) => `<div class="i${index}" style="${style}"></div>`)
    .join("")}</div>`;
  document.body.append(box);
  setup.box = box;
  const app = setup.app;
  if (app == null) throw new Error("no app");
  app.settle();
  app.settle();
  return app.find((element) => element.className === "port");
}

function log(
  element: HTMLElement,
  types = ["scrollsnapchanging", "scrollsnapchange"],
): Array<string> {
  const events: Array<string> = [];
  for (const type of types)
    element.addEventListener(type, (event) => {
      if (!type.startsWith("scrollsnap")) {
        events.push(type);
        return;
      }
      const { snapTargetBlock, snapTargetInline } = event as Snap;
      events.push(
        `${type} ${snapTargetBlock?.className ?? "-"} ${snapTargetInline?.className ?? "-"}`,
      );
    });
  return events;
}

const ALL = ["scroll", "scrollend", "scrollsnapchanging", "scrollsnapchange"];

function rows(count: number): Array<string> {
  const out: Array<string> = [];
  for (let index = 0; index < count; index++)
    out.push("height: 100px; scroll-snap-align: start;");
  return out;
}

it("settles a drag that ends without a fling on the nearest snap position", () => {
  const port = scroller("scroll-snap-type: y mandatory", rows(6));
  const events = log(port);
  setup.app?.release(port, 0, 140);
  expect(port.scrollTop).toBe(100);
  expect(events).toEqual(["scrollsnapchanging i1 -", "scrollsnapchange i1 -"]);
});

it("moves a fling forward to the snap position nearest where it would stop", () => {
  const port = scroller("scroll-snap-type: y mandatory", rows(6));
  setup.app?.release(port, 0, 10, 0, 250);
  expect(port.scrollTop).toBe(300);
  setup.app?.release(port, 0, 290, 0, -20);
  expect(port.scrollTop).toBe(200);
});

it("stops a fling at an area with scroll-snap-stop: always", () => {
  const items = rows(8);
  items[2] += "scroll-snap-stop: always";
  const port = scroller("scroll-snap-type: y mandatory", items);
  setup.app?.release(port, 0, 10, 0, 500);
  expect(port.scrollTop).toBe(200);
});

it("lets a proximity fling travel when it ends far from a snap position", () => {
  const port = scroller(
    "scroll-snap-type: y proximity",
    rows(3).map(
      (style, index) => `${style} height: ${index === 1 ? 600 : 100}px`,
    ),
  );
  setup.app?.release(port, 0, 0, 0, 230);
  expect(port.scrollTop).toBe(230);
  setup.app?.release(port, 0, 600, 0, 20);
  expect(port.scrollTop).toBe(600);
});

it("keeps the snapped area in place when the layout changes", () => {
  const port = scroller("scroll-snap-type: y mandatory", rows(6));
  setup.app?.release(port, 0, 210);
  expect(port.scrollTop).toBe(200);
  const first = port.firstElementChild as HTMLElement;
  first.style.height = "150px";
  setup.app?.settle();
  expect(port.scrollTop).toBe(250);
});

it("snaps an accessibility page scroll", () => {
  const port = scroller(
    "scroll-snap-type: y mandatory",
    rows(8).map((style) => `${style} height: 90px`),
  );
  setup.app?.act(port, "scrollDown");
  expect(port.scrollTop).toBe(180);
});

it("fires scrollsnapchanging during a drag each time the pending target changes", () => {
  const port = scroller("scroll-snap-type: y mandatory", rows(6));
  const events = log(port, ALL);
  setup.app?.scroll(port, 0, 30);
  expect(events.splice(0)).toEqual(["scroll"]);
  setup.app?.scroll(port, 0, 60);
  expect(events.splice(0)).toEqual(["scroll", "scrollsnapchanging i1 -"]);
  setup.app?.scroll(port, 0, 90);
  expect(events.splice(0)).toEqual(["scroll"]);
  setup.app?.scroll(port, 0, 160);
  expect(events.splice(0)).toEqual(["scroll", "scrollsnapchanging i2 -"]);
  setup.app?.scroll(port, 0, 140);
  expect(events.splice(0)).toEqual(["scroll", "scrollsnapchanging i1 -"]);
  setup.app?.release(port, 0, 170);
  expect(events).toEqual([
    "scroll",
    "scrollsnapchanging i2 -",
    "scroll",
    "scrollsnapchange i2 -",
    "scrollend",
  ]);
  expect(port.scrollTop).toBe(200);
});

it("fires scrollsnapchange and scrollend once a fling settles", () => {
  const port = scroller("scroll-snap-type: y mandatory", rows(6));
  const events = log(port, ALL);
  setup.app?.release(port, 0, 10, 0, 250);
  expect(events).toEqual([
    "scroll",
    "scroll",
    "scrollsnapchanging i3 -",
    "scrollsnapchange i3 -",
    "scrollend",
  ]);
});

it("fires scrollend after a user scroll in a container that doesn't snap", () => {
  const port = scroller("", rows(6));
  const events = log(port, ALL);
  setup.app?.release(port, 0, 130);
  expect(events).toEqual(["scroll", "scrollend"]);
  expect(port.scrollTop).toBe(130);
});

it("fires programmatic scroll events in the next frame", () => {
  const port = scroller("scroll-snap-type: y mandatory", rows(6));
  const events = log(port, ALL);
  port.scrollTop = 180;
  expect(port.scrollTop).toBe(200);
  expect(events).toEqual([]);
  setup.app?.settle();
  expect(events).toEqual([
    "scrollsnapchanging i2 -",
    "scroll",
    "scrollsnapchange i2 -",
    "scrollend",
  ]);
});

it("fires scrollsnapchange when a container first snaps", () => {
  const box = document.createElement("div");
  box.innerHTML = `<div class="port" style="height: 200px; overflow-y: auto; scroll-snap-type: y mandatory">${rows(
    4,
  )
    .map((style, index) => `<div class="i${index}" style="${style}"></div>`)
    .join("")}</div>`;
  const port = box.firstElementChild;
  if (port == null) throw new Error("no port");
  const events = log(dom(port), ALL);
  document.body.append(box);
  setup.box = box;
  setup.app?.settle();
  setup.app?.settle();
  expect(events).toEqual(["scrollsnapchange i0 -"]);
});

it("fires the root scroller's events at the document", () => {
  const box = document.createElement("div");
  box.setAttribute("style", "height: 3000px");
  document.body.append(box);
  setup.box = box;
  setup.app?.settle();
  const events: Array<string> = [];
  for (const type of ["scroll", "scrollend"])
    document.addEventListener(type, (event) => {
      events.push(`${event.type} ${String(event.bubbles)}`);
    });
  document.documentElement.scrollTop = 500;
  setup.app?.settle();
  expect(events).toEqual(["scroll true", "scrollend true"]);
});

it("leaves a user scroll in progress alone when the page re-renders", () => {
  const port = scroller(
    "display: flex; gap: 16px; overflow-x: auto; scroll-snap-type: x mandatory; width: 300px; height: 120px; margin-top: 16px",
    rows(5).map(
      () => "flex: none; width: 240px; height: 100px; scroll-snap-align: start",
    ),
  );
  const note = document.createElement("p");
  document.body.append(note);
  const events = log(port, ALL);
  for (const left of [61 / 3, 182 / 3, 421 / 3, 512 / 3]) {
    setup.app?.scroll(port, left, 0);
    note.textContent = String(left);
    setup.app?.settle();
    expect(port.scrollLeft).toBe(left);
  }
  note.remove();
  expect(events.filter((event) => event !== "scroll")).toEqual([
    "scrollsnapchanging - i1",
  ]);
});

it("reports a user scroll of one device pixel", () => {
  const port = scroller("", rows(10));
  vi.stubGlobal("devicePixelRatio", 3);
  try {
    const events = log(port, ["scroll"]);
    setup.app?.scroll(port, 0, 1 / 3);
    setup.app?.settle();
    expect([port.scrollTop, events]).toEqual([1 / 3, ["scroll"]]);
  } finally {
    vi.unstubAllGlobals();
  }
});
