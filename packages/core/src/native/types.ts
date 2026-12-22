import type { NativeObject } from "./object.ts";
import type { PermissionState } from "./permissions.ts";
import type { Reader, Writer } from "./wire.ts";

declare const BINDABLE: unique symbol;
declare const EVENT: unique symbol;
declare const OBSERVED: unique symbol;
declare const LATEST: unique symbol;

export type Int = number;

export type Event<Detail, Result = void> = {
  readonly [EVENT]: (detail: Detail) => Result;
};

export type Observed<Value> = Value & { readonly [OBSERVED]: Value };

export type Bindable<Value, EventName extends string = "change"> = Value & {
  readonly [BINDABLE]: EventName;
};

export type Latest<Item> = { readonly [LATEST]: Item };

export type NativeModule<Spec> = {
  [
    Key in keyof Spec as Spec[Key] extends Event<never, unknown> ? never : Key
  ]: Spec[Key] extends Observed<infer Value>
    ? Value
    : Spec[Key] extends (
          ...args: infer Args
        ) => ReadableStream<Latest<infer Item>>
      ? (...args: Args) => ReadableStream<Item>
      : Spec[Key];
} & {
  readonly supported: boolean;
  on: <Name extends keyof Spec & string>(
    type: Name,
    listener: Spec[Name] extends Event<infer Detail, infer Result>
      ? (detail: Detail) => Result
      : never,
  ) => () => void;
};

export type WebValue<Value> = Value extends NativeObject
  ? {
      [
        Key in keyof Value as Key extends "on"
          ? never
          : Value[Key] extends Event<never, unknown>
            ? never
            : Key
      ]: Value[Key] extends Observed<infer Inner> ? Inner : Value[Key];
    }
  : Value extends
        | Date
        | URL
        | Blob
        | ArrayBuffer
        | ArrayBufferView
        | AbortSignal
        | ReadableStream<unknown>
    ? Value
    : Value extends Array<infer Item>
      ? Array<WebValue<Item>>
      : Value extends Promise<infer Item>
        ? Promise<WebValue<Item>>
        : Value extends (...args: never) => unknown
          ? Value
          : Value extends object
            ? { [Key in keyof Value]: WebValue<Value[Key]> }
            : Value;

export type WebModule<Spec> = {
  [
    Key in keyof Spec as Spec[Key] extends Event<never, unknown> ? never : Key
  ]: Spec[Key] extends Observed<infer Value>
    ? WebValue<Value>
    : Spec[Key] extends (
          ...args: infer Args
        ) => ReadableStream<Latest<infer Item>>
      ? (
          ...args: { [Index in keyof Args]: WebValue<Args[Index]> }
        ) => ReadableStream<WebValue<Item>>
      : Spec[Key] extends (...args: infer Args) => infer Result
        ? (
            ...args: { [Index in keyof Args]: WebValue<Args[Index]> }
          ) => WebValue<Result>
        : WebValue<Spec[Key]>;
} & {
  observe?: (
    ...args: {
      [Key in keyof Spec]: Spec[Key] extends Event<infer Detail, infer Result>
        ? [type: Key, emit: (detail: Detail) => Result]
        : Spec[Key] extends Observed<unknown>
          ? [type: Key, changed: () => void]
          : never;
    }[keyof Spec]
  ) => () => void;
  permissionState?: (name: string) => Promise<PermissionState>;
  requestPermission?: (name: string) => Promise<PermissionState>;
};

export type ModuleOptions<Spec> = {
  ios: string;
  android: string;
  permissions?: Record<string, string>;
  workers?: boolean;
  web?: () => Promise<{ default: WebModule<Spec> }>;
};

export type ViewSpec = { props: object; events?: object; methods?: object };

export type ViewMethods<Spec extends ViewSpec> = Spec extends {
  methods: infer Methods extends object;
}
  ? Methods
  : object;

export type ViewProps<Spec extends ViewSpec> = {
  [Key in keyof Spec["props"]]: Spec["props"][Key] extends infer Value
    ? Value extends Bindable<infer Inner, string>
      ? Inner
      : Value
    : never;
} & {
  [
    Key in keyof Spec["events"] as `on${Lowercase<Key & string>}`
  ]?: Spec["events"][Key] extends Event<infer Detail, infer Result>
    ? (detail: Detail) => Result
    : never;
};

export type MountedView<Spec extends ViewSpec> = {
  methods: ViewMethods<Spec>;
  update: (props: ViewProps<Spec>) => void;
  close: () => void;
};

export type NativeView<Spec extends ViewSpec> = {
  readonly supported: boolean;
  mount: (
    element: HTMLElement,
    props: ViewProps<Spec>,
  ) => MountedView<Spec> | null;
};

