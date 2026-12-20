import type { Buffer } from "node:buffer";
import { execFile, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const unscheduled = {
  NATIVIUM_SCHEDULER_CLASS: undefined,
  NATIVIUM_SCHEDULER_ADMITTED: undefined,
  NATIVIUM_SCHEDULER_PLANT: undefined,
};

const root = path.resolve(import.meta.dirname, "..");
const XCRUN = String.raw`#!/bin/sh
clone="$SN_FAKE_STATE.clone"
case "$2" in
  list)
    entries="{\"udid\":\"SN-FAKE\",\"name\":\"sn-fake\",\"state\":\"$(cat "$SN_FAKE_STATE")\"}"
    [ -f "$clone" ] && entries="$entries,{\"udid\":\"SN-CLONE\",\"name\":\"sn-run\",\"state\":\"$(cat "$clone")\"}"
    printf '{"devices":{"runtime":[%s]}}' "$entries" ;;
  clone) echo Shutdown > "$clone"; echo clone >> "$SN_FAKE_LOG"; echo SN-CLONE ;;
  boot) echo Booted > "$clone"; echo boot >> "$SN_FAKE_LOG" ;;
  bootstatus) echo bootstatus >> "$SN_FAKE_LOG"; grep -q boot "$SN_FAKE_LOG" || sleep 60 ;;
  shutdown) echo shutdown >> "$SN_FAKE_LOG" ;;
  delete) rm -f "$clone"; echo delete >> "$SN_FAKE_LOG" ;;
esac
`;

const ADB = String.raw`#!/bin/sh
case "$*" in
  devices) printf 'List of devices attached\nemulator-5584\tdevice\n' ;;
  *"emu avd name"*) printf 'sn-fake\nOK\n' ;;
  *getprop*) echo 1 ;;
esac
`;

async function onFakeSimulator(
  state: string,
): Promise<{ seen: string; calls: string; stderr: string }> {
  const home = mkdtempSync(path.join(os.tmpdir(), "nativium-heavy-"));
  const bin = path.join(home, "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "xcrun"), XCRUN);
  chmodSync(path.join(bin, "xcrun"), 0o755);
  const stateFile = path.join(home, "state");
  const log = path.join(home, "log");
  writeFileSync(stateFile, state);
  writeFileSync(log, "");
  let result: { stdout: string; stderr: string };
  try {
    result = await promisify(execFile)(
      process.execPath,
      [
        "scripts/heavy.ts",
        "--device=sn-fake",
        "sh",
        "-c",
        'echo "$SN_SIMULATOR_UDID $(cat "$SN_FAKE_STATE.clone") $(cat "$SN_FAKE_STATE") $(echo "$SN_DEVICE" | cut -d- -f1,2)"',
      ],
      {
        cwd: root,
        timeout: 20_000,
        env: {
          ...process.env,
          ...unscheduled,
          HOME: home,
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          SN_HEAVY_LOCK: "held",
          SN_FAKE_STATE: stateFile,
          SN_FAKE_LOG: log,
        },
      },
    );
  } catch (error) {
    result = error as { stdout: string; stderr: string };
  }
  return {
    seen: result.stdout.trim(),
    calls: readFileSync(log, "utf8"),
    stderr: result.stderr,
  };
}

it.skipIf(process.platform === "win32")(
  "names a holder that has kept its budget for over 30 minutes while it waits",
  async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "nativium-heavy-"));
    const holders = path.join(home, ".cache", "nativium", "heavy");
    mkdirSync(holders, { recursive: true });
    const holder = spawn("sleep", ["60"], { stdio: "ignore" });
    const file = path.join(holders, String(holder.pid));
    writeFileSync(`${file}.protocol`, "3");
    writeFileSync(file, "1000");
    const since = new Date(Date.now() - 31 * 60_000);
    utimesSync(file, since, since);
    const waiter = spawn(
      process.execPath,
      ["scripts/heavy.ts", "--mem=500", "true"],
      {
        cwd: root,
        env: {
          ...process.env,
          ...unscheduled,
          HOME: home,
          SN_HEAVY_LOCK: undefined,
          SN_HEAVY_MEMORY: "1000",
        },
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    try {
      const report = await new Promise<string>((resolve, reject) => {
        let text = "";
        waiter.stderr.on("data", (chunk: Buffer) => {
          text += chunk.toString("utf8");
          const line = /^heavy: pid .* has held .*$/m.exec(text)?.[0];
          if (line != null) resolve(line);
        });
        waiter.on("exit", () => reject(new Error(text)));
        setTimeout(() => reject(new Error(text)), 20_000);
      });
      expect(report).toContain(`pid ${holder.pid}`);
      expect(report).toContain("has held 1000 MB for 31 min: sleep 60");
    } finally {
      waiter.kill("SIGKILL");
      holder.kill("SIGKILL");
    }
  },
  30_000,
);

it.skipIf(process.platform === "win32")(
  "admits jobs in arrival order, so a small job waits behind a large one",
  async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "nativium-heavy-"));
    const holders = path.join(home, ".cache", "nativium", "heavy");
    mkdirSync(holders, { recursive: true });
    const holder = spawn("sleep", ["60"], { stdio: "ignore" });
    writeFileSync(path.join(holders, `${holder.pid}.protocol`), "3");
    writeFileSync(path.join(holders, String(holder.pid)), "1000");
    const order: Array<string> = [];
    const job = (budget: number, name: string) => {
      const child = spawn(
        process.execPath,
        ["scripts/heavy.ts", `--mem=${budget}`, "echo", name],
        {
          cwd: root,
          env: {
            ...process.env,
            ...unscheduled,
            HOME: home,
            SN_HEAVY_LOCK: undefined,
            SN_HEAVY_MEMORY: "2000",
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const done = new Promise<void>((resolve) => {
        child.stdout.on("data", (chunk: Buffer) => {
          order.push(chunk.toString("utf8").trim());
        });
        child.on("exit", () => resolve());
      });
      const waiting = new Promise<void>((resolve) => {
        child.stderr.on("data", (chunk: Buffer) => {
          if (chunk.toString("utf8").includes("heavy: waiting")) resolve();
        });
      });
      return { child, done, waiting };
    };
    const large = job(2000, "large");
    try {
      await large.waiting;
      const small = job(500, "small");
      try {
        await Promise.race([small.waiting, small.done]);
        await delay(3000);
        expect(order).toEqual([]);
        holder.kill("SIGKILL");
        await Promise.all([large.done, small.done]);
        expect(order).toEqual(["large", "small"]);
      } finally {
        small.child.kill("SIGKILL");
      }
    } finally {
      large.child.kill("SIGKILL");
      holder.kill("SIGKILL");
    }
  },
  30_000,
);

it.runIf(process.platform === "darwin")(
  "runs on a fresh clone of the golden simulator and deletes the clone afterward",
  async () => {
    expect(await onFakeSimulator("Shutdown")).toEqual({
      seen: "SN-CLONE Booted Shutdown sn-run",
      calls: "clone\nboot\nbootstatus\nshutdown\ndelete\n",
      stderr:
        "heavy: sn-fake: no proven toolchain is recorded for it in scripts/toolchain.ts\n",
    });
  },
  30_000,
);

it.runIf(process.platform === "darwin")(
  "refuses to run on a golden simulator that someone booted",
  async () => {
    const { seen, calls, stderr } = await onFakeSimulator("Booted");
    expect({ seen, calls }).toEqual({ seen: "", calls: "" });
    expect(stderr).toContain("must stay shut down");
  },
  30_000,
);

function fakeDevice(): { home: string; env: NodeJS.ProcessEnv; lease: string } {
  const home = mkdtempSync(path.join(os.tmpdir(), "nativium-heavy-"));
  const bin = path.join(home, "bin");
  mkdirSync(bin);
  writeFileSync(
    path.join(bin, "xcrun"),
    "#!/bin/sh\nprintf '{\"devices\":{}}'\n",
  );
  chmodSync(path.join(bin, "xcrun"), 0o755);
  const sdk = path.join(home, "sdk");
  mkdirSync(path.join(sdk, "emulator"), { recursive: true });
  mkdirSync(path.join(sdk, "platform-tools"));
  writeFileSync(
    path.join(sdk, "emulator", "emulator"),
    "#!/bin/sh\necho sn-fake\n",
  );
  writeFileSync(path.join(sdk, "platform-tools", "adb"), ADB);
  chmodSync(path.join(sdk, "emulator", "emulator"), 0o755);
  chmodSync(path.join(sdk, "platform-tools", "adb"), 0o755);
  const state = path.join(home, "state");
  writeFileSync(state, "Booted");
  writeFileSync(path.join(home, "log"), "");
  return {
    home,
    lease: path.join(home, ".cache", "nativium", "devices", "sn-fake"),
    env: {
      ...process.env,
      ...unscheduled,
      HOME: home,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      SN_HEAVY_LOCK: "held",
      ANDROID_HOME: sdk,
      ANDROID_SDK_ROOT: sdk,
      SN_FAKE_STATE: state,
      SN_FAKE_LOG: path.join(home, "log"),
    },
  };
}

function events(holders: string, pattern = ""): Array<string> {
  return journalLines(holders)
    .filter((line) => line.includes(pattern))
    .map((line) => line.split(" ", 2)[1] ?? "");
}

async function exitOf(
  job: { exited: Promise<number | null>; stderr: () => string },
  what: string,
): Promise<number | null> {
  let code: number | null | undefined;
  void job.exited.then((value) => {
    code = value;
  });
  await until(
    () => code !== undefined,
    `${what} to exit (stderr: ${job.stderr()})`,
  );
  return code ?? null;
}

async function exited(
  list: Array<string>,
  env: NodeJS.ProcessEnv,
): Promise<{ code: number; stderr: string }> {
  try {
    const { stderr } = await promisify(execFile)(
      process.execPath,
      ["scripts/heavy.ts", ...list],
      { cwd: root, env, timeout: 25_000 },
    );
    return { code: 0, stderr };
  } catch (error) {
    return error as { code: number; stderr: string };
  }
}

async function until(isDone: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!isDone()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await delay(100);
  }
}

