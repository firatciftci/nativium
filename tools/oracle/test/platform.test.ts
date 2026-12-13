import type { DeviceSystem } from "@nativium/core/internal/headless";
import { internals, nodeIdOf } from "@nativium/core/internal/headless";
import { didHostKey, hostInput } from "@nativium/core/internal/renderer";
import manifest from "@nativium/core/package.json" with { type: "json" };
import { installWindow, render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import type { PlatformTools } from "#platform-probes";
import { platformProbes } from "#platform-probes";
import Empty from "./Empty.svelte";

type Capture = {
  browser: string;
  os: string;
  model?: string;
  userAgent: string;
  probes: Record<string, unknown>;
};

const app = render(Empty);
installWindow();

const shared: PlatformTools = {
  edit(field, text) {
    if (text != null) app.type(field, text);
    else if (
      field instanceof HTMLInputElement ||
      field instanceof HTMLTextAreaElement
    ) {
      hostInput(nodeIdOf(field), field.value.slice(0, -1));
      app.settle();
    }
  },
  press(key) {
    const active = document.activeElement;
    if (
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement && active.type === "text")
    )
      app.press(active, key);
    else app.hardwareKey(key);
  },
};

const PUNCTUATION: Record<string, [string, string]> = {
  Minus: ["-", "_"],
  Equal: ["=", "+"],
  BracketLeft: ["[", "{"],
  BracketRight: ["]", "}"],
  Backslash: ["\\", "|"],
  Semicolon: [";", ":"],
  Quote: ["'", '"'],
  Backquote: ["`", "~"],
  Comma: [",", "<"],
  Period: [".", ">"],
  Slash: ["/", "?"],
  Space: [" ", " "],
  Digit1: ["1", "!"],
  Digit2: ["2", "@"],
  Digit3: ["3", "#"],
  Digit4: ["4", "$"],
  Digit5: ["5", "%"],
  Digit6: ["6", "^"],
  Digit7: ["7", "&"],
  Digit8: ["8", "*"],
  Digit9: ["9", "("],
  Digit0: ["0", ")"],
  NumpadAdd: ["+", "+"],
  NumpadSubtract: ["-", "-"],
  NumpadMultiply: ["*", "*"],
  NumpadDivide: ["/", "/"],
  NumpadEnter: ["Enter", "Enter"],
};

const MODIFIER_KEYS: Record<string, [string, number]> = {
  ShiftLeft: ["Shift", 1],
  ShiftRight: ["Shift", 1],
  ControlLeft: ["Control", 2],
  ControlRight: ["Control", 2],
  AltLeft: ["Alt", 4],
  AltRight: ["Alt", 4],
  MetaLeft: ["Meta", 8],
  MetaRight: ["Meta", 8],
  CapsLock: ["CapsLock", 16],
  NumLock: ["NumLock", 32],
};

const device = { locks: 0 };

function keyOf(code: string, state: number, hasNumLock: boolean): string {
  const isShift = (state & 1) !== 0;
  if (/^Key[A-Z]$/.test(code)) {
    const letter = code.slice(3);
    return isShift === ((state & 16) !== 0) ? letter.toLowerCase() : letter;
  }
  const typed = PUNCTUATION[code];
  if (typed != null) return typed[isShift ? 1 : 0];
  const pad = code === "NumpadDecimal" ? "." : /^Numpad(\d)$/.exec(code)?.[1];
  if (pad != null)
    return hasNumLock && (state & 32) === 0 ? "Unidentified" : pad;
  if (code === "NumLock" && !hasNumLock) return "Clear";
  return MODIFIER_KEYS[code]?.[0] ?? code;
}

function isEditable(element: Element | null): element is HTMLElement {
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && element.type === "text") ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
}

function gboardCommit(text: string): void {
  const field = document.activeElement;
  if (
    field instanceof HTMLInputElement ||
    field instanceof HTMLTextAreaElement
  ) {
    const { selectionStart: start, selectionEnd: end, value } = field;
    hostInput(
      nodeIdOf(field),
      value.slice(0, start ?? 0) + text + value.slice(end ?? 0),
    );
    app.settle();
  } else app.ime("insert", { text });
}

function strike(
  profile: "android" | "ios",
  stroke: Array<string>,
  hold: number,
): void {
  const isGboard = profile === "android";
  let held = 0;
  const send = (code: string, isDown: boolean, isRepeat = false): void => {
    const bit = MODIFIER_KEYS[code]?.[1] ?? 0;
    const isToggle = isDown && bit >= 16;
    if (isToggle && !isGboard) device.locks ^= bit;
    if (bit > 0 && bit < 16) held = isDown ? held | bit : held & ~bit;
    const state = held | device.locks;
    if (isToggle && isGboard) device.locks ^= bit;
    const key = keyOf(code, state, isGboard);
    const isTyped =
      isGboard &&
      isEditable(document.activeElement) &&
      [...key].length === 1 &&
      (held & 14) === 0;
    if (isDown && isTyped) gboardCommit(key);
    else if (
      isDown ||
      !isGboard ||
      code !== "Backspace" ||
      !isEditable(document.activeElement)
    ) {
      app.settle();
      didHostKey(code, key, isDown, state, isRepeat);
      app.settle();
    }
  };
  const main = stroke.at(-1) ?? "";
  const modifiers = stroke.slice(0, -1);
  for (const code of modifiers) send(code, true);
  send(main, true);
  if (hold > 0)
    for (let index = 0; index < 3; index += 1) send(main, true, true);
  send(main, false);
  for (const code of modifiers.toReversed()) send(code, false);
}

