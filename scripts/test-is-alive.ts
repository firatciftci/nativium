import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    const state =
      process.platform === "linux"
        ? readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1)
        : execFileSync("ps", ["-o", "stat=", "-p", String(pid)], {
            encoding: "utf8",
          }).trimStart();
    return state?.startsWith("Z") !== true;
  } catch {
    return false;
  }
}