function leaseFields(file: string): Array<string> {
  try {
    return readFileSync(file, "utf8").trim().split(/\s+/);
  } catch {
    return [];
  }
}

it.skipIf(process.platform === "win32")(
  "forwards SIGTERM to the child and keeps the lease until the child exits",
  async () => {
    const { home, env, lease } = fakeDevice();
    const marks = path.join(home, "marks");
    const holder = spawn(
      process.execPath,
      [
        "scripts/heavy.ts",
        "--device=sn-fake",
        "sh",
        "-c",
        `trap 'echo term >> ${marks}; sleep 1; echo done >> ${marks}; exit 0' TERM; echo up >> ${marks}; while true; do sleep 0.1; done`,
      ],
      { cwd: root, env, stdio: "ignore" },
    );
    try {
      await until(
        () => leaseFields(lease).length === 4,
        "the lease to name the child",
      );
      await until(
        () => existsSync(marks) && readFileSync(marks, "utf8").includes("up"),
        "the child to start",
      );
      holder.kill("SIGTERM");
      await until(
        () => existsSync(marks) && readFileSync(marks, "utf8").includes("term"),
        "the child to get SIGTERM",
      );
      expect(leaseFields(lease)).toHaveLength(4);
      await new Promise((resolve) => holder.once("exit", resolve));
      expect(readFileSync(marks, "utf8")).toContain("done");
      expect(leaseFields(lease)).toEqual([]);
    } finally {
      holder.kill("SIGKILL");
    }
  },
  30_000,
);

