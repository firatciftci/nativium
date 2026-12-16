import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { a11yFlows, a11yPages, appFlows } from "#oracle/a11y-pages";
import type {
  FlowReference,
  Platform,
  Reference,
  Snapshot,
} from "./a11y-snapshot.ts";
import { installActions, runFlow } from "./a11y-actions.ts";
import {
  appTitle,
  freePort,
  masked,
  runIosAppFlow,
  serveApp,
  stopApp,
  waitForApp,
  writeAppFlows,
} from "./a11y-apps.ts";
import {
  adb,
  androidEntries,
  dump,
  emulator,
  findNode,
  flowFile,
  idleEvents,
  iosEntries,
  iosVersion,
  openSafari,
  referenceFile,
  root,
  saveRaw,
  simulator,
  SnapshotServer,
  startRunner,
  stopRunner,
} from "./a11y-snapshot.ts";

const CHROME = "com.android.chrome";
const CHROME_FLAGS = "/data/local/tmp/chrome-command-line";
const CHROME_SETTLE = 30_000;
const CHROME_RUNS = 3;
const runs = path.join(root, "tools/oracle/ax-snapshot/build/chrome-runs");
const only = process.argv.slice(2);
const names = Object.keys(a11yPages).filter(
  (name) => only.length === 0 || only.includes(name),
);
const flowNames = Object.keys(a11yFlows).filter(
  (name) => only.length === 0 || only.includes(name),
);
const appNames = Object.keys(appFlows).filter(
  (name) => only.length === 0 || only.includes(name),
);
const pages: Record<string, Array<string>> = {};
const apps: Record<string, Array<string>> = {};
const flows: Record<string, Array<string>> = {};

const server = new SnapshotServer();
await server.start();

function write(platform: Platform, browser: string, os: string): void {
  const file = referenceFile(platform);
  const kept = existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Reference).pages
    : {};
  const merged: Record<string, Array<string>> = {};
  for (const name of Object.keys(a11yPages)) {
    const rows = pages[name] ?? kept[name];
    if (rows != null) merged[name] = rows;
  }
  const reference: Reference = { browser, os, pages: merged };
  const text = JSON.stringify(reference, null, 2).replaceAll(
    /[\u{A0}\u{2000}-\u{200B}\u{202F}\u{205F}\u{3000}\u{FEFF}]/gu,
    (space) =>
      String.raw`\u` +
      (space.codePointAt(0) ?? 0).toString(16).padStart(4, "0"),
  );
  writeFileSync(file, `${text}\n`);
}

function writeFlows(platform: Platform, browser: string, os: string): void {
  const file = flowFile(platform);
  const kept =
    only.length > 0 && existsSync(file)
      ? (JSON.parse(readFileSync(file, "utf8")) as FlowReference).flows
      : {};
  const reference: FlowReference = {
    browser,
    os,
    flows: { ...kept, ...flows },
  };
  writeFileSync(file, `${JSON.stringify(reference, null, 2)}\n`);
}

function document(top: Snapshot, name: string): Array<string> {
  const found = findNode(
    top,
    (node) => node.type === "other" && node.label === name,
  );
  if (found == null) throw new Error(`Safari didn't show ${name}`);
  return (found.children ?? []).flatMap((child) => iosEntries(child));
}

async function safariApp(udid: string, name: string): Promise<void> {
  const flow = appFlows[name];
  if (flow == null) return;
  const port = await freePort();
  const dev = serveApp(flow.app, port);
  try {
    const url = `http://localhost:${port}/`;
    await waitForApp(dev, url);
    openSafari(udid, url);
    const title = appTitle(flow.app);
    const isRoot = (node: Snapshot): boolean =>
      node.type === "other" && node.label === title;
    for (let attempt = 0; ; attempt++) {
      await delay(2000);
      const top = await server.snapshot(
        "com.apple.mobilesafari",
        `${name}-open-${attempt}`,
      );
      if (findNode(top, isRoot) != null) break;
      if (attempt === 30) throw new Error(`Safari didn't show ${name}`);
    }
    apps[name] = await runIosAppFlow(
      server,
      "com.apple.mobilesafari",
      name,
      flow,
      isRoot,
    );
    process.stdout.write(
      `safari app ${name}\n${(apps[name] ?? []).join("\n")}\n`,
    );
  } finally {
    stopApp(dev);
  }
}

