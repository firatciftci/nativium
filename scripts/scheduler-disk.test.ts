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
  writeSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterAll, describe, it } from "vitest";
import {
  cluster,
  didHappen,
  made,
  restartedBeside,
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

function imageAt(mount: string): void {
  const image = `${mount}.dmg`;
  mkdirSync(mount, { recursive: true });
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
}

function isMounted(point: string): boolean {
  return spawnSync("mount", [], { encoding: "utf8" }).stdout.includes(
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
  await within(run.done, 30_000);
  const point = readFileSync(file, "utf8").trim();
  mounts.push(point);
  return !(await didHappen(() => !isMounted(point), 10_000));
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
  await didHappen(() => run.output().includes("started\n"), 10_000);
  fill(mount);
  const exit = await within(run.done, 10_000);
  run.child.kill("SIGKILL");
  try {
    await scheduler.restart(1000, "SIGKILL", () => {
      renameSync(path.join(mount, "state"), path.join(mount, "moved"));
    });
  } catch {}
  const second = scheduler.run(["--", "true"], {
    NATIVIUM_SCHEDULER_SCALE: "1",
  });
  const restarted = await within(second.done, 10_000);
  const log = readFileSync(
    path.join(scheduler.root, "coordinator.log"),
    "utf8",
  );
  scheduler.stop();
  rmSync(path.join(mount, "filler"), { force: true });
  return {
    exit,
    output: run.output(),
    restarted,
    refused: second.output(),
    log,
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
    expect(kept.restarted, `${kept.refused}\n${kept.log}`).toBe(75);
    expect(kept.refused).toMatch(named);
    expect(kept.log).not.toContain("cannot rollback");
    expect(planted.exit, planted.output).toBeNull();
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
    expect(planted.isUp, planted.log).toBe(false);
  }, 120_000);

  it("detaches an image a job left mounted under its TMPDIR when the job ends, and the control that doesn't detach leaves it mounted", async ({
    expect,
  }) => {
    expect(await isLeftMounted("")).toBe(false);
    expect(await isLeftMounted("no-detach")).toBe(true);
  }, 120_000);
});
