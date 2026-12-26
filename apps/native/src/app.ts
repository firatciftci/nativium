import type { ViewProps } from "@nativium/core/native";
import EastCamera from "@east/camera";
import {
  openPermissionSettings,
  permissionDetails,
  secureStorage,
} from "@nativium/core/native";
import WestCamera from "@west/camera";
import type { Asked } from "./lab.native.ts";
import type { Meter } from "./meter.native.ts";
import Contacts from "./contacts.native.ts";
import Device, { Probe } from "./device.native.ts";
import Hasher from "./hasher.native.ts";
import Lab from "./lab.native.ts";
import meterView from "./meter.native.ts";
import "./action.ts";
import "./card.ts";
import "./volume.ts";

const LINES = [
  "volume",
  "pinged",
  "battery",
  "ticks",
  "taps",
  "counted",
  "waited",
  "stepped",
  "probed",
  "stamped",
  "people",
  "hashed",
  "late",
  "cameras",
  "nested",
  "sized",
  "shaded",
  "posted",
  "apart",
  "ordered",
  "kept",
  "heard",
];

const LATE = 6000;

const MANY = Array.from({ length: 20_000 }, (_, index) => index);

function describe({ label, answer, total, before, after }: Asked): string {
  return [label.length, answer, total, before, after].join(" ");
}

function nested(done: (line: string) => void): void {
  const long = "inner".repeat(200);
  const bytes = new Uint8Array(1024).fill(1);
  const growing = new Uint8Array(
    new ArrayBuffer(1024, { maxByteLength: 4096 }),
  );
  growing.fill(1);
  const order: Array<string> = [];
  let moved = "";
  const move = (): string => {
    try {
      structuredClone(bytes.buffer, { transfer: [bytes.buffer] });
      return "moved";
    } catch (error) {
      return error instanceof Error ? error.name : String(error);
    }
  };
  const stopAsked = Lab.on("asked", (label) => {
    if (label === "deep") return "bottom";
    if (label === long)
      return `<${describe(Lab.ask("deep", [1], new Uint8Array([7])))}>`;
    if (label === "outer") {
      const inner = Lab.ask(long, MANY, new Uint8Array([1, 2]));
      bytes.fill(2);
      moved = move();
      return `(${describe(inner)})`;
    }
    if (label === "growing") {
      growing.fill(3);
      growing.buffer.resize(0);
      return "shrunk";
    }
    return label;
  });
  const relayed = Lab.relay("sync", (label) => `${label} relayed`);
  const lines: Array<string> = [];
  const stopInterrupted = Lab.on("interrupted", () => {
    order.push("interrupted");
    Lab.ask("thief", [9, 9, 9], new Uint8Array([9]));
    setTimeout(() => {
      stopAsked();
      stopInterrupted();
      const [outer, grown, late] = lines;
      done(
        `Nested ${outer} | ${moved} then ${move()} | ${grown} | ${late} | ${order.join(" ")} | ${relayed}`,
      );
    }, 0);
    return 1;
  });
  lines.push(
    describe(Lab.ask("outer", [1, 2, 3], bytes)),
    describe(Lab.ask("growing", [4], growing)),
  );
  Lab.interrupt();
  const end = performance.now() + 200;
  while (performance.now() < end);
  lines.push(describe(Lab.ask("late", MANY, new Uint8Array([5]))));
  Lab.ask("task", MANY, new Uint8Array([5]));
  order.push("task");
}

function posted(done: (line: string) => void): void {
  const order: Array<string> = [];
  const stops = [
    Lab.on("noted", (note) => {
      order.push(note);
    }),
    Lab.on("measured", (level) => {
      order.push(String(level));
    }),
    Lab.on("interrupted", () => {
      order.push("interrupted");
      setTimeout(() => {
        for (const stop of stops) stop();
        const held = Lab.held() < 100 ? "free" : "held";
        done(`Posted ${order.join(" ")} | ${held}`);
      }, 0);
      return 1;
    }),
  ];
  Lab.burst();
  const end = performance.now() + 200;
  while (performance.now() < end);
  Lab.weigh([]);
  order.push("task");
}

function ordered(done: (line: string) => void): void {
  const heard: Array<string> = [];
  const stops = [
    Lab.on("noted", (note) => {
      heard.push(note);
    }),
    Lab.on("asked", (label) => {
      heard.push(label);
      return label;
    }),
  ];
  Lab.overtake();
  heard.push("returned");
  setTimeout(() => {
    for (const stop of stops) stop();
    done(`Ordered ${heard.join(" ")}`);
  }, 100);
}

