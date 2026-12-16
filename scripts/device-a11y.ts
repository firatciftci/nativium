import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { a11yPages } from "#oracle/a11y-pages";
import type { Reference, Snapshot } from "./a11y-snapshot.ts";
import {
  androidEntries,
  dump,
  emulator,
  findNode,
  idleEvents,
  iosEntries,
  output,
  referenceFile,
  root,
  runningDevApp,
  saveRaw,
  simulator,
  SnapshotServer,
  startRunner,
  stopRunner,
} from "./a11y-snapshot.ts";

const app = path.join(root, "apps/counter");
const platform = process.env.SN_SIMULATOR_UDID == null ? "android" : "ios";
const device = platform === "ios" ? simulator() : emulator();
const only = process.argv.slice(2);
const names = Object.keys(a11yPages).filter(
  (name) => only.length === 0 || only.includes(name),
);

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const bound = probe.address();
  probe.close();
  return typeof bound === "object" && bound != null ? bound.port : 0;
}

const SAFARI_KNOWN = new Set([
  'controls: - staticText "Checked box" [staticText]',
  'controls: - staticText "Unchecked box" [staticText]',
  'controls: - staticText "Radio one" [staticText]',
  'controls: - staticText "Radio two" [staticText]',
  'controls: - staticText "Input switch" [staticText]',
  'lists: + button "Closed details" [button]',
  'lists: + button "Open details" [button]',
  'lists: - button "Closed details, Closed details" [button]',
  'lists: - button "Closed details" value="▸ Closed details" [button staticText]',
  'lists: - button "Open details, Open details" [button]',
  'lists: - button "Open details" value="▾ Open details" [button staticText]',
  'widgets: + button "First tab" [button selected bit28]',
  'widgets: + button "Second tab" [button bit28]',
  'widgets: - button "First tab" [selected bit28]',
  'widgets: - button "Second tab" [bit28]',
  'widgets: + other "x squared"',
  'widgets: - other "x squared" [bit42]',
  'fields: + textField "Read only" value="Fixed" [bit18]',
  'fields: - textField "Read only" value="Fixed" [bit18 bit51]',
  'fields: + other "Vertical scroll bar, 1 page" value="0%" [adjustable]',
  'fields: + other "Horizontal scroll bar, 1 page" value="0%" [adjustable]',
  String.raw`fields: - staticText "Two\nlines" [staticText]`,
  'ranges: + other "Volume" value="4" [adjustable]',
  'ranges: + other "ARIA slider" value="thirty percent" [adjustable]',
  'ranges: + other "Spinner" value="3" [adjustable]',
  'ranges: - slider "Volume" value="4" [adjustable]',
  'ranges: - slider "ARIA slider" value="thirty percent" [adjustable]',
  'ranges: - slider "Spinner" value="3" [adjustable]',
  'fields: + other "Color" value="dark red" [bit40]',
  'fields: - colorWell "Color" value="dark red"',
]);

const CHROME_KNOWN = new Set([
  'controls: + ToggleButton "" text="Pressed toggle" [checked clickable focusable]',
  'controls: - ToggleButton "" text="Pressed toggle" [clickable focusable]',
  'controls: + CheckBox "" text="Checked box" [checked clickable focusable]',
  'controls: - CheckBox "" text="Checked box" [clickable focusable]',
  'controls: + RadioButton "" text="Radio one" [checked clickable focusable]',
  'controls: - RadioButton "" text="Radio one" [clickable focusable]',
  'controls: + Switch "" text="Switch on" [checked clickable focusable]',
  'controls: - Switch "" text="Switch on" [clickable focusable]',
  'widgets: + MenuItem "" text="Checked item" [checked clickable focusable]',
  'widgets: - MenuItem "" text="Checked item" [clickable focusable]',
  'widgets: + android.app.ActionBar$Tab "" text="First tab" [clickable focusable selected]',
  'widgets: + android.app.ActionBar$Tab "" text="Second tab" [clickable focusable]',
  'widgets: - View "" text="First tab" [clickable focusable selected]',
  'widgets: - View "" text="Second tab" [clickable focusable]',
  'fields: + EditText "" text="••••••" hint="Password" [clickable focusable password]',
  'fields: - EditText "" text="secret" hint="Password" [clickable focusable password]',
  'fields: - TextView "" text="••••••"',
  'fields: + Spinner "" text="#FF0000" [clickable focusable]',
  'fields: - Spinner "" text="#00000000" [clickable focusable]',
]);
const CHROME_TOLERATED = new Set([
  'names: + TextView "" text="Content"',
  'landmarks: + TextView "" text="Unnamed section text"',
  'landmarks: + TextView "" text="Search landmark text"',
  'landmarks: + TextView "" text="Region text"',
  'controls: + TextView "" text="ARIA disabled button"',
  'controls: + TextView "" text="Pressed toggle"',
  'controls: + TextView "" text="Expanded button"',
  'fields: + TextView "" text="Time "',
  'fields: + TimePicker "" text="09:30" hint="Time" [clickable focusable]',
  'selects: + TextView "" text="Option one"',
  'widgets: + View "" text="Feed article"',
  'widgets: + TextView "" text="Checked item"',
  'widgets: + TextView "" text="Tool"',
  'widgets: + TextView "" text="Timer text"',
  'widgets: + TextView "" text="x²"',
  'names: + TextView "" text="Split "',
  'names: + TextView "" text="across "',
  'names: + TextView "" text="spans"',
  'dialog: + TextView "" text="Dialog title"',
  'dialog: + TextView "" text="Dialog body"',
  'dialog: + Button "" text="Close" [clickable focusable]',
  'live: + TextView "" text="Popover text"',
]);
const accepted = new Set<string>(
  platform === "ios" ? SAFARI_KNOWN : CHROME_KNOWN,
);
if (platform !== "ios") for (const line of CHROME_TOLERATED) accepted.add(line);

