import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, lstatSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import type { silentRecording } from "./test-recording.ts";
import type { recordUpkeep, report } from "./test-schedule.ts";
import type { Kept, Named } from "./test-store.ts";
import { isPlanted } from "./scheduler/plant.ts";
import { folderOf } from "./test-store.ts";

export const INNER = "NATIVIUM_TEST_INNER";
const FD = 3;
const HEADER = 4;

export type Outcome = {
  code: number;
  fullPath: string | null;
  kept: Array<Kept>;
  used: Array<Named>;
  unread: Set<string>;
  upkeep: Omit<Parameters<typeof recordUpkeep>[0], "store">;
  recording: Omit<Parameters<typeof silentRecording>[0], "recorded">;
  summary: Omit<Parameters<typeof report>[0], "count">;
  lines: string;
};

export type Refusal = { refused: string };
export type Message = Outcome | Refusal;

const ENTRY = /^[0-9a-f]{24}\.json$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function encoded(message: Message): string {
  return JSON.stringify(message, (_, value: unknown) => {
    if (value instanceof Map) return { $map: [...value] };
    if (value instanceof Set) return { $set: [...value] };
    return value;
  });
}

function decoded(text: string): unknown {
  return JSON.parse(text, (_, value: unknown) => {
    if (typeof value !== "object" || value == null) return value;
    const tagged = value as { $map?: unknown; $set?: unknown };
    if (Object.keys(value).length !== 1) return value;
    if (Array.isArray(tagged.$map))
      return new Map(tagged.$map as Array<[unknown, unknown]>);
    if (Array.isArray(tagged.$set))
      return new Set(tagged.$set as Array<unknown>);
    return value;
  });
}

export function framed(message: Message): Buffer {
  const body = Buffer.from(encoded(message));
  const header = Buffer.alloc(HEADER);
  header.writeUInt32BE(body.length);
  return Buffer.concat([header, body]);
}

function parsed(bytes: Buffer): Message | null {
  if (bytes.length < HEADER) return null;
  const length = bytes.readUInt32BE(0);
  if (length !== bytes.length - HEADER && !isPlanted("unframed-outcome"))
    return null;
  const text = bytes.subarray(HEADER, HEADER + length).toString();
  let message: Message;
  try {
    message = decoded(text) as Message;
  } catch {
    return null;
  }
  if (encoded(message) !== text && !isPlanted("padded-outcome")) return null;
  return message;
}

function isLink(at: string): boolean {
  return lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink() === true;
}

function isInsideItsFolder(store: string, named: unknown): boolean {
  const file = (named as Partial<Named> | null)?.file;
  const name = (named as Partial<Named> | null)?.name;
  if (typeof file !== "string" || typeof name !== "string") return false;
  const folder = path.resolve(folderOf(store, file));
  const target = path.resolve(folder, name);
  return (
    ENTRY.test(name) &&
    path.dirname(target) === folder &&
    !isLink(path.dirname(folder)) &&
    !isLink(folder) &&
    !isLink(target)
  );
}

function isSound(store: string, outcome: Outcome): boolean {
  const { kept, used, upkeep } = outcome as Partial<Outcome>;
  return (
    Array.isArray(kept) &&
    Array.isArray(used) &&
    kept.every(
      (entry) =>
        isInsideItsFolder(store, entry) &&
        typeof (entry as Partial<Kept>).text === "string",
    ) &&
    used.every((entry) => isInsideItsFolder(store, entry)) &&
    upkeep != null &&
    typeof upkeep.at === "string" &&
    MOMENT.test(upkeep.at) &&
    upkeep.walls instanceof Map &&
    upkeep.audited instanceof Set &&
    upkeep.disagreements instanceof Map
  );
}

export function sendOutcome(message: Message): void {
  writeFileSync(FD, framed(message));
}

export function closeChannel(): void {
  closeSync(FD);
}

export function accepted(
  code: number,
  bytes: Buffer,
  store: string,
): Message | null {
  if (code !== 0 && isPlanted("only-green-outcomes")) return null;
  const message = parsed(bytes);
  if (message == null || typeof message !== "object") return null;
  if ("refused" in message)
    return typeof message.refused === "string" ? message : null;
  if (!isSound(store, message) && !isPlanted("unchecked-names")) return null;
  return message.code === code || isPlanted("unmatched-outcome")
    ? message
    : null;
}

export async function runInner(
  command: string,
  args: Array<string>,
  env: NodeJS.ProcessEnv,
  store: string,
): Promise<{ code: number; outcome: Message | null }> {
  const child = spawn(command, args, {
    stdio: ["inherit", "inherit", "inherit", "pipe"],
    env,
  });
  for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const)
    process.on(signal, () => child.kill(signal));
  const chunks: Array<Buffer> = [];
  child.stdio[FD]?.on("data", (chunk: Buffer) => {
    chunks.push(chunk);
  });
  const closed = new Promise((resolve) => {
    child.once("close", resolve);
  });
  const [exit, signal] = (await once(child, "exit")) as [
    number | null,
    NodeJS.Signals | null,
  ];
  await Promise.race([closed, delay(5000, null, { ref: false })]);
  const code =
    exit ?? 128 + (signal == null ? 0 : os.constants.signals[signal]);
  return { code, outcome: accepted(code, Buffer.concat(chunks), store) };
}