function apart(done: (line: string) => void): void {
  const heard: Array<string> = [];
  const stop = Lab.on("asked", (label) => {
    heard.push(label);
    return label;
  });
  let refusal = "nothing";
  try {
    Lab.refuse("no");
  } catch (error) {
    refusal =
      error instanceof DOMException
        ? `${error.name} ${error.message}`
        : String(error);
  }
  const asked = Lab.ask("asked", MANY, new Uint8Array(1024).fill(1));
  const facts = [
    describe(asked),
    Hasher.sum(MANY),
    Hasher.thread,
    refusal,
    `heard ${heard.length}`,
  ];
  setTimeout(() => {
    stop();
    done(`Apart ${facts.join(" | ")} then ${heard.join(" ")}`);
  }, 100);
}

async function first(stream: ReadableStream<string>): Promise<string> {
  const reader = stream.getReader();
  const { value = "nothing" } = await reader.read();
  await reader.cancel();
  return value;
}

async function later(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function churn(): void {
  for (let index = 0; index < 10_000; index += 1) {
    const each = new Probe(`probe ${index}`);
    if (index % 2 === 0) each.close();
  }
}

function isTeamed(lead: Probe): boolean {
  const team = Device.team({ lead, size: 3 });
  return team.length === 3 && team[0] === lead && team[1] instanceof Probe;
}

function weighed(lead: Probe): number {
  const spawned = Lab.spawn("lab");
  spawned.hit();
  return spawned instanceof Probe ? Lab.weigh([lead, spawned]) : -1;
}

function tone(): string {
  const rate = 8000;
  const samples = rate * 2;
  const data = new DataView(new ArrayBuffer(44 + samples));
  for (const [at, text] of [
    [0, "RIFF"],
    [8, "WAVEfmt "],
    [36, "data"],
  ] as const)
    for (const [index, letter] of [...text].entries())
      data.setUint8(at + index, letter.codePointAt(0) ?? 0);
  data.setUint32(4, 36 + samples, true);
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, rate, true);
  data.setUint32(28, rate, true);
  data.setUint16(32, 1, true);
  data.setUint16(34, 8, true);
  data.setUint32(40, samples, true);
  for (let index = 0; index < samples; index += 1)
    data.setUint8(44 + index, 128 + Math.round(Math.sin(index / 3) * 40));
  return URL.createObjectURL(new Blob([data.buffer], { type: "audio/wav" }));
}

function work(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end);
}

