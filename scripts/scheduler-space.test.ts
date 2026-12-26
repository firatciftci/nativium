import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";
import type { Scheduler } from "./scheduler-fixture.ts";
import {
  CLIENT_TTL,
  cluster,
  followed,
  reached,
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
    label: seeded == null ? "agent" : "grower",
    command: ["sh", "-c", `touch ${marker}`],
    wait: 1800,
  });
  const id = body.id ?? 0;
  followed(scheduler, id);
  await reached(
    () => existsSync(marker) || jobLine(scheduler, id).includes("disk"),
    60_000,
    () => scheduler.status(),
  );
  const queued = existsSync(marker) ? "ran" : jobLine(scheduler, id);
  const status = scheduler.status();
  writeFileSync(path.join(scheduler.root, "w1-disk"), "500000 1000000");
  await reached(
    () => existsSync(marker),
    60_000,
    () => scheduler.status(),
  );
  scheduler.stop();
  return { queued, status, ran: existsSync(marker) ? "ran" : "still queued" };
}

describe("following a job", () => {
  it("holds a queued job's client lease from a process of its own while the test's event loop is blocked for three client leases; the planted in-process follower alone lets the job lapse", async ({
    expect,
  }) => {
    async function queued(
      plant: string,
    ): Promise<{ scheduler: Scheduler; id: number }> {
      const scheduler = await cluster(plant);
      const { body } = await post(scheduler, {
        class: "fast",
        command: ["true"],
        wait: 1800,
      });
      const id = body.id ?? 0;
      followed(scheduler, id);
      await reached(
        () => jobLine(scheduler, id).startsWith(`job ${id} queued `),
        60_000,
        () => scheduler.status(),
      );
      return { scheduler, id };
    }
    const [kept, planted] = await Promise.all([
      queued(""),
      queued("follower-in-test-process"),
    ]);
    Atomics.wait(
      new Int32Array(new SharedArrayBuffer(4)),
      0,
      0,
      CLIENT_TTL * 3,
    );
    await reached(
      () => !jobLine(planted.scheduler, planted.id).includes(" queued "),
      10_000,
      () => planted.scheduler.status(),
    );
    expect(jobLine(kept.scheduler, kept.id)).toMatch(
      new RegExp(`^job ${kept.id} queued `),
    );
    expect(jobLine(planted.scheduler, planted.id)).toMatch(
      new RegExp(`^job ${planted.id} done .*exit 75`),
    );
    kept.scheduler.stop();
    planted.scheduler.stop();
  });
});

