import type { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import type { Scheduler } from "./scheduler-fixture.ts";
import { ranTo } from "./probe.ts";
import {
  cluster,
  CREDENTIAL,
  fakeDevices,
  followed,
  guarded,
  here,
  reached,
  within,
} from "./scheduler-fixture.ts";
import { restoreLedger } from "./scheduler/install.ts";

export const DEPLOY = [
  'import { existsSync, readFileSync, writeFileSync } from "node:fs";',
  'import path from "node:path";',
  "const [install, dir, state] = process.argv.slice(1);",
  "const { backupLedger, converge } = await import(install);",
  "const pause = new Int32Array(new SharedArrayBuffer(4));",
  "const file = (name) => path.join(dir, name);",
  'const handshake = (name) => { writeFileSync(file(name), ""); while (!existsSync(file(name + "-done"))) Atomics.wait(pause, 0, 0, 50); };',
  'const target = (name, save) => ({ name, wanted: "new", read: () => readFileSync(file(name), "utf8"), stage: () => {}, save, apply: () => { handshake(name + "-apply"); writeFileSync(file(name), "new"); }, restore: () => { handshake(name + "-restore"); writeFileSync(file(name), "old"); } });',
  'await converge([target("coordinator", () => backupLedger(state)), target("w1", () => {})], "new");',
].join(" ");

export function offered(quarantined: Record<string, string>): {
  name: string;
  host: string;
  online: boolean;
  seen: number;
  slots: number;
  dims: Record<string, string>;
  devices: Record<string, unknown>;
  quarantined: Record<string, string>;
} {
  return {
    name: "w1",
    host: "w1-host",
    online: true,
    seen: 0,
    slots: 3,
    dims: {},
    devices: { "sn-android": { platform: "android", count: 1 } },
    quarantined,
  };
}

function endedCanary(
  ledger: string,
): { exit: number | null; said: string } | undefined {
  const db = new DatabaseSync(ledger, { readOnly: true });
  try {
    const job = db
      .prepare(
        "SELECT id, exit FROM jobs WHERE json_extract(spec, '$.label') = 'deploy canary device'",
      )
      .get() as { id: number; exit: number | null } | undefined;
    if (job == null) return undefined;
    const chunks = db
      .prepare("SELECT data FROM chunks WHERE job = ? ORDER BY start")
      .all(job.id) as Array<{ data: Uint8Array }>;
    const said = chunks.map(({ data }) => new TextDecoder().decode(data));
    return { exit: job.exit, said: said.join("") };
  } finally {
    db.close();
  }
}

type Fault = "worker" | "migration" | "device" | "held" | "held-once" | "busy";

function optionsOf(
  fault: Fault,
  env: Record<string, string>,
): {
  slots?: number;
  devices?: string;
  unit?: string;
  env?: Record<string, string>;
} {
  if (fault === "busy") return { slots: 1 };
  if (fault === "worker" || fault === "migration") return {};
  return {
    devices: "sn-android=android:1",
    env,
    ...(fault !== "device" && { unit: "emu@" }),
  };
}

async function holdSlot(scheduler: Scheduler): Promise<void> {
  scheduler.run(["--label", "a long compile", "--", "sleep", "45"]);
  await reached(
    () => /^job \d+ running .*a long compile /m.test(scheduler.status()),
    60_000,
    () => scheduler.status(),
  );
}

export async function deployed(
  plant: string,
  fault: Fault,
): Promise<{
  exit: number | null;
  said: string;
  hosts: string;
  ran: boolean;
  output: string;
  canary: { exit: number | null; said: string } | undefined;
}> {
  const scheduler = await cluster(plant);
  const devices = fakeDevices(scheduler.root);
  if (fault === "held") {
    const units = path.join(devices.state, "units");
    mkdirSync(units);
    writeFileSync(path.join(units, "emu@sn-android"), "");
    writeFileSync(path.join(devices.state, "stuck-unit"), "");
  } else if (fault === "held-once")
    for (const check of ["mute-1", "mute-2"])
      writeFileSync(path.join(devices.state, check), "");
  const w1 = {
    child: await scheduler.worker("w1", optionsOf(fault, devices.env)),
  };
  if (fault === "busy") await holdSlot(scheduler);
  else if (fault === "migration") {
    const seed = scheduler.run(["--", "echo", "seeded"]);
    ranTo({ exit: await seed.done, output: seed.output() }, "seeded");
  }
  const dir = path.join(scheduler.root, "hosts");
  mkdirSync(dir);
  for (const name of ["coordinator", "w1"])
    writeFileSync(path.join(dir, name), "old");
  const state = path.join(scheduler.root, "state");
  const deployer = guarded(
    [
      "--input-type=module",
      "-e",
      DEPLOY,
      path.join(here, "install.ts"),
      dir,
      state,
    ],
    {
      env: { ...scheduler.env, NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  let said = "";
  deployer.stderr?.on("data", (data: Buffer) => {
    said += data.toString();
  });
  const deploy = { exit: undefined as number | null | undefined };
  deployer.on("exit", (code) => {
    deploy.exit = code;
  });
  const restarted = async (between: () => void): Promise<void> => {
    try {
      await scheduler.restart(300, "SIGTERM", between);
    } catch {}
  };
  const steps: Record<string, () => Promise<void>> = {
    "coordinator-apply": async () => {
      if (fault === "migration")
        await restarted(() => {
          const db = new DatabaseSync(path.join(state, "ledger.db"));
          db.exec("UPDATE jobs SET spec = 'not json' WHERE id = 1");
          db.close();
        });
    },
    "coordinator-restore": async () => {
      if (fault === "migration") await restarted(() => restoreLedger(state));
    },
    "w1-apply": async () => {
      if (fault === "worker") w1.child.kill("SIGKILL");
      else if (fault === "device") await holdDevice(scheduler);
    },
    "w1-restore": async () => {
      if (fault === "worker") w1.child = await scheduler.worker("w1");
    },
  };
  const deadline = Date.now() + 120_000;
  while (deploy.exit === undefined && Date.now() < deadline) {
    for (const [step, act] of Object.entries(steps)) {
      const asked = path.join(dir, step);
      const done = path.join(dir, `${step}-done`);
      if (!existsSync(asked) || existsSync(done)) {
        continue;
      }

      await act();
      writeFileSync(done, "");
    }
    await delay(50);
  }
  const job = scheduler.run(["--wait", "60", "--", "echo", "ran"]);
  await within(job, 60_000);
  const hosts = ["coordinator", "w1"]
    .map((name) => `${name}=${readFileSync(path.join(dir, name), "utf8")}`)
    .join(" ");
  const ledger = path.join(state, "ledger.db");
  await reached(
    () => endedCanary(ledger)?.exit !== null,
    10_000,
    () => scheduler.status(),
  );
  scheduler.stop();
  return {
    canary: endedCanary(ledger),
    exit: deploy.exit ?? null,
    said,
    hosts,
    ran: job.output().includes("ran\n"),
    output: job.output(),
  };
}

export function holder(
  id: number,
  isCanary: boolean,
): {
  id: number;
  label: string;
  worker: string;
  state: "running";
  canary: boolean;
  devices: Array<string>;
} {
  return {
    id,
    label: `device ${id}`,
    worker: "w1",
    state: "running",
    canary: isCanary,
    devices: ["sn-android"],
  };
}

export function canaryHeld(plant: string): Array<string | null> {
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = (id, cls, state, memory, extra = {}) => ({
      id, class: cls, label: cls + " " + id, state, dims: {}, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory, declared: memory, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "w1", attempt: state === "queued" ? 0 : 1, workers: null, fitted: true, skipped: [],
      submitted: now, started: state === "queued" ? null : now, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: state === "queued" ? null : memory, given: null, preempted: null, lost: null, disk: null, ...extra,
    });
    const worker = (extra = {}) => ({
      name: "w1", host: "w1-host", remote: "", cpus: 12, dims: {}, toolchain: {}, devices: { "sn-android": { platform: "android", count: 1 } },
      quarantined: {}, slots: 4, capacity: 8000, level: 100, seen: now, parts: [], optional: [], floor: 0, estimates: {}, floors: {},
      fastKeep: 7000, fits: {}, gateSlots: 3, reserve: 7000, reserveSource: "", lends: true, footprints: {}, cores: {},
      disk: { free: 0, total: 1000000 }, diskFloor: 50000, diskSource: "planted", ...extra,
    });
    const canary = (devices = []) => job(50, "device", "queued", 9000, { canary: true, devices });
    const running = [job(1, "gate", "running", 7500)];
    const leased = [job(2, "device", "running", 100, { devices: ["sn-android"] })];
    process.stdout.write(JSON.stringify([
      ledger.blocker(canary(), worker(), running, now),
      ledger.blocker(canary(["sn-android"]), worker(), leased, now),
      ledger.blocker(canary(), worker({ level: 10 }), [], now),
    ]));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as Array<string | null>;
}

export async function holdDevice(scheduler: Scheduler): Promise<void> {
  const headers = {
    authorization: `Bearer ${scheduler.env.NATIVIUM_SCHEDULER_TOKEN}`,
  };
  const submitted = await fetch(
    `${scheduler.env.NATIVIUM_SCHEDULER_URL}/jobs`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        class: "device",
        label: "held device",
        devices: ["sn-android"],
        command: ["sleep", "60"],
        memory: 50,
        limit: 1200,
        wait: 60,
        canary: true,
        credential: CREDENTIAL,
      }),
    },
  );
  const { id } = (await submitted.json()) as { id: number };
  followed(scheduler, id);
  await reached(
    () => /^job \d+ running device held device /m.test(scheduler.status()),
    60_000,
    () => scheduler.status(),
  );
}

export async function canaryInside(
  plant: string,
): Promise<{ result: string; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("g", { dims: "role=gate", slots: 1 });
  await scheduler.worker("w1");
  const gate = scheduler.run(
    [
      "--class",
      "gate",
      "--dim",
      "role=gate",
      "--",
      "env",
      `NATIVIUM_SCHEDULER_PLANT=${plant}`,
      `NATIVIUM_SCHEDULER_GATE_CREDENTIAL=${CREDENTIAL}`,
      process.execPath,
      "--input-type=module",
      "-e",
      `const { canary } = await import(${JSON.stringify(path.join(here, "install.ts"))}); console.log("canary", JSON.stringify(await canary(["g", "w1"])));`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  const watch = { isOn: true };
  const waited = (async (): Promise<boolean> => {
    while (watch.isOn) {
      if (
        /queued gate deploy canary gate[^\n]*g-host: all 1 slots are taken by job 1 /.test(
          scheduler.status(),
        )
      )
        return true;
      await delay(100);
    }
    return false;
  })();
  const ended = (async (): Promise<boolean> => {
    await gate.done;
    return false;
  })();
  const isWaiting = await Promise.race([ended, waited]);
  watch.isOn = false;
  await waited;
  scheduler.stop();
  const output = gate.output();
  return {
    result: isWaiting
      ? "waited on itself"
      : output.includes("canary []")
        ? "passed"
        : "failed",
    output,
  };
}
