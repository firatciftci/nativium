import type { ChildProcess } from "node:child_process";
import { projectToken } from "@nativium/core/internal/build";
import { Buffer } from "node:buffer";
import { execFile, execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir, userInfo } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, expect, it, vi } from "vitest";
import { ENV, stop } from "./frameworks/harness.ts";
import { copyApp } from "./frameworks/release.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixtures = new URL("../../core/test/fixtures/", import.meta.url);
mkdirSync(fileURLToPath(new URL(".scratch", fixtures)), { recursive: true });
const root = mkdtempSync(
  fileURLToPath(new URL(".scratch/dev-token-", fixtures)),
);
cpSync(fileURLToPath(new URL("errors", fixtures)), root, { recursive: true });
writeFileSync(`${root}/main.ts`, "document.body.innerHTML = `<p>one</p>`;\n");
const { NATIVIUM_DEV_TOKEN: _, ...env } = ENV;
const file = path.join(root, ".nativium", "token");
const running: Array<ChildProcess> = [];

afterAll(async () => {
  for (const child of running) await stop(child);
  rmSync(root, { recursive: true, force: true });
});

async function dev(
  app = root,
): Promise<{ child: ChildProcess; url: string; output: () => string }> {
  const child = spawn(
    process.execPath,
    [CLI, "dev", "headless", "--port", "0"],
    { cwd: app, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  running.push(child);
  let text = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Uint8Array) => {
      text += String(chunk);
    });
  const url = await vi.waitFor(
    () => {
      expect(text).toContain("headless connected");
      return /Local:\s+(http:\S+)/.exec(text)?.[1] ?? "";
    },
    { timeout: 120_000, interval: 100 },
  );
  return { child, url, output: () => text };
}

async function drive(code: string, cwd = root): Promise<string> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [CLI, "drive", "eval", code],
    { cwd, env },
  );
  return stdout.trim();
}

async function leaks(
  url: string,
  addresses: Array<string>,
  token: string,
): Promise<Array<string>> {
  const leaking: Array<string> = [];
  const secrets = [token, Buffer.from(token).toString("base64")];
  for (const address of addresses) {
    const response = await fetch(new URL(address, url));
    const served = await response.text();
    if (secrets.some((secret) => served.includes(secret)))
      leaking.push(address);
  }
  return leaking;
}

const QUERIES = ["", "?raw", "?import", "?import&raw", "?import&url&inline"];
const KELVIN = file.replace(/token$/, "to\u{212A}en");
const WINDOWS_NAMES =
  process.platform === "win32"
    ? [
        ".nativium/token.",
        ".nativium/token%20",
        ".nativium/token::$DATA",
        ".nativium./token",
        ".nativium%20/token",
        ".nativium::$INDEX_ALLOCATION/token",
        ".nativium%5Ctoken",
        "NATIVI~1/token",
      ]
    : [];

function filePath(name: string): string {
  return path.posix.join("/@fs", name.replaceAll("\\", "/"));
}

async function canConnect(url: string, query = ""): Promise<boolean> {
  const socket = new WebSocket(
    new URL(`/__nativium${query}`, url.replace(/^http/, "ws")),
  );
  return new Promise((resolve) => {
    socket.addEventListener("open", () => {
      socket.close();
      resolve(true);
    });
    socket.addEventListener("error", () => resolve(false));
  });
}

it("gives a project one private token that dev, drive, and hot reload use on their own, and that outlives the server", async () => {
  const first = await dev();
  const token = readFileSync(file, "utf8");
  expect(token).toMatch(/^[\w-]{22}$/);
  if (process.platform !== "win32")
    expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(first.output()).not.toContain(token);
  const shown = 'document.querySelector("p").textContent';
  await vi.waitFor(async () => {
    expect(await drive(shown)).toBe('"one"');
  }, 60_000);
  mkdirSync(path.join(root, "nested"));
  expect(await drive(shown, path.join(root, "nested"))).toBe('"one"');
  writeFileSync(`${root}/main.ts`, "document.body.innerHTML = `<p>two</p>`;\n");
  await vi.waitFor(async () => {
    expect(await drive(shown)).toBe('"two"');
  }, 60_000);

  expect(await canConnect(first.url)).toBe(false);
  expect(await canConnect(first.url, "?token=guess")).toBe(false);
  expect(await canConnect(first.url, `?token=${token}`)).toBe(true);
  expect(first.output()).toMatch(
    /refused a dev server connection from (?:127\.0\.0\.1|::1).*: it sent no token/,
  );

  const addresses = [
    "/.nativium/token",
    "/.NATIVIUM/token",
    filePath(file),
    ...WINDOWS_NAMES.flatMap((name) => [
      `/${name}`,
      `${filePath(root)}/${name}`,
    ]),
  ];
  const forms = addresses.flatMap((address) =>
    QUERIES.map((query) => address + query),
  );
  expect(await leaks(first.url, forms, token)).toEqual([]);
  await stop(first.child);

  const second = await dev();
  expect(readFileSync(file, "utf8")).toBe(token);
  expect(await canConnect(second.url, `?token=${token}`)).toBe(true);
}, 300_000);

it.runIf(process.platform === "win32")(
  "leaves the token to the user, the administrators, and the system in a project in the user's folder on Windows",
  () => {
    vi.stubEnv("NATIVIUM_DEV_TOKEN", "");
    const project = mkdtempSync(path.join(tmpdir(), "nativium-token-"));
    try {
      projectToken(project);
      const secret = path.join(project, ".nativium", "token");
      const listed = execFileSync("icacls", [secret], { encoding: "utf8" });
      const readers = listed
        .replace(secret, "")
        .split("\n")
        .flatMap((line) => /^\s*(\S.*?):\(/.exec(line)?.[1] ?? []);
      expect(readers.toSorted((a, b) => a.localeCompare(b))).toEqual([
        String.raw`BUILTIN\Administrators`,
        String.raw`NT AUTHORITY\SYSTEM`,
        `${hostname()}\\${userInfo().username}`,
      ]);
    } finally {
      vi.unstubAllEnvs();
      rmSync(project, { recursive: true, force: true });
    }
  },
);

it.runIf(process.platform === "darwin")(
  "never serves the token under a name that only macOS takes for its file, where the Kelvin sign opens a name with a k",
  async () => {
    const { child, url } = await dev();
    const token = readFileSync(file, "utf8");
    expect(readFileSync(KELVIN, "utf8")).toBe(token);
    const forms = ["/.nativium/to\u{212A}en", filePath(KELVIN)].flatMap(
      (address) => QUERIES.map((query) => address + query),
    );
    expect(await leaks(url, forms, token)).toEqual([]);
    await stop(child);
  },
  300_000,
);

it("never serves the token through Nuxt's folder for assets", async () => {
  const app = path.join(root, "nuxt");
  copyApp(
    fileURLToPath(new URL("../../../frameworks/nuxt", import.meta.url)),
    app,
  );
  const { child, url } = await dev(app);
  const secret = path.join(app, ".nativium", "token");
  const token = readFileSync(secret, "utf8");
  const forms = [secret, secret.replace(/token$/, "to\u{212A}en")].flatMap(
    (name) => QUERIES.map((query) => `/_nuxt${filePath(name)}${query}`),
  );
  expect(await leaks(url, forms, token)).toEqual([]);
  await stop(child);
}, 300_000);
