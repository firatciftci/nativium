import type { ParseArgsConfig } from "node:util";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { isPlanted } from "./plant.ts";

export { INHERITED_PLANT, isPlanted, PLANT_SEEN } from "./plant.ts";

export const INFRASTRUCTURE = 75;
export const CANCELED = 125;

export function strictArgs<T extends ParseArgsConfig>(
  config: T,
  command: string,
  rest = "",
): ReturnType<typeof parseArgs<T>> | null {
  try {
    return parseArgs(config);
  } catch (error) {
    if (!(error instanceof TypeError) || !("code" in error)) throw error;
    const options = Object.entries(config.options ?? {}).map(
      ([name, { type }]) =>
        type === "boolean" ? `[--${name}]` : `[--${name} <value>]`,
    );
    const usage = [command, ...options, rest].filter(Boolean).join(" ");
    process.stderr.write(`${error.message}\nusage: ${usage}\n`);
    return null;
  }
}

export function usageExit(): number {
  return isPlanted("lenient-args") ? 0 : 2;
}
export const scale = Number(process.env.NATIVIUM_SCHEDULER_SCALE ?? 1);
export const seconds = (count: number): number => count * 1000 * scale;
export type IoTimeout = number & { readonly io: unique symbol };
export const ioTimeout = (ms: number, held = 0): IoTimeout =>
  (held + (isPlanted("scaled-io") ? ms * scale : ms)) as IoTimeout;
export const HEARTBEAT = seconds(10);
export const FENCE_BOUND = seconds(600);
export const OUTAGE = seconds(600);
export const WORKER_TTL = seconds(120);
export const CLIENT_HEARTBEAT = seconds(5);
export const CLIENT_TTL = seconds(30);
export const AGING = seconds(300);
export const REPORT_EVERY = seconds(30);
export const LIMIT_GRACE = seconds(60);
export const GATE_CREDENTIAL = path.join(
  os.homedir(),
  ".config",
  "nativium",
  "scheduler-gate",
);
export const SETTINGS = path.join(
  os.homedir(),
  ".config",
  "nativium",
  "scheduler.json",
);

export const TAIL = 64;

export function digestOf(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function refuseLiveLedger(state: string): void {
  const marker = [
    "NATIVIUM_SCHEDULER_TEST_RUN",
    "NATIVIUM_TEST_RUN",
    "VITEST",
  ].find((name) => process.env[name] != null);
  if (marker == null || isPlanted("live-ledger-in-tests")) return;
  const target = path.resolve(state);
  const live = [
    path.join(os.userInfo().homedir, ".cache", "nativium", "scheduler"),
    process.env.NATIVIUM_TEST_LIVE_LEDGER,
  ];
  if (live.some((dir) => dir != null && path.resolve(dir) === target))
    throw new Error(
      `a test process (${marker} is set) never opens the deployed scheduler's ledger in ${target}; a test runs its own coordinator on a state folder under its temporary folder`,
    );
}

export function logLine(text: string): void {
  console.warn(
    isPlanted("unstamped-log") ? text : `${new Date().toISOString()} ${text}`,
  );
}

export function settings(): { url: string; token: string } {
  const { NATIVIUM_SCHEDULER_URL: url, NATIVIUM_SCHEDULER_TOKEN: token } =
    process.env;
  if (url != null && token != null) return { url, token };
  if (
    process.env.NATIVIUM_SCHEDULER_TEST_RUN != null &&
    !isPlanted("test-reads-settings")
  )
    throw new Error(
      `a scheduler test run names its own coordinator in NATIVIUM_SCHEDULER_URL and NATIVIUM_SCHEDULER_TOKEN, and never reads ${SETTINGS}, which points at the deployed scheduler`,
    );
  try {
    return JSON.parse(readFileSync(SETTINGS, "utf8")) as {
      url: string;
      token: string;
    };
  } catch {
    throw new Error(
      `infrastructure failure: no scheduler settings in ${SETTINGS}; install them with node scripts/scheduler/install.ts`,
    );
  }
}

export async function call(
  route: string,
  init: {
    method?: string;
    body?: unknown;
    timeout: IoTimeout;
    cancel?: AbortSignal | null;
  },
): Promise<Response> {
  const { url, token } = settings();
  const isRaw = init.body instanceof Uint8Array;
  let body: BodyInit | null = null;
  if (isRaw) body = init.body as Uint8Array<ArrayBuffer>;
  else if (init.body != null) body = JSON.stringify(init.body);
  return fetch(new URL(route, url), {
    method: init.method ?? (init.body == null ? "GET" : "POST"),
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": isRaw ? "application/octet-stream" : "application/json",
    },
    body,
    signal: AbortSignal.any([
      AbortSignal.timeout(init.timeout),
      ...(init.cancel == null ? [] : [init.cancel]),
    ]),
  });
}

const TRANSIENT = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "UND_ERR_SOCKET",
  "UND_ERR_CLOSED",
]);

function isTransient(error: unknown): boolean {
  const cause = (error as { cause?: { code?: unknown } }).cause;
  return error instanceof TypeError && TRANSIENT.has(String(cause?.code));
}

export async function retried(
  route: string,
  init: { method?: string; body?: unknown; timeout: IoTimeout },
): Promise<Response> {
  const until = Date.now() + init.timeout;
  for (let pause = 100; ; pause = Math.min(2 * pause, 2000)) {
    try {
      return await call(route, {
        ...init,
        timeout: ioTimeout(Math.max(1, until - Date.now())),
      });
    } catch (error) {
      if (
        isPlanted("no-io-retry") ||
        !isTransient(error) ||
        Date.now() + pause >= until
      )
        throw error;
      await delay(pause);
    }
  }
}

export function heavyCapacity(): number {
  return Number(
    process.env.SN_HEAVY_MEMORY ?? Math.floor(os.totalmem() / 2 / 2 ** 20),
  );
}

export function quote(text: string): string {
  return `'${text.replaceAll("'", String.raw`'\''`)}'`;
}

export function writeWhole(file: string, text: string): void {
  if (isPlanted("torn-local-write")) {
    writeFileSync(file, text);
    return;
  }
  writeFileSync(`${file}.next`, text);
  renameSync(`${file}.next`, file);
}
