import type { HostEnv } from "#host";

export const HUB_PATH = "/__nativium";
export const TOKEN_PARAMETER = "token";
export const APP_NOT_STARTED = "the app has not started";
export const DEV_AUTH_SCHEME = "nativium-auth";
export const AUTH_REPORTER = Symbol.for("nativium.auth");
export const INSPECTOR_PATH = "/__nativium/inspector";
export const SOURCE_MAP_PATH = "/__nativium/map";
export const CLIENT_PATH = "/__nativium/client.js";
export const RELEASE_DRIVER = Symbol.for("nativium.driver");
export const RELEASE_PLATFORM = Symbol.for("nativium.release-platform");

export type Platform = "ios" | "android" | "web" | "headless";

export const OPERATIONS = {
  tree: {
    args: "[selector]",
    summary:
      "Prints the element tree with each element's tag, classes, label, text, and layout box, starting at the matched element or the root.",
  },
  a11y: {
    args: "",
    summary: "Prints the accessibility tree that the core computes.",
  },
  reader: {
    args: "",
    summary:
      "Prints the accessibility tree the platform's screen reader sees, as the platform's own objects report it. For each surface, `next` and `previous` list the elements in the order that swiping forward and back reaches them. An iframe's entry is named from its `title`. When the frame's page has the app's origin (or comes from `srcdoc`), the entry's `contents` lists the headings, links, and controls in that page, with their boxes in viewport coordinates. On iOS, `tables` lists each data table the way VoiceOver's table protocol answers for it: the row and column counts, the cell at each position, the row and column ranges of each cell, and the header cells of each row and column.",
  },
  layout: {
    args: "[selector]",
    summary:
      "Prints the border box of the matched element in viewport coordinates.",
  },
  styles: {
    args: "[selector] [property...]",
    summary:
      "Prints computed values for the matched element, either the properties you name or a default set.",
  },
  screenshot: {
    args: "[selector] [dx] [dy]",
    summary:
      "Saves a PNG screenshot of the device. With a selector, it first scrolls that container by the given distances, as `scroll` does. It then takes the screenshot in the same frame, so that the image shows the page at that exact offset, even when the offset is fractional.",
  },
  autoplay: {
    args: "",
    summary:
      "Lets media elements and Web Audio start without a user activation until the app reloads, the way Chromium's `--autoplay-policy=no-user-gesture-required` switch does. It's for tests: only dev builds and builds with the driver have it.",
  },
  tap: {
    args: "<selector> | <x> <y>",
    summary:
      "Taps the center of the matched element, or a point, through the host's own touch handling. A tap that lands on an iframe goes into the frame's web view as a real touch, so the page inside the frame receives it (on iOS, only in debug builds).",
  },
  drag: {
    args: "<x1> <y1> <x2> <y2> [ms]",
    summary:
      "Drags one finger in a straight line from one point to another over `ms` milliseconds (300 by default). The drag goes through the platform's own touch handling, so that native views receive it the way they would a real touch.",
  },
  type: {
    args: "<selector> <text...>",
    summary:
      "Types text into the matched input, textarea, or editable element, where `\\n` starts a new line. Text for an editable element goes in through the platform keyboard's input path. When the selector matches an iframe, the text goes to whichever field has focus inside the frame.",
  },
  compose: {
    args: "<selector> <text> [marked...]",
    summary:
      "Composes text in the matched editable element through the platform's input method, the way a Japanese, Chinese, or Korean keyboard does. Each `marked` string replaces the marked text in turn, and then `text` commits the composition.",
  },
  key: {
    args: "<Enter | Space | Tab | Backspace | Undo | Redo | Code+Code...> [shift | hold]",
    summary:
      "Presses keys on a hardware keyboard. Name a key (`Enter`, `Space`, or `Tab`, with Shift if you add `shift`), or join physical key codes with `+`, as in `ControlLeft+KeyA`, to hold the earlier keys while the last one is pressed. Add `hold` to hold the last key long enough to repeat. The keys go to the focused element through the host's own key handling. In an editable element, `Backspace`, `Undo`, and `Redo` go through the platform keyboard's input handling and its undo manager.",
  },
  scroll: {
    args: "[selector] [dx] [dy]",
    summary:
      "Scrolls a container (the page by default) by the given distances.",
  },
  eval: {
    args: "<expression>",
    summary:
      "Evaluates a JavaScript expression in the app and prints the result as JSON.",
  },
  logs: {
    args: "[count]",
    summary: "Prints the most recent console entries (50 by default).",
  },
  clock: {
    args: "[pause | resume | advance <ms> | now]",
    summary:
      "Pauses, resumes, or advances the app's clock, which drives timers, `performance.now()`, and animations.",
  },
  perf: {
    args: "",
    summary: "Prints statistics about recent flushes from the DOM to the core.",
  },
  frames: {
    args: "[selector] [dy] [ms]",
    summary:
      "Scrolls a container over a distance and duration on the display link and reports the long and dropped frames.",
  },
  prefer: {
    args: "[dark=<bool>] [font-scale=<n>] [reduced-motion=<bool>] [width=<px>] [height=<px>]",
    summary:
      "Changes the device's preferences (dark mode, text scale, reduced motion, and, where the viewport can change, its size).",
  },
  surfaces: {
    args: "",
    summary: "Lists the native overlays that are currently presented.",
  },
  dismiss: {
    args: "[reason]",
    summary: "Dismisses the topmost overlay the way a user would.",
  },
  select: {
    args: "<title>",
    summary: "Selects the item with this title in the open menu.",
  },
  longpress: {
    args: "<selector>",
    summary:
      "Long-presses the matched element, which opens its context menu if it has one.",
  },
  pick: {
    args: "<file>...",
    summary:
      "Completes a file picker that is already open with these files, the same way the host handles a user's own pick.",
  },
  choose: {
    args: "<value>",
    summary:
      "Completes a date, time, color, or contact picker that is already open with this value, the same way the host handles the user's own choice. For a contact picker, the value is a JSON array of contacts, each with an optional `name` string and optional `email` and `tel` arrays. `[]` cancels the picker.",
  },
  answer: {
    args: "<accept|dismiss> [text]",
    summary:
      "Answers the open alert, confirm, or prompt dialog the same way a user would. When it accepts a prompt, the prompt returns the text if one is given, or else what its field holds.",
  },
  goto: {
    args: "<url>",
    summary:
      "Navigates to a URL, through the SvelteKit router when the app uses it.",
  },
  back: { args: "", summary: "Goes back one entry in the history." },
  forward: { args: "", summary: "Goes forward one entry in the history." },
  url: { args: "", summary: "Prints the current URL." },
} as const satisfies Record<string, { args: string; summary: string }>;

