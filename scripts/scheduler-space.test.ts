import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";
import type { Scheduler } from "./scheduler-fixture.ts";
import {
  cluster,
  didHappen,
  fakeDevices,
  staged,
} from "./scheduler-fixture.ts";

async function post(
  scheduler: Scheduler,
  spec: Record<string, unknown>,
): Promise<{ status: number; body: { id?: number; error?: string } }> {
  const response = await fetch(`${scheduler.env.NATIVIUM_SCHEDULER_URL}/jobs`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${scheduler.env.NATIVIUM_SCHEDULER_TOKEN}`,
    },
    body: JSON.stringify(spec),
  });
  return {
    status: response.status,
    body: (await response.json()) as { id?: number; error?: string },
  };
}

function jobLine(scheduler: Scheduler, id: number): string {
  return (
    scheduler
      .status()
      .split("\n")
      .find((line) => line.startsWith(`job ${id} `)) ?? ""
  );
}

async function floorCheck(
  plant: string,
  free: number,
  seeded: number | null,
): Promise<{ queued: string; status: string; ran: string }> {
  const scheduler = await cluster(plant);
  if (seeded != null)
    await scheduler.restart(300, "SIGKILL", () => {
      const db = new DatabaseSync(
        path.join(scheduler.root, "state", "ledger.db"),
      );
      const insert = db.prepare(
        "INSERT INTO jobs (spec, state, worker, attempt, submitted, started, ended, exit, disk) VALUES (?, 'done', 'w1', 1, ?, ?, ?, 0, ?)",
      );
      const now = Date.now();
      for (let round = 0; round < 5; round++)
        insert.run(
          JSON.stringify({
            label: "grower",
            class: "fast",
            dims: {},
            devices: [],
            checkout: null,
            commit: null,
            tree: null,
            staged: null,
            toolchain: {},
            limit: 60,
            memory: 0,
            command: ["true"],
            env: {},
            nice: 0,
            wait: 60,
          }),
          now,
          now,
          now,
          seeded,
        );
      db.close();
    });
  writeFileSync(path.join(scheduler.root, "w1-disk"), `${free} 1000000`);
  await scheduler.worker("w1", { slots: 1 });
  const marker = path.join(scheduler.root, "ran");
  const { body } = await post(scheduler, {
    class: "fast",
    label: "agent",
    command: ["sh", "-c", `touch ${marker}`],
    wait: 1800,
  });
  const id = body.id ?? 0;
  await didHappen(
    () => existsSync(marker) || jobLine(scheduler, id).includes("disk"),
    10_000,
  );
  const queued = existsSync(marker) ? "ran" : jobLine(scheduler, id);
  const status = scheduler.status();
  writeFileSync(path.join(scheduler.root, "w1-disk"), "500000 1000000");
  await didHappen(() => existsSync(marker), 10_000);
  scheduler.stop();
  return { queued, status, ran: existsSync(marker) ? "ran" : "still queued" };
}

describe("disk admission", () => {
  it("queues an agent below the host's disk floor, naming the disk, starts it once disk frees, and shows free disk in status; the planted control admits it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      floorCheck("", 17_000, null),
      floorCheck("no-disk-floor", 17_000, null),
    ]);
    expect(kept.queued).toContain(
      "w1-host: 17.0 GB of disk is free, below the 18.0 GB agent floor (10000 MB margin + 1 slots × 8000 MB",
    );
    expect(kept.status).toContain(
      "disk: 17.0 GB free of 1000.0 GB; agents need 18.0 GB free",
    );
    expect(kept.ran).toBe("ran");
    expect(planted.queued).toBe("ran");
  });

  it("raises the floor once a label's checkout grew more than the static footprint in 5 jobs; the planted static floor admits the job", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      floorCheck("", 18_500, 9000),
      floorCheck("static-disk-floor", 18_500, 9000),
    ]);
    expect(kept.queued).toContain("below the 19.0 GB");
    expect(kept.status).toContain(
      "the largest measured is grower at 9000 MB from 5 jobs",
    );
    expect(planted.queued).toBe("ran");
  });

  it("refuses a checkout name that leaves the checkouts root; the planted control accepts it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all(
      ["", "any-checkout"].map(async (plant) => {
        const scheduler = await cluster(plant);
        const result = await post(scheduler, {
          class: "fast",
          command: ["true"],
          checkout: "../legacy",
          commit: "0".repeat(40),
        });
        scheduler.stop();
        return result;
      }),
    );
    expect(kept?.status).toBe(400);
    expect(kept?.body.error).toContain(
      "a checkout is a folder name inside the worker's checkouts root",
    );
    expect(planted?.status).toBe(200);
  });

  it("records how much a job's checkout grew after the job ends and shows it in status", async ({
    expect,
  }) => {
    const shown = { value: "" };
    const { exit, log } = await staged(
      "",
      { ".gitignore": "target/\n", "source.txt": "kept\n" },
      [
        "sh",
        "-c",
        "mkdir -p target && head -c 3000000 /dev/zero > target/blob",
      ],
      {
        after: async (scheduler) => {
          await didHappen(
            () => scheduler.status().includes("its checkout grew"),
            10_000,
          );
          shown.value = scheduler.status();
        },
      },
    );
    expect(exit, log).toBe(0);
    const grew = Number(
      /its checkout grew (\d+) MB/.exec(shown.value)?.[1] ?? -1,
    );
    expect(grew, shown.value).toBeGreaterThanOrEqual(2);
  });
});

type Planted = {
  reclaimed: Array<string>;
  kept: Array<string>;
  status: string;
};

function repo(
  dir: string,
  mirror: string | null,
  extra: (git: (args: Array<string>) => string) => void = () => {},
): void {
  mkdirSync(path.join(dir, "target"), { recursive: true });
  const git = (args: Array<string>): string =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: dir, encoding: "utf8" },
    ).trim();
  writeFileSync(path.join(dir, ".gitignore"), "target/\n");
  writeFileSync(path.join(dir, "source.txt"), "kept\n");
  writeFileSync(path.join(dir, "target", "blob"), Buffer.alloc(3_000_000, 1));
  git(["init", "-q"]);
  git(["add", "-A"]);
  git(["commit", "-qm", path.basename(dir)]);
  if (mirror != null)
    git([
      "push",
      "-q",
      mirror,
      `HEAD:refs/snapshots/${git(["rev-parse", "HEAD"])}`,
    ]);
  extra(git);
}

async function reclaimRun(
  plant: string,
  free: number,
  settled: number,
  unit = 30_000,
): Promise<Planted> {
  const scheduler = await cluster(plant);
  const dir = path.join(scheduler.root, "w1");
  const checkouts = path.join(dir, "checkouts");
  const mirror = path.join(dir, "mirror.git");
  mkdirSync(checkouts, { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", mirror]);
  const names = ["older", "newer", "busy", "dirty", "untracked", "unpushed"];
  for (const name of names) {
    const at = path.join(checkouts, name);
    mkdirSync(at);
    switch (name) {
      case "unpushed": {
        repo(at, null);
        break;
      }
      case "dirty": {
        repo(at, mirror, () => {
          writeFileSync(path.join(at, "source.txt"), "edited\n");
        });
        break;
      }
      case "untracked": {
        repo(at, mirror, () => {
          writeFileSync(path.join(at, "notes.txt"), "someone's work\n");
        });
        break;
      }
      default: {
        repo(at, mirror);
      }
    }
  }
  const now = Date.now();
  writeFileSync(
    path.join(dir, "checkouts.json"),
    JSON.stringify(
      Object.fromEntries(
        names.map((name, index) => [
          name,
          { size: 2, end: now - (names.length - index) * 60_000, commit: null },
        ]),
      ),
    ),
  );
  await post(scheduler, {
    class: "fast",
    command: ["true"],
    dims: { pool: "elsewhere" },
    checkout: "busy",
    commit: "0".repeat(40),
    wait: 1800,
  });
  writeFileSync(
    path.join(scheduler.root, "w1-disk"),
    `${free} 1000000 ${unit}`,
  );
  await scheduler.worker("w1", { slots: 1 });
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  await didHappen(
    () =>
      [...log().matchAll(/worker: (?:reclaimed|kept checkout)/g)].length >=
      settled,
    15_000,
  );
  await didHappen(() => scheduler.status().includes("reclaimed build"), 5000);
  const status = scheduler.status();
  scheduler.stop();
  const reclaimed = [
    ...log().matchAll(/reclaimed \d+ MB of build output from checkout (\S+):/g),
  ].map(([, name = ""]) => name);
  const kept = names.filter((name) =>
    existsSync(path.join(checkouts, name, "target", "blob")),
  );
  for (const name of names)
    if (!existsSync(path.join(checkouts, name, "source.txt")))
      reclaimed.push(`${name} lost its source`);
  return { reclaimed, kept, status };
}

describe("disk reclaim", () => {
  it("reclaims build output only from idle, clean, pushed checkouts, least recently used first, keeps source, and shows it in status; each planted control reclaims a kept one", async ({
    expect,
  }) => {
    const [kept, held, unclean, unpushed] = await Promise.all([
      reclaimRun("", 1000, 5),
      reclaimRun("reclaim-held", 1000, 6),
      reclaimRun("reclaim-unclean", 1000, 6, 10_000),
      reclaimRun("reclaim-unpushed", 1000, 6),
    ]);
    expect(kept.reclaimed).toEqual(["older", "newer"]);
    expect(kept.kept).toEqual(["busy", "dirty", "untracked", "unpushed"]);
    expect(kept.status).toContain(
      "reclaimed build output from 2 checkouts in the last 24 h",
    );
    expect(held.reclaimed).toContain("busy");
    expect(unclean.reclaimed).toEqual(
      expect.arrayContaining(["dirty", "untracked"]),
    );
    expect(unpushed.reclaimed).toContain("unpushed");
  });

  it("stops reclaiming at the low-water mark; the planted control reclaims past it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      reclaimRun("", 140_000, 1),
      reclaimRun("reclaim-past-low", 140_000, 5),
    ]);
    expect(kept.reclaimed).toEqual(["older"]);
    expect(planted.reclaimed).toEqual(["older", "newer"]);
  });
});

async function phoneRun(
  plant: string,
  isAttached: boolean,
): Promise<{ exit: number | null; log: string; left: Array<string> }> {
  const scheduler = await cluster(plant);
  const devices = fakeDevices(scheduler.root);
  const serial = "PHONE1";
  if (isAttached) {
    mkdirSync(path.join(devices.state, "adb", serial));
    for (const app of ["com.example.counter", "com.example.owner"])
      writeFileSync(path.join(devices.state, "adb", serial, app), "");
  }
  writeFileSync(
    path.join(scheduler.root, "w1-phones.json"),
    JSON.stringify({ "sn-phone": { platform: "android", id: serial } }),
  );
  await scheduler.worker("w1", { env: devices.env });
  const result = await scheduler.submit({
    class: "device",
    devices: ["sn-phone"],
    command: [
      "sh",
      "-c",
      'cat "$NATIVIUM_JOB_DEVICES"; echo "app android PHONE1 com.example.counter" >> "$NATIVIUM_JOB_DEVICES"',
    ],
  });
  scheduler.stop();
  const folder = path.join(devices.state, "adb", serial);
  return {
    ...result,
    left: existsSync(folder)
      ? ["com.example.counter", "com.example.owner"].filter((app) =>
          existsSync(path.join(folder, app)),
        )
      : [],
  };
}

async function idleRun(
  plant: string,
): Promise<{ exit: number | null; log: string; calls: Array<string> }> {
  const scheduler = await cluster(plant);
  const devices = fakeDevices(scheduler.root);
  for (const serial of ["PHONE1", "PHONE2"])
    mkdirSync(path.join(devices.state, "adb", serial));
  writeFileSync(
    path.join(scheduler.root, "w1-phones.json"),
    JSON.stringify({
      "sn-phone": {
        platform: "android",
        id: "PHONE1",
        idle: ["shell", "cmd", "display", "power-off", "0"],
      },
      "sn-other": { platform: "android", id: "PHONE2" },
    }),
  );
  await scheduler.worker("w1", { env: devices.env });
  const log = path.join(devices.state, "adb.log");
  const read = (): string => (existsSync(log) ? readFileSync(log, "utf8") : "");
  await didHappen(() => read().includes("PHONE1 shell cmd"), 8000);
  const result = await scheduler.submit({
    class: "device",
    devices: ["sn-phone"],
    command: [
      "sh",
      "-c",
      `echo leased >> ${log}; sleep 8; echo released >> ${log}`,
    ],
  });
  await didHappen(
    () =>
      read().split("released\n", 2)[1]?.includes("PHONE1 shell cmd") === true,
    10_000,
  );
  scheduler.stop();
  const calls = read()
    .split("\n")
    .filter((line) => /^(?:PHONE\d shell cmd|leased|released)/.test(line))
    .filter((line, index, all) => index === 0 || line !== all[index - 1]);
  return { ...result, calls };
}

describe("phone leases", () => {
  it("runs a phone's idle adb command while no job leases it and never during a lease, only for the phone that declares one, and the control never runs it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      idleRun(""),
      idleRun("phone-idle"),
    ]);
    expect(kept.exit, kept.log).toBe(0);
    expect(kept.calls).toEqual([
      "PHONE1 shell cmd display power-off 0",
      "leased",
      "released",
      "PHONE1 shell cmd display power-off 0",
    ]);
    expect(planted.calls).toEqual(["leased", "released"]);
  }, 60_000);

  it("names the phone in NATIVIUM_JOB_DEVICES before the command starts and uninstalls only the apps the job registered; the planted cleanup removes the owner's app too", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      phoneRun("", true),
      phoneRun("phone-cleanup", true),
    ]);
    expect(kept.exit, kept.log).toBe(0);
    expect(kept.log).toContain("android PHONE1");
    expect(kept.left).toEqual(["com.example.owner"]);
    expect(planted.left).toEqual([]);
  });

  it("ends a job whose phone is missing as an infrastructure failure naming it; the planted control runs it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      phoneRun("", false),
      phoneRun("phone-check", false),
    ]);
    expect(kept.exit, kept.log).toBe(75);
    expect(kept.log).toContain(
      "phone sn-phone (PHONE1) on w1-host isn't attached to adb as a device",
    );
    expect(planted.exit, planted.log).toBe(0);
  });
});
