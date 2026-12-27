import type { Device } from "@nativium/core/internal/dev";
import type { Buffer } from "node:buffer";
import type { ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { Controller, withToken } from "@nativium/core/internal/dev";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { adb, devices as adbDevices, emulator } from "../../scripts/adb.ts";
import { listen, LOCAL_URL } from "../../scripts/device.ts";
import { ownerStep } from "../../scripts/owner-steps.ts";
import { leased, simctl } from "../../scripts/simctl.ts";
import { systemTaps } from "../../scripts/system-taps.ts";

const HERE = import.meta.dirname;
const REPO = path.resolve(HERE, "../..");
const CLI = path.join(REPO, "packages/cli/src/cli.ts");
const MESSAGE = path.join(HERE, "src/message.ts");
const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    unattended: { type: "boolean", default: false },
    device: { type: "string" },
  },
});
const [platform] = positionals;
if (platform !== "ios" && platform !== "android")
  throw new Error(
    "usage: pnpm dev:check ios|android [--device <udid or serial>] [--unattended]",
  );
const TEAM = process.env.NATIVIUM_TEAM ?? "55PN4MC8Q6";
const isOwner = process.env.SN_DEVICE == null;
const isUnattended = flags.unattended;
const ID =
  platform === "ios" && isOwner
    ? `dev.nativium.devapp.${TEAM.toLowerCase()}`
    : "dev.nativium.devapp";
let local = "";

const results: Array<boolean> = [];

function report(step: string, isOk: boolean, detail = ""): void {
  results.push(isOk);
  process.stdout.write(
    `${isOk ? "ok  " : "FAIL"} ${step}${detail === "" ? "" : `: ${detail}`}\n`,
  );
}

let dev: ChildProcessByStdio<null, Readable, Readable> | null = null;
const devOutput: Array<string> = [];

function missingSetup(): string {
  const group =
    /Provisioning profile "[^"]*" doesn't match the entitlements file's value for the com\.apple\.security\.application-groups/.exec(
      devOutput.join(""),
    );
  if (group != null)
    return "the team's provisioning profiles lack the dev app's App Group; register it for the dev app and its extensions in the Apple Developer portal";
  return "its output above says why";
}

async function until<T>(
  read: () => Promise<T | null>,
  seconds: number,
): Promise<T | null> {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (dev != null && (dev.exitCode != null || dev.signalCode != null))
      throw new Error(`nativium dev exited: ${missingSetup()}`);
    try {
      const value = await read();
      if (value != null) return value;
    } catch {}
    await sleep(500);
  }
  return null;
}

function iphone(): { udid: string; name: string } {
  const json = execFileSync(
    "xcrun",
    [
      "devicectl",
      "list",
      "devices",
      "-q",
      "--omit-deprecated-fields-in-json",
      "--json-output",
      "-",
    ],
    { encoding: "utf8" },
  );
  const listed = JSON.parse(json) as {
    result: {
      devices: Array<{
        properties: {
          connection: { pairingState: string };
          hardware: { fidelity: string; osPlatform: string; udid: string };
          state: { name: string };
        };
      }>;
    };
  };
  const phones = listed.result.devices
    .map(({ properties }) => properties)
    .filter(
      (properties) =>
        properties.hardware.fidelity === "physical" &&
        properties.hardware.osPlatform === "iOS" &&
        properties.connection.pairingState === "paired",
    );
  const [phone] = phones;
  if (phone == null || phones.length !== 1)
    throw new Error(`expected one paired iPhone, found ${phones.length}`);
  return { udid: phone.hardware.udid, name: phone.state.name };
}

function androidPhone(): string {
  const phones = adbDevices().filter(
    (serial) => !serial.startsWith("emulator-"),
  );
  const [phone] = phones;
  if (phone == null || phones.length !== 1)
    throw new Error(
      `expected one Android phone in adb devices, found ${phones.length}`,
    );
  return phone;
}

function target(): string {
  if (!isOwner) {
    if (platform === "ios") return process.env.SN_SIMULATOR_UDID ?? "";
    return emulator();
  }
  return platform === "ios"
    ? leased(flags.device ?? iphone().udid)
    : emulator(flags.device ?? androidPhone());
}

