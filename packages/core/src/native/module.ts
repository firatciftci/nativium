import type { Host } from "#host";
import { connection, nativeHost } from "#connection";
import { observed } from "#hooks";
import type { Instance } from "./objects.ts";
import type {
  Binding,
  Descriptor,
  HeadlessNatives,
  ModuleOptions,
  NativeModule,
  SlotDescriptor,
  WireType,
} from "./types.ts";
import { LISTEN, NativeObject } from "./object.ts";
import {
  emitToObject,
  instances,
  Observers,
  own,
  ownerOf,
  track,
  wrappers,
} from "./objects.ts";
import { registerPermissions, requiring } from "./permissions.ts";
import {
  answerError,
  callChecked,
  checkArguments,
  convertArguments,
  int32,
} from "./validate.ts";
import { Reader, Writer } from "./wire.ts";

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  settle: ((value: unknown) => unknown) | null;
};

type Stream = {
  controller: ReadableStreamDefaultController;
  decode: ((value: unknown) => unknown) | null;
  pulled: (() => void) | null;
};

type Callback = {
  fn: (argument?: unknown) => unknown;
  decode: ((reader: Reader) => unknown) | null;
  encode: ((writer: Writer, value: unknown) => void) | null;
};

type Receiver = { module: ModuleState; slot: number };

type Held = { handle: number; name: string; created: string | null };

type Shared = {
  scratch: (size: number) => ArrayBuffer;
  writer: Writer;
  isWriting: boolean;
  pending: Map<number, Pending>;
  streams: Map<number, Stream>;
  callbacks: Map<number, Callback>;
  receivers: Map<number, Receiver>;
  objects: Map<number, WeakRef<object>>;
  registry: FinalizationRegistry<Held>;
  leaked: Set<string>;
  next: number;
};

const CANCEL = 0;
const PULL = 1;
const RELEASE = 2;
const SIZE = 3;

function failure(name: unknown, message: string): DOMException {
  return new DOMException(message, String(name));
}

function abortSignal(signal: unknown): AbortSignal | null {
  return signal instanceof AbortSignal ? signal : null;
}

const shared = new WeakMap<Host, Shared>();

function settle(): void {
  connection.settle();
}

function grown(state: Shared, size: number, writer: Writer): ArrayBuffer {
  state.writer = writer;
  state.isWriting = true;
  return state.scratch(size);
}

function ready(state: Shared): void {
  if (!state.isWriting) return;
  state.writer = new Writer(state.scratch(256), (size, writer) =>
    grown(state, size, writer),
  );
  state.isWriting = false;
}

function start(state: Shared): Writer {
  ready(state);
  state.isWriting = true;
  return state.writer.reset();
}

function sent(state: Shared, writer: Writer): void {
  if (writer !== state.writer) writer.move();
  state.isWriting = false;
}

