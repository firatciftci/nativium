import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { createLogger } from "vite";
import type { Controller, Device } from "#core/dev/index";
import { withToken } from "#core/dev/token";
import { Hub } from "#vite/hub";
import { adb, adbPath, install, phone, uninstall } from "./adb.ts";
import {
  applicationId,
  buildApp,
  enterApp,
  medians,
  runOnDevice,
} from "./device-perf.ts";
import { listen } from "./device.ts";

const WINDOW = 2500;
const PERF = "/data/local/tmp/nativium-perf.data";

const { values } = parseArgs({
  options: {
    device: { type: "string" },
    serial: { type: "string" },
    rounds: { type: "string", default: "6" },
    only: { type: "string", default: "route,list,dialog" },
    sample: { type: "string" },
    here: { type: "boolean", default: false },
    folder: { type: "string" },
  },
});
const rounds = Number(values.rounds);

const ACTIONS: Record<string, string> = {
  route: `(() => { const link = document.querySelector("a.entry"); link?.click(); return link != null; })()`,
  list: `(() => { const field = document.querySelector("input.search"); if (field == null) return false; field.value = "ka"; field.dispatchEvent(new InputEvent("input", { bubbles: true, data: "a", inputType: "insertText" })); return true; })()`,
  dialog: `(() => { const button = document.querySelector("button.filters"); button?.click(); return button != null; })()`,
};
const OBSERVE = `(() => {
  const state = globalThis.__longTasks ??= { entries: [], start: 0 };
  state.entries = [];
  state.start = performance.now();
  if (!state.observer) {
    state.observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) state.entries.push(Math.round(entry.duration));
    });
    state.observer.observe({ type: "longtask" });
  }
  return true;
})()`;
const READY = `document.readyState === "complete" && document.querySelector("a.entry") != null`;
const TASKS = `globalThis.__longTasks?.entries ?? []`;

function threadTime(serial: string, pid: string): number {
  const stat = adb(serial, ["shell", "cat", `/proc/${pid}/task/${pid}/stat`]);
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return (Number(fields[11]) + Number(fields[12])) * 10;
}

