import type { AddressInfo } from "node:net";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";

const SECRET = "Zm9vYmFyc2VjcmV0dG9rZW";
const fixtures = fileURLToPath(
  new URL("../../core/test/fixtures/", import.meta.url),
);
mkdirSync(path.join(fixtures, ".scratch"), { recursive: true });
const root = mkdtempSync(path.join(fixtures, ".scratch", "worker-files-"));
cpSync(path.join(fixtures, "errors"), root, { recursive: true });
mkdirSync(path.join(root, ".nativium", "private"), { recursive: true });
writeFileSync(path.join(root, ".nativium", "private", "token"), SECRET);
writeFileSync(path.join(root, ".env"), `API_KEY="${SECRET}"\n`);
writeFileSync(path.join(root, "worker.js"), `postMessage("ready");\n`);
symlinkSync(path.join(root, ".nativium"), path.join(root, "alias"), "junction");

const server = await createServer({
  root,
  configFile: path.join(root, "vite.config.ts"),
  logLevel: "silent",
});

beforeAll(async () => {
  await server.listen(0);
});

afterAll(async () => {
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

async function served(address: string): Promise<string> {
  const { port } = server.httpServer?.address() as AddressInfo;
  const response = await fetch(`http://localhost:${port}${address}`);
  return response.text();
}

async function bundled(file: string): Promise<string> {
  return served(`/__nativium/worker?entry=${encodeURIComponent(file)}`);
}

it("bundles a worker of the app, and no file that the dev server keeps to itself", async () => {
  expect(await bundled(path.join(root, "worker.js"))).toContain("ready");
  for (const name of [
    ".nativium/private/token",
    ".NATIVIUM/private/token",
    ".nativium/private/to\u{212A}en",
    "alias/private/token",
    ".env",
  ])
    expect(await bundled(path.join(root, name)), name).not.toContain(SECRET);
}, 60_000);

it.each(["?web-view", "?import&web-view", "?worker", "?import&worker&url"])(
  "keeps private files from a request with %s",
  async (query) => {
    for (const name of [".nativium/private/token", ".env"])
      for (const address of [
        `/${name}`,
        path.posix.join("/@fs", root.replaceAll("\\", "/"), name),
      ])
        expect(await served(`${address}${query}`), address).not.toContain(
          SECRET,
        );
  },
);
