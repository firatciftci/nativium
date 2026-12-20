import { spawn } from "cross-spawn";
import { Buffer } from "node:buffer";
import { appendFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import type { Step } from "./fast-steps.ts";
import {
  BUILD_NODE,
  CARGO_TEST,
  CHECK,
  CLIPPY,
  cryptoHeader,
  didTestThenCover,
  ENTRY_POINTS,
  EXCLUSIONS,
  GL_GLUE,
  header,
  HERMES_INSTALL,
  KIT_SYNC,
  matches,
  NODE,
  RUST,
  schema,
  WPT_CHECKOUTS,
} from "./fast-steps.ts";
import { INFRA, infrastructureOf, killedBy } from "./step-outcome.ts";

const RED = 3;

const failures: Array<string> = [];
const reds: Array<string> = [];
const infrastructure: Array<string> = [];
const running = new Set<number>();

function stop(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {}
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => {
    for (const pid of running) stop(pid);
    process.exit(1);
  });

function detailsOf({
  limit,
  killer,
  summary,
}: {
  limit: number | null;
  killer: string | null;
  summary: string | undefined;
}): string {
  if (limit != null) return `: stopped at its ${limit} s limit`;
  if (killer != null) return `: killed by ${killer}`;
  return summary == null ? "" : `: ${summary}`;
}

function report(line: string): void {
  const file = process.env.NATIVIUM_JOB_REPORT;
  if (file != null) appendFileSync(file, `${line}\n`);
}

async function didPass({
  name,
  command,
  args,
  limit = 120,
  summary,
}: Step): Promise<boolean> {
  const started = performance.now();
  report(`step=${name}`);
  const chunks: Array<Buffer> = [];
  const child = spawn(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
  const { pid } = child;
  if (pid != null) running.add(pid);
  const timing = { isOverdue: false };
  const timer = setTimeout(() => {
    timing.isOverdue = true;
    if (pid != null) stop(pid);
  }, limit * 1000);
  const { code, signal } = await new Promise<{
    code: number;
    signal: string | null;
  }>((resolve) => {
    child.on("close", (exit, killer) =>
      resolve({ code: exit ?? 1, signal: killer }),
    );
  });
  clearTimeout(timer);
  report(`done=${name}`);
  if (pid != null) {
    stop(pid);
    running.delete(pid);
  }
  const output = Buffer.concat(chunks).toString("utf8");
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  const killer = timing.isOverdue ? null : killedBy(code, signal);
  const details = detailsOf({
    limit: timing.isOverdue ? limit : null,
    killer,
    summary: code === 0 ? summary?.(output) : undefined,
  });
  process.stdout.write(
    `${code === 0 ? "ok" : "FAIL"} ${name} ${seconds} s${details}\n`,
  );
  if (code !== 0) {
    failures.push(`--- ${name}\n${output}`);
    const infra = infrastructureOf({ name, code, signal: killer, output });
    if (infra == null) reds.push(name);
    else infrastructure.push(`${name}: ${infra}`);
  }
  return code === 0;
}

async function didPassInOrder(steps: Array<Step>): Promise<boolean> {
  for (const step of steps) if (!(await didPass(step))) return false;
  return true;
}

const scratch = mkdtempSync(path.join(os.tmpdir(), "nativium-generated-"));
const generated = path.join(scratch, "nativium.h");
const generatedCrypto = path.join(scratch, "nativium_crypto.h");
const generatedSchema = path.join(scratch, "schema.json");
const started = performance.now();
const isMacPart = process.env.NATIVIUM_FAST_PART === "mac";
const hasToolchain = await didPassInOrder([NODE, RUST]);
const results = hasToolchain
  ? await Promise.all([
      (async () => {
        if (isMacPart) return true;
        const steps = await Promise.all([
          didPassInOrder([
            header(generated),
            matches(
              "header matches",
              "crates/core/include/nativium.h",
              generated,
            ),
            cryptoHeader(generatedCrypto),
            matches(
              "crypto header matches",
              "crates/core/include/nativium_crypto.h",
              generatedCrypto,
            ),
          ]),
          didPassInOrder([
            schema(generatedSchema),
            matches(
              "schema matches",
              "packages/vite/schema.json",
              generatedSchema,
            ),
          ]),
          didPass(EXCLUSIONS),
          didPass(ENTRY_POINTS),
          didPass(GL_GLUE),
        ]);
        return steps.every(Boolean);
      })(),
      (async () => {
        const isReady = await didPassInOrder([
          BUILD_NODE,
          KIT_SYNC,
          WPT_CHECKOUTS,
          HERMES_INSTALL,
        ]);
        const done = await Promise.all([
          isReady && (isMacPart || didPass(CHECK)),
          isReady &&
            didTestThenCover(didPass, () =>
              existsSync(
                path.join(
                  import.meta.dirname,
                  "..",
                  ".nativium/test-cache/reads.json",
                ),
              ),
            ),
          isMacPart || didPassInOrder([CLIPPY, CARGO_TEST]),
        ]);
        return done.every(Boolean);
      })(),
    ])
  : [];
rmSync(scratch, { recursive: true, force: true });
for (const failure of failures) process.stdout.write(`${failure}\n`);
for (const line of infrastructure) process.stdout.write(`${line}\n`);
process.stdout.write(
  `fast ${((performance.now() - started) / 1000).toFixed(1)} s\n`,
);
process.exitCode =
  hasToolchain && results.every(Boolean)
    ? 0
    : reds.length === 0 && infrastructure.length > 0
      ? INFRA
      : RED;
