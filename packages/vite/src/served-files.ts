import type { IncomingMessage } from "node:http";
import type { ViteDevServer } from "vite";
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { isFileLoadingAllowed, normalizePath } from "vite";
import { addressOf } from "./guard.ts";
import { within } from "./workers.ts";

type FileRules = { root: string; fsDenyGlob?: (file: string) => boolean };

const PLAIN_NAME = /^(?:[^~:\P{ASCII}]*[^~:. \P{ASCII}])?$/u;
const FS_PREFIX = "/@fs/";

function codeOf(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : null;
}

function isMissing(error: unknown): boolean {
  return ["ENOENT", "ENOTDIR"].includes(String(codeOf(error)));
}

export function listedName(folder: string, name: string): string {
  let names: Array<string>;
  try {
    names = readdirSync(folder);
  } catch {
    return name.normalize("NFKC").replace(/[. ]+$/, "");
  }
  if (names.includes(name)) return name;
  const { dev, ino } = lstatSync(path.join(folder, name), { bigint: true });
  const listed = names.find((other) => {
    const found = lstatSync(path.join(folder, other), {
      bigint: true,
      throwIfNoEntry: false,
    });
    return found?.ino === ino && found.dev === dev;
  });
  if (listed == null) throw new Error(`${folder} doesn't list ${name}`);
  return listed;
}

function resolved(file: string): string {
  try {
    return realpathSync.native(file);
  } catch (error) {
    if (isMissing(error)) throw error;
    return realpathSync(file);
  }
}

function nameOnDisk(file: string): string {
  const real = resolved(file);
  const { root } = path.parse(real);
  let found = root;
  for (const name of real.slice(root.length).split(path.sep))
    found = path.join(
      found,
      PLAIN_NAME.test(name) ? name : listedName(found, name),
    );
  return found;
}

function openedFile(root: string, file: string): string {
  const opened = nameOnDisk(file);
  const relative = within(nameOnDisk(root), opened);
  return normalizePath(relative == null ? opened : path.join(root, relative));
}

export function judgeOpenedFiles(config: FileRules): void {
  const isDenied = config.fsDenyGlob;
  if (isDenied == null)
    throw new Error(
      "@nativium/vite doesn't know how this version of Vite keeps private files from the network; install the version that @nativium/vite asks for",
    );
  config.fsDenyGlob = (file) => {
    if (isDenied(file)) return true;
    try {
      return isDenied(openedFile(config.root, file));
    } catch (error) {
      return !isMissing(error);
    }
  };
}

export function doesNamePrivateFile(
  server: ViteDevServer,
  request: IncomingMessage,
): boolean {
  const { config } = server.environments.client;
  const isAllowed = (name: string): boolean =>
    isFileLoadingAllowed(
      config,
      normalizePath(/^\/[a-z]:/i.test(name) ? name.slice(1) : name),
    );
  const values = addressOf(request)?.searchParams.values() ?? [];
  for (const value of values) {
    if (!value.startsWith(FS_PREFIX)) continue;
    const name = value.slice(FS_PREFIX.length - 1);
    const query = name.lastIndexOf("?");
    const names = [name, name.split(/[?#]/, 1)[0] ?? ""];
    if (query !== -1) names.push(name.slice(0, query));
    if (names.some((file) => !isAllowed(file))) return true;
  }
  return false;
}
