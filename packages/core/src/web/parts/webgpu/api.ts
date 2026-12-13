import { detach, pin } from "#web/clone";
import {
  dispatch,
  DOMException,
  Event,
  EventTarget,
  trust,
  withEventHandlers,
} from "#web/events";
import { idl } from "#web/idl";
import { sourcePixels } from "#web/image-source";
import type { Dict } from "./encode.ts";
import type { IdlType } from "./idl.ts";
import type { Reader, WebGPUHost } from "./wire.ts";
import { convert, convertArguments, registerInterface } from "./convert.ts";
import {
  color,
  enumName,
  enumValue,
  extent,
  list,
  num,
  origin2D,
  sub,
  text,
  UNDEFINED_U32,
  writeConstants,
  writeEntryPoint,
  writeExtent,
  writeOptional,
  writeOrigin,
} from "./encode.ts";
import { ENUMS, LIMITS } from "./idl.ts";
import { applyTiers } from "./tiers.ts";
import { EVENT, OP, Wire } from "./wire.ts";

const TOKEN = Symbol("webgpu");

type Base = { id: number; label: string; device: DeviceState | null };

type DeviceState = Base & {
  token: number;
  queue: object | null;
  queueId: number;
  isLost: boolean;
  resolveLost: (info: GPUDeviceLostInfo) => void;
  lost: Promise<GPUDeviceLostInfo>;
  target: GPUDevice | null;
};

type BufferState = Base & {
  size: number;
  usage: number;
  state: "unmapped" | "pending" | "mapped";
  mode: number;
  mapOffset: number;
  mapSize: number;
  ranges: Array<{ offset: number; size: number; data: ArrayBuffer }>;
  pending: ((error: unknown) => void) | null;
  isDestroyed: boolean;
  isCreationMapped: boolean;
};

type TextureState = Base & {
  width: number;
  height: number;
  depthOrArrayLayers: number;
  mipLevelCount: number;
  sampleCount: number;
  dimension: string;
  format: string;
  usage: number;
  textureBindingViewDimension: string | undefined;
};

const states = new WeakMap<object, Base>();
const brands = new WeakMap<object, string>();

function stateOf<T extends Base>(value: unknown, name: string): T {
  const found =
    typeof value === "object" && value !== null ? states.get(value) : null;
  if (found == null || brands.get(value as object) !== name)
    throw new TypeError("Illegal invocation");
  return found as T;
}

const host: { wire: Wire | null } = { wire: null };

export function setHost(next: WebGPUHost): void {
  if (host.wire?.host !== next) host.wire = new Wire(next);
}

function wire(): Wire {
  if (host.wire == null) throw new Error("WebGPU is not available");
  return host.wire;
}

const released =
  typeof FinalizationRegistry === "function"
    ? new FinalizationRegistry<number>((id) => {
        host.wire?.host.webgpuRelease(id);
      })
    : null;

function make<T extends object>(
  Type: new (token: symbol) => T,
  name: string,
  state: Base,
): T {
  const object = new Type(TOKEN);
  states.set(object, state);
  brands.set(object, name);
  if (state.id !== 0) released?.register(object, state.id);
  return object;
}

function illegal(token: unknown): void {
  if (token !== TOKEN) throw new TypeError("Illegal constructor");
}

