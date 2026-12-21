import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { isPlanted } from "./scheduler/plant.ts";

export type Host = { platform: NodeJS.Platform; prefix: string };

export const HOST: Host = { platform: process.platform, prefix: "/" };
const SELECTED = "/var/db/xcode_select_link";
const XCODE = "/Applications/Xcode.app/Contents/Developer";
const TOOLS = "/Library/Developer/CommandLineTools";
const RECEIPTS = [
  "/Library/Apple/System/Library/Receipts",
  "/var/db/receipts",
].map((folder) => `${folder}/com.apple.pkg.CLTools_Executables.plist`);
const SYSTEM = "/System/Library/CoreServices/SystemVersion.plist";
const CRYPTEX = `/System/Cryptexes/OS${SYSTEM}`;
const UNREAD = /^(?:built )?unread \S+ (.+)$/s;

function valueIn(file: string, key: string): string {
  const data = readFileSync(file);
  const value = data.subarray(0, 6).equals(Buffer.from("bplist"))
    ? execFileSync(
        "/usr/bin/plutil",
        ["-extract", key, "raw", "-o", "-", file],
        { encoding: "utf8" },
      ).trim()
    : new RegExp(String.raw`<key>${key}</key>\s*<string>([^<]+)</string>`).exec(
        data.toString("utf8"),
      )?.[1];
  if (value == null || value === "") throw new Error(`${file} names no ${key}`);
  return value;
}

function developerFolder(prefix: string): string {
  const named = process.env.DEVELOPER_DIR;
  if (named != null && named !== "") {
    const inside = path.join(named, "Contents", "Developer");
    return existsSync(path.join(prefix, inside)) ? inside : named;
  }
  try {
    return readlinkSync(path.join(prefix, SELECTED));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return existsSync(path.join(prefix, XCODE)) ? XCODE : TOOLS;
  }
}

function xcodeBuild(prefix: string): string {
  const folder = path.resolve("/", developerFolder(prefix));
  if (folder !== TOOLS)
    return `Xcode ${valueIn(path.join(prefix, folder, "..", "version.plist"), "ProductBuildVersion")}`;
  const receipt = RECEIPTS.map((file) => path.join(prefix, file)).find((file) =>
    existsSync(file),
  );
  if (receipt == null)
    throw new Error(`no receipt names the version of ${folder}`);
  return `command line tools ${valueIn(receipt, "PackageVersion")}`;
}

function macBuild(prefix: string): string {
  const builds = [SYSTEM, CRYPTEX]
    .map((file) => path.join(prefix, file))
    .filter((file) => file === path.join(prefix, SYSTEM) || existsSync(file))
    .map((file) => valueIn(file, "ProductBuildVersion"));
  return `macOS ${builds.join(" ")}`;
}

function compilers(): string {
  return ["cc", "c++"]
    .map((name) =>
      execFileSync(name, ["--version"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim(),
    )
    .join("\n");
}

function orUnread(print: () => string): string {
  try {
    return print();
  } catch (error) {
    if (isPlanted("unread-as-constant")) return "unknown";
    return `unread ${randomUUID()} ${error instanceof Error ? error.message : String(error)}`;
  }
}

export function unreadIn(print: string): string | undefined {
  return UNREAD.exec(print)?.[1];
}

export function platformPrint({ platform, prefix }: Host): string {
  const own = `${process.version} ${platform} ${process.arch} ${os.release()}`;
  if (platform !== "darwin") return own;
  return orUnread(() =>
    [
      own,
      ...(isPlanted("unkeyed-macos") ? [] : [macBuild(prefix)]),
      ...(isPlanted("unkeyed-xcode") ? [] : [xcodeBuild(prefix)]),
    ].join(" "),
  );
}

export function compilerPrint(): string {
  return isPlanted("unkeyed-compiler") ? "" : orUnread(compilers);
}

export function buildTools({ platform, prefix }: Host): string {
  return [
    compilers(),
    ...(platform === "darwin" ? [xcodeBuild(prefix)] : []),
  ].join("\n");
}
