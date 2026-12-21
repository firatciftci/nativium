import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { leakedEnvironment } from "./scheduler-arms-fixture.ts";
import {
  cluster,
  didHappen,
  reached,
  staged,
  within,
} from "./scheduler-fixture.ts";

async function overCeiling(
  plant: string,
  args: Array<string>,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([...args, "--", "echo", "ran"]);
  const exit = await within(run, 10_000);
  scheduler.stop();
  return { exit, output: run.output() };
}

async function preparedHermes(
  plant: string,
): Promise<{ exit: number | null; log: string }> {
  return staged(
    plant,
    {
      ".gitignore": "hermes-installed\n",
      "scripts/hermes.ts":
        'import { writeFileSync } from "node:fs";\nexport function installHermes(): void {\n  writeFileSync("hermes-installed", "yes\\n");\n}\n',
    },
    ["cat", "hermes-installed"],
    { hermes: true },
  );
}

async function isCleanedUp(plant: string): Promise<boolean> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const marker = path.join(scheduler.root, "marker");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `touch ${marker}; echo "rm -f ${marker}" >> "$NATIVIUM_JOB_CLEANUP"; echo started; sleep 60`,
  ]);
  await reached(() => run.output().includes("started\n"), 10_000, run.output);
  run.child.kill("SIGTERM");
  const isGone = await didHappen(() => !existsSync(marker), 4000);
  scheduler.stop();
  return isGone;
}

function launched(plant: string, command: string): string {
  try {
    return execFileSync(
      "/bin/sh",
      [path.join(import.meta.dirname, "scheduler", "job-launcher.sh")],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          SSH_ORIGINAL_COMMAND: command,
          NATIVIUM_SCHEDULER_PLANT: plant,
        },
      },
    );
  } catch (error) {
    const { stdout = "", stderr = "" } = error as {
      stdout?: string;
      stderr?: string;
    };
    return `${stdout}${stderr}`;
  }
}

async function portBlocks(
  plant: string,
): Promise<{ held: number; blocks: Array<string> }> {
  const scheduler = await cluster(plant);
  const holder = net.createServer();
  const didHold = async (base: number): Promise<boolean> =>
    new Promise((resolve) => {
      holder.once("error", () => resolve(false));
      holder.listen(base + 3, () => resolve(true));
    });
  let base = 22_000 + Math.floor(Math.random() * 160) * 50;
  while (!(await didHold(base)))
    base = 22_000 + Math.floor(Math.random() * 160) * 50;
  await scheduler.worker("w1", { portBase: base });
  const runs = [1, 2].map(() =>
    scheduler.run([
      "--",
      "sh",
      "-c",
      'echo "ports $NATIVIUM_SCHEDULER_PORTS"; sleep 2',
    ]),
  );
  await Promise.all(runs.map(async (run) => within(run, 20_000)));
  holder.close();
  scheduler.stop();
  return {
    held: base,
    blocks: runs.map(
      (run) => /ports (\d+-\d+)/.exec(run.output())?.[1] ?? run.output(),
    ),
  };
}

describe("the scheduler", () => {
  it("runs the cleanups a job registers when its lease ends, and the control that skips them leaves the resource", async ({
    expect,
  }) => {
    expect(await isCleanedUp("")).toBe(true);
    expect(await isCleanedUp("cleanup")).toBe(false);
  });

  it("installs Hermes into the checkout from the host's build cache on a worker that runs with --hermes, and the control without it leaves the checkout without Hermes", async ({
    expect,
  }) => {
    const kept = await preparedHermes("");
    expect(kept.exit, kept.log).toBe(0);
    expect(kept.log).toContain("yes");
    const planted = await preparedHermes("hermes");
    expect(planted.exit, planted.log).toBe(1);
    expect(planted.log).toMatch(
      /^cat: hermes-installed: No such file or directory$/m,
    );
  });

  it("gives each running job its own block of 20 ports in NATIVIUM_SCHEDULER_PORTS, skipping a block another process holds, and the control with fixed ports gives every job the same block", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      portBlocks(""),
      portBlocks("fixed-ports"),
    ]);
    const { held, blocks } = kept;
    expect(blocks.toSorted((left, right) => left.localeCompare(right))).toEqual(
      [`${held + 20}-${held + 39}`, `${held + 40}-${held + 59}`],
    );
    expect(planted.blocks).toEqual([
      `${planted.held}-${planted.held + 19}`,
      `${planted.held}-${planted.held + 19}`,
    ]);
  });

  it("refuses a run limit or wait above its class's ceiling, naming the ceiling, lets a device job ask past its class's default up to 14400 s, as a multi-suite device run derives its limit from what it runs, and the controls without ceilings and with the device default as its ceiling each show", async ({
    expect,
  }) => {
    const device = ["--class", "device", "--limit", "5000"];
    const [limit, wait, planted, derived, pastDevice, defaultCeiling] =
      await Promise.all([
        overCeiling("", ["--limit", "999999"]),
        overCeiling("", ["--wait", "999999"]),
        overCeiling("no-ceiling", ["--limit", "999999"]),
        overCeiling("", device),
        overCeiling("", ["--class", "device", "--limit", "14401"]),
        overCeiling("device-default-ceiling", device),
      ]);
    for (const { exit, output } of [derived, planted]) {
      expect(exit, output).toBe(0);
      expect(output).toMatch(/^ran$/m);
    }
    expect(pastDevice.output).toContain(
      "refused: a device job's run limit is at most 14400 s, and this one asked for 14401 s",
    );
    expect(defaultCeiling.output).toContain(
      "refused: a device job's run limit is at most 1200 s, and this one asked for 5000 s",
    );
    expect(limit.exit, limit.output).toBe(2);
    expect(limit.output).toContain(
      "refused: a fast job's run limit is at most 1800 s, and this one asked for 999999 s",
    );
    expect(wait.exit, wait.output).toBe(2);
    expect(wait.output).toContain(
      "refused: a fast job's wait is at most 1800 s, and this one asked for 999999 s",
    );
  });

  it("starts only a job folder's start.sh through the job key's forced command, refusing any other command, and the control without the check runs it", ({
    expect,
  }) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "nativium-launcher-"));
    writeFileSync(path.join(dir, "start.sh"), "echo started\n");
    expect(launched("", `start ${dir}`)).toBe("started\n");
    expect(launched("", "id")).toContain('job launcher: refused "id"');
    expect(launched("", `start ${dir}/../..`)).toContain(
      "job launcher: refused",
    );
    expect(launched("open-launcher", "id")).toMatch(/^uid=/);
    rmSync(dir, { recursive: true, force: true });
  });

  it("runs a job with the environment the worker builds, not the worker's own, and the control that inherits it lets a planted variable through", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      leakedEnvironment("", "group"),
      leakedEnvironment("inherit-env", "group"),
    ]);
    expect(kept).toMatch(/^leak= /);
    expect(planted).toMatch(/^leak=1 /);
  });

  it("names the missing dimension when no worker can run a job", async ({
    expect,
  }) => {
    const scheduler = await cluster();
    await scheduler.worker("w1");
    const run = scheduler.run([
      "--dim",
      "os=nowhere",
      "--wait",
      "20",
      "--",
      "true",
    ]);
    expect(await within(run, 6000), run.output()).toBe(75);
    expect(run.output()).toContain("no worker has os=nowhere");
    scheduler.stop();
  });
});
