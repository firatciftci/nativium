import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

const SETUP_GRAPH = [
  "packages/cli/src/hosts.ts",
  "packages/cli/test/frameworks/release.ts",
  "packages/core/src/native/config.ts",
  "packages/core/src/native/output.ts",
  "packages/core/src/platform.ts",
  "packages/core/test/fixtures/chromium-tmp.ts",
  "scripts/binding.ts",
  "scripts/host-versions.ts",
  "scripts/scheduler/plant.ts",
  "scripts/test-binding.ts",
  "scripts/test-chromium.ts",
  "scripts/test-cleanup.ts",
  "scripts/test-empty-run.ts",
  "scripts/test-environment.ts",
  "scripts/test-plant-seen.ts",
  "scripts/test-sandbox.ts",
  "scripts/test-schedule.ts",
  "scripts/test-store.ts",
  "scripts/test-trace-setup.ts",
  "scripts/test-trace.ts",
  "scripts/test-watchdog.ts",
  "scripts/watchdog-budget.ts",
  "tools/oracle/src/phone.ts",
];

const CONFIG_GRAPH = [
  "packages/vite/src/base-files.ts",
  "packages/vite/src/capabilities.ts",
  "packages/vite/src/chunks.ts",
  "packages/vite/src/document-markup.ts",
  "packages/vite/src/integrations.ts",
  "packages/vite/src/intl-gaps.ts",
  "packages/vite/src/intl.ts",
  "packages/vite/src/isolation.ts",
  "packages/vite/src/optimizer.ts",
  "packages/vite/src/parts.ts",
  "packages/vite/src/pinned.ts",
  "packages/vite/src/plugins.ts",
  "packages/vite/src/top-level-await.ts",
  "packages/vite/src/web-support.json",
  "packages/vite/src/web-support.ts",
  "packages/vite/src/workers.ts",
  "vitest.config.ts",
];

type Manifest = {
  name?: string;
  imports?: Record<string, string>;
  exports?: Record<string, string>;
};

function manifest(file: string): Manifest {
  return JSON.parse(readFileSync(path.join(root, file), "utf8")) as Manifest;
}

const aliases = Object.entries(manifest("package.json").imports ?? {});
const workspaces = new Map<string, string>();
const packages = readdirSync(path.join(root, "packages"));
for (const name of packages) {
  const file = path.join("packages", name, "package.json");
  if (!existsSync(path.join(root, file))) continue;
  const { name: id } = manifest(file);
  if (id != null) workspaces.set(id, path.join("packages", name));
}

function bundled(from: string, specifier: string): string | null {
  if (specifier.startsWith("."))
    return path.join(path.dirname(from), specifier);
  for (const [pattern, target] of aliases) {
    const prefix = pattern.slice(0, -1);
    if (pattern.endsWith("*") && specifier.startsWith(prefix))
      return path.normalize(
        target.split("*").join(specifier.slice(prefix.length)),
      );
  }
  return null;
}

function resolved(from: string, specifier: string): string | null {
  const local = bundled(from, specifier);
  if (local != null) return local;
  for (const [id, folder] of workspaces) {
    if (!specifier.startsWith(`${id}/`)) continue;
    const exported = manifest(path.join(folder, "package.json")).exports?.[
      `./${specifier.slice(id.length + 1)}`
    ];
    return exported == null ? null : path.join(folder, exported);
  }
  return null;
}

function setupsOf(config: string): Array<string> {
  const found: Array<string> = [];
  for (const block of ["globalSetup", "setupFiles"]) {
    const list = new RegExp(String.raw`${block}: \[([^\]]*)\]`).exec(
      config,
    )?.[1];
    const files = (list ?? "").matchAll(/"([^"]+\.ts)"/g);
    for (const [, file] of files) if (file != null) found.push(file);
  }
  return found;
}

function graphOf(
  entries: Array<string>,
  resolve: (from: string, specifier: string) => string | null,
): Array<string> {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop();
    if (file == null || seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(path.join(root, file), "utf8");
    const specifiers = text.matchAll(/(?:from|import)\s*(?:\(\s*)?"([^"]+)"/g);
    for (const [, specifier = ""] of specifiers) {
      const target = resolve(file, specifier);
      if (target != null && existsSync(path.join(root, target)))
        queue.push(target);
    }
  }
  return [...seen].toSorted((left, right) => left.localeCompare(right));
}

it("loads only the listed modules in the setup every test file runs, since their imports join every file's cache key: a module added there, such as scheduler/shared.ts, reruns every file whenever it changes, so it has to join the list on purpose", () => {
  const setups = setupsOf(
    readFileSync(path.join(root, "vitest.config.ts"), "utf8"),
  );
  expect(setups).toContain("scripts/test-plant-seen.ts");
  expect(graphOf(setups, resolved)).toEqual(SETUP_GRAPH);
});

it("bundles only the transform plugins into vitest.config.ts, since the files Vite bundles into the config join every file's cache key: the full nativium() entry pulls in the dev server's hub, prefetcher, inspector, and loopback, so an edit to any of them reran every test file", () => {
  expect(graphOf(["vitest.config.ts"], bundled)).toEqual(CONFIG_GRAPH);
});
