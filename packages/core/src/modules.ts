import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizePath } from "vite";

const EXT = path.extname(import.meta.filename);

export const SOURCE_ROOT = normalizePath(
  fileURLToPath(new URL(".", import.meta.url)),
);

export function modulePath(name: string): string {
  return `${SOURCE_ROOT}${name}${EXT}`;
}
