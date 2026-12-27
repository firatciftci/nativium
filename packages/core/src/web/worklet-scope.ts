import type { MessagePort } from "./messaging.ts";
import type { AudioHost } from "./parts/webaudio/host.ts";
import "./common.ts";
import { setCloneScope } from "./clone.ts";
import { policyState } from "./csp.ts";
import { define } from "./define.ts";
import { DOMException, uncaughtEvent } from "./events.ts";
import { exposeInterfaces, idl } from "./idl.ts";
import { canLoadModule } from "./load.ts";
import { listen, logError, MESSAGE, NETWORK, open, post } from "./messaging.ts";
import {
  evaluateModule,
  fetchModule,
  inlineModule,
  linkModule,
  UNKNOWN_IMPORTER,
} from "./modules.ts";
import {
  deliverResponse,
  installWorkerPolicies,
  native,
  settings,
} from "./worker-host.ts";

const PROCESS = 7;
const QUANTUM = 128;
const PREFIX =
  "Failed to execute 'registerProcessor' on 'AudioWorkletGlobalScope': ";

type Descriptor = {
  name: string;
  defaultValue: number;
  minValue: number;
  maxValue: number;
  automationRate: "a-rate" | "k-rate";
};

type Definition = {
  constructor: new (options: unknown) => object;
  parameters: Array<Descriptor>;
};

type Instance = { processor: object; parameters: Array<string> };

const definitions = new Map<string, Definition>();
const instances = new Map<number, Instance>();
const pending: { port: MessagePort | null } = { port: null };
const ports = new WeakMap<object, MessagePort>();
const clock = { frame: 0, time: 0 };
const sampleRate = Number(
  (settings as { worklet?: { sampleRate?: number } }).worklet?.sampleRate ??
    44_100,
);

function reportError(error: unknown): string {
  const { message } = uncaughtEvent(error, settings.url);
  logError(message);
  return message;
}

function audio(): AudioHost | null {
  return native.audio?.() ?? null;
}

class WorkletGlobalScope {
  constructor() {
    throw new TypeError("Illegal constructor");
  }
}
idl(WorkletGlobalScope);

class AudioWorkletGlobalScope extends WorkletGlobalScope {}
idl(AudioWorkletGlobalScope);

class AudioWorkletProcessor {
  constructor() {
    const port = pending.port;
    if (port == null)
      throw new TypeError(
        "Failed to construct 'AudioWorkletProcessor': Illegal invocation of AudioWorkletProcessor constructor.",
      );
    pending.port = null;
    ports.set(this, port);
  }

  get port(): MessagePort {
    const port = ports.get(this);
    if (port == null) throw new TypeError("Illegal invocation");
    return port;
  }
}
idl(AudioWorkletProcessor);

function descriptorsOf(value: unknown, name: string): Array<Descriptor> {
  if (value === undefined) return [];
  if (
    value == null ||
    typeof value !== "object" ||
    typeof Reflect.get(value, Symbol.iterator) !== "function"
  )
    throw new TypeError(
      `${PREFIX}The provided value cannot be converted to a sequence.`,
    );
  const seen = new Set<string>();
  const result: Array<Descriptor> = [];
  for (const item of value as Iterable<Record<string, unknown>>) {
    const descriptor: Descriptor = {
      name: String(item.name),
      defaultValue: Number(item.defaultValue ?? 0),
      minValue: Number(item.minValue ?? -3.4028234663852886e38),
      maxValue: Number(item.maxValue ?? 3.4028234663852886e38),
      automationRate: item.automationRate === "k-rate" ? "k-rate" : "a-rate",
    };
    if (seen.has(descriptor.name))
      throw new DOMException(
        `${PREFIX}Found a duplicate name "${descriptor.name}" in parameterDescriptors() from the AudioWorkletProcessor definition of "${name}".`,
        "NotSupportedError",
      );
    if (
      descriptor.defaultValue < descriptor.minValue ||
      descriptor.defaultValue > descriptor.maxValue
    )
      throw new DOMException(
        `${PREFIX}The default value, ${descriptor.defaultValue}, in "${descriptor.name}" parameterDescriptors() from the AudioWorkletProcessor is out of the range [${shortFloat(descriptor.minValue)}, ${shortFloat(descriptor.maxValue)}].`,
        "InvalidStateError",
      );
    seen.add(descriptor.name);
    result.push(descriptor);
  }
  return result;
}