function sharedOf(host: Host): Shared {
  const existing = shared.get(host);
  if (existing != null) return existing;
  const scratch = (size: number): ArrayBuffer =>
    host.nativeScratch?.(size) ?? new ArrayBuffer(size);
  const state: Shared = {
    scratch,
    writer: new Writer(scratch(256), (size, writer) =>
      grown(state, size, writer),
    ),
    isWriting: false,
    pending: new Map(),
    streams: new Map(),
    callbacks: new Map(),
    receivers: new Map(),
    objects: new Map(),
    registry: new FinalizationRegistry<Held>(({ handle, name, created }) => {
      if (state.objects.get(handle)?.deref() == null)
        state.objects.delete(handle);
      host.nativeControl?.(handle, RELEASE);
      if (created == null || state.leaked.has(name)) return;
      state.leaked.add(name);
      console.warn(
        `a ${name} was garbage-collected without close(), so later ones go unreported; this one was created ${created}`,
      );
    }),
    leaked: new Set(),
    next: 0,
  };
  shared.set(host, state);
  host.nativeError = (name, message) => new DOMException(message, name);
  host.nativeSettle = (call, isOk, value, message = "") => {
    const waiting = state.pending.get(call);
    if (waiting == null) return;
    state.pending.delete(call);
    if (!isOk) {
      waiting.reject(failure(value, message));
      return;
    }
    try {
      waiting.resolve(waiting.settle == null ? value : waiting.settle(value));
    } catch (error) {
      waiting.reject(error);
    }
  };
  host.nativeStream = (id, kind, value, message = "") => {
    const stream = state.streams.get(id);
    if (stream == null) return;
    try {
      if (kind === 0)
        stream.controller.enqueue(
          stream.decode == null ? value : stream.decode(value),
        );
      else {
        state.streams.delete(id);
        if (kind === 1) stream.controller.close();
        else stream.controller.error(failure(value, message));
      }
    } catch (error) {
      state.streams.delete(id);
      host.nativeControl?.(id, CANCEL);
      stream.controller.error(error);
    }
    stream.pulled?.();
    stream.pulled = null;
  };
  host.nativeInvoke = (id, data) => {
    let writer: Writer | null = null;
    try {
      const callback = state.callbacks.get(id);
      if (callback == null)
        throw new DOMException(
          "the callback was released",
          "InvalidStateError",
        );
      const result =
        callback.decode == null
          ? callback.fn()
          : callback.fn(
              data == null ? undefined : callback.decode(new Reader(data)),
            );
      writer = start(state);
      writer.u8(0);
      callback.encode?.(writer, result);
    } catch (error) {
      writer = writer?.reset() ?? start(state);
      writer.u8(1);
      writer.str(error instanceof Error ? error.name : "Error");
      writer.str(error instanceof Error ? error.message : String(error));
    }
    settle();
    sent(state, writer);
    return writer.offset;
  };
  host.nativeRelease = (id) => {
    state.callbacks.delete(id);
  };
  host.nativeAnswers = (id) => {
    const receiver = state.receivers.get(id);
    const event = receiver?.module.descriptor.slots[receiver.slot];
    return event?.k === "e" && event.answer != null;
  };
  host.nativeEmit = (id, data, object = 0) => {
    const receiver = state.receivers.get(id);
    if (receiver == null) return;
    let instance: Instance | null = null;
    if (object !== 0) {
      const wrapper = state.objects.get(object)?.deref();
      instance = wrapper == null ? null : (instances.get(wrapper) ?? null);
      if (instance == null) return;
    }
    const answer = receiver.module.receive(receiver.slot, data, instance);
    settle();
    if (answer == null) return;
    sent(state, answer);
    return answer.offset;
  };
  return state;
}

