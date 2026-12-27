import type { ChildProcess } from "node:child_process";
import type { Duplex } from "node:stream";
import { Buffer } from "node:buffer";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";
import { chromium } from "playwright-core";
import { createLogger } from "vite";
import type { App as Bundled } from "#cli/build";
import { buildAndroid } from "#cli/android";
import { bundleApp, devAppId } from "#cli/build";
import { startActivity, targets } from "#cli/devices";
import { buildIos } from "#cli/ios";
import { Controller, HeadlessHost } from "#core/dev/index";
import { isOp } from "#core/dev/protocol";
import { withToken } from "#core/dev/token";
import { phone, PHONE_ARGS } from "#oracle/phone";
import { Hub } from "#vite/hub";
import type { Step as FlowStep } from "./app-flow.ts";
import { adbPath, emulator } from "./adb.ts";
import { judgeAppErrors } from "./app-errors.ts";
import { isEveryStepPassing } from "./app-flow.ts";
import { APP_FOLDERS } from "./app-folders.ts";
import { isUncounted } from "./device-plants.ts";
import { listen, listeningPort, LOCAL_URL, ranUnits } from "./device.ts";
import {
  expectations,
  failedChecks,
  isNotRun,
  notRunLine,
} from "./expectations.ts";
import { InfraError } from "./infra.ts";
import { packedApp, packedCli } from "./packed-app.ts";
import { buildRelease } from "./release-build.ts";
import { leased, simctl } from "./simctl.ts";

type Platform = "ios" | "android" | "headless" | "web";
type Release = "hub" | "serve" | "preview" | "vinext" | "nuxt" | "astro";
type Origin = {
  args: Array<string>;
  ready: RegExp;
  variables: Record<string, string>;
};
type Target = {
  read: (code: string) => Promise<string>;
  act: (args: Array<string>) => Promise<void>;
  run?: (args: Array<string>) => Promise<string>;
  reader?: () => Promise<string>;
};
type Step = FlowStep<Target>;
type App = {
  folder: string;
  title: string;
  routes: boolean;
  release: Release;
  color?: string;
  steps?: Array<Step>;
  devSteps?: Array<Step>;
  hasNativeCode?: boolean;
  isPacked?: boolean;
};
type Server = {
  drive: number;
  origin?: number;
  log: () => string;
  close: () => Promise<void>;
};

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { platform: { type: "string" } },
});
const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const CLI = path.join(root, "packages/cli/src/cli.ts");
const VITE = path.join(root, "node_modules/vite/bin/vite.js");
const sdk =
  process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");
const adb = adbPath();
const serial =
  process.env.ANDROID_SERIAL == null
    ? undefined
    : emulator(process.env.ANDROID_SERIAL);
const udid = leased(process.env.SN_SIMULATOR_UDID);
const device = process.env.SN_DEVICE;
const platform: Platform =
  options.platform === "headless" || options.platform === "web"
    ? options.platform
    : serial == null
      ? "ios"
      : "android";
const isPhone = platform === "ios" || platform === "android";
if (isPhone && (device == null || (serial == null && udid == null)))
  throw new Error(
    "run this through pnpm device so that SN_DEVICE and ANDROID_SERIAL or SN_SIMULATOR_UDID name the device, or pass --platform headless or --platform web",
  );
const hasThread =
  platform === "android" &&
  readFileSync(
    path.join(root, "hosts/android/build.gradle.kts"),
    "utf8",
  ).includes('"nativiumJsThread").getOrElse("ON")');
const on = device ?? platform;
const [target = on] = isPhone
  ? await targets([on], [], async (command, args) => {
      const { stdout } = await execFileAsync(command, args);
      return stdout;
    })
  : [on];
const isControl = process.env.NATIVIUM_DEVICE_CONTROL === "apps";
const logs = path.join(
  tmpdir(),
  "nativium-apps-device",
  `${on}-${process.pid}`,
);
const PACKED_SIDE = {
  ios: "iOS",
  android: "Android",
  headless: "the web",
  web: "the web",
}[platform];
const PACKED_APP = path.join(
  realpathSync(tmpdir()),
  "nativium-packed-app",
  createHash("sha256").update(root).digest("hex").slice(0, 8),
  on,
  "app",
);
mkdirSync(logs, { recursive: true });
const bundles = new Map<string, Bundled>();

function run(command: string, args: Array<string>, cwd = root): string {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

function terminate(id: string): void {
  try {
    simctl(["terminate", udid ?? "", id]);
  } catch {}
}

const transcript: Array<string> = [];

function say(line: string): void {
  transcript.push(...line.split("\n"));
  process.stdout.write(`${line}\n`);
}

const controllers = new Map<number, Promise<Controller>>();

async function drive(port: number, args: Array<string>): Promise<string> {
  const [op = "", ...rest] = args;
  try {
    if (!isOp(op)) throw new Error(`unknown operation ${op}`);
    const known = controllers.get(port);
    const controller = known ?? Controller.connect(`http://localhost:${port}/`);
    if (known == null) controllers.set(port, controller);
    const connected = await controller;
    const value = await connected.drive(op, rest, target, 30_000);
    return JSON.stringify(value, null, 2);
  } catch (error) {
    controllers.delete(port);
    return String(error);
  }
}

function driven(port: number): Target {
  return {
    read: async (code) => {
      const value = await drive(port, ["eval", code]);
      return value.replaceAll('"', "");
    },
    act: async (args) => {
      await drive(port, args);
    },
    run: async (args) => drive(port, args),
    reader: async () => {
      if (platform !== "android") return drive(port, ["reader"]);
      const { stdout } = await execFileAsync(adb, [
        "-s",
        serial ?? "",
        "exec-out",
        "uiautomator",
        "dump",
        "/dev/tty",
      ]);
      return stdout;
    },
  };
}

const FIND = `((selector) => {
  const search = (root) => {
    const found = root.querySelector(selector);
    if (found != null) return found;
    for (const element of root.querySelectorAll("*")) {
      const inner = element.shadowRoot == null ? null : search(element.shadowRoot);
      if (inner != null) return inner;
    }
    return null;
  };
  return search(document);
})`;

function text(selector: string): string {
  return String.raw`${FIND}(${JSON.stringify(selector)})?.textContent.replaceAll(/\s+/g, " ").trim() ?? null`;
}

function action([op = "", selector = "", value = ""]: Array<string>): string {
  if (op === "eval") return selector;
  const found = `${FIND}(${JSON.stringify(selector)})`;
  if (op === "tap") return `${found}.click()`;
  return `(() => {
    const input = ${found};
    input.focus();
    const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(input, input.value + ${JSON.stringify(value)});
    input.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: ${JSON.stringify(value)}, inputType: "insertText" }));
  })()`;
}

function shown(value: unknown): string {
  return JSON.stringify(value).replaceAll('"', "");
}

function shortened(code: string): string {
  return code.replaceAll(FIND, "find").replaceAll(/\s+/g, " ");
}

async function isShowing(
  target: Target,
  code: string,
  expected: string,
): Promise<boolean> {
  let actual = "";
  const deadline = Date.now() + 60_000;
  do {
    try {
      actual = await target.read(code);
    } catch (error) {
      actual = String(error);
    }
    if (actual === expected) return true;
    await delay(1000);
  } while (Date.now() < deadline);
  say(`  ${shortened(code)}: wanted ${expected}, got ${actual}`);
  return false;
}

function shows(code: string, expected: string): Step {
  return {
    name: `${shortened(code)} is ${expected}`,
    check: async (target) => isShowing(target, code, expected),
  };
}

function acts(args: Array<string>, code: string, expected: string): Step {
  return {
    name: args.join(" "),
    check: async (target) => {
      await target.act(args);
      return isShowing(target, code, expected);
    },
  };
}

const CLICKED = "nativium-apps-device-clicked";

function reads(pattern: RegExp): Step {
  const isRead = async (target: Target): Promise<boolean> => {
    let tree = "";
    for (let attempt = 0; attempt < 10; attempt++) {
      tree = (await target.reader?.()) ?? "";
      if (pattern.test(tree)) return true;
      await delay(1000);
    }
    say(`  the screen reader has no match for ${pattern}:\n${tree}`);
    return false;
  };
  return { name: `the screen reader reads ${pattern}`, check: isRead };
}

const SETTLED = `![...document.querySelectorAll("nv-dialog, nv-alertdialog, nv-sheet, nv-popover, nv-tooltip, nv-link-preview")].some((each) => each.shadowRoot?.querySelector("[data-nativium-surface]") != null)`;

const settles: Step = {
  name: "every surface closes",
  check: async (target) => {
    const hasSettled = await isShowing(target, SETTLED, "true");
    await delay(1000);
    return hasSettled;
  },
};

function picks(title: string, code: string, expected: string): Step {
  const isPicked = async (target: Target): Promise<boolean> => {
    let actual = "";
    let answer = "";
    for (let attempt = 0; attempt < 10; attempt++) {
      answer = (await target.run?.(["select", title])) ?? "";
      for (let read = 0; read < 4; read++) {
        await delay(500);
        actual = await target.read(code);
        if (actual === expected) return true;
      }
    }
    say(
      `  select ${title}: wanted ${expected}, got ${actual}; the driver answered ${answer}; presented: ${(await target.run?.(["surfaces"])) ?? ""}`,
    );
    return false;
  };
  return { name: `select ${title}`, check: isPicked };
}

function holds(selector: string, code: string, expected: string): Step {
  const isHeld = async (target: Target): Promise<boolean> => {
    const element = `${FIND}(${JSON.stringify(selector)})`;
    await target.read(`${element}.scrollIntoView({ block: "center" }), 1`);
    await delay(1000);
    const at = await target.read(
      `(() => { const box = ${element}.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2].map(Math.round).join(" "); })()`,
    );
    const [x = "", y = ""] = at.split(" ", 2);
    const held = (await target.run?.(["drag", x, y, x, y, "800"])) ?? "";
    if (
      held.includes('"touches": false') &&
      (await target.read(code)) !== expected
    )
      await target.act(["longpress", selector]);
    if (await isShowing(target, code, expected)) return true;
    const hit = await target.read(
      `document.elementFromPoint(${x}, ${y})?.outerHTML.slice(0, 120) ?? "nothing"`,
    );
    say(`  held at ${x} ${y} on ${hit}`);
    say(`  surfaces: ${(await target.run?.(["surfaces"])) ?? ""}`);
    return false;
  };
  return { name: `hold ${selector}`, check: isHeld };
}

type Screen = {
  width: number;
  height: number;
  pixel: (x: number, y: number) => Array<number>;
};

function screen(): Screen {
  if (platform === "android") {
    const raw = execFileSync(
      adb,
      ["-s", serial ?? "", "exec-out", "screencap"],
      { maxBuffer: 256 * 1024 * 1024 },
    );
    const width = raw.readUInt32LE(0);
    const height = raw.readUInt32LE(4);
    const offset = raw.length - width * height * 4;
    return {
      width,
      height,
      pixel: (x, y) => [
        ...raw.subarray(offset + (y * width + x) * 4).subarray(0, 3),
      ],
    };
  }
  const file = path.join(logs, "screen.bmp");
  simctl(["io", udid ?? "", "screenshot", "--type=bmp", file]);
  const bitmap = readFileSync(file);
  const offset = bitmap.readUInt32LE(10);
  const width = bitmap.readInt32LE(18);
  const rows = bitmap.readInt32LE(22);
  const bytes = bitmap.readUInt16LE(28) / 8;
  const height = Math.abs(rows);
  const stride = Math.ceil((width * bytes) / 4) * 4;
  return {
    width,
    height,
    pixel: (x, y) => {
      const at = offset + (rows > 0 ? height - 1 - y : y) * stride + x * bytes;
      return [bitmap[at + 2] ?? 0, bitmap[at + 1] ?? 0, bitmap[at] ?? 0];
    },
  };
}

const SHADE = [255, 0, 0, 0.5] as const;
const SAMPLES = [0.25, 0.5, 0.75].map((x) => [x, 0.3] as const);

async function isShaded(target: Target): Promise<boolean> {
  await target.read(
    `(() => { scrollTo(0, 0); const style = document.createElement("style"); style.className = "shade-check"; style.textContent = "#snaps::part(dialog)::backdrop { background-color: rgb(${SHADE.slice(0, 3).join(" ")} / ${SHADE[3]}) }"; document.head.append(style); document.querySelector("#snaps").setAttribute("backdropfrom", "148px"); return 1; })()`,
  );
  await delay(500);
  const before = screen();
  const points = SAMPLES.map(([x, y]) => [
    Math.round(before.width * x),
    Math.round(before.height * y),
  ]);
  const expected = points.map(([x = 0, y = 0]) =>
    before
      .pixel(x, y)
      .map((value, index) =>
        Math.round(value * (1 - SHADE[3]) + (SHADE[index] ?? 0) * SHADE[3]),
      ),
  );
  await target.read('document.querySelector("#snaps").show(), 1');
  let actual: Array<Array<number>> = [];
  let hasShade = false;
  for (let attempt = 0; attempt < 20; attempt++) {
    await delay(500);
    const after = screen();
    actual = points.map(([x = 0, y = 0]) => after.pixel(x, y));
    hasShade = actual.every((pixel, index) =>
      pixel.every(
        (value, channel) =>
          Math.abs(value - (expected[index]?.[channel] ?? 0)) <= 20,
      ),
    );
    if (hasShade) break;
  }
  await target.read(
    'document.querySelector("#snaps").close(), document.querySelector(".shade-check").remove(), document.querySelector("#snaps").removeAttribute("backdropfrom"), 1',
  );
  if (!hasShade)
    say(
      `  the sheet's backdrop: wanted ${JSON.stringify(expected)} at ${JSON.stringify(points)}, got ${JSON.stringify(actual)}`,
    );
  return (
    hasShade &&
    (await isShowing(target, 'document.querySelector("#snaps").open', "false"))
  );
}

function navigates(selector: string, code: string, expected: string): Step {
  const hasFollowed = async (target: Target): Promise<boolean> => {
    await target.read(
      `${FIND}(${JSON.stringify(selector)}).addEventListener("click", () => sessionStorage.setItem("${CLICKED}", String(performance.timeOrigin + performance.now()))), 1`,
    );
    await target.act(["tap", selector]);
    if (!(await isShowing(target, code, expected))) return false;
    const elapsed = await target.read(
      `(() => { const clicked = Number(sessionStorage.getItem("${CLICKED}")); const painted = performance.getEntriesByName("first-contentful-paint")[0]; return performance.timeOrigin > clicked && painted != null ? String(Math.round(performance.timeOrigin + painted.startTime - clicked)) : "in-document"; })()`,
    );
    say(
      `  ${selector}: ${/^\d+$/.test(elapsed) ? `next page painted ${elapsed} ms after the click` : elapsed}`,
    );
    return true;
  };
  return { name: `follow ${selector}`, check: hasFollowed };
}

type Dialog = "alert" | "confirm" | "prompt";

function asks(kind: Dialog, before: string): string {
  return `globalThis.hasAsked = true; localStorage.removeItem("answer"); setTimeout(() => { ${before} const asked = performance.now(); const answer = ${kind}("Leave?", "typed"); document.body.append(String(answer)); localStorage.setItem("answer", String(answer) + (performance.now() - asked > 1000 ? "" : " at once")); }), 1`;
}

const ANSWER =
  '(globalThis.hasAsked === true ? "same page" : "next page") + ", " + localStorage.getItem("answer")';

const ACCEPTED: Record<Dialog, string> = {
  alert: "undefined",
  confirm: "true",
  prompt: "typed",
};

function leavesDuring(kind: Dialog): Step {
  const hasLeft = async (target: Target): Promise<boolean> => {
    await target.read(asks(kind, 'location.href = "/";'));
    await delay(2000);
    await target.act(["answer", "accept"]);
    return isShowing(target, ANSWER, `next page, ${ACCEPTED[kind]}`);
  };
  return { name: `answer ${kind}() after a navigation`, check: hasLeft };
}

const SHEET = 'document.querySelector("#snaps")';
const CARET = 'document.querySelector("#caret")';

function answersAfter(
  kind: Dialog,
  name: string,
  {
    ready = "1",
    before = "",
    leave = () => {},
    comeBack = () => {},
    answers = 1,
  }: {
    ready?: string;
    before?: string;
    leave?: () => void;
    comeBack?: () => void;
    answers?: number;
  },
): Step {
  const hasAnswered = async (target: Target): Promise<boolean> => {
    await target.read(ready);
    leave();
    await delay(1500);
    await target.read(`${before} ${asks(kind, "")}`);
    await delay(1500);
    comeBack();
    await delay(1500);
    for (let count = 0; count < answers; count++) {
      try {
        await target.act(["answer", "accept"]);
      } catch (error) {
        say(`  ${String(error).slice(0, 200)}`);
      }
      await delay(1500);
    }
    const isAnswered = await isShowing(
      target,
      ANSWER,
      `same page, ${ACCEPTED[kind]}`,
    );
    await target.read(`${SHEET}.close(), 1`);
    await delay(1500);
    return isAnswered;
  };
  return {
    name: `${kind}() ${name}`,
    check: hasAnswered,
    recover: async () => true,
  };
}

function runsAfterAlert(
  name: string,
  {
    ready = "1",
    run,
    code,
    expected,
  }: { ready?: string; run: string; code: string; expected: string },
): Step {
  const hasRun = async (target: Target): Promise<boolean> => {
    await target.read(ready);
    await delay(500);
    await target.read(`setTimeout(() => { alert("Ready?"); ${run} }, 1), 1`);
    await delay(1500);
    await target.act(["answer", "accept"]);
    await delay(1500);
    return isShowing(target, code, expected);
  };
  return { name: `${name} right after alert()`, check: hasRun };
}

function bringToFront(id: string): void {
  simctl(["launch", udid ?? "", id]);
}

function returnToApp(): void {
  const listed = simctl(["spawn", udid ?? "", "launchctl", "list"]);
  bringToFront(
    /UIKitApplication:((?:dev\.nativium|com\.example)\.[^[]*)/.exec(
      listed,
    )?.[1] ?? "",
  );
}

const KINDS: Array<Dialog> = ["alert", "confirm", "prompt"];
const dialogSteps: Array<Step> = [
  ...KINDS.map((kind) =>
    answersAfter(kind, "right after a sheet closes", {
      ready: `${SHEET}.show(), 1`,
      before: `${SHEET}.close();`,
    }),
  ),
  answersAfter("confirm", "while a sheet opens", {
    before: `${SHEET}.show();`,
  }),
  answersAfter("confirm", "right after another dialog", {
    before: `setTimeout(() => alert("First"), 0);`,
    answers: 2,
  }),
  ...(platform === "ios"
    ? [
        answersAfter("confirm", "while another app is in front", {
          leave: () => {
            bringToFront("com.apple.Preferences");
          },
          comeBack: returnToApp,
        }),
      ]
    : []),
];

const NAVIGATION = 'document.querySelector("nv-navigation-bar")';
const navigationSteps: Array<Step> = [
  acts(
    [
      "eval",
      `document.body.insertAdjacentHTML("afterbegin", '<nv-navigation-bar heading="Mail" subheading="3 unread"></nv-navigation-bar>')`,
    ],
    `${NAVIGATION}?.heading`,
    "Mail",
  ),
  ...(platform === "android" ? [reads(/3 unread/)] : []),
  acts(["eval", `${NAVIGATION}.remove()`], `${NAVIGATION} == null`, "true"),
];

async function hasAskedAtStart(target: Target): Promise<boolean> {
  await target.read(
    'localStorage.setItem("held-file", "yes"), setTimeout(() => location.reload(), 1), 1',
  );
  const hasAsked = await hasAnsweredAtStart(target);
  await target.read('localStorage.removeItem("held-file"), 1');
  await delay(1000);
  return hasAsked;
}

async function hasLeftTwice(target: Target): Promise<boolean> {
  let beacons = 0;
  const server = createServer((request, response) => {
    if (request.url === "/beacon") beacons += 1;
    response.statusCode = 204;
    response.end();
  });
  const port = await listen(server, "127.0.0.1");
  try {
    await target.read(
      `globalThis.hasAsked = true; setTimeout(() => { location.href = "/?to=first"; navigator.sendBeacon("http://127.0.0.1:${port}/beacon", "left"); location.href = "/?to=last"; }), 1`,
    );
    const hasFollowed = await isShowing(
      target,
      '(globalThis.hasAsked === true ? "same page" : "next page") + ", " + location.search',
      "next page, ?to=last",
    );
    await delay(2000);
    if (beacons !== 1) say(`  wanted 1 beacon, got ${beacons}`);
    return hasFollowed && beacons === 1;
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

function forward(...args: Array<string>): void {
  if (platform === "android")
    run(adb, ["-s", serial ?? "", "reverse", ...args]);
}

async function hasSentAfterLeaving(target: Target): Promise<boolean> {
  const calls: Array<string> = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      calls.push(`${request.method} ${request.url} ${body}`.trim());
      const headers = {
        "access-control-allow-origin": request.headers.origin ?? "*",
        "access-control-allow-headers": "content-type",
      };
      if (request.url === "/beacon")
        setTimeout(() => {
          response.writeHead(307, { ...headers, location: "/moved" });
          response.end();
        }, 2000);
      else if (request.url === "/endless")
        setTimeout(() => {
          response.writeHead(200, headers);
          const writing = setInterval(() => {
            response.write("a".repeat(1024));
          }, 5);
          response.on("close", () => {
            clearInterval(writing);
            calls.push("closed /endless");
          });
        }, 2000);
      else
        setTimeout(
          () => {
            response.writeHead(204, headers);
            response.end();
          },
          request.method === "OPTIONS" ? 2000 : 0,
        );
    });
  });
  const port = await listen(server, "127.0.0.1");
  forward(`tcp:${port}`, `tcp:${port}`);
  const url = `http://127.0.0.1:${port}`;
  const wanted = [
    "closed /endless",
    "OPTIONS /json",
    "POST /beacon left",
    "POST /endless",
    "POST /json {}",
    "POST /moved left",
  ];
  try {
    await target.read(
      `globalThis.hasAsked = true; setTimeout(() => { navigator.sendBeacon("${url}/beacon", "left"); void fetch("${url}/json", { method: "POST", body: "{}", keepalive: true, headers: { "content-type": "application/json" } }).catch(() => {}); void fetch("${url}/endless", { method: "POST", keepalive: true }).catch(() => {}); location.href = "/?to=left"; }), 1`,
    );
    const hasFollowed = await isShowing(
      target,
      '(globalThis.hasAsked === true ? "same page" : "next page") + ", " + location.search',
      "next page, ?to=left",
    );
    for (
      let attempt = 0;
      attempt < 20 && calls.length < wanted.length;
      attempt++
    )
      await delay(500);
    const got = calls.toSorted((a, b) => a.localeCompare(b)).join(", ");
    const hasSent = got === wanted.join(", ");
    if (!hasSent) say(`  wanted ${wanted.join(", ")}, got ${got}`);
    return hasFollowed && hasSent;
  } finally {
    forward("--remove", `tcp:${port}`);
    server.closeAllConnections();
    server.close();
  }
}