const port = await freePort();

function drive(script: string): string {
  return output("pnpm", [
    "--dir",
    app,
    "nativium",
    "drive",
    "eval",
    "--on",
    platform,
    "--port",
    String(port),
    "--",
    script,
  ]);
}

function show(name: string): string {
  const page = a11yPages[name];
  if (page == null) throw new Error(`unknown page ${name}`);
  return `(() => {
  for (const sheet of document.querySelectorAll('style, link[rel="stylesheet"]')) sheet.remove();
  document.documentElement.lang = "en";
  document.title = ${JSON.stringify(name)};
  history.replaceState(null, "", ${JSON.stringify(`/page/${name}`)});
  document.body.innerHTML = ${JSON.stringify(page.html)};
  ${page.setup ?? ""}
  return "shown";
})()`;
}

function diff(expected: Array<string>, actual: Array<string>): Array<string> {
  const rows = expected.length + 1;
  const columns = actual.length + 1;
  const table: Array<number> = [];
  for (let index = 0; index < rows * columns; index++) table.push(0);
  for (let row = expected.length - 1; row >= 0; row--)
    for (let column = actual.length - 1; column >= 0; column--)
      table[row * columns + column] =
        expected[row] === actual[column]
          ? (table[(row + 1) * columns + column + 1] ?? 0) + 1
          : Math.max(
              table[(row + 1) * columns + column] ?? 0,
              table[row * columns + column + 1] ?? 0,
            );
  const out: Array<string> = [];
  let row = 0;
  let column = 0;
  while (row < expected.length || column < actual.length) {
    if (
      row < expected.length &&
      column < actual.length &&
      expected[row] === actual[column]
    ) {
      row++;
      column++;
    } else if (
      column < actual.length &&
      (row === expected.length ||
        (table[row * columns + column + 1] ?? 0) >=
          (table[(row + 1) * columns + column] ?? 0))
    ) {
      out.push(`+ ${actual[column] ?? ""}`);
      column++;
    } else {
      out.push(`- ${expected[row] ?? ""}`);
      row++;
    }
  }
  return out;
}

function content(top: Snapshot): Snapshot | null {
  return findNode(
    top,
    platform === "ios"
      ? (node) => node.type === "window"
      : (node) => node.identifier === "android:id/content",
  );
}

const reference = JSON.parse(
  readFileSync(referenceFile(platform), "utf8"),
) as Reference;
execFileSync(
  "node",
  [
    path.join(root, `scripts/build-dev-${platform}.ts`),
    "--device",
    platform === "ios" ? device : (process.env.SN_DEVICE ?? ""),
    app,
  ],
  { stdio: "inherit" },
);
const dev = spawn(
  "pnpm",
  ["nativium", "dev", platform, "--on", device, "--port", String(port)],
  { cwd: app, stdio: ["ignore", "inherit", "inherit"], detached: true },
);
const server = new SnapshotServer();
await server.start();
const runner = platform === "ios" ? startRunner(device, server) : null;
let differences = 0;

async function capture(name: string, previous: string): Promise<Array<string>> {
  let top: Snapshot | undefined;
  let actual: Array<string> = [];
  for (
    let attempt = 0;
    attempt < 10 && (top == null || actual.join("\n") === previous);
    attempt++
  ) {
    await delay(1500);
    top =
      platform === "ios"
        ? await server.snapshot(runningDevApp(device), `${name}-${attempt}`)
        : await dump(device, content);
    const found = content(top) ?? top;
    actual = platform === "ios" ? iosEntries(found) : androidEntries(found);
  }
  if (top != null) saveRaw(`nativium-${platform}`, name, top);
  return actual;
}
try {
  const deadline = Date.now() + 600_000;
  for (;;) {
    await delay(3000);
    if (dev.exitCode != null) throw new Error("the dev server exited");
    try {
      drive("1");
      break;
    } catch (error) {
      if (Date.now() > deadline) throw error;
    }
  }
  let previous = "";
  for (const name of names) {
    drive(show(name));
    let actual: Array<string>;
    try {
      actual = await capture(name, previous);
    } catch (error) {
      differences += 1;
      process.stdout.write(
        `${name}: no snapshot (${error instanceof Error ? error.message : String(error)})\n`,
      );
      continue;
    } finally {
      if (platform === "android")
        process.stdout.write(`${name}: ${idleEvents(device, 4)}\n`);
    }
    previous = actual.join("\n");
    const lines = diff(reference.pages[name] ?? [], actual).filter(
      (line) => !accepted.has(`${name}: ${line}`),
    );
    differences += lines.length;
    process.stdout.write(
      `${name}: ${lines.length === 0 ? "matches" : `${lines.length} differences`}\n${lines.map((line) => `  ${line}\n`).join("")}`,
    );
  }
} finally {
  if (runner != null) await stopRunner(runner, server);
  server.close();
  try {
    if (dev.pid != null) process.kill(-dev.pid);
  } catch {}
}
process.stdout.write(
  `${names.length} pages against ${reference.browser} on ${reference.os}, ${differences} differences\n`,
);
process.exitCode = differences > 0 ? 1 : 0;
