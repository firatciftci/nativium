import "./app.css";
import type { Headless, HeadlessViewContext } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { expect, it } from "vitest";
import start from "./app.ts";
import { Probe as NativeProbe } from "./device.native.ts";

type Rendered = Headless;

function byClass(app: Rendered, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

const counts = { taps: 0, producing: 0, probes: 0 };

const made: Array<Probe> = [];

class Probe {
  readonly label: string;
  hits = 0;

  constructor(label: string) {
    this.label = label;
    counts.probes += 1;
    made.push(this);
  }

  hit(): number {
    this.hits += 1;
    return this.hits;
  }

  close(): void {
    counts.probes -= 1;
  }
}

async function* count(): AsyncGenerator<number> {
  counts.producing += 1;
  try {
    for (let value = 1; ; value += 1) yield value;
  } finally {
    counts.producing -= 1;
  }
}

function stubbed(): Rendered {
  counts.taps = 0;
  counts.probes = 0;
  return launch(start, {
    modules: {
      "native/Device": {
        model: () => "Test",
        battery: async () => 0.5,
        haptic: () => {
          counts.taps += 1;
        },
        taps: () => counts.taps,
        count,
        producers: () => counts.producing,
        wait: async () => new Promise(() => {}),
        steps: async (total: number, step: (index: number) => number) => {
          let sum = 0;
          for (let index = 1; index <= total; index += 1) sum += step(index);
          return sum;
        },
        Probe,
        probes: () => counts.probes,
        same: (probe: object) => probe,
        team: ({ lead, size }: { lead: object; size: number }) => [
          lead,
          ...Array.from({ length: size - 1 }, () => new Probe("member")),
        ],
        stamp: (file: File, when: Date, at: URL) =>
          new Blob([`${file.name}|${file.size}|${when.getTime()}|${at.host}`], {
            type: "text/plain",
          }),
      },
      "native/Contacts": { count: async () => 12 },
      "@east/camera/Camera": {
        describe: ({ east }: { east: string }) => `east ${east}`,
      },
      "@west/camera/Camera": {
        describe: ({ west }: { west: string }) => `west ${west}`,
      },
      "native/Lab": {
        spawn: (label: string) => new Probe(label),
        weigh: (probes: Array<{ hits: number }>) => {
          let total = 0;
          for (const probe of probes) total += probe.hits;
          return total;
        },
      },
    },
    views: {
      "native/Slider": {
        reset(this: HeadlessViewContext) {
          this.emit("change", { value: this.props.min });
        },
      },
      "native/Meter": {},
    },
  });
}

async function settled(app: Rendered, ms = 0): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
  app.settle();
}

it("binds the native slider to the app's state both ways", async () => {
  const app = stubbed();
  const slider = app.natives.view("native/Slider");
  expect(slider.props).toEqual({
    value: 40,
    min: 0,
    max: 100,
    step: 1,
    label: "Volume",
  });
  app.natives.emit(slider, "change", { value: 64 });
  expect(app.text(byClass(app, "volume"))).toBe("Volume 64");
  expect(slider.props.value).toBe(64);
  await app.destroy();
});

it("resets the slider through its method", async () => {
  const app = stubbed();
  app.tap(app.byText("Reset"));
  expect(app.natives.log).toContainEqual({
    name: "native/Slider",
    method: "reset",
    args: [],
  });
  expect(app.text(byClass(app, "volume"))).toBe("Volume 0");
  expect(app.natives.view("native/Slider").props.value).toBe(0);
  await app.destroy();
});

it("answers the meter's pinged event and logs its methods", async () => {
  const app = stubbed();
  const meter = app.natives.view("native/Meter");
  expect(meter.props).toEqual({ level: 40, label: "Level" });
  expect(app.natives.emit(meter, "pinged", { level: 21 })).toBe(42);
  app.tap(
    app.find(
      (element) =>
        element.localName === "button" && app.text(element) === "Ping",
    ),
  );
  await settled(app);
  expect(app.natives.log).toContainEqual({
    name: "native/Meter",
    method: "ping",
    args: [],
  });
  expect(app.natives.log).toContainEqual({
    name: "native/Meter",
    method: "currentWidth",
    args: [],
  });
  await app.destroy();
});

