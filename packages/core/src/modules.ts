import path from "node:path";
import { fileURLToPath } from "node:url";

const EXT = path.extname(import.meta.filename);

export const SOURCE_ROOT = path.posix.normalize(
  fileURLToPath(new URL(".", import.meta.url)).replaceAll("\\", "/"),
);

export function modulePath(name: string): string {
  return `${SOURCE_ROOT}${name}${EXT}`;
}