async function relay(): Promise<{ port: number; close: () => Promise<void> }> {
  const logger = createLogger("silent");
  const hub = new Hub(
    () => ({ channel: "start", entry: "", root: "", driver: "", globals: "" }),
    () => logger,
    () => new Set(),
    () => ({ root: "", cacheDir: "" }),
  );
  const server = createServer((_, response) => {
    response.statusCode = 404;
    response.end();
  });
  hub.attach(server);
  const port = await listen(server, "127.0.0.1");
  return {
    port,
    close: async () => {
      await hub.channel.close?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function connect(
  port: number,
): Promise<{ controller: Controller; target: string }> {
  const { Controller: Client } = await import("#core/dev/index");
  const controller = await Client.connect(`http://localhost:${port}/`);
  for (let attempt = 0; attempt < 240; attempt++) {
    const devices = await controller.devices();
    const device = devices.find(
      (candidate: Device) => candidate.platform === "android",
    );
    if (device != null) return { controller, target: device.platform };
    await delay(500);
  }
  controller.close();
  throw new Error("the app never connected to the driver");
}

async function record(
  serial: string,
  name: string,
  file: string,
): Promise<() => Promise<void>> {
  const child = spawn(adbPath(), [
    "-s",
    serial,
    "shell",
    "simpleperf",
    "record",
    "--app",
    name,
    "-e",
    "cpu-clock",
    "--call-graph",
    "fp",
    "-f",
    values.sample ?? "",
    "--duration",
    String(WINDOW / 1000 + 0.5),
    "-o",
    PERF,
  ]);
  const exited = new Promise((resolve) => child.on("exit", resolve));
  await delay(400);
  return async () => {
    await exited;
    adb(serial, ["pull", PERF, file], { stdio: "ignore" });
    adb(serial, ["shell", "rm", "-f", PERF]);
  };
}

type Session = {
  serial: string;
  name: string;
  pid: string;
  evaluate: (code: string) => Promise<unknown>;
};

async function isReady(session: Session): Promise<boolean> {
  try {
    return (await session.evaluate(READY)) === true;
  } catch {
    return false;
  }
}

async function run(
  session: Session,
  action: string,
  round: number,
): Promise<Map<string, number>> {
  const code = ACTIONS[action];
  if (code == null) throw new Error(`no action named ${action}`);
  await session.evaluate('(setTimeout(() => location.assign("/"), 50), true)');
  await delay(2000);
  const deadline = Date.now() + 60_000;
  while (!(await isReady(session))) {
    if (Date.now() > deadline)
      throw new Error("the page never loaded after the reload");
    await delay(500);
  }
  await delay(4000);
  await session.evaluate(OBSERVE);
  const before = threadTime(session.serial, session.pid);
  const file = path.join(tmpdir(), `long-tasks-${action}-${round}.data`);
  const sampled =
    values.sample == null
      ? null
      : await record(session.serial, session.name, file);
  if ((await session.evaluate(code)) !== true)
    throw new Error(`the ${action} action found nothing to do`);
  await delay(WINDOW);
  const cpu = threadTime(session.serial, session.pid) - before;
  await sampled?.();
  const tasks = (await session.evaluate(TASKS)) as Array<number>;
  let sum = 0;
  for (const duration of tasks) sum += duration;
  const row = new Map([
    ["long-task sum", sum],
    ["longest", Math.max(0, ...tasks)],
    ["UI thread", cpu],
  ]);
  process.stdout.write(
    `${action} round ${round}: ${describe(row)}${sampled == null ? "" : `, profile ${file}`}\n`,
  );
  return row;
}

function launch(serial: string, name: string, port: number): void {
  const component =
    adb(serial, [
      "shell",
      "cmd",
      "package",
      "resolve-activity",
      "--brief",
      name,
    ])
      .trim()
      .split("\n")
      .at(-1) ?? "";
  adb(serial, [
    "shell",
    "am",
    "start",
    "-S",
    "-n",
    component,
    "--es",
    "nativiumServer",
    withToken(`http://localhost:${port}/`),
  ]);
}

async function measure(serial: string, apk: string): Promise<void> {
  const name = applicationId();
  const { port, close } = await relay();
  adb(serial, ["reverse", `tcp:${port}`, `tcp:${port}`]);
  const rows = new Map<string, Array<Map<string, number>>>();
  try {
    await install(serial, apk);
    launch(serial, name, port);
    const { controller, target } = await connect(port);
    const session: Session = {
      serial,
      name,
      pid: adb(serial, ["shell", "pidof", name]).trim(),
      evaluate: async (code) => controller.drive("eval", [code], target),
    };
    try {
      for (let round = 1; round <= rounds; round++)
        for (const action of values.only.split(","))
          rows.set(action, [
            ...(rows.get(action) ?? []),
            await run(session, action, round),
          ]);
    } finally {
      controller.close();
    }
  } finally {
    adb(serial, ["shell", "am", "force-stop", name]);
    uninstall(serial, name);
    adb(serial, ["reverse", "--remove", `tcp:${port}`]);
    await close();
  }
  for (const [action, each] of rows)
    process.stdout.write(
      `${action}, median of ${each.length}: ${describe(medians(each))}\n`,
    );
}

function describe(row: Map<string, number>): string {
  return [...row].map(([label, value]) => `${label} ${value} ms`).join(", ");
}

enterApp(values.folder);
if (values.here)
  await measure(
    process.env.ANDROID_SERIAL ?? "",
    buildApp("android", ["--driver"]),
  );
else if (values.serial != null)
  await measure(phone(values.serial), buildApp("android", ["--driver"]));
else if (values.device == null)
  throw new Error(
    "usage: node scripts/long-tasks.ts --device=<emulator> | --serial=<phone> [--rounds=6] [--only=route,list,dialog] [--sample=<hz>], from tools/long-tasks",
  );
else
  runOnDevice(values.device, import.meta.filename, [
    `--rounds=${rounds}`,
    `--only=${values.only}`,
    ...(values.sample == null ? [] : [`--sample=${values.sample}`]),
  ]);