export type Op = keyof typeof OPERATIONS;

export const OPS = Object.keys(OPERATIONS) as Array<Op>;

export type Device = {
  name: string;
  platform: Platform;
  app?: string;
  id?: string;
  isPrerendering?: boolean;
};

export const ENGINE_URL = "nativium-dev:engine";
export const ENGINE_GLOBAL = "__nativiumEngine";

export type Log = {
  level: string;
  text: string;
  time: number;
  isUncaught?: boolean;
};

export type DevEvent =
  | { type: "connect" | "disconnect"; time: number; device: Device }
  | {
      type: "log";
      time: number;
      device: Device;
      level: string;
      text: string;
      frame?: string;
    }
  | {
      type: "update";
      time: number;
      device: Device;
      kind: "update" | "full-reload";
      paths: Array<string>;
    };

export const MODULE_CONTEXT = [
  "__vite_ssr_exports__",
  "__vite_ssr_import_meta__",
  "__vite_ssr_import__",
  "__vite_ssr_dynamic_import__",
  "__vite_ssr_exportAll__",
  "__vite_ssr_exportName__",
  "__rolldown_runtime__",
];
export const MODULE_PREFIX = `(async function (${MODULE_CONTEXT.join(", ")}) {"use strict";`;

export type Message =
  | {
      channel: "hello";
      role: "device";
      device: Device;
      modules?: Array<string>;
    }
  | { channel: "hello"; role: "controller" }
  | {
      channel: "start";
      entry: string;
      root: string;
      driver: string;
      globals: string;
    }
  | { channel: "vite"; payload: unknown }
  | { channel: "devices"; devices?: Array<Device> }
  | {
      channel: "drive";
      id: number;
      op: Op;
      args: Array<string>;
      target?: string;
    }
  | { channel: "result"; id: number; value: unknown }
  | { channel: "result"; id: number; error: string }
  | { channel: "log"; device?: string; log: Log }
  | { channel: "family"; name: string }
  | { channel: "auth"; callback: string }
  | { channel: "inspect"; session: number; message?: string }
  | { channel: "overlay"; text: string; frame?: string | undefined }
  | { channel: "activated" }
  | { channel: "subscribe" }
  | { channel: "event"; event: DevEvent };

export function isOp(name: string): name is Op {
  return Object.hasOwn(OPERATIONS, name);
}

export function pointOf(args: Array<string>): { x: number; y: number } | null {
  if (args.length !== 2) return null;
  const [x, y] = args.map(Number);
  if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y))
    return null;
  return { x, y };
}

export function dragOf(args: Array<string>): {
  from: [x: number, y: number];
  to: [x: number, y: number];
  duration: number;
} {
  const [x, y, toX, toY, duration = 300] = args.map(Number);
  if (x == null || y == null || toX == null || toY == null)
    throw new Error("drag needs <x1> <y1> <x2> <y2>");
  for (const value of [x, y, toX, toY, duration])
    if (!Number.isFinite(value))
      throw new TypeError(`drag needs numbers, not ${args.join(" ")}`);
  return { from: [x, y], to: [toX, toY], duration };
}

export function preferences(args: Array<string>): HostEnv {
  const env: HostEnv = {};
  for (const arg of args) {
    const [key, value = ""] = arg.split("=", 2);
    const isOn = value !== "false" && value !== "0";
    switch (key) {
      case "dark": {
        env.dark = isOn;
        break;
      }
      case "reduced-motion": {
        env.reducedMotion = isOn;
        break;
      }
      case "font-scale": {
        env.fontScale = Number(value);
        break;
      }
      case "width":
      case "height": {
        env[key] = Number(value);
        break;
      }
      default: {
        throw new Error(`unknown preference ${arg}`);
      }
    }
  }
  return env;
}
