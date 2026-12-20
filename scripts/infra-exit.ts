import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { diskFullMessage, fullest, isFullDiskText } from "./disk-full.ts";
import { INFRA, infrastructureOf } from "./step-outcome.ts";

const { values, positionals } = parseArgs({
  options: { writes: { type: "string", multiple: true, default: [] } },
  allowPositionals: true,
});
const writes = values.writes.map((folder) => path.resolve(folder));
const [command, ...args] = positionals;
if (command == null)
  throw new Error(
    "usage: node scripts/infra-exit.ts [--writes <folder>]... -- <command> [args...]",
  );
const child = spawn(command, args, { stdio: ["inherit", "pipe", "pipe"] });
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => child.kill(signal));
const chunks: Array<Buffer> = [];
child.stdout.on("data", (chunk: Buffer) => {
  chunks.push(chunk);
  process.stdout.write(chunk);
});
child.stderr.on("data", (chunk: Buffer) => {
  chunks.push(chunk);
  process.stderr.write(chunk);
});
child.on("close", (exit, signal) => {
  const code = exit ?? 1;
  if (code === 0 && signal == null) return;
  const name = path.basename(
    args.find((arg) => arg.endsWith(".ts")) ?? command,
  );
  const output = Buffer.concat(chunks).toString("utf8");
  const folder = isFullDiskText(output) ? fullest(writes) : null;
  const infra =
    folder == null
      ? infrastructureOf({ name, code, signal, output })
      : diskFullMessage(folder);
  if (infra != null) process.stderr.write(`${infra}\n`);
  process.exitCode = infra == null ? code : INFRA;
});
