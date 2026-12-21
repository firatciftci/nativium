import { spawnSync } from "node:child_process";
import process from "node:process";
import type { Supervisor } from "./scheduler-held-fixture.ts";

if (process.platform === "linux")
  process.env.XDG_RUNTIME_DIR ??= `/run/user/${process.getuid?.() ?? 0}`;

export const hasSystemd =
  process.platform === "linux" &&
  spawnSync("systemd-run", ["--user", "--quiet", "--wait", "true"]).status ===
    0;

export const SUPERVISORS: Array<Supervisor> = hasSystemd
  ? ["group", "systemd"]
  : ["group"];
