import type { ChildProcess } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { devAppId } from "#cli/build";
import { runXcode, xcodeCache } from "#cli/hosts";
import { a11yFlows, a11yPages, flowLogger } from "#oracle/a11y-pages";
import { adb as run } from "./adb.ts";
import { InfraError } from "./infra.ts";
import { leased, simctl } from "./simctl.ts";

export type Platform = "ios" | "android";

export type Snapshot = {
  type: string;
  label: string;
  value?: string;
  placeholder?: string;
  identifier?: string;
  title?: string;
  traits?: number;
  disabled?: true;
  selected?: true;
  focused?: true;
  checkable?: true;
  checked?: true;
  clickable?: true;
  longClickable?: true;
  scrollable?: true;
  focusable?: true;
  password?: true;
  hint?: string;
  frame: [number, number, number, number];
  children?: Array<Snapshot>;
};

export const root = path.resolve(import.meta.dirname, "..");
export const cli = path.join(root, "packages/cli/src/cli.ts");
const tool = path.join(root, "tools/oracle/ax-snapshot");
const build = path.join(tool, "build");
const raw = path.join(build, "raw");
const TIMEOUT = 120_000;
const META =
  '<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1">';

export function output(command: string, args: Array<string>): string {
  return execFileSync(command, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
}

export function adb(serial: string, ...args: Array<string>): string {
  return run(serial, args).trim();
}

function pageDocument(name: string): string {
  const flow = a11yFlows[name];
  const page = a11yPages[name] ?? flow;
  if (page == null) throw new Error(`unknown page ${name}`);
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8">${META}<title>${name}</title>${flow == null ? "" : `<script>${flowLogger(`/log/${name}`)}</script>`}</head>
<body>
${page.html}
<script type="module">
${page.setup ?? ""}
await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
await fetch("/ready/${name}");
</script>
</body>
</html>`;
}

type Waiter = { resolve: (body: string) => void };

export type IosAction = {
  op: string;
  find: string;
  until: string;
  text?: string;
  web: boolean;
  anywhere?: boolean;
};

export class SnapshotServer {
  private readonly server = createServer((request, response) => {
    this.handle(request, response);
  });

  private readonly waiting = new Map<string, Waiter>();
  private readonly early = new Map<string, string>();
  private readonly logs = new Map<string, Array<string>>();
  private pendingNext: ServerResponse | null = null;
  private nextWaiter: (() => void) | null = null;

  port = 0;
  userAgent = "";

  private async next(): Promise<ServerResponse> {
    const deadline = Date.now() + TIMEOUT * 3;
    while (this.pendingNext == null) {
      if (Date.now() > deadline)
        throw new Error("the snapshot runner never asked for work");
      await new Promise<void>((resolve) => {
        this.nextWaiter = resolve;
        setTimeout(resolve, 1000).unref();
      });
    }
    const response = this.pendingNext;
    this.pendingNext = null;
    return response;
  }

  private handle(request: IncomingMessage, response: ServerResponse): void {
    const key = request.url ?? "/";
    if (key === "/next") {
      this.pendingNext = response;
      this.nextWaiter?.();
      response.once("close", () => {
        if (this.pendingNext === response) this.pendingNext = null;
      });
      setTimeout(() => {
        if (this.pendingNext !== response) return;
        this.pendingNext = null;
        response.end('{"idle":true}');
      }, 20_000).unref();
      return;
    }
    if (key.startsWith("/page/")) {
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.end(pageDocument(key.slice("/page/".length)));
      return;
    }
    if (key.startsWith("/ready/"))
      this.userAgent = request.headers["user-agent"] ?? "";
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      response.end("ok");
      if (key.startsWith("/log/")) {
        const name = key.slice("/log/".length);
        this.logs.set(name, [...(this.logs.get(name) ?? []), body]);
        return;
      }
      const waiter = this.waiting.get(key);
      this.waiting.delete(key);
      if (waiter == null) this.early.set(key, body);
      else waiter.resolve(body);
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.listen(0, "127.0.0.1", resolve);
    });
    const address = this.server.address();
    this.port =
      typeof address === "object" && address != null ? address.port : 0;
  }

  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  takeLog(name: string): Array<string> {
    const entries = this.logs.get(name) ?? [];
    this.logs.delete(name);
    return entries;
  }

  async settled(name: string, quiet = 1500, limit = 10_000): Promise<void> {
    const deadline = Date.now() + limit;
    let seen = -1;
    for (;;) {
      const { length } = this.logs.get(name) ?? [];
      if (length === seen || Date.now() > deadline) return;
      seen = length;
      await delay(quiet);
    }
  }

  logUrl(name: string): string {
    return `http://127.0.0.1:${this.port}/log/${name}`;
  }

  url(name: string): string {
    return `http://127.0.0.1:${this.port}/page/${name}`;
  }

  async wait(key: string, what: string): Promise<string> {
    const early = this.early.get(key);
    if (early != null) {
      this.early.delete(key);
      return early;
    }
    return new Promise<string>((resolve, reject) => {
      this.waiting.set(key, { resolve });
      setTimeout(() => {
        reject(new Error(`${what} timed out after ${TIMEOUT} ms`));
      }, TIMEOUT).unref();
    });
  }

  async snapshot(
    bundle: string,
    key: string,
    action?: IosAction,
  ): Promise<Snapshot & { result?: string }> {
    const response = await this.next();
    const body = this.wait(`/snapshot/${key}`, `the snapshot of ${key}`);
    response.end(JSON.stringify({ bundle, key, action }));
    const parsed = JSON.parse(await body) as Snapshot & {
      error?: string;
      result?: string;
    };
    if (parsed.error != null) throw new Error(parsed.error);
    return parsed;
  }

  async finish(): Promise<void> {
    const response = await this.next();
    response.end("{}");
  }
}