async function hasOwnSnaps(target: Target): Promise<boolean> {
  const block =
    '<div style="height: 300px; margin-bottom: 300px; scroll-snap-align: start"></div>';
  const visit = async (
    to: string,
    count: number,
    snap: string,
  ): Promise<void> => {
    await target.read(
      `globalThis.hasAsked = true; setTimeout(() => { location.href = "/?to=${to}"; }), 1`,
    );
    await isShowing(
      target,
      '(globalThis.hasAsked === true ? "same page" : "next page") + ", " + location.search',
      `next page, ?to=${to}`,
    );
    await target.read(`(() => {
      const layer = document.createElement("div");
      layer.id = "own-snaps";
      layer.style.cssText = "position: fixed; z-index: 9; left: 0; top: 100px; width: 300px; height: 400px; background: white";
      if (${snap === "none"}) for (let filler = 0; filler < 100; filler++) document.createElement("i");
      for (let index = 0; index < ${count}; index++) {
        if (${snap === "none"}) document.createElement("i");
        const box = document.createElement("div");
        box.style.cssText = "position: absolute; left: " + (index % 5) * 60 + "px; top: 0; width: 60px; height: 400px; overflow-y: auto; scroll-snap-type: ${snap}";
        box.innerHTML = '<div style="height: 40px"></div>${block.repeat(3)}';
        layer.append(box);
      }
      document.body.append(layer);
      return 1;
    })()`);
    await delay(1000);
  };
  const dragged = async (column: number): Promise<number> => {
    const x = String(column * 60 + 30);
    await target.run?.(["drag", x, "400", x, "280", "600"]);
    await delay(2500);
    return Number(
      await target.read(
        `Math.round([...document.querySelector("#own-snaps").children].findLast((box) => box.offsetLeft === ${column * 60}).scrollTop)`,
      ),
    );
  };
  await visit("snaps", 60, "y mandatory");
  const snapped = await dragged(0);
  await visit("free", 5, "none");
  const free: Array<number> = [];
  for (let column = 0; column < 5; column++) free.push(await dragged(column));
  await target.read('document.querySelector("#own-snaps").remove(), 1');
  const isPassing =
    (snapped === 40 || snapped === 640) &&
    free.every((top) => top > 60 && top < 500);
  if (!isPassing)
    say(
      `  wanted 40 or 640 in the page that snaps and 60 to 500 in the next one, got ${snapped} and ${free.join(", ")}`,
    );
  return isPassing;
}

async function hasSentWhileLeaving(target: Target): Promise<boolean> {
  const calls: Array<[string, number]> = [];
  const note = (call: string): void => {
    calls.push([call, performance.now()]);
  };
  const timeOf = (name: string): number =>
    calls.find(([call]) => call === name)?.[1] ?? NaN;
  const server = createServer((request, response) => {
    const { url = "/" } = request;
    note(url);
    if (url.startsWith("/held/")) {
      response.on("close", () => {
        note(`closed ${url}`);
      });
      return;
    }
    const next = /^\/hop(\/.*)$/u.exec(url)?.[1];
    response.writeHead(next == null ? 204 : 307, {
      "access-control-allow-origin": request.headers.origin ?? "*",
      ...(next != null && { location: next }),
    });
    response.end();
  });
  const port = await listen(server, "127.0.0.1");
  forward(`tcp:${port}`, `tcp:${port}`);
  const url = `http://127.0.0.1:${port}`;
  const busy =
    "{ const end = performance.now() + 1500; while (performance.now() < end); }";
  const post = (to: string, init = ""): string =>
    `void fetch("${url}${to}", { method: "POST", body: "left", ${init} }).catch(() => {});`;
  const hasFollowed = async (to: string): Promise<boolean> =>
    isShowing(
      target,
      '(globalThis.hasAsked === true ? "same page" : "next page") + ", " + location.search',
      `next page, ?to=${to}`,
    );
  try {
    await target.read(
      `{ globalThis.hasAsked = true; const rules = document.createElement("script"); rules.type = "speculationrules"; rules.textContent = '{"prerender":[{"urls":["/?to=ready"]}]}'; document.head.append(rules); } 1`,
    );
    await delay(5000);
    await target.read(
      `${post("/held/early")} setTimeout(() => { location.href = "/?to=ready"; ${busy} navigator.sendBeacon("${url}/beacon", "left"); ${post("/plain")} ${post("/held/plain")} { const xhr = new XMLHttpRequest(); xhr.open("POST", "${url}/xhr"); xhr.send("left"); } ${post("/held/kept", "keepalive: true")} ${post("/hop/moved", "keepalive: true")} ${busy} }, 500), 1`,
    );
    const hasActivated = await hasFollowed("ready");
    await target.read(
      `{ globalThis.hasAsked = true; const Native = URL; let isLeaving = false; globalThis.URL = class extends Native { constructor(...args) { super(...args); if (isLeaving || !String(args[0]).endsWith("/last") || args[1] == null) return; isLeaving = true; location.href = "/?to=left"; ${busy} } }; ${post("/hop/last", "keepalive: true")} } 1`,
    );
    const hasLeft = await hasFollowed("left");
    await delay(3000);
    const got = calls
      .map(([call]) => call)
      .toSorted((a, b) => a.localeCompare(b))
      .join(" ");
    const wanted =
      "/beacon /held/early /held/kept /held/plain /hop/last /hop/moved /last /moved /plain /xhr closed /held/early closed /held/plain";
    if (got !== wanted) say(`  wanted ${wanted}, got ${got}`);
    const sentEarly = (["early", "plain"] as const).map(
      (name) => timeOf(`closed /held/${name}`) - timeOf("/held/plain"),
    );
    const isInTask = sentEarly.every((time) => time > 1000);
    if (!isInTask)
      say(
        `  wanted the last task's request over a second before the page's requests were canceled, got ${sentEarly.map((time) => time.toFixed(0)).join(" and ")} ms`,
      );
    return hasActivated && hasLeft && got === wanted && isInTask;
  } finally {
    forward("--remove", `tcp:${port}`);
    server.closeAllConnections();
    server.close();
  }
}

function deviceShell(...args: Array<string>): string {
  return run(adb, ["-s", serial ?? "", "shell", ...args]);
}

