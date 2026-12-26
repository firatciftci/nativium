import type { Plugin } from "vite";
import {
  BUILD_MANIFEST,
  INTL_SCRIPT,
  LICENSES,
} from "@nativium/core/internal/build";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { normalizePath } from "vite";
import { firstAddress } from "./integrations.ts";
import { WORKERS_FILE } from "./workers.ts";

const OWN_FOLDERS = ["__nativium/", "intl/"];
const OWN_FILES = new Set([
  BUILD_MANIFEST,
  INTL_SCRIPT.slice(1),
  LICENSES,
  "main.js.map",
]);

function filesIn(folder: string): Array<string> {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((file) => statSync(path.join(folder, file)).isFile())
    .map((file) => normalizePath(file));
}

function move(from: string, to: string, file: string): void {
  const target = path.join(to, file);
  mkdirSync(path.dirname(target), { recursive: true });
  renameSync(path.join(from, file), target);
}

export function baseFiles(): Plugin {
  return {
    name: "nativium:base-files",
    apply: "build",
    writeBundle: {
      order: "post",
      handler({ dir = "" }, bundle) {
        const { base, build, publicDir } = this.environment.config;
        const folder = firstAddress(base).slice(1);
        if (folder === "") return;
        const files = new Set(
          publicDir !== "" && build.copyPublicDir && existsSync(publicDir)
            ? filesIn(publicDir)
            : [],
        );
        for (const { type, fileName } of Object.values(bundle))
          if (
            type === "asset" &&
            !OWN_FILES.has(fileName) &&
            OWN_FOLDERS.every((own) => !fileName.startsWith(own))
          )
            files.add(fileName);
        const aside = mkdtempSync(path.join(dir, "base-"));
        const moved = [...files].filter((file) =>
          existsSync(path.join(dir, file)),
        );
        for (const file of moved) move(dir, aside, file);
        for (const file of moved) move(aside, path.join(dir, folder), file);
        rmSync(aside, { recursive: true });
        const manifest = path.join(dir, WORKERS_FILE);
        const workers = JSON.parse(
          readFileSync(manifest, "utf8"),
        ) as Array<string>;
        writeFileSync(
          manifest,
          JSON.stringify(
            workers.map((file) => (files.has(file) ? folder + file : file)),
          ),
        );
      },
    },
  };
}
