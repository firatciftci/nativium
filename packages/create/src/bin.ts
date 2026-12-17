#!/usr/bin/env node
import process from "node:process";
import { parseArgs } from "node:util";
import { FLAGS, OPTIONS, scaffold } from "./create.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: OPTIONS,
});
try {
  if (positionals.length === 0)
    throw new Error(
      `usage: pnpm create nativium <directory> ${Object.entries(FLAGS)
        .map(
          ([flag, { value }]) =>
            `[--${flag}${value == null ? "" : ` ${value}`}]`,
        )
        .join(" ")}`,
    );
  process.stdout.write(scaffold(positionals, values));
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
