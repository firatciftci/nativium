import type { Keyboard as PageKeyboard } from "playwright-core";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { chromium, webkit } from "playwright-core";
import { platformProbes } from "#oracle/platform-probes";

type Capture = {
  browser: string;
  os: string;
  model?: string;
  keysBrowser?: string;
  userAgent: string;
  probes: Record<string, unknown>;
};

const root = path.resolve(import.meta.dirname, "..");
const adb =
  process.env.ANDROID_HOME == null
    ? "adb"
    : path.join(process.env.ANDROID_HOME, "platform-tools", "adb");
const CHROME = "com.android.chrome";
const CHROME_FLAGS = "/data/local/tmp/chrome-command-line";
const TIMEOUT = 90_000;
const SETTLED = `new Promise((done) => {
  let last = "";
  const tick = () => {
    const now = [scrollY, innerHeight, document.querySelector(".box")?.scrollTop].join();
    if (now === last) done(true);
    else {
      last = now;
      setTimeout(tick, 150);
    }
  };
  tick();
})`;

const LINUX_KEYS: Record<string, number> = {
  Escape: 1,
  Digit1: 2,
  Digit2: 3,
  Digit3: 4,
  Digit4: 5,
  Digit5: 6,
  Digit6: 7,
  Digit7: 8,
  Digit8: 9,
  Digit9: 10,
  Digit0: 11,
  Minus: 12,
  Equal: 13,
  Backspace: 14,
  Tab: 15,
  KeyQ: 16,
  KeyW: 17,
  KeyE: 18,
  KeyR: 19,
  KeyT: 20,
  KeyY: 21,
  KeyU: 22,
  KeyI: 23,
  KeyO: 24,
  KeyP: 25,
  BracketLeft: 26,
  BracketRight: 27,
  Enter: 28,
  ControlLeft: 29,
  KeyA: 30,
  KeyS: 31,
  KeyD: 32,
  KeyF: 33,
  KeyG: 34,
  KeyH: 35,
  KeyJ: 36,
  KeyK: 37,
  KeyL: 38,
  Semicolon: 39,
  Quote: 40,
  Backquote: 41,
  ShiftLeft: 42,
  Backslash: 43,
  KeyZ: 44,
  KeyX: 45,
  KeyC: 46,
  KeyV: 47,
  KeyB: 48,
  KeyN: 49,
  KeyM: 50,
  Comma: 51,
  Period: 52,
  Slash: 53,
  ShiftRight: 54,
  NumpadMultiply: 55,
  AltLeft: 56,
  Space: 57,
  CapsLock: 58,
  F1: 59,
  F2: 60,
  F3: 61,
  F4: 62,
  F5: 63,
  F6: 64,
  F7: 65,
  F8: 66,
  F9: 67,
  F10: 68,
  NumLock: 69,
  ScrollLock: 70,
  Numpad7: 71,
  Numpad8: 72,
  Numpad9: 73,
  NumpadSubtract: 74,
  Numpad4: 75,
  Numpad5: 76,
  Numpad6: 77,
  NumpadAdd: 78,
  Numpad1: 79,
  Numpad2: 80,
  Numpad3: 81,
  Numpad0: 82,
  NumpadDecimal: 83,
  F11: 87,
  F12: 88,
  NumpadEnter: 96,
  ControlRight: 97,
  NumpadDivide: 98,
  AltRight: 100,
  Home: 102,
  ArrowUp: 103,
  PageUp: 104,
  ArrowLeft: 105,
  ArrowRight: 106,
  End: 107,
  ArrowDown: 108,
  PageDown: 109,
  Insert: 110,
  Delete: 111,
  MetaLeft: 125,
  MetaRight: 126,
};

const META =
  '<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1">';
const only = process.argv.slice(2);
const methods = Object.entries(platformProbes)
  .filter(([name]) => only.length === 0 || only.includes(name))
  .map(([, probe]) => probe.toString())
  .join(",\n");
const runner = `async (tools) => {
  const probes = {
${methods}
  };
  const results = {};
  for (const [name, probe] of Object.entries(probes)) {
    try {
      results[name] = await probe(tools);
    } catch (error) {
      results[name] = { error: String(error) };
    }
  }
  return { userAgent: navigator.userAgent, results };
}`;
const page = `<!doctype html>
${META}
<body>
<script type="module">
const outcome = await (${runner})({
  edit: (field, text) => {
    document.execCommand(text == null ? "delete" : "insertText", false, text ?? undefined);
  },
});
await fetch(location.pathname, { method: "POST", body: JSON.stringify(outcome) });
document.body.textContent = "done";
</script>`;