const tools: Record<"android" | "ios", PlatformTools> = {
  ios: {
    ...shared,
    async edit(field, text) {
      if (!field.isContentEditable) {
        await shared.edit(field, text);
        return;
      }
      const legacy: {
        execCommand: (name: string, isUi: boolean, value: string) => boolean;
      } = document;
      legacy.execCommand(
        text == null ? "delete" : "insertText",
        false,
        text ?? "",
      );
      app.settle();
    },
    strike(strokes, hold = 0) {
      for (const stroke of strokes) strike("ios", stroke, hold);
    },
  },
  android: {
    ...shared,
    async edit(field, text) {
      if (!field.isContentEditable) await shared.edit(field, text);
      else if (text == null) app.ime("key", { key: "Backspace", shift: false });
      else app.ime("insert", { text });
    },
    strike(strokes, hold = 0) {
      for (const stroke of strokes) strike("android", stroke, hold);
    },
    chooserText(field) {
      app.settle();
      const nodes = internals(app).core.render();
      const parents = new Map(nodes.map((node) => [node.id, node.parent]));
      const input = nodeIdOf(field);
      const isInside = (id: number): boolean => {
        for (let at = parents.get(id); at != null; at = parents.get(at))
          if (at === input) return true;
        return false;
      };
      let text = "";
      for (const node of nodes)
        if (node.text != null && isInside(node.id)) text += node.text;
      return text.trim() === "" ? "" : text;
    },
  },
};

const SCALES: Record<"android" | "ios", number> = { android: 2.625, ios: 3 };

const SYSTEM_FONT_SIZED: Record<"android" | "ios", Array<string>> = {
  android: [],
  ios: ["width"],
};

const TOKEN = ` Nativium/${manifest.version}`;

function withoutToken(value: unknown): unknown {
  if (typeof value === "string")
    return value.endsWith(TOKEN) ? value.slice(0, -TOKEN.length) : value;
  if (Array.isArray(value)) return value.map((entry) => withoutToken(entry));
  if (value != null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, withoutToken(entry)]),
    );
  return value;
}

function portable(profile: "android" | "ios", rows: unknown): unknown {
  if (!Array.isArray(rows)) return withoutToken(rows);
  return rows.map((row: unknown) =>
    row != null && typeof row === "object" && !Array.isArray(row)
      ? Object.fromEntries(
          Object.entries(row).filter(
            ([key]) => !SYSTEM_FONT_SIZED[profile].includes(key),
          ),
        )
      : row,
  );
}

type KeyCapture = {
  table: Array<Array<unknown>>;
  behavior: Array<Array<unknown>>;
  held: unknown;
};

const iosSource = JSON.parse(
  readFileSync(new URL("../platform/ios-source.json", import.meta.url), "utf8"),
) as Record<"table" | "behavior", Record<string, Array<unknown>>>;

function caseKey(row: Array<unknown>): string {
  return row.slice(0, 3).join("|");
}

function withIosSource({ table, behavior, held }: KeyCapture): KeyCapture {
  return {
    table: table.map((row) => iosSource.table[String(row[0])] ?? row),
    behavior: behavior.map((row) => iosSource.behavior[caseKey(row)] ?? row),
    held,
  };
}

afterAll(async () => {
  await app.destroy();
});

function systemOf(
  profile: "android" | "ios",
  { browser, os, model = "", userAgent }: Capture,
): DeviceSystem {
  return profile === "android"
    ? {
        os: /Android ([\d.]+)/.exec(os)?.[1] ?? "",
        browser: /Chrome (\S+)/.exec(browser)?.[1] ?? "",
        model,
      }
    : {
        os: /OS ([\d_]+) like/.exec(userAgent)?.[1] ?? "",
        browser: /Safari (\S+)/.exec(browser)?.[1] ?? "",
        model: "",
      };
}

for (const profile of ["android", "ios"] as const) {
  const capture = JSON.parse(
    readFileSync(
      new URL(`../platform/${profile}.json`, import.meta.url),
      "utf8",
    ),
  ) as Capture;
  const { browser, os, probes } = capture;
  describe(`the ${profile} profile matches ${browser} on ${os}`, () => {
    for (const [name, probe] of Object.entries(platformProbes))
      it.skipIf(probes[name] === undefined)(
        name,
        { timeout: 20_000 },
        async () => {
          app.profile = profile;
          app.prefer({ scale: SCALES[profile] });
          internals(app).web.system[profile] = systemOf(profile, capture);
          installWindow();
          const expected =
            profile === "ios" && name === "hardwareKeys"
              ? withIosSource(probes[name] as KeyCapture)
              : probes[name];
          expect(portable(profile, await probe(tools[profile]))).toEqual(
            portable(profile, expected),
          );
        },
      );
    it.runIf(profile === "ios" && probes.hardwareKeys !== undefined)(
      "overrides WebKit's capture only where iOS runs other code",
      () => {
        const { table, behavior } = probes.hardwareKeys as KeyCapture;
        const captured = new Map<string, unknown>([
          ...table.map((row): [string, unknown] => [String(row[0]), row]),
          ...behavior.map((row): [string, unknown] => [caseKey(row), row]),
        ]);
        const overrides = { ...iosSource.table, ...iosSource.behavior };
        for (const [key, row] of Object.entries(overrides)) {
          expect(captured.has(key), key).toBe(true);
          expect(captured.get(key), key).not.toEqual(row);
        }
      },
    );
    it("ends the user agent with a Nativium token", async () => {
      app.profile = profile;
      internals(app).web.system[profile] = systemOf(profile, capture);
      installWindow();
      const { window, worker } = (await platformProbes.navigatorIdentity?.(
        tools[profile],
      )) as Record<"window" | "worker", Record<string, string>>;
      for (const navigator of [window, worker])
        for (const field of ["userAgent", "appVersion"])
          expect(navigator[field]?.endsWith(TOKEN)).toBe(true);
    });
  });
}