it.skipIf(process.platform === "win32")(
  "gives up on a held lease after its wait and names the holder",
  async () => {
    const { env, lease } = fakeDevice();
    const holder = spawn(
      process.execPath,
      ["scripts/heavy.ts", "--device=sn-fake", "sleep", "20"],
      { cwd: root, env, stdio: "ignore" },
    );
    try {
      await until(
        () => leaseFields(lease).length === 4,
        "the lease to name the child",
      );
      const waiter = await exited(["--device=sn-fake", "true"], {
        ...env,
        SN_HEAVY_WAIT_SECONDS: "1",
      });
      expect(waiter.code).toBe(2);
      expect(waiter.stderr).toContain(
        `InfraError: heavy: sn-fake is still leased after`,
      );
      expect(waiter.stderr).toContain(`pid ${holder.pid}`);
    } finally {
      holder.kill("SIGKILL");
    }
  },
  30_000,
);

it.skipIf(process.platform === "win32")(
  "stops a device run that goes over its limit and reports it as infrastructure",
  async () => {
    const { env, home } = fakeDevice();
    const marks = path.join(home, "marks");
    const run = await exited(
      ["--device=sn-fake", "sh", "-c", `echo $$ > ${marks}; sleep 30`],
      { ...env, SN_HEAVY_RUN_SECONDS: "2" },
    );
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("went over");
    expect(() =>
      process.kill(Number(readFileSync(marks, "utf8")), 0),
    ).toThrow();
  },
  30_000,
);