type Outcome = { userAgent: string; results: Record<string, unknown> };

type DomNode = {
  nodeType: number;
  nodeValue?: string;
  attributes?: Array<string>;
  children?: Array<DomNode>;
  shadowRoots?: Array<DomNode>;
};

function textOf(node: DomNode): string {
  if (node.nodeType === 3) return node.nodeValue ?? "";
  let text = "";
  for (const child of [...(node.shadowRoots ?? []), ...(node.children ?? [])])
    text += textOf(child);
  return text;
}

function tagged(node: DomNode): DomNode | null {
  if (node.attributes?.includes("data-sn-chooser") === true) return node;
  for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
    const found = tagged(child);
    if (found != null) return found;
  }
  return null;
}

const waiting = new Map<string, (body: string) => void>();
const server = createServer((request, response) => {
  const key = request.url ?? "/";
  if (request.method === "POST") {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      response.end("ok");
      waiting.get(key)?.(body);
    });
    return;
  }
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(
    key.startsWith("/blank") ? `<!doctype html>${META}<body></body>` : page,
  );
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const address = server.address();
const port = typeof address === "object" && address != null ? address.port : 0;

async function capture(
  name: string,
  open: (url: string) => void,
): Promise<Outcome> {
  const key = `/${name}-${Date.now()}`;
  const body = new Promise<string>((resolve, reject) => {
    waiting.set(key, resolve);
    setTimeout(() => {
      reject(new Error(`${name} sent no results within ${TIMEOUT} ms`));
    }, TIMEOUT).unref();
  });
  open(`http://127.0.0.1:${port}${key}`);
  return JSON.parse(await body) as Outcome;
}

function output(command: string, args: Array<string>): string {
  return execFileSync(command, args, { encoding: "utf8" }).trim();
}

function write(platform: string, capture: Capture): void {
  const file = path.join(root, "tools/oracle/platform", `${platform}.json`);
  const kept: Partial<Capture> =
    only.length > 0 ? (JSON.parse(readFileSync(file, "utf8")) as Capture) : {};
  const result = {
    ...kept,
    ...capture,
    probes: { ...kept.probes, ...capture.probes },
  };
  const json = JSON.stringify(result, null, 2).replaceAll(
    /[^\n\u{20}-\u{7E}]/gu,
    (symbol) =>
      symbol
        .split("")
        .map(
          (unit) =>
            String.raw`\u${(unit.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`,
        )
        .join(""),
  );
  writeFileSync(file, `${json}\n`);
  process.stdout.write(
    `wrote ${path.relative(root, file)} (${result.browser}, ${result.os})\n`,
  );
}

type Keyboard = {
  press: (strokes: Array<Array<string>>, hold: number) => Promise<void>;
  close: () => void;
};

async function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function uinputKeyboard(serial: string): Keyboard {
  let child: ReturnType<typeof spawn> | null = null;
  const send = (command: Record<string, unknown>): void => {
    child?.stdin?.write(`${JSON.stringify(command)}\n`);
  };
  return {
    async press(strokes, hold) {
      if (child == null) {
        child = spawn(adb, ["-s", serial, "shell", "uinput", "-"], {
          stdio: ["pipe", "ignore", "inherit"],
        });
        send({
          id: 1,
          command: "register",
          name: "Nativium Keyboard",
          vid: 6353,
          pid: 11_330,
          bus: "usb",
          configuration: [
            { type: "UI_SET_EVBIT", data: [1] },
            { type: "UI_SET_KEYBIT", data: Object.values(LINUX_KEYS) },
          ],
        });
        await pause(2000);
      }
      const key = async (
        code: string,
        value: number,
        ms = 40,
      ): Promise<void> => {
        const linux = LINUX_KEYS[code];
        if (linux == null) throw new Error(`no Linux key code for ${code}`);
        send({ id: 1, command: "inject", events: [1, linux, value, 0, 0, 0] });
        await pause(ms);
      };
      await pause(600);
      for (const stroke of strokes) {
        const held = stroke.slice(0, -1);
        const main = stroke.at(-1) ?? "";
        for (const code of held) await key(code, 1);
        await key(main, 1, hold > 0 ? hold : 40);
        await key(main, 0);
        for (const code of held.toReversed()) await key(code, 0);
        await pause(250);
      }
      await pause(300);
    },
    close() {
      child?.stdin?.end();
      child?.kill();
    },
  };
}

