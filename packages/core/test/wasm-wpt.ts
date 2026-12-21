import { existsSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

export const WPT_COMMIT = "c154e12b61df783fb65da501f1b414c4a35db3bb";
export const WPT_ROOT =
  process.env.SN_WPT ?? path.join(os.homedir(), ".cache/nativium/wpt-src/wpt");
const STATUSES = ["PASS", "FAIL", "TIMEOUT", "NOTRUN", "PRECONDITION_FAILED"];
const SKIPPED = new Set(["esm-integration", "idlharness.any.js"]);
const KNOWN_UNSUPPORTED = new Set([
  "jspi/js-promise-integration.any.js",
  "jspi/notraps.any.js",
  "jspi/rejects.any.js",
]);
const TIMEOUT = 30_000;

export type WptResult = {
  status: number | "timeout";
  tests: Array<[string, number, string | null]>;
  message?: string | null;
};

export function hasWpt(): boolean {
  return existsSync(path.join(WPT_ROOT, "wasm/jsapi"));
}

export function wptDifferences(
  actual: WptResult,
  expected: WptResult,
  unstable: ReadonlySet<string> = new Set(),
): Array<string> {
  const theirs = new Map(
    expected.tests.map(([name, status]) => [name, status]),
  );
  const ours = new Map(actual.tests.map(([name, status]) => [name, status]));
  const messages = new Map(
    actual.tests.map(([name, , message]) => [name, message]),
  );
  const differences: Array<string> =
    actual.status === expected.status
      ? []
      : [`harness: ${actual.status}, Chromium ${expected.status}`];
  if (expected.status === "timeout")
    differences.push(
      "Chromium never finished this file, so there is no result to match",
    );
  const names = new Set([...theirs.keys(), ...ours.keys()]);
  for (const name of names) {
    const mine = ours.get(name);
    const chromium = theirs.get(name);
    if (unstable.has(name)) {
      if (mine !== 0)
        differences.push(
          `${name}: the engine must pass, and only Chromium's result is oracle-unstable (${mine == null ? "missing" : (messages.get(name) ?? `status ${mine}`)})`,
        );
    } else if (mine !== chromium)
      differences.push(
        `${name}: ${STATUSES[mine ?? -1] ?? "missing"}, Chromium ${STATUSES[chromium ?? -1] ?? "missing"} (${messages.get(name) ?? ""})`,
      );
  }
  return differences;
}

export function wptCases(): Array<string> {
  const base = path.join(WPT_ROOT, "wasm/jsapi");
  const names: Array<string> = [];
  const walk = (directory: string): void => {
    const entries = readdirSync(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (SKIPPED.has(entry.name)) continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".any.js"))
        names.push(path.relative(base, full));
    }
  };
  walk(base);
  return names
    .filter((name) => !KNOWN_UNSUPPORTED.has(name))
    .toSorted((first, second) => first.localeCompare(second));
}

export function wptBundle(name: string): string {
  const file = path.join(WPT_ROOT, "wasm/jsapi", name);
  const source = readFileSync(file, "utf8");
  const scripts: Array<string> = [];
  const metas = source.matchAll(/^\/\/ META: script=(.+)$/gm);
  for (const [, script = ""] of metas) {
    const target = script.trim();
    scripts.push(
      readFileSync(
        target.startsWith("/")
          ? path.join(WPT_ROOT, target)
          : path.resolve(path.dirname(file), target),
        "utf8",
      ),
    );
  }
  const harness = readFileSync(
    path.join(WPT_ROOT, "resources/testharness.js"),
    "utf8",
  );
  return `(async () => {
if (typeof document !== "undefined") for (const title of Array.from(document.getElementsByTagName("title"))) title.remove();
${harness}
setup({ explicit_done: true, output: false, explicit_timeout: true });
const finished = new Promise((resolve) => {
  add_completion_callback((tests, status) => {
    resolve({ status: status.status, tests: tests.map((test) => [test.name, test.status, test.message]) });
  });
});
${scripts.join("\n")}
${source}
done();
if (typeof window !== "undefined") window.dispatchEvent(new Event("load"));
return Promise.race([
  finished,
  new Promise((resolve) => setTimeout(() => resolve({ status: "timeout", tests: [] }), ${TIMEOUT})),
]);
})()`;
}
