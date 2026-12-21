import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import type { AppFlow } from "#oracle/a11y-pages";
import {
  a11yFlows,
  a11yPages,
  a11yTables,
  appFlows,
  flowLogger,
} from "#oracle/a11y-pages";
import type { FlowReference, Reference, Snapshot } from "./a11y-snapshot.ts";
import type { Dev } from "./device.ts";
import { installActions, runFlow } from "./a11y-actions.ts";
import {
  alignReads,
  masked,
  readAppFlows,
  runIosAppFlow,
} from "./a11y-apps.ts";
import {
  adb,
  androidEntries,
  diff,
  dump,
  emulator,
  findNode,
  flowFile,
  idleEvents,
  iosEntries,
  referenceFile,
  root,
  runningDevApp,
  saveRaw,
  simulator,
  SnapshotServer,
  startRunner,
  stopRunner,
} from "./a11y-snapshot.ts";
import { plantIn } from "./device-plants.ts";
import { ranUnits, startDev } from "./device.ts";
import { allExpectations, judge, unstableEntries } from "./expectations.ts";
import { InfraError } from "./infra.ts";

const app = path.join(root, "frameworks/lit");
const platform = process.env.SN_SIMULATOR_UDID == null ? "android" : "ios";
const device = platform === "ios" ? simulator() : emulator();
const isApps = process.argv.includes("--apps");
const control = process.env.NATIVIUM_DEVICE_CONTROL;
const isControl = control === "a11y" || control === "a11y-apps";
const only = isControl
  ? [isApps ? "feed" : (Object.keys(a11yPages)[0] ?? "")]
  : process.argv.slice(2).filter((arg) => arg !== "--apps");
const names = Object.keys(a11yPages).filter(
  (name) => !isApps && (only.length === 0 || only.includes(name)),
);
const appNames = Object.keys(appFlows).filter(
  (name) => isApps && (only.length === 0 || only.includes(name)),
);
const tableNames =
  platform === "ios" && !isApps
    ? Object.keys(a11yTables).filter(
        (name) => only.length === 0 || only.includes(name),
      )
    : [];
const flowNames =
  platform === "android" && !isApps
    ? Object.keys(a11yFlows).filter(
        (name) => only.length === 0 || only.includes(name),
      )
    : [];

const chosen = [...names, ...appNames, ...tableNames, ...flowNames];
const unknown = only.filter((name) => !chosen.includes(name));
if (unknown.length > 0)
  throw new Error(
    `no page, table, or flow on ${platform} is ${unknown.join(", ")}`,
  );

