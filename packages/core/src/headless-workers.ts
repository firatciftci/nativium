import type { MessagePort } from "node:worker_threads";
import { availableParallelism, totalmem } from "node:os";
import {
  MessageChannel,
  receiveMessageOnPort,
  Worker as Thread,
} from "node:worker_threads";
import { binding } from "#binding";
import type { SyncCall } from "./headless-sync.ts";
import type { Host } from "./host.ts";
import {
  fileSystemRoot,
  unlockFileSystem,
  workerOwner,
} from "./headless-file-system.ts";
import { answerRelays } from "./headless-sync.ts";

type Delivery = {
  port: number;
  json: string;
  data: Uint8Array | null;
  ports: Array<number>;
};

type Ports = {
  portsAttach: (wake?: () => void, parent?: number) => number;
  portsWake: (runtime: number, wake: () => void) => void;
  portsDetach: (runtime: number) => void;
  portsChannel: (runtime: number) => Array<number>;
  portsJoin: (runtime: number, name: string) => number;
  portsPost: (
    runtime: number,
    port: number,
    json: string,
    data: Uint8Array | null,
    ports: Array<number>,
  ) => boolean;
  portsStart: (runtime: number, port: number) => void;
  portsClose: (runtime: number, port: number) => void;
  portsTransfer: (from: number, port: number, to: number) => boolean;
  portsNext: (runtime: number) => Delivery | null;
  blobsRegister: (
    runtime: number,
    url: string,
    kind: string,
    data: Uint8Array | null,
  ) => boolean;
  blobsRevoke: (url: string) => void;
  blobsRead: (url: string) => { kind: string; data: Uint8Array } | null;
};

export type WorkerHost = Required<
  Pick<
    Host,
    | "portChannel"
    | "portPost"
    | "portStart"
    | "portClose"
    | "portJoin"
    | "isDetachable"
    | "shareBuffer"
    | "sharedBuffer"
    | "workerStart"
    | "workerTerminate"
    | "blobRegister"
    | "blobRevoke"
    | "blobRead"
    | "hardwareConcurrency"
    | "physicalMemory"
  >
>;

type Share =
  | { id: number; buffer: SharedArrayBuffer }
  | { claim: number; signal: Int32Array };
type Entry = {
  child: number;
  thread: Thread | null;
  shares: MessagePort | null;
  owner: string | null;
};

const ports = binding as Ports;
const buffers = binding as { isDetachable?: (buffer: ArrayBuffer) => boolean };
const nodeClone = structuredClone;
const shared = new Map<number, SharedArrayBuffer>();
const sharePorts = new Set<MessagePort>();
const sharing = { next: 0 };

export function shareId(runtime: number): number {
  return runtime * 2 ** 32 + ++sharing.next;
}

function receiveShare(port: MessagePort, message: Share): void {
  if ("buffer" in message) {
    shared.set(message.id, message.buffer);
    return;
  }
  port.postMessage({ buffer: takeShared(message.claim) });
  Atomics.store(message.signal, 0, 1);
  Atomics.notify(message.signal, 0);
}

function takeShared(id: number): SharedArrayBuffer | null {
  for (const port of sharePorts) {
    let next = receiveMessageOnPort(port);
    while (next != null) {
      receiveShare(port, next.message as Share);
      next = receiveMessageOnPort(port);
    }
  }
  const buffer = shared.get(id);
  shared.delete(id);
  return buffer ?? null;
}
const THREAD = new URL(
  `headless-worker${import.meta.filename.slice(import.meta.filename.lastIndexOf("."))}`,
  import.meta.url,
);

const BUILDER = new URL(
  `headless-runtime${import.meta.filename.slice(import.meta.filename.lastIndexOf("."))}`,
  import.meta.url,
);

const runtime: { built: Promise<string> | null } = { built: null };

async function buildRuntime(): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const thread = new Thread(BUILDER);
    thread.once("message", (code: string) => {
      resolve(code);
      void thread.terminate();
    });
    thread.once("error", reject);
    thread.once("exit", () => {
      reject(new Error("the worker runtime did not build"));
    });
  });
}

export async function workerRuntime(): Promise<string> {
  runtime.built ??= buildRuntime();
  try {
    return await runtime.built;
  } catch (error) {
    runtime.built = null;
    throw error;
  }
}

export function blobSource(url: string): string | null {
  const found = ports.blobsRead(url);
  return found == null ? null : new TextDecoder().decode(found.data);
}