async function abortable(
  start: () => Promise<unknown>,
  signal: AbortSignal | null,
): Promise<unknown> {
  if (signal == null) return start();
  signal.throwIfAborted();
  const { promise, reject } = Promise.withResolvers<never>();
  const onAbort = (): void => reject(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([start(), promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

function streamOf(value: unknown): unknown {
  const iterate = (value as Partial<AsyncIterable<unknown>> | null)?.[
    Symbol.asyncIterator
  ];
  if (iterate == null || value instanceof ReadableStream) return value;
  const iterator = iterate.call(value);
  return new ReadableStream(
    {
      pull: async (controller) => {
        const next = await iterator.next();
        if (next.done === true) controller.close();
        else controller.enqueue(next.value);
      },
      cancel: async () => {
        await iterator.return?.();
      },
    },
    { highWaterMark: 0 },
  );
}

function notSupported(message: string): DOMException {
  return new DOMException(message, "NotSupportedError");
}

type CallingHost = Host & {
  nativeCall: (id: number, ...args: Array<unknown>) => unknown;
};

const NONE = new ArrayBuffer(4096);
const VIEWLESS = new Set(["sn.device", "sn.storage", "sn.system"]);

function callingHost(host: CallingHost, name: string): CallingHost {
  const direct = host.nativeCallDirect;
  if (direct == null || !VIEWLESS.has(name)) return host;
  return Object.assign(Object.create(host) as CallingHost, {
    nativeCall: direct,
  });
}

class NativeBinding implements Binding {
  private readonly state: Shared;
  private readonly module: ModuleState;
  readonly h: CallingHost;
  readonly none = NONE;

  constructor(host: CallingHost, module: ModuleState) {
    this.h = callingHost(host, module.descriptor.name);
    this.module = module;
    this.state = sharedOf(host);
  }

  handle(value: unknown): number {
    if (value == null) return 0;
    const instance =
      typeof value === "object" ? instances.get(value) : undefined;
    if (instance == null || instance.stub != null)
      throw new TypeError("expected a native object");
    if (instance.isClosed)
      throw new DOMException(
        `the ${instance.name} is closed`,
        "InvalidStateError",
      );
    return instance.handle;
  }

  object(handle: unknown, name: string): unknown {
    if (typeof handle !== "number")
      throw new DOMException("native code sent no object", "DataError");
    if (handle === 0) return null;
    const existing = this.state.objects.get(handle)?.deref();
    if (existing != null) {
      this.h.nativeControl?.(handle, RELEASE);
      return existing;
    }
    const wrapper = Object.create(this.module.prototypeOf(name)) as object;
    this.adopt(wrapper, handle, name);
    return wrapper;
  }

  adopt(wrapper: object, handle: number, name: string): void {
    track(wrapper, name, handle, null);
    this.state.objects.set(handle, new WeakRef(wrapper));
    const created =
      this.module.descriptor.isDev && ownerOf(wrapper).closes(name)
        ? (new Error("here").stack ?? null)
        : null;
    this.state.registry.register(wrapper, { handle, name, created }, wrapper);
    const size = this.h.nativeControl?.(handle, SIZE) ?? 0;
    if (size > 0) this.h.nativeMemory?.(wrapper, size);
  }

  close(wrapper: object, instance: Instance): void {
    this.state.registry.unregister(wrapper);
    this.state.objects.delete(instance.handle);
    this.h.nativeControl?.(instance.handle, RELEASE);
  }

  w(): Writer {
    const writer = start(this.state);
    writer.objects = this;
    return writer;
  }

  sent(writer: Writer): void {
    sent(this.state, writer);
  }

  ready(): void {
    ready(this.state);
  }

  index(values: Array<string>, value: unknown): number {
    return this.state.writer.index(values, value);
  }

  int(value: unknown): number {
    return int32(value);
  }

  fail(error: unknown, id: number, args: Array<unknown>): never {
    if (error instanceof TypeError) this.module.check(id, args);
    throw error;
  }

  read(result: unknown, decode: (reader: Reader) => unknown): unknown {
    if (typeof result === "number")
      return decode(new Reader(this.state.writer.buffer, result, this));
    return this.decode(result, decode);
  }

  decode(value: unknown, decode: (reader: Reader) => unknown): unknown {
    if (!(value instanceof ArrayBuffer))
      throw new DOMException("native code sent no data", "DataError");
    return decode(new Reader(value, value.byteLength, this));
  }

  async async(
    start: (call: number) => void,
    settle: ((value: unknown) => unknown) | null,
    signal?: unknown,
  ): Promise<unknown> {
    const { state, h } = this;
    const abort = abortSignal(signal);
    if (abort?.aborted === true) throw abort.reason;
    state.next += 1;
    const call = state.next;
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        if (!state.pending.delete(call)) return;
        h.nativeControl?.(call, CANCEL);
        reject(abort?.reason);
      };
      const done = (): void => abort?.removeEventListener("abort", onAbort);
      state.pending.set(call, {
        resolve: (value) => {
          done();
          resolve(value);
        },
        reject: (error) => {
          done();
          reject(error);
        },
        settle,
      });
      abort?.addEventListener("abort", onAbort);
      try {
        start(call);
      } catch (error) {
        state.pending.delete(call);
        done();
        reject(error);
      }
    });
  }

  stream(
    start: (stream: number) => void,
    decode: ((value: unknown) => unknown) | null,
    signal?: unknown,
  ): ReadableStream {
    const { state, h } = this;
    const abort = abortSignal(signal);
    if (abort?.aborted === true) throw abort.reason;
    state.next += 1;
    const id = state.next;
    const cancel = (): void => {
      if (state.streams.delete(id)) h.nativeControl?.(id, CANCEL);
    };
    return new ReadableStream(
      {
        start: (controller) => {
          state.streams.set(id, { controller, decode, pulled: null });
          try {
            start(id);
          } catch (error) {
            state.streams.delete(id);
            throw error;
          }
          abort?.addEventListener("abort", () => {
            if (!state.streams.has(id)) return;
            cancel();
            controller.error(abort.reason);
          });
        },
        pull: async () =>
          new Promise<void>((resolve) => {
            const stream = state.streams.get(id);
            if (stream == null) {
              resolve();
              return;
            }
            stream.pulled = resolve;
            h.nativeControl?.(id, PULL);
          }),
        cancel,
      },
      { highWaterMark: 0 },
    );
  }

  callback(
    fn: unknown,
    decode: ((reader: Reader) => unknown) | null,
    encode: ((writer: Writer, value: unknown) => void) | null,
  ): number {
    if (typeof fn !== "function")
      throw new TypeError("the callback must be a function");
    this.state.next += 1;
    this.state.callbacks.set(this.state.next, {
      fn: fn as Callback["fn"],
      decode,
      encode,
    });
    return this.state.next;
  }
}

type Member = (...args: Array<never>) => unknown;

export class ModuleState {
  private readonly observers = new Observers();
  private host: Host | null = null;
  private binding: NativeBinding | null = null;
  private base = 0;
  private members: Array<Member | null> = [];
  private readonly prototypes = new Map<string, object>();
  private readonly target: object;
  private readonly web: unknown;
  private readonly instanceStops = new WeakMap<
    Instance,
    Map<string, () => void>
  >();
  readonly descriptor: Descriptor;
  isWeb = false;

  constructor(descriptor: Descriptor, target: object, web?: unknown) {
    this.descriptor = descriptor;
    this.target = target;
    this.web = web;
  }

  private headless(host: Host): HeadlessNatives | null {
    return host.nativeCall == null ? (host.natives ?? null) : null;
  }

  private checked(slot: SlotDescriptor, fn: Member): Member {
    if (slot.k !== "f") return fn;
    const { descriptor } = this;
    const isChecked =
      descriptor.isDev && slot.owner == null && slot.params.length > 0;
    if (!isChecked && slot.requires.length === 0) return fn;
    const run = requiring(slot.requires, fn);
    if (!isChecked) return run;
    return (...args: Array<never>) =>
      callChecked(
        slot.async,
        () => {
          checkArguments(descriptor, slot, args);
        },
        () => run(...args),
      );
  }

  private stubCall(
    headless: HeadlessNatives,
    slot: SlotDescriptor,
    args: Array<unknown>,
  ): unknown {
    if (slot.owner == null)
      return headless.call(
        this.descriptor.name,
        slot.name,
        convertArguments(this.descriptor, slot, args),
      );
    const [stub, ...given] = args;
    const rest = convertArguments(this.descriptor, slot, given);
    const method: unknown = Reflect.get(stub as object, slot.name);
    return typeof method === "function"
      ? (Reflect.apply(method, stub, rest) as unknown)
      : undefined;
  }

  private receiver(instance: Instance): unknown {
    return instance.stub ?? instance.handle;
  }

  private fake(headless: HeadlessNatives, slot: SlotDescriptor): Member | null {
    const { name } = this.descriptor;
    const { owner } = slot;
    switch (slot.k) {
      case "f": {
        const { returns } = slot;
        const run = (args: Array<unknown>): unknown =>
          this.stubCall(headless, slot, args);
        const offset = owner == null ? 0 : 1;
        const signalAt = slot.params.findIndex(
          (param) =>
            (param.type.kind === "optional" ? param.type.inner : param.type)
              .kind === "signal",
        );
        return this.checked(slot, (...args: Array<never>) => {
          if (slot.returns.kind === "stream") return streamOf(run(args));
          if (!slot.async) return this.fromStub(returns, run(args));
          return abortable(
            async () => this.fromStub(returns, await run(args)),
            abortSignal(args[signalAt + offset]),
          );
        });
      }
      case "g": {
        const { type } = slot;
        return owner == null
          ? () => this.fromStub(type, headless.get(name, slot.name))
          : (stub: never) => this.fromStub(type, Reflect.get(stub, slot.name));
      }
      case "s": {
        const convert = (value: unknown): unknown =>
          convertArguments(this.descriptor, slot, [value])[0];
        return owner == null
          ? (value: never) => headless.set(name, slot.name, convert(value))
          : (stub: never, value: never) =>
              Reflect.set(stub, slot.name, convert(value));
      }
      default: {
        return null;
      }
    }
  }

  private fromStub(type: WireType, value: unknown): unknown {
    if (value == null || typeof value !== "object") return value;
    switch (type.kind) {
      case "object": {
        return this.wrapStub(type.name, value);
      }
      case "optional": {
        return this.fromStub(type.inner, value);
      }
      case "array": {
        return Array.isArray(value)
          ? value.map((item: unknown) => this.fromStub(type.item, item))
          : value;
      }
      case "map": {
        return Object.fromEntries(
          Object.entries(value).map(([key, item]) => [
            key,
            this.fromStub(type.value, item),
          ]),
        );
      }
      case "record": {
        return this.recordFromStub(type.name, value);
      }
      case "union": {
        const union = this.descriptor.types.unions[type.name];
        const tag: unknown =
          union == null ? undefined : Reflect.get(value, union.tag);
        const variant = union?.variants.find((each) => each.value === tag);
        return variant == null
          ? value
          : this.recordFromStub(variant.record, value);
      }
      default: {
        return value;
      }
    }
  }

  private recordFromStub(name: string, value: object): object {
    const copy: Record<string, unknown> = { ...value };
    const fields = this.descriptor.types.records[name] ?? [];
    for (const field of fields) {
      const item = copy[field.name];
      if (item !== undefined)
        copy[field.name] = this.fromStub(field.type, item);
    }
    return copy;
  }

  private wrapStub(name: string, stub: object): object {
    if (instances.has(stub)) return stub;
    const existing = wrappers.get(stub);
    if (existing != null) return existing;
    const wrapper = Object.create(this.prototypeOf(name)) as object;
    track(wrapper, name, 0, stub);
    return wrapper;
  }

  private observedGetter(type: string, owner: string | undefined): number {
    return this.descriptor.slots.findIndex(
      (slot) =>
        slot.k === "g" &&
        slot.observed &&
        slot.name === type &&
        slot.owner === owner,
    );
  }

  private slotOf(type: string, owner: string | undefined): number {
    const index = this.descriptor.slots.findIndex(
      (slot) => slot.k === "e" && slot.name === type && slot.owner === owner,
    );
    if (index === -1)
      throw new TypeError(
        `${owner ?? this.descriptor.name} has no event named ${type}`,
      );
    return index;
  }

  private observe(
    slot: number,
    isActive: boolean,
    instance: Instance | null,
  ): void {
    const host = this.host;
    if (host == null || host !== nativeHost()) return;
    const headless = this.headless(host);
    const name = this.descriptor.slots[slot]?.name ?? "";
    const observe = VIEWLESS.has(this.descriptor.name)
      ? (host.nativeObserveDirect ?? host.nativeObserve)
      : host.nativeObserve;
    if (headless == null)
      observe?.call(host, this.base + slot, isActive, instance?.handle ?? 0);
    else if (instance == null)
      headless.observe(this.descriptor.name, name, isActive);
    else if (this.isWeb) this.observeWeb(instance, name, isActive);
  }

  private observeWeb(
    instance: Instance,
    type: string,
    isActive: boolean,
  ): void {
    const stops =
      this.instanceStops.get(instance) ?? new Map<string, () => void>();
    this.instanceStops.set(instance, stops);
    stops.get(type)?.();
    stops.delete(type);
    const { stub } = instance;
    const observe: unknown =
      stub == null ? undefined : Reflect.get(stub, "observe");
    const wrapper = stub == null ? undefined : wrappers.get(stub);
    if (!isActive || typeof observe !== "function" || wrapper == null) return;
    stops.set(
      type,
      Reflect.apply(observe, stub, [
        type,
        (detail: unknown) => this.emittedTo(wrapper, type, detail),
      ]) as () => void,
    );
  }

  private changed(getter: number, observers: Observers): void {
    observers.cache.delete(getter);
    observers.watchers.get(getter)?.();
  }

  private emitted(type: string, detail: unknown): unknown {
    const getter = this.observedGetter(type, undefined);
    if (getter === -1) return this.dispatch(type, detail, this.observers);
    this.changed(getter, this.observers);
    return undefined;
  }

  private bindNative(host: Host): void {
    if (host.nativeCall == null || host.nativeModule == null)
      throw notSupported(
        `this host can't run the ${this.descriptor.name} module`,
      );
    const binding = new NativeBinding(host as CallingHost, this);
    const base = host.nativeModule(this.descriptor.name, this.descriptor.hash);
    const state = sharedOf(host);
    this.members = this.descriptor.slots.map((slot, index) => {
      if (slot.k === "e" || slot.k === "o") {
        state.receivers.set(base + index, { module: this, slot: index });
        return null;
      }
      return this.checked(slot, slot.make(binding, base + index));
    });
    this.binding = binding;
    this.base = base;
    for (const [index, slot] of this.descriptor.slots.entries())
      if (slot.k === "f" && slot.owner == null)
        Object.defineProperty(this.target, slot.name, {
          value: this.members[index],
          enumerable: true,
        });
  }

  check(id: number, args: Array<unknown>): void {
    const slot = this.descriptor.slots[id - this.base];
    if (slot != null && "make" in slot)
      checkArguments(this.descriptor, slot, args);
  }

  bound(): this {
    const host: Host | null = nativeHost();
    if (host == null)
      throw notSupported(
        `${this.descriptor.name} needs a native host, and none is running`,
      );
    if (this.host === host) return this;
    if (host.worker != null && this.descriptor.workers !== true)
      throw notSupported(
        `${this.descriptor.name} isn't available in workers; its spec can opt in with workers: true`,
      );
    const headless = this.headless(host);
    this.isWeb = false;
    if (headless != null) {
      this.isWeb = headless.bind(
        this.descriptor.name,
        this.descriptor,
        (event, detail) => {
          const result = this.emitted(event, detail);
          settle();
          return result;
        },
        this.web,
      );
      this.binding = null;
      this.members = this.descriptor.slots.map((slot) =>
        this.fake(headless, slot),
      );
    } else this.bindNative(host);
    this.host = host;
    for (const [type, set] of this.observers.listeners)
      if (set.size > 0) this.observe(this.slotOf(type, undefined), true, null);
    for (const getter of this.observers.watchers.keys())
      this.observe(getter + 1, true, null);
    return this;
  }

  member(index: number): Member {
    const found = this.bound().members[index];
    if (found == null)
      throw new TypeError(`${this.descriptor.name} has no member ${index}`);
    return found;
  }

  on(
    type: string,
    listener: (detail: unknown) => unknown,
    instance: Instance | null,
  ): () => void {
    const slot = this.slotOf(type, instance?.name);
    const { listeners } = instance?.observers ?? this.observers;
    let set = listeners.get(type);
    if (set == null) {
      set = new Set();
      listeners.set(type, set);
    }
    set.add(listener);
    if (set.size === 1) {
      if (this.host === nativeHost()) this.observe(slot, true, instance);
      else void this.supported;
    }
    return () => {
      const current = listeners.get(type);
      if (current?.delete(listener) !== true || current.size > 0) return;
      this.observe(slot, false, instance);
    };
  }

  watch(
    getter: number,
    update: () => void,
    instance: Instance | null,
  ): () => void {
    const observers = instance?.observers ?? this.observers;
    observers.watchers.set(getter, update);
    if (this.host === nativeHost()) this.observe(getter + 1, true, instance);
    else void this.supported;
    return () => {
      observers.watchers.delete(getter);
      observers.cache.delete(getter);
      this.observe(getter + 1, false, instance);
    };
  }

  observed(getter: number, instance: Instance | null): unknown {
    const observers = instance?.observers ?? this.observers;
    if (observers.cache.has(getter)) return observers.cache.get(getter);
    const value =
      instance == null
        ? this.member(getter)()
        : this.member(getter)(this.receiver(instance) as never);
    if (observers.watchers.has(getter)) observers.cache.set(getter, value);
    return value;
  }

  dispatch(type: string, detail: unknown, observers: Observers): unknown {
    let result: unknown;
    const listeners = observers.listeners.get(type) ?? [];
    for (const listener of listeners) result = listener(detail);
    return result;
  }

  receive(
    slot: number,
    data: ArrayBuffer | null,
    instance: Instance | null,
  ): Writer | null {
    const event = this.descriptor.slots[slot];
    const observers = instance?.observers ?? this.observers;
    if (event?.k === "o") {
      this.changed(slot - 1, observers);
      return null;
    }
    if (event?.k !== "e") return null;
    const detail =
      data == null
        ? undefined
        : event.decode(new Reader(data, data.byteLength, this.binding));
    const result = this.dispatch(event.name, detail, observers);
    if (result === undefined || event.answer == null || this.host == null)
      return null;
    const writer = start(sharedOf(this.host));
    writer.objects = this.binding;
    try {
      event.answer(writer, result);
    } catch (error) {
      throw answerError(this.descriptor, event, result, error);
    }
    return writer;
  }

  get supported(): boolean {
    try {
      this.bound();
      return true;
    } catch {
      return false;
    }
  }

  prototypeOf(name: string): object {
    const found =
      this.prototypes.get(name) ??
      (this.descriptor.external?.[name]?.().prototype as object | undefined);
    if (found == null)
      throw new TypeError(`${this.descriptor.name} declares no class ${name}`);
    return found;
  }

  closes(name: string): boolean {
    return this.descriptor.slots.some(
      (slot) => slot.k === "f" && slot.owner === name && slot.name === "close",
    );
  }

  instanceOf(wrapper: unknown): Instance {
    const instance =
      typeof wrapper === "object" && wrapper != null
        ? instances.get(wrapper)
        : undefined;
    if (instance == null) throw new TypeError("illegal invocation");
    if (instance.isClosed)
      throw new DOMException(
        `the ${instance.name} is closed`,
        "InvalidStateError",
      );
    return instance;
  }

  construct(name: string, wrapper: object, args: Array<unknown>): void {
    const index = this.descriptor.slots.findIndex(
      (slot) => slot.k === "c" && slot.name === name,
    );
    const slot = this.descriptor.slots[index];
    if (slot?.k !== "c")
      throw new TypeError(`${this.descriptor.name} declares no class ${name}`);
    if (this.descriptor.isDev) checkArguments(this.descriptor, slot, args);
    const host = this.bound().host;
    const headless = host == null ? null : this.headless(host);
    if (headless != null) {
      track(
        wrapper,
        name,
        0,
        headless.construct(
          this.descriptor.name,
          name,
          convertArguments(this.descriptor, slot, args),
          (type, detail) => {
            const result = emitToObject(wrapper, type, detail);
            settle();
            return result;
          },
        ),
      );
      return;
    }
    const handle = this.member(index)(...(args as Array<never>));
    this.binding?.adopt(wrapper, Number(handle), name);
  }

  invoke(index: number, wrapper: unknown, args: Array<unknown>): unknown {
    const instance = this.instanceOf(wrapper);
    const slot = this.descriptor.slots[index];
    return callChecked(
      slot?.k === "f" && slot.async,
      () => {
        if (slot?.k === "f" && this.descriptor.isDev)
          checkArguments(this.descriptor, slot, args);
      },
      () =>
        this.member(index)(
          ...([this.receiver(instance), ...args] as Array<never>),
        ),
    );
  }

  close(wrapper: object): void {
    const instance = instances.get(wrapper);
    if (instance == null || instance.isClosed) return;
    instance.isClosed = true;
    if (instance.stub == null) this.binding?.close(wrapper, instance);
  }

  subscriber(getter: number, instance: Instance): () => void {
    let subscribe = instance.subscribers.get(getter);
    if (subscribe == null) {
      subscribe = observed((update) => this.watch(getter, update, instance));
      instance.subscribers.set(getter, subscribe);
    }
    return subscribe;
  }

  emittedTo(wrapper: object, type: string, detail: unknown): unknown {
    const instance = this.instanceOf(wrapper);
    const getter = this.observedGetter(type, instance.name);
    if (getter !== -1) {
      this.changed(getter, instance.observers);
      settle();
      return undefined;
    }
    const result = this.dispatch(type, detail, instance.observers);
    settle();
    return result;
  }

  isObserving(wrapper: object, type: string): boolean {
    const { observers, name } = this.instanceOf(wrapper);
    const getter = this.observedGetter(type, name);
    return getter === -1
      ? (observers.listeners.get(type)?.size ?? 0) > 0
      : observers.watchers.has(getter);
  }

  define(name: string): void {
    const Native = classOf(this, name);
    own(Native.prototype, this);
    this.prototypes.set(name, Native.prototype);
    this.descriptor.define?.(name, Native);
  }
}

function memberOf(
  state: ModuleState,
  index: number,
  slot: SlotDescriptor,
): PropertyDescriptor | null {
  if (slot.k === "f") {
    const isClose = slot.name === "close";
    return {
      value(this: object, ...args: Array<unknown>): unknown {
        const result = state.invoke(index, this, args);
        if (isClose) state.close(this);
        return result;
      },
      writable: true,
      configurable: true,
    };
  }
  if (slot.k !== "g") return null;
  if (slot.observed)
    return {
      get(this: object): unknown {
        const instance = state.instanceOf(this);
        state.subscriber(index, instance)();
        return state.observed(index, instance);
      },
      configurable: true,
    };
  const setter = state.descriptor.slots[index + 1];
  const hasSetter = setter?.k === "s" && setter.name === slot.name;
  return {
    get(this: object): unknown {
      return state.invoke(index, this, []);
    },
    ...(hasSetter && {
      set(this: object, value: unknown): void {
        state.invoke(index + 1, this, [value]);
      },
    }),
    configurable: true,
  };
}

function classOf(state: ModuleState, name: string): typeof NativeObject {
  const Native = class extends NativeObject {
    constructor(...args: Array<unknown>) {
      super();
      state.construct(name, this, args);
    }
  };
  Object.defineProperty(Native, "name", { value: name });
  const prototype = Native.prototype as object;
  Object.defineProperty(prototype, LISTEN, {
    value(
      this: object,
      type: string,
      listener: (detail: unknown) => unknown,
    ): () => void {
      return state.on(type, listener, state.instanceOf(this));
    },
  });
  for (const [index, slot] of state.descriptor.slots.entries()) {
    if (slot.owner !== name) continue;
    const member = memberOf(state, index, slot);
    if (member == null) continue;
    Object.defineProperty(prototype, slot.name, member);
    if (slot.name === "close")
      Object.defineProperty(prototype, Symbol.dispose, member);
  }
  return Native;
}

export function defineModule<Spec>(
  name: string,
  options: ModuleOptions<Spec>,
): NativeModule<Spec>;
export function defineModule<Spec>(
  name: string,
  options: ModuleOptions<Spec>,
  descriptor?: Descriptor,
): NativeModule<Spec> {
  if (descriptor == null)
    throw new Error(
      `defineModule("${name}") must be the default export of a *.native.ts file, which the Nativium Vite plugin compiles`,
    );
  const target: Record<string, unknown> = {};
  let created: ModuleState | null = null;
  const state = (): ModuleState =>
    (created ??= new ModuleState(descriptor, target, options.web));
  if (descriptor.permissions.length > 0)
    registerPermissions(descriptor, (member) => target[member], "denied");
  Object.defineProperties(target, {
    supported: { get: () => state().supported, enumerable: true },
    on: {
      value: (type: string, listener: (detail: unknown) => unknown) =>
        state().on(type, listener, null),
    },
  });
  for (const [index, slot] of descriptor.slots.entries()) {
    if (slot.k === "c") state().define(slot.name);
    if (slot.owner != null) continue;
    if (slot.k === "f")
      Object.defineProperty(target, slot.name, {
        get: () => state().member(index),
        enumerable: true,
        configurable: true,
      });
    else if (slot.k === "g" && slot.observed) {
      const subscribe = observed((update) =>
        state().watch(index, update, null),
      );
      Object.defineProperty(target, slot.name, {
        get: () => {
          subscribe();
          return state().observed(index, null);
        },
        enumerable: true,
      });
    } else if (slot.k === "g") {
      const setter = descriptor.slots[index + 1];
      const hasSetter = setter?.k === "s" && setter.name === slot.name;
      Object.defineProperty(target, slot.name, {
        get: () => state().member(index)(),
        ...(hasSetter && {
          set: (value: never) => {
            state().member(index + 1)(value);
          },
        }),
        enumerable: true,
      });
    }
  }
  return target as NativeModule<Spec>;
}

export function defineHostModule<Spec>(
  name: string,
  options: Omit<ModuleOptions<Spec>, "ios" | "android">,
): NativeModule<Spec>;
export function defineHostModule<Spec>(
  name: string,
  options: Omit<ModuleOptions<Spec>, "ios" | "android">,
  descriptor?: Descriptor,
): NativeModule<Spec> {
  const define: (
    name: string,
    options: ModuleOptions<Spec>,
    descriptor?: Descriptor,
  ) => NativeModule<Spec> = defineModule;
  return define(name, options as ModuleOptions<Spec>, descriptor);
}
