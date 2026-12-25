import type { Server } from "node:http";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { devAppId } from "#cli/build";
import { runXcode, xcodeCache } from "#cli/hosts";
import { auditCases, twinCases as twinOnly } from "#twins/cases";
import type { Snapshot } from "./a11y-snapshot.ts";
import type { Dev } from "./device.ts";
import type { Screen } from "./side-by-side.ts";
import type { Taken } from "./twin-judge.ts";
import { jdk } from "./a11y-actions.ts";
import {
  adb,
  androidEntries,
  androidListed,
  diff,
  dump,
  emulator,
  findNode,
  iosEntries,
  iosListed,
  isOwnWindow,
  openSafari,
  root,
  runningDevApp,
  shownPage,
  simulator,
  SnapshotServer,
  startRunner,
  stopRunner,
  treeDifferences,
} from "./a11y-snapshot.ts";
import { adbPath } from "./adb.ts";
import { plantIn } from "./device-plants.ts";
import { isEventually, LAB_READY, listen, startDev } from "./device.ts";
import { expectations } from "./expectations.ts";
import { InfraError } from "./infra.ts";
import { sideBySide } from "./side-by-side.ts";
import { simctl } from "./simctl.ts";
import { agreed, hasReconnected, pixelDifferences } from "./twin-judge.ts";

type Side = "twin" | "browser" | "ours";

const twinCases = { ...twinOnly, ...auditCases };
const isControl = process.env.NATIVIUM_DEVICE_CONTROL === "twins";
const only = isControl ? ["navigation-bar"] : process.argv.slice(2);
const unknown = only.filter((name) => twinCases[name] == null);
if (unknown.length > 0)
  throw new Error(
    `twins has no case ${unknown.join(", ")}: use ${Object.keys(twinCases).join(", ")}`,
  );
const TWIN = "dev.nativium.twins";
const LAB = path.join(root, "apps/lab");
const SAFARI = "com.apple.mobilesafari";
const CHROME = "com.android.chrome";
const CHROME_FLAGS = "/data/local/tmp/chrome-command-line";
const platform = process.env.SN_SIMULATOR_UDID == null ? "android" : "ios";
const device = platform === "ios" ? simulator() : emulator();
const names = Object.entries(twinCases)
  .filter(
    ([name, twin]) =>
      (only.length === 0 || only.includes(name)) &&
      (twin.only ?? platform) === platform,
  )
  .map(([name]) => name);
const server = new SnapshotServer();
let lab: Dev | undefined;
const logs = path.join(tmpdir(), "nativium-ui-twins", device);
mkdirSync(logs, { recursive: true });
const kept = path.join(
  homedir(),
  ".cache/nativium/twins-failed",
  `${device}-${Date.now()}`,
);
const loaded = new Set<string>();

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

function isInFront(side: Side, name: string, front: string): boolean {
  const owner =
    side === "twin"
      ? TWIN
      : side === "browser"
        ? CHROME
        : devAppId(LAB, "android");
  return isOwnWindow(
    front,
    owner,
    side === "browser" ? twinCases[name]?.androidDialog : undefined,
  );
}

function saveTree(key: string, top: Snapshot): void {
  writeFileSync(
    path.join(logs, `${key}.json`),
    `${JSON.stringify(top, null, 1)}\n`,
  );
}