export type ViewOptions<Spec extends ViewSpec> = {
  ios: { uikit: string } | { swiftui: string };
  android: { view: string } | { compose: string };
  web?: () => Promise<{
    default: (
      element: HTMLElement,
      props: ViewProps<Spec>,
    ) => MountedView<Spec>;
  }>;
};

export type WireType =
  | { kind: "number" | "int" | "bigint" | "boolean" | "string" | "void" }
  | { kind: "unknown" | "date" | "url" | "blob" | "file" | "signal" }
  | { kind: "element" | "node" }
  | { kind: "buffer"; view: string }
  | { kind: "enum" | "record" | "union" | "object"; name: string }
  | { kind: "array"; item: WireType }
  | { kind: "map"; value: WireType }
  | { kind: "optional"; inner: WireType; isNull: boolean }
  | { kind: "callback"; params: Array<WireParam>; returns: WireType }
  | { kind: "stream"; item: WireType; latest: boolean };

export type WireParam = { name: string; type: WireType; optional: boolean };

export type Binding = {
  readonly h: NativeCalls;
  handle: (value: unknown) => number;
  object: (handle: unknown, name: string) => unknown;
  w: () => Writer;
  sent: (writer: Writer) => void;
  ready: () => void;
  index: (values: Array<string>, value: unknown) => number;
  int: (value: unknown) => number;
  fail: (error: unknown, id: number, args: Array<unknown>) => never;
  read: (result: unknown, decode: (reader: Reader) => unknown) => unknown;
  decode: (value: unknown, decode: (reader: Reader) => unknown) => unknown;
  async: (
    start: (call: number) => void,
    settle: ((value: unknown) => unknown) | null,
    signal?: unknown,
  ) => Promise<unknown>;
  stream: (
    start: (stream: number) => void,
    decode: ((value: unknown) => unknown) | null,
    signal?: unknown,
  ) => ReadableStream;
  callback: (
    callback: unknown,
    decode: ((reader: Reader) => unknown) | null,
    encode: ((writer: Writer, value: unknown) => void) | null,
  ) => number;
};

export type NativeCalls = {
  nativeCall: (id: number, ...args: Array<unknown>) => unknown;
};

export type SlotDescriptor = { owner?: string } & (
  | {
      k: "c";
      name: string;
      params: Array<WireParam>;
      checks?: Array<number> | undefined;
      make: (
        binding: Binding,
        id: number,
      ) => (...args: Array<never>) => unknown;
    }
  | {
      k: "f";
      name: string;
      async: boolean;
      params: Array<WireParam>;
      returns: WireType;
      requires: Array<string>;
      checks?: Array<number> | undefined;
      make: (
        binding: Binding,
        id: number,
      ) => (...args: Array<never>) => unknown;
    }
  | { k: "o"; name: string }
  | {
      k: "g" | "s";
      name: string;
      type: WireType;
      observed: boolean;
      checks?: Array<number> | undefined;
      make: (
        binding: Binding,
        id: number,
      ) => (...args: Array<never>) => unknown;
    }
  | {
      k: "e";
      name: string;
      detail: WireType;
      result: WireType;
      decode: (reader: Reader) => unknown;
      answer?: (writer: Writer, value: unknown) => void;
    }
);

export type Descriptor = {
  name: string;
  hash: string;
  isDev: boolean;
  permissions: Array<{ name: string; purpose: string }>;
  workers?: boolean;
  types: {
    enums: Record<string, Array<string>>;
    records: Record<string, Array<{ name: string; type: WireType }>>;
    unions: Record<
      string,
      { tag: string; variants: Array<{ value: string; record: string }> }
    >;
  };
  slots: Array<SlotDescriptor>;
  define?: (name: string, value: unknown) => void;
  external?: Record<string, () => { prototype: unknown }>;
  view?: {
    instance: string;
    props: Array<{ name: string; bindable: string | null; surface?: true }>;
    events: Array<string>;
    methods: Array<string>;
  };
};

export type HeadlessNatives = {
  bind: (
    name: string,
    descriptor: Descriptor,
    emit: (event: string, detail: unknown) => unknown,
    web: unknown,
  ) => boolean;
  call: (name: string, member: string, args: Array<unknown>) => unknown;
  get: (name: string, member: string) => unknown;
  set: (name: string, member: string, value: unknown) => void;
  observe: (name: string, member: string, isActive: boolean) => void;
  construct: (
    name: string,
    owner: string,
    args: Array<unknown>,
    emit: (type: string, detail: unknown) => unknown,
  ) => object;
};
