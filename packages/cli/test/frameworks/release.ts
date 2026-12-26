import type { TestProject } from "vitest/node";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { inject } from "vitest";
import { isStaleLock } from "nativium/internal/hosts";
import { treeHash } from "../../../../scripts/test-store.ts";

export const root = fileURLToPath(new URL("../../../../", import.meta.url));
export const cache = path.join(root, ".nativium/release");
const bundler = fileURLToPath(
  new URL("../fixtures/vm/bundle.ts", import.meta.url),
);
const stamp = path.join(root, "packages/cli/hermesc/KEY");
export const hermesKey = existsSync(stamp)
  ? readFileSync(stamp, "utf8").trim()
  : "";
export const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) =>
      !/^(?:VITEST|NODE_ENV$|TEST$|MODE$|SSR$|DEV$|PROD$|BASE_URL$)/.test(name),
  ),
);

declare module "vitest" {
  export interface ProvidedContext {
    releaseTooling: string;
  }
}

export function releaseTooling(): string {
  return (
    treeHash(root, ["packages", "pnpm-lock.yaml", ":!packages/*/test/**"]) +
    treeHash(root, [
      "packages/cli/test/fixtures/vm/bundle.ts",
      "packages/cli/test/frameworks/release.ts",
    ])
  );
}

export function setup(project: TestProject): void {
  project.provide("releaseTooling", releaseTooling());
}

export function inputHash(app: string): string {
  return createHash("sha256")
    .update(hermesKey)
    .update(inject("releaseTooling"))
    .update(treeHash(root, [path.relative(root, app)]))
    .digest("hex")
    .slice(0, 16);
}

export function entryOf(app: string, folder = cache): string {
  const name = path.relative(root, app).split(path.sep).join("-");
  return path.join(folder, `${name}-${inputHash(app)}`);
}