function xctestrun(): string {
  runXcode(
    [
      "-project",
      path.join(tool, "AXSnapshot.xcodeproj"),
      "-scheme",
      "Snapshot",
      "-destination",
      "generic/platform=iOS Simulator",
      "-derivedDataPath",
      path.join(build, "derived"),
      "-quiet",
      ...xcodeCache([root]),
      "build-for-testing",
    ],
    root,
  );
  const products = path.join(build, "derived/Build/Products");
  const file = readdirSync(products).find((name) =>
    name.endsWith(".xctestrun"),
  );
  if (file == null) throw new Error("the snapshot runner didn't build");
  return path.join(products, file);
}

export function simulator(): string {
  const udid = leased(process.env.SN_SIMULATOR_UDID);
  if (udid == null)
    throw new Error(
      "run this inside a device job, as node scripts/device-run.ts run --on <device> -- <command>",
    );
  return udid;
}

export function startRunner(
  udid: string,
  server: SnapshotServer,
): ChildProcess {
  const file = xctestrun();
  return spawn(
    "xcodebuild",
    [
      "test-without-building",
      "-xctestrun",
      file,
      "-derivedDataPath",
      path.join(build, "derived"),
      "-destination",
      `id=${udid}`,
      "-only-testing:Snapshot/SnapshotTests/testSnapshots",
    ],
    {
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        ...process.env,
        TEST_RUNNER_SNAPSHOT_SERVER: `http://127.0.0.1:${server.port}`,
      },
    },
  );
}

export async function stopRunner(
  runner: ChildProcess,
  server: Pick<SnapshotServer, "finish">,
  grace = 60_000,
): Promise<void> {
  const exited = new Promise<void>((resolve) => {
    runner.once("exit", () => {
      resolve();
    });
  });
  await Promise.race([
    server.finish(),
    delay(10_000, undefined, { ref: false }),
  ]);
  await Promise.race([exited, delay(grace, undefined, { ref: false })]);
  runner.kill();
}

export function openSafari(udid: string, url: string): void {
  simctl(["openurl", udid, url]);
}

const ATTRIBUTE = /([\w-]+)="([^"]*)"/g;
const FLAGS = [
  "checkable",
  "checked",
  "clickable",
  "long-clickable",
  "scrollable",
  "focusable",
  "focused",
  "password",
  "selected",
] as const;

function unescape(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&#10;", "\n")
    .replaceAll("&amp;", "&");
}

function camel(name: string): string {
  return name.replaceAll(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
}

function parseAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const matches = source.matchAll(ATTRIBUTE);
  for (const [, name = "", value = ""] of matches)
    attributes.set(name, unescape(value));
  return attributes;
}

