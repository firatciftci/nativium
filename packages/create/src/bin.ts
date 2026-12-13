#!/usr/bin/env node
import process from "node:process";
import { parseArgs } from "node:util";
import { create, FLAGS, OPTIONS } from "./create.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: OPTIONS,
});
const [directory] = positionals;
try {
  if (directory == null)
    throw new Error(
      `usage: pnpm create nativium <directory> ${Object.entries(FLAGS)
        .map(
          ([flag, { value }]) =>
            `[--${flag}${value == null ? "" : ` ${value}`}]`,
        )
        .join(" ")}`,
    );
  process.stdout.write(create(directory, values));
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