function activity(): string {
  return (
    /ResumedActivity[:=] ?ActivityRecord\{\S+ \S+ (\S+)/.exec(
      deviceShell("dumpsys", "activity", "activities"),
    )?.[1] ?? ""
  );
}

function survives(
  name: string,
  isPassing: (target: Target, id: string) => Promise<boolean>,
): Step {
  const hasSurvived = async (target: Target): Promise<boolean> => {
    const [id = ""] = activity().split("/", 1);
    const before = deviceShell("pidof", id);
    if (!(await isPassing(target, id))) return false;
    if (deviceShell("pidof", id) === before) return true;
    say("  the app's process restarted");
    return false;
  };
  return { name, check: hasSurvived };
}

function openLink(origin: string, link: string): void {
  deviceShell(
    "am",
    "start",
    "-n",
    activity(),
    "-a",
    "android.intent.action.VIEW",
    "-d",
    `'${origin}${link}'`,
    "--es",
    "nativiumServer",
    `'${withToken(`${origin}${link}`)}'`,
  );
}

function opensDuring(kind: Dialog, expected: string): Step {
  return survives(`open a link during ${kind}()`, async (target) => {
    const origin = await target.read("location.origin");
    await target.read(asks(kind, ""));
    await delay(2000);
    openLink(origin, "/");
    return isShowing(target, ANSWER, `next page, ${expected}`);
  });
}

function buttonNamed(label: string): string {
  return `[...document.querySelectorAll("button")].find((button) => button.textContent === "${label}")`;
}

const LATE_BUTTON = buttonNamed("Late");

function* repeated(message: Buffer, count: number): Generator<Buffer> {
  for (let sent = 0; sent < count; sent += 1) yield message;
}

function reopens(control: string, selector: string): Step {
  const state = `document.querySelector("${selector}").open`;
  const hold =
    "const end = performance.now() + 3000; while (performance.now() < end);";
  const closers = platform === "android" ? ["script", "user"] : ["script"];
  return {
    name: `a ${control} that ${closers.join(" or ")} closes stays open when a busy script opens it again`,
    check: async (target) => {
      for (const closer of closers) {
        await target.read(`${state} = true, 1`);
        await delay(1000);
        await target.read(
          closer === "user"
            ? `setTimeout(() => { ${hold} ${state} = false; ${state} = true; }, 200), 1`
            : `setTimeout(() => { ${state} = false; ${hold} ${state} = true; }, 200), 1`,
        );
        await delay(1000);
        if (closer === "user") deviceShell("input", "keyevent", "KEYCODE_BACK");
        await delay(4000);
        if (!(await isShowing(target, state, "true"))) {
          say(`  closed after the ${closer} closed it`);
          return false;
        }
        if (platform === "android")
          deviceShell("input", "keyevent", "KEYCODE_BACK");
        else if (target.run == null) await target.read(`${state} = false, 1`);
        else await target.run(["dismiss"]);
        if (!(await isShowing(target, state, "false"))) {
          say(`  the user could not dismiss what the ${closer} closed`);
          return false;
        }
      }
      return true;
    },
  };
}

const drawsStraight: Step = {
  name: "a WebGL canvas draws straight into its view",
  check: async (target) => {
    await target.read(
      `setTimeout(() => { const stage = document.createElement("div"); stage.id = "stage"; stage.style.cssText = "position: fixed; inset: 0; background: white"; stage.innerHTML = '<canvas width="64" height="64" style="position: absolute; left: 0; top: 75%; width: 20%; height: 15%"></canvas>'; document.body.append(stage); const canvas = stage.firstChild; const gl = canvas.getContext("webgl"); let left = 60; const draw = () => { gl.clearColor(1, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); left -= 1; if (left > 0) return requestAnimationFrame(draw); setTimeout(() => { const copy = document.createElement("canvas").getContext("2d"); copy.drawImage(canvas, 0, 0); stage.dataset.kept = copy.getImageData(32, 32, 1, 1).data.join(); }, 500); }; draw(); }, 0), 0`,
    );
    const isStraight = await isShowing(
      target,
      'document.querySelector("#stage")?.dataset.kept',
      "0,0,0,0",
    );
    const shown = colorsAt(0.1, 0.5);
    await target.read(`document.querySelector("#stage").remove(), 0`);
    if (shown === "101 111") return isStraight;
    say(`  wanted 101 111 on the screen, got ${shown}`);
    return false;
  },
};

const showsWhole: Step = {
  name: "a canvas keeps its last picture until the script that draws the next one is done",
  check: async (target) => {
    await target.read(
      `setTimeout(() => { const stage = document.createElement("div"); stage.id = "stage"; stage.style.cssText = "position: fixed; inset: 0; background: white"; stage.innerHTML = '<canvas width="64" height="64" style="position: absolute; left: 0; top: 75%; width: 20%; height: 15%"></canvas>'; document.body.append(stage); const context = stage.firstChild.getContext("2d"); context.fillStyle = "red"; context.fillRect(0, 0, 64, 64); setTimeout(() => { context.clearRect(0, 0, 64, 64); context.measureText("a"); const end = performance.now() + 8000; while (performance.now() < end); context.fillStyle = "blue"; context.fillRect(0, 0, 64, 64); }, 1000); }, 0), 0`,
    );
    await delay(2500);
    const during = colorsAt(0.1);
    await target.read("0");
    await delay(500);
    const after = colorsAt(0.1);
    await target.read(`document.querySelector("#stage").remove(), 0`);
    if (during === "100" && after === "001") return true;
    say(
      `  wanted 100 while the script ran and 001 after it, got ${during}, ${after}`,
    );
    return false;
  },
};

const holdsSocket: Step = {
  name: "a WebSocket stops reading while a long task keeps its messages waiting, and loses none when the server closes it",
  check: async (target) => {
    const size = 65_536;
    const count = 1024;
    const head = Buffer.alloc(10);
    head.writeUInt16BE(0x82_7f);
    head.writeBigUInt64BE(BigInt(size), 2);
    const message = Buffer.concat([head, Buffer.alloc(size)]);
    let read = 0;
    const open: { socket: Duplex | null } = { socket: null };
    const server = createServer();
    server.on("upgrade", (request, socket) => {
      open.socket = socket;
      socket.on("error", () => socket.destroy());
      const key = createHash("sha1")
        .update(
          `${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`,
        )
        .digest("base64");
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`,
      );
      socket.on("data", (sent: Buffer) => {
        if (sent[0] === 0x88) socket.end();
      });
      Readable.from(repeated(message, count))
        .on("end", () => socket.write(Buffer.from([0x88, 2, 0x03, 0xe8])))
        .pipe(socket, { end: false });
      setTimeout(() => {
        read = request.socket.bytesWritten - socket.writableLength;
      }, 1500);
    });
    const port = await listen(server, "127.0.0.1");
    forward(`tcp:${port}`, `tcp:${port}`);
    try {
      await target.read(
        `globalThis.got = 0, globalThis.ended = "", globalThis.socket = Object.assign(new WebSocket("ws://127.0.0.1:${port}/"), { binaryType: "arraybuffer", onopen: () => { const end = performance.now() + 2500; while (performance.now() < end); }, onmessage: ({ data }) => { got += data.byteLength; }, onclose: ({ code, wasClean }) => { ended = [code, wasClean, got].join(" "); } }), 0`,
      );
      const isWhole = await isShowing(
        target,
        "ended",
        `1000 true ${size * count}`,
      );
      const limit = (size * count) / 2;
      if (read === 0 || read > limit)
        say(
          `  wanted at most ${limit} bytes read during the task, got ${read}`,
        );
      return isWhole && read > 0 && read <= limit;
    } finally {
      forward("--remove", `tcp:${port}`);
      open.socket?.destroy();
      server.close();
    }
  },
};

function colorsAt(...places: Array<number>): string {
  const { width, height, pixel } = screen();
  return places
    .map((x) =>
      pixel(Math.round(width * x), Math.round(height * 0.82))
        .map((level) => Number(level > 60))
        .join(""),
    )
    .join(" ");
}

const leavesNothing: Step = {
  name: "an element removed while it plays leaves nothing on the ones that come after it",
  check: async (target) => {
    await target.read(
      `setTimeout(() => { const stage = document.createElement("div"); stage.id = "stage"; stage.style.cssText = "position: fixed; inset: 0; background: white"; stage.innerHTML = '<div style="position: absolute; left: 0; top: 75%; width: 20%; height: 15%; background: rgb(255, 0, 255)"></div>'; document.body.append(stage); stage.lastChild.animate([{ transform: "translateX(40vw)" }, { transform: "translateX(41vw)" }], { duration: 1000, iterations: Infinity }); }, 0), 0`,
    );
    await delay(1000);
    const playing = colorsAt(0.1, 0.5);
    await target.read(
      `setTimeout(() => { const box = document.querySelector("#stage").lastChild; box.remove(); setTimeout(() => { document.querySelector("#stage").append(...Array.from({ length: 300 }, () => box.cloneNode())); }, 100); }, 0), 0`,
    );
    await delay(1000);
    const after = colorsAt(0.1, 0.5);
    await target.read(`document.querySelector("#stage").remove(), 0`);
    if (playing === "111 101" && after === "101 111") return true;
    say(
      `  wanted 111 101 while it plays and 101 111 after it, got ${playing} and ${after}`,
    );
    return false;
  },
};

const nests: Step = {
  name: "a frame inside a frame loads, and is its window's first frame",
  check: async (target) => {
    await target.read(
      `(() => { const outer = document.createElement("iframe"); outer.id = "outer"; outer.srcdoc = "<iframe srcdoc=inner></iframe>"; document.body.append(outer); })(), 1`,
    );
    const isNested = await isShowing(
      target,
      `(() => { const view = document.querySelector("#outer")?.contentWindow; const inner = view?.document.querySelector("iframe")?.contentWindow; return [view?.length, inner?.document.body?.textContent, inner != null && view[0] === inner, inner?.parent === view].join(); })()`,
      "1,inner,true,true",
    );
    await target.read(`document.querySelector("#outer").remove(), 1`);
    return isNested;
  },
};

const playsAgain: Step = {
  name: "an animation goes on when its element scrolls back into view",
  check: async (target) => {
    await target.read(
      `setTimeout(() => { const stage = document.createElement("div"); stage.id = "stage"; stage.style.cssText = "position: absolute; left: 0; top: 0; width: 100%; height: 9000px; background: white"; stage.innerHTML = '<div style="position: absolute; left: 0; top: 75vh; width: 20%; height: 15vh; background: rgb(255, 0, 255)"></div>'; document.body.append(stage); scrollTo(0, 0); stage.lastChild.animate([{ transform: "translateX(0)" }, { transform: "translateX(60vw)" }], { duration: 1000, iterations: Infinity }); }, 0), 0`,
    );
    await delay(1000);
    await target.read("scrollTo(0, 8000), 0");
    await delay(1000);
    await target.read("scrollTo(0, 0), 0");
    const seen = new Set<string>();
    const times: Array<string> = [];
    const start = performance.now();
    const elapsed = (): string => (performance.now() - start).toFixed(0);
    for (const wait of [100, 270, 440, 610, 780, 950]) {
      await delay(wait);
      const from = elapsed();
      seen.add(colorsAt(0.1, 0.3, 0.5, 0.7));
      times.push(`${from}-${elapsed()}`);
    }
    await target.read(`document.querySelector("#stage").remove(), 0`);
    if (seen.size > 1) return true;
    say(
      `  it stood still once it was back: ${[...seen].join(", ")} in every look, at ${times.join(", ")} ms`,
    );
    return false;
  },
};

function moverLeft(): number {
  const { width, height, pixel } = screen();
  for (let y = Math.round(height * 0.45); y < height * 0.6; y += 8) {
    for (let x = 0; x < width; x += 1) {
      const [red = 0, green = 0, blue = 0] = pixel(x, y);
      if (red > 220 && green < 60 && blue > 220) return x;
    }
  }
  return -1;
}

const movesDuringTask: Step = {
  name: "scrolling and an animation go on during a long task",
  check: async (target) => {
    await target.read(
      `globalThis.scrolledTo = null, setTimeout(() => { const stage = document.createElement("div"); stage.id = "stage"; stage.innerHTML = '<div style="height: 6000px"></div><div style="position: fixed; left: 0; top: 50%; width: 40px; height: 40px; background: rgb(255, 0, 255)"></div>'; document.body.append(stage); stage.lastChild.animate([{ transform: "translateX(0)" }, { transform: "translateX(280px)" }], { duration: 20_000 }); scrollTo(0, 0); setTimeout(() => { const end = performance.now() + 10_000; while (performance.now() < end); const ended = Date.now(); setTimeout(() => { scrolledTo = [scrollY, ended]; }, 0); }, 500); }, 0), 0`,
    );
    await delay(2000);
    const seen = [moverLeft(), moverLeft(), moverLeft()];
    const [began = 0, swiped = 0] = deviceShell(
      "echo $EPOCHREALTIME; input swipe 200 900 200 200 500; echo $EPOCHREALTIME",
    )
      .split("\n")
      .map((time) => 1000 * Number(time));
    const isMoving =
      (seen[0] ?? -1) > 0 &&
      seen.every((left, index) => left > (seen[index - 1] ?? 0));
    if (!isMoving) say(`  the animated box was at ${seen.join(", ")}`);
    if (!(await isShowing(target, "scrolledTo != null", "true"))) return false;
    const [top, ended] = JSON.parse(
      await target.read("JSON.stringify(scrolledTo)"),
    ) as [number, number];
    if (ended - began < 2000)
      throw new InfraError(
        `the swipe began with ${Math.round(ended - began)} ms of the long task left, too late to judge the scroll`,
      );
    const hasScrolled = top > 100;
    if (!hasScrolled)
      say(
        `  the page was at ${top} when the task ended, ${Math.round(ended - swiped)} ms after the swipe`,
      );
    await target.read(
      `document.querySelector("#stage").remove(), scrollTo(0, 0), 0`,
    );
    return isMoving && hasScrolled;
  },
};

const opensMidChange: Step = {
  name: "alert() in the middle of a change shows none of it until it closes",
  check: async (target) => {
    await target.read(
      `setTimeout(() => { const box = document.createElement("div"); const paint = (color) => { box.style.background = color; }; box.id = "half"; box.style.cssText = "position: fixed; left: 0; top: 75%; width: 60px; height: 15%"; paint("rgb(255, 0, 255)"); document.body.append(box); __nativium.keys(["busy:1500"], 0); setTimeout(() => { paint("rgb(0, 0, 255)"); setTimeout(() => { paint("rgb(0, 255, 0)"); alert("Half"); paint("rgb(255, 255, 0)"); }, 100); }, 100); const end = performance.now() + 200; while (performance.now() < end); }, 0), 0`,
    );
    await delay(3000);
    const during = colorsAt(0.07);
    await target.act(["answer", "accept"]);
    await delay(500);
    const after = colorsAt(0.07);
    await target.read(`document.querySelector("#half").remove(), 0`);
    if (during === "101" && after === "110") return true;
    say(
      `  wanted 101 under the dialog and 110 after it, got ${during}, ${after}`,
    );
    return false;
  },
};

const closesMidFrame: Step = {
  name: "a page that closes while its frames wait leaves the next page alone",
  check: async (target) => {
    for (let round = 0; round < 5; round += 1) {
      await target.read(
        `window.isOld = true, setTimeout(() => { const fill = (length) => { const end = performance.now() + length; while (performance.now() < end) { document.body.append(document.createElement("p")); document.body.getBoundingClientRect(); } }; setTimeout(() => fill(300), 0); fill(100); location.reload(); fill(300); }, 1), 0`,
      );
      if (
        !(await isShowing(
          target,
          `window.isOld !== true && ${LATE_BUTTON} != null`,
          "true",
        ))
      )
        return false;
    }
    return true;
  },
};

function viewCount(): number {
  const [id = ""] = activity().split("/", 1);
  const dump = "/data/local/tmp/nativium-views.hprof";
  deviceShell("am", "dumpheap", "-g", id, dump);
  deviceShell("rm", "-f", dump);
  return Number(
    /Views:\s+(\d+)/.exec(deviceShell("dumpsys", "meminfo", id))?.[1],
  );
}

const letsPagesGo: Step = {
  name: "a page that a full load replaced goes, with its views",
  check: async (target) => {
    const before = viewCount();
    for (let round = 0; round < 6; round += 1) {
      await target.read(
        `window.isOld = true, document.body.insertAdjacentHTML("beforeend", '<p style="position: fixed; inset: 0; backdrop-filter: blur(4px)"></p>'), setTimeout(() => location.reload(), 500), 1`,
      );
      const isLoaded = await isShowing(
        target,
        `window.isOld !== true && ${LATE_BUTTON} != null`,
        "true",
      );
      if (!isLoaded) return false;
    }
    await delay(2000);
    const after = viewCount();
    if (after - before < 60) return true;
    say(`  six loads left ${after - before} views behind, ${before} at first`);
    return false;
  },
};

const savesWhileClosing: Step = {
  name: "a page that closes in the middle of a task still saves, and native work that outlives it finds its context",
  check: async (target) => {
    await target.read(`window.isOld = true, ${buttonNamed("Keep")}.click(), 1`);
    const isLoaded = await isShowing(
      target,
      `window.isOld !== true && ${LATE_BUTTON} != null`,
      "true",
    );
    if (!isLoaded) return false;
    await delay(2000);
    await target.read(`${buttonNamed("Kept")}.click(), 1`);
    return isShowing(target, text(".kept"), "Kept session secure now later");
  },
};

const leavesNextPageAlone: Step = {
  name: "a page that closes after the next one started leaves that page's audio session alone",
  check: async (target) => {
    await target.read(`window.isOld = true, ${buttonNamed("Stay")}.click(), 1`);
    const isLoaded = await isShowing(
      target,
      `window.isOld !== true && ${LATE_BUTTON} != null`,
      "true",
    );
    if (!isLoaded) return false;
    await delay(3000);
    await target.act(["tap", "#hear"]);
    return isShowing(target, text(".heard"), "Heard call");
  },
};

const keepsResultsApart: Step = {
  name: "native results that finish after a navigation stay out of the next page",
  check: async (target) => {
    const started = Number(
      await target.read(
        `${LATE_BUTTON}.click(), window.isOld = true, setTimeout(() => location.reload(), 1), Date.now()`,
      ),
    );
    const isLoaded = await isShowing(
      target,
      `window.isOld !== true && ${LATE_BUTTON} != null`,
      "true",
    );
    if (!isLoaded) return false;
    const asked = Number(
      await target.read(
        `${LATE_BUTTON}.click(), ${LATE_BUTTON}.click(), Date.now()`,
      ),
    );
    if (asked - started > 5000) {
      say(`  the page took ${asked - started} ms to load, so nothing was late`);
      return false;
    }
    return isShowing(
      target,
      text(".late"),
      "Late 80 of 80 from this page, 0 from the last",
    );
  },
};

const NESTED = [
  "Nested 5 (1000 <4 bottom 1 7 7> 199990000 3 3) 6 1024 2048",
  "TypeError then moved",
  "7 shrunk 4 1024 1024",
  "4 late 199990000 5 5",
  "task interrupted",
  "sync relayed",
].join(" | ");

const drawsWhileLeaving: Step = {
  name: "a page that draws and reads after it left reports nothing",
  check: async (target) => {
    await target.read(
      `setTimeout(() => { const canvas = document.createElement("canvas"); const video = document.createElement("video"); document.body.append(canvas, video); const context = canvas.getContext("2d"); context.fillRect(0, 0, 10, 10); sessionStorage.setItem("late", "none"); addEventListener("error", (event) => sessionStorage.setItem("late", event.message)); setTimeout(() => { location.href = "/?left"; const end = performance.now() + 1000; while (performance.now() < end); sessionStorage.setItem("late", sessionStorage.getItem("late") + ", drawn"); context.fillRect(0, 0, 20, 20); context.getImageData(0, 0, 1, 1); canvas.toDataURL(); video.getVideoPlaybackQuality(); }, 500); }), 1`,
    );
    await delay(2000);
    return isShowing(
      target,
      'location.search + " " + sessionStorage.getItem("late")',
      "?left none, drawn",
    );
  },
};

const opensOverNavigation = survives(
  "open a link before the page navigates and asks again",
  async (target) => {
    const origin = await target.read("location.origin");
    await target.read(
      'setTimeout(() => { alert("Saved"); location.href = "/?to=page"; alert("Bye"); }), 1',
    );
    await delay(2000);
    openLink(origin, "/?to=link");
    await delay(2000);
    await target.act(["answer", "accept"]);
    return isShowing(target, "location.search", "?to=link");
  },
);

function setLanguage(id: string, ...language: Array<string>): void {
  deviceShell("cmd", "locale", "set-app-locales", id, ...language);
}

function survivesLanguage(
  name: string,
  isPassing: (target: Target, id: string) => Promise<boolean>,
): Step {
  return survives(name, async (target, id) => {
    const level = Number(deviceShell("getprop", "ro.build.version.sdk"));
    if (level >= 33) return isPassing(target, id);
    say(
      `  skipped: Android sets one app's language from API 33 on, and this is API ${level}`,
    );
    return true;
  });
}

const recreatesDuringConfirm = survivesLanguage(
  "recreate the activity during confirm() over an open sheet",
  async (target, id) => {
    await target.read('document.querySelector("#snaps").show(), 1');
    await delay(1000);
    await target.read(asks("confirm", ""));
    await delay(2000);
    setLanguage(id, "--locales", "fr-FR");
    const hasClosed = await isShowing(target, ANSWER, "next page, false");
    setLanguage(id);
    await delay(2000);
    return hasClosed && isShowing(target, ANSWER, "next page, false");
  },
);

const recreatesWithWorkPosted = survivesLanguage(
  "recreate the activity with a network change posted behind it",
  async (target, id) => {
    await target.read(
      "window.isOld = true, setTimeout(() => { const wait = (length) => { const end = performance.now() + length; while (performance.now() < end); }; wait(5000); void navigator.connection; wait(1000); }, 1), 1",
    );
    await delay(1000);
    setLanguage(id, "--locales", "fr-FR");
    const isRecreated = await isShowing(
      target,
      "window.isOld === undefined",
      "true",
    );
    setLanguage(id);
    await delay(2000);
    return isRecreated && isShowing(target, `${LATE_BUTTON} != null`, "true");
  },
);

const hearsBeforeClosing = survivesLanguage(
  "a page that is busy while its activity closes still hears the touch and the hide that came before",
  async (target, id) => {
    const app = activity();
    await target.read(
      'localStorage.removeItem("closing"), window.isOld = true, addEventListener("pointerdown", () => localStorage.setItem("closing", "touched")), document.addEventListener("visibilitychange", () => localStorage.setItem("closing", localStorage.getItem("closing") + " " + document.visibilityState)), addEventListener("pagehide", () => localStorage.setItem("closing", localStorage.getItem("closing") + " pagehide")), navigator.wakeLock.request("screen").then(() => { window.lock = "held"; }), 1',
    );
    if (!(await isShowing(target, "window.lock", "held"))) return false;
    await target.read(
      "setTimeout(() => { const end = performance.now() + 10000; while (performance.now() < end); }, 1), 1",
    );
    await delay(500);
    deviceShell("input", "tap", "200", "900");
    await delay(500);
    deviceShell("input", "keyevent", "KEYCODE_HOME");
    await delay(2000);
    setLanguage(id, "--locales", "fr-FR");
    deviceShell("am", "start", "-n", app);
    const hasHeard = await isShowing(
      target,
      'window.isOld + " " + localStorage.getItem("closing")',
      "undefined touched hidden pagehide",
    );
    setLanguage(id);
    await delay(2000);
    return hasHeard && isShowing(target, `${LATE_BUTTON} != null`, "true");
  },
);

const HELD_FILE = `${ANSWER} + ", " + document.documentElement.dataset.heldFile`;

async function hasAnsweredAtStart({ run: ask }: Target): Promise<boolean> {
  for (let attempt = 0; attempt < 12; attempt++) {
    await delay(5000);
    const reply = (await ask?.(["answer", "accept"])) ?? "";
    if (reply.includes("answered")) return true;
  }
  say("  the page asked nothing at its start");
  return false;
}

const reopensFile = survivesLanguage(
  "recreate the activity during confirm() while a worker holds a file",
  async (target, id) => {
    await target.read(
      'localStorage.setItem("held-file", "yes"), localStorage.removeItem("answer"), setTimeout(() => location.reload(), 1), 1',
    );
    if (!(await hasAnsweredAtStart(target))) return false;
    const isHeld = await isShowing(target, HELD_FILE, "next page, null, open");
    await target.read(asks("confirm", ""));
    await delay(2000);
    setLanguage(id, "--locales", "fr-FR");
    if (!(await hasAnsweredAtStart(target))) return false;
    const isReopened = await isShowing(
      target,
      HELD_FILE,
      "next page, false, open",
    );
    await target.read('localStorage.removeItem("held-file"), 1');
    setLanguage(id);
    await delay(2000);
    return (
      (await isShowing(target, HELD_FILE, "next page, false, undefined")) &&
      isHeld &&
      isReopened
    );
  },
);

const DRAWING = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="gold"/><path d="M4 44 24 4 44 44Z" fill="none" stroke="navy" stroke-width="1.5"/></svg>')}`;

const DISPLAY = `
<style>
  body { margin: 0; }
  #display { position: absolute; inset: 0 0 auto; z-index: 9; height: 3000px; background: white; color: black; font: 16px/22px sans-serif; }
  #display > * { position: absolute; margin: 0; box-sizing: border-box; }
  #display .shade { left: 10px; top: 260px; width: 90px; height: 48px; border: 3px solid teal; border-radius: 8px; background: rgb(250 220 220); box-shadow: 0 4px 12px gray; }
  #display .drawn { left: 120px; top: 260px; }
  #display .tiled { left: 180px; top: 260px; width: 48px; height: 48px; background: url("${DRAWING}"); }
  #display .cut { left: 240px; top: 260px; width: 48px; height: 48px; background: teal; clip-path: circle(20px); }
  #display p { left: 10px; top: 330px; width: 280px; }
  #display .masked { left: 10px; top: 430px; width: 90px; height: 40px; background: navy; mask-image: linear-gradient(to right, black, transparent); }
  #display .blurred { left: 120px; top: 430px; width: 40px; height: 40px; background: navy; filter: blur(3px); }
  #display .turned { left: 190px; top: 430px; width: 80px; height: 30px; background: teal; transform: translate(6px, 4px) rotate(10deg); }
  #display .scroller { left: 10px; top: 490px; width: 130px; height: 80px; overflow: auto; scrollbar-width: none; }
  #display .scroller div { height: 400px; background: repeating-linear-gradient(teal 0 10px, gold 10px 25px); }
  #display .scroller i { position: absolute; top: 90px; left: 0; width: 20px; height: 12px; background: navy; animation: driven linear both; animation-timeline: scroll(nearest); }
  @keyframes driven { to { transform: translateX(100px); } }
  #display textarea { left: 150px; top: 490px; width: 130px; height: 80px; }
  #display .marked { left: 10px; top: 585px; width: 130px; text-decoration: underline wavy red; text-shadow: 2px 2px 3px gray; }
  #display svg { left: 255px; top: 585px; }
  #display .wide { left: 0; top: 625px; width: 50vw; height: 8px; background: navy; }
  #display canvas { left: 190px; top: 585px; width: 60px; height: 30px; }
  #display .rows { left: 0; top: 1400px; width: 300px; height: 1000px; }
  #display .rows div { height: 44px; border-bottom: 1px solid gray; }
  #display .rows img { width: 32px; height: 32px; vertical-align: middle; }
  @media (min-resolution: 3dppx) { #display .shade { background: rgb(200 240 200); } }
</style>
<div class="shade"></div>
<img class="drawn" src="${DRAWING}">
<div class="tiled"></div>
<div class="cut"></div>
<p>Text keeps its size and its lines, <b>bold</b>, <i>italic</i>, and <code>monospaced</code>, on a display of any density.</p>
<div class="masked"></div>
<div class="blurred"></div>
<div class="turned"></div>
<div class="scroller"><div></div><i></i></div>
<textarea>Typed text in a field</textarea>
<div class="marked">Decorated</div>
<svg width="40" height="30"><circle cx="15" cy="15" r="12" fill="gold" stroke="navy"/><text x="8" y="20" font-size="14">Ag</text></svg>
<canvas width="60" height="30"></canvas>
<div class="rows"></div>
<div class="wide"></div>`;

const SHOWS_DISPLAY = `(() => {
  document.querySelector("#display")?.remove();
  const display = document.createElement("div");
  display.id = "display";
  display.innerHTML = ${JSON.stringify(DISPLAY)};
  document.body.append(display);
  const rows = Array.from({ length: 20 }, (_, index) => '<div><img src="${DRAWING}"> Row ' + index + '</div>');
  display.querySelector(".rows").innerHTML = rows.join("");
  let drawn = "with a canvas";
  try {
    const context = display.querySelector("canvas").getContext("2d");
    context.fillStyle = "gold";
    context.fillRect(0, 0, 60, 30);
    context.strokeStyle = "navy";
    context.strokeRect(10.5, 5.5, 30, 18);
  } catch {
    drawn = "without a canvas, which this build leaves out";
  }
  getSelection().setBaseAndExtent(display.querySelector("b"), 0, display.querySelector("code"), 1);
  scrollTo(0, 200);
  display.querySelector(".scroller").scrollTop = 80;
  globalThis.displayLog = [];
  const heard = (name) => displayLog.push(name + " " + devicePixelRatio);
  addEventListener("resize", () => heard("resize"));
  globalThis.displayQuery = matchMedia("(resolution: " + devicePixelRatio + "dppx)");
  displayQuery.addEventListener("change", (event) => heard("change " + event.matches));
  return drawn;
})()`;

function displayState(dots: number): string {
  return `[globalThis.displayLog != null, devicePixelRatio, Math.abs(innerWidth * devicePixelRatio - ${dots}) <= devicePixelRatio, matchMedia("(resolution: " + devicePixelRatio + "dppx)").matches, matchMedia("(min-resolution: 3dppx)").matches, document.querySelector("#display canvas")?.width, String(getSelection())].join(" ")`;
}

function differing(one: Screen, other: Screen, scale: number): number {
  let count = 0;
  for (let y = Math.round(50 * scale); y < Math.round(440 * scale); y++)
    for (let x = 0; x < Math.round(300 * scale); x++) {
      const [first, second] = [one.pixel(x, y), other.pixel(x, y)];
      if (first.some((value, at) => Math.abs(value - (second[at] ?? 0)) > 24))
        count += 1;
    }
  return count;
}

async function parts(target: Target): Promise<Array<Screen>> {
  const top = screen();
  await target.read("scrollTo(0, 1400), 1");
  await delay(1000);
  const rows = screen();
  await target.read("scrollTo(0, 200), 1");
  await delay(1000);
  return [top, rows];
}

type Setting = { read: () => string; write: (value: string) => void };

function displaySetting(name: "size" | "density"): Setting {
  return {
    read: () =>
      /Override \w+: (\S+)/.exec(deviceShell("wm", name))?.[1] ?? "reset",
    write: (value) => {
      deviceShell("wm", name, value);
    },
  };
}

const DISPLAY_SETTINGS = [displaySetting("size"), displaySetting("density")];

const INVERTED = "accessibility_force_invert_color_enabled";

const NIGHT: Setting = {
  read: () =>
    /: (\w+)/.exec(deviceShell("cmd", "uimode", "night"))?.[1] ?? "no",
  write: (value) => {
    deviceShell("cmd", "uimode", "night", value);
  },
};

const COLOR_SETTINGS: Array<Setting> = [
  {
    read: () => deviceShell("getprop", "debug.hwui.force_dark").trim(),
    write: (value) => {
      deviceShell("setprop", "debug.hwui.force_dark", `'${value}'`);
    },
  },
  setting("secure", INVERTED),
  NIGHT,
];

function setting(namespace: string, name: string): Setting {
  return {
    read: () => deviceShell("settings", "get", namespace, name).trim(),
    write: (value) => {
      if (value === "null") deviceShell("settings", "delete", namespace, name);
      else deviceShell("settings", "put", namespace, name, value);
    },
  };
}

async function isPassingWith(
  settings: Array<Setting>,
  isPassing: () => Promise<boolean>,
): Promise<boolean> {
  const before = settings.map((setting) => setting.read());
  let hasPassed = false;
  try {
    hasPassed = await isPassing();
  } finally {
    for (const [at, setting] of settings.entries())
      try {
        setting.write(before[at] ?? "");
      } catch (error) {
        hasPassed = false;
        say(`  a setting wasn't restored: ${String(error)}`);
      }
  }
  return hasPassed;
}

function appearance(option: string): Setting {
  return {
    read: () => simctl(["ui", udid ?? "", option]).trim(),
    write: (value) => {
      simctl(["ui", udid ?? "", option, value]);
    },
  };
}

const HEARD: Array<[query: string, setting: Setting, off: string, on: string]> =
  platform === "ios"
    ? [
        [
          "(prefers-color-scheme: dark)",
          appearance("appearance"),
          "light",
          "dark",
        ],
        [
          "(max-width: 20em)",
          appearance("content_size"),
          "large",
          "accessibility-extra-extra-large",
        ],
        [
          "(prefers-contrast: more)",
          appearance("increase_contrast"),
          "disabled",
          "enabled",
        ],
      ]
    : [
        ["(prefers-color-scheme: dark)", NIGHT, "no", "yes"],
        ["(max-width: 20em)", setting("system", "font_scale"), "1.0", "2.0"],
        [
          "(prefers-contrast: more)",
          setting("secure", "high_text_contrast_enabled"),
          "0",
          "1",
        ],
        [
          "(prefers-reduced-motion: reduce)",
          setting("global", "animator_duration_scale"),
          "1.0",
          "0",
        ],
      ];

const hearsSettings: Step = {
  name: "an idle page hears each change of the system's settings once and repaints",
  check: async (target) =>
    isPassingWith(
      HEARD.map(([, changed]) => changed),
      async () => {
        for (const [, changed, off] of HEARD) changed.write(off);
        await delay(2000);
        await target.read(`(() => {
          globalThis.heardSettings = [];
          const style = document.createElement("style");
          style.className = "settings-check";
          const rules = ${JSON.stringify(HEARD.map(([query]) => query))};
          style.textContent = ":root { --on: 0 }" + rules.map((rule) => "@media " + rule + " { :root { --on: 1 } }").join("");
          document.head.append(style);
          for (const rule of rules)
            matchMedia(rule).addEventListener("change", ({ matches }) => {
              heardSettings.push([rule, matches, getComputedStyle(document.documentElement).getPropertyValue("--on").trim()].join(" "));
            });
        })(), 1`);
        await delay(1000);
        const expected: Array<string> = [];
        for (const [query, changed, off, on] of HEARD) {
          changed.write(on);
          await delay(3000);
          changed.write(off);
          await delay(3000);
          expected.push(`${query} true 1`, `${query} false 0`);
        }
        const heard = await target.read('heardSettings.join(", ")');
        await target.read(
          'document.querySelector(".settings-check").remove(), 1',
        );
        if (heard === expected.join(", ")) return true;
        say(`  wanted ${expected.join(", ")}, heard ${heard}`);
        return false;
      },
    ),
};

const DENSITIES = [
  ["a density change", "1080x2400", 560],
  ["a display size change", "1600x2560", 320],
] as const;

const followsDisplay = survives(
  "the page follows the display's density and size",
  async (target) =>
    isPassingWith(DISPLAY_SETTINGS, async () => {
      let hasPassed = true;
      deviceShell("wm", "size", "1080x2400");
      deviceShell("wm", "density", "420");
      await delay(3000);
      say(`  drawn ${await target.read(SHOWS_DISPLAY)}`);
      await parts(target);
      for (const [label, size, density] of DENSITIES) {
        const scale = density / 160;
        deviceShell("wm", "size", size);
        deviceShell("wm", "density", String(density));
        const hasFollowed = await isShowing(
          target,
          displayState(Number(size.split("x", 1)[0])),
          `true ${scale} true true ${scale >= 3} 60 bold, italic, and monospaced`,
        );
        await delay(4000);
        const log = await target.read('displayLog.join(", ")');
        const changed = await parts(target);
        await target.read("setTimeout(() => location.reload(), 1), 1");
        await isShowing(target, "globalThis.displayLog == null", "true");
        await target.read(SHOWS_DISPLAY);
        await delay(4000);
        const fresh = await parts(target);
        const counts = changed.map((one, at) =>
          differing(one, fresh[at] ?? one, scale),
        );
        say(
          `  ${label}: heard ${log}; pixels that differ from a new page: ${counts.join(", ")}`,
        );
        hasPassed &&= hasFollowed && counts.every((count) => count === 0);
        if (size === "1080x2400")
          hasPassed &&= log === `resize ${scale}, change false ${scale}`;
      }
      return hasPassed;
    }),
);

const RUNS_ON = `(() => {
  document.querySelector("#display")?.remove();
  document.body.insertAdjacentHTML("beforeend", '<div id="display" style="position:absolute;top:0;left:0;width:100%;height:90000px;z-index:9;background:repeating-linear-gradient(teal 0 100px, gold 100px 200px)"></div>');
  scrollTo(0, 0);
  globalThis.fling = { last: 0, at: null, moved: 0 };
  addEventListener("scroll", () => { fling.last = performance.now(); if (fling.at != null) fling.moved = scrollY - fling.at; });
  addEventListener("resize", () => { fling.at = scrollY; fling.quiet = performance.now() - fling.last; });
  return 1;
})()`;

const stopsFling = survives(
  "a fling doesn't move the page after the density changes",
  async (target) =>
    isPassingWith(DISPLAY_SETTINGS, async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        deviceShell("wm", "density", "420");
        await delay(3000);
        await target.read(RUNS_ON);
        await delay(1000);
        deviceShell("input swipe 500 1900 500 500 60; wm density 560; sleep 4");
        const fling = await target.read(
          "[fling.at, fling.quiet, fling.moved].join()",
        );
        const [at = 0, quiet = 0, moved = 0] = fling.split(",").map(Number);
        say(
          `  resized at ${Math.round(at)}, ${Math.round(quiet)} ms after a scroll, then moved ${moved.toFixed(1)}`,
        );
        if (at > 0 && quiet < 100) return Math.abs(moved) < 1;
      }
      say("  no change of density met a fling");
      return false;
    }),
);