function parseNode(attributes: Map<string, string>): Snapshot {
  const bounds = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/
    .exec(attributes.get("bounds") ?? "")
    ?.slice(1)
    .map(Number) ?? [0, 0, 0, 0];
  const [left = 0, top = 0, right = 0, bottom = 0] = bounds;
  const node: Snapshot = {
    type: attributes.get("class") ?? "",
    label: attributes.get("content-desc") ?? "",
    frame: [left, top, right - left, bottom - top],
  };
  const text = attributes.get("text") ?? "";
  if (text !== "") node.value = text;
  const id = attributes.get("resource-id") ?? "";
  if (id !== "") node.identifier = id;
  const hint = attributes.get("hint") ?? "";
  if (hint !== "") node.hint = hint;
  if (attributes.get("enabled") === "false") node.disabled = true;
  for (const flag of FLAGS)
    if (attributes.get(flag) === "true")
      (node as Record<string, unknown>)[camel(flag)] = true;
  return node;
}

function parseDump(xml: string): Snapshot {
  const top: Snapshot = { type: "hierarchy", label: "", frame: [0, 0, 0, 0] };
  const stack: Array<Snapshot> = [top];
  const tags = xml.matchAll(/<node\b([^>]*?)(\/?)>|<\/node>/g);
  for (const match of tags) {
    if (match[0] === "</node>") {
      stack.pop();
      continue;
    }
    const node = parseNode(parseAttributes(match[1] ?? ""));
    const parent = stack.at(-1);
    if (parent != null) (parent.children ??= []).push(node);
    if (match[2] !== "/") stack.push(node);
  }
  return top;
}

type Dump = { top: Snapshot; front: string };

export function frontPackage(xml: string): string {
  return /<node\b[^>]*? package="([^"]*)"/.exec(xml)?.[1] ?? "";
}

function dumpOnce(serial: string): Dump {
  const file = "/data/local/tmp/a11y-snapshot.xml";
  adb(serial, "shell", "rm", "-f", file);
  try {
    adb(serial, "shell", "uiautomator", "dump", file);
    const xml = adb(serial, "shell", "cat", file);
    return { top: parseDump(xml), front: frontPackage(xml) };
  } catch {
    return {
      top: { type: "hierarchy", label: "", frame: [0, 0, 0, 0] },
      front: "",
    };
  }
}

function size({ children = [] }: Snapshot): number {
  let count = 1;
  for (const child of children) count += size(child);
  return count;
}

export function isOwnWindow(
  front: string,
  owner: string,
  dialog?: string,
): boolean {
  return front === owner || (dialog != null && front.endsWith(dialog));
}

type Content = (top: Snapshot, front: string) => Snapshot | null;

export async function dump(
  serial: string,
  content: Content,
  settle = 0,
): Promise<Snapshot> {
  return settledTree(() => dumpOnce(serial), content, settle);
}

export async function settledTree(
  read: () => Dump,
  content: Content,
  settle = 0,
  pause = 1000,
): Promise<Snapshot> {
  let last = "";
  let inFront = "";
  let repeats = 0;
  let best: { top: Snapshot; rows: number } | null = null;
  const deadline = Date.now() + settle;
  const seen: Array<number> = [];
  for (let attempt = 0; attempt < 20 || Date.now() < deadline; attempt++) {
    const { top, front } = read();
    inFront = front;
    const found = content(top, front);
    const count = found == null ? 0 : size(found);
    seen.push(count);
    const entries = found == null ? [] : androidEntries(found);
    const key = entries.join("\n");
    repeats = key === last ? repeats + 1 : 1;
    if (repeats >= 3 && count > 1 && entries.length >= (best?.rows ?? 0))
      best = { top, rows: entries.length };
    if (best != null && Date.now() >= deadline) return best.top;
    last = key;
    await delay(pause);
  }
  throw new Error(
    `the accessibility tree never settled (node counts ${seen.join(", ")}; the window in front belonged to ${inFront === "" ? "no app" : inFront})`,
  );
}