it.skipIf(process.platform === "win32")(
  "keeps a lease held while the child of a killed heavy.ts still runs",
  async () => {
    const { env, lease } = fakeDevice();
    const holder = spawn(
      process.execPath,
      ["scripts/heavy.ts", "--device=sn-fake", "sleep", "4"],
      { cwd: root, env, stdio: "ignore" },
    );
    await until(
      () => leaseFields(lease).length === 4,
      "the lease to name the child",
    );
    const child = Number(leaseFields(lease)[3]);
    holder.kill("SIGKILL");
    const started = Date.now();
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      ["scripts/heavy.ts", "--device=sn-fake", "sh", "-c", "echo got"],
      { cwd: root, env, timeout: 25_000 },
    );
    expect(stderr).toContain("waiting for the lease on sn-fake");
    expect(stdout.trim()).toBe("got");
    expect(() => process.kill(child, 0)).toThrow();
    expect(Date.now() - started).toBeGreaterThan(1000);
  },
  30_000,
);

it.skipIf(process.platform === "win32")(
  "admits at most two device runs of a kind at once and lets other jobs pass a waiting one",
  async () => {
    const { home, env } = fakeDevice();
    const holders = path.join(home, ".cache", "nativium", "heavy");
    mkdirSync(holders, { recursive: true });
    const running = [0, 1].map(() => {
      const holder = spawn("sleep", ["60"], { stdio: "ignore" });
      const file = path.join(holders, String(holder.pid));
      writeFileSync(`${file}.protocol`, "3");
      writeFileSync(`${file}.device`, "android");
      writeFileSync(file, "100");
      return holder;
    });
    const jobEnv = {
      ...env,
      SN_HEAVY_LOCK: undefined,
      SN_HEAVY_MEMORY: "10000",
    };
    const third = spawn(
      process.execPath,
      ["scripts/heavy.ts", "--device=sn-fake", "--mem=100", "echo", "third"],
      { cwd: root, env: jobEnv, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    third.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    third.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    const done = new Promise<void>((resolve) => {
      third.on("exit", () => resolve());
    });
    try {
      await until(
        () => stderr.includes("android device slots"),
        "the third device run to wait",
      );
      const other = await promisify(execFile)(
        process.execPath,
        ["scripts/heavy.ts", "--mem=100", "echo", "other"],
        { cwd: root, env: jobEnv, timeout: 15_000 },
      );
      expect(other.stdout.trim()).toBe("other");
      expect(stdout).toBe("");
      running[0]?.kill("SIGKILL");
      await done;
      expect(stdout.trim()).toBe("third");
    } finally {
      third.kill("SIGKILL");
      for (const holder of running) holder.kill("SIGKILL");
    }
  },
  30_000,
);

it.skipIf(process.platform === "win32")(
  "raises the held budget when a nested run asks for more memory, names who holds the rest, and says how long it waited",
  async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "nativium-heavy-"));
    const holders = path.join(home, ".cache", "nativium", "heavy");
    mkdirSync(holders, { recursive: true });
    const holder = spawn("sleep", ["60"], { stdio: "ignore" });
    writeFileSync(path.join(holders, `${holder.pid}.protocol`), "3");
    writeFileSync(path.join(holders, String(holder.pid)), "1000");
    const outer = spawn(
      process.execPath,
      [
        "scripts/heavy.ts",
        "--mem=100",
        process.execPath,
        "scripts/heavy.ts",
        "--mem=900",
        "sh",
        "-c",
        'cat "$SN_HEAVY_HOLDER"',
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          ...unscheduled,
          HOME: home,
          SN_HEAVY_LOCK: undefined,
          SN_HEAVY_HOLDER: undefined,
          SN_HEAVY_MEMORY: "1500",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    outer.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    outer.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    const done = new Promise<void>((resolve) => {
      outer.on("exit", () => resolve());
    });
    try {
      await until(
        () => stderr.includes("waiting to raise this job's budget to 900 MB"),
        "the nested run to wait for its larger budget",
      );
      expect(stdout).toBe("");
      expect(stderr).toMatch(
        new RegExp(
          String.raw`waiting to raise this job's budget to 900 MB of the 1500 MB budget, held by 1000 MB by pid ${holder.pid} in \S+: sleep 60`,
        ),
      );
      expect(stderr).not.toMatch(/by pid \d+ in \S+: \S*node/);
      holder.kill("SIGKILL");
      await done;
      expect(stdout.trim()).toBe("900");
      expect(stderr).toMatch(
        /heavy: raised this job's budget to 900 MB after \d+ s/,
      );
    } finally {
      outer.kill("SIGKILL");
      holder.kill("SIGKILL");
    }
  },
  30_000,
);

it.skipIf(process.platform === "win32")(
  "runs a run on a simulator host's device there with the caller's SN_ and NATIVIUM_ variables and copies its temporary files back, asking the scheduler for the limit device-run derived, and the control that asks for none leaves the device class's default",
  async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "nativium-heavy-"));
    const bin = path.join(home, "bin");
    mkdirSync(bin);
    const log = path.join(home, "log");
    writeFileSync(
      path.join(bin, "runner"),
      `#!/bin/sh\necho "runner $*" >> "${log}"\nexit 3\n`,
    );
    writeFileSync(
      path.join(bin, "rsync"),
      `#!/bin/sh\necho "rsync $*" >> "${log}"\n`,
    );
    writeFileSync(
      path.join(bin, "ssh"),
      `#!/bin/sh\necho "ssh $*" >> "${log}"\n`,
    );
    chmodSync(path.join(bin, "ssh"), 0o755);
    chmodSync(path.join(bin, "runner"), 0o755);
    chmodSync(path.join(bin, "rsync"), 0o755);
    mkdirSync(path.join(home, ".config", "nativium"), { recursive: true });
    writeFileSync(
      path.join(home, ".config", "nativium", "simulators.json"),
      JSON.stringify({
        host: "far",
        run: [path.join(bin, "runner")],
        devices: ["sn-far"],
      }),
    );
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => !/^(?:SN|NATIVIUM)_/.test(name),
        ),
      ),
      HOME: home,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      SN_HEAVY_LOCK: "held",
    };
    const heavy = async (
      extra: Record<string, string>,
    ): Promise<{ code?: number; stderr: string }> => {
      try {
        return await promisify(execFile)(
          process.execPath,
          ["scripts/heavy.ts", "--device=sn-far", "echo", "hi"],
          { cwd: root, timeout: 20_000, env: { ...env, ...extra } },
        );
      } catch (error) {
        return error as { code: number; stderr: string };
      }
    };
    const far = await heavy({ SN_WPT_ONLY: "datachannel" });
    const results = path.join(home, ".cache", "nativium", "remote");
    const [runner = "", rsync = "", ssh = ""] = readFileSync(log, "utf8")
      .trim()
      .split("\n", 3);
    expect(runner).toMatch(
      new RegExp(
        String.raw`^runner env SN_WPT_ONLY=datachannel TMPDIR=${results}/\S+-\d+ SN_HEAVY_REMOTE=1 node scripts/heavy.ts --device=sn-far echo hi$`,
      ),
    );
    const folder = /TMPDIR=(\S+)/.exec(runner)?.[1] ?? "";
    expect(rsync).toBe(
      `rsync -a -e ssh -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -o ConnectTimeout=10 far:${folder}/ ${folder}/`,
    );
    expect(ssh).toBe(
      `ssh -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -o ConnectTimeout=10 far rm -rf ${folder}`,
    );
    expect(existsSync(folder)).toBe(true);
    expect(far.code).toBe(3);
    const here = await heavy({ NATIVIUM_IOS_HERE: "1" });
    expect(here.stderr).toContain(
      "no simulator or Android Virtual Device is named sn-far",
    );
    writeFileSync(
      path.join(home, ".config", "nativium", "simulators.json"),
      JSON.stringify({
        host: "far",
        run: [path.join(bin, "runner"), "--label", "ios", "--"],
        devices: ["sn-far"],
      }),
    );
    await heavy({ SN_DEVICE_LIMIT: "8311" });
    await heavy({
      SN_DEVICE_LIMIT: "8311",
      NATIVIUM_SCHEDULER_PLANT: "device-default-limit",
    });
    const [limited = "", planted = ""] = readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => line.startsWith("runner "))
      .slice(-2);
    expect(limited).toMatch(/^runner --label ios --limit 8311 -- env /);
    expect(planted).toMatch(/^runner --label ios -- env /);
  },
);

