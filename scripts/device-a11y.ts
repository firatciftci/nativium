import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import {
  a11yFlows,
  a11yPages,
  a11yTables,
  appFlows,
  flowLogger,
} from "#oracle/a11y-pages";
import type { FlowReference, Reference, Snapshot } from "./a11y-snapshot.ts";
import { installActions, runFlow } from "./a11y-actions.ts";
import {
  freePort,
  masked,
  readAppFlows,
  runIosAppFlow,
  serveApp,
  stopApp,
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
const appNames = Object.keys(appFlows).filter(
  (name) => only.length === 0 || only.includes(name),
);
const tableNames =
  platform === "ios"
    ? Object.keys(a11yTables).filter(
        (name) => only.length === 0 || only.includes(name),
      )
    : [];
const flowNames =
  platform === "android"
    ? Object.keys(a11yFlows).filter(
        (name) => only.length === 0 || only.includes(name),
      )
    : [];

const SAFARI_KNOWN = new Set([
  'controls: - staticText "Checked box" [staticText]',
  'controls: - staticText "Unchecked box" [staticText]',
  'controls: - staticText "Radio one" [staticText]',
  'controls: - staticText "Radio two" [staticText]',
  'controls: - staticText "Input switch" [staticText]',
  'lists: + button "Closed details" [button]',
  'lists: + button "Open details" [button]',
  'lists: - button "Closed details, Closed details" [button]',
  'lists: - button "Closed details" value="▶ Closed details" [button staticText]',
  'lists: - button "Open details, Open details" [button]',
  'lists: - button "Open details" value="▼ Open details" [button staticText]',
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
  'fields: - colorWell "Color" value="dark red" [bit40]',
]);

const CHROME_KNOWN = new Set([
  'fields: - TextView ""',
  'ranges: - TextView "" text="Output text"',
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
  "flow closing: +   toggle dialog",
  "flow closing: -   toggle dialog",
  'controls: + TextView "" text="ARIA button"',
  'controls: + TextView "" text="Button"',
  'controls: + TextView "" text="Mixed box"',
  'fields: + TextView "" text="9:30 AM"',
  'selects: + TextView "" text="Option two"',
  'widgets: + TextView "" text="Alert text"',
  'widgets: + TextView "" text="Described button"',
  'widgets: + TextView "" text="Status text"',
  'names: + TextView "" text="Before "',
  'names: + TextView "" text="Generated"',
  'names: + TextView "" text=" after"',
  "flow closing: +   close dialog",
  "flow closing: -   close dialog",
  'flow roles: +   > TextView "Linked heading" role="heading 3 link"',
  'flow roles: -   > View "Linked heading" role="heading 3 link"',
  'flow roles: -   > View "" role="article"',
  'flow roles: -   > View "" role="graphic"',
  'flow roles: -   > View "Panel" role="tab panel"',
  'app counter: + click on "Reset": ok focus=Button "Reset" input=page',
  'app counter: - click on "Reset": ok focus=page input=page',
]);
const SAFARI_TOLERATED = new Set([
  'app feed: -   > other "Pia Park @piapar · # In the hallway our team shipped the release today after a long sprint thanks. Next week with views across the valley i finally finished the bookshelf after three weekends of sanding and staining it looks great in the hallway our team. Trail opens next week with views across the valley i finally finished the bookshelf after three weekends of sanding and staining it looks great in the hallway our team shipped the release today after a. 0 replies"',
  'app feed: +   > other "article"',
]);
const accepted = new Set<string>(
  platform === "ios"
    ? [...SAFARI_KNOWN, ...SAFARI_TOLERATED]
    : [...CHROME_KNOWN, ...CHROME_TOLERATED],
);

const port = await freePort();

function drive(script: string, at = port, folder = app): string {
  return output("pnpm", [
    "--dir",
    folder,
    "nativium",
    "drive",
    "eval",
    "--on",
    platform,
    "--port",
    String(at),
    "--",
    script,
  ]);
}

type ReaderTable = {
  label: string;
  rows: number;
  columns: number;
  grid: Array<Array<string>>;
  cells: Array<{ label: string; rows: Array<number>; columns: Array<number> }>;
  rowHeaders: Array<Array<string>>;
  columnHeaders: Array<Array<string>>;
};

function reader(): Array<ReaderTable> {
  const text = output("pnpm", [
    "--dir",
    app,
    "nativium",
    "drive",
    "reader",
    "--on",
    platform,
    "--port",
    String(port),
  ]);
  const tree = JSON.parse(text) as {
    containers: Array<{ tables?: Array<ReaderTable> }>;
  };
  return tree.containers.flatMap((container) => container.tables ?? []);
}

function tableLines(tables: Array<ReaderTable>): Array<string> {
  const span = (range: Array<number>): string => range.join("+");
  const labels = (items: Array<string>): string =>
    items.map((item) => JSON.stringify(item)).join(" | ");
  return tables.flatMap((table) => [
    `table ${JSON.stringify(table.label)} rows=${table.rows} columns=${table.columns}`,
    ...table.grid.map((row, index) => `  row ${index}: ${labels(row)}`),
    ...table.cells.map(
      (cell) =>
        `  cell ${JSON.stringify(cell.label)} rows=${span(cell.rows)} columns=${span(cell.columns)}`,
    ),
    ...table.rowHeaders.map(
      (headers, index) => `  row ${index} headers: ${labels(headers)}`,
    ),
    ...table.columnHeaders.map(
      (headers, index) => `  column ${index} headers: ${labels(headers)}`,
    ),
  ]);
}

function readTables(): Record<string, Array<string>> {
  const file = path.join(root, "tools/oracle/platform/a11y-tables-ios.json");
  return (
    JSON.parse(readFileSync(file, "utf8")) as {
      tables: Record<string, Array<string>>;
    }
  ).tables;
}

function show(name: string, logger = ""): string {
  const page = a11yPages[name] ?? a11yFlows[name] ?? a11yTables[name];
  if (page == null) throw new Error(`unknown page ${name}`);
  return `(() => {
  for (const sheet of document.querySelectorAll('style, link[rel="stylesheet"]')) sheet.remove();
  document.documentElement.lang = "en";
  document.title = ${JSON.stringify(name)};
  history.replaceState(null, "", ${JSON.stringify(`/page/${name}`)});
  document.body.innerHTML = ${JSON.stringify(page.html)};
  ${logger}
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
const flowReference =
  flowNames.length > 0
    ? (JSON.parse(readFileSync(flowFile(platform), "utf8")) as FlowReference)
    : null;
function buildDev(folder: string): void {
  execFileSync(
    "node",
    [
      path.join(root, `scripts/build-dev-${platform}.ts`),
      "--device",
      platform === "ios" ? device : (process.env.SN_DEVICE ?? ""),
      folder,
    ],
    { stdio: "inherit" },
  );
}

async function waitForDrive(at: number, folder: string): Promise<void> {
  const deadline = Date.now() + 600_000;
  for (;;) {
    await delay(3000);
    try {
      drive("1", at, folder);
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
    }
  }
}

buildDev(app);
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
  await waitForDrive(port, app);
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
  if (flowNames.length > 0 || (platform === "android" && appNames.length > 0)) {
    adb(device, "reverse", `tcp:${server.port}`, `tcp:${server.port}`);
    installActions(device);
  }
  for (const name of flowNames) {
    drive(show(name, flowLogger(server.logUrl(name))));
    const actual = await runFlow(
      device,
      server,
      name,
      a11yFlows[name]?.steps ?? [],
    );
    const lines = diff(flowReference?.flows[name] ?? [], actual).filter(
      (line) => !accepted.has(`flow ${name}: ${line}`),
    );
    differences += lines.length;
    process.stdout.write(
      `flow ${name}: ${lines.length === 0 ? "matches" : `${lines.length} differences`}\n${lines.map((line) => `  ${line}\n`).join("")}`,
    );
  }
  const tableReference = readTables();
  for (const name of tableNames) {
    drive(show(name));
    await delay(1500);
    const lines = diff(tableReference[name] ?? [], tableLines(reader()));
    differences += lines.length;
    process.stdout.write(
      `tables ${name}: ${lines.length === 0 ? "matches" : `${lines.length} differences`}\n${lines.map((line) => `  ${line}\n`).join("")}`,
    );
  }
  if (appNames.length > 0 && dev.pid != null) stopApp(dev);
  const appReference = readAppFlows(platform);
  for (const name of appNames) {
    const flow = appFlows[name];
    if (flow == null) continue;
    const folder = path.join(root, "apps", flow.app);
    buildDev(folder);
    const at = await freePort();
    const appServer = serveApp(flow.app, at, [platform, "--on", device]);
    let actual: Array<string>;
    try {
      await waitForDrive(at, folder);
      await delay(3000);
      actual =
        platform === "ios"
          ? await runIosAppFlow(
              server,
              runningDevApp(device),
              name,
              flow,
              (node) => node.type === "window",
            )
          : masked(flow, await runFlow(device, server, name, flow.steps));
    } finally {
      stopApp(appServer);
    }
    const lines = diff(appReference?.flows[name] ?? [], actual).filter(
      (line) => !accepted.has(`app ${name}: ${line}`),
    );
    differences += lines.length;
    process.stdout.write(
      `app ${name}: ${lines.length === 0 ? "matches" : `${lines.length} differences`}\n${lines.map((line) => `  ${line}\n`).join("")}`,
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
