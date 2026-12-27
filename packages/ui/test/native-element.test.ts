import "./setup.ts";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { afterEach, expect, it } from "vitest";
import { NvProbe } from "./fixtures/probe.ts";

const apps: Array<Headless> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

const measures: Array<number> = [];
const sizes: Array<number> = [];

function start(markup: string): Headless {
  measures.length = 0;
  sizes.length = 0;
  const app = launch(
    (body) => {
      body.innerHTML = markup;
    },
    {
      views: {
        "@nativium/ui/Probe": {
          measure(width: number, _height: number, fontSize: number) {
            measures.push(width);
            sizes.push(fontSize);
            const used = Number.isFinite(width) ? width : 200;
            return { width: used, height: used < 150 ? 88 : 44 };
          },
        },
      },
    },
  );
  apps.push(app);
  return app;
}

function probeOf(app: Headless): NvProbe {
  return app.find((element) => element.localName === "nv-probe") as NvProbe;
}

it("passes attributes and the accessible name to the native view", () => {
  const app = start(
    `<nv-probe value="3" max="8" disabled aria-label="Volume"></nv-probe>`,
  );
  expect(app.natives.view("@nativium/ui/Probe").props).toEqual({
    value: 3,
    max: 8,
    label: "Volume",
    disabled: true,
  });
  const probe = probeOf(app);
  expect(probe.value).toBe(3);
  expect(probe.disabled).toBe(true);
});

it("updates the view when a property or attribute changes", () => {
  const app = start(`<nv-probe></nv-probe>`);
  const probe = probeOf(app);
  probe.max = 20;
  expect(probe.getAttribute("max")).toBe("20");
  probe.disabled = true;
  expect(probe.hasAttribute("disabled")).toBe(true);
  probe.setAttribute("aria-label", "Level");
  expect(app.natives.view("@nativium/ui/Probe").props).toMatchObject({
    max: 20,
    disabled: true,
    label: "Level",
  });
  const updates = app.natives.log.filter(
    (call) => call.name === "@nativium/ui/Probe" && call.method === "update",
  );
  expect(updates.map((call) => call.args[0])).toEqual([0, 2, 8, 4]);
});

it("refuses a prop that is true by default, and gives each prop its lowercase name", () => {
  class NvLoud extends NvProbe {
    static override readonly props = { ...NvProbe.props, isLoud: true };
  }
  customElements.define("nv-loud", NvLoud);
  expect(() => new NvLoud()).toThrow(`the prop "isLoud" is true by default`);
  class NvQuiet extends NvProbe {
    static override readonly props = { ...NvProbe.props, isLoud: false };
  }
  customElements.define("nv-quiet", NvQuiet);
  const quiet = new NvQuiet();
  Reflect.set(quiet, "isloud", true);
  expect(quiet.outerHTML).toBe(`<nv-quiet isloud=""></nv-quiet>`);
  expect(Reflect.get(quiet, "isLoud")).toBe(true);
});

it("treats a bindable prop like an input's value", () => {
  const app = start(`<nv-probe value="2"></nv-probe>`);
  const probe = probeOf(app);
  const seen: Array<string> = [];
  probe.addEventListener("change", (event) => {
    seen.push(
      `${event.type} ${probe.value} ${JSON.stringify((event as CustomEvent).detail)} ${event.bubbles} ${event.cancelable}`,
    );
  });
  app.natives.emit(app.natives.view("@nativium/ui/Probe"), "change", {
    value: 7,
  });
  expect(seen).toEqual([`change 7 {"value":7} true false`]);
  probe.setAttribute("value", "1");
  expect(probe.value).toBe(7);
  probe.value = 4;
  expect(app.natives.view("@nativium/ui/Probe").props.value).toBe(4);
});

it("asks listeners through a cancelable event", () => {
  const app = start(`<nv-probe></nv-probe>`);
  const view = app.natives.view("@nativium/ui/Probe");
  expect(app.natives.emit(view, "commit", { value: 1 })).toBe(true);
  probeOf(app).addEventListener("commit", (event) => {
    event.preventDefault();
  });
  expect(app.natives.emit(view, "commit", { value: 1 })).toBe(false);
});