describe("disk admission", () => {
  it("queues an agent below the host's disk floor, naming the disk, starts it once disk frees, and shows free disk in status; the planted control admits it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      floorCheck("", 17_000, null),
      floorCheck("no-disk-floor", 17_000, null),
    ]);
    expect(kept.queued).toContain(
      "w1-host: 17.0 GB of disk is free, below the 18.0 GB agent floor (10000 MB margin + the job's own checkout growth, at most 8000 MB",
    );
    expect(kept.status).toContain(
      "disk: 17.0 GB free of 1000.0 GB; agents need 18.0 GB free",
    );
    expect(kept.ran).toBe("ran");
    expect(planted.queued).toBe("ran");
  });

  it("raises a label's floor once its checkout grew more than the static footprint in 5 jobs; the planted static floor admits the job", async ({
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
          await reached(
            () => scheduler.status().includes("its checkout grew"),
            60_000,
            () => scheduler.status(),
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
  ended: string;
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

function head(dir: string): string {
  return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
}

const controls = new Map([
  ["reclaim-held", ["busy"]],
  ["reclaim-unclean", ["dirty", "untracked"]],
  ["reclaim-unpushed", ["unpushed"]],
  ["reclaim-taken", ["older"]],
]);

function heldWalk(scheduler: Scheduler, dir: string): string {
  const walk = path.join(scheduler.root, "walk");
  const hook = path.join(scheduler.root, "hold-walk.sh");
  writeFileSync(
    hook,
    `#!/bin/sh\nmkdir ${walk} 2>/dev/null || exit 1\nuntil [ -e ${walk}/go ]; do sleep 0.05; done\nexit 1\n`,
    { mode: 0o755 },
  );
  execFileSync("git", ["-C", dir, "config", "core.fsmonitor", hook]);
  return walk;
}

async function startDuring(
  scheduler: Scheduler,
  checkouts: string,
  walk: string,
): Promise<number> {
  await reached(
    () => existsSync(walk),
    60_000,
    () => scheduler.status(),
  );
  const queued = await post(scheduler, {
    class: "fast",
    command: ["true"],
    dims: { pool: "elsewhere" },
    checkout: "newer",
    commit: head(path.join(checkouts, "newer")),
    wait: 1800,
  });
  followed(scheduler, queued.body.id ?? 0);
  const { body } = await post(scheduler, {
    class: "fast",
    command: [
      "sh",
      "-c",
      `touch ${walk}/started; until [ -e ${walk}/end ]; do sleep 0.05; done; test -e target/blob`,
    ],
    checkout: "older",
    commit: head(path.join(checkouts, "older")),
    staged: ["w1-host"],
    wait: 1800,
  });
  const id = body.id ?? 0;
  followed(scheduler, id);
  await reached(
    () => existsSync(path.join(walk, "started")),
    60_000,
    () => scheduler.status(),
  );
  writeFileSync(path.join(walk, "go"), "");
  return id;
}

async function reclaimRun(
  plant: string,
  free: number,
  settled: number,
  unit = 30_000,
  isJoined = false,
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
  const busy = await post(scheduler, {
    class: "fast",
    command: ["true"],
    dims: { pool: "elsewhere" },
    checkout: "busy",
    commit: "0".repeat(40),
    wait: 1800,
  });
  if (busy.status !== 200)
    throw new Error(`the job that holds busy was refused: ${busy.body.error}`);
  followed(scheduler, busy.body.id ?? 0);
  writeFileSync(
    path.join(scheduler.root, "w1-disk"),
    `${free} 1000000 ${unit}`,
  );
  const walk = isJoined
    ? heldWalk(scheduler, path.join(checkouts, "older"))
    : null;
  await scheduler.worker("w1", { slots: 1 });
  const joined =
    walk == null ? null : await startDuring(scheduler, checkouts, walk);
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  const allowed = new Set([
    ...(isJoined ? [] : ["older", "newer"]),
    ...(controls.get(plant) ?? []),
  ]);
  const reclaimedNow = (): Array<string> =>
    [
      ...log().matchAll(
        /reclaimed \d+ MB of build output from checkout (\S+):/g,
      ),
    ].map(([, name = ""]) => name);
  await reached(
    () =>
      [...log().matchAll(/worker: (?:reclaimed|kept checkout)/g)].length >=
        settled || reclaimedNow().some((name) => !allowed.has(name)),
    60_000,
    log,
  );
  if (reclaimedNow().length > 0)
    await reached(
      () =>
        scheduler
          .status()
          .includes(
            `reclaimed build output from ${reclaimedNow().length} checkout`,
          ),
      60_000,
      () => scheduler.status(),
    );
  if (walk != null && joined != null) {
    writeFileSync(path.join(walk, "end"), "");
    await reached(
      () => jobLine(scheduler, joined).startsWith(`job ${joined} done `),
      60_000,
      () => scheduler.status(),
    );
  }
  const status = scheduler.status();
  const ended = joined == null ? "" : jobLine(scheduler, joined);
  scheduler.stop();
  const reclaimed = reclaimedNow();
  const kept = names.filter((name) =>
    existsSync(path.join(checkouts, name, "target", "blob")),
  );
  for (const name of names)
    if (!existsSync(path.join(checkouts, name, "source.txt")))
      reclaimed.push(`${name} lost its source`);
  return { reclaimed, kept, status, ended };
}

describe("disk reclaim", () => {
  it("reclaims build output only from idle, clean, pushed checkouts, least recently used first, keeps source, and shows it in status; each planted control reclaims a kept one", async ({
    expect,
  }) => {
    const [kept, held, unclean, unpushed] = await Promise.all([
      reclaimRun("", 1000, 5),
      reclaimRun("reclaim-held", 1000, 3),
      reclaimRun("reclaim-unclean", 1000, 5, 10_000),
      reclaimRun("reclaim-unpushed", 1000, 5),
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

  it("keeps the build output of a checkout that a job starts in, or is queued for, after the reclaim began; the planted control deletes it under the running job", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      reclaimRun("", 140_000, 3, 30_000, true),
      reclaimRun("reclaim-taken", 140_000, 1, 30_000, true),
    ]);
    expect(kept.reclaimed).toEqual([]);
    expect(kept.kept).toEqual(expect.arrayContaining(["older", "newer"]));
    expect(kept.ended).toContain("exit 0");
    expect(planted.reclaimed).toEqual(["older"]);
    expect(planted.ended).toContain("exit 1");
  });
});
