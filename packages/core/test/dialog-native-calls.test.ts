import { readFileSync } from "node:fs";
import path from "node:path";
import { runInThisContext } from "node:vm";
import { afterEach, expect, it, vi } from "vitest";
import type { Descriptor } from "#native/types";
import { nativeHost } from "#connection";
import { descriptor } from "#native/generate-js";
import { defineModule } from "#native/module";
import { parseSpec } from "#native/spec";
import { Reader } from "#native/wire";
import { dialogs, installDialogHost } from "#web/dialogs";

type Scale = {
  all: (values: Array<number>) => void;
  each: (step: () => number) => void;
  on: (type: "asked" | "noted", listener: () => number) => () => void;
};

type Page = {
  scale: Scale;
  alert: (message: string) => void;
  resume: () => void;
  invoke: () => number | null;
  ask: () => number | null;
  note: () => void;
  native: { each: () => void; all: () => void; dialog: () => void };
};

const file = path.join(
  import.meta.dirname,
  "fixtures",
  "specs",
  "scale.native.ts",
);

function open(): Page {
  const source = readFileSync(file, "utf8").replace(
    "  asked:",
    "  noted: Event<void>;\n  asked:",
  );
  const spec = parseSpec(file, source);
  if (spec == null) throw new Error("no spec");
  const { prelude, value } = descriptor(spec, false);
  const made = runInThisContext(
    `(() => {\nvar Dial;\n${prelude}\nreturn ${value};\n})()`,
  ) as Descriptor;
  const native: Page["native"] = {
    each: () => {},
    all: () => {},
    dialog: () => {},
  };
  let scratch = new ArrayBuffer(0);
  let callback = 0;
  let pageCalls = 0;
  const fromHost = (name: string, ...args: Array<unknown>): unknown => {
    const target = nativeHost()?.paused ?? nativeHost();
    const handler: unknown = target == null ? null : Reflect.get(target, name);
    return typeof handler === "function"
      ? Reflect.apply(handler, target, args)
      : undefined;
  };
  const inPageCall = (run: () => void): void => {
    pageCalls += 1;
    try {
      run();
    } finally {
      pageCalls -= 1;
    }
  };
  const host: Record<string, unknown> = {
    platform: "ios",
    isInPageCall: () => pageCalls > 0,
    nativeModule: () => 0,
    nativeObserve: () => {},
    nativeControl: () => 0,
    nativeScratch: (size: number) => {
      scratch = new ArrayBuffer(size);
      return scratch;
    },
    nativeCall: (id: number, first: number) => {
      const name = made.slots[id]?.name;
      if (name === "each") callback = first;
      if (name === "each" || name === "all") inPageCall(native[name]);
    },
    dialog: () => {
      fromHost("dialogPause");
      inPageCall(native.dialog);
      return "";
    },
  };
  const answer = (name: string, id: number): number | null => {
    const length = fromHost(name, id, null);
    if (typeof length !== "number") return null;
    const reader = new Reader(scratch, length);
    if (name === "nativeInvoke") reader.u8();
    return reader.i32();
  };
  vi.stubGlobal("__nativium", host);
  const installed = nativeHost();
  if (installed != null) installDialogHost(installed);
  vi.stubGlobal("location", { host: "app.test" });
  const slotOf = (name: string): number =>
    made.slots.findIndex((each) => each.name === name);
  const scale = Reflect.apply(defineModule, null, [
    "Scale",
    {},
    { ...made, define: () => {} },
  ]) as Scale;
  return {
    scale,
    native: Object.assign(native, {
      all: () => {
        throw fromHost("nativeError", "NotAllowedError", "The scale is off");
      },
    }),
    alert: dialogs({ isClosed: () => false, isSandboxed: () => false }).alert,
    resume: () => {
      while (fromHost("dialogResume") === true);
    },
    invoke: () => answer("nativeInvoke", callback),
    ask: () => answer("nativeEmit", slotOf("asked")),
    note: () => {
      fromHost("nativeEmit", slotOf("noted"), null);
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("throws a native call's own error after a dialog in the same task", () => {
  const { scale, alert, resume } = open();
  alert("first");
  expect(() => scale.all([1])).toThrow(
    expect.objectContaining({
      constructor: DOMException,
      name: "NotAllowedError",
      message: "The scale is off",
    }),
  );
  resume();
});

it("answers a native call's callback after a dialog in the same task", () => {
  const { scale, alert, native, resume, invoke } = open();
  const answers: Array<number | null> = [];
  native.each = () => {
    answers.push(invoke());
  };
  alert("first");
  scale.each(() => 5);
  resume();
  expect(answers).toEqual([5]);
});

it("answers the event that a native call raises after a dialog in the same task", () => {
  const { scale, alert, native, resume, ask } = open();
  const answers: Array<number | null> = [];
  native.each = () => {
    answers.push(ask());
  };
  scale.on("asked", () => 7);
  alert("first");
  scale.each(() => 5);
  resume();
  expect(answers).toEqual([7]);
});

it("runs no callback or listener while a dialog is open, or before the task that opened it ends", () => {
  const { scale, alert, native, resume, invoke, ask } = open();
  const order: Array<string> = [];
  const answers: Array<number | null> = [];
  scale.on("asked", () => {
    order.push("listener");
    return 1;
  });
  scale.each(() => {
    order.push("callback");
    return 1;
  });
  native.dialog = () => {
    answers.push(invoke(), ask());
    order.push("dialog");
  };
  alert("first");
  order.push("returned");
  answers.push(invoke(), ask());
  order.push("ended");
  resume();
  expect(answers).toEqual([null, null, null, null]);
  expect(order).toEqual([
    "dialog",
    "returned",
    "ended",
    "callback",
    "listener",
    "callback",
    "listener",
  ]);
});

it("keeps an event that needs no answer behind the events that arrived during the dialog", () => {
  const { scale, alert, native, resume, ask, note } = open();
  const order: Array<string> = [];
  scale.on("asked", () => {
    order.push("asked");
    return 1;
  });
  scale.on("noted", () => {
    order.push("noted");
    return 1;
  });
  native.dialog = () => {
    ask();
  };
  native.each = note;
  alert("first");
  scale.each(() => 5);
  order.push("returned");
  resume();
  expect(order).toEqual(["returned", "asked", "noted"]);
});

it("reports a listener that throws after a dialog, and runs the calls that waited behind it", () => {
  const { scale, alert, native, resume, ask } = open();
  const reported = vi.fn();
  vi.stubGlobal("reportError", reported);
  const order: Array<number> = [];
  scale.on("asked", () => {
    order.push(order.length + 1);
    if (order.length === 2) throw new Error("The second one failed");
    return order.length;
  });
  native.dialog = () => {
    for (let count = 0; count < 4; count++) ask();
  };
  alert("first");
  resume();
  expect(order).toEqual([1, 2, 3, 4]);
  expect(reported.mock.calls).toEqual([
    [expect.objectContaining({ message: "The second one failed" })],
  ]);
});
