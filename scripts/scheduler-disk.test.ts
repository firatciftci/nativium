import { Buffer } from "node:buffer";
import { execFileSync, spawnSync } from "node:child_process";
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterAll, describe, it } from "vitest";
import { runProbe } from "./probe.ts";
import { restartedBeside } from "./scheduler-arms-fixture.ts";
import {
  cluster,
  didHappen,
  made,
  mayRunOut,
  reached,
  within,
} from "./scheduler-fixture.ts";

const mounts: Array<string> = [];

function detachAll(): void {
  for (const mount of mounts.splice(0))
    spawnSync("hdiutil", ["detach", "-force", mount], { stdio: "ignore" });
}

process.on("exit", detachAll);
afterAll(detachAll);

function smallDisk(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "scheduler-disk-"));
  made.push(root);
  const image = path.join(root, "disk.dmg");
  const mount = path.join(root, "mount");
  mkdirSync(mount);
  execFileSync("hdiutil", [
    "create",
    "-quiet",
    "-size",
    "24m",
    "-fs",
    "HFS+",
    "-volname",
    "scheduler-test",
    "-ov",
    image,
  ]);
  execFileSync("hdiutil", [
    "attach",
    "-quiet",
    "-nobrowse",
    "-noverify",
    "-noautoopen",
    "-mountpoint",
    mount,
    image,
  ]);
  mounts.push(mount);
  return mount;
}

function createImage(image: string): void {
  execFileSync("hdiutil", [
    "create",
    "-quiet",
    "-size",
    "8m",
    "-fs",
    "HFS+",
    "-volname",
    "scheduler-leak",
    "-ov",
    image,
  ]);
}

const ATTACH = [
  "attach",
  "-quiet",
  "-nobrowse",
  "-noverify",
  "-noautoopen",
  "-mountpoint",
];

function imageAt(mount: string): void {
  const image = `${mount}.dmg`;
  mkdirSync(mount, { recursive: true });
  createImage(image);
  execFileSync("hdiutil", [...ATTACH, mount, image]);
  mounts.push(mount);
}

function isMounted(point: string): boolean {
  return runProbe("mount", [], { marker: / on \/ / }).output.includes(
    ` on ${point} `,
  );
}

function keepMounted(): void {}

const leaked: Array<string> = [];

function mountedDeadJob(jobs: string): () => void {
  const point = path.join(jobs, "9999-1", "tmp", "leak");
  imageAt(point);
  leaked.push(realpathSync(point));
  return keepMounted;
}

async function isLeftMounted(plant: string): Promise<boolean> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const file = path.join(scheduler.root, "leaked");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `p=$(cd "$TMPDIR" && pwd -P)/leak && mkdir "$p" && hdiutil create -quiet -size 8m -fs HFS+ -volname scheduler-leak -ov "$p.dmg" && hdiutil attach -quiet -nobrowse -noverify -noautoopen -mountpoint "$p" "$p.dmg" && echo "$p" > ${file}`,
  ]);
  await within(run, 30_000);
  const point = readFileSync(file, "utf8").trim();
  mounts.push(point);
  return !(await didHappen(() => !isMounted(point), 10_000));
}

function helperOf(image: string): { pid: number; start: string } {
  const listed = execFileSync("hdiutil", ["info"], { encoding: "utf8" })
    .split(/^=+$/m)
    .find((block) => block.includes(image));
  const pid = /^process ID\s*: (\d+)$/m.exec(listed ?? "")?.[1];
  if (pid == null) throw new Error(`hdiutil info names no helper of ${image}`);
  const start = execFileSync("ps", ["-o", "lstart=", "-p", pid], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
  }).trim();
  return { pid: Number(pid), start: `${start} UTC` };
}

async function attachedTwice(
  plant: string,
): Promise<{
  exit: number | null;
  output: string;
  isRemembered: boolean;
  isMounted: boolean;
}> {
  const scheduler = await cluster(plant, { scale: 0.2 });
  const worker = await scheduler.worker("w1");
  const point = path.join(realpathSync(scheduler.root), "shared");
  const image = `${point}.dmg`;
  const end = `${point}.end`;
  mkdirSync(point);
  createImage(image);
  mounts.push(point);
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `hdiutil ${ATTACH.join(" ")} ${point} ${image} && echo attached && until [ -e ${end} ]; do sleep 0.1; done`,
  ]);
  try {
    await reached(
      () => run.output().includes("attached\n"),
      30_000,
      run.output,
    );
    execFileSync("hdiutil", [...ATTACH, point, image]);
    const helper = helperOf(image);
    worker.kill("SIGKILL");
    await reached(() => worker.signalCode != null, 5000, run.output);
    const family = path.join(scheduler.root, "w1", "jobs", "1-1", "family");
    const members = (): Array<{ pid: number; start: string }> =>
      JSON.parse(readFileSync(family, "utf8")) as Array<{
        pid: number;
        start: string;
      }>;
    writeFileSync(
      family,
      JSON.stringify([
        ...members().filter(({ pid }) => pid !== helper.pid),
        helper,
      ]),
    );
    await scheduler.worker("w1");
    const isRemembered = !(await didHappen(
      () => members().every(({ pid }) => pid !== helper.pid),
      10_000,
    ));
    writeFileSync(end, "");
    const exit = await within(run.done, 60_000);
    const isLeft = !(await didHappen(() => !isMounted(point), 5000));
    return { exit, output: run.output(), isRemembered, isMounted: isLeft };
  } finally {
    run.child.kill("SIGKILL");
    scheduler.stop();
    spawnSync("hdiutil", ["detach", "-force", point], { stdio: "ignore" });
  }
}