function buildDevApp(device: string): void {
  if (platform === "ios" && isOwner) return;
  const script =
    platform === "ios" ? "build-dev-ios.ts" : "build-dev-android.ts";
  const target = platform === "ios" ? ["--device", device] : [];
  execFileSync(
    process.execPath,
    [path.join(REPO, "scripts", script), HERE, ...target],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        ...(platform === "android" && { ANDROID_SERIAL: device }),
      },
    },
  );
}

function startDev(
  device: string,
): ChildProcessByStdio<null, Readable, Readable> {
  const args = [
    CLI,
    "dev",
    platform ?? "",
    "--on",
    device,
    "--port",
    "0",
    "--lan",
  ];
  if (platform === "ios" && isOwner) args.push("--team", TEAM);
  const child = spawn(process.execPath, args, {
    cwd: HERE,
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Uint8Array) => {
      devOutput.push(String(chunk));
      process.stdout.write(chunk);
    });
  return child;
}

async function connected(
  controller: Controller,
  origin: string,
): Promise<Device | null> {
  const devices = await controller.devices();
  for (const device of devices) {
    if (device.platform !== platform || device.id == null) continue;
    const href = await controller.drive("eval", ["location.href"], device.id);
    if (typeof href === "string" && href.startsWith(origin)) return device;
  }
  return null;
}

async function text(controller: Controller, device: Device): Promise<unknown> {
  return controller.drive(
    "eval",
    ['document.querySelector("#message")?.textContent'],
    device.id,
  );
}

function lanOrigin(output: string): string | null {
  return /Phone: {3}(http:\/\/[\d.]+:\d+\/)/.exec(output)?.[1] ?? null;
}

async function openLink(device: string, link: string): Promise<void> {
  if (isOwner && isUnattended && platform === "ios") {
    execFileSync("xcrun", [
      "devicectl",
      "device",
      "process",
      "launch",
      "--device",
      device,
      "--terminate-existing",
      "--payload-url",
      link,
      ID,
    ]);
    return;
  }
  if (isOwner && isUnattended) {
    process.stdout.write(
      "skip unplugging the phone, which stays with the owner; the link still goes over the local network\n",
    );
    try {
      adb(device, [
        "shell",
        "pm",
        "grant",
        ID,
        "android.permission.ACCESS_LOCAL_NETWORK",
      ]);
    } catch {}
  }
  if (isOwner && !isUnattended) {
    await ownerStep(
      platform === "ios"
        ? "dev-check open on iPhone"
        : "dev-check open on Android phone",
    );
    return;
  }
  if (platform === "ios")
    simctl([
      "launch",
      "--terminate-running-process",
      device,
      ID,
      "-nativiumLink",
      link,
    ]);
  else
    adb(device, [
      "shell",
      "am",
      "start",
      "-a",
      "android.intent.action.VIEW",
      "-d",
      `'${link}'`,
    ]);
}

function didTapAndroid(device: string, label: string): boolean {
  const screen = adb(device, ["exec-out", "uiautomator", "dump", "/dev/tty"]);
  const nodes = screen.match(/<node [^>]*>/g) ?? [];
  const node = nodes.find((each) =>
    each.toLowerCase().includes(`text="${label.toLowerCase()}"`),
  );
  const [left = 0, top = 0, right = 0, bottom = 0] = (
    /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node ?? "")?.slice(1) ?? []
  ).map(Number);
  if (right === 0) return false;
  const [x, y] = [(left + right) / 2, (top + bottom) / 2].map((at) =>
    Math.round(at),
  );
  adb(device, ["shell", "input", "tap", String(x), String(y)]);
  return true;
}

async function didAnswer(
  device: string,
  server: string,
  button: "Cancel" | "Connect",
): Promise<boolean> {
  const asker = platform === "ios" ? "A link" : "A link or another app";
  const question = `${new URL(server).origin}\n\n${asker} asked to connect to it. Its code can do everything this app is allowed to do, so connect only to a server you started.`;
  if (platform === "android") {
    for (const label of [question.replaceAll("\n", "&#10;"), button]) {
      const isShown = await until(
        async () => (didTapAndroid(device, label) ? true : null),
        20,
      );
      if (isShown == null) return false;
    }
    return true;
  }
  try {
    systemTaps({ udid: device, team: isOwner ? TEAM : null }, [
      { op: "tap", app: ID, label: question },
      { op: "tap", app: ID, label: button },
    ]);
    return true;
  } catch (error) {
    process.stderr.write(`${String(error)}\n`);
    return false;
  }
}

