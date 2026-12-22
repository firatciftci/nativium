import type { ChildProcess } from "node:child_process";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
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
  steps?: Array<Step>;
  hasNativeCode?: boolean;
  isPacked?: boolean;
};
type Server = { drive: number; origin?: number; close: () => Promise<void> };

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

const SETTLED = `![...document.querySelectorAll("nv-dialog, nv-alert-dialog, nv-sheet, nv-popover, nv-tooltip, nv-link-preview")].some((each) => each.shadowRoot?.querySelector("[data-nativium-surface]") != null)`;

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
    `(() => { scrollTo(0, 0); const style = document.createElement("style"); style.className = "shade-check"; style.textContent = "#snaps::part(dialog)::backdrop { background-color: rgb(${SHADE.slice(0, 3).join(" ")} / ${SHADE[3]}) }"; document.head.append(style); document.querySelector("#snaps").setAttribute("backdrop-from", "0"); return 1; })()`,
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
    'document.querySelector("#snaps").close(), document.querySelector(".shade-check").remove(), document.querySelector("#snaps").removeAttribute("backdrop-from"), 1',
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

function leavesDuring(kind: Dialog, expected: string): Step {
  const hasLeft = async (target: Target): Promise<boolean> => {
    await target.read(asks(kind, 'location.href = "/";'));
    await delay(2000);
    await target.act(["answer", "accept"]);
    return isShowing(target, ANSWER, `next page, ${expected}`);
  };
  return { name: `answer ${kind}() after a navigation`, check: hasLeft };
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

const recreatesDuringConfirm = survives(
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

const reopensFile = survives(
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
  react: counter("React"),
  solid: counter("Solid"),
  svelte: counter("Svelte"),
  vue: counter("Vue"),
  "react-router": metaframework("react-router", "React Router", "serve"),
  next: metaframework("next", "Next.js", "vinext"),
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
            opensOptions,
            ...(platform === "android" ? [reads(/Profile/)] : []),
            picks("Profile", text(".status"), "Last action: Opened profile"),
            shows(
              'document.querySelector("nv-menu[for=options]").open',
              "false",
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
            holds(
              "#press-area",
              'document.querySelector("nv-menu[for=press-area]").open',
              "true",
            ),
            picks("Copy", text(".status"), "Last action: Copied"),
            settles,
            acts(
              ["tap", "#city"],
              'document.querySelector("nv-select").open',
              "true",
            ),
            picks("Berlin", text(".picked"), "City: Berlin, country: none"),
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
              'document.querySelector("nv-tooltip").shadowRoot.querySelector("[part=popover]").dataset.nativiumSurface ?? "none"',
              "fit",
            ),
            reads(/Changes save automatically/),
            acts(
              ["eval", 'document.querySelector("nv-tooltip").open = false'],
              'document.querySelector("nv-tooltip").shadowRoot.querySelector("[part=popover]").dataset.nativiumSurface ?? "none"',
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
          ]
        : []),
      ...(platform === "android"
        ? [
            leavesDuring("alert", "undefined"),
            leavesDuring("confirm", "true"),
            leavesDuring("prompt", "typed"),
            opensDuring("alert", "undefined"),
            opensDuring("confirm", "false"),
            opensDuring("prompt", "null"),
            opensOverNavigation,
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
  logged: () => Promise<Array<string>>,
): Promise<boolean> {
  const flow: Array<Step> = app.steps ?? [
    shows(text("h1"), app.title),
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
  const lines = await logged();
  const errors = lines.filter((line) =>
    /uncaught|exception|fatal|^error/i.test(line),
  );
  for (const line of errors.slice(0, 5)) say(`  ${line.trim()}`);
  let waits = "";
  try {
    waits = await target.read(
      "String(globalThis.__nativium?.stats?.().uiWaits ?? '')",
    );
  } catch {}
  say(
    `${label} ${hasPassed ? "ok" : "FAILED"}${/^\d+$/.test(waits) ? ` (uiWaits ${waits})` : ""}`,
  );
  return hasPassed;
}

const BOUNCE = `(() => {
  const bounce = globalThis.__nativium?.bounce;
  if (typeof bounce !== "function") return "";
  const waits = globalThis.__nativium.stats().uiWaits;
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
  return [reached, children, globalThis.__nativium.stats().uiWaits - waits].join(" ");
})()`;

async function canBounce(target: Target): Promise<boolean> {
  const chained = await target.read(BOUNCE);
  if (chained === "") return true;
  await delay(500);
  const posted = await target.read("String(globalThis.__bounced)");
  if (chained === "6 7 0" && posted === "7") return true;
  say(
    `  nested sync chain and timers: wanted 6 7 0, 7, got ${chained}, ${posted}`,
  );
  return false;
}

function driverLogs(port: number): () => Promise<Array<string>> {
  return async () => {
    const logs = await drive(port, ["logs", "200"]);
    try {
      const entries = JSON.parse(logs) as Array<{
        level: string;
        text: string;
      }>;
      return entries.map(({ level, text }) => `${level} ${text}`);
    } catch {
      return logs.split("\n");
    }
  };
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
  const output = readFileSync(path.join(logs, `${name}.log`), "utf8");
  return {
    drive: Number(LOCAL_URL.exec(output)?.[2]),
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

function launchIos(cwd: string, port: number): () => void {
  const bundle = find(path.join(cwd, "dist/ios"), /\.app$/);
  const id = run("plutil", [
    "-extract",
    "CFBundleIdentifier",
    "raw",
    path.join(bundle, "Info.plist"),
  ]).trim();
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
    await isWorkingOnPhone(cwd, server, `${name} release`, async (port) =>
      isWorking(app, driven(port), `${name} release checks`, driverLogs(port)),
    ),
  ];
  if (app.routes)
    results.push(
      await isWorkingOnPhone(
        cwd,
        await hub(`${name}-offline`),
        `${name} release without its origin`,
        async (port) =>
          (await isShowing(driven(port), text("h1"), app.title)) &&
          isShowing(
            driven(port),
            `${FIND}("ul").querySelectorAll("li").length`,
            "2",
          ),
      ),
    );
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
        else buildAndroid(bundled);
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
    errors.push(`uncaught ${String(error)}`);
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
      async () => errors,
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
      errors.push(`uncaught ${error.message}`);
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
      async () => errors,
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
              ...(platform === "ios" ? ["--simulator"] : []),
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
      app,
      driven(dev.drive),
      `${name} dev`,
      driverLogs(dev.drive),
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