const EDITS = `(() => {
  document.querySelector("#display")?.remove();
  document.body.insertAdjacentHTML("beforeend", '<div id="display" style="position:absolute;top:0;left:0;width:100%;height:3000px;z-index:9;background:white;color-scheme:light"><textarea id="edited" style="position:absolute;top:500px;left:20px;width:250px;height:100px;border:0;background:white;color:black;font:20px sans-serif;caret-color:rgb(255 0 255)"></textarea></div>');
  scrollTo(0, 300);
  return 1;
})()`;

const EDITOR =
  "(({ id, value, selectionStart, selectionEnd }) => [id, value, selectionStart, selectionEnd, Math.round(scrollY)].join())(document.activeElement)";

async function caretWidth(): Promise<number> {
  for (let attempt = 0; attempt < 12; attempt++) {
    const { width, height, pixel } = screen();
    for (let y = 0; y < height; y += 8) {
      let count = 0;
      for (let x = 0; x < width; x++) {
        const [red = 0, green = 0, blue = 0] = pixel(x, y);
        if (red > 230 && green < 60 && blue > 230) count += 1;
        else if (count > 0) return count;
      }
    }
    await delay(170);
  }
  return 0;
}

const keepsEditor = survives(
  "an editor keeps its text, caret, and keyboard through a density change",
  async (target) =>
    isPassingWith(
      [...DISPLAY_SETTINGS, setting("secure", "show_ime_with_hard_keyboard")],
      async () => {
        deviceShell("wm", "density", "420");
        deviceShell("settings put secure show_ime_with_hard_keyboard 1");
        await delay(3000);
        await target.read(EDITS);
        await delay(1000);
        await target.act(["tap", "#edited"]);
        await target.act(["type", "#edited", "Hello there"]);
        await target.read(
          'document.querySelector("#edited").setSelectionRange(5, 5), 1',
        );
        await delay(2000);
        let hasPassed = true;
        const before = await target.read(EDITOR);
        for (const density of [420, 560, 320]) {
          deviceShell("wm", "density", String(density));
          await delay(5000);
          const after = await target.read(EDITOR);
          const width = await caretWidth();
          const hasKeyboard = deviceShell("dumpsys", "input_method").includes(
            "mInputShown=true",
          );
          say(
            `  at ${density}: ${after}, a caret of ${width} pixels, the keyboard ${hasKeyboard ? "up" : "down"}`,
          );
          hasPassed &&=
            after === before &&
            hasKeyboard &&
            width === Math.round((2 * density) / 160);
        }
        deviceShell("input", "text", "XY");
        const hasTyped = await isShowing(
          target,
          "document.activeElement.value",
          "HelloXY there",
        );
        await target.read(
          'document.activeElement.blur(), document.querySelector("#display").remove(), scrollTo(0, 0), 1',
        );
        return hasPassed && hasTyped;
      },
    ),
);

