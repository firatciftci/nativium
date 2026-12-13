import type { Rolldown } from "vite";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export function optimizerPlugin(
  file: string,
  plugin: Rolldown.Plugin,
): Rolldown.Plugin {
  const stamp = createHash("sha256")
    .update(readFileSync(file))
    .digest("hex")
    .slice(0, 8);
  return { ...plugin, name: `${plugin.name}@${stamp}` };
}
