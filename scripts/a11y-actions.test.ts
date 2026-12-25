import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { flowLogger } from "#oracle/a11y-pages";
import type { Outcome } from "./a11y-actions.ts";
import {
  closingOrder,
  eventsByStep,
  jdk,
  jdkHomes,
  runFlow,
} from "./a11y-actions.ts";
import { diff, SnapshotServer } from "./a11y-snapshot.ts";

it("finds a JDK 17 or later with a compiler among the system's and Gradle's JVMs when JAVA_HOME is unset, skipping a runtime without javac, as on a Linux host", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "jvms-"));
  const jvms = path.join(folder, "jvm");
  const gradle = path.join(folder, "gradle");
  const homes: Array<[string, string, boolean]> = [
    [path.join(jvms, "java-11-openjdk"), "11.0.2", true],
    [path.join(jvms, "java-25-openjdk"), "25.0.1", false],
    [path.join(gradle, "eclipse_adoptium-21"), "21.0.13", true],
  ];
  for (const [home, version, hasCompiler] of homes) {
    mkdirSync(path.join(home, "bin"), { recursive: true });
    writeFileSync(path.join(home, "release"), `JAVA_VERSION="${version}"\n`);
    if (hasCompiler) writeFileSync(path.join(home, "bin", "javac"), "");
  }
  const found = jdkHomes({}, jvms, gradle).filter((home) =>
    home.startsWith(folder),
  );
  expect(found.toSorted((a, b) => a.localeCompare(b))).toEqual(
    homes.map(([home]) => home).toSorted((a, b) => a.localeCompare(b)),
  );
  expect(jdk(found)).toBe(path.join(gradle, "eclipse_adoptium-21"));
  expect(() => jdk(found.filter((home) => !home.startsWith(gradle)))).toThrow(
    "no JDK 17 or later found",
  );
});

it("puts each step's events in the order they fired, whatever order their requests arrive in", () => {
  const listeners = new Map<string, (event: { target: object }) => void>();
  const sent: Array<string> = [];
  class Element {
    id = "summary";
  }
  runInNewContext(flowLogger("/log/disclosure"), {
    Element,
    document: {
      addEventListener: (
        type: string,
        listener: (event: { target: object }) => void,
      ) => listeners.set(type, listener),
    },
    fetch: (_url: string, { body }: { body: string }) => {
      sent.push(body);
    },
  });
  const target = new Element();
  const fired = ["focusin", "click", "toggle"];
  for (const type of fired) listeners.get(type)?.({ target });
  const [focus = "", click = "", toggle = ""] = sent;
  listeners.get("click")?.({ target });
  const names = fired.map((type) => `${type} summary`);
  for (const arrived of [
    [focus, click, toggle],
    [click, focus, toggle],
    [focus, toggle, click],
  ])
    expect(
      eventsByStep(["step 0", ...arrived, "step 1", sent.at(-1) ?? ""]),
    ).toEqual(
      new Map([
        [0, names],
        [1, ["click summary"]],
      ]),
    );
});

it("leaves an event that arrives after its step ended, or never, out of that step, so the step differs from the reference", () => {
  const steps = ["1 focusin a", "2 click a", "3 toggle a", "4 click b"];
  const [focus = "", click = "", toggle = "", next = ""] = steps;
  const onTime = [
    [0, ["focusin a", "click a", "toggle a"]],
    [1, ["click b"]],
  ];
  expect([
    ...eventsByStep(["step 0", focus, click, toggle, "step 1", next]),
  ]).toEqual(onTime);
  expect([
    ...eventsByStep(["step 0", focus, toggle, "step 1", next, click]),
  ]).toEqual([
    [0, ["focusin a", "1 earlier events missing here", "toggle a"]],
    [1, ["late, from an earlier step: click a", "click b"]],
  ]);
  expect([
    ...eventsByStep(["step 0", focus, click, "step 1", toggle, next]),
  ]).toEqual([
    [0, ["focusin a", "click a"]],
    [1, ["toggle a", "click b"]],
  ]);
  expect([...eventsByStep(["step 0", focus, click, "step 1", next])]).toEqual([
    [0, ["focusin a", "click a"]],
    [1, ["1 earlier events missing here", "click b"]],
  ]);
});

it("fails a flow when an extra event arrives after its last step has been read", async () => {
  const server = new SnapshotServer();
  await server.start();
  const extra: { sent?: Promise<void> } = {};
  const perform = async (
    _serial: string,
    _steps: unknown,
    log = "",
  ): Promise<Outcome> => {
    const send = async (body: string, wait = 0): Promise<void> => {
      await delay(wait);
      await fetch(log, { method: "POST", body });
    };
    await send("step 0");
    await send("1 click close");
    extra.sent = send("2 click close", 900);
    return { elements: null, steps: [[]] };
  };
  try {
    const steps = [{ action: "click" as const, find: "Close" }];
    expect(await runFlow("", server, "closing", steps, perform)).toEqual([
      "  click close",
      "  click close",
    ]);
    await extra.sent;
  } finally {
    server.close();
  }
});

function compared(actual: Array<string>): Array<string> {
  return diff(
    closingOrder(["  click close", "  close dialog", "  toggle dialog"]),
    closingOrder(actual),
  );
}

it("accepts a closing dialog's close and toggle events in either order, as Chromium fires them, and nothing else about them", () => {
  expect(
    compared(["  click close", "  toggle dialog", "  close dialog"]),
  ).toEqual([]);
  expect(compared(["  click close", "  close dialog"])).toEqual([
    "-   toggle dialog",
  ]);
  expect(compared(["  click close", "  toggle dialog"])).toEqual([
    "-   close dialog",
  ]);
  expect(
    compared(["  toggle dialog", "  click close", "  close dialog"]),
  ).not.toEqual([]);
  expect(compared(["  click close", "  close dialog", "  toggle pop"])).toEqual(
    ["+   toggle pop", "-   toggle dialog"],
  );
});