async function safari(): Promise<void> {
  const udid = simulator();
  const runner = startRunner(udid, server);
  try {
    for (const name of names) {
      const ready = server.wait(`/ready/${name}`, `Safari opening ${name}`);
      openSafari(udid, server.url(name));
      await ready;
      await delay(1500);
      const top = await server.snapshot("com.apple.mobilesafari", name);
      saveRaw("safari", name, top);
      pages[name] = document(top, name);
      process.stdout.write(`safari ${name}\n`);
    }
    const [first] = Object.keys(a11yPages);
    if (first != null && names.length === 0) {
      const ready = server.wait(`/ready/${first}`, `Safari opening ${first}`);
      openSafari(udid, server.url(first));
      await ready;
    }
    for (const name of appNames) await safariApp(udid, name);
  } finally {
    await stopRunner(runner, server);
  }
  const version = /Version\/(\S+)/.exec(server.userAgent)?.[1] ?? "unknown";
  const browser = `Safari ${version}`;
  const os = `iOS ${iosVersion(udid)}`;
  if (appNames.length > 0) writeAppFlows("ios", { browser, os, flows: apps });
  if (names.length > 0) write("ios", browser, os);
}

function web(top: Snapshot): Snapshot | null {
  return findNode(top, (node) => node.type === "android.webkit.WebView");
}

async function chrome(): Promise<void> {
  const serial = emulator();
  const shell = (...args: Array<string>): string =>
    adb(serial, "shell", ...args);
  const version = /versionName=(\S+)/.exec(
    shell("dumpsys", "package", CHROME),
  )?.[1];
  if (version == null) throw new Error(`Chrome is not installed on ${serial}`);
  shell(
    `echo '_ --disable-fre --no-default-browser-check --no-first-run --force-renderer-accessibility=complete' > ${CHROME_FLAGS}`,
  );
  shell("am", "set-debug-app", "--persistent", CHROME);
  adb(serial, "reverse", `tcp:${server.port}`, `tcp:${server.port}`);
  const open = async (name: string): Promise<void> => {
    const ready = server.wait(`/ready/${name}`, `Chrome opening ${name}`);
    shell(
      "am",
      "start",
      "-a",
      "android.intent.action.VIEW",
      "-d",
      server.url(name),
      "--es",
      "com.android.browser.application_id",
      "a11y",
      CHROME,
    );
    await ready;
  };
  const browser = `Chrome ${version}`;
  const run = path.join(
    runs,
    `${new Date().toISOString().replaceAll(":", "-")}.json`,
  );
  mkdirSync(runs, { recursive: true });
  try {
    shell("am", "force-stop", CHROME);
    for (const name of names) {
      const started = Date.now();
      await open(name);
      await delay(2000);
      try {
        const top = await dump(serial, web, CHROME_SETTLE);
        saveRaw("chrome", name, top);
        pages[name] = androidEntries(web(top) ?? top);
        writeFileSync(run, JSON.stringify({ browser, pages }));
      } catch (error) {
        shell("am", "force-stop", CHROME);
        process.stdout.write(`chrome ${name}: ${String(error)}\n`);
        continue;
      }
      process.stdout.write(
        `chrome ${name} in ${Math.round((Date.now() - started) / 1000)} s: ${idleEvents(serial, 4)}\n`,
      );
    }
    if (flowNames.length > 0 || appNames.length > 0) installActions(serial);
    for (const name of flowNames) {
      await open(name);
      flows[name] = await runFlow(
        serial,
        server,
        name,
        a11yFlows[name]?.steps ?? [],
      );
      process.stdout.write(
        `chrome flow ${name}\n${(flows[name] ?? []).join("\n")}\n`,
      );
    }
    for (const name of appNames) {
      const flow = appFlows[name];
      if (flow == null) continue;
      const port = await freePort();
      const dev = serveApp(flow.app, port);
      try {
        const url = `http://localhost:${port}/`;
        await waitForApp(dev, url);
        adb(serial, "reverse", `tcp:${port}`, `tcp:${port}`);
        shell("am", "force-stop", CHROME);
        shell(
          "am",
          "start",
          "-a",
          "android.intent.action.VIEW",
          "-d",
          url,
          "--es",
          "com.android.browser.application_id",
          "a11y",
          CHROME,
        );
        await dump(serial, web);
        apps[name] = masked(
          flow,
          await runFlow(serial, server, name, flow.steps),
        );
        process.stdout.write(
          `chrome app ${name}\n${(apps[name] ?? []).join("\n")}\n`,
        );
      } finally {
        stopApp(dev);
        adb(serial, "reverse", "--remove", `tcp:${port}`);
      }
    }
  } finally {
    shell("am", "force-stop", CHROME);
    shell("am", "clear-debug-app");
    shell("rm", "-f", CHROME_FLAGS);
    adb(serial, "reverse", "--remove", `tcp:${server.port}`);
  }
  const release = shell("getprop", "ro.build.version.release");
  const sdk = shell("getprop", "ro.build.version.sdk");
  const os = `Android ${release} (API ${sdk})`;
  if (flowNames.length > 0) writeFlows("android", browser, os);
  if (appNames.length > 0)
    writeAppFlows("android", { browser, os, flows: apps });
  if (names.length === 0) return;
  agree(browser);
  write("android", browser, os);
}