function method(
  type: { prototype: object },
  name: string,
  body: (this: unknown, ...args: Array<unknown>) => unknown,
): void {
  const named = {
    [name](this: unknown, ...args: Array<unknown>): unknown {
      return Reflect.apply(body, this, args);
    },
  }[name];
  Object.defineProperty(type.prototype, name, {
    value: named,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function operation(
  type: { prototype: object },
  name: string,
  owner: string,
  body: (state: Base, args: Array<unknown>) => unknown,
): void {
  method(type, name, function (this: unknown, ...args: Array<unknown>) {
    const state = stateOf(this, owner);
    return body(state, convertArguments(owner, name, args));
  });
}

class Rejection {
  readonly promise: Promise<never>;

  constructor(error: unknown) {
    this.promise = Promise.reject(error);
  }
}

function attempt<T>(run: () => T): T | Rejection {
  try {
    return run();
  } catch (error) {
    return new Rejection(error);
  }
}

function asyncOperation(
  type: { prototype: object },
  name: string,
  owner: string,
  body: (state: Base, args: Array<unknown>) => Promise<unknown>,
): void {
  method(
    type,
    name,
    function (this: unknown, ...args: Array<unknown>): unknown {
      const found = attempt(async () =>
        body(stateOf(this, owner), convertArguments(owner, name, args)),
      );
      return found instanceof Rejection ? found.promise : found;
    },
  );
}

function labeled(type: { prototype: object }, name: string): void {
  Object.defineProperty(type.prototype, "label", {
    get(this: unknown) {
      return stateOf(this, name).label;
    },
    set(this: unknown, value: unknown) {
      stateOf(this, name).label = convert(["s"], value, "") as string;
    },
    enumerable: true,
    configurable: true,
  });
}

function simpleClass(
  name: string,
): { prototype: object; name: string } & (new (token: symbol) => object) {
  const type = {
    [name]: class {
      constructor(token?: symbol) {
        illegal(token);
      }
    },
  }[name];
  if (type == null) throw new Error(name);
  labeled(type, name);
  return type;
}

export const GPUTextureView = simpleClass("GPUTextureView");
export const GPUSampler = simpleClass("GPUSampler");
export const GPUBindGroupLayout = simpleClass("GPUBindGroupLayout");
export const GPUPipelineLayout = simpleClass("GPUPipelineLayout");
export const GPUBindGroup = simpleClass("GPUBindGroup");
export const GPUShaderModule = simpleClass("GPUShaderModule");
export const GPUComputePipeline = simpleClass("GPUComputePipeline");
export const GPURenderPipeline = simpleClass("GPURenderPipeline");
export const GPUCommandBuffer = simpleClass("GPUCommandBuffer");
export const GPUCommandEncoder = simpleClass("GPUCommandEncoder");
export const GPUComputePassEncoder = simpleClass("GPUComputePassEncoder");
export const GPURenderPassEncoder = simpleClass("GPURenderPassEncoder");
export const GPURenderBundle = simpleClass("GPURenderBundle");
export const GPURenderBundleEncoder = simpleClass("GPURenderBundleEncoder");
export const GPUQueue = simpleClass("GPUQueue");
export const GPUExternalTexture = simpleClass("GPUExternalTexture");

const handlers = new Map<number, (reader: Reader, kind: number) => void>();
const devices = new Map<number, DeviceState>();
const loop = { isScheduled: false, nextToken: 1 };

function token(): number {
  const value = loop.nextToken;
  loop.nextToken += 1;
  return value;
}

function await_<T>(handle: (reader: Reader, kind: number) => T): {
  token: number;
  promise: Promise<T>;
  abort: (error: unknown) => void;
} {
  const id = token();
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  handlers.set(id, (reader, kind) => {
    handlers.delete(id);
    try {
      resolve(handle(reader, kind));
    } catch (error) {
      reject(error);
    }
  });
  schedule();
  return {
    token: id,
    promise,
    abort: (error) => {
      handlers.delete(id);
      reject(error);
    },
  };
}

function skip(reader: Reader, kind: number): void {
  switch (kind) {
    case EVENT.adapter:
    case EVENT.device:
    case EVENT.computePipeline:
    case EVENT.renderPipeline:
    case EVENT.errorScope: {
      reader.number();
      reader.number();
      reader.string();
      return;
    }
    case EVENT.lost:
    case EVENT.error:
    case EVENT.map: {
      reader.number();
      reader.string();
      return;
    }
    case EVENT.workDone: {
      reader.number();
      return;
    }
    case EVENT.compilation: {
      reader.number();
      const count = reader.number();
      for (let index = 0; index < count; index++) {
        for (let field = 0; field < 5; field++) reader.number();
        reader.string();
      }
      break;
    }
    default:
  }
}

function isDelivered(reader: Reader): boolean {
  const kind = reader.number();
  if (kind === 0) return false;
  const id = reader.number();
  if (kind === EVENT.lost) deviceLost(devices.get(id), reader);
  else if (kind === EVENT.error) uncaptured(devices.get(id), reader);
  else {
    const handler = handlers.get(id);
    if (handler == null) skip(reader, kind);
    else handler(reader, kind);
  }
  return true;
}

function drain(): void {
  const current = host.wire;
  if (current == null) return;
  for (;;) {
    const reader = current.poll();
    if (reader == null) return;
    while (!reader.isDone) if (!isDelivered(reader)) return;
  }
}

function pump(): void {
  loop.isScheduled = false;
  drain();
  if (handlers.size === 0) return;
  loop.isScheduled = true;
  setTimeout(pump, 1);
}

function schedule(): void {
  if (loop.isScheduled) return;
  loop.isScheduled = true;
  setTimeout(pump, 0);
}

function call(
  op: number,
  data: ArrayBuffer | null = null,
  offset = 0,
  length = 0,
): number {
  const result = wire().call(op, data, offset, length);
  schedule();
  return result;
}

function operationError(message: string): DOMException {
  return new DOMException(message, "OperationError");
}

function bytesOf(value: unknown): {
  buffer: ArrayBuffer;
  offset: number;
  length: number;
  element: number;
} {
  if (ArrayBuffer.isView(value))
    return {
      buffer: value.buffer as ArrayBuffer,
      offset: value.byteOffset,
      length: value.byteLength,
      element:
        "BYTES_PER_ELEMENT" in value ? Number(value.BYTES_PER_ELEMENT) : 1,
    };
  const buffer = value as ArrayBuffer;
  return { buffer, offset: 0, length: buffer.byteLength, element: 1 };
}

export class GPUSupportedLimits {
  constructor(token?: symbol) {
    illegal(token);
  }
}

for (const [index, name] of LIMITS.entries())
  Object.defineProperty(GPUSupportedLimits.prototype, name, {
    get(this: unknown) {
      return (
        stateOf<Base & { values: Array<number> }>(this, "GPUSupportedLimits")
          .values[index] ?? 0
      );
    },
    enumerable: true,
    configurable: true,
  });
idl(GPUSupportedLimits);

function limits(values: Array<number>): GPUSupportedLimits {
  return make(GPUSupportedLimits, "GPUSupportedLimits", {
    id: 0,
    label: "",
    device: null,
    values,
  } as Base);
}

function readLimits(): Array<number> {
  const reader = wire().result();
  return LIMITS.map(() => reader.number());
}

function setlike(type: { prototype: object }, name: string): void {
  const items = (self: unknown): Set<string> =>
    stateOf<Base & { items: Set<string> }>(self, name).items;
  const methods: Record<
    string,
    (this: unknown, ...args: Array<unknown>) => unknown
  > = {
    has(this: unknown, value: unknown) {
      return items(this).has(String(value));
    },
    entries(this: unknown) {
      return items(this).entries();
    },
    keys(this: unknown) {
      return items(this).keys();
    },
    values(this: unknown) {
      return items(this).values();
    },
    forEach(this: unknown, callback: unknown, thisArg: unknown) {
      for (const item of items(this))
        Reflect.apply(
          callback as (...values: Array<unknown>) => void,
          thisArg,
          [item, item, this],
        );
    },
  };
  for (const [key, value] of Object.entries(methods))
    Object.defineProperty(type.prototype, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  Object.defineProperties(type.prototype, {
    size: {
      get(this: unknown) {
        return items(this).size;
      },
      enumerable: true,
      configurable: true,
    },
    [Symbol.iterator]: {
      value: methods.values,
      writable: true,
      configurable: true,
    },
  });
}

export class GPUSupportedFeatures {
  constructor(token?: symbol) {
    illegal(token);
  }
}
setlike(GPUSupportedFeatures, "GPUSupportedFeatures");
idl(GPUSupportedFeatures);

export class WGSLLanguageFeatures {
  constructor(token?: symbol) {
    illegal(token);
  }
}
setlike(WGSLLanguageFeatures, "WGSLLanguageFeatures");
idl(WGSLLanguageFeatures);

function readNames(enumeration: string): Set<string> {
  const reader = wire().result();
  const count = reader.number();
  const names = new Set<string>();
  for (let index = 0; index < count; index++) {
    const name = enumName(enumeration, reader.number());
    if (name !== "") names.add(name);
  }
  return names;
}

function features(items: Set<string>): GPUSupportedFeatures {
  return make(GPUSupportedFeatures, "GPUSupportedFeatures", {
    id: 0,
    label: "",
    device: null,
    items,
  } as Base);
}

export class GPUAdapterInfo {
  constructor(token?: symbol) {
    illegal(token);
  }
}
for (const [index, name] of [
  "vendor",
  "architecture",
  "device",
  "description",
  "subgroupMinSize",
  "subgroupMaxSize",
  "isFallbackAdapter",
].entries())
  Object.defineProperty(GPUAdapterInfo.prototype, name, {
    get(this: unknown) {
      return stateOf<Base & { values: Array<unknown> }>(this, "GPUAdapterInfo")
        .values[index];
    },
    enumerable: true,
    configurable: true,
  });
idl(GPUAdapterInfo);

const CPU_ADAPTER = 3;

function adapterInfo(adapterId: number): GPUAdapterInfo {
  wire().number(adapterId);
  call(OP.adapterInfo);
  const reader = wire().result();
  const values: Array<unknown> = [
    reader.string(),
    reader.string(),
    reader.string(),
    reader.string(),
    reader.number(),
    reader.number(),
    reader.number() === CPU_ADAPTER,
  ];
  return make(GPUAdapterInfo, "GPUAdapterInfo", {
    id: 0,
    label: "",
    device: null,
    values,
  } as Base);
}

type AdapterState = Base & {
  features: GPUSupportedFeatures;
  limits: GPUSupportedLimits;
  info: GPUAdapterInfo;
};

export class GPUAdapter {
  constructor(token?: symbol) {
    illegal(token);
  }

  get features(): GPUSupportedFeatures {
    return stateOf<AdapterState>(this, "GPUAdapter").features;
  }

  get limits(): GPUSupportedLimits {
    return stateOf<AdapterState>(this, "GPUAdapter").limits;
  }

  get info(): GPUAdapterInfo {
    return stateOf<AdapterState>(this, "GPUAdapter").info;
  }
}

function featureSet(state: GPUSupportedFeatures): Set<string> {
  return stateOf<Base & { items: Set<string> }>(state, "GPUSupportedFeatures")
    .items;
}

function requiredLimits(
  adapter: AdapterState,
  descriptor: Dict,
  where: string,
): Array<[number, number]> {
  const requested = (descriptor.requiredLimits ?? {}) as Record<
    string,
    number | undefined
  >;
  const supported = stateOf<Base & { values: Array<number> }>(
    adapter.limits,
    "GPUSupportedLimits",
  ).values;
  const entries: Array<[number, number]> = [];
  for (const [key, value] of Object.entries(requested)) {
    if (value === undefined) continue;
    const index = LIMITS.indexOf(key);
    if (index === -1)
      throw operationError(
        `${where}The limit "${key}" with a non-undefined value is not recognized.`,
      );
    const limit = supported[index] ?? 0;
    const isAlignment = key.startsWith("min");
    if (isAlignment ? value < limit : value > limit)
      throw operationError(
        `${where}Required limit (${value}) is ${isAlignment ? "lower" : "greater"} than the supported limit (${limit}).\n - While validating ${key}\n - While validating required limits\n`,
      );
    entries.push([index, value]);
  }
  return entries;
}

asyncOperation(
  GPUAdapter,
  "requestDevice",
  "GPUAdapter",
  async (base, [raw]) => {
    const adapter = base as AdapterState;
    const descriptor = raw as Dict;
    const available = featureSet(adapter.features);
    const required = list(descriptor, "requiredFeatures") as Array<string>;
    for (const feature of required)
      if (!available.has(feature))
        throw new TypeError(
          `Failed to execute 'requestDevice' on 'GPUAdapter': Unsupported feature: ${feature}`,
        );
    const where = "Failed to execute 'requestDevice' on 'GPUAdapter': ";
    const entries = requiredLimits(adapter, descriptor, where);
    const device = newDeviceState(text(descriptor, "label") ?? "");
    const { token: id, promise } = await_((reader) => {
      const status = reader.number();
      const deviceId = reader.number();
      const message = reader.string();
      if (status !== 1 || deviceId === 0) {
        devices.delete(device.token);
        throw operationError(`${where}${message}`);
      }
      device.id = deviceId;
      return createDevice(device, required, adapter.info);
    });
    device.token = id;
    devices.set(id, device);
    const w = wire();
    w.number(id)
      .number(adapter.id)
      .string(text(descriptor, "label") ?? "");
    w.number(required.length);
    for (const feature of required)
      w.number(enumValue("GPUFeatureName", feature));
    w.number(entries.length);
    for (const [index, value] of entries) w.number(index).number(value);
    w.string(text(sub(descriptor, "defaultQueue") ?? {}, "label") ?? "");
    call(OP.requestDevice);
    return promise;
  },
);
idl(GPUAdapter);

function newDeviceState(label: string): DeviceState {
  const { promise: lost, resolve: resolveLost } =
    Promise.withResolvers<GPUDeviceLostInfo>();
  return {
    id: 0,
    label,
    device: null,
    token: 0,
    queue: null,
    queueId: 0,
    isLost: false,
    resolveLost,
    lost,
    target: null,
  };
}

type DeviceExtras = {
  features: GPUSupportedFeatures;
  limits: GPUSupportedLimits;
  adapterInfo: GPUAdapterInfo;
};

const deviceExtras = new WeakMap<DeviceState, DeviceExtras>();

function createDevice(
  state: DeviceState,
  required: Array<string>,
  info: GPUAdapterInfo,
): GPUDevice {
  state.device = state;
  const device = make(GPUDevice, "GPUDevice", state);
  state.target = device;
  wire().number(state.id);
  call(OP.deviceLimits);
  const values = readLimits();
  wire().number(state.id);
  call(OP.deviceFeatures);
  const names = readNames("GPUFeatureName");
  for (const name of required) names.add(name);
  wire().number(state.id);
  state.queueId = call(OP.deviceQueue);
  state.queue = make(GPUQueue, "GPUQueue", {
    id: state.queueId,
    label: "",
    device: state,
  });
  deviceExtras.set(state, {
    features: features(names),
    limits: limits(values),
    adapterInfo: info,
  });
  return device;
}

export class GPUDeviceLostInfo {
  constructor(token?: symbol) {
    illegal(token);
  }

  get reason(): string {
    return stateOf<Base & { reason: string }>(this, "GPUDeviceLostInfo").reason;
  }

  get message(): string {
    return stateOf<Base & { message: string }>(this, "GPUDeviceLostInfo")
      .message;
  }
}
idl(GPUDeviceLostInfo);

const DESTROYED = 2;

function deviceLost(device: DeviceState | undefined, reader: Reader): void {
  if (device == null || device.isLost) {
    skip(reader, EVENT.lost);
    return;
  }
  const reason = reader.number();
  const message = reader.string();
  device.isLost = true;
  devices.delete(device.token);
  device.resolveLost(
    make(GPUDeviceLostInfo, "GPUDeviceLostInfo", {
      id: 0,
      label: "",
      device: null,
      reason: reason === DESTROYED ? "destroyed" : "unknown",
      message,
    } as Base),
  );
}

export class GPUError {
  constructor(token?: unknown, message?: unknown) {
    if (new.target === GPUError) illegal(token);
    states.set(this, { id: 0, label: String(message ?? ""), device: null });
    brands.set(this, "GPUError");
  }

  get message(): string {
    return stateOf(this, "GPUError").label;
  }
}
idl(GPUError);

function errorClass(name: string): typeof GPUError {
  const type = {
    [name]: class extends GPUError {
      constructor(...args: Array<unknown>) {
        if (args.length === 0)
          throw new TypeError(
            `Failed to construct '${name}': 1 argument required, but only 0 present.`,
          );
        super(TOKEN, convert(["s"], args[0], ""));
      }
    },
  }[name];
  if (type == null) throw new Error(name);
  idl(type);
  return type;
}

export const GPUValidationError = errorClass("GPUValidationError");
export const GPUOutOfMemoryError = errorClass("GPUOutOfMemoryError");
export const GPUInternalError = errorClass("GPUInternalError");

function gpuError(type: number, message: string): GPUError | null {
  switch (type) {
    case 2: {
      return new GPUValidationError(message);
    }
    case 3: {
      return new GPUOutOfMemoryError(message);
    }
    case 4:
    case 5: {
      return new GPUInternalError(message);
    }
    default: {
      return null;
    }
  }
}

const eventErrors = new WeakMap<object, GPUError>();

export class GPUUncapturedErrorEvent extends Event {
  constructor(type: unknown, init: unknown) {
    if (arguments.length < 2)
      throw new TypeError(
        `Failed to construct 'GPUUncapturedErrorEvent': 2 arguments required, but only ${arguments.length} present.`,
      );
    const where = "Failed to construct 'GPUUncapturedErrorEvent': ";
    const dict = convert(
      ["d", "GPUUncapturedErrorEventInit"],
      init,
      where,
    ) as Dict;
    super(String(type), init as EventInit);
    eventErrors.set(this, dict.error as GPUError);
  }

  get error(): GPUError {
    const found = eventErrors.get(this);
    if (found == null) throw new TypeError("Illegal invocation");
    return found;
  }
}
idl(GPUUncapturedErrorEvent);

function uncaptured(device: DeviceState | undefined, reader: Reader): void {
  const type = reader.number();
  const message = reader.string();
  const target = device?.target;
  const error = gpuError(type, message);
  if (target == null || error == null || device?.isLost === true) return;
  const event = new GPUUncapturedErrorEvent("uncapturederror", {
    error,
    cancelable: true,
  });
  trust(event);
  dispatch(target, event);
  if (!event.defaultPrevented) console.warn(message);
}

export class GPUDevice extends EventTarget {
  constructor(token?: symbol) {
    super();
    illegal(token);
  }

  get features(): GPUSupportedFeatures {
    return extras(this).features;
  }

  get limits(): GPUSupportedLimits {
    return extras(this).limits;
  }

  get adapterInfo(): GPUAdapterInfo {
    return extras(this).adapterInfo;
  }

  get queue(): GPUQueue {
    return stateOf<DeviceState>(this, "GPUDevice").queue as GPUQueue;
  }

  get lost(): Promise<GPUDeviceLostInfo> {
    return stateOf<DeviceState>(this, "GPUDevice").lost;
  }
}

function extras(device: unknown): DeviceExtras {
  const found = deviceExtras.get(stateOf<DeviceState>(device, "GPUDevice"));
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

labeled(GPUDevice, "GPUDevice");
withEventHandlers(GPUDevice, ["uncapturederror"]);

const mappedBuffers = new WeakMap<DeviceState, Set<BufferState>>();

function mappedOf(device: DeviceState | null): Set<BufferState> | null {
  if (device == null) return null;
  let found = mappedBuffers.get(device);
  if (found == null) {
    found = new Set();
    mappedBuffers.set(device, found);
  }
  return found;
}

operation(GPUDevice, "destroy", "GPUDevice", (state) => {
  const mapped = mappedOf(state as DeviceState) ?? [];
  for (const buffer of mapped)
    if (buffer.state === "mapped") unmap(buffer, true);
  wire().number(state.id);
  call(OP.deviceDestroy);
});

function child<T extends object>(
  type: new (token: symbol) => T,
  name: string,
  device: DeviceState,
  id: number,
  label: string,
  extra: Record<string, unknown> = {},
): T {
  return make(type, name, { id, label, device, ...extra });
}

operation(GPUDevice, "createBuffer", "GPUDevice", (base, [raw]) => {
  const device = base as DeviceState;
  const descriptor = raw as Dict;
  const size = num(descriptor, "size");
  const isMapped = descriptor.mappedAtCreation === true;
  if (isMapped && size % 4 !== 0)
    throw new RangeError(
      `Failed to execute 'createBuffer' on 'GPUDevice': createBuffer failed, size (${size}) is not a multiple of 4 when mappedAtCreation == true`,
    );
  const label = text(descriptor, "label") ?? "";
  wire()
    .number(device.id)
    .string(label)
    .number(num(descriptor, "usage"))
    .number(size)
    .bool(isMapped);
  const id = call(OP.createBuffer);
  if (id === 0 && isMapped)
    throw new RangeError(
      `Failed to execute 'createBuffer' on 'GPUDevice': createBuffer failed, size (${size}) is too large for the implementation when mappedAtCreation == true`,
    );
  const buffer = child(GPUBuffer, "GPUBuffer", device, id, label, {
    size,
    usage: num(descriptor, "usage"),
    state: isMapped ? "mapped" : "unmapped",
    mode: isMapped ? 2 : 0,
    mapOffset: 0,
    mapSize: size,
    ranges: [],
    pending: null,
    isDestroyed: false,
    isCreationMapped: isMapped,
  });
  if (isMapped)
    mappedOf(device)?.add(stateOf<BufferState>(buffer, "GPUBuffer"));
  return buffer;
});

export class GPUBuffer {
  constructor(token?: symbol) {
    illegal(token);
  }

  get size(): number {
    return stateOf<BufferState>(this, "GPUBuffer").size;
  }

  get usage(): number {
    return stateOf<BufferState>(this, "GPUBuffer").usage;
  }

  get mapState(): string {
    return stateOf<BufferState>(this, "GPUBuffer").state;
  }
}
labeled(GPUBuffer, "GPUBuffer");

const MAP_WRITE = 2;

asyncOperation(
  GPUBuffer,
  "mapAsync",
  "GPUBuffer",
  async (base, [mode, offset, size]) => {
    const buffer = base as BufferState;
    const where = "Failed to execute 'mapAsync' on 'GPUBuffer': ";
    if (buffer.state === "pending")
      throw operationError(
        `${where}Buffer already has an outstanding map pending.`,
      );
    const isMapped = buffer.state === "mapped";
    const start = Number(offset);
    const length =
      size === undefined ? Math.max(buffer.size - start, 0) : Number(size);
    if (!isMapped) buffer.state = "pending";
    const {
      token: id,
      promise,
      abort,
    } = await_((reader) => {
      const status = reader.number();
      const message = reader.string();
      if (!isMapped) buffer.pending = null;
      if (status === 1) {
        mappedOf(buffer.device)?.add(buffer);
        buffer.state = "mapped";
        buffer.mode = Number(mode);
        buffer.mapOffset = start;
        buffer.mapSize = length;
        buffer.ranges = [];
        return;
      }
      if (!isMapped) buffer.state = "unmapped";
      throw status === 3
        ? operationError(`${where}${message}`)
        : new DOMException(`${where}${message}`, "AbortError");
    });
    if (!isMapped) buffer.pending = abort;
    wire()
      .number(id)
      .number(buffer.id)
      .number(Number(mode))
      .number(start)
      .number(size === undefined ? -1 : length);
    call(OP.bufferMap);
    return promise;
  },
);

operation(GPUBuffer, "getMappedRange", "GPUBuffer", (base, [offset, size]) => {
  const buffer = base as BufferState;
  const start = Number(offset);
  const failed = operationError(
    "Failed to execute 'getMappedRange' on 'GPUBuffer': getMappedRange failed",
  );
  if (buffer.state !== "mapped") throw failed;
  const end = buffer.mapOffset + buffer.mapSize;
  const length =
    size === undefined ? Math.max(buffer.size - start, 0) : Number(size);
  if (
    start % 8 !== 0 ||
    length % 4 !== 0 ||
    start < buffer.mapOffset ||
    start + length > end ||
    buffer.ranges.some(
      (range) =>
        start < range.offset + range.size && range.offset < start + length,
    )
  )
    throw failed;
  const data = new ArrayBuffer(length);
  if (length > 0) {
    wire().number(buffer.id).number(start);
    call(OP.bufferRead, data, 0, length);
  }
  pin(data);
  buffer.ranges.push({ offset: start, size: length, data });
  return data;
});

function unmap(buffer: BufferState, isDestroy = false): void {
  if (buffer.pending != null) {
    buffer.pending(
      new DOMException(
        `Failed to execute 'mapAsync' on 'GPUBuffer': Buffer was ${isDestroy ? "destroyed" : "unmapped"} before mapping was resolved.`,
        "AbortError",
      ),
    );
    buffer.pending = null;
  }
  if (buffer.state === "mapped" && (buffer.mode & MAP_WRITE) !== 0)
    for (const range of buffer.ranges) {
      if (range.size === 0 || range.data.byteLength === 0) continue;
      wire().number(buffer.id).number(range.offset);
      call(OP.bufferWrite, range.data, 0, range.size);
    }
  for (const range of buffer.ranges) detach(range.data);
  mappedOf(buffer.device)?.delete(buffer);
  buffer.ranges = [];
  buffer.state = "unmapped";
  buffer.isCreationMapped = false;
  wire().number(buffer.id);
  call(OP.bufferUnmap);
}

operation(GPUBuffer, "unmap", "GPUBuffer", (base) => {
  unmap(base as BufferState);
});

operation(GPUBuffer, "destroy", "GPUBuffer", (base) => {
  const buffer = base as BufferState;
  if (buffer.state !== "unmapped") unmap(buffer, true);
  buffer.isDestroyed = true;
  wire().number(buffer.id);
  call(OP.bufferDestroy);
});
idl(GPUBuffer);

function textureCall(
  op: number,
  device: DeviceState,
  descriptor: Dict,
  isCanvas: boolean,
): number {
  const where = "Failed to execute 'createTexture' on 'GPUDevice': ";
  const [width = 0, height = 1, depth = 1] = extent(descriptor.size, where);
  const w = wire();
  w.number(device.id)
    .string(text(descriptor, "label") ?? "")
    .number(num(descriptor, "usage"));
  w.number(enumValue("GPUTextureDimension", descriptor.dimension));
  w.number(width).number(height).number(depth);
  w.number(enumValue("GPUTextureFormat", descriptor.format));
  w.number(num(descriptor, "mipLevelCount", 1));
  w.number(num(descriptor, "sampleCount", 1));
  const views = list(descriptor, "viewFormats");
  w.number(views.length);
  for (const format of views) w.number(enumValue("GPUTextureFormat", format));
  w.bool(isCanvas);
  return call(op);
}

function createTexture(
  device: DeviceState,
  descriptor: Dict,
  isCanvas: boolean,
): GPUTexture {
  const where = "Failed to execute 'createTexture' on 'GPUDevice': ";
  const [width = 0, height = 1, depth = 1] = extent(descriptor.size, where);
  const label = text(descriptor, "label") ?? "";
  const id = textureCall(OP.createTexture, device, descriptor, isCanvas);
  return child(GPUTexture, "GPUTexture", device, id, label, {
    width,
    height,
    depthOrArrayLayers: depth,
    mipLevelCount: num(descriptor, "mipLevelCount", 1),
    sampleCount: num(descriptor, "sampleCount", 1),
    dimension: text(descriptor, "dimension") ?? "2d",
    format: text(descriptor, "format") ?? "",
    usage: num(descriptor, "usage"),
    textureBindingViewDimension: text(
      descriptor,
      "textureBindingViewDimension",
    ),
  });
}

operation(GPUDevice, "createTexture", "GPUDevice", (base, [raw]) =>
  createTexture(base as DeviceState, raw as Dict, false),
);

export function canvasTexture(device: unknown, descriptor: Dict): GPUTexture {
  return createTexture(
    stateOf<DeviceState>(device, "GPUDevice"),
    descriptor,
    true,
  );
}

export function validateCanvasTexture(device: unknown, descriptor: Dict): void {
  textureCall(
    OP.validateTexture,
    stateOf<DeviceState>(device, "GPUDevice"),
    descriptor,
    true,
  );
}

export class GPUTexture {
  constructor(token?: symbol) {
    illegal(token);
  }
}
for (const name of [
  "width",
  "height",
  "depthOrArrayLayers",
  "mipLevelCount",
  "sampleCount",
  "dimension",
  "format",
  "usage",
  "textureBindingViewDimension",
] as const)
  Object.defineProperty(GPUTexture.prototype, name, {
    get(this: unknown) {
      return stateOf<TextureState>(this, "GPUTexture")[name];
    },
    enumerable: true,
    configurable: true,
  });
labeled(GPUTexture, "GPUTexture");

function createView(texture: Base, descriptor: Dict): object {
  const label = text(descriptor, "label") ?? "";
  const w = wire();
  w.number(texture.id).string(label);
  w.number(enumValue("GPUTextureFormat", descriptor.format));
  w.number(enumValue("GPUTextureViewDimension", descriptor.dimension));
  w.number(num(descriptor, "baseMipLevel"));
  writeOptional(w, descriptor.mipLevelCount);
  w.number(num(descriptor, "baseArrayLayer"));
  writeOptional(w, descriptor.arrayLayerCount);
  w.number(enumValue("GPUTextureAspect", descriptor.aspect ?? "all"));
  w.number(num(descriptor, "usage"));
  const id = call(OP.textureView);
  return child(GPUTextureView, "GPUTextureView", texture.device!, id, label);
}

operation(GPUTexture, "createView", "GPUTexture", (base, [raw]) =>
  createView(base, raw as Dict),
);

operation(GPUTexture, "destroy", "GPUTexture", (base) => {
  wire().number(base.id);
  call(OP.textureDestroy);
});
idl(GPUTexture);

operation(GPUDevice, "createSampler", "GPUDevice", (base, [raw]) => {
  const descriptor = raw as Dict;
  const label = text(descriptor, "label") ?? "";
  const w = wire();
  w.number(base.id).string(label);
  for (const key of ["addressModeU", "addressModeV", "addressModeW"])
    w.number(enumValue("GPUAddressMode", descriptor[key]));
  w.number(enumValue("GPUFilterMode", descriptor.magFilter));
  w.number(enumValue("GPUFilterMode", descriptor.minFilter));
  w.number(enumValue("GPUMipmapFilterMode", descriptor.mipmapFilter));
  w.number(num(descriptor, "lodMinClamp"));
  w.number(num(descriptor, "lodMaxClamp", 32));
  w.number(enumValue("GPUCompareFunction", descriptor.compare));
  w.number(num(descriptor, "maxAnisotropy", 1));
  return child(
    GPUSampler,
    "GPUSampler",
    base as DeviceState,
    call(OP.createSampler),
    label,
  );
});

operation(GPUDevice, "createBindGroupLayout", "GPUDevice", (base, [raw]) => {
  const descriptor = raw as Dict;
  const label = text(descriptor, "label") ?? "";
  const entries = list(descriptor, "entries") as Array<Dict>;
  const w = wire();
  w.number(base.id).string(label).number(entries.length);
  for (const entry of entries) {
    w.number(num(entry, "binding")).number(num(entry, "visibility"));
    const buffer = sub(entry, "buffer");
    w.bool(buffer != null);
    if (buffer != null)
      w.number(enumValue("GPUBufferBindingType", buffer.type))
        .bool(buffer.hasDynamicOffset === true)
        .number(num(buffer, "minBindingSize"));
    const sampler = sub(entry, "sampler");
    w.bool(sampler != null);
    if (sampler != null)
      w.number(enumValue("GPUSamplerBindingType", sampler.type));
    const texture = sub(entry, "texture");
    w.bool(texture != null);
    if (texture != null)
      w.number(enumValue("GPUTextureSampleType", texture.sampleType))
        .number(enumValue("GPUTextureViewDimension", texture.viewDimension))
        .bool(texture.multisampled === true);
    const storage = sub(entry, "storageTexture");
    w.bool(storage != null);
    if (storage != null)
      w.number(enumValue("GPUStorageTextureAccess", storage.access))
        .number(enumValue("GPUTextureFormat", storage.format))
        .number(enumValue("GPUTextureViewDimension", storage.viewDimension));
    w.bool(sub(entry, "externalTexture") != null);
  }
  return child(
    GPUBindGroupLayout,
    "GPUBindGroupLayout",
    base as DeviceState,
    call(OP.createBindGroupLayout),
    label,
  );
});

function idOf(value: unknown): number {
  if (typeof value !== "object" || value === null) return 0;
  return states.get(value)?.id ?? 0;
}

operation(GPUDevice, "createPipelineLayout", "GPUDevice", (base, [raw]) => {
  const descriptor = raw as Dict;
  const label = text(descriptor, "label") ?? "";
  const layouts = list(descriptor, "bindGroupLayouts");
  const w = wire();
  w.number(base.id).string(label).number(layouts.length);
  for (const layout of layouts) w.number(idOf(layout));
  w.number(num(descriptor, "immediateSize"));
  return child(
    GPUPipelineLayout,
    "GPUPipelineLayout",
    base as DeviceState,
    call(OP.createPipelineLayout),
    label,
  );
});

function defaultView(texture: object): object {
  return createView(stateOf(texture, "GPUTexture"), {});
}

operation(GPUDevice, "createBindGroup", "GPUDevice", (base, [raw]) => {
  const descriptor = raw as Dict;
  const label = text(descriptor, "label") ?? "";
  const entries = list(descriptor, "entries") as Array<Dict>;
  const w = wire();
  const resolved = entries.map(
    (entry): [number, number, number, number, number] => {
      const resource = entry.resource;
      const brand =
        typeof resource === "object" && resource !== null
          ? brands.get(resource)
          : undefined;
      const binding = num(entry, "binding");
      if (brand === "GPUSampler") return [binding, 1, idOf(resource), 0, -1];
      if (brand === "GPUExternalTexture")
        return [binding, 3, idOf(resource), 0, -1];
      if (brand === "GPUTextureView")
        return [binding, 2, idOf(resource), 0, -1];
      if (brand === "GPUTexture")
        return [binding, 2, idOf(defaultView(resource as object)), 0, -1];
      if (brand === "GPUBuffer") return [binding, 0, idOf(resource), 0, -1];
      const dict = resource as Dict;
      return [
        binding,
        0,
        idOf(dict.buffer),
        num(dict, "offset"),
        typeof dict.size === "number" ? dict.size : -1,
      ];
    },
  );
  w.number(base.id).string(label).number(idOf(descriptor.layout));
  w.number(resolved.length);
  for (const values of resolved) for (const value of values) w.number(value);
  return child(
    GPUBindGroup,
    "GPUBindGroup",
    base as DeviceState,
    call(OP.createBindGroup),
    label,
  );
});

operation(GPUDevice, "createShaderModule", "GPUDevice", (base, [raw]) => {
  const descriptor = raw as Dict;
  const label = text(descriptor, "label") ?? "";
  wire()
    .number(base.id)
    .string(label)
    .string(text(descriptor, "code") ?? "");
  return child(
    GPUShaderModule,
    "GPUShaderModule",
    base as DeviceState,
    call(OP.createShaderModule),
    label,
  );
});

export class GPUCompilationMessage {
  constructor(token?: symbol) {
    illegal(token);
  }
}
for (const [index, name] of [
  "message",
  "type",
  "lineNum",
  "linePos",
  "offset",
  "length",
].entries())
  Object.defineProperty(GPUCompilationMessage.prototype, name, {
    get(this: unknown) {
      return stateOf<Base & { values: Array<unknown> }>(
        this,
        "GPUCompilationMessage",
      ).values[index];
    },
    enumerable: true,
    configurable: true,
  });
idl(GPUCompilationMessage);

export class GPUCompilationInfo {
  constructor(token?: symbol) {
    illegal(token);
  }

  get messages(): ReadonlyArray<GPUCompilationMessage> {
    return stateOf<Base & { messages: ReadonlyArray<GPUCompilationMessage> }>(
      this,
      "GPUCompilationInfo",
    ).messages;
  }
}
idl(GPUCompilationInfo);

asyncOperation(
  GPUShaderModule,
  "getCompilationInfo",
  "GPUShaderModule",
  async (base) => {
    const { token: id, promise } = await_((reader) => {
      reader.number();
      const count = reader.number();
      const messages: Array<GPUCompilationMessage> = [];
      for (let index = 0; index < count; index++) {
        const type = enumName("GPUCompilationMessageType", reader.number());
        const numbers = [
          reader.number(),
          reader.number(),
          reader.number(),
          reader.number(),
        ];
        const message = reader.string();
        messages.push(
          make(GPUCompilationMessage, "GPUCompilationMessage", {
            id: 0,
            label: "",
            device: null,
            values: [message, type, ...numbers],
          } as Base),
        );
      }
      return make(GPUCompilationInfo, "GPUCompilationInfo", {
        id: 0,
        label: "",
        device: null,
        messages: Object.freeze(messages),
      } as Base);
    });
    wire().number(id).number(base.id);
    call(OP.compilationInfo);
    return promise;
  },
);

function writeLayout(value: unknown): void {
  wire().number(value === "auto" ? 0 : idOf(value));
}

function writeStage(stage: Dict): void {
  const w = wire();
  w.number(idOf(stage.module));
  writeEntryPoint(w, stage.entryPoint);
  writeConstants(w, stage.constants);
}

function writeComputePipeline(device: Base, descriptor: Dict): void {
  const w = wire();
  w.number(device.id).string(text(descriptor, "label") ?? "");
  writeLayout(descriptor.layout);
  writeStage(sub(descriptor, "compute") ?? {});
}

function writeStencil(face: Dict): void {
  const w = wire();
  w.number(enumValue("GPUCompareFunction", face.compare ?? "always"));
  for (const key of ["failOp", "depthFailOp", "passOp"])
    w.number(enumValue("GPUStencilOperation", face[key] ?? "keep"));
}

function writeBlend(component: Dict): void {
  const w = wire();
  w.number(enumValue("GPUBlendOperation", component.operation));
  w.number(enumValue("GPUBlendFactor", component.srcFactor));
  w.number(enumValue("GPUBlendFactor", component.dstFactor));
}

function writeRenderPipeline(device: Base, descriptor: Dict): void {
  const w = wire();
  w.number(device.id).string(text(descriptor, "label") ?? "");
  writeLayout(descriptor.layout);
  const vertex = sub(descriptor, "vertex") ?? {};
  writeStage(vertex);
  const buffers = list(vertex, "buffers");
  w.number(buffers.length);
  for (const item of buffers) {
    const layout = (item ?? null) as Dict | null;
    if (layout == null) {
      w.number(0).number(0).number(0);
      continue;
    }
    w.number(enumValue("GPUVertexStepMode", layout.stepMode));
    w.number(num(layout, "arrayStride"));
    const attributes = list(layout, "attributes") as Array<Dict>;
    w.number(attributes.length);
    for (const attribute of attributes)
      w.number(enumValue("GPUVertexFormat", attribute.format))
        .number(num(attribute, "offset"))
        .number(num(attribute, "shaderLocation"));
  }
  const primitive = sub(descriptor, "primitive") ?? {};
  w.number(
    enumValue("GPUPrimitiveTopology", primitive.topology ?? "triangle-list"),
  );
  w.number(enumValue("GPUIndexFormat", primitive.stripIndexFormat));
  w.number(enumValue("GPUFrontFace", primitive.frontFace ?? "ccw"));
  w.number(enumValue("GPUCullMode", primitive.cullMode ?? "none"));
  w.bool(primitive.unclippedDepth === true);
  const depth = sub(descriptor, "depthStencil");
  const stencil = depth ?? {};
  w.bool(depth != null);
  w.number(enumValue("GPUTextureFormat", stencil.format));
  w.number(
    stencil.depthWriteEnabled === undefined
      ? 2
      : stencil.depthWriteEnabled === true
        ? 1
        : 0,
  );
  w.number(enumValue("GPUCompareFunction", stencil.depthCompare));
  writeStencil(sub(stencil, "stencilFront") ?? {});
  writeStencil(sub(stencil, "stencilBack") ?? {});
  w.number(num(stencil, "stencilReadMask", UNDEFINED_U32));
  w.number(num(stencil, "stencilWriteMask", UNDEFINED_U32));
  w.number(num(stencil, "depthBias"));
  w.number(num(stencil, "depthBiasSlopeScale"));
  w.number(num(stencil, "depthBiasClamp"));
  const multisample = sub(descriptor, "multisample") ?? {};
  w.number(num(multisample, "count", 1));
  w.number(num(multisample, "mask", UNDEFINED_U32));
  w.bool(multisample.alphaToCoverageEnabled === true);
  const fragment = sub(descriptor, "fragment");
  w.bool(fragment != null);
  writeStage(fragment ?? {});
  const targets = list(fragment ?? {}, "targets");
  w.number(targets.length);
  for (const item of targets) {
    const target = (item ?? null) as Dict | null;
    w.number(target == null ? 0 : enumValue("GPUTextureFormat", target.format));
    const blend = target == null ? undefined : sub(target, "blend");
    w.bool(blend != null);
    writeBlend(sub(blend ?? {}, "color") ?? {});
    writeBlend(sub(blend ?? {}, "alpha") ?? {});
    w.number(target == null ? 0 : num(target, "writeMask", 15));
  }
}

const PIPELINE_REASONS = ["internal", "", "internal", "validation", "internal"];
const pipelineReasons = new WeakMap<object, string>();

export class GPUPipelineError extends DOMException {
  constructor(message: unknown = "", options?: unknown) {
    if (arguments.length < 2)
      throw new TypeError(
        `Failed to construct 'GPUPipelineError': 2 arguments required, but only ${arguments.length} present.`,
      );
    const dict = convert(
      ["d", "GPUPipelineErrorInit"],
      options,
      "Failed to construct 'GPUPipelineError': ",
    ) as Dict;
    super(String(message), "GPUPipelineError");
    pipelineReasons.set(this, String(dict.reason));
  }

  get reason(): string {
    const found = pipelineReasons.get(this);
    if (found == null) throw new TypeError("Illegal invocation");
    return found;
  }
}

idl(GPUPipelineError);

async function pipelineAsync(
  op: number,
  type: new (token: symbol) => object,
  name: string,
  device: DeviceState,
  descriptor: Dict,
  write: (device: Base, descriptor: Dict) => void,
): Promise<unknown> {
  const label = text(descriptor, "label") ?? "";
  const { token: id, promise } = await_((reader) => {
    const status = reader.number();
    const pipelineId = reader.number();
    const message = reader.string();
    if (status !== 1)
      throw new GPUPipelineError(message, {
        reason: PIPELINE_REASONS[status] ?? "internal",
      });
    return child(type, name, device, pipelineId, label);
  });
  wire().number(id);
  write(device, descriptor);
  call(op);
  return promise;
}

operation(GPUDevice, "createComputePipeline", "GPUDevice", (base, [raw]) => {
  const descriptor = raw as Dict;
  wire().number(0);
  writeComputePipeline(base, descriptor);
  return child(
    GPUComputePipeline,
    "GPUComputePipeline",
    base as DeviceState,
    call(OP.createComputePipeline),
    text(descriptor, "label") ?? "",
  );
});

operation(GPUDevice, "createRenderPipeline", "GPUDevice", (base, [raw]) => {
  const descriptor = raw as Dict;
  wire().number(0);
  writeRenderPipeline(base, descriptor);
  return child(
    GPURenderPipeline,
    "GPURenderPipeline",
    base as DeviceState,
    call(OP.createRenderPipeline),
    text(descriptor, "label") ?? "",
  );
});

asyncOperation(
  GPUDevice,
  "createComputePipelineAsync",
  "GPUDevice",
  async (base, [raw]) =>
    pipelineAsync(
      OP.createComputePipeline,
      GPUComputePipeline,
      "GPUComputePipeline",
      base as DeviceState,
      raw as Dict,
      writeComputePipeline,
    ),
);

asyncOperation(
  GPUDevice,
  "createRenderPipelineAsync",
  "GPUDevice",
  async (base, [raw]) =>
    pipelineAsync(
      OP.createRenderPipeline,
      GPURenderPipeline,
      "GPURenderPipeline",
      base as DeviceState,
      raw as Dict,
      writeRenderPipeline,
    ),
);

for (const [type, name] of [
  [GPUComputePipeline, "GPUComputePipeline"],
  [GPURenderPipeline, "GPURenderPipeline"],
] as const)
  operation(type, "getBindGroupLayout", name, (base, [index]) => {
    wire().number(base.id).number(Number(index));
    return child(
      GPUBindGroupLayout,
      "GPUBindGroupLayout",
      base.device!,
      call(OP.pipelineBindGroupLayout),
      "",
    );
  });

operation(GPUDevice, "createCommandEncoder", "GPUDevice", (base, [raw]) => {
  const label = text(raw as Dict, "label") ?? "";
  wire().number(base.id).string(label);
  return child(
    GPUCommandEncoder,
    "GPUCommandEncoder",
    base as DeviceState,
    call(OP.createCommandEncoder),
    label,
  );
});

function writeTimestamps(value: unknown): void {
  const writes = (value ?? null) as Dict | null;
  const w = wire();
  w.bool(writes != null);
  w.number(writes == null ? 0 : idOf(writes.querySet));
  writeOptional(w, writes?.beginningOfPassWriteIndex);
  writeOptional(w, writes?.endOfPassWriteIndex);
}

operation(
  GPUCommandEncoder,
  "beginComputePass",
  "GPUCommandEncoder",
  (base, [raw]) => {
    const descriptor = raw as Dict;
    const label = text(descriptor, "label") ?? "";
    wire().number(base.id).string(label);
    writeTimestamps(descriptor.timestampWrites);
    return child(
      GPUComputePassEncoder,
      "GPUComputePassEncoder",
      base.device!,
      call(OP.beginComputePass),
      label,
    );
  },
);

function viewId(value: unknown): number {
  if (value == null) return 0;
  return idOf(brands.get(value) === "GPUTexture" ? defaultView(value) : value);
}

operation(
  GPUCommandEncoder,
  "beginRenderPass",
  "GPUCommandEncoder",
  (base, [raw]) => {
    const descriptor = raw as Dict;
    const where =
      "Failed to execute 'beginRenderPass' on 'GPUCommandEncoder': ";
    const label = text(descriptor, "label") ?? "";
    const attachments = list(descriptor, "colorAttachments").map((item) => {
      const attachment = (item ?? null) as Dict | null;
      if (attachment == null) return null;
      return {
        view: viewId(attachment.view),
        resolve: viewId(attachment.resolveTarget),
        clear: color(attachment.clearValue ?? [0, 0, 0, 0], where),
        attachment,
      };
    });
    const depth = sub(descriptor, "depthStencilAttachment");
    const depthView = depth == null ? 0 : viewId(depth.view);
    const w = wire();
    w.number(base.id).string(label).number(attachments.length);
    for (const item of attachments) {
      if (item == null) {
        w.number(0).number(UNDEFINED_U32).number(0).number(0).number(0);
        w.number(0).number(0).number(0).number(0);
        continue;
      }
      w.number(item.view);
      writeOptional(w, item.attachment.depthSlice);
      w.number(item.resolve);
      w.number(enumValue("GPULoadOp", item.attachment.loadOp));
      w.number(enumValue("GPUStoreOp", item.attachment.storeOp));
      for (const value of item.clear) w.number(value);
    }
    const stencil = depth ?? {};
    w.bool(depth != null).number(depthView);
    w.number(enumValue("GPULoadOp", stencil.depthLoadOp));
    w.number(enumValue("GPUStoreOp", stencil.depthStoreOp));
    w.number(num(stencil, "depthClearValue", NaN));
    w.bool(stencil.depthReadOnly === true);
    w.number(enumValue("GPULoadOp", stencil.stencilLoadOp));
    w.number(enumValue("GPUStoreOp", stencil.stencilStoreOp));
    w.number(num(stencil, "stencilClearValue"));
    w.bool(stencil.stencilReadOnly === true);
    w.number(idOf(descriptor.occlusionQuerySet));
    writeTimestamps(descriptor.timestampWrites);
    w.number(num(descriptor, "maxDrawCount", 50_000_000));
    return child(
      GPURenderPassEncoder,
      "GPURenderPassEncoder",
      base.device!,
      call(OP.beginRenderPass),
      label,
    );
  },
);

method(
  GPUCommandEncoder,
  "copyBufferToBuffer",
  function (this: unknown, ...args: Array<unknown>) {
    const state = stateOf(this, "GPUCommandEncoder");
    const where =
      "Failed to execute 'copyBufferToBuffer' on 'GPUCommandEncoder': ";
    if (args.length < 2)
      throw new TypeError(
        `${where}2 arguments required, but only ${args.length} present.`,
      );
    const buffer: IdlType = ["i", "GPUBuffer"];
    const offset: IdlType = ["n", "unsigned long long", "E"];
    const isShort = args.length <= 3;
    const values = isShort
      ? [args[0], 0, args[1], 0, args[2]]
      : args.slice(0, 5);
    const source = convert(buffer, values[0], where);
    const sourceOffset = convert(offset, values[1], where) as number;
    const destination = convert(buffer, values[2], where);
    const destinationOffset = convert(offset, values[3], where) as number;
    const size =
      values[4] === undefined
        ? Math.max(
            stateOf<BufferState>(source, "GPUBuffer").size - sourceOffset,
            0,
          )
        : (convert(offset, values[4], where) as number);
    wire()
      .number(state.id)
      .number(idOf(source))
      .number(sourceOffset)
      .number(idOf(destination))
      .number(destinationOffset)
      .number(size);
    call(OP.copyBufferToBuffer);
  },
);

function writeTexelLayout(layout: Dict): void {
  const w = wire();
  w.number(num(layout, "offset"));
  writeOptional(w, layout.bytesPerRow);
  writeOptional(w, layout.rowsPerImage);
}

function writeTexelTexture(info: Dict, where: string): void {
  const w = wire();
  w.number(idOf(info.texture)).number(num(info, "mipLevel"));
  writeOrigin(w, info.origin, where);
  w.number(enumValue("GPUTextureAspect", info.aspect ?? "all"));
}

operation(
  GPUCommandEncoder,
  "copyBufferToTexture",
  "GPUCommandEncoder",
  (base, [source, destination, size]) => {
    const where =
      "Failed to execute 'copyBufferToTexture' on 'GPUCommandEncoder': ";
    const info = source as Dict;
    wire().number(base.id).number(idOf(info.buffer));
    writeTexelLayout(info);
    writeTexelTexture(destination as Dict, where);
    writeExtent(wire(), size, where);
    call(OP.copyBufferToTexture);
  },
);

operation(
  GPUCommandEncoder,
  "copyTextureToBuffer",
  "GPUCommandEncoder",
  (base, [source, destination, size]) => {
    const where =
      "Failed to execute 'copyTextureToBuffer' on 'GPUCommandEncoder': ";
    const info = destination as Dict;
    wire().number(base.id);
    writeTexelTexture(source as Dict, where);
    wire().number(idOf(info.buffer));
    writeTexelLayout(info);
    writeExtent(wire(), size, where);
    call(OP.copyTextureToBuffer);
  },
);

operation(
  GPUCommandEncoder,
  "copyTextureToTexture",
  "GPUCommandEncoder",
  (base, [source, destination, size]) => {
    const where =
      "Failed to execute 'copyTextureToTexture' on 'GPUCommandEncoder': ";
    wire().number(base.id);
    writeTexelTexture(source as Dict, where);
    writeTexelTexture(destination as Dict, where);
    writeExtent(wire(), size, where);
    call(OP.copyTextureToTexture);
  },
);

operation(
  GPUCommandEncoder,
  "clearBuffer",
  "GPUCommandEncoder",
  (base, [buffer, offset, size]) => {
    wire()
      .number(base.id)
      .number(idOf(buffer))
      .number(Number(offset))
      .number(typeof size === "number" ? size : -1);
    call(OP.clearBuffer);
  },
);

operation(
  GPUCommandEncoder,
  "resolveQuerySet",
  "GPUCommandEncoder",
  (base, [set, first, count, destination, offset]) => {
    wire()
      .number(base.id)
      .number(idOf(set))
      .number(Number(first))
      .number(Number(count))
      .number(idOf(destination))
      .number(Number(offset));
    call(OP.resolveQuerySet);
  },
);

operation(GPUCommandEncoder, "finish", "GPUCommandEncoder", (base, [raw]) => {
  const label = text(raw as Dict, "label") ?? "";
  wire().number(base.id).string(label);
  return child(
    GPUCommandBuffer,
    "GPUCommandBuffer",
    base.device!,
    call(OP.encoderFinish),
    label,
  );
});

const ENCODERS = [
  [GPUCommandEncoder, "GPUCommandEncoder"],
  [GPUComputePassEncoder, "GPUComputePassEncoder"],
  [GPURenderPassEncoder, "GPURenderPassEncoder"],
  [GPURenderBundleEncoder, "GPURenderBundleEncoder"],
] as const;

for (const [type, name] of ENCODERS) {
  operation(type, "pushDebugGroup", name, (base, [label]) => {
    wire().number(base.id).string(String(label));
    call(OP.pushDebugGroup);
  });
  operation(type, "popDebugGroup", name, (base) => {
    wire().number(base.id).string("");
    call(OP.popDebugGroup);
  });
  operation(type, "insertDebugMarker", name, (base, [label]) => {
    wire().number(base.id).string(String(label));
    call(OP.insertDebugMarker);
  });
}

for (const [type, name] of ENCODERS.slice(1)) {
  operation(
    type,
    "setImmediates",
    name,
    (base, [rangeOffset, data, dataOffset, size]) => {
      const where = `Failed to execute 'setImmediates' on '${name}': `;
      const bytes = bytesOf(data);
      const elements = bytes.length / bytes.element;
      const start = Number(dataOffset);
      if (start > elements)
        throw operationError(`${where}dataOffset is larger than data's size.`);
      const count = size === undefined ? elements - start : Number(size);
      if (start + count > elements)
        throw operationError(
          `${where}size is larger than the remaining size of data after dataOffset.`,
        );
      const length = count * bytes.element;
      if (length % 4 !== 0)
        throw operationError(
          `${where}size, converted to bytes, must be a multiple of 4.`,
        );
      wire().number(base.id).number(Number(rangeOffset));
      call(
        OP.setImmediates,
        bytes.buffer,
        bytes.offset + start * bytes.element,
        length,
      );
    },
  );
  operation(type, "setPipeline", name, (base, [pipeline]) => {
    wire().number(base.id).number(idOf(pipeline));
    call(OP.setPipeline);
  });
  method(
    type,
    "setBindGroup",
    function (this: unknown, ...args: Array<unknown>) {
      const state = stateOf(this, name);
      const where = `Failed to execute 'setBindGroup' on '${name}': `;
      if (args.length < 2)
        throw new TypeError(
          `${where}2 arguments required, but only ${args.length} present.`,
        );
      const index = convert(
        ["n", "unsigned long", "E"],
        args[0],
        where,
      ) as number;
      const group = convert(["?", ["i", "GPUBindGroup"]], args[1], where);
      let offsets: Array<number> = [];
      if (args[2] instanceof Uint32Array) {
        const data = args[2];
        const start = convert(
          ["n", "unsigned long long", "E"],
          args[3],
          where,
        ) as number;
        const length = convert(
          ["n", "unsigned long", "E"],
          args[4],
          where,
        ) as number;
        if (start + length > data.length)
          throw new RangeError(
            `${where}dynamicOffsetsDataStart + dynamicOffsetsDataLength is out of range.`,
          );
        offsets = [...data.subarray(start, start + length)];
      } else if (args[2] !== undefined)
        offsets = convert(
          ["q", ["n", "unsigned long", "E"]],
          args[2],
          where,
        ) as Array<number>;
      const w = wire();
      w.number(state.id)
        .number(index)
        .number(idOf(group))
        .number(offsets.length);
      for (const offset of offsets) w.number(offset);
      call(OP.setBindGroup);
    },
  );
}

operation(
  GPUComputePassEncoder,
  "dispatchWorkgroups",
  "GPUComputePassEncoder",
  (base, [x, y, z]) => {
    wire()
      .number(base.id)
      .number(Number(x))
      .number(Number(y))
      .number(Number(z));
    call(OP.dispatch);
  },
);

operation(
  GPUComputePassEncoder,
  "dispatchWorkgroupsIndirect",
  "GPUComputePassEncoder",
  (base, [buffer, offset]) => {
    wire().number(base.id).number(idOf(buffer)).number(Number(offset));
    call(OP.dispatchIndirect);
  },
);

for (const [type, name] of [
  [GPUComputePassEncoder, "GPUComputePassEncoder"],
  [GPURenderPassEncoder, "GPURenderPassEncoder"],
] as const)
  operation(type, "end", name, (base) => {
    wire().number(base.id);
    call(OP.passEnd);
  });

for (const [type, name] of ENCODERS.slice(2)) {
  operation(
    type,
    "setVertexBuffer",
    name,
    (base, [slot, buffer, offset, size]) => {
      wire()
        .number(base.id)
        .number(Number(slot))
        .number(idOf(buffer))
        .number(Number(offset))
        .number(typeof size === "number" ? size : -1);
      call(OP.setVertexBuffer);
    },
  );
  operation(
    type,
    "setIndexBuffer",
    name,
    (base, [buffer, format, offset, size]) => {
      wire()
        .number(base.id)
        .number(idOf(buffer))
        .number(enumValue("GPUIndexFormat", format))
        .number(Number(offset))
        .number(typeof size === "number" ? size : -1);
      call(OP.setIndexBuffer);
    },
  );
  operation(type, "draw", name, (base, args) => {
    wire().number(base.id);
    for (const value of args) wire().number(Number(value));
    call(OP.draw);
  });
  operation(type, "drawIndexed", name, (base, args) => {
    wire().number(base.id);
    for (const value of args) wire().number(Number(value));
    call(OP.drawIndexed);
  });
  operation(type, "drawIndirect", name, (base, [buffer, offset]) => {
    wire().number(base.id).number(idOf(buffer)).number(Number(offset));
    call(OP.drawIndirect);
  });
  operation(type, "drawIndexedIndirect", name, (base, [buffer, offset]) => {
    wire().number(base.id).number(idOf(buffer)).number(Number(offset));
    call(OP.drawIndexedIndirect);
  });
}

operation(
  GPURenderPassEncoder,
  "setViewport",
  "GPURenderPassEncoder",
  (base, args) => {
    wire().number(base.id);
    for (const value of args) wire().number(Number(value));
    call(OP.setViewport);
  },
);

operation(
  GPURenderPassEncoder,
  "setScissorRect",
  "GPURenderPassEncoder",
  (base, args) => {
    wire().number(base.id);
    for (const value of args) wire().number(Number(value));
    call(OP.setScissorRect);
  },
);

operation(
  GPURenderPassEncoder,
  "setBlendConstant",
  "GPURenderPassEncoder",
  (base, [value]) => {
    const where =
      "Failed to execute 'setBlendConstant' on 'GPURenderPassEncoder': ";
    wire().number(base.id);
    for (const item of color(value, where)) wire().number(item);
    call(OP.setBlendConstant);
  },
);

operation(
  GPURenderPassEncoder,
  "setStencilReference",
  "GPURenderPassEncoder",
  (base, [value]) => {
    wire().number(base.id).number(Number(value));
    call(OP.setStencilReference);
  },
);

operation(
  GPURenderPassEncoder,
  "beginOcclusionQuery",
  "GPURenderPassEncoder",
  (base, [index]) => {
    wire().number(base.id).number(Number(index));
    call(OP.beginOcclusionQuery);
  },
);

operation(
  GPURenderPassEncoder,
  "endOcclusionQuery",
  "GPURenderPassEncoder",
  (base) => {
    wire().number(base.id);
    call(OP.endOcclusionQuery);
  },
);

operation(
  GPURenderPassEncoder,
  "executeBundles",
  "GPURenderPassEncoder",
  (base, [bundles]) => {
    const items = bundles as Array<unknown>;
    wire().number(base.id).number(items.length);
    for (const bundle of items) wire().number(idOf(bundle));
    call(OP.executeBundles);
  },
);

operation(
  GPUDevice,
  "createRenderBundleEncoder",
  "GPUDevice",
  (base, [raw]) => {
    const descriptor = raw as Dict;
    const label = text(descriptor, "label") ?? "";
    const formats = list(descriptor, "colorFormats");
    const w = wire();
    w.number(base.id).string(label).number(formats.length);
    for (const format of formats)
      w.number(enumValue("GPUTextureFormat", format));
    w.number(enumValue("GPUTextureFormat", descriptor.depthStencilFormat));
    w.number(num(descriptor, "sampleCount", 1));
    w.bool(descriptor.depthReadOnly === true);
    w.bool(descriptor.stencilReadOnly === true);
    return child(
      GPURenderBundleEncoder,
      "GPURenderBundleEncoder",
      base as DeviceState,
      call(OP.createRenderBundleEncoder),
      label,
    );
  },
);

operation(
  GPURenderBundleEncoder,
  "finish",
  "GPURenderBundleEncoder",
  (base, [raw]) => {
    const label = text(raw as Dict, "label") ?? "";
    wire().number(base.id).string(label);
    return child(
      GPURenderBundle,
      "GPURenderBundle",
      base.device!,
      call(OP.bundleFinish),
      label,
    );
  },
);

operation(GPUQueue, "submit", "GPUQueue", (base, [buffers]) => {
  const items = buffers as Array<unknown>;
  wire().number(base.id).number(items.length);
  for (const buffer of items) wire().number(idOf(buffer));
  call(OP.queueSubmit);
});

asyncOperation(GPUQueue, "onSubmittedWorkDone", "GPUQueue", async (base) => {
  const { token: id, promise } = await_(() => {});
  wire().number(id).number(base.id);
  call(OP.queueWorkDone);
  return promise;
});

operation(
  GPUQueue,
  "writeBuffer",
  "GPUQueue",
  (base, [buffer, bufferOffset, data, dataOffset, size]) => {
    const bytes = bytesOf(data);
    const elements = bytes.length / bytes.element;
    const start = Number(dataOffset);
    if (start > elements)
      throw operationError("dataOffset is larger than the size of data.");
    const count = size === undefined ? elements - start : Number(size);
    if (start + count > elements)
      throw operationError(
        "dataOffset + size is larger than the size of data.",
      );
    const length = count * bytes.element;
    if (length % 4 !== 0)
      throw operationError(
        "The number of bytes to write is not a multiple of 4.",
      );
    wire().number(base.id).number(idOf(buffer)).number(Number(bufferOffset));
    call(
      OP.queueWriteBuffer,
      bytes.buffer,
      bytes.offset + start * bytes.element,
      length,
    );
  },
);

operation(
  GPUQueue,
  "writeTexture",
  "GPUQueue",
  (base, [destination, data, layout, size]) => {
    const where = "Failed to execute 'writeTexture' on 'GPUQueue': ";
    const bytes = bytesOf(data);
    wire().number(base.id);
    writeTexelTexture(destination as Dict, where);
    writeTexelLayout(layout as Dict);
    writeExtent(wire(), size, where);
    call(OP.queueWriteTexture, bytes.buffer, bytes.offset, bytes.length);
  },
);

for (const name of [
  "ImageBitmap",
  "ImageData",
  "HTMLImageElement",
  "HTMLVideoElement",
  "VideoFrame",
  "HTMLCanvasElement",
  "OffscreenCanvas",
])
  registerInterface(name, (value) => {
    const type: unknown = Reflect.get(globalThis, name);
    return typeof type === "function" && value instanceof type;
  });

function cropRows(
  image: { pixels: Uint8ClampedArray; width: number },
  [x, y, width, height]: [number, number, number, number],
): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * image.width + x) * 4;
    out.set(image.pixels.subarray(start, start + width * 4), row * width * 4);
  }
  return out;
}

operation(
  GPUQueue,
  "copyExternalImageToTexture",
  "GPUQueue",
  (base, [source, destination, size]) => {
    const where =
      "Failed to execute 'copyExternalImageToTexture' on 'GPUQueue': ";
    const info = source as Dict;
    const target = destination as Dict;
    const [width = 0, height = 0] = extent(size, where);
    const [x = 0, y = 0] = origin2D(info.origin, where);
    const image = sourcePixels(info.source, where);
    if (image == null || x + width > image.width || y + height > image.height)
      throw operationError(
        `${where}Copy rect is out of bounds of external image`,
      );
    const pixels = cropRows(image, [x, y, width, height]);
    const w = wire();
    w.number(base.device?.id ?? 0).number(base.id);
    writeTexelTexture(target, where);
    writeExtent(w, size, where);
    w.bool(info.flipY === true).bool(target.premultipliedAlpha === true);
    call(OP.copyExternalImage, pixels.buffer, 0, pixels.byteLength);
  },
);

type Imported = {
  texture: object;
  id: number;
  frame: number;
  isExpired: boolean;
};

const imported = new WeakMap<object, WeakMap<object, Imported>>();

function setExpired(entry: Imported, isExpired: boolean): void {
  entry.isExpired = isExpired;
  wire().number(entry.id).bool(!isExpired);
  call(OP.expireExternalTexture);
}

function expireLater(entry: Imported): void {
  setTimeout(() => {
    setExpired(entry, true);
  }, 0);
}

operation(GPUDevice, "importExternalTexture", "GPUDevice", (base, [raw]) => {
  const device = base as DeviceState;
  const descriptor = raw as Dict;
  const source = descriptor.source as object;
  const frame = Number(
    Reflect.get(source, "currentTime") ?? Reflect.get(source, "timestamp") ?? 0,
  );
  let cache = imported.get(device);
  if (cache == null) {
    cache = new WeakMap();
    imported.set(device, cache);
  }
  const cached = cache.get(source);
  if (cached?.frame === frame) {
    if (cached.isExpired) {
      setExpired(cached, false);
      expireLater(cached);
    }
    return cached.texture;
  }
  const where = "Failed to execute 'importExternalTexture' on 'GPUDevice': ";
  const image = sourcePixels(source, where) ?? {
    pixels: new Uint8ClampedArray(0),
    width: 0,
    height: 0,
  };
  const label = text(descriptor, "label") ?? "";
  wire()
    .number(device.id)
    .number(device.queueId)
    .string(label)
    .number(image.width)
    .number(image.height);
  const id = call(
    OP.importExternalTexture,
    image.pixels.buffer,
    image.pixels.byteOffset,
    image.pixels.byteLength,
  );
  const entry: Imported = {
    texture: child(GPUExternalTexture, "GPUExternalTexture", device, id, label),
    id,
    frame,
    isExpired: false,
  };
  cache.set(source, entry);
  expireLater(entry);
  return entry.texture;
});

export class GPUQuerySet {
  constructor(token?: symbol) {
    illegal(token);
  }

  get type(): string {
    return stateOf<Base & { type: string }>(this, "GPUQuerySet").type;
  }

  get count(): number {
    return stateOf<Base & { count: number }>(this, "GPUQuerySet").count;
  }
}
labeled(GPUQuerySet, "GPUQuerySet");

operation(GPUDevice, "createQuerySet", "GPUDevice", (base, [raw]) => {
  const descriptor = raw as Dict;
  const label = text(descriptor, "label") ?? "";
  wire()
    .number(base.id)
    .string(label)
    .number(enumValue("GPUQueryType", descriptor.type))
    .number(num(descriptor, "count"));
  return child(
    GPUQuerySet,
    "GPUQuerySet",
    base as DeviceState,
    call(OP.createQuerySet),
    label,
    { type: descriptor.type, count: num(descriptor, "count") },
  );
});

operation(GPUQuerySet, "destroy", "GPUQuerySet", (base) => {
  wire().number(base.id);
  call(OP.querySetDestroy);
});
idl(GPUQuerySet);

operation(GPUDevice, "pushErrorScope", "GPUDevice", (base, [filter]) => {
  wire().number(base.id).number(enumValue("GPUErrorFilter", filter));
  call(OP.pushErrorScope);
});

asyncOperation(GPUDevice, "popErrorScope", "GPUDevice", async (base) => {
  const device = base as DeviceState;
  if (device.isLost) return null;
  const { token: id, promise } = await_((reader) => {
    const status = reader.number();
    const type = reader.number();
    const message = reader.string();
    if (status === 3) throw operationError(message);
    return status === 1 ? gpuError(type, message) : null;
  });
  wire().number(id).number(device.id);
  call(OP.popErrorScope);
  return promise;
});
idl(GPUDevice);

for (const type of [
  GPUTextureView,
  GPUSampler,
  GPUBindGroupLayout,
  GPUPipelineLayout,
  GPUBindGroup,
  GPUShaderModule,
  GPUComputePipeline,
  GPURenderPipeline,
  GPUCommandBuffer,
  GPUCommandEncoder,
  GPUComputePassEncoder,
  GPURenderPassEncoder,
  GPURenderBundle,
  GPURenderBundleEncoder,
  GPUQueue,
  GPUExternalTexture,
])
  idl(type);

function namespace(
  name: string,
  constants: Record<string, number>,
): Record<string, number> {
  const target = {};
  for (const [key, value] of Object.entries(constants))
    Object.defineProperty(target, key, { value, enumerable: true });
  Object.defineProperty(target, Symbol.toStringTag, { value: name });
  return target;
}

export const GPUBufferUsage = namespace("GPUBufferUsage", {
  MAP_READ: 0x1,
  MAP_WRITE: 0x2,
  COPY_SRC: 0x4,
  COPY_DST: 0x8,
  INDEX: 0x10,
  VERTEX: 0x20,
  UNIFORM: 0x40,
  STORAGE: 0x80,
  INDIRECT: 0x1_00,
  QUERY_RESOLVE: 0x2_00,
});
export const GPUMapMode = namespace("GPUMapMode", { READ: 0x1, WRITE: 0x2 });
export const GPUTextureUsage = namespace("GPUTextureUsage", {
  COPY_SRC: 0x1,
  COPY_DST: 0x2,
  TEXTURE_BINDING: 0x4,
  STORAGE_BINDING: 0x8,
  RENDER_ATTACHMENT: 0x10,
  TRANSIENT_ATTACHMENT: 0x20,
});
export const GPUShaderStage = namespace("GPUShaderStage", {
  VERTEX: 0x1,
  FRAGMENT: 0x2,
  COMPUTE: 0x4,
});
export const GPUColorWrite = namespace("GPUColorWrite", {
  RED: 0x1,
  GREEN: 0x2,
  BLUE: 0x4,
  ALPHA: 0x8,
  ALL: 0xf,
});

const FEATURE_LEVELS: Record<string, number> = { compatibility: 1, core: 2 };

export class GPU {
  constructor(token?: symbol) {
    illegal(token);
  }

  get wgslLanguageFeatures(): WGSLLanguageFeatures {
    return stateOf<Base & { wgsl: WGSLLanguageFeatures }>(this, "GPU").wgsl;
  }
}

asyncOperation(GPU, "requestAdapter", "GPU", async (_state, [raw]) => {
  const options = raw as Dict;
  const level = FEATURE_LEVELS[text(options, "featureLevel") ?? "core"];
  if (level == null || host.wire == null) return null;
  const { token: id, promise } = await_((reader) => {
    const status = reader.number();
    const adapterId = reader.number();
    reader.string();
    if (status !== 1 || adapterId === 0) return null;
    wire().number(adapterId);
    call(OP.adapterLimits);
    const values = applyTiers(readLimits());
    wire().number(adapterId);
    call(OP.adapterFeatures);
    const names = readNames("GPUFeatureName");
    if (level === 2) names.add("core-features-and-limits");
    return make(GPUAdapter, "GPUAdapter", {
      id: adapterId,
      label: "",
      device: null,
      features: features(names),
      limits: limits(values),
      info: adapterInfo(adapterId),
    } as AdapterState);
  });
  wire()
    .number(id)
    .number(level)
    .number(enumValue("GPUPowerPreference", options.powerPreference))
    .bool(options.forceFallbackAdapter === true)
    .number(0);
  call(OP.requestAdapter);
  return promise;
});

operation(GPU, "getPreferredCanvasFormat", "GPU", () => preferredFormat());

const PLATFORM: { format: string } = { format: "rgba8unorm" };

function preferredFormat(): string {
  return PLATFORM.format;
}

idl(GPU);

const gpus: { value: GPU | null } = { value: null };

export function gpu(format: string): GPU {
  PLATFORM.format = format;
  if (gpus.value != null) return gpus.value;
  let items = new Set<string>();
  if (host.wire != null) {
    call(OP.wgslFeatures);
    items = readNames("WGSLLanguageFeatureName");
  }
  const wgsl = make(WGSLLanguageFeatures, "WGSLLanguageFeatures", {
    id: 0,
    label: "",
    device: null,
    items,
  } as Base);
  gpus.value = make(GPU, "GPU", {
    id: 0,
    label: "",
    device: null,
    wgsl,
  } as Base);
  return gpus.value;
}

for (const name of [
  "GPUBuffer",
  "GPUTexture",
  "GPUTextureView",
  "GPUSampler",
  "GPUBindGroupLayout",
  "GPUPipelineLayout",
  "GPUBindGroup",
  "GPUShaderModule",
  "GPUComputePipeline",
  "GPURenderPipeline",
  "GPUCommandBuffer",
  "GPUQuerySet",
  "GPURenderBundle",
  "GPUDevice",
  "GPUExternalTexture",
])
  registerInterface(
    name,
    (value) =>
      typeof value === "object" && value !== null && brands.get(value) === name,
  );
registerInterface("GPUError", (value) => value instanceof GPUError);

export function textureInfo(texture: GPUTexture): {
  id: number;
  deviceId: number;
  queueId: number;
  width: number;
  height: number;
  format: string;
} {
  const state = stateOf<TextureState>(texture, "GPUTexture");
  const device = state.device!;
  return {
    id: state.id,
    deviceId: device.id,
    queueId: device.queueId,
    width: state.width,
    height: state.height,
    format: state.format,
  };
}

export function readTexture(
  info: ReturnType<typeof textureInfo>,
): ArrayBuffer | null {
  const texel = info.format === "rgba16float" ? 8 : 4;
  const out = new ArrayBuffer(info.width * info.height * texel);
  wire()
    .number(info.deviceId)
    .number(info.queueId)
    .number(info.id)
    .number(info.width)
    .number(info.height)
    .number(texel);
  return call(OP.readTexture, out, 0, out.byteLength) === 1 ? out : null;
}

export function presentTexture(
  info: ReturnType<typeof textureInfo>,
  canvas: number,
  isOpaque: boolean,
): number {
  wire()
    .number(info.deviceId)
    .number(info.queueId)
    .number(info.id)
    .number(canvas)
    .number(info.width)
    .number(info.height)
    .number(ENUMS.GPUTextureFormat?.[info.format] ?? 0)
    .bool(isOpaque);
  return call(OP.present);
}

export function destroyTexture(texture: GPUTexture): void {
  wire().number(stateOf(texture, "GPUTexture").id);
  call(OP.textureDestroy);
}

export function isDevice(value: unknown): value is GPUDevice {
  return (
    typeof value === "object" &&
    value !== null &&
    brands.get(value) === "GPUDevice"
  );
}

export { ENUMS } from "./idl.ts";
