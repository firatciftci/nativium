import { randomBytes } from "node:crypto";
import {
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { env, pid } from "node:process";
import { HUB_PATH, TOKEN_PARAMETER } from "./protocol.ts";

const VARIABLE = "NATIVIUM_DEV_TOKEN";
const FILE = path.join(".nativium", "token");
const TOKEN = /^[\w-]{22,}$/;

function newToken(): string {
  return randomBytes(16).toString("base64url");
}

function sharedToken(): string | null {
  const token = env[VARIABLE] ?? "";
  if (token === "") return null;
  if (!TOKEN.test(token))
    throw new Error(
      `${VARIABLE} must be at least 22 letters, digits, dashes, or underscores`,
    );
  return token;
}

export function shareToken(token: string): void {
  env[VARIABLE] = token;
}

export function shareNewToken(): void {
  shareToken(sharedToken() ?? newToken());
}

function readToken(root: string): string | null {
  try {
    const token = readFileSync(path.join(root, FILE), "utf8").trim();
    return TOKEN.test(token) ? token : null;
  } catch {
    return null;
  }
}

function saveToken(root: string, token: string): string {
  const file = path.join(root, FILE);
  const draft = `${file}.${pid}.${newToken()}`;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(draft, token, { mode: 0o600, flag: "wx" });
  } catch {
    return token;
  }
  try {
    linkSync(draft, file);
    return token;
  } catch {
    const winner = readToken(root);
    if (winner != null) return winner;
    rmSync(file, { force: true });
    writeFileSync(file, token, { mode: 0o600 });
    return token;
  } finally {
    rmSync(draft, { force: true });
  }
}

export function projectToken(root: string): string {
  return sharedToken() ?? readToken(root) ?? saveToken(root, newToken());
}

export function savedToken(from: string): string | null {
  const shared = sharedToken();
  if (shared != null) return shared;
  let current = path.resolve(from);
  for (;;) {
    const token = readToken(current);
    if (token != null) return token;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function withToken(url: string, token = sharedToken()): string {
  if (token == null) return url;
  const address = new URL(url);
  address.searchParams.set(TOKEN_PARAMETER, token);
  return address.href;
}

export function hubURL(server: string): string {
  return withToken(new URL(HUB_PATH, server.replace(/^http/, "ws")).href);
}
