import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";

const BOOTSTRAP = [
  "heavy.ts",
  "binding.ts",
  "scheduler/shared.ts",
  "hermes.ts",
  "build-node.ts",
  "build-codecs.ts",
  "webrtc/build.ts",
  "gpu/build-angle.ts",
  "gpu/build-dawn.ts",
];

const HOOKS = String.raw`
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const entry = process.env.ENTRY;
registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    if (resolved.url.endsWith("/packages/core/src/binding.ts"))
      throw new Error("loads the native binding through " + context.parentURL);
    return resolved;
  },
  load(url, context, next) {
    if (url.startsWith("file:") && fileURLToPath(url) === entry) {
      const imports = readFileSync(entry, "utf8").match(/^import(?:[\s\S]*?from)?\s+["'][^"']+["'];$/gm) ?? [];
      return { format: "module-typescript", source: imports.join("\n"), shortCircuit: true };
    }
    return next(url, context);
  },
});
`;

it.each(BOOTSTRAP)(
  "imports scripts/%s without the native binding that build:node builds",
  (script) => {
    const entry = path.join(import.meta.dirname, script);
    const result = spawnSync(
      process.execPath,
      ["--import", `data:text/javascript,${encodeURIComponent(HOOKS)}`, entry],
      { encoding: "utf8", env: { ...process.env, ENTRY: entry } },
    );
    expect(result.stderr).not.toContain("native binding");
    expect(result.status).toBe(0);
  },
);

it.each(["compile-hosts", "dev-app:ios", "dev-app:android"])(
  "builds the native binding before pnpm %s needs it",
  (name) => {
    const { scripts } = JSON.parse(
      readFileSync(
        path.join(import.meta.dirname, "..", "package.json"),
        "utf8",
      ),
    ) as { scripts: Record<string, string> };
    expect(scripts[name]).toMatch(
      /^node (?:scripts\/infra-exit\.ts (?:--writes \S+ )*-- node )?scripts\/binding\.ts && /,
    );
  },
);