function readSources(app: string): void {
  const { dependencies, devDependencies } = JSON.parse(
    readFileSync(path.join(app, "package.json"), "utf8"),
  ) as Record<string, Record<string, string> | undefined>;
  const packages = Object.keys({ ...dependencies, ...devDependencies })
    .filter((name) => name.startsWith("@nativium/"))
    .map((name) =>
      path.join(realpathSync(path.join(app, "node_modules", name)), "src"),
    );
  const listed = execFileSync(
    "git",
    [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      app,
      ...packages,
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  for (const file of listed.split("\0"))
    if (file !== "") statSync(path.join(root, file), { throwIfNoEntry: false });
}

export async function withLock<T>(
  target: string,
  run: () => Promise<T>,
): Promise<T> {
  const lock = `${target}.lock`;
  mkdirSync(path.dirname(target), { recursive: true });
  for (;;) {
    try {
      mkdirSync(lock);
      writeFileSync(path.join(lock, "pid"), String(process.pid));
      break;
    } catch {
      if (isStaleLock(lock)) rmSync(lock, { recursive: true, force: true });
      await delay(250);
    }
  }
  try {
    return await run();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

export const SECRET = "planted-secret-value";
export const MARKER = "planted-reader";
export const VARIABLES = { PLANTED_IN_SHELL: SECRET };
const slots = { free: 4, waiting: new Array<() => void>() };

export async function bundle(app: string, outDir: string): Promise<void> {
  if (slots.free === 0) {
    await new Promise<void>((resolve) => {
      slots.waiting.push(resolve);
    });
  } else {
    slots.free -= 1;
  }
  try {
    await promisify(execFile)(process.execPath, [bundler, app, outDir], {
      cwd: app,
      env: {
        ...env,
        ...VARIABLES,
        NATIVIUM_TEST_TRACE: "",
        NATIVIUM_TEST_TRACE_FILE: "",
      },
      maxBuffer: 64 * 1024 * 1024,
    });
  } finally {
    const next = slots.waiting.shift();
    if (next == null) slots.free += 1;
    else next();
  }
}

const GENERATED = new Set([
  "node_modules",
  "dist",
  "build",
  ".svelte-kit",
  ".next",
  ".vinext",
  ".nuxt",
  ".output",
  ".astro",
  ".nativium",
]);

const CACHES = new Set(["$app", ".astro", ".cache", ".vite", ".vite-temp"]);

export function copyApp(app: string, copy: string): void {
  cpSync(app, copy, {
    recursive: true,
    filter: (source) => source === app || !GENERATED.has(path.basename(source)),
  });
  mkdirSync(path.join(copy, ".git"), { recursive: true });
  const source = path.join(app, "node_modules");
  const modules = path.join(copy, "node_modules");
  mkdirSync(modules);
  const entries = readdirSync(source).filter((entry) => !CACHES.has(entry));
  for (const entry of entries)
    symlinkSync(path.join(source, entry), path.join(modules, entry));
}

export function holdWatchdog(timeout: number): void {
  (
    globalThis as { holdTestWatchdog?: (timeout: number) => void }
  ).holdTestWatchdog?.(timeout);
}

const READERS = {
  angular: "src/main.ts",
  astro: "src/components/Counter.tsx",
  "astro-static": "src/components/Counter.tsx",
  lit: "src/main.ts",
  next: "app/counter.tsx",
  "next-pages": "pages/index.tsx",
  nuxt: "app/pages/index.vue",
  preact: "src/main.tsx",
  react: "src/main.tsx",
  "react-router": "app/routes/home.tsx",
  solid: "src/main.tsx",
  svelte: "src/main.ts",
  sveltekit: "src/routes/+page.svelte",
  "tanstack-start": "src/routes/index.tsx",
  vue: "src/main.ts",
};

type Framework = keyof typeof READERS;

const FRAMEWORKS = Object.keys(READERS) as Array<Framework>;

export function plant(copy: string, name: Framework, more = ""): void {
  const reader = path.join(copy, READERS[name]);
  const planted = path
    .relative(path.dirname(reader), copy)
    .replaceAll("\\", "/");
  writeFileSync(
    reader,
    readFileSync(reader, "utf8").replace(
      /^(?:"use client";|<script[^>]*>)?/u,
      (start) => `${start}\nimport "${planted}/planted";\n`,
    ),
  );
  writeFileSync(
    path.join(copy, "planted.ts"),
    `// @ts-nocheck
const inProcess = typeof process === "undefined" ? [] : [
  process.env.PLANTED_IN_FILE,
  process.env.PLANTED_IN_SHELL,
];
globalThis.planted = JSON.stringify([
  "${MARKER}",
  import.meta.env.PLANTED_IN_FILE,
  import.meta.env.PLANTED_IN_SHELL,
  import.meta.env,
  inProcess,
]);
${more}`,
  );
  appendFileSync(path.join(copy, ".env"), `PLANTED_IN_FILE=${SECRET}\n`);
}

export async function releaseBuild(
  app: string,
  folder = cache,
): Promise<string> {
  readSources(app);
  const entry = entryOf(app, folder);
  const done = path.join(entry, "done");
  if (existsSync(done)) return entry;
  holdWatchdog(900_000);
  return withLock(entry, async () => {
    if (existsSync(done)) return entry;
    rmSync(entry, { recursive: true, force: true });
    const copy = path.join(entry, "app");
    copyApp(app, copy);
    const framework = FRAMEWORKS.find(
      (name) => app === path.join(root, "frameworks", name),
    );
    if (framework != null) plant(copy, framework);
    if (
      path.basename(path.dirname(app)) === "apps" &&
      !existsSync(path.join(copy, "tsconfig.json"))
    ) {
      writeFileSync(
        path.join(copy, "tsconfig.json"),
        JSON.stringify({
          extends: path.join(root, "tsconfig.json"),
          include: ["src", "*.ts"],
        }),
      );
    }
    try {
      await bundle(copy, entry);
    } catch (error) {
      rmSync(entry, { recursive: true, force: true });
      throw error;
    }
    const prefix = `${path.basename(entry).slice(0, -17)}-`;
    for (const old of readdirSync(folder)) {
      if (
        old !== path.basename(entry) &&
        old.startsWith(prefix) &&
        /^[\da-f]{16}$/.test(old.slice(prefix.length))
      )
        rmSync(path.join(folder, old), { recursive: true, force: true });
    }
    writeFileSync(done, "");
    return entry;
  });
}

export async function releaseCopy(app: string, into: string): Promise<string> {
  const native = path.join(into, "native");
  cpSync(path.join(await releaseBuild(app), "native"), native, {
    recursive: true,
  });
  return native;
}
