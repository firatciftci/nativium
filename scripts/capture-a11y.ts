import { existsSync, readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { a11yPages } from "#oracle/a11y-pages";
import type { Platform, Reference, Snapshot } from "./a11y-snapshot.ts";
import {
  adb,
  androidEntries,
  dump,
  emulator,
  findNode,
  idleEvents,
  iosEntries,
  iosVersion,
  openSafari,
  referenceFile,
  saveRaw,
  simulator,
  SnapshotServer,
  startRunner,
  stopRunner,
} from "./a11y-snapshot.ts";

const CHROME = "com.android.chrome";
const CHROME_FLAGS = "/data/local/tmp/chrome-command-line";
const only = process.argv.slice(2);
const names = Object.keys(a11yPages).filter(
  (name) => only.length === 0 || only.includes(name),
);
const pages: Record<string, Array<string>> = {};

const server = new SnapshotServer();
await server.start();

function write(platform: Platform, browser: string, os: string): void {
  const file = referenceFile(platform);
  const kept =
    only.length > 0 && existsSync(file)
      ? (JSON.parse(readFileSync(file, "utf8")) as Reference).pages
      : {};
  const reference: Reference = { browser, os, pages: { ...kept, ...pages } };
  const text = JSON.stringify(reference, null, 2).replaceAll(
    /[\u{A0}\u{2000}-\u{200B}\u{202F}\u{205F}\u{3000}\u{FEFF}]/gu,
    (space) =>
      String.raw`\u` +
      (space.codePointAt(0) ?? 0).toString(16).padStart(4, "0"),
  );
  writeFileSync(file, `${text}\n`);
}

function document(top: Snapshot, name: string): Array<string> {
  const found = findNode(
    top,
    (node) => node.type === "other" && node.label === name,
  );
  if (found == null) throw new Error(`Safari didn't show ${name}`);
  return (found.children ?? []).flatMap((child) => iosEntries(child));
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
  } finally {
    await stopRunner(runner, server);
  }
  const version = /Version\/(\S+)/.exec(server.userAgent)?.[1] ?? "unknown";
  write("ios", `Safari ${version}`, `iOS ${iosVersion(udid)}`);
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
    `echo '_ --disable-fre --no-default-browser-check --no-first-run' > ${CHROME_FLAGS}`,
  );
  shell("am", "set-debug-app", "--persistent", CHROME);
  adb(serial, "reverse", `tcp:${server.port}`, `tcp:${server.port}`);
  try {
    shell("am", "force-stop", CHROME);
    for (const name of names) {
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
      await delay(2000);
      const top = await dump(serial, web);
      saveRaw("chrome", name, top);
      pages[name] = androidEntries(web(top) ?? top);
      process.stdout.write(`chrome ${name}: ${idleEvents(serial, 4)}\n`);
    }
  } finally {
    shell("am", "force-stop", CHROME);
    shell("am", "clear-debug-app");
    shell("rm", "-f", CHROME_FLAGS);
    adb(serial, "reverse", "--remove", `tcp:${server.port}`);
  }
  const release = shell("getprop", "ro.build.version.release");
  const sdk = shell("getprop", "ro.build.version.sdk");
  write("android", `Chrome ${version}`, `Android ${release} (API ${sdk})`);
}

try {
  if (process.env.SN_SIMULATOR_UDID != null) await safari();
  else await chrome();
} finally {
  server.close();
}
