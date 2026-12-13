import type { AXNode, ReaderTree, Rect } from "@nativium/core/internal/a11y";
import type { Controller, Device, Log } from "@nativium/core/internal/dev";
import { readerMismatches } from "@nativium/core/internal/a11y";
import { Buffer } from "node:buffer";
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { client, screen } from "./devices.ts";

type Tree = {
  tag: string;
  class?: string;
  rect?: Rect;
  children?: Array<Tree>;
};
type Check = { name: string; prefs: Array<string>; resizes?: boolean };

const CHECKS: Array<Check> = [
  { name: "light", prefs: ["dark=false"] },
  { name: "dark", prefs: ["dark=true"] },
  { name: "largest-text", prefs: ["dark=false", "font-scale=2"] },
  { name: "tablet", prefs: ["width=820", "height=1180"], resizes: true },
];
const RESET = ["dark=false", "font-scale=1"];

function handle(device: Device): string {
  return device.id ?? device.name;
}
const PHONE = ["width=390", "height=844"];
const CONTROLS = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "checkbox",
  "radio",
  "switch",
  "combobox",
  "listbox",
  "slider",
  "spinbutton",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "treeitem",
]);

function* walk<T extends { children?: Array<T> }>(node: T): Generator<T> {
  yield node;
  const children = node.children ?? [];
  for (const child of children) yield* walk(child);
}

function unnamed(root: AXNode | null): Array<string> {
  const problems: Array<string> = [];
  if (root == null) return problems;
  for (const node of walk(root)) {
    if (!CONTROLS.has(node.role) || (node.name ?? "") !== "") continue;
    const at =
      node.rect == null
        ? ""
        : ` at ${Math.round(node.rect.x)},${Math.round(node.rect.y)}`;
    problems.push(`${node.role}${at} has no accessible name`);
  }
  return problems;
}

function describe(node: Tree): string {
  return `<${node.tag}${node.class == null ? "" : ` class="${node.class}"`}>`;
}

function overflows(tree: Tree): Array<string> {
  const problems: Array<string> = [];
  const width = tree.rect?.width ?? Infinity;
  for (const node of walk(tree)) {
    const rect = node.rect;
    if (
      rect != null &&
      rect.width > 0 &&
      (rect.x < -0.5 || rect.x + rect.width > width + 0.5)
    )
      problems.push(
        `${describe(node)} overflows the viewport (${Math.round(rect.x)}..${Math.round(rect.x + rect.width)} of ${Math.round(width)})`,
      );
  }
  return problems;
}

async function accessibility(
  controller: Controller,
  device: Device,
): Promise<AXNode | null> {
  try {
    return (await controller.drive("a11y", [], handle(device))) as AXNode;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stdout.write(
      `${device.name}: skipped the accessible name check: ${reason}\n`,
    );
    return null;
  }
}

async function reader(
  controller: Controller,
  device: Device,
): Promise<ReaderTree | null> {
  try {
    return (await controller.drive("reader", [], handle(device))) as ReaderTree;
  } catch {
    return null;
  }
}

const exec = promisify(execFile);

async function capture(command: string, args: Array<string>): Promise<Buffer> {
  const { stdout } = await exec(command, args, {
    encoding: "buffer",
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

async function text(command: string, args: Array<string>): Promise<string> {
  const { stdout } = await exec(command, args);
  return stdout;
}

export async function screenshot(
  controller: Controller,
  target: string | undefined,
  args: Array<string> = [],
): Promise<Buffer> {
  const native =
    args.length > 0
      ? null
      : await screen(target, await controller.devices(), text, capture);
  if (native != null) return native;
  const shot = (await controller.drive("screenshot", args, target)) as {
    png: string;
  };
  return Buffer.from(shot.png, "base64");
}

async function inspect(
  controller: Controller,
  device: Device,
): Promise<Array<string>> {
  const tree = (await controller.drive("tree", [], handle(device))) as Tree;
  const overflowing = device.platform === "headless" ? [] : overflows(tree);
  const a11y = await accessibility(controller, device);
  if (a11y == null) return overflowing;
  const platform = await reader(controller, device);
  const mismatches = platform == null ? [] : readerMismatches(a11y, platform);
  return [...unnamed(a11y), ...overflowing, ...mismatches];
}

async function verifyDevice(
  controller: Controller,
  device: Device,
  out: string,
): Promise<Array<string>> {
  const problems: Array<string> = [];
  const canResize = ["web", "headless"].includes(device.platform);
  for (const check of CHECKS) {
    if (!canResize && check.resizes === true) continue;
    await controller.drive(
      "prefer",
      [...RESET, ...(canResize ? PHONE : []), ...check.prefs],
      handle(device),
    );
    const found = await inspect(controller, device);
    for (const problem of found)
      problems.push(`${device.name} ${check.name}: ${problem}`);
    try {
      const png = await screenshot(controller, handle(device));
      writeFileSync(
        path.join(
          out,
          `${device.name.replaceAll(/[^\w.-]/g, "_")}-${check.name}.png`,
        ),
        png,
      );
    } catch {}
  }
  await controller.drive(
    "prefer",
    [...RESET, ...(canResize ? PHONE : [])],
    handle(device),
  );
  const logs = (await controller.drive(
    "logs",
    ["500"],
    handle(device),
  )) as Array<Log>;
  for (const log of logs) {
    if (log.level === "error")
      problems.push(
        `${device.name}: logged an error: ${log.text.split("\n", 1)[0] ?? ""}`,
      );
  }
  return problems;
}

export async function verify(
  controller: Controller,
  root: string,
  targets: Array<string> = [],
  apps: Array<string> = [],
): Promise<number> {
  const connected = await controller.devices();
  if (connected.length === 0) throw new Error("no device is connected");
  for (const target of targets)
    if (
      connected.every(
        (device) => !(device.name === target || device.platform === target),
      )
    )
      throw new Error(
        `no connected device matches ${target}; connected: ${connected.map((device) => `${device.name} (${device.platform})`).join(", ")}`,
      );
  const matching = connected.filter(
    (device) =>
      targets.length === 0 ||
      targets.includes(device.name) ||
      targets.includes(device.platform),
  );
  const chosen = new Set(
    matching.map((device) => client(matching, device.name, apps)),
  );
  const devices = matching.filter(
    (device) => chosen.has(device.id) || chosen.has(device.name),
  );
  const out = path.join(root, ".nativium", "verify");
  mkdirSync(out, { recursive: true });
  const problems: Array<string> = [];
  for (const device of devices)
    problems.push(...(await verifyDevice(controller, device, out)));
  for (const problem of problems) process.stdout.write(`${problem}\n`);
  process.stdout.write(
    `verify: ${problems.length} problem${problems.length === 1 ? "" : "s"} on ${devices.map((device) => device.name).join(", ")}; screenshots in ${out}\n`,
  );
  return problems.length;
}
