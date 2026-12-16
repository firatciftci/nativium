import fs from "node:fs";
import module from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";

const KEY = Symbol.for("nativium.tempFolders");

function track(): Array<string> {
  const folders: Array<string> = [];
  const keep = <T>(folder: T): T => {
    const name = String(folder);
    if (name.startsWith(`${os.tmpdir()}${path.sep}`)) folders.push(name);
    return folder;
  };
  const { mkdtempSync } = fs;
  const { mkdtemp } = fs.promises;
  fs.mkdtempSync = ((...args: Parameters<typeof mkdtempSync>) =>
    keep(mkdtempSync(...args))) as typeof mkdtempSync;
  fs.promises.mkdtemp = (async (...args: Parameters<typeof mkdtemp>) =>
    keep(await mkdtemp(...args))) as typeof mkdtemp;
  module.syncBuiltinESMExports();
  return folders;
}

const tracked = Reflect.get(globalThis, KEY) as Array<string> | undefined;
const folders = tracked ?? track();
Reflect.set(globalThis, KEY, folders);

afterAll(() => {
  for (const folder of folders.splice(0))
    fs.rmSync(folder, { recursive: true, force: true });
});