export default function app(body: HTMLElement): () => void {
  const row = (...labels: Array<string>): string =>
    `<div class="actions">${labels.map((label) => `<button>${label}</button>`).join(" ")}</div>`;
  body.innerHTML = `<main><h1></h1> <native-volume class="slider" style="display: block; align-self: stretch" aria-label="Volume"></native-volume> <p class="volume"></p> <native-action text="Send"></native-action> <native-card content="note" style="display: block; align-self: stretch"></native-card> <div id="note"><p>Notes from the page</p></div> ${row("Tap", "Battery", "Tick", "Reset")} <div class="meter" style="align-self: stretch"></div> <p class="pinged"></p> ${row("Ping")} ${row("Count", "Wait", "Abort", "Steps")} ${row("Probe", "Stamp")} ${row("People", "Settings", "Hash", "Late", "Nest", "Size", "Shade", "Post", "Apart", "Order")} ${row("Keep", "Kept", "Stay")} <button id="hear">Hear</button> ${LINES.slice(
    2,
  )
    .map((line) => `<p class="${line}"></p>`)
    .join(" ")}</main>`;
  const line = (name: string, text: string): void => {
    const found = body.querySelector(`.${name}`);
    if (found != null) found.textContent = text;
  };
  const button = (label: string): HTMLButtonElement => {
    for (const each of body.querySelectorAll("button"))
      if (each.textContent === label) return each;
    throw new Error(`no ${label} button`);
  };
  const on = (label: string, run: () => unknown): void =>
    button(label).addEventListener("click", () => void run());

  let volume = 40;
  let access = "unknown";
  let people = "idle";
  let ticks = 0;
  let stopTicks: (() => void) | null = null;
  let waiting: AbortController | null = null;
  const page = crypto.randomUUID();
  const lastPage = localStorage.getItem("late-page");
  const late: Array<Promise<string>> = [];
  const stops: Array<() => void> = [];

  body.querySelector("h1")?.append(`Native code on ${Device.model()}`);
  const showPeople = (): void =>
    line("people", `People ${people}, contacts ${access}`);
  const showTaps = (): void => line("taps", `Taps ${Device.taps}`);
  line("pinged", "Pinged idle");
  line("battery", "Battery unknown");
  line("ticks", "Ticks 0");
  line("counted", "Counted idle");
  line("waited", "Waited idle");
  line("stepped", "Steps none");
  line("probed", "Probed idle");
  line("stamped", "Stamped idle");
  line("hashed", "Hashed idle");
  line("late", "Late idle");
  line(
    "cameras",
    `Cameras ${EastCamera.describe({ east: "one" })}, ${WestCamera.describe({ west: "two" })}`,
  );
  line("nested", "Nested idle");
  line("sized", "Sized idle");
  line("shaded", "Shaded idle");
  line("posted", "Posted idle");
  line("apart", "Apart idle");
  line("ordered", "Ordered idle");
  line("kept", "Kept idle");
  line("heard", "Heard idle");
  const { audioSession } = navigator as Navigator & {
    audioSession?: { type: string };
  };
  if (audioSession != null && localStorage.getItem("stayed") != null) {
    audioSession.type = "transient";
    Lab.isTransient();
  }
  showPeople();
  showTaps();

  let isResizing = false;
  let onSized: (() => void) | null = null;
  const gauge = body.querySelector<HTMLElement>(".meter") ?? body;
  const resize = (): void => {
    gauge.style.fontSize = gauge.style.fontSize === "" ? "32px" : "";
    gauge.getBoundingClientRect();
  };
  const meterProps = (): ViewProps<Meter> => ({
    level: volume,
    label: "Level",
    onpinged: ({ level }: { level: number }) => {
      if (late.length > 0) late.push(Lab.finish(page, LATE));
      if (isResizing) resize();
      return Math.round(level * 2);
    },
    onsized: () => onSized?.(),
  });
  const slider = body.querySelector("native-volume");
  if (slider != null) {
    slider.value = volume;
    slider.addEventListener("change", () => setVolume(slider.value));
  }
  const meter = meterView.mount(gauge, meterProps());
  function setVolume(value: number): void {
    volume = value;
    line("volume", `Volume ${volume}`);
    if (slider != null) slider.value = volume;
    meter?.update(meterProps());
  }
  line("volume", `Volume ${volume}`);

  on("Tap", () => {
    Device.haptic("medium");
    showTaps();
  });
  on("Battery", async () => {
    const battery = await Device.battery();
    line("battery", `Battery ${Math.round(battery * 100)}%`);
  });
  const tick = button("Tick");
  tick.addEventListener("click", () => {
    if (stopTicks == null) {
      stopTicks = Device.on("tick", (detail) => {
        ticks = detail.count;
        line("ticks", `Ticks ${ticks}`);
      });
      tick.textContent = "Stop";
    } else {
      stopTicks();
      stopTicks = null;
      tick.textContent = "Tick";
    }
  });
  on("Reset", () => slider?.reset());
  on("Ping", async () => {
    if (meter == null) return;
    const answer = meter.methods.ping();
    const width = await meter.methods.currentWidth();
    line(
      "pinged",
      `Pinged ${answer}, width ${width > 0 ? "measured" : "zero"}`,
    );
  });
  on("Count", async () => {
    line("counted", "Counted counting");
    const reader = Device.count(50).getReader();
    let last = 0;
    for (let index = 0; index < 3; index += 1) {
      const { value } = await reader.read();
      last = value ?? last;
    }
    const during = Device.producers();
    await reader.cancel();
    await new Promise((resolve) => setTimeout(resolve, 300));
    line(
      "counted",
      `Counted ${last} read, producers ${during} then ${Device.producers()}`,
    );
  });
  on("Wait", async () => {
    waiting = new AbortController();
    line("waited", "Waited waiting");
    try {
      await Device.wait(5000, waiting.signal);
      line("waited", "Waited done");
    } catch (error) {
      line(
        "waited",
        `Waited ${error instanceof Error ? error.name : String(error)}`,
      );
    }
  });
  on("Abort", () => waiting?.abort());
  on("Steps", async () => {
    line("stepped", `Steps ${await Device.steps(4, (index) => index * 10)}`);
  });
  on("Probe", async () => {
    line("probed", "Probed probing");
    const kept = new Probe("kept");
    let struck = 0;
    kept.on("struck", (hits) => {
      struck = hits;
    });
    kept.hit();
    kept.hit();
    const isSame = Device.same(kept) === kept;
    const summary = `${isSame ? "same" : "different"} ${isTeamed(kept) ? "team" : "no team"} ${kept.label} ${kept.hits} struck ${struck} lab ${weighed(kept)}`;
    churn();
    const open = Device.probes();
    kept.close();
    const collect = (globalThis as { gc?: () => void }).gc;
    let after = "no GC";
    if (collect != null) {
      await later();
      collect();
      await later();
      after = String(Device.probes());
    }
    line("probed", `Probed ${summary}, ${open} open then ${after}`);
  });
  on("Stamp", async () => {
    const file = new File(["hello"], "a.txt", { type: "text/plain" });
    const blob = Device.stamp(
      file,
      new Date(1000),
      new URL("https://example.com/x"),
    );
    line("stamped", `Stamped ${blob.type} ${await blob.text()}`);
  });
  on("People", async () => {
    try {
      people = String(await Contacts.count());
    } catch (error) {
      people = error instanceof Error ? error.name : String(error);
    }
    const details = await permissionDetails("contacts");
    access = details.state;
    showPeople();
  });
  on("Settings", async () => openPermissionSettings());
  on("Hash", () => {
    line("hashed", "Hashed hashing");
    const worker = new Worker(new URL("hash.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.addEventListener("message", (event: MessageEvent<string>) => {
      line("hashed", `Hashed ${Hasher.thread} | ${event.data}`);
      worker.terminate();
    });
    worker.postMessage([104, 105, 33]);
  });

  on("Late", async () => {
    line("late", "Late waiting");
    localStorage.setItem("late-page", page);
    for (let index = 0; index < 20; index += 1)
      late.push(Lab.finish(page, LATE), first(Lab.trickle(page, LATE)));
    let own = 0;
    let crossed = 0;
    const labels = await Promise.all(late);
    for (const label of labels)
      if (label === page) own += 1;
      else if (label === lastPage) crossed += 1;
    line(
      "late",
      `Late ${own} of ${labels.length} from this page, ${crossed} from the last`,
    );
  });

  on("Keep", () => {
    localStorage.setItem("kept-page", page);
    setTimeout(() => {
      setTimeout(() => {
        work(1000);
        sessionStorage.setItem("kept", page);
        void secureStorage.set("kept", page);
        void Lab.keep("kept-now", page, 0);
        void Lab.keep("kept-later", page, 1500);
      }, 0);
      location.reload();
      work(300);
    }, 0);
  });
  on("Kept", async () => {
    const saved = {
      session: sessionStorage.getItem("kept"),
      secure: await secureStorage.get("kept"),
      now: Lab.kept("kept-now"),
      later: Lab.kept("kept-later"),
    };
    const keeper = localStorage.getItem("kept-page");
    const kept = Object.entries(saved).filter(([, text]) => text === keeper);
    line("kept", `Kept ${kept.map(([name]) => name).join(" ")}`);
  });

  on("Stay", () => {
    localStorage.setItem("stayed", "yes");
    setTimeout(() => {
      setTimeout(() => Lab.stay(6000), 0);
      location.reload();
    }, 0);
  });
  on("Hear", async () => {
    localStorage.removeItem("stayed");
    const sound = new Audio(tone());
    await sound.play();
    line("heard", `Heard ${Lab.isTransient() ? "transient" : "other"}`);
    sound.pause();
  });

  on("Nest", () => nested((text) => line("nested", text)));
  on("Size", () => {
    const order: Array<string> = [];
    onSized = () => {
      onSized = null;
      line("sized", `Sized ${[...order, "sized"].join(" ")}`);
    };
    isResizing = true;
    meter?.methods.ping();
    isResizing = false;
    order.push("task");
  });
  const dark = matchMedia("(prefers-color-scheme: dark)");
  on("Shade", () => {
    dark.addEventListener(
      "change",
      () => {
        line("shaded", "Shaded and back");
        meter?.methods.shade(false);
      },
      { once: true },
    );
    isResizing = true;
    meter?.methods.shade(true);
    isResizing = false;
    setTimeout(() => {
      body.dataset.shade = "changed";
    }, 1000);
  });
  on("Post", () => posted((text) => line("posted", text)));
  on("Apart", () => apart((text) => line("apart", text)));
  on("Order", () => ordered((text) => line("ordered", text)));

  let watched: PermissionStatus | null = null;
  const follow = (): void => {
    access = watched?.state ?? access;
    showPeople();
  };
  const watch = async (): Promise<void> => {
    try {
      watched = await navigator.permissions.query({
        name: "contacts" as PermissionName,
      });
      watched.addEventListener("change", follow);
      follow();
    } catch {
      const details = await permissionDetails("contacts");
      access = details.state;
      showPeople();
    }
  };
  void watch();
  stops.push(() => watched?.removeEventListener("change", follow));

  return () => {
    stopTicks?.();
    for (const stop of stops) stop();
    meter?.close();
    body.replaceChildren();
  };
}
