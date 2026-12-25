import path from "node:path";
import { fileURLToPath } from "node:url";

const EXT = path.extname(import.meta.filename);

export function forwardSlashes(file: string): string {
  return file.replaceAll("\\", "/");
}

export const SOURCE_ROOT = path.posix.normalize(
  forwardSlashes(fileURLToPath(new URL(".", import.meta.url))),
);

export function modulePath(name: string): string {
  return `${SOURCE_ROOT}${name}${EXT}`;
}
