import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import type { A11yStep, AppFlow } from "#oracle/a11y-pages";
import type {
  FlowReference,
  Platform,
  Snapshot,
  SnapshotServer,
} from "./a11y-snapshot.ts";
import { stepLabel } from "./a11y-actions.ts";
import { cli, findNode, iosEntries, root, saveRaw } from "./a11y-snapshot.ts";
import { LOCAL_URL } from "./device.ts";
import { signalGroup } from "./process-group.ts";

export function appFlowFile(platform: Platform): string {
  return path.join(root, "tools/oracle/platform", `a11y-apps-${platform}.json`);
}

export function readAppFlows(platform: Platform): FlowReference | null {
  const file = appFlowFile(platform);
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as FlowReference)
    : null;
}

export function writeAppFlows(
  platform: Platform,
  reference: FlowReference,
): void {
  const kept = readAppFlows(platform)?.flows ?? {};
  writeFileSync(
    appFlowFile(platform),
    `${JSON.stringify({ ...reference, flows: { ...kept, ...reference.flows } }, null, 2)}\n`,
  );
}

export async function appTitle(url: string): Promise<string> {
  const response = await fetch(url);
  const html = await response.text();
  return /<title>([^<]*)<\/title>/.exec(html)?.[1]?.trim() ?? "";
}

function isWebArea(node: Snapshot): boolean {
  return (BigInt(node.traits ?? 0) & (1n << 17n)) !== 0n;
}

export function safariRoot(title: string): (node: Snapshot) => boolean {
  return (node) =>
    title === ""
      ? isWebArea(node)
      : node.type === "other" && node.label === title;
}

export async function serveApp(
  flow: AppFlow,
): Promise<{ server: ChildProcess; url: string; port: number }> {
  const server = spawn(process.execPath, [cli, "dev", "--port", "0"], {
    cwd: path.join(root, flow.app),
    env: { ...process.env, ...flow.env },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  let output = "";
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (chunk: Uint8Array) => {
      output += String(chunk);
      process.stderr.write(chunk);
    });
  const deadline = Date.now() + 300_000;
  for (;;) {
    if (server.exitCode != null) throw new Error("the dev server exited");
    const port = Number(LOCAL_URL.exec(output)?.[2] ?? 0);
    const url = `http://localhost:${port}${flow.path ?? "/"}`;
    if (port !== 0)
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(10_000),
        });
        if (response.ok) return { server, url, port };
      } catch {}
    if (Date.now() > deadline) {
      stopApp(server);
      throw new Error(`${flow.app}'s dev server never answered`);
    }
    await delay(1000);
  }
}

export function stopApp(server: ChildProcess): void {
  signalGroup(server, "SIGTERM");
}

export function masked(flow: AppFlow, lines: Array<string>): Array<string> {
  const { mask } = flow;
  return mask == null ? lines : lines.map((line) => line.replaceAll(mask, "#"));
}

function startingAt(
  rows: Array<string>,
  find: string | undefined,
): Array<string> {
  if (find == null) return rows;
  const start = rows.findIndex((row) =>
    row
      .slice(row.indexOf(" ") + 1)
      .startsWith(JSON.stringify(find).slice(0, -1)),
  );
  return start === -1 ? [] : rows.slice(start);
}

async function iosStep(
  server: SnapshotServer,
  bundle: string,
  key: string,
  step: A11yStep,
  isRoot: (node: Snapshot) => boolean,
): Promise<Array<string>> {
  if (step.action === "wait") {
    await delay(typeof step.arg === "number" ? step.arg : 1000);
    return ["ok"];
  }
  if (step.action === "read") {
    const top = await server.snapshot(bundle, key);
    saveRaw(`apps-${bundle}`, key, top);
    const limit = typeof step.arg === "number" ? step.arg : 100;
    return startingAt(iosContent(top, isRoot), step.find)
      .slice(0, limit)
      .map((row) => `  > ${row}`);
  }
  const top = await server.snapshot(bundle, key, {
    op: step.action,
    find: step.find ?? "",
    until: step.until ?? "",
    ...(typeof step.arg === "string" && { text: step.arg }),
    web: bundle === "com.apple.mobilesafari",
  });
  return [top.result ?? "no result"];
}

export async function runIosAppFlow(
  server: SnapshotServer,
  bundle: string,
  name: string,
  flow: AppFlow,
  isRoot: (node: Snapshot) => boolean,
): Promise<Array<string>> {
  const lines: Array<string> = [];
  let index = 0;
  for (const step of flow.steps) {
    const repeat = Math.max(1, step.repeat ?? 1);
    for (let count = 0; count < repeat; count++) {
      const head = `${stepLabel(step)}${repeat > 1 ? ` #${count + 1}` : ""}:`;
      const result = await iosStep(
        server,
        bundle,
        `${name}-${index++}`,
        step,
        isRoot,
      );
      if (step.action === "read") lines.push(head, ...result);
      else lines.push(`${head} ${result.join(" ")}`);
    }
  }
  return masked(flow, lines);
}

export function iosContent(
  top: Snapshot,
  isRoot: (node: Snapshot) => boolean,
): Array<string> {
  const found =
    findNode(top, isRoot) ??
    findNode(
      top,
      (node) => isWebArea(node) && node.type === "other" && node.label !== "",
    );
  if (found == null) return [];
  return (found.children ?? []).flatMap((child) => iosEntries(child));
}

function segments(lines: Array<string>): Array<Array<string>> {
  const found: Array<Array<string>> = [];
  for (const line of lines)
    if (line.startsWith("  ") && found.length > 0) found.at(-1)?.push(line);
    else found.push([line]);
  return found;
}

function aligned(
  reference: Array<string>,
  actual: Array<string>,
): [Array<string>, Array<string>] {
  const limit = Number(/^read (\d+)/.exec(reference[0] ?? "")?.[1]);
  const [header = "", ...wanted] = reference;
  const [, ...got] = actual;
  if (header !== actual[0] || wanted.length !== limit || got.length !== limit)
    return [reference, actual];
  const end = got.lastIndexOf(wanted.at(-1) ?? "");
  if (end !== -1) return [reference, [header, ...got.slice(0, end + 1)]];
  const start = wanted.lastIndexOf(got.at(-1) ?? "");
  return [
    start === -1 ? reference : [header, ...wanted.slice(0, start + 1)],
    actual,
  ];
}

export function alignReads(
  reference: Array<string>,
  actual: Array<string>,
): [Array<string>, Array<string>] {
  const wanted = segments(reference);
  const got = segments(actual);
  if (wanted.length !== got.length) return [reference, actual];
  const left: Array<string> = [];
  const right: Array<string> = [];
  for (const [index, segment] of wanted.entries()) {
    const [one, two] = aligned(segment, got[index] ?? []);
    left.push(...one);
    right.push(...two);
  }
  return [left, right];
}