it.skipIf(process.platform === "win32")(
  "runs a remote run's command to the end when its stdin is empty, as under a scheduler worker",
  async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "nativium-heavy-"));
    const marker = path.join(home, "finished");
    const heavy = spawn(
      process.execPath,
      ["scripts/heavy.ts", "sh", "-c", `sleep 2; touch ${marker}`],
      {
        cwd: root,
        stdio: ["ignore", "ignore", "pipe"],
        env: {
          ...process.env,
          ...unscheduled,
          HOME: home,
          SN_HEAVY_LOCK: "held",
          SN_HEAVY_REMOTE: "1",
        },
      },
    );
    let stderr = "";
    heavy.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const code = await new Promise<number | null>((resolve) =>
      heavy.on("exit", resolve),
    );
    expect(stderr).not.toContain("Assertion failed");
    expect(code).toBe(0);
    expect(existsSync(marker)).toBe(true);
  },
);

function heavyHome(): { home: string; holders: string } {
  const home = mkdtempSync(path.join(os.tmpdir(), "nativium-heavy-"));
  const holders = path.join(home, ".cache", "nativium", "heavy");
  mkdirSync(holders, { recursive: true });
  return { home, holders };
}

function plantHolder(
  holders: string,
  budget: number,
): ReturnType<typeof spawn> {
  const holder = spawn("sleep", ["60"], { stdio: "ignore" });
  const file = path.join(holders, String(holder.pid));
  writeFileSync(`${file}.protocol`, "3");
  writeFileSync(file, String(budget));
  return holder;
}

