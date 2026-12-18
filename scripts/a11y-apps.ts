import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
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

export function appUrl(flow: AppFlow, port: number): string {
  return `http://localhost:${port}${flow.path ?? "/"}`;
}

export async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const bound = probe.address();
  probe.close();
  return typeof bound === "object" && bound != null ? bound.port : 0;
}

export function serveApp(
  flow: AppFlow,
  port: number,
  launch: Array<string> = [],
): ChildProcess {
  return spawn(
    process.execPath,
    [cli, "dev", ...launch, "--port", String(port)],
    {
      cwd: path.join(root, flow.app),
      env: { ...process.env, ...flow.env },
      stdio: ["ignore", "inherit", "inherit"],
      detached: true,
    },
  );
}

export async function waitForApp(
  server: ChildProcess,
  url: string,
): Promise<void> {
  const deadline = Date.now() + 300_000;
  for (;;) {
    if (server.exitCode != null) throw new Error("the dev server exited");
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) return;
    } catch {}
    if (Date.now() > deadline) throw new Error(`${url} never answered`);
    await delay(1000);
  }
}

export function stopApp(server: ChildProcess): void {
  try {
    if (server.pid != null) process.kill(-server.pid);
  } catch {}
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
