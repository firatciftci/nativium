import type { Worker } from "#web/messaging";
import {
  dispatch,
  DOMException,
  ErrorEvent,
  missingArguments,
  trust,
  withEventHandlers,
} from "#web/events";
import { idl, illegal } from "#web/idl";
import { WORKLET } from "#web/worklet-option";
import type { AudioParam } from "./param.ts";
import {
  constructing,
  dictionary,
  double,
  executing,
  indexSize,
  invalidState,
  notSupported,
  sequence,
  unsignedLong,
} from "./convert.ts";
import { PROCESSORERROR } from "./host.ts";
import { AudioNode, contextFor, nodeId, paramOf } from "./node.ts";
import { contextSlot, TOKEN } from "./slots.ts";

type Descriptor = {
  name: string;
  defaultValue: number;
  minValue: number;
  maxValue: number;
  automationRate: "a-rate" | "k-rate";
};

type Scope = {
  worker: Worker | null;
  processors: Map<string, Array<Descriptor>>;
  requests: Map<
    number,
    { resolve: () => void; reject: (error: unknown) => void }
  >;
  nodes: Map<number, WeakRef<AudioWorkletNode>>;
  failures: Map<number, string>;
  next: number;
};

const scopes = new WeakMap<object, Scope>();
const owners = new WeakMap<object, object>();

function scopeOf(context: object): Scope {
  let scope = scopes.get(context);
  if (scope == null) {
    scope = {
      worker: null,
      processors: new Map(),
      requests: new Map(),
      nodes: new Map(),
      failures: new Map(),
      next: 0,
    };
    scopes.set(context, scope);
  }
  return scope;
}

function receive(scope: Scope, message: Record<string, unknown>): void {
  if (message.op === "registered") {
    scope.processors.set(
      String(message.name),
      message.parameters as Array<Descriptor>,
    );
    return;
  }
  if (message.op === "module") {
    const request = scope.requests.get(Number(message.id));
    scope.requests.delete(Number(message.id));
    if (message.ok === true) request?.resolve();
    else
      request?.reject(
        new DOMException("Unable to load a worklet's module.", "AbortError"),
      );
    return;
  }
  if (message.op === "failure") {
    scope.failures.set(Number(message.node), String(message.message));
    return;
  }
  if (message.op !== "error") return;
  const node = scope.nodes.get(Number(message.node))?.deref();
  if (node != null) processorError(node, String(message.message));
}

function processorError(node: AudioWorkletNode, message: string): void {
  const event = new ErrorEvent("processorerror", { message });
  trust(event);
  dispatch(node, event);
}

function connect(context: object, scope: Scope): Worker {
  if (scope.worker != null) return scope.worker;
  const location = Reflect.get(globalThis, "location") as Location | undefined;
  const Constructor: unknown = Reflect.get(globalThis, "Worker");
  const worker = new (Constructor as typeof Worker)(location?.href ?? "", {
    type: "module",
    [WORKLET]: { sampleRate: contextSlot(context)?.sampleRate ?? 44_100 },
  });
  worker.addEventListener("message", (event) => {
    const message: unknown = Reflect.get(event, "data");
    if (message != null && typeof message === "object")
      receive(scope, message as Record<string, unknown>);
  });
  scope.worker = worker;
  return worker;
}

export class Worklet {
  constructor(token?: symbol, context?: object) {
    if (token !== TOKEN || context == null)
      throw new TypeError("Illegal constructor");
    owners.set(this, context);
  }

  async addModule(moduleURL: unknown, options?: unknown): Promise<void> {
    const where = executing("addModule", "Worklet");
    const context = owners.get(this);
    if (context == null) throw illegal();
    if (arguments.length === 0)
      throw missingArguments("Worklet", 1, 0, "addModule");
    dictionary(options, where, "WorkletOptions");
    const base = Reflect.get(globalThis, "location") as Location | undefined;
    const parsed = URL.parse(String(moduleURL), base?.href);
    if (parsed == null)
      throw new DOMException(
        `'${String(moduleURL)}' is not a valid URL.`,
        "SyntaxError",
      );
    const scope = scopeOf(context);
    const worker = connect(context, scope);
    scope.next += 1;
    const id = scope.next;
    const loaded = new Promise<void>((resolve, reject) => {
      scope.requests.set(id, { resolve, reject });
    });
    worker.postMessage({ op: "module", id, url: parsed.href });
    return loaded;
  }
}
idl(Worklet);

export class AudioWorklet extends Worklet {}
idl(AudioWorklet);

export function audioWorkletOf(context: object): AudioWorklet {
  return new AudioWorklet(TOKEN, context);
}

const maps = new WeakMap<object, Map<string, AudioParam>>();

function entriesOf(map: unknown): Map<string, AudioParam> {
  const found = maps.get(map as object);
  if (found == null) throw illegal();
  return found;
}

export class AudioParamMap {
  constructor(token?: symbol, entries?: Map<string, AudioParam>) {
    if (token !== TOKEN || entries == null)
      throw new TypeError("Illegal constructor");
    maps.set(this, entries);
  }

  get size(): number {
    return entriesOf(this).size;
  }

  get(key: unknown): AudioParam | undefined {
    return entriesOf(this).get(String(key));
  }

  has(key: unknown): boolean {
    return entriesOf(this).has(String(key));
  }

  forEach(
    callback: (value: AudioParam, key: string, map: AudioParamMap) => void,
    thisArg?: unknown,
  ): void {
    for (const [key, value] of entriesOf(this))
      Reflect.apply(callback, thisArg, [value, key, this]);
  }

  entries(): MapIterator<[string, AudioParam]> {
    return entriesOf(this).entries();
  }