function androidSerial(): string | null {
  let devices: Array<string>;
  try {
    devices = output(adb, ["devices"])
      .split("\n")
      .slice(1)
      .filter((line) => line.endsWith("\tdevice"))
      .map((line) => line.split("\t", 1)[0] ?? "")
      .filter((serial) => (process.env.ANDROID_SERIAL ?? serial) === serial);
  } catch {
    return null;
  }
  if (devices.length > 1)
    throw new Error(
      "more than one Android device is connected, so set ANDROID_SERIAL",
    );
  return devices[0] ?? null;
}

async function captureAndroid(serial: string): Promise<void> {
  const shell = (...args: Array<string>): string =>
    output(adb, ["-s", serial, "shell", ...args]);
  const version = /versionName=(\S+)/.exec(
    shell("dumpsys", "package", CHROME),
  )?.[1];
  if (version == null) throw new Error(`Chrome is not installed on ${serial}`);
  const release = shell("getprop", "ro.build.version.release");
  const sdk = shell("getprop", "ro.build.version.sdk");
  const model = shell("getprop", "ro.product.model");
  shell(
    `echo '_ --disable-fre --no-default-browser-check --no-first-run' > ${CHROME_FLAGS}`,
  );
  shell("am", "set-debug-app", "--persistent", CHROME);
  const forward = output(adb, [
    "-s",
    serial,
    "forward",
    "tcp:0",
    "localabstract:chrome_devtools_remote",
  ]);
  output(adb, ["-s", serial, "reverse", `tcp:${port}`, `tcp:${port}`]);
  const keyboard = uinputKeyboard(serial);
  try {
    shell("am", "force-stop", CHROME);
    const url = `http://127.0.0.1:${port}/blank-${Date.now()}`;
    shell("am", "start", "-a", "android.intent.action.VIEW", "-d", url, CHROME);
    const { userAgent, results } = await probeOverCDP(forward, url, keyboard);
    write("android", {
      browser: `Chrome ${version}`,
      os: `Android ${release} (API ${sdk})`,
      model,
      userAgent,
      probes: results,
    });
  } finally {
    keyboard.close();
    shell("am", "force-stop", CHROME);
    shell("am", "clear-debug-app");
    shell("rm", "-f", CHROME_FLAGS);
    output(adb, ["-s", serial, "reverse", "--remove", `tcp:${port}`]);
    output(adb, ["-s", serial, "forward", "--remove", `tcp:${forward}`]);
  }
}

async function probeOverCDP(
  port: string,
  url: string,
  keyboard: Keyboard,
): Promise<Outcome> {
  const deadline = Date.now() + TIMEOUT;
  for (;;) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      try {
        const tab = browser
          .contexts()
          .flatMap((context) => context.pages())
          .find((each) => each.url() === url);
        if (tab != null) {
          await tab.exposeFunction("snEdit", async (text: string | null) =>
            text == null
              ? tab.keyboard.press("Backspace")
              : tab.keyboard.insertText(text),
          );
          await tab.exposeFunction("snPress", async (key: string) => {
            await tab.keyboard.press(key === " " ? "Space" : key);
            await tab.waitForFunction(SETTLED);
          });
          await tab.exposeFunction(
            "snKeys",
            async (strokes: Array<Array<string>>, hold: number) => {
              await keyboard.press(strokes, hold);
              await tab.waitForFunction(SETTLED);
            },
          );
          const cdp = await tab.context().newCDPSession(tab);
          await tab.exposeFunction("snChooser", async () => {
            const { root } = (await cdp.send("DOM.getDocument", {
              depth: -1,
              pierce: true,
            })) as { root: DomNode };
            const field = tagged(root);
            return field == null
              ? null
              : textOf({ nodeType: 1, children: field.shadowRoots ?? [] });
          });
          await tab.evaluate(
            `addEventListener("keydown", () => { window.snWarm = true; }, { once: true, capture: true })`,
          );
          const warm = Date.now() + TIMEOUT;
          while (
            Date.now() < warm &&
            (await tab.evaluate("window.snWarm")) !== true
          )
            await keyboard.press([["ShiftLeft"]], 0);
          return await tab.evaluate<Outcome>(
            `(${runner})({
              edit: (field, text) => window.snEdit(text),
              press: (key) => window.snPress(key),
              strike: (strokes, hold) => window.snKeys(strokes, hold ?? 0),
              chooserText: async (field) => {
                field.dataset.snChooser = "";
                const text = await window.snChooser();
                delete field.dataset.snChooser;
                return text;
              },
            })`,
          );
        }
      } finally {
        await browser.close();
      }
    } catch (error) {
      if (Date.now() > deadline) throw error;
    }
    if (Date.now() > deadline)
      throw new Error(`Chrome never opened ${url} within ${TIMEOUT} ms`);
    await new Promise((resolve) => {
      setTimeout(resolve, 1000);
    });
  }
}