const COLORS = `
<style>
  html, body { background: white !important; color-scheme: light !important; }
  #display { position: fixed; inset: 0; z-index: 9; background: white; }
  #display > * { position: absolute; box-sizing: border-box; left: 0; width: 100%; height: 100px; }
  #display .light { top: 200px; background: rgb(250 220 220); }
  #display .own { top: 300px; background: rgb(220 250 220); }
  #display input { top: 400px; width: 100px; }
  #display .dark { left: 150px; color-scheme: dark; }
  @media (prefers-color-scheme: dark) { #display .own { background: rgb(20 40 60); } }
</style>
<div class="light"></div>
<div class="own"></div>
<input>
<input class="dark">`;

const SHOWS_COLORS = `(() => {
  document.querySelector("#display")?.remove();
  const display = document.createElement("div");
  display.id = "display";
  display.innerHTML = ${JSON.stringify(COLORS)};
  document.body.append(display);
  return 1;
})()`;

const COLOR_POINTS = [
  [20, 150],
  [20, 250],
  [20, 350],
  [50, 450],
  [200, 450],
] as const;

const FORCED = [
  ["Force Dark", ["setprop", "debug.hwui.force_dark", "true"]],
  ["the expanded dark theme", ["settings", "put", "secure", INVERTED, "1"]],
] as const;

function shownColors(scale: number): string {
  const { pixel } = screen();
  return COLOR_POINTS.map(([x, y]) =>
    pixel(Math.round(x * scale), Math.round(y * scale)).join(" "),
  ).join(", ");
}