const SAFARI_KNOWN = new Set([
  'app corpus-marked: +   > staticText "const x = 1;" [staticText]',
  String.raw`app corpus-marked: -   > staticText "const x = 1;\n" [staticText]`,
  'app corpus-marked: +   > staticText "• two" [staticText]',
  'app corpus-marked: -   > other "•"',
  String.raw`app corpus-codemirror: +   > textView "" value="// sum\nfunction add(a, b) {\n  return a + b;\n}\n\n" [bit18 bit47]`,
  String.raw`app corpus-codemirror: -   > textView "" value="// sum\nfunction add(a, b) {\n  return a + b;\n}\n\n" [bit18 bit21 bit47]`,
  'app corpus-codemirror: -   > staticText "// sum" [staticText]',
  'app corpus-codemirror: -   > staticText "function add(a, b) {" [staticText]',
  'app corpus-codemirror: -   > staticText "return a + b;" [staticText]',
  'app corpus-codemirror: -   > staticText "}" [staticText]',
  'app corpus-lexical: +   > textView "" value="Hello Lexical!" [bit18 bit47]',
  'app corpus-lexical: -   > textView "" value="Hello Lexical!" [bit18 bit21 bit47]',
  'app corpus-lexical: -   > staticText "Hello Lexical!" [staticText]',
  String.raw`app corpus-tiptap: +   > textView "" value="Title\n\n• one\n\n\n" [bit18 bit47]`,
  String.raw`app corpus-tiptap: -   > textView "" value="Title\n\n• one\n\n\n" [bit18 bit21 bit47]`,
  'app corpus-tiptap: -   > staticText "Title" [staticText header]',
  'app corpus-tiptap: -   > other "one"',
  'app corpus-tiptap: -   > staticText "one" value="• one" [staticText]',
  'app corpus-tiptap: +   > staticText "• one" [staticText]',
  'app corpus-tiptap: -   > other "•"',
  String.raw`app corpus-katex: +   > staticText "c=±a2+b212c = \\pm\\sqrt{a^2 + b^2} \\quad \\frac{1}{2}" [staticText]`,
  'app corpus-katex: -   > other "" [bit42]',
  'app corpus-katex: -   > staticText "+" [staticText]',
  'app corpus-katex: -   > staticText "1" [staticText]',
  'app corpus-katex: -   > staticText "2" [staticText]',
  'app corpus-katex: -   > staticText "=" [staticText]',
  'app corpus-katex: -   > staticText "a" [staticText]',
  'app corpus-katex: -   > staticText "b" [staticText]',
  'app corpus-katex: -   > staticText "c" [staticText]',
  'app corpus-katex: -   > staticText "±" [staticText]',
  'app example-daylight: +   > other "Time of day" value="6.5" [adjustable]',
  'app example-daylight: -   > slider "Time of day" value="6.5" [adjustable]',
  'app example-daylight: +   > other "Time of day" value="12" [adjustable]',
  'app example-daylight: -   > slider "Time of day" value="12" [adjustable]',
  'app example-signup: -   > staticText "Sit outside" [staticText]',
  'app example-signup: +   > textField "Name" value="Ada" [bit18]',
  'app example-signup: -   > textField "Name" value="Ada" [bit18 bit21]',
  'app kit: +   > link "Items" [link]',
  'app kit: -   > link "Items" [link bit32]',
  'app kit: -   > link "About" [link bit32]',
  'app kit: +   > link "About" [link]',
  'app astro: +   > link "Home" [link]',
  'app astro: -   > link "Home" [link bit32]',
  'app astro-static: +   > link "Home" [link]',
  'app astro-static: -   > link "Home" [link bit32]',
  'app nuxt: +   > link "Home" [link]',
  'app nuxt: -   > link "Home" [link bit32]',
  'app next: +   > link "Home" [link]',
  'app next: -   > link "Home" [link bit32]',
  'app react-router: +   > link "Home" [link]',
  'app react-router: -   > link "Home" [link bit32]',
  'app sveltekit: +   > link "Home" [link]',
  'app sveltekit: -   > link "Home" [link bit32]',
  'app tanstack-start: +   > link "Home" [link]',
  'app tanstack-start: -   > link "Home" [link bit32]',
  'app solid: +   > staticText "• Item 1" [staticText]',
  'app solid: +   > staticText "• Item 2" [staticText]',
  'app solid: -   > other "•"',
  'app svelte: +   > staticText "• Item 1" [staticText]',
  'app svelte: +   > staticText "• Item 2" [staticText]',
  'app svelte: -   > other "•"',
  'app sveltekit: +   > staticText "• Item 1" [staticText]',
  'app sveltekit: +   > staticText "• Item 2" [staticText]',
  'app sveltekit: -   > other "•"',
  'app lab: +   > switch "Top scores" value="1" [toggle]',
  'app lab: +   > switch "By name" value="0" [toggle]',
  'app kit: +   > staticText "• Apples" [staticText]',
  'app kit: +   > staticText "• Bread" [staticText]',
  'app kit: +   > staticText "• Coffee" [staticText]',
  'app kit: -   > other "•"',
  'app kit: +   > staticText "1. enter /" [staticText]',
  'app kit: -   > other "1"',
  'app kit: +   > staticText "2. navigating /about" [staticText]',
  'app kit: -   > other "2"',
  'app kit: +   > staticText "3. link /about" [staticText]',
  'app kit: -   > other "3"',
  'app react: +   > staticText "• Item 1" [staticText]',
  'app react: -   > other "•"',
  'app notes: -   > staticText "Write a note" [staticText]',
  'app notes: -   > staticText "Ferry times" [staticText]',
  'parts: - staticText "Write a note" [staticText]',
  'app notes: -   > staticText "Search" [staticText]',
  'parts: - staticText "Search" [staticText]',
  'app notes: +   > textView "New note" value="Write a note" [bit18 bit47]',
  'app notes: -   > textView "New note" value="Write a note" placeholder="Write a note" [bit18 bit47]',
  'parts: + textView "New note" value="Write a note" [bit18 bit47]',
  'parts: - textView "New note" value="Write a note" placeholder="Write a note" [bit18 bit47]',
  'parts: - staticText "Search countries" [staticText]',
  'app lab: -   > staticText "Search countries" [staticText]',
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
  'leaves: + button "Report Close report" [button selected bit28]',
  'leaves: + button "Summary" [button bit28]',
  'leaves: - button "Report Close report" [selected bit28]',
  'leaves: - button "Summary" [bit28]',
  'widgets: + other "x squared"',
  'widgets: - other "x squared" [bit42]',
  'fields: + textField "Read only" value="Fixed" [bit18]',
  'fields: - textField "Read only" value="Fixed" [bit18 bit51]',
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
  String.raw`app corpus-katex: +   > View "c=±a2+b212c = \\pm\\sqrt{a^2 + b^2} \\quad \\frac{1}{2}" role="math"`,
  'app corpus-katex: -   > View "+"',
  'app corpus-katex: -   > View "1"',
  'app corpus-katex: -   > View "2"',
  'app corpus-katex: -   > View "="',
  'app corpus-katex: -   > View "±"',
  'app corpus-katex: -   > View "𝑎"',
  'app corpus-katex: -   > View "𝑏"',
  'app corpus-katex: -   > View "𝑐"',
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
  'app kit: +   > View "About" role="link"',
  'app next: +   > View "Home" role="link"',
  'app next: -   > View "Home" role="link visited"',
  'app nuxt: +   > View "Home" role="link"',
  'app nuxt: -   > View "Home" role="link visited"',
  'app kit: -   > View "About" role="link visited"',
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
  'app counter: + click on "Reset": ok focus=Button "Reset" input=page',
  'app counter: - click on "Reset": ok focus=page input=page',
  'app kit: + click on "About": ok focus=View "About" role="link" input=page',
  'app kit: - click on "About": ok focus=page input=page',
  'flow parts: +   > View "2"',
  'flow parts: -   > TextView "2"',
]);
const SAFARI_TOLERATED = new Set<string>();
const accepted = new Set<string>(
  platform === "ios"
    ? [...SAFARI_KNOWN, ...SAFARI_TOLERATED]
    : [...CHROME_KNOWN, ...CHROME_TOLERATED],
);

