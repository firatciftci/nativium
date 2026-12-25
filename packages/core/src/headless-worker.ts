import type { MessagePort } from "node:worker_threads";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { types } from "node:util";
import vm from "node:vm";
import {
  moveMessagePortToContext,
  receiveMessageOnPort,
  threadId,
  workerData,
} from "node:worker_threads";
import type { Host } from "./host.ts";
import { headlessAudio } from "./headless-audio.ts";
import { canvasRun } from "./headless-canvas.ts";
import { codec, codecPush } from "./headless-codec.ts";
import { fileSystemStub, workerOwner } from "./headless-file-system.ts";
import { headlessWebGPU, headlessWebRTC } from "./headless-gl.ts";
import { hermesGlobals } from "./headless-globals.ts";
import { randomBuffer, subtle } from "./headless-subtle.ts";
import { relaySync, syncCall } from "./headless-sync.ts";
import { headlessWasm } from "./headless-wasm.ts";
import { webNatives } from "./headless-web-natives.ts";
import { blobSource, HeadlessWorkers, shareId } from "./headless-workers.ts";
import { transformHandler } from "./web/handler-transform.ts";
import { transformModule } from "./web/module-transform.ts";
import { analyzeScript } from "./web/script-parser.ts";
import { functionFailure, syntaxFailure } from "./web/syntax-error.ts";

const REDIRECTED = 4;
const FETCH = `fetch(process.argv[1], { redirect: "manual" }).then(async (response) => {
  const location = [301, 302, 303, 307, 308].includes(response.status) ? response.headers.get("location") : null;
  process.exitCode = location != null ? ${REDIRECTED} : response.ok ? 0 : 2;
  process.stdout.write(location ?? Buffer.from(await response.arrayBuffer()));
}, () => process.exit(3));`;

const { runtime, options, source, relay, shares } = workerData as {
  runtime: number;
  options: string;
  source: string;
  relay: MessagePort;
  shares: MessagePort;
};
const settings = JSON.parse(options) as { runtime: string };
const keepAlive = setInterval(() => {}, 1 << 30);
type Tracker = (
  promise: Promise<unknown>,
  operation: "reject" | "handle",
  reason: unknown,
) => void;

const state: { isClosed: boolean; tracker: Tracker | null } = {
  isClosed: false,
  tracker: null,
};

process.on("unhandledRejection", (reason, promise) => {
  state.tracker?.(promise, "reject", reason);
});
process.on("rejectionHandled", (promise: Promise<unknown>) => {
  state.tracker?.(promise, "handle", undefined);
});

function requestSync(
  method: string,
  url: string,
  headers: Array<[string, string]>,
  body: ArrayBuffer | null,
  timeout: number,
  hasCredentials: boolean,
): [string, ArrayBuffer] {
  const { json, data } = relaySync(
    relay,
    syncCall(method, url, headers, body, timeout, hasCredentials),
  );
  return [json, data];
}

function fetched(url: string): { source?: string | null; redirect?: string } {
  if (url.startsWith("blob:")) return { source: blobSource(url) };
  try {
    if (url.startsWith("file:"))
      return { source: readFileSync(fileURLToPath(url), "utf8") };
  } catch {
    return {};
  }
  const { status, stdout } = spawnSync(process.execPath, ["-e", FETCH, url], {
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "ignore"],
    encoding: "utf8",
  });
  if (status === REDIRECTED) return { redirect: stdout };
  return status === 0 ? { source: stdout } : {};
}

const host: Host = {
  apply: () => {},
  worker: options,
  platform: "headless",
  canvas: canvasRun,
  webgpu: headlessWebGPU,
  wasm: headlessWasm,
  audio: headlessAudio,
  webrtc: headlessWebRTC,
  requestSync,
  natives: webNatives({ "sn.fs": fileSystemStub(workerOwner(threadId)) }),
  scriptTools: {
    analyze: analyzeScript,
    transformModule,
    syntaxFailure,
    functionFailure,
    transformHandler,
  },
};
const report = (error: unknown): void => {
  host.uncaught?.(error);
};
const workers = new HeadlessWorkers({
  target: () => host,
  report,
  source: async () => source,
  relay: (call) => relaySync(relay, call),
  runtime,
});
const context = vm.createContext({
  __nativium: host,
  ...hermesGlobals(report, () => state.isClosed),
  HermesInternal: {
    isPromise: types.isPromise,
    enablePromiseRejectionTracker: (options: {
      hostPromiseRejectionTracker: Tracker;
    }) => {
      state.tracker = options.hostPromiseRejectionTracker;
    },
  },
});
const sharesInContext = moveMessagePortToContext(shares, context);

Object.assign(host, workers.host(), {
  randomBytes: randomBuffer,
  subtle,
  codec,
  codecPush,
  load: (url: string) => {
    const { source: code, redirect } = fetched(url);
    if (code == null) return redirect ?? false;
    vm.runInContext(code, context, { filename: url });
    return true;
  },
  read: (url: string) => fetched(url).source ?? null,
  shareBuffer: (buffer: object): number => {
    const id = shareId(runtime);
    sharesInContext.postMessage({ id, buffer });
    return id;
  },
  sharedBuffer: (id: number): object | null => {
    const signal = new Int32Array(new SharedArrayBuffer(4));
    sharesInContext.postMessage({ claim: id, signal });
    Atomics.wait(signal, 0, 0);
    const reply = receiveMessageOnPort(sharesInContext)?.message as
      | { buffer: object | null }
      | undefined;
    return reply?.buffer ?? null;
  },
  evaluate: (source: string, url: string): unknown =>
    vm.runInContext(source, context, { filename: url }),
  close: () => {
    state.isClosed = true;
    setImmediate(() => {
      clearInterval(keepAlive);
      workers.close();
      process.exit(0);
    });
  },
} satisfies Partial<Host>);

vm.runInContext(source, context, { filename: settings.runtime });