it("calls the device module synchronously and asynchronously", async () => {
  const app = stubbed();
  expect(app.text(app.find((element) => element.localName === "h1"))).toBe(
    "Native code on Test",
  );
  app.tap(app.byText("Tap"));
  expect(app.natives.log).toContainEqual({
    name: "native/Device",
    method: "haptic",
    args: ["medium"],
  });
  app.tap(app.byText("Battery"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  app.settle();
  expect(app.text(byClass(app, "battery"))).toBe("Battery 50%");
  await app.destroy();
});

it("tells two packages' modules of one name apart", async () => {
  const app = stubbed();
  expect(app.text(byClass(app, "cameras"))).toBe("Cameras east one, west two");
  await app.destroy();
  const web = launch(start);
  expect(web.text(byClass(web, "cameras"))).toBe(
    "Cameras east web one, west web two",
  );
  await web.destroy();
});

it("listens for ticks only while ticking", async () => {
  const app = stubbed();
  expect(app.natives.isObserved("native/Device", "tick")).toBe(false);
  app.tap(app.byText("Tick"));
  expect(app.natives.isObserved("native/Device", "tick")).toBe(true);
  app.natives.emit("native/Device", "tick", { count: 3 });
  expect(app.text(byClass(app, "ticks"))).toBe("Ticks 3");
  app.tap(app.byText("Stop"));
  expect(app.natives.isObserved("native/Device", "tick")).toBe(false);
  await app.destroy();
});

it("cancels the producer when the reader cancels", async () => {
  const app = stubbed();
  app.tap(app.byText("Count"));
  await settled(app, 400);
  expect(app.text(byClass(app, "counted"))).toBe(
    "Counted 3 read, producers 1 then 0",
  );
  await app.destroy();
});

it("rejects a wait with AbortError when aborted", async () => {
  const app = stubbed();
  app.tap(app.byText("Wait"));
  await settled(app);
  expect(app.text(byClass(app, "waited"))).toBe("Waited waiting");
  app.tap(app.byText("Abort"));
  await settled(app);
  expect(app.text(byClass(app, "waited"))).toBe("Waited AbortError");
  await app.destroy();
});

it("passes a callback that native code calls", async () => {
  const app = stubbed();
  app.tap(app.byText("Steps"));
  await settled(app);
  expect(app.text(byClass(app, "stepped"))).toBe("Steps 100");
  await app.destroy();
});

it("creates, identifies, and closes native objects", async () => {
  const app = stubbed();
  app.tap(app.byText("Probe"));
  await settled(app);
  expect(app.text(byClass(app, "probed"))).toBe(
    "Probed same team kept 2 struck 0 lab 3, 5004 open then no GC",
  );
  expect(counts.probes).toBe(5003);
  await app.destroy();
});

it("passes a file, a date, and a URL, and gets a blob back", async () => {
  const app = stubbed();
  app.tap(app.byText("Stamp"));
  await settled(app);
  expect(app.text(byClass(app, "stamped"))).toBe(
    "Stamped text/plain a.txt|5|1000|example.com",
  );
  await app.destroy();
});

it("lets a test fire a native object's events", async () => {
  const app = stubbed();
  const probe = new NativeProbe("fired");
  const heard: Array<number> = [];
  const stop = probe.on("struck", (hits) => {
    heard.push(hits);
  });
  expect(app.natives.isObserved(probe, "struck")).toBe(true);
  app.natives.emit(probe, "struck", 4);
  app.natives.emit(made.at(-1) ?? {}, "struck", 5);
  expect(heard).toEqual([4, 5]);
  stop();
  expect(app.natives.isObserved(probe, "struck")).toBe(false);
  await app.destroy();
});

it("runs the web implementations when the test gives no stubs", async () => {
  const app = launch(start);
  expect(app.text(app.find((element) => element.localName === "h1"))).toBe(
    "Native code on Web",
  );
  app.tap(app.byText("Tap"));
  expect(app.text(byClass(app, "taps"))).toBe("Taps 1");
  app.tap(app.byText("Battery"));
  app.tap(
    app.find(
      (element) =>
        element.localName === "button" && app.text(element) === "Ping",
    ),
  );
  app.tap(app.byText("Steps"));
  app.tap(app.byText("Probe"));
  app.tap(app.byText("Stamp"));
  await settled(app, 10);
  expect(app.text(byClass(app, "battery"))).toBe("Battery 100%");
  expect(app.text(byClass(app, "pinged"))).toBe("Pinged 80, width measured");
  expect(app.text(byClass(app, "stepped"))).toBe("Steps 100");
  expect(app.text(byClass(app, "probed"))).toMatch(
    /^Probed same team kept 2 struck 2 lab 3, 5004 open then /,
  );
  expect(app.text(byClass(app, "stamped"))).toBe(
    "Stamped text/plain a.txt|5|text/plain|1000|example.com",
  );
  await app.destroy();
});

it("asks for contacts before counting them and follows the answer", async () => {
  const app = stubbed();
  await settled(app);
  expect(app.text(byClass(app, "people"))).toBe("People idle, contacts prompt");
  app.tap(app.byText("People"));
  await settled(app);
  expect(app.text(byClass(app, "people"))).toBe(
    "People NotAllowedError, contacts prompt",
  );
  expect(app.permissions.prompted).toEqual(["contacts"]);
  app.permissions.set("contacts", "granted");
  await settled(app);
  expect(app.text(byClass(app, "people"))).toBe(
    "People NotAllowedError, contacts granted",
  );
  app.tap(app.byText("People"));
  await settled(app);
  expect(app.text(byClass(app, "people"))).toBe("People 12, contacts granted");
  app.tap(app.byText("Settings"));
  expect(app.permissions.settingsOpened).toBe(1);
  await app.destroy();
});

it("runs a worker-enabled spec in a worker and refuses one that isn't", async () => {
  const app = launch(start);
  app.tap(app.byText("Hash"));
  for (let tries = 0; tries < 100; tries += 1) {
    await settled(app, 50);
    if (app.text(byClass(app, "hashed")) !== "Hashed hashing") break;
  }
  expect(app.text(byClass(app, "hashed"))).toBe(
    "Hashed main | worker 242 cfd26861 progress 2 order 1 2 1 2 3 3 lab NotSupportedError offered 242 124750 text 4 \u{C9} \u{E9} -1 1/1/70 15 1,234.5 one true",
  );
  await app.destroy();
});