function align(merged: Array<string>, run: Array<string>): Array<string> {
  const columns = run.length + 1;
  const table: Array<number> = [];
  for (let index = 0; index < (merged.length + 1) * columns; index++)
    table.push(0);
  for (let row = merged.length - 1; row >= 0; row--)
    for (let column = run.length - 1; column >= 0; column--)
      table[row * columns + column] =
        merged[row] === run[column]
          ? (table[(row + 1) * columns + column + 1] ?? 0) + 1
          : Math.max(
              table[(row + 1) * columns + column] ?? 0,
              table[row * columns + column + 1] ?? 0,
            );
  const out: Array<string> = [];
  let row = 0;
  let column = 0;
  while (row < merged.length || column < run.length) {
    if (
      row < merged.length &&
      column < run.length &&
      merged[row] === run[column]
    ) {
      out.push(merged[row] ?? "");
      row++;
      column++;
    } else if (
      column < run.length &&
      (row === merged.length ||
        (table[row * columns + column + 1] ?? 0) >=
          (table[(row + 1) * columns + column] ?? 0))
    ) {
      out.push(run[column] ?? "");
      column++;
    } else {
      out.push(merged[row] ?? "");
      row++;
    }
  }
  return out;
}

function numbered(rows: Array<string>): Array<string> {
  const counts = new Map<string, number>();
  return rows.map((row) => {
    const count = (counts.get(row) ?? 0) + 1;
    counts.set(row, count);
    return `${count}\u{0}${row}`;
  });
}

function recentRuns(browser: string): Array<Record<string, Array<string>>> {
  const files = readdirSync(runs).toSorted((a, b) => b.localeCompare(a));
  const recent: Array<Record<string, Array<string>>> = [];
  for (const file of files) {
    const run = JSON.parse(readFileSync(path.join(runs, file), "utf8")) as {
      browser: string;
      pages: Record<string, Array<string>>;
    };
    if (run.browser === browser) recent.push(run.pages);
  }
  return recent;
}

function agreed(name: string, captures: Array<Array<string>>): Array<string> {
  const seen = new Map<string, number>();
  let merged: Array<string> = [];
  for (const capture of captures) {
    merged = align(merged, capture);
    const distinct = new Set(capture);
    for (const row of distinct) seen.set(row, (seen.get(row) ?? 0) + 1);
  }
  const needed = Math.min(2, captures.length);
  const rows: Array<string> = [];
  for (const row of merged) {
    const text = row.slice(row.indexOf("\u{0}") + 1);
    if ((seen.get(row) ?? 0) >= needed) rows.push(text);
    else
      process.stdout.write(
        `chrome ${name}: in ${seen.get(row) ?? 0} of ${captures.length} captures: ${text}\n`,
      );
  }
  return rows;
}

function agree(browser: string): void {
  const recent = recentRuns(browser);
  for (const name of names) {
    const captures = recent
      .filter((run) => run[name] != null)
      .slice(0, CHROME_RUNS)
      .map((run) => numbered(run[name] ?? []));
    if (captures.length > 0) pages[name] = agreed(name, captures);
  }
}

try {
  if (process.env.SN_SIMULATOR_UDID != null) await safari();
  else await chrome();
} finally {
  server.close();
}
