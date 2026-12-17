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
import { expect, it } from "vitest";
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
  fileURLToPath(new URL("../fixtures/vm/host.js", import.meta.url)),
  "utf8",
);
const server = fileURLToPath(
  new URL("../fixtures/vm/serve.ts", import.meta.url),
);
const stub = createHash("sha256")
  .update(host)
  .update(readFileSync(server))
  .digest("hex")
  .slice(0, 16);
const BODY = "vm body ";
const CHUNKS = "__nativium/chunks";
const MISSING = /^fetch GET (?<path>\S+) 404 (?<headers>.+)$/;
const USED = /^vm used (\S+)$/;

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

export async function runOnVm(file: string): Promise<Array<string>> {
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
      ...(file.endsWith(".js") ? ["-lazy"] : []),
      file,
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return stdout.split("\n");
}

function chunksOf(bundle: string): string {
  const folder = path.join(bundle, CHUNKS);
  const chunks = existsSync(folder)
    ? readdirSync(folder).filter((file) => file.endsWith(".js"))
    : [];
  const entries = chunks.map(
    (file) =>
      `${JSON.stringify(`/${CHUNKS}/${file}`)}: function () {\n${readFileSync(path.join(folder, file), "utf8")}\n}`,
  );
  return `globalThis.__vmChunks = {${entries.join(",\n")}};`;
}

function writeMain(bundle: string, source: string, files: Served): string {
  const [directive, ...rest] = source.split("\n");
  const main = path.join(bundle, "main.js");
  const scripts = Object.fromEntries(
    Object.entries(files).filter(([key]) => !key.startsWith(`/${CHUNKS}/`)),
  );
  writeFileSync(
    main,
    [
      directive,
      `globalThis.__vmFiles = ${JSON.stringify(scripts)};`,
      chunksOf(bundle),
      host,
      ...rest,
    ].join("\n"),
  );
  return main;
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
    let lines = await runOnVm(writeMain(staging, source, files));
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
      lines = await runOnVm(writeMain(staging, source, files));
    }
    const used = new Set(lines.map((line) => USED.exec(line)?.[1]));
    writeMain(
      staging,
      source,
      Object.fromEntries(
        Object.entries(files).filter(([key]) => used.has(key)),
      ),
    );
    compile(staging);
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
  const lines = await runOnVm(path.join(bundle, "main.hbc"));
  expect(
    lines.filter((line) => /^(?:Uncaught|console\.error)/.test(line)),
    lines.join("\n"),
  ).toEqual([]);
  const body = lines.findLast((line) => line.startsWith(BODY));
  expect(JSON.parse(body?.slice(BODY.length) ?? '""') as string).toMatch(/<\w/);
}

export const hasVm = vm != null && existsSync(vm);

export async function bundleOnVm(out: string): Promise<Array<string>> {
  const bundle = path.join(out, "vm");
  await prepare(out, bundle);
  return runOnVm(path.join(bundle, "main.hbc"));
}

export function testSourceOnVm(
  title: string,
  source: string,
  check: (lines: Array<string>) => void,
): void {
  (hasVm ? it : it.skip)(
    title,
    async () => {
      const bundle = mkdtempSync(path.join(tmpdir(), "nativium-vm-"));
      try {
        writeFileSync(path.join(bundle, "main.js"), source);
        compile(bundle);
        check(await runOnVm(path.join(bundle, "main.hbc")));
      } finally {
        rmSync(bundle, { recursive: true, force: true });
      }
    },
    60_000,
  );
}

export function testOnVm(name: string): void {
  (hasVm ? it.concurrent : it.skip)(
    `renders ${name}'s release bundle on the Hermes VM`,
    async () => rendersOnVm(name),
    600_000,
  );
}