export function idleEvents(serial: string, seconds: number): string {
  const counts = new Map<string, number>();
  const log = adb(
    serial,
    "shell",
    `timeout ${seconds} uiautomator events 2>&1; true`,
  );
  for (const match of log.matchAll(
    /EventType: (\w+);.*?ClassName: ([\w.$]+)/g,
  )) {
    const key = `${match[1] ?? ""} ${match[2] ?? ""}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let total = 0;
  const kinds: Array<string> = [];
  for (const [key, count] of counts) {
    total += count;
    kinds.push(`${count} ${key}`);
  }
  return `${total} events in ${seconds} s${kinds.length === 0 ? "" : ` (${kinds.join(", ")})`}`;
}

export function findNode(
  node: Snapshot,
  isMatch: (node: Snapshot) => boolean,
): Snapshot | null {
  if (isMatch(node)) return node;
  const { children = [] } = node;
  for (const child of children) {
    const found = findNode(child, isMatch);
    if (found != null) return found;
  }
  return null;
}

export async function shownPage(
  name: string,
  first: Snapshot,
  find: (top: Snapshot) => Snapshot | null,
  again: () => Promise<Snapshot>,
  isLoaded: () => boolean,
  limit = 30_000,
): Promise<Snapshot> {
  const deadline = Date.now() + limit;
  let top = first;
  while (find(top) == null) {
    if (Date.now() >= deadline && !isLoaded())
      throw new Error(
        `the browser never loaded the page ${name} within ${limit / 1000} s`,
      );
    if (Date.now() >= deadline)
      throw new InfraError(
        `the browser loaded the page ${name} but never listed it in its accessibility tree within ${limit / 1000} s`,
      );
    await delay(Math.min(1000, limit));
    top = await again();
  }
  return top;
}

export function saveRaw(
  platform: string,
  name: string,
  snapshot: Snapshot,
): void {
  const folder = path.join(raw, platform);
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, `${name}.json`),
    `${JSON.stringify(snapshot, null, 1)}\n`,
  );
}

const TRAITS: Array<[bigint, string]> = [
  [1n, "button"],
  [2n, "link"],
  [4n, "image"],
  [8n, "selected"],
  [16n, "playsSound"],
  [32n, "keyboardKey"],
  [64n, "staticText"],
  [128n, "summary"],
  [256n, "notEnabled"],
  [512n, "updatesFrequently"],
  [1024n, "searchField"],
  [2048n, "startsMedia"],
  [4096n, "adjustable"],
  [8192n, "directInteraction"],
  [16_384n, "pageTurn"],
  [32_768n, "tabBar"],
  [65_536n, "header"],
  [1n << 53n, "toggle"],
];
const CONTEXT_TRAITS = (1n << 17n) | (1n << 33n) | (1n << 37n);
const IOS_CONTAINERS = new Set([
  "other",
  "group",
  "window",
  "application",
  "webView",
  "scrollView",
]);

function traitNames(traits = 0): Array<string> {
  let rest = BigInt(traits) & ~CONTEXT_TRAITS;
  const names: Array<string> = [];
  for (const [bit, name] of TRAITS) {
    if ((rest & bit) === 0n) continue;
    names.push(name);
    rest &= ~bit;
  }
  for (let bit = 0n; rest !== 0n; bit++) {
    if ((rest & (1n << bit)) === 0n) continue;
    names.push(`bit${bit}`);
    rest &= ~(1n << bit);
  }
  return names;
}

function entry(
  type: string,
  label: string,
  parts: Array<string | null | false | undefined>,
): string {
  const rest = parts.filter((part) => part != null && part !== false);
  return [`${type} ${JSON.stringify(label)}`, ...rest].join(" ");
}

function canonical(value: string): string {
  return /^-?\d+(?:\.\d+)?$/.test(value) ? String(Number(value)) : value;
}

export type Listed = {
  line: string;
  frame: Snapshot["frame"];
  isLeaf: boolean;
};

export function iosEntries(top: Snapshot): Array<string> {
  return iosListed(top).map(({ line }) => line);
}

export function iosListed(top: Snapshot): Array<Listed> {
  const out: Array<Listed> = [];
  const visit = (node: Snapshot, parentLabel: string | null): void => {
    const traits = traitNames(node.traits);
    const value = canonical(node.value ?? "");
    const isContainer = IOS_CONTAINERS.has(node.type);
    const isMerged =
      node.type === "staticText" && node.label.trim() === parentLabel?.trim();
    const isShown =
      !isMerged &&
      (!isContainer || node.label !== "" || value !== "" || traits.length > 0);
    const listed = out.length;
    if (isShown)
      out.push({
        frame: node.frame,
        isLeaf: true,
        line: entry(node.type, node.label, [
          value.trim() !== "" &&
            value.trim() !== node.label.trim() &&
            `value=${JSON.stringify(value)}`,
          node.placeholder != null &&
            `placeholder=${JSON.stringify(node.placeholder)}`,
          traits.length > 0 && `[${traits.join(" ")}]`,
          node.disabled === true &&
            !traits.includes("notEnabled") &&
            "disabled",
          node.selected === true && !traits.includes("selected") && "selected",
        ]),
      });
    let label = parentLabel;
    if (isShown) label = node.label === "" ? null : node.label;
    const { children = [] } = node;
    for (const child of children) visit(child, label);
    const own = out[listed];
    if (isShown && own != null) own.isLeaf = out.length === listed + 1;
  };
  visit(top, null);
  return out;
}

const ANDROID_CONTAINERS = new Set([
  "android.view.View",
  "android.view.ViewGroup",
  "android.widget.FrameLayout",
  "android.widget.LinearLayout",
  "android.webkit.WebView",
]);
const ANDROID_FLAGS = [
  "checkable",
  "checked",
  "clickable",
  "longClickable",
  "scrollable",
  "focusable",
  "password",
  "selected",
  "disabled",
] as const;

export function androidEntries(top: Snapshot): Array<string> {
  return androidListed(top).map(({ line }) => line);
}

export function androidListed(top: Snapshot): Array<Listed> {
  const out: Array<Listed> = [];
  const visit = (node: Snapshot, isRoot: boolean): void => {
    const text = node.value ?? "";
    const flags = ANDROID_FLAGS.filter((flag) => node[flag] === true);
    const isShown =
      !isRoot &&
      (!ANDROID_CONTAINERS.has(node.type) ||
        node.label !== "" ||
        text.trim() !== "" ||
        flags.some((flag) => flag !== "focusable" && flag !== "scrollable"));
    const listed = out.length;
    if (isShown)
      out.push({
        frame: node.frame,
        isLeaf: true,
        line: entry(
          node.type.replace(/^android\.(?:widget|view)\./, ""),
          node.label,
          [
            text !== "" && `text=${JSON.stringify(text)}`,
            node.hint != null && `hint=${JSON.stringify(node.hint)}`,
            flags.length > 0 && `[${flags.join(" ")}]`,
          ],
        ),
      });
    const { children = [] } = node;
    for (const child of children) visit(child, false);
    const own = out[listed];
    if (isShown && own != null) own.isLeaf = out.length === listed + 1;
  };
  visit(top, true);
  return out;
}

export function treeDifferences(
  expected: Array<string>,
  actual: Array<string>,
): Array<string> {
  const empty = [
    ...(expected.length === 0 ? ["the reference"] : []),
    ...(actual.length === 0 ? ["the app"] : []),
  ];
  return [
    ...diff(expected, actual),
    ...empty.map((side) => `${side} listed nothing to compare`),
  ];
}

export function diff(
  expected: Array<string>,
  actual: Array<string>,
): Array<string> {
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

export type Reference = {
  browser: string;
  os: string;
  pages: Record<string, Array<string>>;
};

export type FlowReference = {
  browser: string;
  os: string;
  flows: Record<string, Array<string>>;
};

export function flowFile(platform: Platform): string {
  return path.join(
    root,
    "tools/oracle/platform",
    `a11y-flows-${platform}.json`,
  );
}

export function referenceFile(platform: Platform): string {
  return path.join(root, "tools/oracle/platform", `a11y-${platform}.json`);
}

export function iosVersion(udid: string): string {
  const { devices } = JSON.parse(simctl(["list", "devices", "-j"])) as {
    devices: Record<string, Array<{ udid: string }>>;
  };
  for (const [runtime, list] of Object.entries(devices))
    if (list.some((device) => device.udid === udid))
      return (
        /iOS-([\d-]+)$/.exec(runtime)?.[1]?.replaceAll("-", ".") ?? runtime
      );
  return "unknown";
}

export function isAppRunning(listed: string, id: string): boolean {
  return listed.split("\n").some((line) => {
    const [pid = "", , label = ""] = line.split("\t", 3);
    return /^\d+$/.test(pid) && label.startsWith(`UIKitApplication:${id}[`);
  });
}

export function runningDevApp(udid: string, app: string): string {
  const id = devAppId(app, "ios");
  if (!isAppRunning(simctl(["spawn", udid, "launchctl", "list"], 60), id))
    throw new Error(`the dev app ${id} for ${app} isn't running on ${udid}`);
  return id;
}

export { emulator } from "./adb.ts";