function registerProcessor(name: unknown, processorCtor: unknown): void {
  if (arguments.length < 2)
    throw new TypeError(
      `${PREFIX}2 arguments required, but only ${arguments.length} present.`,
    );
  const key = String(name);
  if (key === "")
    throw new DOMException(
      `${PREFIX}The processor name cannot be empty.`,
      "NotSupportedError",
    );
  if (definitions.has(key))
    throw new DOMException(
      `${PREFIX}An AudioWorkletProcessor with name:"${key}" is already registered.`,
      "NotSupportedError",
    );
  if (typeof processorCtor !== "function" || !("prototype" in processorCtor))
    throw new TypeError(
      `${PREFIX}The provided class definition of "${key}" AudioWorkletProcessor is not a constructor.`,
    );
  const prototype: unknown = Reflect.get(processorCtor, "prototype");
  if (prototype == null || typeof prototype !== "object")
    throw new TypeError(
      `${PREFIX}The 'prototype' property of the class is not an object.`,
    );
  const parameters = descriptorsOf(
    Reflect.get(processorCtor, "parameterDescriptors"),
    key,
  );
  definitions.set(key, {
    constructor: processorCtor as new (options: unknown) => object,
    parameters,
  });
  post(settings.port, MESSAGE, { op: "registered", name: key, parameters }, "");
}

function shortFloat(value: number): string {
  return String(Number(value.toPrecision(6)));
}

function channels(
  block: Float32Array,
  offset: { at: number },
  counts: Array<number>,
): Array<Array<Float32Array>> {
  return counts.map((count) =>
    Array.from({ length: count }, () => {
      const start = offset.at;
      offset.at += QUANTUM;
      return block.slice(start, start + QUANTUM);
    }),
  );
}

function runProcess(node: number, time: number, frame: number): void {
  const host = audio();
  const instance = instances.get(node);
  if (host == null || instance == null) return;
  const shape = new Float32Array(256);
  host.readFloats(node, "shape", [], shape);
  const values = [...shape];
  const take = (): Array<number> => {
    const count = values.shift() ?? 0;
    return values.splice(0, count);
  };
  const inputCounts = take();
  const outputCounts = take();
  const paramLengths = take();
  let total = 0;
  for (const length of paramLengths) total += length;
  for (const count of inputCounts) total += count * QUANTUM;
  const block = new Float32Array(total);
  host.readFloats(node, "block", [], block);
  const offset = { at: 0 };
  const inputs = channels(block, offset, inputCounts);
  const parameters: Record<string, Float32Array> = {};
  for (const [index, name] of instance.parameters.entries()) {
    const length = paramLengths[index] ?? 1;
    parameters[name] = block.slice(offset.at, offset.at + length);
    offset.at += length;
  }
  const outputs = outputCounts.map((count) =>
    Array.from({ length: count }, () => new Float32Array(QUANTUM)),
  );
  clock.frame = frame;
  clock.time = time;
  let isAlive = false;
  let isFailed = false;
  try {
    const process: unknown = Reflect.get(instance.processor, "process");
    if (typeof process !== "function")
      throw new TypeError("The 'process' property is not a function.");
    isAlive = Boolean(
      Reflect.apply(process, instance.processor, [inputs, outputs, parameters]),
    );
  } catch (error) {
    isFailed = true;
    instances.delete(node);
    post(
      settings.port,
      MESSAGE,
      { op: "failure", node, message: reportError(error) },
      "",
    );
  }
  let channelTotal = 0;
  for (const count of outputCounts) channelTotal += count;
  const result = new Float32Array(channelTotal * QUANTUM);
  let at = 0;
  for (const output of outputs)
    for (const channel of output) {
      result.set(channel.subarray(0, QUANTUM), at);
      at += QUANTUM;
    }
  host.write(node, "block", [isAlive ? 1 : 0, isFailed ? 1 : 0], result);
}

