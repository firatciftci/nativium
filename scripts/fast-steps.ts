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
  command: "rustc",
  args: ["-V"],
  limit: 900,
  summary: (output) => output.trim(),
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
