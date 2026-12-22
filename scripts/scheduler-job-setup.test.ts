import { describe, it } from "vitest";
import type { JobSetup } from "./scheduler/job-setup.ts";
import { setupPrint } from "./scheduler/job-setup.ts";

const SETUP: JobSetup = {
  tmp: "/var/tmp/nvj-abcdef-<id>-<attempt>",
  tmpMode: 0o700,
  supervisor: "systemd",
  slice: "nativium-jobs.slice",
  sliceMemory: 20_000,
  swap: 0,
  killMode: "control-group",
  stopGrace: 20_000,
  cap: 1500,
  tiers: {
    gate: { weight: 100, nice: 0 },
    fast: { weight: 50, nice: 5 },
    device: { weight: 50, nice: 5 },
    background: { weight: 10, nice: 10 },
  },
  head: ["[ -f ~/.profile ] && . ~/.profile", "infra() { exit 75; }"],
  nodeCheck: "[ ! -f .node-version ]",
  launcher: "sh -c 'sh run.sh'\n",
  jobLauncher: "exec /bin/sh start.sh\n",
  hash: "const hash = 1;",
};

function changed(value: unknown): unknown {
  if (typeof value === "string") return `${value} changed`;
  if (typeof value === "number") return value + 1;
  if (Array.isArray(value)) return [...(value as Array<unknown>), "changed"];
  return { ...(value as Record<string, unknown>), changed: true };
}

describe("a job setup", () => {
  it("prints the same 16 hex digits for the same setup whatever its field order, and a different print when any one field changes, a nested tier included, except the slice's memory, which follows the host's baseline as a job's own grant does and reaches no test, so the control that hashes a constant misses every change", ({
    expect,
  }) => {
    const print = setupPrint(SETUP);
    expect(print).toMatch(/^[0-9a-f]{16}$/);
    const reordered = Object.fromEntries(
      Object.entries(SETUP).toReversed(),
    ) as JobSetup;
    expect(setupPrint(reordered)).toBe(print);
    const unchanged: Array<string> = [];
    for (const key of Object.keys(SETUP) as Array<keyof JobSetup>)
      if (setupPrint({ ...SETUP, [key]: changed(SETUP[key]) }) === print)
        unchanged.push(key);
    const nested: JobSetup = {
      ...SETUP,
      tiers: { ...SETUP.tiers, background: { weight: 10, nice: 9 } },
    };
    if (setupPrint(nested) === print) unchanged.push("tiers.background.nice");
    expect(unchanged).toEqual(["sliceMemory"]);
  });
});