function arrayBuffer(bytes: Uint8Array | null): ArrayBuffer | null {
  if (bytes == null) return null;
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

export class HeadlessWorkers {
  private readonly target: () => Host | null;
  private readonly report: (error: unknown) => void;
  private readonly source: () => Promise<string>;
  private readonly relay: (
    call: SyncCall,
  ) =>
    | Promise<{ json: string; data: ArrayBuffer }>
    | { json: string; data: ArrayBuffer };
  private readonly threads = new Map<number, Entry>();
  private readonly waiters: Array<() => void> = [];
  private nextId = 0;
  private isDraining = false;
  private isClosed = false;
  readonly runtime: number;

  constructor({
    target,
    report,
    source,
    relay,
    runtime,
  }: {
    target: () => Host | null;
    report: (error: unknown) => void;
    source: () => Promise<string>;
    relay: HeadlessWorkers["relay"];
    runtime?: number;
  }) {
    this.target = target;
    this.report = report;
    this.source = source;
    this.relay = relay;
    const wake = (): void => {
      this.schedule();
    };
    if (runtime == null) {
      this.runtime = ports.portsAttach(wake);
    } else {
      this.runtime = runtime;
      ports.portsWake(runtime, wake);
    }
  }

  private schedule(): void {
    if (this.isDraining || this.isClosed) return;
    this.isDraining = true;
    setImmediate(() => {
      this.isDraining = false;
      this.drain();
    });
  }

  private drain(): void {
    if (this.isClosed) return;
    const message = ports.portsNext(this.runtime);
    if (message == null) return;
    this.schedule();
    try {
      this.target()?.portMessage?.(
        message.port,
        message.json,
        arrayBuffer(message.data),
        message.ports,
      );
    } catch (error) {
      this.report(error);
    }
  }

  private start(port: number, options: string): number {
    const child = ports.portsAttach(undefined, this.runtime);
    ports.portsTransfer(this.runtime, port, child);
    const id = ++this.nextId;
    const entry: Entry = { child, thread: null, shares: null, owner: null };
    this.threads.set(id, entry);
    void this.spawn(id, entry, options);
    return id;
  }

  private async spawn(
    id: number,
    entry: Entry,
    options: string,
  ): Promise<void> {
    let source: string;
    try {
      source = await this.source();
    } catch (error) {
      this.report(error);
      return;
    }
    if (this.threads.get(id) !== entry) return;
    const { port1, port2 } = new MessageChannel();
    answerRelays(port1, this.relay);
    const shares = new MessageChannel();
    shares.port1.on("message", (message: Share) => {
      receiveShare(shares.port1, message);
    });
    shares.port1.unref();
    sharePorts.add(shares.port1);
    entry.shares = shares.port1;
    const thread = new Thread(THREAD, {
      workerData: {
        runtime: entry.child,
        options,
        source,
        relay: port2,
        shares: shares.port2,
        fileSystem: fileSystemRoot(),
      },
      transferList: [port2, shares.port2],
    });
    entry.thread = thread;
    const owner = workerOwner(thread.threadId);
    entry.owner = owner;
    thread.once("exit", () => {
      unlockFileSystem(owner);
    });
    thread.on("error", (error) => {
      this.report(error);
    });
    thread.on("exit", () => {
      if (this.threads.get(id) === entry) this.terminate(id);
    });
  }

  private terminate(id: number): void {
    const entry = this.threads.get(id);
    if (entry == null) return;
    this.threads.delete(id);
    void entry.thread?.terminate();
    if (entry.owner != null) unlockFileSystem(entry.owner);
    if (entry.shares != null) {
      sharePorts.delete(entry.shares);
      entry.shares.close();
    }
    ports.portsDetach(entry.child);
    if (this.threads.size > 0) return;
    for (const resolve of this.waiters.splice(0)) resolve();
  }

  host(): WorkerHost {
    const runtime = this.runtime;
    return {
      portChannel: () => ports.portsChannel(runtime),
      portPost: (port, json, data, transferred) =>
        ports.portsPost(
          runtime,
          port,
          json,
          data == null ? null : new Uint8Array(data),
          transferred,
        ),
      portStart: (port) => {
        ports.portsStart(runtime, port);
      },
      portClose: (port) => {
        ports.portsClose(runtime, port);
      },
      portJoin: (name) => ports.portsJoin(runtime, name),
      isDetachable: (buffer) => buffers.isDetachable?.(buffer) ?? true,
      shareBuffer: (buffer) => {
        const id = shareId(runtime);
        shared.set(id, buffer as SharedArrayBuffer);
        return id;
      },
      sharedBuffer: (id) => {
        const buffer = takeShared(id);
        return buffer == null ? null : nodeClone(buffer);
      },
      workerStart: (port, options) => this.start(port, options),
      workerTerminate: (id) => {
        this.terminate(id);
      },
      blobRegister: (url, type, data) =>
        ports.blobsRegister(runtime, url, type, new Uint8Array(data)),
      blobRevoke: (url) => {
        ports.blobsRevoke(url);
      },
      blobRead: (url) => {
        const found = ports.blobsRead(url);
        return found == null
          ? null
          : [found.kind, arrayBuffer(found.data) ?? new ArrayBuffer(0)];
      },
      hardwareConcurrency: availableParallelism(),
      physicalMemory: totalmem() / (1024 * 1024),
    };
  }

  get count(): number {
    return this.threads.size;
  }

  async idle(): Promise<void> {
    if (this.threads.size === 0) return;
    return new Promise((resolve) => {
      this.waiters.push(resolve);
    });
  }

  close(): void {
    for (const id of this.threads.keys()) this.terminate(id);
    this.isClosed = true;
    ports.portsDetach(this.runtime);
  }
}