const HIDDEN_TOOLBAR = /^\+[\s>]*toolbar "Toolbar"$/;
const hidden = { toolbars: 0 };

function known(lines: Array<string>): Array<string> {
  if (platform !== "ios") return lines;
  const rest = lines.filter((line) => !HIDDEN_TOOLBAR.test(line.trim()));
  hidden.toolbars += lines.length - rest.length;
  return rest;
}

let lab: Dev | undefined;

async function drive(script: string, dev = lab): Promise<void> {
  if (dev == null) throw new Error("no dev server is running");
  await dev.drive("eval", [script]);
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

async function reader(): Promise<Array<ReaderTable>> {
  if (lab == null) throw new Error("no dev server is running");
  const tree = (await lab.drive("reader")) as {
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
  ${isControl ? 'document.body.append(Object.assign(document.createElement("button"), { textContent: "planted fault" }));' : ""}
  ${logger}
  ${page.setup ?? ""}
  return "shown";
})()`;
}

function editorText(lines: Array<string>): Array<string> {
  if (platform !== "android") return lines;
  return lines.map((line) =>
    line.replaceAll(
      /EditText ("(?:[^"\\]|\\.)*")/g,
      (_, text: string) =>
        `EditText ${JSON.stringify((JSON.parse(text) as string).replaceAll(/\s+/g, " ").trimEnd())}`,
    ),
  );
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
const isLabUsed = names.length + flowNames.length + tableNames.length > 0;
const server = new SnapshotServer();
await server.start();
const runner = platform === "ios" ? startRunner(device, server) : null;
let differences = 0;
const judged: Array<string> = [];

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
        ? await server.snapshot(
            runningDevApp(device, app),
            `${name}-${attempt}`,
          )
        : await dump(device, content);
    const found = content(top) ?? top;
    actual = platform === "ios" ? iosEntries(found) : androidEntries(found);
  }
  if (top != null) saveRaw(`nativium-${platform}`, name, top);
  return actual;
}
const appReference = readAppFlows(platform);
const expectations = allExpectations().suites["a11y-apps"]?.[platform] ?? {};
const noted: Array<string> = [];

async function settle(expression: string, dev: Dev): Promise<void> {
  const until = Date.now() + 90_000;
  while ((await dev.drive("eval", [expression])) !== true) {
    if (Date.now() > until)
      throw new Error(`the app never settled (${expression})`);
    await delay(250);
  }
}

async function appLines(
  name: string,
  flow: AppFlow,
  folder: string,
  dev: Dev,
): Promise<Array<string>> {
  const { hash } = new URL(flow.path ?? "/", "http://localhost");
  if (hash !== "") await drive(`location.hash = ${JSON.stringify(hash)}`, dev);
  if (flow.settled != null) await settle(flow.settled, dev);
  if (isControl)
    await drive(
      'document.body.prepend(Object.assign(document.createElement("button"), { textContent: "planted fault" }))',
      dev,
    );
  const actual =
    platform === "ios"
      ? await runIosAppFlow(
          server,
          runningDevApp(device, folder),
          name,
          flow,
          (node) => node.type === "window",
        )
      : masked(flow, await runFlow(device, server, name, flow.steps));
  const [wanted, got] = alignReads(
    editorText(appReference?.flows[name] ?? []),
    editorText(actual),
  );
  return known(
    diff(wanted, got).filter((line) => !accepted.has(`app ${name}: ${line}`)),
  );
}

try {
  if (isLabUsed)
    lab = await startDev(app, {
      launch: [platform],
      on: device,
      ready: "true",
      timeout: 600_000,
    });
  let previous = "";
  for (const name of names) {
    await drive(
      show(
        name,
        a11yFlows[name] == null
          ? ""
          : 'document.addEventListener("click", () => {}, true);',
      ),
    );
    let actual: Array<string>;
    try {
      actual = await capture(name, previous);
    } catch (error) {
      if (error instanceof InfraError) throw error;
      differences += 1;
      process.stdout.write(
        `${name}: no snapshot (${error instanceof Error ? error.message : String(error)})\n`,
      );
      judged.push(name);
      continue;
    } finally {
      if (platform === "android")
        process.stdout.write(`${name}: ${idleEvents(device, 4)}\n`);
    }
    previous = actual.join("\n");
    const lines = known(
      diff(reference.pages[name] ?? [], actual).filter(
        (line) => !accepted.has(`${name}: ${line}`),
      ),
    );
    const planted = lines.find((line) => line.includes("planted fault"));
    if (isControl && planted != null)
      process.stdout.write(`control detected: ${name}: ${planted.trim()}\n`);
    differences += lines.length;
    process.stdout.write(
      `${name}: ${lines.length === 0 ? "matches" : `${lines.length} differences`}\n${lines.map((line) => `  ${line}\n`).join("")}`,
    );
    judged.push(name);
  }
  if (flowNames.length > 0 || (platform === "android" && appNames.length > 0)) {
    adb(device, "reverse", `tcp:${server.port}`, `tcp:${server.port}`);
    installActions(device);
  }
  for (const name of flowNames) {
    await drive(show(name, flowLogger(server.logUrl(name))));
    const actual = await runFlow(
      device,
      server,
      name,
      a11yFlows[name]?.steps ?? [],
    );
    const lines = diff(
      editorText(flowReference?.flows[name] ?? []),
      editorText(actual),
    ).filter((line) => !accepted.has(`flow ${name}: ${line}`));
    differences += lines.length;
    process.stdout.write(
      `flow ${name}: ${lines.length === 0 ? "matches" : `${lines.length} differences`}\n${lines.map((line) => `  ${line}\n`).join("")}`,
    );
    judged.push(name);
  }
  const tableReference = readTables();
  for (const name of tableNames) {
    await drive(show(name));
    await delay(1500);
    const lines = known(
      diff(tableReference[name] ?? [], tableLines(await reader())),
    );
    differences += lines.length;
    process.stdout.write(
      `tables ${name}: ${lines.length === 0 ? "matches" : `${lines.length} differences`}\n${lines.map((line) => `  ${line}\n`).join("")}`,
    );
    judged.push(name);
  }
  if (appNames.length > 0) await lab?.close();

  const running: { key: string; dev: Dev | null; failure: string | null } = {
    key: "",
    dev: null,
    failure: null,
  };
  try {
    for (const name of appNames) {
      const flow = appFlows[name];
      if (flow == null) continue;
      const folder = path.join(root, flow.app);
      const key = `${flow.app} ${JSON.stringify(flow.env ?? {})}`;
      const started = Date.now();
      if (running.key !== key) {
        await running.dev?.close();
        running.key = key;
        running.dev = null;
        running.failure = null;
        try {
          running.dev = await startDev(folder, {
            launch: [platform],
            on: device,
            env: flow.env ?? {},
            ready: "true",
            timeout: 600_000,
          });
          await delay(3000);
        } catch (error) {
          if (error instanceof InfraError) throw error;
          running.failure = String(error).split("\n", 1)[0] ?? "";
        }
      }
      const { dev } = running;
      const ready = Date.now();
      let lines = ["didn't start"];
      if (dev != null)
        try {
          lines = await appLines(name, flow, folder, dev);
        } catch (error) {
          lines = [`didn't finish: ${String(error).split("\n", 1)[0] ?? ""}`];
        }
      const { counted, note } = judge(
        lines,
        expectations[name] ?? expectations["*"],
      );
      differences += counted.length;
      judged.push(name);
      if (note !== "") noted.push(`app ${name}: ${note}`);
      const planted = plantIn(counted, "planted fault");
      if (isControl && planted != null)
        process.stdout.write(`control detected: app ${name}: ${planted}\n`);
      const verdict =
        lines.length === 0 ? "matches" : `${lines.length} differences`;
      process.stdout.write(
        `app ${name}: ${verdict}${note === "" ? "" : `, ${note}`}${dev == null ? ` (${running.failure ?? "no dev server"})` : ""} (start ${Math.round((ready - started) / 1000)} s, flow ${Math.round((Date.now() - ready) / 1000)} s)\n${[...lines, ...counted.filter((line) => !lines.includes(line))].map((line) => `  ${line}\n`).join("")}`,
      );
    }
  } finally {
    await running.dev?.close();
  }
} finally {
  if (runner != null) await stopRunner(runner, server);
  server.close();
  await lab?.close();
}
if (platform === "ios")
  process.stdout.write(
    hidden.toolbars > 0
      ? `known: ${hidden.toolbars} extra toolbar "Toolbar" lines from the hidden UIToolbar (ui/hidden-toolbar-a11y)\n`
      : `the known hidden toolbar difference (ui/hidden-toolbar-a11y) no longer appears: remove HIDDEN_TOOLBAR from scripts/device-a11y.ts\n`,
  );
for (const line of noted) process.stdout.write(`${line}\n`);
if (isApps)
  for (const line of unstableEntries(allExpectations()))
    if (line.startsWith(`a11y-apps unstable on ${platform}: `))
      process.stdout.write(`${line}\n`);
process.stdout.write(`${ranUnits(chosen, judged)}\n`);
process.stdout.write(
  `${names.length} pages against ${reference.browser} on ${reference.os}, ${differences} differences\n`,
);
process.exitCode = differences > 0 ? 1 : 0;
