import type { Server } from "node:http";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { runXcode, xcodeCache } from "#cli/hosts";
import { auditCases, twinCases as twinOnly } from "#twins/cases";
import type { Snapshot } from "./a11y-snapshot.ts";
import type { Dev } from "./device.ts";
import { jdk } from "./a11y-actions.ts";
import {
  adb,
  androidEntries,
  diff,
  dump,
  emulator,
  findNode,
  iosEntries,
  openSafari,
  root,
  runningDevApp,
  simulator,
  SnapshotServer,
  startRunner,
  stopRunner,
} from "./a11y-snapshot.ts";
import { adbPath } from "./adb.ts";
import { isEventually, LAB_READY, listen, startDev } from "./device.ts";
import { expectations } from "./expectations.ts";
import { simctl } from "./simctl.ts";

type Side = "twin" | "browser" | "ours";
type Screen = {
  width: number;
  height: number;
  pixel: (x: number, y: number) => Array<number>;
};

const TWIN = "dev.nativium.twins";
const LAB = path.join(root, "apps/lab");
const twinCases = { ...twinOnly, ...auditCases };
const SAFARI = "com.apple.mobilesafari";
const CHROME = "com.android.chrome";
const CHROME_FLAGS = "/data/local/tmp/chrome-command-line";
const platform = process.env.SN_SIMULATOR_UDID == null ? "android" : "ios";
const device = platform === "ios" ? simulator() : emulator();
const isControl = process.env.NATIVIUM_DEVICE_CONTROL === "twins";
const only = isControl ? ["navigation-bar"] : process.argv.slice(2);
const names = Object.keys(twinCases).filter(
  (name) => only.length === 0 || only.includes(name),
);
const server = new SnapshotServer();
let lab: Dev | undefined;
const logs = path.join(tmpdir(), "nativium-ui-twins", device);
mkdirSync(logs, { recursive: true });

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function buildTwin(): void {
  if (platform === "ios") {
    const derived = path.join(root, "tools/twins/ios/build");
    runXcode(
      [
        "-project",
        path.join(root, "tools/twins/ios/Twins.xcodeproj"),
        "-scheme",
        "Twins",
        "-destination",
        "generic/platform=iOS Simulator",
        "-derivedDataPath",
        derived,
        "-quiet",
        ...xcodeCache([root]),
        "build",
      ],
      root,
    );
    simctl([
      "install",
      device,
      path.join(derived, "Build/Products/Debug-iphonesimulator/Twins.app"),
    ]);
    return;
  }
  const project = path.join(root, "tools/twins/android");
  execFileSync(
    path.join(root, "hosts/android/gradlew"),
    ["-p", project, "assembleDebug", "--no-daemon", "--quiet"],
    {
      env: { ...process.env, JAVA_HOME: jdk() },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  adb(
    device,
    "install",
    "-r",
    path.join(project, "build/outputs/apk/debug/twins-debug.apk"),
  );
}

function launchTwin(name: string): void {
  if (platform === "ios")
    simctl([
      "launch",
      "--terminate-running-process",
      device,
      TWIN,
      "-twin",
      name,
    ]);
  else
    adb(
      device,
      "shell",
      "am",
      "start",
      "-S",
      "-W",
      "-n",
      `${TWIN}/.TwinActivity`,
      "--es",
      "twin",
      name,
    );
}

function screen(file: string): Screen {
  if (platform === "android") {
    writeFileSync(
      `${file}.png`,
      execFileSync(adbPath(), ["-s", device, "exec-out", "screencap", "-p"], {
        maxBuffer: 256 * 1024 * 1024,
      }),
    );
    const raw = execFileSync(
      adbPath(),
      ["-s", device, "exec-out", "screencap"],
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
  const display =
    process.env.NATIVIUM_DISPLAY == null
      ? []
      : [`--display=${process.env.NATIVIUM_DISPLAY}`];
  simctl(["io", device, "screenshot", ...display, "--type=png", `${file}.png`]);
  simctl(["io", device, "screenshot", ...display, "--type=bmp", `${file}.bmp`]);
  const bitmap = readFileSync(`${file}.bmp`);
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

function differing(twin: Screen, ours: Screen): number {
  if (twin.width !== ours.width || twin.height !== ours.height) return 1;
  let count = 0;
  let total = 0;
  for (let y = 0; y < twin.height; y += 2)
    for (let x = 0; x < twin.width; x += 2) {
      total += 1;
      const a = twin.pixel(x, y);
      const b = ours.pixel(x, y);
      if (a.some((value, index) => Math.abs(value - (b[index] ?? 0)) > 32))
        count += 1;
    }
  return count / total;
}

function sideBySide(twin: Screen, ours: Screen, file: string): void {
  const width = twin.width + ours.width;
  const height = Math.max(twin.height, ours.height);
  const stride = Math.ceil((width * 3) / 4) * 4;
  const bitmap = Buffer.alloc(54 + stride * height);
  bitmap.write("BM", 0, "ascii");
  bitmap.writeUInt32LE(bitmap.length, 2);
  bitmap.writeUInt32LE(54, 10);
  bitmap.writeUInt32LE(40, 14);
  bitmap.writeInt32LE(width, 18);
  bitmap.writeInt32LE(-height, 22);
  bitmap.writeUInt16LE(1, 26);
  bitmap.writeUInt16LE(24, 28);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const side = x < twin.width ? twin : ours;
      const at = x < twin.width ? x : x - twin.width;
      const [red = 255, green = 255, blue = 255] =
        y < side.height ? side.pixel(at, y) : [];
      bitmap.writeUInt8(blue, 54 + y * stride + x * 3);
      bitmap.writeUInt8(green, 54 + y * stride + x * 3 + 1);
      bitmap.writeUInt8(red, 54 + y * stride + x * 3 + 2);
    }
  writeFileSync(`${file}.bmp`, bitmap);
  execFileSync(
    "sips",
    ["-s", "format", "png", `${file}.bmp`, "--out", `${file}.png`],
    { stdio: "ignore" },
  );
}

function content(side: Side, name: string, top: Snapshot): Snapshot | null {
  if (side === "browser")
    return findNode(
      top,
      platform === "ios"
        ? (node) => node.type === "other" && node.label === name
        : (node) => node.type === "android.webkit.WebView",
    );
  return (
    findNode(
      top,
      platform === "ios"
        ? (node) => node.type === "window"
        : (node) => node.identifier === "android:id/content",
    ) ?? top
  );
}

function bundleOf(side: Side): string {
  if (side === "twin") return TWIN;
  if (side === "browser") return SAFARI;
  return runningDevApp(device, LAB);
}

async function tapAndroid(label: string): Promise<void> {
  const found = findNode(
    await dump(device, (node) => node),
    (node) =>
      [node.label, node.value, node.hint].includes(label) ||
      node.label.startsWith(`${label}:`),
  );
  if (found == null) {
    say(`  nothing to tap named ${label}`);
    return;
  }
  const [x, y, width, height] = found.frame;
  adb(
    device,
    "shell",
    "input",
    "tap",
    String(Math.round(x + width / 2)),
    String(Math.round(y + height / 2)),
  );
  await delay(1500);
}

async function capture(
  side: Side,
  name: string,
): Promise<{ entries: Array<string>; screen: Screen }> {
  const { tap, androidTap, until = "", open } = twinCases[name] ?? {};
  const isTaps = tap != null && (side === "twin" || open == null);
  await delay(2500);
  const key = `${side}-${name}`;
  let top: Snapshot;
  if (platform === "ios") {
    top = await server.snapshot(
      bundleOf(side),
      key,
      isTaps
        ? {
            op: "click",
            find: tap,
            until,
            web: side === "browser",
            anywhere: true,
          }
        : undefined,
    );
  } else {
    if (isTaps) await tapAndroid(androidTap ?? tap);
    top = await dump(
      device,
      (node) => content(side, name, node) ?? node,
      side === "browser" ? 10_000 : 0,
    );
  }
  writeFileSync(
    path.join(logs, `${key}.json`),
    `${JSON.stringify(top, null, 1)}\n`,
  );
  const found = content(side, name, top) ?? content("ours", name, top) ?? top;
  const isWebArea =
    platform === "ios" && side === "browser" && found.label === name;
  return {
    entries: isWebArea
      ? (found.children ?? []).flatMap((child) => iosEntries(child))
      : platform === "ios"
        ? iosEntries(found)
        : androidEntries(found),
    screen: screen(path.join(logs, key)),
  };
}

function page(name: string): string {
  const found = twinCases[name];
  if (found == null) return "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${name}</title></head><body>${found.html}<script>setTimeout(() => { ${found.setup ?? ""}; ${found.open ?? ""} }, 300)</script></body></html>`;
}

async function servePages(): Promise<{ pages: Server; port: number }> {
  const pages = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.setHeader("Cache-Control", "no-store");
    response.end(page(decodeURIComponent((request.url ?? "/").slice(1))));
  });
  const port = await listen(pages, "127.0.0.1");
  if (platform === "android") {
    adb(device, "reverse", `tcp:${port}`, `tcp:${port}`);
    adb(
      device,
      "shell",
      `echo '_ --disable-fre --no-default-browser-check --no-first-run --force-renderer-accessibility=complete' > ${CHROME_FLAGS}`,
    );
    adb(device, "shell", "am", "set-debug-app", "--persistent", CHROME);
  }
  return { pages, port };
}

function openBrowser(name: string, port: number): void {
  const url = `http://127.0.0.1:${port}/${name}`;
  if (platform === "ios") openSafari(device, url);
  else
    adb(
      device,
      "shell",
      "am",
      "start",
      "-S",
      "-a",
      "android.intent.action.VIEW",
      "-d",
      url,
      CHROME,
    );
}

async function drive(script: string): Promise<string> {
  if (lab == null) throw new Error("the lab isn't running");
  return String(await lab.drive("eval", [script]));
}

const INSETS = `(() => {
  const probe = document.createElement("div");
  probe.style.cssText = "position: fixed; padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const insets = [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].join(" ");
  probe.remove();
  return insets;
})()`;

function show(name: string): string {
  const found = twinCases[name];
  if (found == null) throw new Error(`no twin case ${name}`);
  return `(() => {
  for (const sheet of document.querySelectorAll('style, link[rel="stylesheet"]')) sheet.remove();
  document.title = ${JSON.stringify(name)};
  document.body.innerHTML = ${JSON.stringify(found.html)};
  ${isControl ? 'document.body.append(Object.assign(document.createElement("button"), { textContent: "planted fault" }));' : ""}
  setTimeout(() => { ${found.setup ?? ""}; ${found.open ?? ""}; }, 300);
  return "shown";
})()`;
}

async function leftOpen(
  name: string,
  blank: Array<string> | undefined,
): Promise<{ entries: Array<string>; lines: Array<string> }> {
  const top =
    platform === "ios"
      ? await server.snapshot(bundleOf("ours"), `blank-${name}`)
      : await dump(device, (node) => content("ours", name, node));
  const entries = (
    platform === "ios"
      ? iosEntries(top)
      : androidEntries(content("ours", name, top) ?? top)
  ).map((entry) => entry.replaceAll(/\d+/g, "#"));
  return {
    entries,
    lines:
      blank == null
        ? []
        : diff(blank, entries).map(
            (line) => `left open before this case: ${line}`,
          ),
  };
}

async function reload(): Promise<void> {
  try {
    await drive("location.reload()");
  } catch {}
  await delay(1000);
  if (
    !(await isEventually(
      async () => (await drive(LAB_READY)) === "true",
      60_000,
    ))
  )
    throw new Error("the lab didn't render again after a reload");
  await delay(5000);
}

async function dismissSafariIntro(port: number): Promise<void> {
  openSafari(device, `http://127.0.0.1:${port}/`);
  await delay(4000);
  await server.snapshot(SAFARI, "safari-intro", {
    op: "click",
    find: "Close",
    until: "",
    web: false,
  });
}

const sides = new Map(
  names.map((name) => [name, twinCases[name]?.reference ?? "twin"] as const),
);
const hasTwins = [...sides.values()].includes("twin");
if (hasTwins) buildTwin();
await server.start();
const { pages, port: pagesPort } = await servePages();
const runner = platform === "ios" ? startRunner(device, server) : null;
let differences = 0;
const known = expectations("twins", platform);
try {
  const references = new Map<
    string,
    { entries: Array<string>; screen: Screen }
  >();
  if (platform === "ios" && [...sides.values()].includes("browser"))
    await dismissSafariIntro(pagesPort);
  for (const [name, side] of sides) {
    if (side === "twin") launchTwin(name);
    else {
      if (platform === "ios")
        try {
          simctl(["terminate", device, SAFARI]);
        } catch {}
      openBrowser(name, pagesPort);
    }
    try {
      references.set(name, await capture(side, name));
    } catch (error) {
      screen(path.join(logs, `${side}-${name}-failed`));
      say(`${name}: the ${side} capture failed: ${String(error)}`);
      differences += 1;
    }
  }
  lab = await startDev(LAB, {
    launch: [platform],
    on: process.env.SN_DEVICE ?? device,
    ready: LAB_READY,
  });
  let blank: Array<string> | undefined;
  for (const [name, side] of sides) {
    await reload();
    const left = await leftOpen(name, blank);
    blank ??= left.entries;
    await drive(show(name));
    const reference = references.get(name);
    if (reference == null) continue;
    const ours = await capture("ours", name);
    const insets = await drive(INSETS);
    differences += left.lines.length;
    for (const line of left.lines) say(`${name}: ${line}`);
    const lines = diff(reference.entries, ours.entries);
    const counted = known.judge(name, lines);
    differences += counted.length;
    const planted = lines.find((line) => line.includes("planted fault"));
    if (isControl && planted != null)
      say(`control detected: ${name}: ${planted.trim()}`);
    const share = differing(reference.screen, ours.screen);
    sideBySide(reference.screen, ours.screen, path.join(logs, name));
    say(
      `${name} against the ${side}: ${lines.length === 0 ? "accessibility matches" : `${lines.length} accessibility differences`}, ${(share * 100).toFixed(1)}% of pixels differ, safe area ${insets.trim()}\n${[...lines, ...counted.filter((line) => !lines.includes(line))].map((line) => `  ${line}\n`).join("")}`,
    );
  }
} finally {
  if (runner != null) await stopRunner(runner, server);
  server.close();
  pages.closeAllConnections();
  pages.close();
  await lab?.close();
  if (hasTwins) {
    if (platform === "ios") simctl(["uninstall", device, TWIN]);
    else adb(device, "uninstall", TWIN);
  }
  if (platform === "android")
    adb(device, "reverse", "--remove", `tcp:${pagesPort}`);
}
for (const line of known.noted) say(line);
say(
  `${names.length} cases on ${platform}, ${differences} accessibility differences; side-by-side screenshots (reference left) and trees in ${logs}`,
);
process.exitCode = differences > 0 ? 1 : 0;