function keepTrees(name: string): void {
  mkdirSync(kept, { recursive: true });
  for (const side of ["twin", "browser", "ours"])
    for (const file of [
      `${side}-${name}.json`,
      `${side}-${name}.png`,
      `${side}-${name}-failed.png`,
    ])
      if (existsSync(path.join(logs, file)))
        copyFileSync(path.join(logs, file), path.join(kept, file));
  say(`${name}: kept both trees and screenshots in ${kept}`);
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

async function waitForPage(name: string): Promise<Snapshot> {
  const key = `browser-${name}`;
  const first = await server.snapshot(SAFARI, key);
  saveTree(key, first);
  const top = await shownPage(
    name,
    first,
    (seen) => content("browser", name, seen),
    async () => server.snapshot(SAFARI, key),
    () => loaded.has(name),
  );
  if (top !== first)
    say(`${name}: the browser listed the page late, and was waited for`);
  return top;
}

async function iosTree(
  side: Side,
  name: string,
  isTaps: boolean,
): Promise<Snapshot> {
  const { tap = "", until = "" } = twinCases[name] ?? {};
  if (side === "browser") {
    const top = await waitForPage(name);
    if (!isTaps) return top;
  }
  return server.snapshot(
    bundleOf(side),
    `${side}-${name}`,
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
}

async function androidTree(
  side: Side,
  name: string,
  isTaps: boolean,
): Promise<Snapshot> {
  const { tap = "", androidTap = tap } = twinCases[name] ?? {};
  if (isTaps) await tapAndroid(androidTap);
  const top = await dump(
    device,
    (node, front) =>
      isInFront(side, name, front) ? (content(side, name, node) ?? node) : null,
    side === "browser" ? 10_000 : 0,
  );
  if (side === "browser" && !loaded.has(name))
    throw new Error(`the browser never loaded the page ${name}`);
  return top;
}

async function capture(side: Side, name: string): Promise<Taken> {
  const { tap, open } = twinCases[name] ?? {};
  const isTaps = tap != null && (side === "twin" || open == null);
  await delay(2500);
  const key = `${side}-${name}`;
  const read = platform === "ios" ? iosTree : androidTree;
  const top = await read(side, name, isTaps);
  saveTree(key, top);
  const found = content(side, name, top) ?? content("ours", name, top) ?? top;
  const isWebArea =
    platform === "ios" && side === "browser" && found.label === name;
  const shown = screen(path.join(logs, key));
  return {
    listed: isWebArea
      ? (found.children ?? []).flatMap((child) => iosListed(child))
      : platform === "ios"
        ? iosListed(found)
        : androidListed(found),
    screen: shown,
    scale: platform === "ios" ? shown.width / top.frame[2] : 1,
  };
}

function entriesOf({ listed }: Taken): Array<string> {
  return listed.map(({ line }) => line);
}

function page(name: string): string {
  const found = twinCases[name];
  if (found == null) return "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${name}</title></head><body>${found.html}<script>setTimeout(() => { ${found.setup ?? ""}; ${found.open ?? ""} }, 300); fetch("/loaded/${name}")</script></body></html>`;
}

async function servePages(): Promise<{ pages: Server; port: number }> {
  const pages = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.setHeader("Cache-Control", "no-store");
    const name = decodeURIComponent((request.url ?? "/").slice(1));
    if (name.startsWith("loaded/")) loaded.add(name.slice("loaded/".length));
    response.end(page(name));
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
      : await dump(device, (node, front) =>
          isInFront("ours", name, front) ? content("ours", name, node) : null,
        );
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

async function referenceOf(
  side: Side,
  name: string,
  port: number,
): Promise<Taken> {
  if (side === "twin") {
    launchTwin(name);
    return capture(side, name);
  }
  const taken = await agreed(async () => {
    loaded.delete(name);
    if (platform === "ios")
      try {
        simctl(["terminate", device, SAFARI]);
      } catch {}
    openBrowser(name, port);
    return capture(side, name);
  });
  if (taken == null)
    throw new InfraError(
      `${name}: the browser listed a different tree on each of its loads`,
    );
  return taken;
}

async function oursOf(
  name: string,
  blank: Array<string> | undefined,
): Promise<{
  ours: Taken;
  left: Awaited<ReturnType<typeof leftOpen>>;
  insets: string;
}> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await reload();
    const from = lab?.output().length ?? 0;
    const hasDropped = (): boolean =>
      hasReconnected(lab?.output().slice(from) ?? "");
    try {
      const left = await leftOpen(name, blank);
      await drive(show(name));
      const ours = await capture("ours", name);
      const insets = await drive(INSETS);
      if (!hasDropped()) return { ours, left, insets };
    } catch (error) {
      if (!hasDropped()) throw error;
    }
    say(`${name}: the app's connection dropped during the comparison`);
  }
  throw new InfraError(
    `${name}: the app's connection dropped during the comparison twice`,
  );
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
  const references = new Map<string, Taken>();
  if (platform === "ios" && [...sides.values()].includes("browser"))
    await dismissSafariIntro(pagesPort);
  for (const [name, side] of sides) {
    try {
      references.set(name, await referenceOf(side, name, pagesPort));
    } catch (error) {
      screen(path.join(logs, `${side}-${name}-failed`));
      keepTrees(name);
      if (error instanceof InfraError) throw error;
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
    const reference = references.get(name);
    if (reference == null) continue;
    const { ours, left, insets } = await oursOf(name, blank);
    blank ??= left.entries;
    differences += left.lines.length;
    for (const line of left.lines) say(`${name}: ${line}`);
    const tree = treeDifferences(entriesOf(reference), entriesOf(ours));
    const pixels = pixelDifferences(reference, ours);
    const lines = [...tree, ...pixels.lines];
    const counted = known.judge(name, lines);
    differences += counted.length;
    if (counted.length > 0) keepTrees(name);
    const planted = plantIn(counted, "planted fault");
    if (isControl && planted != null)
      say(`control detected: ${name}: ${planted}`);
    writeFileSync(
      path.join(logs, `${name}.png`),
      sideBySide(reference.screen, ours.screen),
    );
    say(
      `${name} against the ${side}: ${tree.length === 0 ? "accessibility matches" : `${tree.length} accessibility differences`}, ${pixels.lines.length === 0 ? "drawn alike" : `${pixels.lines.length} drawn differently`}, ${(pixels.share * 100).toFixed(1)}% of pixels differ, safe area ${insets.trim()}\n${[...lines, ...counted.filter((line) => !lines.includes(line))].map((line) => `  ${line}\n`).join("")}${pixels.notes.map((note) => `    ${note}\n`).join("")}`,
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
  `${names.length} cases on ${platform}, ${differences} unexpected differences in accessibility trees and pixels; side-by-side screenshots (reference left) and trees in ${logs}`,
);
process.exitCode = differences > 0 ? 1 : 0;
