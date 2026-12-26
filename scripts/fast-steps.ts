import process from "node:process";
import { vitestLimit } from "./fast-plan.ts";
import { isPlanted } from "./scheduler/plant.ts";

export type Step = {
  name: string;
  command: string;
  args: Array<string>;
  limit?: number;
  summary?: (output: string) => string;
};

export function cargoSummary(output: string): string {
  const totals = [0, 0, 0];
  for (const match of output.matchAll(
    /test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/g,
  ))
    for (const index of [0, 1, 2])
      totals[index] = (totals[index] ?? 0) + Number(match[index + 1]);
  const [passed, failed, ignored] = totals;
  return `${passed} passed, ${failed} failed, ${ignored} ignored`;
}

export const NODE: Step = {
  name: "node",
  command: "node",
  args: ["scripts/node-version.ts"],
  limit: 60,
  summary: (output) => output.trim(),
};

export const RUST: Step = {
  name: "toolchain",
  command: "node",
  args: ["scripts/rust-toolchain.ts"],
  limit: 900,
  summary: (output) => output.trim(),
};

export const CLEAN_COMPILED: Step = {
  name: "compiler",
  command: "node",
  args: ["scripts/clean-compiled.ts"],
  summary: (output) => output.trim().split("\n").at(-1) ?? "",
};

export const CHECK: Step = {
  name: "check",
  command: "pnpm",
  args: ["run", "check"],
  limit: 600,
};

export const CLIPPY: Step = {
  name: "clippy",
  command: "cargo",
  args: ["clippy", "--workspace", "--all-targets", "--", "-D", "warnings"],
  limit: 900,
};

export const CARGO_TEST: Step = {
  name: "cargo test",
  command: "cargo",
  args: ["test", "--workspace", "--all-targets"],
  limit: 900,
  summary: cargoSummary,
};

export function vitestSummary(output: string): string {
  const parts = Array.from(
    output.matchAll(
      /^ *(?:(Test Files|Tests) +(\d.*)|(test cache:|slowest:|rerun because:|skipped file:) (\S.*))$/gm,
    ),
    ([, label, counts, other, rest]) => `${label ?? other} ${counts ?? rest}`,
  );
  if (!isPlanted("drop-reference-reruns"))
    parts.push(
      `reference reruns: ${[...output.matchAll(/Chromium reference incomplete \(.*\), reran once/g)].length}`,
    );
  return parts.join(", ");
}

export const VITEST: Step = {
  name: "vitest",
  command: "node",
  args: ["scripts/test-cache.ts"],
  limit: 900,
  summary: vitestSummary,
};

export function vitestStep(planned: string | undefined): Step {
  return { ...VITEST, limit: vitestLimit(planned) };
}

export const COVERAGE: Step = {
  name: "coverage",
  command: "node",
  args: ["scripts/coverage.ts"],
  summary: (output) => output.trim(),
};

export async function didTestThenCover(
  didPass: (step: Step) => Promise<boolean>,
  hasReads: () => boolean,
): Promise<boolean> {
  const isTested = await didPass(
    vitestStep(process.env.NATIVIUM_FAST_PLANNED_MS),
  );
  if (!isTested && !hasReads()) return false;
  return (await didPass(COVERAGE)) && isTested;
}

export function header(output: string): Step {
  return {
    name: "header",
    command: "cbindgen",
    args: [
      "--config",
      "crates/core/cbindgen.toml",
      "--crate",
      "nativium-core",
      "--output",
      output,
      "crates/core",
    ],
  };
}

export function cryptoHeader(output: string): Step {
  return {
    name: "crypto header",
    command: "cbindgen",
    args: [
      "--config",
      "crates/crypto/cbindgen.toml",
      "--crate",
      "nativium-crypto",
      "--output",
      output,
      "crates/crypto",
    ],
  };
}

export function schema(output: string): Step {
  return {
    name: "schema",
    command: "node",
    args: ["scripts/schema.ts", output],
  };
}

export function matches(
  name: string,
  committed: string,
  generated: string,
): Step {
  return {
    name,
    command: "git",
    args: ["diff", "--no-index", "--exit-code", committed, generated],
  };
}

export const EXCLUSIONS: Step = {
  name: "exclusions",
  command: "node",
  args: ["scripts/exclusions.ts"],
  summary: (output) => output.trim(),
};

export const ENTRY_POINTS: Step = {
  name: "entry points",
  command: "node",
  args: ["scripts/entry-points.ts"],
};

export const GL_GLUE: Step = {
  name: "gl glue",
  command: "node",
  args: ["scripts/gpu/generate-gl.ts", "--check"],
  limit: 300,
};

export const BUILD_NODE: Step = {
  name: "build:node",
  command: "node",
  args: ["scripts/build-node.ts"],
  limit: 900,
};

export const KIT_SYNC: Step = {
  name: "kit sync",
  command: "pnpm",
  args: [
    "--filter",
    "kit",
    "--filter",
    "framework-sveltekit",
    "exec",
    "svelte-kit",
    "sync",
  ],
};

export const HERMES_INSTALL: Step = {
  name: "hermes install",
  command: "node",
  args: ["scripts/hermes.ts", "install", "--prune"],
  limit: 300,
};

export const WPT_CHECKOUTS: Step = {
  name: "wpt checkouts",
  command: "node",
  args: ["scripts/wpt.ts"],
  limit: 600,
};
