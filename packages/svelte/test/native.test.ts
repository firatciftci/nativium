import type {
  HeadlessAXNode,
  HeadlessViewContext,
} from "@nativium/core/headless";
import type { ReaderTree } from "@nativium/core/internal/a11y";
import { readerMismatches } from "@nativium/core/internal/a11y";
import { internals } from "@nativium/core/internal/headless";
import { expect, it } from "vitest";
import { render, walk } from "#headless";
import Clock from "./fixtures/native/clock.native.ts";
import { dial } from "./fixtures/native/dial.native.ts";
import Native from "./fixtures/native/Native.svelte";
import Sized from "./fixtures/native/Sized.svelte";
import Taps from "./fixtures/native/Taps.svelte";

type App = ReturnType<typeof render>;

const NATIVE_DIAL = { views: { "@nativium/svelte/Dial": {} } };

function byClass(app: App, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

it("creates a native view on the element with its props and node", async () => {
  const app = render(Native, NATIVE_DIAL);
  const view = app.natives.view("@nativium/svelte/Dial");
  const element = byClass(app, "dial");
  expect(view.element).toBe(element);
  expect(view.props).toEqual({ value: 3, label: "Volume 3" });
  expect(element.dataset.nativiumView).toBe("@nativium/svelte/Dial");
  expect(app.rect(element)).toMatchObject({ width: 128, height: 48 });
  await app.destroy();
});

it("sends a mask of the props that changed with every update", async () => {
  const app = render(Native, NATIVE_DIAL);
  app.tap(byClass(app, "more"));
  expect(app.natives.log.filter((call) => call.method === "update")).toEqual([
    {
      name: "@nativium/svelte/Dial",
      method: "update",
      args: [0, { value: 3, label: "Volume 3" }],
    },
    {
      name: "@nativium/svelte/Dial",
      method: "update",
      args: [3, { value: 4, label: "Volume 4" }],
    },
  ]);
  expect(app.natives.view("@nativium/svelte/Dial").props.value).toBe(4);
  await app.destroy();
});

it("delivers native events to callbacks and answers synchronously", async () => {
  const app = render(Native, NATIVE_DIAL);
  const view = app.natives.view("@nativium/svelte/Dial");
  expect(app.natives.emit(view, "change", { value: 7 })).toBeNull();
  expect(app.text(byClass(app, "state"))).toBe("7|0|");
  expect(view.props).toEqual({ value: 7, label: "Volume 7" });
  expect(app.natives.emit(view, "confirm", { value: 7 })).toBe(true);
  expect(app.natives.emit(view, "confirm", { value: 2 })).toBe(false);
  await app.destroy();
});

it("destroys the native view when the element goes away", async () => {
  const app = render(Native, NATIVE_DIAL);
  app.tap(byClass(app, "hide"));
  expect(() => app.natives.view("@nativium/svelte/Dial")).toThrow(
    "no native view named @nativium/svelte/Dial is mounted",
  );
  expect(app.natives.log.at(-1)).toEqual({
    name: "@nativium/svelte/Dial",
    method: "close",
    args: [],
  });
  await app.destroy();
});

it("exposes the element as an embedded object to the screen reader", async () => {
  const app = render(Native, NATIVE_DIAL);
  const embedded = [];
  for (const each of walk(app.a11y()))
    if (each.role === "EmbeddedObject") embedded.push(each);
  const [node] = embedded;
  expect(node).toMatchObject({ kind: "embedded", name: "Volume" });
  await app.destroy();
});

it("calls module functions synchronously and asynchronously", async () => {
  const app = render(Native, {
    modules: {
      "@nativium/svelte/Clock": {
        now: () => 42,
        zone: async (city: string) => `Europe/${city}`,
        fail: () => {
          throw new Error("no clock");
        },
      },
    },
  });
  expect(Clock.now()).toBe(42);
  expect(() => Clock.fail()).toThrow("no clock");
  app.tap(byClass(app, "zone"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  app.settle();
  expect(app.text(byClass(app, "state"))).toBe("3|0|Europe/Paris");
  expect(app.natives.log).toContainEqual({
    name: "@nativium/svelte/Clock",
    method: "zone",
    args: ["Paris"],
  });
  await app.destroy();
});

it("records calls to a module without a stub", async () => {
  const app = render(Native, NATIVE_DIAL);
  expect(Clock.now()).toBeUndefined();
  expect(app.natives.log).toEqual([
    expect.objectContaining({
      name: "@nativium/svelte/Dial",
      method: "update",
    }),
    { name: "@nativium/svelte/Clock", method: "now", args: [] },
  ]);
  await app.destroy();
});

it("observes module events only while something listens", async () => {
  const app = render(Native, NATIVE_DIAL);
  expect(app.natives.isObserved("@nativium/svelte/Clock", "tick")).toBe(false);
  app.tap(byClass(app, "listen"));
  expect(app.natives.isObserved("@nativium/svelte/Clock", "tick")).toBe(true);
  app.natives.emit("@nativium/svelte/Clock", "tick", { count: 5 });
  expect(app.text(byClass(app, "state"))).toBe("3|5|");
  app.tap(byClass(app, "listen"));
  expect(app.natives.isObserved("@nativium/svelte/Clock", "tick")).toBe(false);
  await app.destroy();
});

function readerFor(root: HeadlessAXNode): ReaderTree {
  const elements: ReaderTree["containers"][number]["elements"] = [];
  const visit = (node: HeadlessAXNode): void => {
    const kind = node.kind ?? "none";
    if (kind !== "none" && (kind !== "text" || (node.name ?? "") !== "")) {
      const checked = node.checked ?? node.pressed;
      elements.push({
        id: node.id,
        kind,
        label: node.name ?? "",
        ...(checked != null && { checked }),
        frame: [0, 0, 0, 0],
      });
      if (kind !== "embedded") return;
    }
    const children = node.children ?? [];
    for (const child of children) visit(child);
  };
  visit(root);
  return { active: true, containers: [{ surface: 0, elements }] };
}

it("expects the screen reader to reach the native view and the element's children", async () => {
  const app = render(Native, NATIVE_DIAL);
  const root = app.a11y();
  const reader = readerFor(root);
  expect(readerMismatches(root, reader)).toEqual([]);
  const [container] = reader.containers;
  if (container == null) throw new Error("no container");
  container.elements = container.elements.filter(
    (element) => element.label !== "Dial",
  );
  expect(readerMismatches(root, reader)).toEqual([
    'text "Dial" is missing from the screen reader tree',
  ]);
  await app.destroy();
});

it("tears down native views and observers with the app", async () => {
  const app = render(Native, NATIVE_DIAL);
  app.tap(byClass(app, "listen"));
  expect(app.natives.isObserved("@nativium/svelte/Clock", "tick")).toBe(true);
  const natives = internals(app).natives;
  await app.destroy();
  expect(() => natives.view("@nativium/svelte/Dial")).toThrow();
  expect(natives.log.slice(-2)).toEqual(
    expect.arrayContaining([
      { name: "@nativium/svelte/Clock", method: "unobserve", args: ["tick"] },
      { name: "@nativium/svelte/Dial", method: "close", args: [] },
    ]),
  );
  expect(natives.isObserved("@nativium/svelte/Clock", "tick")).toBe(false);
});

it("sizes the element to the native view's natural size", async () => {
  const app = render(Sized, NATIVE_DIAL);
  const element = byClass(app, "dial");
  expect(app.rect(element)).toMatchObject({ width: 0, height: 0 });
  app.natives.resize(app.natives.view("@nativium/svelte/Dial"), 80.4, 31);
  expect(app.rect(element)).toMatchObject({ width: 81, height: 31 });
  app.tap(byClass(app, "hide"));
  expect(() => app.natives.view("@nativium/svelte/Dial")).toThrow();
  await app.destroy();
});

it("lets the CSS size override the natural size", async () => {
  const app = render(Native, NATIVE_DIAL);
  app.natives.resize(app.natives.view("@nativium/svelte/Dial"), 300, 300);
  expect(app.rect(byClass(app, "dial"))).toMatchObject({
    width: 128,
    height: 48,
  });
  await app.destroy();
});

it("calls the view's methods through the component and binds its value", async () => {
  const app = render(Sized, {
    views: {
      "@nativium/svelte/Dial": {
        peek: () => 7,
        reset: async (to: number) => `to ${to}`,
      },
    },
  });
  app.tap(byClass(app, "reset"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  app.settle();
  expect(app.text(byClass(app, "result"))).toBe("7 to 2|1");
  expect(app.natives.log).toContainEqual({
    name: "@nativium/svelte/Dial",
    method: "reset",
    args: [2],
  });
  app.natives.emit(app.natives.view("@nativium/svelte/Dial"), "change", {
    value: 9,
  });
  expect(app.text(byClass(app, "result"))).toBe("7 to 2|9");
  expect(app.natives.view("@nativium/svelte/Dial").props.value).toBe(9);
  await app.destroy();
});

it("writes a prop that the view's method changes back through its binding", async () => {
  const app = render(Sized, {
    views: {
      "@nativium/svelte/Dial": {
        peek: () => 0,
        async reset(this: HeadlessViewContext, to: number) {
          this.emit("change", { value: to });
          return "done";
        },
      },
    },
  });
  app.tap(byClass(app, "reset"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  app.settle();
  expect(app.text(byClass(app, "result"))).toBe("0 done|2");
  expect(app.natives.view("@nativium/svelte/Dial").props.value).toBe(2);
  await app.destroy();
});

it("runs the view's web implementation when the test gives it no stub", async () => {
  const app = render(Sized);
  expect(byClass(app, "dial").firstElementChild?.localName).toBe("input");
  expect(() => app.natives.view("@nativium/svelte/Dial")).toThrow();
  app.tap(byClass(app, "reset"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  app.settle();
  expect(app.text(byClass(app, "result"))).toBe("1 reset to 2|2");
  await app.destroy();
});

it("throws from a ref whose view isn't mounted", () => {
  const ref = dial.ref();
  expect(() => ref.peek()).toThrow(
    "the @nativium/svelte/Dial view isn't mounted",
  );
});

it("observes a native property only while the template reads it", async () => {
  let taps = 0;
  const app = render(Taps, {
    modules: {
      "@nativium/svelte/Taps": {
        tap: () => {
          taps += 1;
        },
        taps: () => taps,
      },
    },
  });
  expect(app.natives.isObserved("@nativium/svelte/Taps", "taps")).toBe(true);
  expect(app.text(app.find((element) => element.localName === "p"))).toBe(
    "Taps 0",
  );
  app.tap(app.byText("Tap"));
  app.natives.emit("@nativium/svelte/Taps", "taps");
  expect(app.text(app.find((element) => element.localName === "p"))).toBe(
    "Taps 1",
  );
  await app.destroy();
  expect(app.natives.isObserved("@nativium/svelte/Taps", "taps")).toBe(false);
});
