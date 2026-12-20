import { readFileSync } from "node:fs";
import path from "node:path";
import { isPlanted } from "./shared.ts";

export function cgroupMemory(group: string): number {
  if (group === "" && !isPlanted("root-cgroup")) return 0;
  const stat = readFileSync(
    path.join("/sys/fs/cgroup", group, "memory.stat"),
    "utf8",
  );
  let bytes = 0;
  for (const entry of stat.split("\n")) {
    const [key, value] = entry.split(" ", 2);
    if (key === "anon" || key === "shmem") bytes += Number(value);
  }
  return bytes / 1024 / 1024;
}
