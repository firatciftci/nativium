import { Worker } from "node:worker_threads";
import { afterAll, afterEach, beforeEach, expect } from "vitest";

const BETWEEN_TESTS = 60_000;
const GRACE = 30_000;
const NAME_BYTES = 1024;

const WATCH = String.raw`
const { workerData } = require("node:worker_threads");
const { writeSync } = require("node:fs");
const [state, name] = workerData;
const pause = new Int32Array(new SharedArrayBuffer(4));
let seen = -1;
let since = Date.now();
for (;;) {
  Atomics.wait(pause, 0, 0, 1000);
  const generation = Atomics.load(state, 0);
  if (generation !== seen) {
    seen = generation;
    since = Date.now();
    continue;
  }
  const budget = Atomics.load(state, 1);
  if (budget > 0 && Date.now() - since > budget) {
    const at = new TextDecoder().decode(name.slice()).replace(/\0+$/, "");
    writeSync(2, "test watchdog: no progress for " + budget + " ms in " + at + "; killing the worker\n");
    process.kill(process.pid, "SIGKILL");
  }
}
`;

type Watchdog = { state: Int32Array; name: Uint8Array };

const holder = globalThis as { testWatchdog?: Watchdog };

function start(): Watchdog {
  const watchdog = {
    state: new Int32Array(new SharedArrayBuffer(8)),
    name: new Uint8Array(new SharedArrayBuffer(NAME_BYTES)),
  };
  new Worker(WATCH, {
    eval: true,
    workerData: [watchdog.state, watchdog.name],
  }).unref();
  return watchdog;
}

const watchdog = (holder.testWatchdog ??= start());

function arm(budget: number, at: string): void {
  watchdog.name.fill(0);
  new TextEncoder().encodeInto(at, watchdog.name);
  Atomics.store(watchdog.state, 1, budget);
  Atomics.add(watchdog.state, 0, 1);
}

arm(BETWEEN_TESTS, expect.getState().testPath ?? "a test file");

Object.assign(globalThis, {
  holdTestWatchdog: (timeout: number) => {
    arm(timeout + GRACE, `${expect.getState().testPath ?? "a test file"} hook`);
  },
});

beforeEach(({ task }) => {
  arm(task.timeout + GRACE, `${task.file.name} > ${task.fullTestName}`);
});

afterEach(({ task }) => {
  arm(BETWEEN_TESTS, `${task.file.name} after ${task.fullTestName}`);
});

afterAll(() => {
  arm(0, "");
});