function construct(
  message: Record<string, unknown>,
  port: MessagePort,
): Instance | string {
  const definition = definitions.get(String(message.name));
  if (definition == null) return "";
  pending.port = port;
  try {
    return {
      processor: Reflect.construct(definition.constructor, [message.options]),
      parameters: definition.parameters.map((item) => item.name),
    };
  } catch (error) {
    return reportError(error);
  } finally {
    pending.port = null;
  }
}

function create(message: Record<string, unknown>, port: MessagePort): void {
  const node = Number(message.node);
  clock.frame = Number(message.frame);
  clock.time = Number(message.time);
  const instance = construct(message, port);
  if (typeof instance === "string")
    post(settings.port, MESSAGE, { op: "error", node, message: instance }, "");
  else instances.set(node, instance);
  audio()?.attach(node, (target, kind, a, b) => {
    if (kind !== PROCESS) return;
    if (instances.has(target)) runProcess(target, a, b);
    else audio()?.write(target, "block", [0, 0], new Float32Array(0));
  });
}

async function didRunModule(url: string): Promise<boolean> {
  const importer = UNKNOWN_IMPORTER;
  if (!canLoadModule(policyState.current(), "javascript", url, importer))
    return false;
  if (
    /^https?:/u.test(url) &&
    !new URL(url).pathname.includes("/__nativium/")
  ) {
    const record = await fetchModule(url, importer, undefined, undefined, {
      isChecked: true,
    });
    await linkModule(record);
    await evaluateModule(record);
    return true;
  }
  const source =
    url.startsWith("blob:") || url.startsWith("data:")
      ? native.read?.(url)
      : null;
  if (source == null) return native.load?.(url) === true;
  const record = inlineModule(source, url, importer);
  await linkModule(record);
  await evaluateModule(record);
  return true;
}

async function loadModule(id: number, url: string): Promise<void> {
  let isLoaded = false;
  try {
    isLoaded = await didRunModule(url);
  } catch (error) {
    reportError(error);
  }
  post(settings.port, MESSAGE, { op: "module", id, ok: isLoaded }, "");
}

export function installWorkletScope(): void {
  native.uncaught = reportError;
  installWorkerPolicies();
  setCloneScope("AudioWorkletGlobalScope");
  define("WorkletGlobalScope", WorkletGlobalScope);
  define("AudioWorkletGlobalScope", AudioWorkletGlobalScope);
  define("AudioWorkletProcessor", AudioWorkletProcessor);
  define("registerProcessor", registerProcessor);
  for (const [name, read] of [
    ["currentFrame", () => clock.frame],
    ["currentTime", () => clock.time],
    ["sampleRate", () => sampleRate],
  ] as const)
    Object.defineProperty(globalThis, name, {
      get: read,
      configurable: true,
      enumerable: true,
    });
  define("port", new MessageChannel().port1);
  exposeInterfaces();
  listen(settings.port, (kind, data, transferred) => {
    const opened = open(data, transferred);
    if (kind === NETWORK && Array.isArray(opened?.data)) {
      const [op, id, ...rest] = opened.data as Array<unknown>;
      deliverResponse(op, Number(id), rest);
    }
    if (kind !== MESSAGE) return;
    const message = opened?.data as Record<string, unknown> | undefined;
    if (message == null) return;
    if (message.op === "module")
      void loadModule(Number(message.id), String(message.url));
    else if (message.op === "create" && opened?.ports[0] != null)
      create(message, opened.ports[0]);
  });
}
