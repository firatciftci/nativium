import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterAll, it } from "vitest";
import { runProbe } from "./probe.ts";
import {
  cluster,
  didHappen,
  made,
  reached,
  within,
} from "./scheduler-fixture.ts";

const isDarwin = process.platform === "darwin";
const mounted: Array<string> = [];

function detach(point: string): void {
  if (isDarwin)
    spawnSync("hdiutil", ["detach", "-force", point], { stdio: "ignore" });
  else spawnSync("fusermount", ["-u", point], { stdio: "ignore" });
}

function detachAll(): void {
  for (const point of mounted.splice(0).toReversed()) detach(point);
}

process.on("exit", detachAll);
afterAll(detachAll);

function imageWith(sentinel: string): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "scheduler-boundary-"));
  made.push(root);
  const source = path.join(root, "source");
  mkdirSync(source);
  if (isDarwin) {
    const image = path.join(root, "boundary.dmg");
    execFileSync("hdiutil", [
      "create",
      "-quiet",
      "-size",
      "8m",
      "-fs",
      "HFS+",
      "-volname",
      "scheduler-boundary",
      "-ov",
      image,
    ]);
    const failure = attach(image, source);
    if (failure !== "") throw new Error(`can't attach ${image}: ${failure}`);
    writeFileSync(path.join(source, sentinel), "kept\n");
    detach(source);
    return image;
  }
  writeFileSync(path.join(source, sentinel), "kept\n");
  const image = path.join(root, "boundary.img");
  execFileSync("mkfs.ext2", ["-q", "-F", "-d", source, image, "4M"], {
    stdio: "ignore",
  });
  return image;
}

function attach(image: string, point: string): string {
  const attached = isDarwin
    ? spawnSync(
        "hdiutil",
        [
          "attach",
          "-nobrowse",
          "-noverify",
          "-noautoopen",
          "-mountpoint",
          point,
          image,
        ],
        { encoding: "utf8" },
      )
    : spawnSync("fuse2fs", ["-o", "fakeroot", image, point], {
        encoding: "utf8",
      });
  if (attached.error != null) return String(attached.error);
  if (attached.status !== 0)
    return `exited with ${String(attached.status)}: ${attached.stderr.trim()}`;
  mounted.push(point);
  return "";
}

function isMounted(point: string): boolean {
  return runProbe("mount", [], { marker: / on \/ / }).output.includes(
    ` on ${point} `,
  );
}

async function hasSentinel(image: string, sentinel: string): Promise<boolean> {
  const point = mkdtempSync(path.join(os.tmpdir(), "scheduler-boundary-"));
  made.push(point);
  const last = { failure: "" };
  const isAttached = await didHappen(() => {
    last.failure = attach(image, point);
    return last.failure === "";
  }, 15_000);
  if (!isAttached) throw new Error(`can't attach ${image}: ${last.failure}`);
  const isKept = existsSync(path.join(point, sentinel));
  detach(point);
  return isKept;
}

function whyUnmountable(): string {
  if (!isDarwin && process.platform !== "linux")
    return `no disk image tool on ${process.platform}`;
  if (
    !isDarwin &&
    spawnSync("sh", ["-c", "command -v fuse2fs && command -v mkfs.ext2"])
      .status !== 0
  )
    return "fuse2fs or mkfs.ext2 isn't installed";
  const image = imageWith("probe");
  const point = mkdtempSync(path.join(os.tmpdir(), "scheduler-boundary-"));
  made.push(point);
  const failure = attach(image, point);
  if (failure !== "") return `mounting an image here fails: ${failure}`;
  detach(point);
  return "";
}

async function cleanup(
  plant: string,
): Promise<{ isKept: boolean; isLeftMounted: boolean }> {
  const sentinel = "sentinel";
  const image = imageWith(sentinel);
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const file = path.join(scheduler.root, "boundary");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `p=$(cd "$TMPDIR" && pwd -P)/boundary && mkdir "$p" && echo "$p" > ${file} && while [ ! -f "$p.go" ]; do sleep 0.1; done`,
  ]);
  await reached(
    () => existsSync(file),
    30_000,
    () => scheduler.status(),
  );
  const point = readFileSync(file, "utf8").trim();
  const failure = attach(image, point);
  if (failure !== "") throw new Error(`can't attach ${image}: ${failure}`);
  writeFileSync(`${point}.go`, "");
  await within(run, 30_000);
  await reached(
    () => !isMounted(point) || !existsSync(path.join(point, sentinel)),
    15_000,
    () => scheduler.status(),
  );
  const isLeftMounted = isMounted(point);
  detach(point);
  return { isKept: await hasSentinel(image, sentinel), isLeftMounted };
}

it("detaches a directory on another device inside a job's folder before removing the folder, so the cleanup never deletes through the mount, and the control that skips the device check deletes the files on the mounted image", async ({
  expect,
  skip,
}) => {
  const reason = whyUnmountable();
  if (reason !== "") skip(reason);
  const kept = await cleanup("");
  expect(kept).toEqual({ isKept: true, isLeftMounted: false });
  const planted = await cleanup("skip-device-check");
  expect(planted.isKept).toBe(false);
}, 180_000);
