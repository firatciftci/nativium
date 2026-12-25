import { execFile, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import type { A11yStep } from "#oracle/a11y-pages";
import type { SnapshotServer } from "./a11y-snapshot.ts";
import { adb, root } from "./a11y-snapshot.ts";
import { adbPath } from "./adb.ts";

export type Described = {
  class: string;
  text: string;
  label: string;
  checked?: true;
  selected?: true;
  focused?: true;
  range?: number;
  spoken?: string;
  refused?: true;
  role?: string;
  collection?: string;
  item?: string;
};

export type Performed = {
  target: Described | null;
  ok: boolean;
  focus: Described | null;
  input: Described | null;
  traversed: Array<{
    from: number;
    to: number;
    granularity: number;
    text: string;
  }>;
  announced: Array<string>;
  read?: Array<Described>;
};

export type Outcome = {
  elements: string | null;
  steps: Array<Array<Performed>>;
};

const PACKAGE = "dev.nativium.axactions";
const source = path.join(root, "tools/oracle/ax-actions");
const build = path.join(source, "build");
const apk = path.join(build, "ax-actions.apk");

function sdk(): string {
  return (
    process.env.ANDROID_HOME ??
    process.env.ANDROID_SDK_ROOT ??
    path.join(homedir(), "Library/Android/sdk")
  );
}

function newest(folder: string): string {
  const versions = readdirSync(folder).toSorted((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  );
  const last = versions.at(-1);
  if (last == null) throw new Error(`nothing in ${folder}`);
  return path.join(folder, last);
}

function children(folder: string): Array<string> {
  return existsSync(folder)
    ? readdirSync(folder).map((name) => path.join(folder, name))
    : [];
}

export function jdkHomes(
  env: NodeJS.ProcessEnv = process.env,
  jvms = "/usr/lib/jvm",
  gradle = path.join(homedir(), ".gradle/jdks"),
): Array<string> {
  return [
    ...(env.JAVA_HOME == null ? [] : [env.JAVA_HOME]),
    "/Applications/Android Studio.app/Contents/jbr/Contents/Home",
    path.join(homedir(), ".sdkman/candidates/java/21-tem/Contents/Home"),
    ...children(gradle),
    ...children(jvms),
  ];
}

export function jdk(homes = jdkHomes()): string {
  for (const home of homes) {
    const release = path.join(home, "release");
    if (!existsSync(release) || !existsSync(path.join(home, "bin", "javac")))
      continue;
    const version = /JAVA_VERSION="(\d+)/.exec(readFileSync(release, "utf8"));
    if (Number(version?.[1] ?? 0) >= 17) return home;
  }
  throw new Error("no JDK 17 or later found; set JAVA_HOME");
}

function buildRunner(): void {
  const tools = newest(path.join(sdk(), "build-tools"));
  const platform = path.join(
    newest(path.join(sdk(), "platforms")),
    "android.jar",
  );
  const home = jdk();
  const env = {
    ...process.env,
    JAVA_HOME: home,
    PATH: `${home}/bin:${process.env.PATH ?? ""}`,
  };
  rmSync(build, { recursive: true, force: true });
  const classes = path.join(build, "classes");
  mkdirSync(classes, { recursive: true });
  const run = (command: string, args: Array<string>): void => {
    execFileSync(command, args, {
      env,
      stdio: ["ignore", "ignore", "inherit"],
    });
  };
  run(path.join(home, "bin/javac"), [
    "--release",
    "17",
    "-classpath",
    platform,
    "-d",
    classes,
    path.join(source, "Runner.java"),
  ]);
  const files = readdirSync(path.join(classes, "dev/nativium/axactions")).map(
    (file) => path.join(classes, "dev/nativium/axactions", file),
  );
  run(path.join(tools, "d8"), [
    "--min-api",
    "28",
    "--lib",
    platform,
    "--output",
    build,
    ...files,
  ]);
  const unsigned = path.join(build, "unsigned.apk");
  run(path.join(tools, "aapt2"), [
    "link",
    "-I",
    platform,
    "--manifest",
    path.join(source, "AndroidManifest.xml"),
    "-o",
    unsigned,
  ]);
  execFileSync("zip", ["-q", "-j", unsigned, path.join(build, "classes.dex")]);
  const aligned = path.join(build, "aligned.apk");
  run(path.join(tools, "zipalign"), ["-f", "4", unsigned, aligned]);
  run(path.join(tools, "apksigner"), [
    "sign",
    "--ks",
    path.join(homedir(), ".android/debug.keystore"),
    "--ks-pass",
    "pass:android",
    "--out",
    apk,
    aligned,
  ]);
}

export function installActions(serial: string): void {
  buildRunner();
  adb(serial, "install", "-r", apk);
}

function quote(text: string): string {
  return `'${text.replaceAll("'", String.raw`'\''`)}'`;
}

export async function act(
  serial: string,
  steps: Array<A11yStep>,
  log = "",
): Promise<Outcome> {
  adb(serial, "get-state");
  const { stdout: printed } = await promisify(execFile)(
    adbPath(),
    [
      "-s",
      serial,
      "shell",
      "am",
      "instrument",
      "-w",
      "-e",
      "steps",
      quote(JSON.stringify(steps)),
      "-e",
      "log",
      quote(log),
      `${PACKAGE}/.Runner`,
    ],
    { encoding: "utf8", timeout: 600_000 },
  );
  const result = /INSTRUMENTATION_RESULT: result=(.*)/.exec(printed)?.[1];
  if (result == null) throw new Error(`the action runner failed: ${printed}`);
  const parsed = JSON.parse(result) as Outcome & { error?: string };
  if (parsed.error != null) throw new Error(parsed.error);
  return parsed;
}

function describe(node: Described | null): string {
  if (node == null || node.class === "android.webkit.WebView") return "page";
  const kind = node.class.replace(/^android\.(?:widget|view)\./, "");
  const states = [
    node.checked === true && "checked",
    node.selected === true && "selected",
    node.range != null && `range=${Math.round(node.range * 100) / 100}`,
    node.collection != null && `collection=${node.collection}`,
    node.item != null && node.item,
  ].filter((state) => state !== false);
  const role = node.role == null ? "" : ` role=${JSON.stringify(node.role)}`;
  const name = node.spoken ?? (node.text === "" ? node.label : node.text);
  return `${kind} ${JSON.stringify(name)}${role}${states.length > 0 ? ` [${states.join(" ")}]` : ""}${node.refused === true ? " refused" : ""}`;
}

type Logged = { step: number; number: number; event: string };

function logged(log: Array<string>): Array<Logged> {
  const rows: Array<Logged> = [];
  let step = -1;
  for (const entry of log) {
    const marker = /^step (\d+)$/.exec(entry);
    if (marker != null) {
      step = Number(marker[1]);
      continue;
    }
    const space = entry.indexOf(" ");
    rows.push({
      step,
      number: Number(entry.slice(0, space)),
      event: entry.slice(space + 1),
    });
  }
  return rows;
}

export function eventsByStep(log: Array<string>): Map<number, Array<string>> {
  const rows = logged(log)
    .filter(({ step }) => step >= 0)
    .toSorted((a, b) => a.step - b.step || a.number - b.number);
  const events = new Map<number, Array<string>>();
  let last: number | null = null;
  for (const { step, number, event } of rows) {
    const listed = events.get(step) ?? [];
    events.set(step, listed);
    if (last != null && number < last) {
      listed.push(`late, from an earlier step: ${event}`);
      continue;
    }
    if (last != null && number > last + 1)
      listed.push(`${number - last - 1} earlier events missing here`);
    listed.push(event);
    last = number;
  }
  return events;
}

function performedLine(entry: Performed): string {
  const traversed = entry.traversed.map(
    ({ from, to, text }) =>
      ` traversed=${JSON.stringify(text.slice(from, to))}`,
  );
  return `${entry.ok ? "ok" : `failed on ${describe(entry.target)}`} focus=${describe(entry.focus)} input=${describe(entry.input)}${traversed.join("")}`;
}

export function closingOrder(lines: Array<string>): Array<string> {
  const ordered = [...lines];
  for (const [index, line] of ordered.entries()) {
    const id = /^ {2}toggle (.+)$/.exec(line)?.[1];
    if (id == null || ordered[index + 1] !== `  close ${id}`) continue;
    ordered[index] = `  close ${id}`;
    ordered[index + 1] = line;
  }
  return ordered;
}

export function stepLabel(step: A11yStep): string {
  return [
    step.action,
    step.arg != null && JSON.stringify(step.arg),
    step.find != null && `on ${JSON.stringify(step.find)}`,
  ]
    .filter((part) => part !== false)
    .join(" ");
}

export async function runFlow(
  serial: string,
  server: SnapshotServer,
  name: string,
  steps: Array<A11yStep>,
  perform = act,
): Promise<Array<string>> {
  await delay(1000);
  server.takeLog(name);
  const outcome = await perform(serial, steps, server.logUrl(name));
  await server.settled(name);
  const events = eventsByStep(server.takeLog(name));
  const lines: Array<string> = [];
  for (const [index, step] of steps.entries()) {
    const label = stepLabel(step);
    const performed = outcome.steps[index] ?? [];
    for (const [count, entry] of performed.entries()) {
      const head = `${label}${performed.length > 1 ? ` #${count + 1}` : ""}:`;
      if (entry.read == null)
        lines.push(
          `${head} ${performedLine(entry)}`,
          ...entry.announced.map((spoken) => `  said ${spoken}`),
        );
      else
        lines.push(head, ...entry.read.map((node) => `  > ${describe(node)}`));
    }
    const logged = events.get(index) ?? [];
    for (const event of logged) lines.push(`  ${event}`);
  }
  return lines;
}