function hasDarkIcons(id: string): boolean {
  return deviceShell("dumpsys", "window", "windows")
    .split(/^ {2}Window #/m)
    .some(
      (window) =>
        window.split("\n", 1)[0]?.includes(` ${id}/`) === true &&
        window.includes("LIGHT_STATUS_BARS"),
    );
}

function lightens(): void {
  deviceShell("setprop", "debug.hwui.force_dark", "false");
  deviceShell("settings", "put", "secure", INVERTED, "0");
  deviceShell("cmd", "uimode", "night", "no");
}

async function isKeptUnderForcedDark(
  target: Target,
  isKept: (label: string) => Promise<boolean>,
): Promise<boolean> {
  let hasPassed = true;
  for (const [label, turnOn] of FORCED) {
    deviceShell(...turnOn);
    deviceShell("cmd", "uimode", "night", "yes");
    const isDark = await isShowing(
      target,
      'matchMedia("(prefers-color-scheme: dark)").matches',
      "true",
    );
    await delay(3000);
    const hasKept = await isKept(label);
    hasPassed &&= isDark && hasKept;
    lightens();
    await delay(2000);
  }
  return hasPassed;
}

const keepsColors = survives(
  "forced dark leaves the page's colors alone",
  async (target, id) => {
    const hasPassed = await isPassingWith(COLOR_SETTINGS, async () => {
      lightens();
      await target.read(SHOWS_COLORS);
      const scale = Number(await target.read("devicePixelRatio"));
      await delay(3000);
      const light = shownColors(scale);
      say(`  light: ${light}`);
      const expected = light.replace("220 250 220", "20 40 60");
      const [field, darkField] = light.split(", ").slice(3);
      const hasKept = await isKeptUnderForcedDark(target, async (label) => {
        const colors = shownColors(scale);
        const isReadable = hasDarkIcons(id);
        say(
          `  ${label}: ${colors}; ${isReadable ? "dark" : "light"} status bar icons`,
        );
        return colors === expected && isReadable;
      });
      return (
        hasKept &&
        light.startsWith("255 255 255, 250 220 220, 220 250 220, ") &&
        field === "255 255 255" &&
        darkField !== field
      );
    });
    await target.read("setTimeout(() => location.reload(), 1), 1");
    await isShowing(
      target,
      'document.querySelector("#display") == null',
      "true",
    );
    return hasPassed;
  },
);

const LIGHT_SHEET = `(() => {
  const style = document.createElement("style");
  style.className = "light-check";
  style.textContent = "html, body { background: white !important; color-scheme: light !important; } #snaps, #snaps::part(dialog) { background: rgb(250 220 220) !important; }";
  document.head.append(style);
  document.querySelector("#snaps").show();
  return 1;
})()`;

function sheetShare(scale: number): number {
  const { width, height, pixel } = screen();
  let count = 0;
  let total = 0;
  for (
    let y = Math.round(height - 100 * scale);
    y < height - 50 * scale;
    y += 4
  )
    for (let x = 0; x < width; x += 4) {
      total += 1;
      if (pixel(x, y).join(" ") === "250 220 220") count += 1;
    }
  return count / total;
}

const keepsSheetColors = survives(
  "forced dark leaves a sheet's colors alone",
  async (target) =>
    isPassingWith(COLOR_SETTINGS, async () => {
      lightens();
      await target.read(LIGHT_SHEET);
      const scale = Number(await target.read("devicePixelRatio"));
      await delay(3000);
      const light = sheetShare(scale);
      say(`  light: ${light.toFixed(2)} of the sheet has its own color`);
      const hasKept = await isKeptUnderForcedDark(target, async (label) => {
        const share = sheetShare(scale);
        say(`  ${label}: ${share.toFixed(2)}`);
        return Math.abs(share - light) < 0.05;
      });
      await target.read(
        'document.querySelector("#snaps").close(), document.querySelector(".light-check").remove(), 1',
      );
      return hasKept && light > 0.5;
    }),
);

const TURNS = [
  ["any", "portrait-primary"],
  ["landscape", "landscape-primary"],
  ["portrait", "portrait-primary"],
] as const;

const locksOrientation: Step = {
  name: "screen.orientation.lock() turns an iPhone, and an iPad says it can't",
  check: async (target) => {
    const isTablet =
      (await target.read("Math.min(screen.width, screen.height) > 600")) ===
      "true";
    let hasPassed = true;
    for (const [wanted, turned] of TURNS) {
      const answer = await target.read(
        `screen.orientation.lock("${wanted}").then(() => "locked", (error) => error.name)`,
      );
      await delay(3000);
      const actual = await target.read(
        '[screen.orientation.type, innerWidth > innerHeight ? "landscape" : "portrait"].join(" ")',
      );
      say(`  lock("${wanted}"): ${answer}, then ${actual}`);
      const type = isTablet ? "portrait-primary" : turned;
      hasPassed &&=
        actual === `${type} ${type.split("-", 1)[0]}` &&
        answer === (type === turned ? "locked" : "NotSupportedError");
    }
    await target.read("screen.orientation.unlock(), 1");
    return hasPassed;
  },
};

const FULL_BODY = `(() => {
  const style = document.createElement("style");
  style.id = "full-body";
  style.textContent = "html, body { height: 100% !important; margin: 0 !important } html { overflow: visible !important } body { overflow: hidden auto !important }";
  document.head.append(style);
  document.body.insertAdjacentHTML("beforeend", '<div id="tall" style="height: 9000px"></div>');
  scrollTo(0, 0);
  return [innerWidth / 2, innerHeight * 0.75, innerHeight * 0.25].map(Math.round).join(" ");
})()`;

const scrollsFullBody: Step = {
  name: "a page whose body fills the screen scrolls, stays put while the body hides its overflow, and is where it was afterward",
  check: async (target) => {
    const at = await target.read(FULL_BODY);
    const [x = "", from = "", to = ""] = at.split(" ", 3);
    const place = async (): Promise<number> => {
      await delay(isPhone ? 3000 : 300);
      return Number(await target.read("Math.round(scrollY)"));
    };
    const scroll = async (top: number): Promise<number> => {
      await target.read(`scrollTo(0, ${top}), 1`);
      return place();
    };
    const drag = async (): Promise<number> => {
      await delay(1000);
      await target.run?.(["drag", x, from, x, to, "300"]);
      return place();
    };
    const lock = async (isLocked: boolean): Promise<number> => {
      await target.read(
        isLocked
          ? 'document.body.style.setProperty("overflow", "hidden", "important"), 1'
          : 'document.body.style.overflow = "", 1',
      );
      return place();
    };
    const scripted = [
      await scroll(300),
      await lock(true),
      await scroll(500),
      await lock(false),
      await scroll(0),
    ].join(", ");
    say(`  a script puts the page at ${scripted}`);
    let isPassing = scripted === "300, 300, 500, 500, 0";
    if (isPhone) {
      const moved = await drag();
      await lock(true);
      const locked = await drag();
      const freed = await lock(false);
      const again = await drag();
      say(
        `  the page is at ${moved} after a drag, ${locked} after a drag while locked, ${freed} once unlocked, and ${again} after another drag`,
      );
      isPassing &&=
        moved > 50 && locked === moved && freed === moved && again > moved;
    } else say("  skipped the drags: this host scrolls only by script");
    await target.read(
      'document.querySelector("#full-body").remove(), document.querySelector("#tall").remove(), scrollTo(0, 0), 1',
    );
    return isPassing;
  },
};

function counter(title: string): App {
  return {
    folder: `frameworks/${title.toLowerCase()}`,
    title,
    routes: false,
    release: "hub",
  };
}

function metaframework(folder: string, title: string, release: Release): App {
  return { folder: `frameworks/${folder}`, title, routes: true, release };
}

function ladder(folder: string, title: string, steps: Array<Step> = []): App {
  return {
    folder: `apps/${folder}`,
    title,
    routes: false,
    release: "hub",
    steps: [shows(text("h1"), title), ...steps],
  };
}

function listsMilk(selector: string): string {
  return `[...document.querySelectorAll(${JSON.stringify(selector)})].some((item) => item.textContent.includes("Milk"))`;
}

const opensOptions = acts(
  ["tap", "#options"],
  'document.querySelector("nv-menu[for=options]").open',
  "true",
);

const APPS: Record<string, App> = {
  angular: counter("Angular"),
  lit: counter("Lit"),
  preact: counter("Preact"),
  react: { ...counter("React"), color: "rgb(1, 2, 3)" },
  solid: counter("Solid"),
  svelte: counter("Svelte"),
  vue: counter("Vue"),
  "react-router": metaframework("react-router", "React Router", "serve"),
  next: {
    ...metaframework("next", "Next.js", "vinext"),
    color: "rgb(1, 2, 3)",
  },
  "next-pages": metaframework("next-pages", "Next.js", "vinext"),
  "tanstack-start": metaframework(
    "tanstack-start",
    "TanStack Start",
    "preview",
  ),
  nuxt: metaframework("nuxt", "Nuxt", "nuxt"),
  sveltekit: metaframework("sveltekit", "SvelteKit", "preview"),
  astro: metaframework("astro", "Astro", "astro"),
  "astro-static": metaframework("astro-static", "Astro", "astro"),
  counter: ladder("counter", "Counter", [
    shows(text(".count"), "0"),
    acts(["tap", ".actions button:last-child"], text(".count"), "1"),
    scrollsFullBody,
    ...(platform === "ios" ? [locksOrientation] : []),
    ...(isPhone ? [{ ...hearsSettings, recover: async () => true }] : []),
    ...(platform === "android"
      ? [
          { ...keepsColors, recover: async () => true },
          followsDisplay,
          stopsFling,
          keepsEditor,
        ]
      : []),
  ]),
  todo: ladder("todo", "Todos", [
    acts(
      [
        "eval",
        'for (const button of document.querySelectorAll(".delete")) button.click()',
      ],
      text("li.empty"),
      "Nothing to do yet.",
    ),
    {
      name: "add Milk",
      check: async (target) => {
        await target.act(["type", "input.new", "Milk"]);
        await target.act(["tap", "button.add"]);
        return isShowing(target, listsMilk("li"), "true");
      },
    },
    shows(text(".remaining"), "1 item left"),
    acts(["tap", "li input"], text(".remaining"), "0 items left"),
    acts(["tap", "button.delete"], text("li.empty"), "Nothing to do yet."),
  ]),
  feed: ladder("feed", "Feed", [
    shows('document.querySelectorAll("article.post").length > 0', "true"),
  ]),
  notes: {
    ...ladder("notes", "Notes", [
      {
        name: "add Milk",
        check: async (target) => {
          await target.act(["type", ".new", "Milk"]);
          await target.act(["tap", ".add"]);
          return isShowing(target, listsMilk("li.note p"), "true");
        },
      },
    ]),
    hasNativeCode: true,
  },
  examples: ladder("examples", "Lisbon", [
    shows('document.querySelector("time").textContent.length > 0', "true"),
  ]),
  lab: {
    ...ladder("lab", "Lab", [
      ...(platform === "ios"
        ? [
            {
              name: "a task that navigates twice sends its beacon and ends at the second page",
              check: hasLeftTwice,
            },
          ]
        : []),
      ...(isPhone
        ? [
            {
              name: "a beacon and a keepalive fetch reach the server after their page is gone",
              check: hasSentAfterLeaving,
            },
            {
              name: "a scroller doesn't snap to the positions of the page before it",
              check: hasOwnSnaps,
            },
            {
              name: "a page that is being replaced still sends its requests during its last task, each once",
              check: hasSentWhileLeaving,
            },
          ]
        : []),
      nests,
      acts(
        ["tap", ".dialog-trigger"],
        'document.querySelector("#edit-profile").open === true',
        "true",
      ),
      ...(isPhone ? [reads(/Change your name/)] : []),
      acts(
        ["eval", 'document.querySelector("#edit-profile").close()'],
        'document.querySelector("#edit-profile").open',
        "false",
      ),
      ...(isPhone
        ? [
            settles,
            acts(
              [
                "eval",
                'globalThis.menuEvents = []; for (const type of ["beforetoggle", "toggle"]) document.querySelector("nv-menu[for=options]").addEventListener(type, (event) => { menuEvents.push([type, event.newState].join(" ")); })',
              ],
              "menuEvents.length",
              "0",
            ),
            opensOptions,
            ...(platform === "android" ? [reads(/Profile/)] : []),
            picks("Profile", text(".status"), "Last action: Opened profile"),
            shows(
              'document.querySelector("nv-menu[for=options]").open',
              "false",
            ),
            shows(
              "menuEvents.join()",
              "beforetoggle open,toggle open,beforetoggle closed,toggle closed",
            ),
            settles,
            opensOptions,
            picks("Bold", text(".formatting"), "Bold: on, size: medium"),
            {
              ...shows(
                'document.querySelector("nv-menu[for=options]").open',
                "true",
              ),
              recover: opensOptions.check,
            },
            picks("Large", text(".formatting"), "Bold: on, size: large"),
            shows(
              'document.querySelector("nv-menu[for=options]").open',
              "false",
            ),
            settles,
            opensOptions,
            picks("Email", text(".status"), "Last action: Shared by email"),
            settles,
            opensOptions,
            {
              ...acts(
                [
                  "eval",
                  'for (const isOpen of [false, true]) document.querySelector("nv-menu[for=options]").open = isOpen',
                ],
                'document.querySelector("nv-menu[for=options]").open',
                "true",
              ),
              name: "a menu closed and opened again in one task stays open",
            },
            picks("Bold", text(".formatting"), "Bold: off, size: large"),
            picks("Medium", text(".formatting"), "Bold: off, size: medium"),
            settles,
            reopens("menu", "nv-menu[for=options]"),
            settles,
            acts(
              [
                "eval",
                'document.querySelector("nv-menu[for=press-area]").addEventListener("beforetoggle", (event) => { event.preventDefault(); globalThis.isMenuCanceled = true; }, { once: true })',
              ],
              "globalThis.isMenuCanceled ?? false",
              "false",
            ),
            {
              ...holds(
                "#press-area",
                '[globalThis.isMenuCanceled, document.querySelector("nv-menu[for=press-area]").open].join(" ")',
                "true false",
              ),
              name: "a context menu whose beforetoggle is canceled stays closed",
            },
            settles,
            holds(
              "#press-area",
              'document.querySelector("nv-menu[for=press-area]").open',
              "true",
            ),
            picks("Copy", text(".status"), "Last action: Copied"),
            settles,
            acts(
              ["eval", 'document.querySelector("nv-select").disabled = true'],
              'document.querySelector("nv-select").matches(":disabled")',
              "true",
            ),
            {
              ...acts(
                ["tap", "#city"],
                'document.querySelector("nv-select").open',
                "false",
              ),
              name: "a disabled select stays closed",
            },
            acts(
              ["eval", 'document.querySelector("nv-select").disabled = false'],
              'document.querySelector("nv-select").matches(":disabled")',
              "false",
            ),
            acts(
              ["tap", "#city"],
              'document.querySelector("nv-select").open',
              "true",
            ),
            picks("Berlin", text(".picked"), "City: Berlin, country: none"),
            settles,
            reopens("select", "nv-select"),
            settles,
            acts(
              ["tap", ".sort"],
              'document.activeElement === document.querySelector(".sort")',
              "true",
            ),
            picks("Name", 'document.querySelector(".sort").value', "name"),
            settles,
            holds(
              "#autosave",
              'document.querySelector("nv-tooltip").shadowRoot.querySelector("[part=tooltip]").dataset.nativiumSurface ?? "none"',
              "fit",
            ),
            reads(/Changes save automatically/),
            acts(
              ["eval", 'document.querySelector("nv-tooltip").open = false'],
              'document.querySelector("nv-tooltip").shadowRoot.querySelector("[part=tooltip]").dataset.nativiumSurface ?? "none"',
              "none",
            ),
            settles,
            holds(
              "#svelte-link",
              'document.querySelector("nv-link-preview").shadowRoot.querySelector("[part=popover]").dataset.nativiumSurface ?? "none"',
              "fit",
            ),
            reads(/Web development for the rest of us/),
            shows('location.hostname === "svelte.dev"', "false"),
            acts(
              [
                "eval",
                'document.querySelector("nv-link-preview").open = false',
              ],
              'document.querySelector("nv-link-preview").shadowRoot.querySelector("[part=popover]").dataset.nativiumSurface ?? "none"',
              "none",
            ),
            settles,
            { name: "the sheet's backdrop shades the page", check: isShaded },
            ...(platform === "android" ? [drawsStraight] : []),
            showsWhole,
          ]
        : []),
      ...(isPhone
        ? [
            ...dialogSteps,
            ...navigationSteps,
            runsAfterAlert("focus() and setSelectionRange()", {
              ready:
                'document.body.insertAdjacentHTML("afterbegin", `<textarea id="caret">caret</textarea>`), 1',
              run: `${CARET}.focus(); ${CARET}.setSelectionRange(0, 0);`,
              code: `[document.activeElement.id, ${CARET}.selectionStart, ${CARET}.selectionEnd].join()`,
              expected: "caret,0,0",
            }),
            { name: "alert() as the page starts", check: hasAskedAtStart },
            ...KINDS.map((kind) => leavesDuring(kind)),
            drawsWhileLeaving,
          ]
        : []),
      ...(platform === "android"
        ? [
            opensDuring("alert", "undefined"),
            opensDuring("confirm", "false"),
            opensDuring("prompt", "null"),
            opensOverNavigation,
            { ...keepsSheetColors, recover: async () => true },
            recreatesDuringConfirm,
            reopensFile,
          ]
        : []),
    ]),
    hasNativeCode: true,
  },
  native: {
    ...ladder("native", ""),
    hasNativeCode: true,
    steps: [
      shows(
        'document.querySelector("h1").textContent.startsWith("Native code on ")',
        "true",
      ),
      ...(platform === "headless"
        ? []
        : [
            shows(
              text(".cameras"),
              `Cameras east ${platform} one, west ${platform} two`,
            ),
          ]),
      ...(platform === "headless"
        ? []
        : [
            shows(
              '(({ width, height }) => width > 200 && height > 10)(document.querySelector("native-volume").getBoundingClientRect())',
              "true",
            ),
          ]),
      ...(platform === "ios" || platform === "android"
        ? [
            shows(
              'document.querySelector("native-volume").hasAttribute("data-nativium-view")',
              "true",
            ),
            shows('document.querySelector("native-volume").label', "Volume"),
            shows(
              '(() => { const action = document.querySelector("native-action"); action.style.fontSize = ""; action.text = "Send"; const before = action.getBoundingClientRect(); action.style.fontSize = "32px"; const larger = action.getBoundingClientRect(); action.text = "Send the message"; const longer = action.getBoundingClientRect(); return larger.width > before.width + 20 && larger.height > before.height && longer.width > larger.width ? true : JSON.stringify([before, larger, longer].map((box) => [box.width, box.height])); })()',
              "true",
            ),
            reads(platform === "android" ? /"Volume"/ : /"embedded"/),
            shows(
              '(() => { const card = document.querySelector("native-card").getBoundingClientRect(); return document.querySelector("#note").dataset.nativiumSurface === "fill" && card.height > 40 ? true : JSON.stringify([card.width, card.height]); })()',
              "true",
            ),
            reads(/Notes from the page/),
            acts(
              ["eval", 'document.querySelector("native-volume").reset()'],
              'document.querySelector(".volume").textContent',
              "Volume 0",
            ),
          ]
        : []),
      ...(platform === "headless"
        ? []
        : [
            acts(
              [
                "eval",
                '[...document.querySelectorAll("button")].find((button) => button.textContent === "Count").click()',
              ],
              String.raw`/^Counted \d+ read/.test(document.querySelector(".counted").textContent)`,
              "true",
            ),
          ]),
      ...(platform === "ios" || platform === "android"
        ? [
            acts(
              [
                "eval",
                '[...document.querySelectorAll("button")].find((button) => button.textContent === "Nest").click()',
              ],
              text(".nested"),
              NESTED,
            ),
            acts(
              [
                "eval",
                '[...document.querySelectorAll("button")].find((button) => button.textContent === "Size").click()',
              ],
              text(".sized"),
              "Sized task sized",
            ),
            acts(
              [
                "eval",
                '[...document.querySelectorAll("button")].find((button) => button.textContent === "Post").click()',
              ],
              text(".posted"),
              platform === "ios" || hasThread
                ? "Posted task first 3 last interrupted | free"
                : "Posted task first 1 2 3 last interrupted | free",
            ),
            acts(
              [
                "eval",
                '[...document.querySelectorAll("button")].find((button) => button.textContent === "Order").click()',
              ],
              text(".ordered"),
              "Ordered 1 2 3 4 returned NotAllowedError no",
            ),
            runsAfterAlert(
              "events and callbacks that native calls need answers to",
              {
                ready: 'document.querySelector(".nested").textContent = "", 1',
                run: '[...document.querySelectorAll("button")].find((button) => button.textContent === "Nest").click();',
                code: text(".nested"),
                expected: NESTED,
              },
            ),
            acts(
              [
                "eval",
                '[...document.querySelectorAll("button")].find((button) => button.textContent === "Hash").click()',
              ],
              text(".hashed"),
              `Hashed ${hasThread ? "worker" : "main"} | worker 242 cfd26861 progress 2 order 1 2 1 2 3 3 lab NotSupportedError offered 242 124750 text 4 \u{C9} \u{E9} -1 1/1/70 15 1,234.5 one true`,
            ),
            platform === "ios"
              ? acts(
                  [
                    "eval",
                    '[...document.querySelectorAll("button")].find((button) => button.textContent === "Shade").click()',
                  ],
                  text(".shaded"),
                  "Shaded and back",
                )
              : closesMidFrame,
            ...(platform === "android"
              ? [recreatesWithWorkPosted, hearsBeforeClosing]
              : []),
            ...(hasThread ? [movesDuringTask] : []),
            leavesNothing,
            playsAgain,
            holdsSocket,
            savesWhileClosing,
            leavesNextPageAlone,
            keepsResultsApart,
          ]
        : []),
    ],
    devSteps: [
      ...(hasThread ? [opensMidChange] : []),
      ...(platform === "android" ? [letsPagesGo] : []),
    ],
  },
  kit: { ...ladder("kit", "Items"), release: "preview" },
  packed: {
    folder: PACKED_APP,
    title: "Welcome to Nativium",
    routes: false,
    release: "hub",
    isPacked: true,
    hasNativeCode: true,
    steps: [
      shows(text("h1"), "Welcome to Nativium"),
      shows(text("#greeting"), `Hello, Ada, from ${PACKED_SIDE}`),
      shows(text("#inline"), `Hello, Bo, from ${PACKED_SIDE}`),
      acts(["tap", "button"], text("button"), "Count: 1"),
    ],
  },
};

const drift = Object.keys({ ...APPS, ...APP_FOLDERS }).filter(
  (name) => name !== "packed" && APP_FOLDERS[name] !== APPS[name]?.folder,
);
if (drift.length > 0)
  throw new Error(
    `scripts/app-folders.ts doesn't match the apps here for ${drift.join(", ")}`,
  );

function cliOf(app: App): string {
  return app.isPacked === true ? packedCli(app.folder) : CLI;
}

const GROUPS: Record<string, Array<string>> = {
  frameworks: Object.keys(APPS).filter((name) =>
    APPS[name]?.folder.startsWith("frameworks/"),
  ),
  apps: Object.keys(APPS).filter((name) =>
    APPS[name]?.folder.startsWith("apps/"),
  ),
};

async function start(
  name: string,
  args: Array<string>,
  cwd: string,
  ready: RegExp,
  variables: Record<string, string> = {},
): Promise<ChildProcess> {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...variables },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output: Array<string> = [];
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${name} didn't start:\n${output.join("")}`));
    }, 600_000);
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk: Uint8Array) => {
        output.push(String(chunk));
        writeFileSync(path.join(logs, `${name}.log`), output.join(""));
        if (!ready.test(output.join(""))) return;
        clearTimeout(timer);
        resolve(child);
      });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`${name} exited with ${code}:\n${output.join("")}`));
    });
  });
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode != null) return;
  const exited = new Promise<string>((resolve) => {
    child.once("exit", () => resolve("exited"));
  });
  child.kill("SIGINT");
  const outcome = await Promise.race([
    exited,
    delay(10_000, "timeout", { ref: false }),
  ]);
  if (outcome === "timeout") child.kill("SIGKILL");
}

