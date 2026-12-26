import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { createServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { listedName } from "#served-files";
import { nativium } from "@nativium/vite";

const SECRET = "bWFkZS11cC1zZWNyZXQ";
const isWindows = process.platform === "win32";
const root = realpathSync.native(
  mkdtempSync(path.join(tmpdir(), "nativium-served-files-")),
);
mkdirSync(path.join(root, ".nativium/private"), { recursive: true });
mkdirSync(path.join(root, "public"));
for (const name of ["server.key", ".env", ".nativium/private/token"])
  writeFileSync(path.join(root, name), SECRET);
writeFileSync(path.join(root, "main.js"), 'console.log("ready");\n');
writeFileSync(path.join(root, "r\u{E9}sum\u{E9}.txt"), "ready");
symlinkSync(
  path.join(root, ".nativium"),
  path.join(root, "folder"),
  "junction",
);
if (!isWindows) {
  symlinkSync(path.join(root, "server.key"), path.join(root, "linked.txt"));
  symlinkSync(path.join(root, "main.js"), path.join(root, "linked.js"));
}

const NAMES = [
  "server.key",
  "SERVER.KEY",
  "server.\u{212A}ey",
  "\u{17F}erver.\u{212A}EY",
  ".env",
  ".ENV",
  ".nativium/private/token",
  "folder/private/token",
  ...(isWindows
    ? [
        "server.key.",
        "server.key ",
        "server.key::$DATA",
        "SERVER~1.KEY",
        "server.\u{212A}ey.",
        "folder./private/token",
        "FOLDER~1/private/token",
      ]
    : ["linked.txt"]),
];
const QUERIES = [
  "",
  "?raw",
  "?import",
  "?import&raw",
  "?import&url&inline",
  "?import&worker&url",
  "?web-view",
];

const server = await createServer({
  root,
  configFile: false,
  logLevel: "silent",
  plugins: [nativium()],
});

beforeAll(async () => {
  await server.listen(0);
});

afterAll(async () => {
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

async function ask(address: string): Promise<Response> {
  const { port } = server.httpServer?.address() as AddressInfo;
  return fetch(`http://localhost:${port}${address}`);
}

function fsAddress(name: string): string {
  return path.posix.join(
    "/@fs",
    root.replaceAll("\\", "/"),
    encodeURIComponent(name).replaceAll("%2F", "/"),
  );
}

it("keeps private files to itself", async () => {
  const shown: Array<string> = [];
  for (const name of NAMES) {
    const plain = `/${encodeURIComponent(name).replaceAll("%2F", "/")}`;
    const addresses = [plain, fsAddress(name)].flatMap((address) =>
      QUERIES.map((query) => `${address}${query}`),
    );
    addresses.push(
      `/__nativium/worker?entry=${encodeURIComponent(path.join(root, name))}`,
    );
    for (const address of addresses) {
      const response = await ask(address);
      const text = await response.text();
      if (
        text.includes(SECRET) ||
        text.includes(Buffer.from(SECRET).toString("base64"))
      )
        shown.push(address.replace(root, ""));
    }
  }
  expect(shown).toEqual([]);
}, 60_000);

it("refuses a request whose parameter names a private file", async () => {
  for (const name of NAMES) {
    if (!existsSync(path.join(root, name))) continue;
    for (const suffix of ["", "?size=1", "?a?b", "#a"]) {
      const value = path.posix.join("/@fs", root.replaceAll("\\", "/"), name);
      const parameter = encodeURIComponent(`${value}${suffix}`);
      const response = await ask(`/_image?href=${parameter}&f=svg`);
      expect(response.status, `${name}${suffix}`).toBe(403);
    }
  }
});

it("serves the app's own files, through a link and with accents in their names", async () => {
  const addresses = [
    "/main.js",
    fsAddress("main.js"),
    `/${encodeURIComponent("r\u{E9}sum\u{E9}.txt")}`,
    `/main.js?href=${encodeURIComponent(fsAddress("main.js"))}`,
  ];
  if (!isWindows)
    addresses.push(
      "/linked.js",
      fsAddress("linked.js"),
      fsAddress("r\u{E9}sum\u{E9}.txt"),
    );
  for (const address of addresses) {
    const response = await ask(address);
    expect(await response.text(), address).toContain("ready");
  }
});

it("finds the listed name of a file", () => {
  const names = NAMES.slice(0, 4).filter((name) =>
    existsSync(path.join(root, name)),
  );
  for (const name of names)
    expect(listedName(root, name), name).toBe("server.key");
  expect(listedName(root, "main.js")).toBe("main.js");
});