function startHeavy(
  home: string,
  args: Array<string>,
  extra: NodeJS.ProcessEnv = {},
): {
  child: ReturnType<typeof spawn>;
  stderr: () => string;
  exited: Promise<number | null>;
} {
  const child = spawn(process.execPath, ["scripts/heavy.ts", ...args], {
    cwd: root,
    env: {
      ...process.env,
      ...unscheduled,
      HOME: home,
      SN_HEAVY_LOCK: undefined,
      SN_HEAVY_MEMORY: "1000",
      ...extra,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let text = "";
  child.stderr.on("data", (chunk: Buffer) => {
    text += chunk.toString("utf8");
  });
  const exited = new Promise<number | null>((resolve) => {
    child.on("exit", (code) => resolve(code));
  });
  return { child, stderr: () => text, exited };
}

function journalLines(holders: string): Array<string> {
  const file = path.join(holders, "journal");
  return existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line !== "")
    : [];
}

async function scheduledPastFullBudget(
  plant: string,
): Promise<{ scheduled: Array<string>; next: Array<string> }> {
  const { home, holders } = heavyHome();
  const holder = plantHolder(holders, 1000);
  const job = startHeavy(home, ["--mem=600", "sleep", "3"], {
    NATIVIUM_SCHEDULER_CLASS: "gate",
    NATIVIUM_SCHEDULER_ADMITTED: "1",
    NATIVIUM_SCHEDULER_PLANT: plant,
  });
  let next: ReturnType<typeof startHeavy> | undefined;
  try {
    await until(
      () => events(holders, "class=gate").length > 0,
      "the scheduled job to reach heavy.ts",
    );
    await delay(1000);
    const scheduled = events(holders, "class=gate");
    holder.kill("SIGKILL");
    next = startHeavy(home, ["--mem=600", "true"]);
    await until(
      () => events(holders, "class=-").length > 0,
      "the next job to reach heavy.ts",
    );
    await exitOf(job, "the scheduled job");
    await exitOf(next, "the next job");
    return { scheduled, next: events(holders, "class=-") };
  } finally {
    for (const child of [job.child, next?.child, holder])
      child?.kill("SIGKILL");
  }
}

it.skipIf(process.platform === "win32")(
  "admits a job the scheduler started at once past a full budget, counts its budget against the next job, and the control without it queues the scheduled job",
  async () => {
    const [kept, planted] = await Promise.all([
      scheduledPastFullBudget(""),
      scheduledPastFullBudget("heavy-queue"),
    ]);
    expect(kept.scheduled).toEqual(["grant"]);
    expect(kept.next).toEqual(["wait", "grant", "release"]);
    expect(planted.scheduled).toEqual(["wait"]);
  },
  60_000,
);

it.skipIf(process.platform === "win32")(
  "keeps a job's ticket in the format an older heavy.ts reads, and waits behind an older heavy.ts's ticket",
  async () => {
    const { home, holders } = heavyHome();
    const queue = path.join(holders, "queue");
    mkdirSync(queue, { recursive: true });
    const waiter = spawn("sleep", ["60"], { stdio: "ignore" });
    const older = `${String(Date.now() - 1000).padStart(15, "0")}-${waiter.pid}`;
    writeFileSync(path.join(queue, older), "");
    const job = startHeavy(home, ["--mem=100", "sleep", "3"]);
    try {
      await until(
        () => events(holders).includes("wait"),
        "the job to queue behind the older ticket",
      );
      const tickets = readdirSync(queue).filter((name) => name !== older);
      expect(tickets).toEqual([expect.stringMatching(/^\d{15}-\d+$/)]);
      expect(job.stderr()).toContain("heavy: waiting for 100 MB");
      await delay(1000);
      expect(job.child.exitCode).toBeNull();
      waiter.kill("SIGKILL");
      expect(await exitOf(job, "the job")).toBe(0);
    } finally {
      job.child.kill("SIGKILL");
      waiter.kill("SIGKILL");
    }
  },
  30_000,
);
