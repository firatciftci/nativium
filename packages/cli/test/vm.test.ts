import { execFile, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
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

const root = fileURLToPath(new URL("../../../", import.meta.url));
const stamp = path.join(root, "packages/cli/hermesc/KEY");
const vm =
  process.platform === "darwin" && existsSync(stamp)
    ? path.join(
        homedir(),
        ".cache/nativium/hermes",
        readFileSync(stamp, "utf8").trim(),
        "macos/bin/hermes",
      )
    : null;
const host = readFileSync(
  fileURLToPath(new URL("fixtures/vm/host.js", import.meta.url)),
  "utf8",
);
const bundler = fileURLToPath(
  new URL("fixtures/vm/bundle.ts", import.meta.url),
);
const server = fileURLToPath(new URL("fixtures/vm/serve.ts", import.meta.url));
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
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !/^(?:VITEST|NODE_ENV$|TEST$|MODE$)/.test(name),
  ),
);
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

function runOnVm(bundle: string, source: string, files: Served): Array<string> {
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
  return execFileSync(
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
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).split("\n");
}

async function fromServer(
  app: string,
  requests: Array<{ pathname: string; headers: Array<[string, string]> }>,
): Promise<Served> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [server, JSON.stringify(requests)],
    { cwd: app, env, maxBuffer: 256 * 1024 * 1024 },
  );
  const files = /^vm files (?<json>.+)$/m.exec(stdout)?.groups?.json;
  return files == null ? {} : (JSON.parse(files) as Served);
}

const slots = { free: 2, waiting: new Array<() => void>() };

async function rendersOnVm(name: string): Promise<void> {
  if (slots.free === 0) {
    await new Promise<void>((resolve) => {
      slots.waiting.push(resolve);
    });
  } else {
    slots.free -= 1;
  }
  try {
    await rendersAppOnVm(name);
  } finally {
    const next = slots.waiting.shift();
    if (next == null) slots.free += 1;
    else next();
  }
}

async function rendersAppOnVm(name: string): Promise<void> {
  const app = path.join(root, name);
  const out = mkdtempSync(path.join(tmpdir(), "sn-vm-"));
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [bundler, app, out],
      { cwd: app, env, maxBuffer: 64 * 1024 * 1024 },
    );
    const bundle = /^vm bundle (?<path>.+)$/m.exec(stdout)?.groups?.path;
    if (bundle == null) throw new Error(`no bundle for ${name}:\n${stdout}`);
    const source = readFileSync(path.join(bundle, "main.js"), "utf8");
    const files = { ...served(path.join(out, "web")), ...served(bundle) };
    const asked = new Set<string>();
    let lines = runOnVm(bundle, source, files);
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
      Object.assign(files, await fromServer(app, missing));
      lines = runOnVm(bundle, source, files);
    }
    expect(
      lines.filter((line) => /^(?:Uncaught|console\.error)/.test(line)),
      lines.join("\n"),
    ).toEqual([]);
    const body = lines.findLast((line) => line.startsWith(BODY));
    expect(JSON.parse(body?.slice(BODY.length) ?? '""') as string).toMatch(
      /<\w/,
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

(vm != null && existsSync(vm) ? describe.concurrent : describe.skip)(
  "release bundles on the Hermes VM",
  () => {
    it.each(apps)("renders %s's first frame", rendersOnVm, 600_000);
  },
);
