import { spawn } from "cross-spawn";
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

type Step = {
  name: string;
  command: string;
  args: Array<string>;
  limit?: number;
  summary?: (output: string) => string;
};

const failures: Array<string> = [];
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
  if (code !== 0) failures.push(`--- ${name}\n${output}`);
  return code === 0;
}

async function didPassInOrder(steps: Array<Step>): Promise<boolean> {
  for (const step of steps) if (!(await didPass(step))) return false;
  return true;
}

function vitestSummary(output: string): string {
  return Array.from(
    output.matchAll(/^ *(Test Files|Tests|test cache:) +(\S.*)$/gm),
    ([, label, counts]) => `${label} ${counts}`,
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
const results = await Promise.all([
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
        name: "gl glue",
        command: "node",
        args: ["scripts/gpu/generate-gl.ts", "--check"],
        limit: 300,
      }),
      didPassInOrder([
        { name: "specs", command: "node", args: ["scripts/specs.ts", scratch] },
        ...[
          "hosts/ios/Sources/Nativium/Specs",
          "hosts/ios/Sources/NativiumAppleSignIn/Specs",
          "hosts/ios/Sources/NativiumCapture/Specs",
          "hosts/ios/Sources/NativiumContacts/Specs",
          "hosts/ios/Sources/NativiumCredentials/Specs",
          "hosts/ios/Sources/NativiumGeolocation/Specs",
          "hosts/ios/Sources/NativiumPurchases/Specs",
          "hosts/ios/Sources/NativiumReview/Specs",
          "hosts/ios/Sources/NativiumSpeech/Specs",
          "hosts/android/src/main/kotlin/dev/nativium/specs",
        ].map((folder) => ({
          name: `specs match in ${folder.split("/", 2)[1] ?? folder}`,
          command: "git",
          args: [
            "diff",
            "--no-index",
            "--exit-code",
            folder,
            path.join(scratch, folder),
          ],
        })),
      ]),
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
]);
rmSync(scratch, { recursive: true, force: true });
for (const failure of failures) process.stderr.write(`${failure}\n`);
process.stdout.write(
  `fast ${((performance.now() - started) / 1000).toFixed(1)} s\n`,
);
process.exitCode = results.every(Boolean) ? 0 : 1;
