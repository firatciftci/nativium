import { spawn } from "cross-spawn";
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { diskFullMessage, fullPathIn } from "./disk-full.ts";

type Step = {
  name: string;
  command: string;
  args: Array<string>;
  limit?: number;
  summary?: (output: string) => string;
};

const RED = 3;
const INFRA = 75;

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

function infrastructureOf(
  name: string,
  code: number,
  output: string,
): string | null {
  if (code === INFRA)
    return (
      output.match(/infrastructure failure: .*/g)?.at(-1) ??
      `infrastructure failure: ${name} exited ${INFRA}`
    );
  const full = name === "vitest" ? null : fullPathIn(output);
  return full == null ? null : diskFullMessage(full);
}

async function didPass({
  name,
  command,
  args,
  limit = 120,
  summary,
}: Step): Promise<boolean> {
  const started = performance.now();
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
  const code = await new Promise<number>((resolve) => {
    child.on("close", (exit) => resolve(exit ?? 1));
  });
  clearTimeout(timer);
  if (pid != null) {
    stop(pid);
    running.delete(pid);
  }
  const output = Buffer.concat(chunks).toString("utf8");
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  const details = timing.isOverdue
    ? `: stopped at its ${limit} s limit`
    : code === 0 && summary != null
      ? `: ${summary(output)}`
      : "";
  process.stdout.write(
    `${code === 0 ? "ok" : "FAIL"} ${name} ${seconds} s${details}\n`,
  );
  if (code !== 0) {
    failures.push(`--- ${name}\n${output}`);
    const infra = infrastructureOf(name, code, output);
    if (infra == null) reds.push(name);
    else infrastructure.push(`${name}: ${infra}`);
  }
  return code === 0;
}

async function didPassInOrder(steps: Array<Step>): Promise<boolean> {
  for (const step of steps) if (!(await didPass(step))) return false;
  return true;
}

function vitestSummary(output: string): string {
  return Array.from(
    output.matchAll(
      /^ *(?:(Test Files|Tests) +(\d.*)|(test cache:|slowest:|rerun because:|skipped file:) (\S.*))$/gm,
    ),
    ([, label, counts, other, rest]) => `${label ?? other} ${counts ?? rest}`,
  ).join(", ");
}

function cargoSummary(output: string): string {
  const totals = [0, 0, 0];
  for (const match of output.matchAll(
    /test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/g,
  ))
    for (const index of [0, 1, 2])
      totals[index] = (totals[index] ?? 0) + Number(match[index + 1]);
  const [passed, failed, ignored] = totals;
  return `${passed} passed, ${failed} failed, ${ignored} ignored`;
}

const scratch = mkdtempSync(path.join(os.tmpdir(), "nativium-generated-"));
const generated = path.join(scratch, "nativium.h");
const generatedCrypto = path.join(scratch, "nativium_crypto.h");
const schema = path.join(scratch, "schema.json");
const started = performance.now();
const isMacPart = process.env.NATIVIUM_FAST_PART === "mac";
const hasToolchain = await didPass({
  name: "toolchain",
  command: "rustc",
  args: ["-V"],
  limit: 900,
  summary: (output) => output.trim(),
});
const results = hasToolchain
  ? await Promise.all([
      (async () => {
        if (isMacPart) return true;
        const steps = await Promise.all([
          didPassInOrder([
            {
              name: "header",
              command: "cbindgen",
              args: [
                "--config",
                "crates/core/cbindgen.toml",
                "--crate",
                "nativium-core",
                "--output",
                generated,
                "crates/core",
              ],
            },
            {
              name: "header matches",
              command: "git",
              args: [
                "diff",
                "--no-index",
                "--exit-code",
                "crates/core/include/nativium.h",
                generated,
              ],
            },
            {
              name: "crypto header",
              command: "cbindgen",
              args: [
                "--config",
                "crates/crypto/cbindgen.toml",
                "--crate",
                "nativium-crypto",
                "--output",
                generatedCrypto,
                "crates/crypto",
              ],
            },
            {
              name: "crypto header matches",
              command: "git",
              args: [
                "diff",
                "--no-index",
                "--exit-code",
                "crates/core/include/nativium_crypto.h",
                generatedCrypto,
              ],
            },
          ]),
          didPassInOrder([
            {
              name: "schema",
              command: "node",
              args: ["scripts/schema.ts", schema],
            },
            {
              name: "schema matches",
              command: "git",
              args: [
                "diff",
                "--no-index",
                "--exit-code",
                "packages/vite/schema.json",
                schema,
              ],
            },
          ]),
          didPass({
            name: "exclusions",
            command: "node",
            args: ["scripts/exclusions.ts"],
            summary: (output) => output.trim(),
          }),
          didPass({
            name: "entry points",
            command: "node",
            args: ["scripts/entry-points.ts"],
          }),
          didPass({
            name: "gl glue",
            command: "node",
            args: ["scripts/gpu/generate-gl.ts", "--check"],
            limit: 300,
          }),
        ]);
        return steps.every(Boolean);
      })(),
      (async () => {
        const isReady = await didPassInOrder([
          {
            name: "build:node",
            command: "node",
            args: ["scripts/build-node.ts"],
            limit: 900,
          },
          {
            name: "kit sync",
            command: "pnpm",
            args: ["--filter", "kit", "exec", "svelte-kit", "sync"],
          },
          {
            name: "wpt checkouts",
            command: "node",
            args: ["scripts/wpt.ts"],
            limit: 600,
          },
        ]);
        const done = await Promise.all([
          isReady &&
            (isMacPart ||
              didPass({
                name: "check",
                command: "pnpm",
                args: ["run", "check"],
                limit: 600,
              })),
          isReady &&
            didPass({
              name: "vitest",
              command: "node",
              args: ["scripts/test-cache.ts"],
              limit: 900,
              summary: vitestSummary,
            }),
          isMacPart ||
            didPassInOrder([
              {
                name: "clippy",
                command: "cargo",
                args: [
                  "clippy",
                  "--workspace",
                  "--all-targets",
                  "--",
                  "-D",
                  "warnings",
                ],
                limit: 900,
              },
              {
                name: "cargo test",
                command: "cargo",
                args: ["test", "--workspace", "--all-targets"],
                limit: 900,
                summary: cargoSummary,
              },
            ]),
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