async function didAsk(device: string, server: string): Promise<boolean> {
  await openLink(
    device,
    `nativium-dev://connect?url=${encodeURIComponent(server)}`,
  );
  return didAnswer(device, server, "Cancel");
}

async function asksFirst(
  controller: Controller,
  device: string,
  origin: string,
  host: string,
): Promise<string> {
  let requests = 0;
  const stranger = createServer((_, response) => {
    requests += 1;
    response.end();
  });
  try {
    const port = await listen(stranger, "0.0.0.0");
    if (!(await didAsk(device, `http://${host}:${port}/`)))
      return "the app didn't ask with its address";
    if ((await until(async () => connected(controller, origin), 60)) == null)
      return "the app left its server";
    await reopen(device);
    if ((await until(async () => connected(controller, origin), 60)) == null)
      return "the app forgot its server";
    return requests === 0 ? "" : `the other server got ${requests} requests`;
  } finally {
    stranger.close();
  }
}

async function reopen(device: string): Promise<void> {
  if (isOwner && isUnattended && platform === "ios") {
    systemTaps({ udid: device, team: TEAM }, [
      { op: "quit", app: ID },
      { op: "icon", name: "Nativium" },
    ]);
    return;
  }
  if (isOwner && !isUnattended) {
    await ownerStep("dev-check reopen");
    return;
  }
  if (platform === "ios") {
    simctl(["launch", "--terminate-running-process", device, ID]);
    return;
  }
  adb(device, ["shell", "am", "force-stop", ID]);
  adb(device, [
    "shell",
    "am",
    "start",
    "-n",
    `${ID}/dev.nativium.devapp.DevActivity`,
  ]);
}

async function forgetServers(device: string): Promise<void> {
  if (platform === "ios") {
    simctl(["uninstall", device, ID]);
    buildDevApp(device);
  } else adb(device, ["shell", "pm", "clear", ID]);
  await reopen(device);
  await sleep(3000);
}

type Described = {
  nodeId: number;
  attributes?: Array<string>;
  children?: Array<Described>;
};

function byId(node: Described, id: string): Described | null {
  const attributes = node.attributes ?? [];
  if (
    attributes[attributes.indexOf("id") + 1] === id &&
    attributes.includes("id")
  )
    return node;
  const children = node.children ?? [];
  for (const child of children) {
    const found = byId(child, id);
    if (found != null) return found;
  }
  return null;
}