function fill(mount: string): void {
  const fd = openSync(path.join(mount, "filler"), "w");
  const block = Buffer.alloc(1024 * 1024, 1);
  let size = block.length;
  while (size >= 512) {
    try {
      writeSync(fd, block, 0, size);
    } catch {
      size /= 2;
    }
  }
  closeSync(fd);
}

async function fullLedger(
  plant: string,
): Promise<{
  exit: number | null;
  output: string;
  restarted: number | null;
  refused: string;
  log: string;
  crash: string | null;
}> {
  const mount = smallDisk();
  const scheduler = await cluster(plant, { state: path.join(mount, "state") });
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    String.raw`echo started; i=0; while [ $i -lt 600 ]; do head -c 3000 /dev/zero | tr "\0" x; echo; i=$((i + 1)); sleep 0.02; done`,
  ]);
  await reached(() => run.output().includes("started\n"), 10_000, run.output);
  fill(mount);
  const exit = await mayRunOut(
    "the control stalls silently on the full disk",
    within(run, 10_000),
  );
  run.child.kill("SIGKILL");
  const logged = (): string =>
    readFileSync(path.join(scheduler.root, "coordinator.log"), "utf8");
  const restart = { from: 0, crash: null as string | null };
  try {
    await scheduler.restart(1000, "SIGKILL", () => {
      renameSync(path.join(mount, "state"), path.join(mount, "moved"));
      restart.from = logged().length;
    });
  } catch (error) {
    if (!String(error).includes("the coordinator didn't start")) throw error;
    restart.crash = logged().slice(restart.from);
  }
  const second = scheduler.run(["--", "true"], {
    NATIVIUM_SCHEDULER_SCALE: "1",
  });
  const restarted = await mayRunOut(
    "the control's coordinator crashed, so its client may still be retrying",
    within(second, 10_000),
  );
  const log = logged();
  scheduler.stop();
  rmSync(path.join(mount, "filler"), { force: true });
  return {
    exit,
    output: run.output(),
    restarted,
    refused: second.output(),
    log,
    crash: restart.crash,
  };
}

describe("the scheduler on a full ledger disk", () => {
  it("ends a client whose job's output a full ledger disk holds, and refuses jobs after a restart on that disk, each as an infrastructure failure naming the ledger and its free space, and the controls stall silently and crash", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      fullLedger(""),
      fullLedger("ledger-fault,ledger-crash"),
    ]);
    const named =
      /the scheduler's ledger in .* can't be written \(.*\), and its disk has [\d.]+ MB free/;
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toMatch(/job \d+'s output was held for \d+ s: /);
    expect(kept.output).toMatch(named);
    expect(kept.crash).toBeNull();
    expect(kept.restarted, `${kept.refused}\n${kept.log}`).toBe(75);
    expect(kept.refused).toMatch(named);
    expect(kept.log).not.toContain("cannot rollback");
    expect(planted.exit, planted.output).toBeNull();
    expect(planted.crash).toMatch(
      /Error: (?:ENOSPC: no space left on device|database or disk is full|disk I\/O error|unable to open database file)/,
    );
    expect(planted.refused).not.toMatch(named);
  }, 60_000);
});

describe("leaked mounts", () => {
  it("stays up at start beside a dead job's folder holding a mounted image, detaching it before removing the folder, and the control that neither detaches nor survives a failed removal kills the worker at start", async ({
    expect,
  }) => {
    const kept = await restartedBeside("", mountedDeadJob);
    expect(kept.isUp, kept.log).toBe(true);
    expect(leaked.filter((point) => isMounted(point))).toEqual([]);
    detachAll();
    const planted = await restartedBeside(
      "no-detach,cleanup-throws",
      mountedDeadJob,
    );
    detachAll();
    expect(planted.log).toMatch(/Error: E[A-Z]+[:,] .*9999-1/);
    expect(planted.isUp, planted.log).toBe(false);
  }, 120_000);

  it("detaches an image a job left mounted under its TMPDIR when the job ends, and the control that doesn't detach leaves it mounted", async ({
    expect,
  }) => {
    expect(await isLeftMounted("")).toBe(false);
    expect(await isLeftMounted("no-detach")).toBe(true);
  }, 120_000);

  it("spares the helper of an image a job attached outside its TMPDIR, though the job's saved processes name it, so the image stays mounted for whoever attached the same file since, and the control without the list of shared daemons kills the helper and takes the image away from both", async ({
    expect,
  }) => {
    const kept = await attachedTwice("");
    const planted = await attachedTwice("reap-shared");
    expect(kept.exit, kept.output).toBe(0);
    expect(planted.exit, planted.output).toBe(0);
    expect(kept.isRemembered).toBe(false);
    expect(kept.isMounted).toBe(true);
    expect(planted.isRemembered).toBe(true);
    expect(planted.isMounted).toBe(false);
  }, 180_000);
});