async function isWorking(
  app: App,
  target: Target,
  label: string,
  log: () => string,
): Promise<boolean> {
  const flow: Array<Step> = app.steps ?? [
    shows(text("h1"), app.title),
    ...(app.color == null
      ? []
      : [
          shows(
            'getComputedStyle(document.querySelector("h1")).color',
            app.color,
          ),
        ]),
    shows('document.querySelectorAll("astro-island[ssr]").length', "0"),
    acts(["tap", ".count"], text(".count"), "Count: 1"),
    ...(app.routes
      ? []
      : [acts(["tap", ".count"], text(".count"), "Count: 2")]),
    shows(`${FIND}("ul").querySelectorAll("li").length`, "2"),
    acts(["type", ".name", "Ada"], text(".echo"), "Hello, Ada"),
    ...(app.routes
      ? [
          navigates(".about", text(".message"), "From the server"),
          acts(["tap", ".home"], text("h1"), app.title),
        ]
      : []),
  ];
  const hasPassed = await isEveryStepPassing(
    [...flow, { name: "nested sync chain", check: canBounce }],
    target,
    say,
  );
  const hasNoErrors = await isQuiet(log);
  let waits = "";
  try {
    waits = await target.read(
      "String(globalThis.__nativium?.stats?.().uiWaits ?? '')",
    );
  } catch {}
  say(
    `${label} ${hasPassed && hasNoErrors ? "ok" : "FAILED"}${/^\d+$/.test(waits) ? ` (uiWaits ${waits})` : ""}`,
  );
  return hasPassed && hasNoErrors;
}

async function isQuiet(log: () => string): Promise<boolean> {
  await delay(500);
  const { counted, noted } = judgeAppErrors(log());
  for (const line of [...noted, ...counted]) say(`  ${line}`);
  return counted.length === 0;
}

const BOUNCE = `(() => {
  const bounce = globalThis.__nativium?.bounce;
  if (typeof bounce !== "function") return "";
  let interruptions = 0;
  bounce(-1, () => { interruptions += 1; });
  const free = performance.now() + 100;
  while (performance.now() < free);
  const waits = globalThis.__nativium.stats().chainWaits;
  const box = document.createElement("div");
  document.body.append(box);
  globalThis.__bounced = 0;
  const next = (depth) => {
    box.append(document.createElement("i"));
    box.getBoundingClientRect();
    setTimeout(() => { globalThis.__bounced += 1; });
    return depth > 0 ? bounce(depth - 1, next) + 1 : 0;
  };
  const reached = bounce(6, next);
  const children = box.childElementCount;
  box.remove();
  return [reached, children, globalThis.__nativium.stats().chainWaits - waits, interruptions].join(" ");
})()`;

async function canBounce(target: Target): Promise<boolean> {
  const chained = await target.read(BOUNCE);
  if (chained === "") return true;
  await delay(500);
  const posted = await target.read("String(globalThis.__bounced)");
  if (chained === "6 7 0 0" && posted === "7") return true;
  say(
    `  nested sync chain and timers: wanted 6 7 0 0, 7, got ${chained}, ${posted}`,
  );
  return false;
}

function logFile(name: string): () => string {
  return () => readFileSync(path.join(logs, `${name}.log`), "utf8");
}

async function devServer(name: string, app: App, cwd: string): Promise<Server> {
  const child = await start(
    name,
    [
      cliOf(app),
      "dev",
      platform,
      ...(device == null ? [] : ["--on", device]),
      "--port",
      "0",
    ],
    cwd,
    LOCAL_URL,
  );
  const log = logFile(name);
  return {
    drive: Number(LOCAL_URL.exec(log())?.[2]),
    log,
    close: async () => stop(child),
  };
}