type Inspector = {
  send: (
    method: string,
    params?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  next: (method: string) => Promise<Record<string, unknown>>;
  close: () => void;
};

async function inspector(device: Device): Promise<Inspector | null> {
  const response = await fetch(withToken(new URL("/json/list", local).href));
  const targets = (await response.json()) as Array<{
    id: string;
    webSocketDebuggerUrl: string;
  }>;
  const found = targets.find(({ id }) => id === device.id);
  if (found == null) return null;
  const socket = new WebSocket(found.webSocketDebuggerUrl);
  const replies = new Map<number, (result: Record<string, unknown>) => void>();
  const waiting = new Map<string, (params: Record<string, unknown>) => void>();
  socket.addEventListener("message", (event) => {
    const reply = JSON.parse(String(event.data)) as {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
      result?: Record<string, unknown>;
      error?: unknown;
    };
    if (reply.id != null)
      replies.get(reply.id)?.(reply.result ?? { error: reply.error });
    else if (reply.method != null)
      waiting.get(reply.method)?.(reply.params ?? {});
  });
  await new Promise((resolve) => {
    socket.addEventListener("open", resolve, { once: true });
  });
  let nextId = 0;
  return {
    send: async (method, params = {}) =>
      new Promise((resolve) => {
        const id = ++nextId;
        replies.set(id, resolve);
        socket.send(JSON.stringify({ id, method, params }));
      }),
    next: async (method) =>
      new Promise((resolve) => {
        waiting.set(method, resolve);
      }),
    close: () => {
      socket.close();
    },
  };
}

async function devtools({ send, next }: Inspector): Promise<string> {
  const { root } = (await send("DOM.getDocument", { depth: -1 })) as {
    root: Described;
  };
  const message = byId(root, "message");
  if (message == null) return "the Elements panel has no #message";
  const { computedStyle } = (await send("CSS.getComputedStyleForNode", {
    nodeId: message.nodeId,
  })) as { computedStyle?: Array<unknown> };
  if ((computedStyle?.length ?? 0) === 0) return "no computed styles";
  await send("Overlay.highlightNode", { nodeId: message.nodeId });
  await send("Overlay.hideHighlight");
  const { result } = (await send("Runtime.evaluate", {
    expression: "document.querySelector('#message').textContent",
  })) as { result?: { value?: unknown } };
  if (result?.value !== "after") return "the console can't read the page";
  const { documents } = (await send("DOMSnapshot.captureSnapshot", {
    computedStyles: ["display"],
  })) as { documents?: Array<{ layout: { nodeIndex: Array<number> } }> };
  if ((documents?.[0]?.layout.nodeIndex.length ?? 0) === 0)
    return "DOMSnapshot has no layout";
  const frame = next("Page.screencastFrame");
  await send("Page.startScreencast", { format: "png" });
  const { data = "", sessionId } = (await frame) as {
    data?: string;
    sessionId?: number;
  };
  await send("Page.screencastFrameAck", { sessionId });
  await send("Page.stopScreencast");
  if (data.length === 0) return "the screencast sent no frame";
  const dark = async (scheme: string): Promise<unknown> => {
    await send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }],
    });
    const { result: matched } = (await send("Runtime.evaluate", {
      expression: "matchMedia('(prefers-color-scheme: dark)').matches",
    })) as { result?: { value?: unknown } };
    return matched?.value;
  };
  if ((await dark("dark")) !== true || (await dark("light")) !== false)
    return "the Rendering panel can't emulate prefers-color-scheme";
  await dark("");
  await send("Network.enable");
  const finished = next("Network.loadingFinished");
  await send("Runtime.evaluate", {
    expression: "fetch(location.href).then((response) => response.status)",
    awaitPromise: true,
  });
  const { encodedDataLength = 0 } = (await finished) as {
    encodedDataLength?: number;
  };
  await send("Network.disable");
  return encodedDataLength > 0 ? "" : "the Network panel missed a fetch";
}

async function debugs({ send, next }: Inspector): Promise<string> {
  const enabled = await send("Debugger.enable");
  if (enabled.error != null)
    return "the dev app runs Hermes without its debugger (run pnpm hermes cdp)";
  const paused = next("Debugger.paused");
  const evaluated = send("Runtime.evaluate", {
    expression: "(() => { const local = 41; debugger; return local + 1; })()",
  });
  const { callFrames } = (await paused) as {
    callFrames: Array<{ callFrameId: string }>;
  };
  const { result } = (await send("Debugger.evaluateOnCallFrame", {
    callFrameId: callFrames[0]?.callFrameId,
    expression: "local",
  })) as { result?: { value?: unknown } };
  await send("Debugger.resume");
  const returned = (await evaluated) as { result?: { value?: unknown } };
  await send("Debugger.disable");
  if (result?.value !== 41) return "the paused frame can't be read";
  return returned.result?.value === 42 ? "" : "the app didn't resume";
}

async function overlay(
  controller: Controller,
  device: Device,
): Promise<string | null> {
  const shown = await controller.drive(
    "eval",
    ["document.querySelector('[role=alert]')?.textContent ?? null"],
    device.id,
  );
  return typeof shown === "string" ? shown : null;
}

async function crashes(
  controller: Controller,
  device: Device,
  output: () => string,
): Promise<string> {
  writeFileSync(
    MESSAGE,
    'export const message = "after";\nexport function fail(): void {\n  throw new Error("dev check");\n}\nsetTimeout(fail, 0);\n',
  );
  const shown = await until(async () => overlay(controller, device), 30);
  if (shown == null) return "no overlay";
  if (!shown.includes("src/message.ts:3:"))
    return `the overlay's stack isn't mapped: ${shown}`;
  const printed = output();
  if (!printed.includes(`[${device.name}] Uncaught Error: dev check`))
    return "the terminal didn't print the error with the device's name";
  if (!printed.includes("> 3 |   throw new Error"))
    return "the terminal didn't print a code frame";
  writeFileSync(MESSAGE, 'export const message = "after";\n');
  const cleared = await until(
    async () => ((await overlay(controller, device)) == null ? true : null),
    30,
  );
  return cleared === true ? "" : "the next hot update didn't close the overlay";
}

