import type { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import type { Scheduler } from "./scheduler-fixture.ts";
import {
  cluster,
  CREDENTIAL,
  didHappen,
  fakeDevices,
  guarded,
  here,
  within,
} from "./scheduler-fixture.ts";
import { restoreLedger } from "./scheduler/install.ts";

const DEPLOY = [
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

function offered(quarantined: Record<string, string>): {
  name: string;
  host: string;
  online: boolean;
  slots: number;
  dims: Record<string, string>;
  devices: Record<string, unknown>;
  quarantined: Record<string, string>;
} {
  return {
    name: "w1",
    host: "w1-host",
    online: true,
    slots: 3,
    dims: {},
    devices: { "sn-android": { platform: "android", count: 1 } },
    quarantined,
  };
}

async function deployed(
  plant: string,
  fault: "worker" | "migration" | "device",
): Promise<{ exit: number | null; said: string; hosts: string; ran: boolean }> {
  const scheduler = await cluster(plant);
  const w1 = {
    child: await scheduler.worker(
      "w1",
      fault === "device"
        ? {
            devices: "sn-android=android:1",
            env: fakeDevices(scheduler.root).env,
          }
        : {},
    ),
  };
  if (fault === "migration") await scheduler.run(["--", "true"]).done;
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
  await within(job.done, 30_000);
  const hosts = ["coordinator", "w1"]
    .map((name) => `${name}=${readFileSync(path.join(dir, name), "utf8")}`)
    .join(" ");
  scheduler.stop();
  return {
    exit: deploy.exit ?? null,
    said,
    hosts,
    ran: job.output().includes("ran\n"),
  };
}

function holder(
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

function canaryHeld(plant: string): Array<string | null> {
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
      fastKeep: 7000, fits: {}, gateSlots: 3, reserve: 7000, reserveSource: "", lends: true, footprints: {},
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

async function holdDevice(scheduler: Scheduler): Promise<void> {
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
  void (async () => {
    for (;;) {
      try {
        const response = await fetch(
          `${scheduler.env.NATIVIUM_SCHEDULER_URL}/jobs/${id}/log?offset=0`,
          { headers },
        );
        await response.text();
        if (response.headers.has("x-exit")) return;
      } catch {
        return;
      }
    }
  })();
  await didHappen(
    () => /^job \d+ running device held device /m.test(scheduler.status()),
    30_000,
  );
}

async function canaryInside(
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

describe("the scheduler", () => {
  it("runs a deploy's canaries inside the gate job that holds a one-slot gate worker without waiting on its own slot, printing each canary's host, class, and job, and the controls that submit a canary there waits and that leave them unprinted show neither", async ({
    expect,
  }) => {
    const [kept, planted, unlogged] = await Promise.all([
      canaryInside(""),
      canaryInside("canary-own-slot"),
      canaryInside("canary-unlogged"),
    ]);
    expect(kept.result, kept.output).toBe("passed");
    expect(kept.output).toContain(
      "deploy canary: g-host gate is the deploy's own job 1, which holds its one slot and kept running through the switch",
    );
    for (const klass of ["background", "fast", "gate"])
      expect(kept.output).toMatch(
        new RegExp(
          String.raw`deploy canary: w1-host ${klass} ran as job \d+, exit 0`,
        ),
      );
    expect(planted.result).toBe("waited on itself");
    expect(unlogged.output).not.toContain("ran as job");
  }, 60_000);

  it("rolls a deploy back on every host when a canary job can't run on a worker of the new bundle, naming the canary and what it waited on, and the controls without the rollback leaves the bundle and that names the drain hides the cause", async ({
    expect,
  }) => {
    const [kept, planted, unnamed] = await Promise.all([
      deployed("", "worker"),
      deployed("no-rollback", "worker"),
      deployed("canary-drain-reason", "worker"),
    ]);
    expect(kept.exit, kept.said).not.toBe(0);
    expect(kept.said).toMatch(
      /deploy of new rolled back to the previous bundle and ledger on coordinator, w1: the canary failed: w1-host \w+ \(job \d+\) didn't start within 300 s, waiting on .*w1-host: its worker hasn't polled/,
    );
    expect(kept.hosts).toBe("coordinator=old w1=old");
    expect(kept.ran).toBe(true);
    expect(planted.hosts).toBe("coordinator=new w1=new");
    expect(unnamed.said).toContain(
      "waiting on the scheduler is draining for a deploy",
    );
  }, 180_000);

  it("rolls a deploy back when a device canary can't lease a device its host offered healthy before the switch, naming the lease it waited on, and the control that excuses every device canary keeps the new bundle", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      deployed("", "device"),
      deployed("device-canary-excused", "device"),
    ]);
    expect(kept.exit).not.toBe(0);
    expect(kept.said).toMatch(
      /rolled back to the previous bundle and ledger on coordinator, w1: the canary failed: w1-host device on sn-android \(job \d+\) didn't start within 300 s, waiting on .*w1-host: device sn-android is leased by job \d+ \(device held device/,
    );
    expect(kept.hosts).toBe("coordinator=old w1=old");
    expect(planted.exit, planted.said).toBe(0);
    expect(planted.said).toMatch(
      /deploy canary: w1-host device on sn-android \(job \d+\) didn't start within 300 s, waiting on .*; planted, so it doesn't count against the deploy/,
    );
    expect(planted.hosts).toBe("coordinator=new w1=new");
  }, 180_000);

  it("holds a canary only on a device lease or a low memory level, past the disk floor, memory estimates, the gate's kept slots, and the kept fast floor, and the control that holds canaries to data blockers leaves it blocked", ({
    expect,
  }) => {
    const [free, leased, low] = canaryHeld("");
    expect(free).toBeNull();
    expect(leased).toMatch(/^w1-host: device sn-android is leased by job 2/);
    expect(low).toBe("w1-host: its memory level is 10, below 40");
    expect(canaryHeld("canary-data-blockers")[0]).not.toBeNull();
  });

  it("excuses a device canary whose device an agent's job leases, but not one another canary leases, and the control that excuses no lease returns none", async ({
    expect,
  }) => {
    const { leasedBy } = await import("./scheduler/install.ts");
    const agent = holder(7, false);
    expect(leasedBy([agent], "w1", "sn-android")).toBe(
      "sn-android is leased by job 7 (device 7), an agent's run, as a device down before the switch would be",
    );
    expect(leasedBy([holder(8, true)], "w1", "sn-android")).toBeNull();
    expect(leasedBy([agent], "w2", "sn-android")).toBeNull();
    process.env.NATIVIUM_SCHEDULER_PLANT = "lease-not-excused";
    const planted = leasedBy([agent], "w1", "sn-android");
    delete process.env.NATIVIUM_SCHEDULER_PLANT;
    expect(planted).toBeNull();
  });

  it("excuses a device canary only for a device its host had down or didn't offer before the switch", async ({
    expect,
  }) => {
    const { downBefore } = await import("./scheduler/install.ts");
    expect(downBefore([offered({})], "w1", "sn-android")).toBeNull();
    expect(
      downBefore(
        [offered({ "sn-android": "adb: offline" })],
        "w1",
        "sn-android",
      ),
    ).toBe("sn-android was quarantined before the switch: adb: offline");
    expect(downBefore([offered({})], "w1", "sn-android-2")).toBe(
      "w1 didn't offer sn-android-2 before the switch",
    );
    expect(downBefore([], "w1", "sn-android")).toBe(
      "w1 was offline before the switch",
    );
  });

  it("rolls a deploy back, restoring the ledger it backed up, when its migration breaks status, and the control without the rollback leaves status broken", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      deployed("", "migration"),
      deployed("no-rollback", "migration"),
    ]);
    expect(kept.exit, kept.said).not.toBe(0);
    expect(kept.said).toMatch(
      /rolled back to the previous bundle and ledger on coordinator, w1: the canary failed: .*status/,
    );
    expect(kept.ran, kept.said).toBe(true);
    expect(planted.ran).toBe(false);
  }, 180_000);
});
