import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { compile } from "nativium/internal/build";
import { env, hermesKey, releaseBuild, root, withLock } from "./release.ts";

const run = promisify(execFile);
const vm =
  hermesKey !== "" && process.platform === "darwin"
    ? path.join(
        homedir(),
        ".cache/nativium/hermes",
        hermesKey,
        "macos/bin/hermes",
      )
    : null;
const host = readFileSync(
  fileURLToPath(new URL("fixtures/vm/host.js", import.meta.url)),
  "utf8",
);
const server = fileURLToPath(new URL("fixtures/vm/serve.ts", import.meta.url));
const stub = createHash("sha256")
  .update(host)
  .update(readFileSync(server))
  .digest("hex")
  .slice(0, 16);
const frameworks = path.join(root, "frameworks");
const apps = [
  ...["counter", "todo", "feed", "notes", "kit"].map((name) => `apps/${name}`),
  ...(existsSync(frameworks)
    ? readdirSync(frameworks)
        .filter((name) =>
          existsSync(path.join(frameworks, name, "package.json")),
        )
        .map((name) => `frameworks/${name}`)
    : []),
];
const BODY = "vm body ";
const MISSING = /^fetch GET (?<path>\S+) 404 (?<headers>.+)$/;

type Served = Record<
  string,
  { body: string; headers?: Array<[string, string]> }
>;

function served(folder: string): Served {
  if (!existsSync(folder)) return {};
  const files: Served = {};
  const entries = readdirSync(folder, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || /\.(?:map|hbc)$/.test(entry.name)) continue;
    const file = path.join(entry.parentPath, entry.name);
    files[`/${path.relative(folder, file).split(path.sep).join("/")}`] = {
      body: readFileSync(file).toString("latin1"),
    };
  }
  return files;
}

async function runOnVm(bundle: string): Promise<Array<string>> {
  const { stdout } = await run(
    vm ?? "",
    [
      "-Xmicrotask-queue",
      "-Xes6-block-scoping",
      "-Xenable-tdz",
      "-Xasync-generators",
      "-Xglobal-lexical-scope",
      "-Xsettable-global-prototype",
      "-Xhermes-internal-test-methods",
      path.join(bundle, "main.hbc"),
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return stdout.split("\n");
}

async function compileWith(
  bundle: string,
  source: string,
  files: Served,
): Promise<Array<string>> {
  const [directive, ...rest] = source.split("\n");
  writeFileSync(
    path.join(bundle, "main.js"),
    [
      directive,
      `globalThis.__vmFiles = ${JSON.stringify(files)};`,
      host,
      ...rest,
    ].join("\n"),
  );
  compile(bundle);
  return runOnVm(bundle);
}

async function fromServer(
  app: string,
  requests: Array<{ pathname: string; headers: Array<[string, string]> }>,
): Promise<Served> {
  const { stdout } = await run(
    process.execPath,
    [server, JSON.stringify(requests)],
    { cwd: app, env, maxBuffer: 256 * 1024 * 1024 },
  );
  const files = /^vm files (?<json>.+)$/m.exec(stdout)?.groups?.json;
  return files == null ? {} : (JSON.parse(files) as Served);
}

async function prepare(out: string, target: string): Promise<void> {
  const staging = mkdtempSync(`${target}.tmp-`);
  try {
    cpSync(path.join(out, "native"), staging, { recursive: true });
    const source = readFileSync(path.join(staging, "main.js"), "utf8");
    const files = { ...served(path.join(out, "web")), ...served(staging) };
    const asked = new Set<string>();
    let lines = await compileWith(staging, source, files);
    for (let pass = 0; pass < 3; pass++) {
      const missing = [];
      for (const line of lines) {
        const groups = MISSING.exec(line)?.groups;
        if (
          groups?.path == null ||
          groups.headers == null ||
          asked.has(groups.path)
        )
          continue;
        asked.add(groups.path);
        const headers = JSON.parse(groups.headers) as Array<[string, string]>;
        missing.push({
          pathname: groups.path,
          headers: headers.filter(([name]) => name !== "referer"),
        });
      }
      if (missing.length === 0) break;
      Object.assign(files, await fromServer(path.join(out, "app"), missing));
      lines = await compileWith(staging, source, files);
    }
    renameSync(staging, target);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

async function rendersOnVm(name: string): Promise<void> {
  const app = path.join(root, name);
  const out = await releaseBuild(app);
  const bundle = path.join(out, `vm-${stub}`);
  if (!existsSync(bundle)) {
    await withLock(bundle, async () => {
      if (!existsSync(bundle)) await prepare(out, bundle);
    });
  }
  const lines = await runOnVm(bundle);
  expect(
    lines.filter((line) => /^(?:Uncaught|console\.error)/.test(line)),
    lines.join("\n"),
  ).toEqual([]);
  const body = lines.findLast((line) => line.startsWith(BODY));
  expect(JSON.parse(body?.slice(BODY.length) ?? '""') as string).toMatch(/<\w/);
}

(vm != null && existsSync(vm) ? describe.concurrent : describe.skip)(
  "release bundles on the Hermes VM",
  () => {
    it.each(apps)("renders %s's first frame", rendersOnVm, 600_000);

    it("keeps the frames of small functions in release stacks", async () => {
      const bundle = mkdtempSync(path.join(tmpdir(), "nativium-inline-"));
      try {
        writeFileSync(
          path.join(bundle, "main.js"),
          [
            "(() => {",
            "  function inner() { return new Error().stack; }",
            "  function outer() { return inner(); }",
            "  print(outer());",
            "})();",
          ].join("\n"),
        );
        compile(bundle);
        const lines = await runOnVm(bundle);
        const frames = lines
          .filter((line) => line.trimStart().startsWith("at "))
          .map((line) => line.trim().split(" ", 2)[1]);
        expect(frames.slice(0, 2)).toEqual(["inner", "outer"]);
      } finally {
        rmSync(bundle, { recursive: true, force: true });
      }
    }, 60_000);
  },
);