function simulator(): { udid: string; runtime: string } | null {
  const { devices } = JSON.parse(
    output("xcrun", ["simctl", "list", "devices", "booted", "--json"]),
  ) as { devices: Record<string, Array<{ udid: string; name: string }>> };
  const booted = Object.entries(devices).flatMap(([runtime, list]) =>
    list
      .filter(({ udid }) => (process.env.SN_SIMULATOR_UDID ?? udid) === udid)
      .map(({ udid }) => ({ udid, runtime })),
  );
  if (booted.length > 1)
    throw new Error(
      "more than one simulator is booted, so set SN_SIMULATOR_UDID",
    );
  return booted[0] ?? null;
}

async function captureIos({
  udid,
  runtime,
}: {
  udid: string;
  runtime: string;
}): Promise<void> {
  const { userAgent, results } = await capture("ios", (url) => {
    output("xcrun", ["simctl", "openurl", udid, url]);
  });
  const safari = /Version\/(\S+)/.exec(userAgent)?.[1] ?? "unknown";
  const os =
    /SimRuntime\.iOS-([\d-]+)/.exec(runtime)?.[1]?.replaceAll("-", ".") ??
    runtime;
  write("ios", {
    browser: `Safari ${safari}`,
    os: `iOS ${os}`,
    userAgent,
    probes: results,
  });
}

async function pressOnPage(
  keyboard: PageKeyboard,
  strokes: Array<Array<string>>,
  hold: number,
): Promise<void> {
  for (const stroke of strokes) {
    const held = stroke.slice(0, -1);
    const main = stroke.at(-1) ?? "";
    for (const code of held) await keyboard.down(code);
    await keyboard.down(main);
    for (let at = 50; at < hold; at += 50) {
      await pause(50);
      await keyboard.down(main);
    }
    await keyboard.up(main);
    for (const code of held.toReversed()) await keyboard.up(code);
  }
}

async function captureWebKitKeys(): Promise<void> {
  const file = path.join(root, "tools/oracle/platform/ios.json");
  const browser = await webkit.launch();
  try {
    const context = await browser.newContext({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 402, height: 874 },
      deviceScaleFactor: 3,
    });
    const tab = await context.newPage();
    await tab.setContent(`<!doctype html>${META}<body></body>`);
    await tab.exposeFunction(
      "snKeys",
      async (strokes: Array<Array<string>>, hold: number) => {
        await pressOnPage(tab.keyboard, strokes, hold);
        await tab.waitForFunction(SETTLED);
      },
    );
    const probe = platformProbes.hardwareKeys?.toString() ?? "";
    const result = await tab.evaluate<unknown>(
      `({ ${probe} }).hardwareKeys({ strike: (strokes, hold) => window.snKeys(strokes, hold ?? 0) })`,
    );
    const capture = JSON.parse(readFileSync(file, "utf8")) as Capture;
    write("ios", {
      ...capture,
      keysBrowser: `WebKit ${browser.version()} (Playwright, isMobile)`,
      probes: { ...capture.probes, hardwareKeys: result },
    });
  } finally {
    await browser.close();
  }
}

const isLeased =
  process.env.ANDROID_SERIAL != null || process.env.SN_SIMULATOR_UDID != null;
try {
  const serial =
    isLeased && process.env.ANDROID_SERIAL == null ? null : androidSerial();
  if (serial == null)
    process.stdout.write(
      "no Android device is running, so Chrome was skipped\n",
    );
  else await captureAndroid(serial);
  const sim =
    isLeased && process.env.SN_SIMULATOR_UDID == null ? null : simulator();
  if (sim == null)
    process.stdout.write("no simulator is booted, so Safari was skipped\n");
  else await captureIos(sim);
  if (only.length === 0 || only.includes("hardwareKeys"))
    await captureWebKitKeys();
} finally {
  server.close();
}