  keys(): MapIterator<string> {
    return entriesOf(this).keys();
  }

  values(): MapIterator<AudioParam> {
    return entriesOf(this).values();
  }

  [Symbol.iterator](): MapIterator<[string, AudioParam]> {
    return entriesOf(this).entries();
  }
}
idl(AudioParamMap);

type NodeExtra = { parameters: AudioParamMap; port: MessagePort };

const extras = new WeakMap<object, NodeExtra>();

function extraOf(node: unknown): NodeExtra {
  const found = extras.get(node as object);
  if (found == null) throw illegal();
  return found;
}

type Shape = {
  inputs: number;
  outputs: number;
  outputChannelCount: Array<number>;
  parameterData: Record<string, number>;
  processorOptions: unknown;
};

function parameterData(value: unknown, where: string): Record<string, number> {
  const data: Record<string, number> = {};
  if (value != null && typeof value === "object")
    for (const [key, item] of Object.entries(value))
      data[key] = double(item, where);
  return data;
}

function checkCounts(
  counts: Array<number>,
  outputs: number,
  where: string,
): void {
  if (counts.length !== outputs)
    throw indexSize(
      `${where}AudioWorkletNode cannot be created: Length of specified 'outputChannelCount' (${counts.length}) does not match the given number of outputs (${outputs}).`,
    );
  for (const count of counts)
    if (count < 1 || count > 32)
      throw notSupported(
        `${where}The channel count provided (${count}) is outside the range [1, 32].`,
      );
}

function readShape(options: unknown, where: string): Shape {
  const given = dictionary(options, where, "AudioWorkletNodeOptions");
  const inputs =
    given.numberOfInputs === undefined ? 1 : unsignedLong(given.numberOfInputs);
  const outputs =
    given.numberOfOutputs === undefined
      ? 1
      : unsignedLong(given.numberOfOutputs);
  const counts =
    given.outputChannelCount === undefined
      ? null
      : sequence(given.outputChannelCount, where, (item) => unsignedLong(item));
  const data = parameterData(given.parameterData, where);
  if (inputs === 0 && outputs === 0)
    throw notSupported(
      `${where}AudioWorkletNode cannot be created: Number of inputs and number of outputs cannot be both zero.`,
    );
  if (counts != null) checkCounts(counts, outputs, where);
  const outputChannelCount = counts ?? [];
  if (counts == null && (inputs !== 1 || outputs !== 1))
    for (let index = 0; index < outputs; index += 1) outputChannelCount.push(1);
  return {
    inputs,
    outputs,
    outputChannelCount,
    parameterData: data,
    processorOptions: given.processorOptions,
  };
}

export class AudioWorkletNode extends AudioNode {
  constructor(context: unknown, name: unknown, options?: unknown) {
    const owner = "AudioWorkletNode";
    const found = contextFor(context, owner, arguments.length, 2);
    const where = constructing(owner);
    const key = String(name);
    const shape = readShape(options, where);
    const scope = scopeOf(found);
    if (scope.worker == null)
      throw invalidState(
        `${where}AudioWorkletNode cannot be created: AudioWorklet does not have a valid AudioWorkletGlobalScope. Load a script via audioWorklet.addModule() first.`,
      );
    const descriptors = scope.processors.get(key);
    if (descriptors == null)
      throw invalidState(
        `${where}AudioWorkletNode cannot be created: The node name '${key}' is not defined in AudioWorkletGlobalScope.`,
      );
    super(TOKEN, {
      context: found,
      name: owner,
      kind: "worklet",
      native: {
        numberOfInputs: shape.inputs,
        numberOfOutputs: shape.outputs,
        outputChannelCount: shape.outputChannelCount,
        parameters: descriptors,
        parameterData: shape.parameterData,
      },
      inputs: shape.inputs,
      outputs: shape.outputs,
      channelCount: 2,
      channelCountMode: "max",
      channelInterpretation: "speakers",
      params: descriptors.map((descriptor) => ({
        name: descriptor.name,
        defaultValue: descriptor.defaultValue,
        minValue: descriptor.minValue,
        maxValue: descriptor.maxValue,
        rate: descriptor.automationRate,
      })),
      options: dictionary(options, where, "AudioWorkletNodeOptions"),
    });
    const id = nodeId(this);
    const entries = new Map<string, AudioParam>();
    for (const descriptor of descriptors)
      entries.set(descriptor.name, paramOf(this, descriptor.name));
    const channel = new MessageChannel();
    extras.set(this, {
      parameters: new AudioParamMap(TOKEN, entries),
      port: channel.port1,
    });
    scope.nodes.set(id, new WeakRef(this));
    const slot = contextSlot(found);
    const time = Number(Reflect.get(found, "currentTime"));
    slot?.keep.add(this);
    slot?.routes.set(id, (kind) => {
      if (kind !== PROCESSORERROR) return;
      processorError(this, scope.failures.get(id) ?? "");
      scope.failures.delete(id);
    });
    connect(found, scope).postMessage(
      {
        op: "create",
        node: id,
        name: key,
        frame: Math.round(time * (slot?.sampleRate ?? 0)),
        time,
        options: {
          numberOfInputs: shape.inputs,
          numberOfOutputs: shape.outputs,
          outputChannelCount: shape.outputChannelCount,
          parameterData: shape.parameterData,
          processorOptions: shape.processorOptions,
        },
      },
      [channel.port2],
    );
  }

  get parameters(): AudioParamMap {
    return extraOf(this).parameters;
  }

  get port(): MessagePort {
    return extraOf(this).port;
  }
}
withEventHandlers(AudioWorkletNode, ["processorerror"]);
idl(AudioWorkletNode);