it("sizes the view in the layout pass from the space it gets", () => {
  const app = start(`
    <div style="width: 300px"><nv-probe class="fill" style="display: block"></nv-probe></div>
    <div style="width: 300px"><nv-probe class="narrow" style="width: 120px"></nv-probe></div>
    <div style="display: flex"><nv-probe class="free"></nv-probe></div>`);
  const rect = (name: string): Array<number> => {
    const box = app
      .find((element) => element.classList.contains(name))
      .getBoundingClientRect();
    return [box.width, box.height];
  };
  expect(rect("fill")).toEqual([300, 44]);
  expect(rect("narrow")).toEqual([120, 88]);
  expect(rect("free")).toEqual([200, 44]);
});

it("mounts elements appended together before the next layout read", () => {
  const app = start(`<main style="width: 300px"></main>`);
  const main = app.find((element) => element.localName === "main");
  const probes: Array<NvProbe> = [];
  for (let index = 0; index < 20; index++) {
    const probe = document.createElement("nv-probe");
    probe.style.display = "block";
    probes.push(probe);
  }
  main.append(...probes);
  expect(probes.at(-1)?.getBoundingClientRect().height).toBe(44);
  const mounts = app.natives.log.filter(
    (call) => call.name === "@nativium/ui/Probe" && call.method === "update",
  );
  expect(mounts).toHaveLength(20);
  const late = document.createElement("nv-probe");
  main.append(late);
  late.reset();
  expect(app.natives.log.at(-1)).toEqual({
    name: "@nativium/ui/Probe",
    method: "reset",
    args: [],
  });
});

it("closes the view when the element leaves and mounts it again", () => {
  const app = start(`<main><nv-probe aria-label="Volume"></nv-probe></main>`);
  const probe = probeOf(app);
  const main = probe.parentElement;
  probe.remove();
  app.settle();
  expect(app.natives.log).toContainEqual({
    name: "@nativium/ui/Probe",
    method: "close",
    args: [],
  });
  main?.append(probe);
  app.settle();
  expect(app.natives.view("@nativium/ui/Probe").props.label).toBe("Volume");
});

it("calls the view's methods", () => {
  const app = start(`<nv-probe></nv-probe>`);
  probeOf(app).reset();
  expect(app.natives.log).toContainEqual({
    name: "@nativium/ui/Probe",
    method: "reset",
    args: [],
  });
});

it("draws the skeleton on every platform with appearance: base", () => {
  const app = start(`
    <style>.custom { appearance: base; }</style>
    <nv-probe class="custom" style="display: block"></nv-probe>`);
  const probe = probeOf(app);
  const parts = (): Array<string | null> =>
    [...(probe.shadowRoot?.querySelectorAll("[part]") ?? [])].map((part) =>
      part.getAttribute("part"),
    );
  expect(getComputedStyle(probe).appearance).toBe("base");
  expect(() => app.natives.view("@nativium/ui/Probe")).toThrow();
  expect(parts()).toEqual(["track"]);
  probe.classList.remove("custom");
  app.settle();
  expect(app.natives.view("@nativium/ui/Probe").props.max).toBe(10);
  expect(parts()).toEqual([]);
  probe.style.appearance = "base";
  app.settle();
  expect(app.natives.log).toContainEqual({
    name: "@nativium/ui/Probe",
    method: "close",
    args: [],
  });
  expect(parts()).toEqual(["track"]);
});

it("measures the view again only after a change to it", () => {
  const app = start(
    `<div style="width: 300px"><nv-probe style="display: block"></nv-probe><p>One</p></div>`,
  );
  const probe = probeOf(app);
  const text = app.find((element) => element.localName === "p");
  expect(probe.getBoundingClientRect().height).toBe(44);
  const first = measures.length;
  expect(first).toBeGreaterThan(0);
  text.textContent = "Two";
  expect(text.getBoundingClientRect().height).toBeGreaterThan(0);
  expect(measures).toHaveLength(first);
  probe.max = 5;
  expect(probe.getBoundingClientRect().height).toBe(44);
  expect(measures.length).toBeGreaterThan(first);
});

it("measures the view at the element's own font size, which doesn't inherit", () => {
  const app = start(
    `<div style="font-size: 12px"><nv-probe style="display: block"></nv-probe></div>`,
  );
  const probe = probeOf(app);
  expect(probe.getBoundingClientRect().height).toBe(44);
  expect(sizes.at(-1)).toBe(16);
  probe.style.fontSize = "20px";
  expect(probe.getBoundingClientRect().height).toBe(44);
  expect(sizes.at(-1)).toBe(20);
});