const original = readFileSync(MESSAGE, "utf8");
const device = target();
let controller: Controller | null = null;
try {
  buildDevApp(device);
  dev = startDev(device);
  let output = "";
  for (const stream of [dev.stdout, dev.stderr])
    stream.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
  local =
    (await until(async () => LOCAL_URL.exec(output)?.[1] ?? null, 1200)) ?? "";
  if (local === "") throw new Error("the dev server didn't start");
  controller = await until(async () => Controller.connect(local), 60);
  if (controller == null) throw new Error("the dev server didn't start");
  const hub = controller;
  const lan = await until(async () => lanOrigin(output), 600);
  if (lan == null) throw new Error("nativium dev printed no phone address");
  if (isOwner && isUnattended && platform === "ios")
    systemTaps({ udid: device, team: TEAM }, [
      { op: "alert", button: "Allow", optional: true, wait: 20 },
    ]);
  const first = await until(
    async () => connected(hub, platform === "ios" && isOwner ? lan : local),
    600,
  );
  report(
    "dev app connects",
    first != null,
    first?.name ?? "no device connected in 10 minutes",
  );
  if (first == null) throw new Error("stopping");
  report(
    "renders the app",
    (await until(
      async () => ((await text(hub, first)) === "before" ? true : null),
      30,
    )) === true,
  );
  await hub.drive("eval", ["globalThis.devCheckMark = 1"], first.id);
  writeFileSync(MESSAGE, 'export const message = "after";\n');
  const updated = await until(
    async () => ((await text(hub, first)) === "after" ? true : null),
    30,
  );
  const kept = await hub.drive("eval", ["globalThis.devCheckMark"], first.id);
  report(
    "hot update without a reload",
    updated === true && kept === 1,
    updated === true ? `mark ${String(kept)}` : "the text didn't change",
  );
  const shown = await crashes(hub, first, () => output);
  report("an uncaught error shows the overlay", shown === "", shown);
  const session = await inspector(first);
  try {
    const inspected =
      session == null
        ? "chrome://inspect doesn't list the device"
        : await devtools(session);
    report("Chrome DevTools inspects the app", inspected === "", inspected);
    const debugged =
      session == null ? "no DevTools session" : await debugs(session);
    report("Chrome DevTools pauses at a breakpoint", debugged === "", debugged);
  } finally {
    session?.close();
  }
  writeFileSync(MESSAGE, original);
  if (!isOwner || isUnattended) {
    const start = platform === "ios" && isOwner ? lan : local;
    const asked = await asksFirst(hub, device, start, new URL(lan).hostname);
    report("a link to another server asks first", asked === "", asked);
    report(
      "a link to an IPv6 address asks with the address",
      await didAsk(device, "http://[::1]:5173/"),
    );
    report(
      "a link to a name that isn't ASCII asks with its encoded form",
      await didAsk(device, "http://nat\u{456}vium.example/"),
    );
  }
  await openLink(
    device,
    `nativium-dev://connect?url=${encodeURIComponent(withToken(lan))}`,
  );
  if (!isOwner || (isUnattended && platform === "android"))
    await didAnswer(device, lan, "Connect");
  const linked = await until(async () => connected(hub, lan), 120);
  report("QR link connects over the local network", linked != null, lan);
  await reopen(device);
  const back = await until(async () => {
    const found = await connected(hub, lan);
    return found != null && found.id !== linked?.id ? found : null;
  }, 120);
  report("reopening reconnects to the last server", back != null);
  if (!isOwner) {
    await forgetServers(device);
    report(
      "a new app asks about the server it looks for by itself",
      await didAsk(device, "http://localhost:5173/"),
    );
  }
} finally {
  writeFileSync(MESSAGE, original);
  controller?.close();
  dev?.kill("SIGINT");
}
const failed = results.filter((isOk) => !isOk).length;
process.stdout.write(
  `${failed === 0 ? "dev check passed" : `dev check: ${failed} failed`} (${results.length} steps)\n`,
);
process.exitCode = failed === 0 ? 0 : 1;