async function hub(name: string): Promise<Server> {
  const lines: Array<string> = [];
  const write = (line: string): void => {
    lines.push(line);
    writeFileSync(path.join(logs, `${name}.log`), lines.join("\n"));
  };
  const logger = {
    ...createLogger("silent"),
    info: write,
    warn: write,
    error: write,
  };
  const relay = new Hub(
    () => ({ channel: "start", entry: "", root: "", driver: "", globals: "" }),
    () => logger,
    () => new Set(),
    () => ({ root: "", cacheDir: "" }),
  );
  const server = createServer((_, response) => {
    response.statusCode = 404;
    response.end();
  });
  relay.attach(server);
  return {
    drive: await listen(server, "127.0.0.1"),
    log: () => lines.join("\n"),
    close: async () => {
      await Promise.race([
        relay.channel.close?.(),
        delay(10_000, undefined, { ref: false }),
      ]);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function files(folder: string, isOffline: boolean): Promise<Server> {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const candidates = [pathname, path.join(pathname, "index.html")];
    for (const candidate of candidates) {
      const file = path.join(folder, candidate);
      if (!existsSync(file) || !statSync(file).isFile()) continue;
      if (file.endsWith(".js"))
        response.setHeader("content-type", "text/javascript");
      response.end(readFileSync(file));
      return;
    }
    if (isOffline) {
      request.socket.destroy();
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  return {
    drive: await listen(server, "127.0.0.1"),
    log: () => "",
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function originOf(release: Release, cwd: string): Origin {
  const at = "0";
  if (release === "serve")
    return {
      args: [
        path.join(cwd, "node_modules/@react-router/serve/bin.cjs"),
        "./build/server/index.js",
      ],
      ready: /localhost:\d+/,
      variables: { PORT: at },
    };
  if (release === "preview")
    return {
      args: [VITE, "preview", "--port", at],
      ready: /Local:/,
      variables: {},
    };
  if (release === "vinext")
    return {
      args: [
        path.join(cwd, "node_modules/vinext/dist/cli.js"),
        "start",
        "--port",
        at,
      ],
      ready: /running at/,
      variables: {},
    };
  if (release === "astro")
    return {
      args: [
        path.join(cwd, "node_modules/astro/bin/astro.mjs"),
        "preview",
        "--port",
        at,
        "--ignore-lock",
      ],
      ready: /localhost:\d+/,
      variables: {},
    };
  return {
    args: [path.join(cwd, ".output/server/index.mjs")],
    ready: /Listening on/,
    variables: { PORT: at, HOST: "127.0.0.1" },
  };
}

async function releaseServer(
  name: string,
  app: App,
  cwd: string,
): Promise<Server> {
  if (app.release === "hub") return hub(`${name}-hub`);
  const { args, ready, variables } = originOf(app.release, cwd);
  const origin = await start(`${name}-origin`, args, cwd, ready, variables);
  const relay = await hub(`${name}-hub`);
  return {
    drive: relay.drive,
    log: relay.log,
    origin: listeningPort(origin.pid ?? 0),
    close: async () => {
      await relay.close();
      await stop(origin);
    },
  };
}

async function bundleNative(cwd: string): Promise<Bundled> {
  process.chdir(cwd);
  try {
    return await bundleApp(cwd, {
      hasDriver: true,
      platform: platform === "ios" ? "ios" : "android",
    });
  } finally {
    process.chdir(root);
  }
}

function find(folder: string, pattern: RegExp): string {
  const entries = readdirSync(folder, { recursive: true, withFileTypes: true });
  for (const entry of entries)
    if (pattern.test(entry.name))
      return path.join(entry.parentPath, entry.name);
  throw new Error(`no ${String(pattern)} in ${folder}`);
}

function builtIos(cwd: string): { bundle: string; id: string } {
  const bundle = find(path.join(cwd, "dist/ios"), /\.app$/);
  const id = run("plutil", [
    "-extract",
    "CFBundleIdentifier",
    "raw",
    path.join(bundle, "Info.plist"),
  ]).trim();
  return { bundle, id };
}

function launchIos(cwd: string, port: number): () => void {
  const { bundle, id } = builtIos(cwd);
  simctl(["install", udid ?? "", bundle]);
  simctl([
    "launch",
    "--terminate-running-process",
    udid ?? "",
    id,
    "-nativiumServer",
    withToken(`http://localhost:${port}/`),
  ]);
  return () => {
    terminate(id);
    try {
      simctl(["uninstall", udid ?? "", id]);
    } catch (error) {
      say(`  couldn't uninstall ${id}: ${String(error).slice(0, 300)}`);
    }
  };
}

function launchAndroid(cwd: string, ports: Array<number>): () => void {
  const apk = find(path.join(cwd, "dist/android"), /\.apk$/);
  const tools = path.join(sdk, "build-tools");
  const latest = readdirSync(tools)
    .toSorted((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .at(-1);
  const id = run(path.join(tools, latest ?? "", "aapt2"), [
    "dump",
    "packagename",
    apk,
  ]).trim();
  const shell = (...args: Array<string>): string =>
    run(adb, ["-s", serial ?? "", ...args]);
  shell("install", "-r", apk);
  for (const port of ports) shell("reverse", `tcp:${port}`, `tcp:${port}`);
  const activity =
    shell("shell", "cmd", "package", "resolve-activity", "--brief", id)
      .trim()
      .split("\n")
      .at(-1) ?? "";
  run(
    adb,
    startActivity(serial ?? "", activity.trim(), {
      nativiumServer: withToken(`http://localhost:${ports.at(-1)}/`),
      nativiumDevice: target,
    }),
  );
  return () => {
    shell("shell", "am", "force-stop", id);
    shell("uninstall", id);
    shell("reverse", "--remove-all");
  };
}

async function isWorkingOnPhone(
  cwd: string,
  server: Server,
  label: string,
  isPassing: (port: number) => Promise<boolean>,
): Promise<boolean> {
  try {
    const close =
      platform === "ios"
        ? launchIos(cwd, server.drive)
        : launchAndroid(cwd, [
            ...(server.origin == null ? [] : [server.origin]),
            server.drive,
          ]);
    try {
      const hasPassed = await isPassing(server.drive);
      say(`${label} ${hasPassed ? "ok" : "FAILED"}`);
      return hasPassed;
    } finally {
      close();
    }
  } finally {
    await server.close();
  }
}

async function hasKeptCookies(cwd: string, port: number): Promise<boolean> {
  const target = driven(port);
  const { id } = builtIos(cwd);
  const lasting = "; Max-Age=3600; Path=/";
  const gone = "; Max-Age=0; Path=/";
  const server = createServer(({ url = "/", headers }, response) => {
    const answers: Record<string, Array<string>> = {
      "/before": [`removed=old${lasting}`, `replaced=old${lasting}`],
      "/redirect": [`redirected=new${lasting}`],
      "/last": [
        `kept=new${lasting}`,
        `removed=${gone}`,
        `replaced=new${lasting}`,
        "session=new; Path=/",
        "short=new; Max-Age=2; Path=/",
      ],
    };
    response.setHeader("access-control-allow-origin", headers.origin ?? "*");
    response.setHeader("access-control-allow-credentials", "true");
    response.setHeader("cache-control", "no-store");
    response.setHeader(
      "set-cookie",
      answers[url] ?? (url === "/" ? [] : [`count=${url.slice(1)}${lasting}`]),
    );
    if (url === "/redirect") response.writeHead(302, { location: "/" });
    response.end(headers.cookie ?? "");
    if (url === "/before" || url === "/last") server.emit("changed");
  });
  const origin = `http://localhost:${await listen(server, "127.0.0.1")}`;
  const get = (address: string): string =>
    `await fetch("${origin}" + ${address}, { credentials: "include" })`;
  const isHolding = async (expected: string): Promise<boolean> =>
    isShowing(
      target,
      `((async () => { const sent = await (${get('"/"')}).text(); globalThis.held = [...new Set([document.cookie, sent].map((list) => list.split("; ").sort().join(" ")))].join(" | "); })(), String(globalThis.held))`,
      expected,
    );
  const change = async (work: string): Promise<void> => {
    const changed = once(server, "changed");
    await target.read(`((async () => { ${work} })(), 1)`);
    await changed;
  };
  try {
    await change(
      `document.cookie = "unwritten=old${lasting}"; document.cookie = "unstored=old${lasting}"; ${get('"/before"')};`,
    );
    if (
      !(await isHolding("removed=old replaced=old unstored=old unwritten=old"))
    )
      return false;
    await delay(5000);
    await change(
      `document.cookie = "written=new${lasting}"; document.cookie = "unwritten=${gone}"; await cookieStore.set({ name: "stored", value: "new", expires: Date.now() + 3600000 }); await cookieStore.delete("unstored"); ${get('"/redirect"')}; for (let count = 1; count <= 20; count += 1) ${get('"/" + count')}; ${get('"/last"')};`,
    );
    simctl(["launch", udid ?? "", "com.apple.Preferences"]);
    await delay(300);
    terminate(id);
    await delay(2000);
    launchIos(cwd, port);
    const isKept = await isHolding(
      "count=20 kept=new redirected=new replaced=new stored=new written=new | count=20 kept=new redirected=new replaced=new written=new",
    );
    say(
      `  the cookies set and deleted just before the app went to the background and ended are ${isKept ? "right" : "WRONG"} at the next start`,
    );
    return isKept;
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

async function phoneRelease(
  name: string,
  app: App,
  cwd: string,
): Promise<Array<boolean>> {
  if (platform === "ios") terminate(devAppId(cwd, "ios"));
  else
    run(adb, [
      "-s",
      serial ?? "",
      "shell",
      "am",
      "force-stop",
      devAppId(cwd, "android"),
    ]);
  const server = await releaseServer(name, app, cwd);
  const bundled = bundles.get(name);
  if (bundled != null)
    try {
      await nativeBuild(cwd, {
        ...bundled,
        origin: `http://localhost:${server.origin}`,
      });
    } catch (error) {
      await server.close();
      throw error;
    }
  const results = [
    await isWorkingOnPhone(
      cwd,
      server,
      `${name} release`,
      async (port) =>
        (await isWorking(
          app,
          driven(port),
          `${name} release checks`,
          server.log,
        )) &&
        (name !== "counter" ||
          platform !== "ios" ||
          (await hasKeptCookies(cwd, port))),
    ),
  ];
  if (app.routes) {
    const offline = await hub(`${name}-offline`);
    results.push(
      await isWorkingOnPhone(
        cwd,
        offline,
        `${name} release without its origin`,
        async (port) =>
          (await isShowing(driven(port), text("h1"), app.title)) &&
          (await isShowing(
            driven(port),
            `${FIND}("ul").querySelectorAll("li").length`,
            "2",
          )) &&
          isQuiet(offline.log),
      ),
    );
  }
  return results;
}

async function nativeBuild(cwd: string, bundled: Bundled): Promise<void> {
  process.chdir(cwd);
  try {
    await buildRelease(
      path.join(cwd, "dist", platform),
      async () => {
        if (platform === "ios")
          await buildIos(bundled, { simulator: true, team: undefined });
        else buildAndroid(bundled, { debugKey: true });
      },
      say,
    );
  } finally {
    process.chdir(root);
  }
}

async function isWorkingHeadless(
  name: string,
  app: App,
  cwd: string,
): Promise<boolean> {
  const outDir = mkdtempSync(path.join(tmpdir(), `nativium-${name}-release-`));
  say(`${name} release bundle: ${outDir}`);
  process.chdir(cwd);
  let bundle = "";
  try {
    ({ bundle } = await bundleApp(cwd, { hasBytecode: false, outDir }));
  } finally {
    process.chdir(root);
  }
  const server = await files(bundle, true);
  const host = new HeadlessHost(`http://localhost:${server.drive}/`, {
    script: path.join(bundle, "main.js"),
  });
  const errors: Array<string> = [];
  const onError = (error: unknown): void => {
    errors.push(`[headless] Uncaught ${String(error)}`);
  };
  process.on("uncaughtException", onError);
  try {
    await host.start();
    return await isWorking(
      app,
      {
        read: async (code) => shown(host.evaluate(code)),
        act: async (args) => {
          host.evaluate(action(args));
        },
      },
      `${name} release`,
      () => errors.join("\n"),
    );
  } finally {
    process.off("uncaughtException", onError);
    host.close();
    await server.close();
    rmSync(outDir, { recursive: true, force: true });
  }
}

async function isWorkingOnWeb(
  name: string,
  app: App,
  cwd: string,
): Promise<boolean> {
  run(process.execPath, [VITE, "build"], cwd);
  const web = path.join(cwd, "dist/web");
  const server = existsSync(web)
    ? await files(web, false)
    : await releaseServer(name, { ...app, release: "preview" }, cwd);
  const browser = await chromium.launch({ args: PHONE_ARGS });
  const errors: Array<string> = [];
  try {
    const context = await browser.newContext(phone());
    const page = await context.newPage();
    page.on("pageerror", (error) => {
      errors.push(`[web] Uncaught ${error.message}`);
    });
    await page.goto(`http://localhost:${server.origin ?? server.drive}/`);
    return await isWorking(
      app,
      {
        read: async (code) => shown(await page.evaluate(code)),
        act: async (args) => {
          await page.evaluate(action(args));
        },
      },
      `${name} release`,
      () => errors.join("\n"),
    );
  } finally {
    await browser.close();
    await server.close();
  }
}

function scope(name: string, app: App): "all" | "dev" | "none" {
  if (app.isPacked === true) return isPhone ? "all" : "dev";
  if (isPhone || !app.folder.startsWith("frameworks/") || app.release === "hub")
    return "all";
  return platform === "headless" && positionals.includes(name) ? "dev" : "none";
}

async function isPrepared(
  name: string,
  app: App,
  cwd: string,
): Promise<boolean> {
  if (app.isPacked === true)
    try {
      packedApp(path.dirname(cwd));
    } catch (error) {
      say(`${name} packing FAILED\n${String(error).slice(-2000)}`);
      return false;
    }
  if (!isPhone) return true;
  try {
    if (app.release === "hub")
      await buildRelease(
        path.join(cwd, "dist", platform),
        () => {
          run(
            process.execPath,
            [
              cliOf(app),
              "build",
              platform,
              platform === "ios" ? "--simulator" : "--debug-key",
              "--driver",
            ],
            cwd,
          );
        },
        say,
      );
    else bundles.set(name, await bundleNative(cwd));
    buildDevApp(app);
    return true;
  } catch (error) {
    say(`${name} build FAILED\n${String(error).slice(-2000)}`);
    return false;
  }
}

async function runApp(name: string, app: App): Promise<Array<boolean>> {
  const cwd = path.resolve(root, app.folder);
  say(`== ${name}`);
  const runs = scope(name, app);
  if (runs === "none") {
    say(
      `${name} skipped: packages/cli/test/frameworks runs it ${platform === "web" ? "in Chromium" : "headless"}`,
    );
    return [];
  }
  if (!(await isPrepared(name, app, cwd))) return [false];
  const results: Array<boolean> = [];
  const dev = await devServer(`${name}-dev`, app, cwd);
  try {
    if (isControl)
      await drive(dev.drive, [
        "eval",
        'window.addEventListener("click", (event) => { if (event.target.closest(".actions")) event.stopImmediatePropagation(); }, true)',
      ]);
    const isDevWorking = await isWorking(
      app.devSteps == null
        ? app
        : { ...app, steps: [...(app.steps ?? []), ...app.devSteps] },
      driven(dev.drive),
      `${name} dev`,
      dev.log,
    );
    results.push(isDevWorking);
    if (!isDevWorking) keepViteCache(name, cwd);
  } finally {
    await dev.close();
  }
  if (runs === "dev") return results;
  try {
    if (isPhone) results.push(...(await phoneRelease(name, app, cwd)));
    else if (platform === "headless")
      results.push(await isWorkingHeadless(name, app, cwd));
    else results.push(await isWorkingOnWeb(name, app, cwd));
  } catch (error) {
    say(`${name} release FAILED\n${String(error).slice(-2000)}`);
    results.push(false);
  }
  return results;
}

function keepViteCache(name: string, cwd: string): void {
  const cache = path.join(cwd, "node_modules/.vite");
  if (!existsSync(cache)) return;
  const kept = path.join(logs, `${name}-vite-cache`);
  rmSync(kept, { recursive: true, force: true });
  cpSync(cache, kept, { recursive: true });
  say(`  kept the dependency cache in ${kept}`);
}

const names = positionals.flatMap((name) => GROUPS[name] ?? [name]);
const unknown = names.filter((name) => APPS[name] == null);
if (unknown.length > 0)
  throw new Error(
    `${unknown.join(", ")} isn't an app; use ${[...Object.keys(GROUPS), ...Object.keys(APPS)].join(", ")}`,
  );
const devApp: { folder?: string } = {};

function buildDevApp(app: App): void {
  const folder = app.hasNativeCode === true ? app.folder : "";
  if (devApp.folder === folder) return;
  run(process.execPath, [
    path.join(root, "scripts", `build-dev-${platform}.ts`),
    "--device",
    on,
    ...(folder === "" ? [] : [folder]),
  ]);
  devApp.folder = folder;
}
let failures = 0;
const judged: Array<string> = [];
const known =
  platform === "ios" || platform === "android"
    ? expectations("apps", platform)
    : null;
try {
  const chosen = isControl
    ? ["counter"]
    : names.length > 0
      ? names
      : Object.keys(APPS);
  for (const name of chosen) {
    const app = APPS[name];
    if (app == null) continue;
    const start = transcript.length;
    const results = await runApp(name, app);
    const lines = results.every(Boolean)
      ? []
      : failedChecks(name, transcript.slice(start));
    const counted = known?.judge(name, lines) ?? lines;
    if (counted.length > 0) failures += 1;
    if (isControl && counted.some((line) => isUncounted(line)))
      say(
        "control detected: the counter still shows 0 after a tap on its button",
      );
    if (results.length > 0) judged.push(name);
    const notRun = lines.filter((line) => isNotRun(line)).length;
    if (notRun > 0) say(notRunLine(name, notRun));
  }
} finally {
  if (platform === "ios") simctl(["shutdown", udid ?? ""]);
}
say(ranUnits(judged, judged));
const noted = known?.noted ?? [];
for (const line of noted) say(line);
process.exitCode = failures > 0 ? 1 : 0;
