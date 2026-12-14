export type WasmHost = {
  scratch: () => ArrayBuffer;
  text: () => string;
  validate: (bytes: Uint8Array) => boolean;
  compile: (bytes: Uint8Array) => number;
  compileStart: (bytes: Uint8Array) => number;
  compilePoll: (job: number) => number;
  arrayLength: (handle: number) => number;
  arrayCopy: (
    handle: number,
    start: number,
    count: number,
    base: number,
    isWrite: boolean,
  ) => boolean;
  describe: (module: number) => boolean;
  instantiate: (module: number, base: number) => boolean;
  funcType: (func: number) => boolean;
  invoke: (func: number, base: number) => number;
  invokeSuspendable: (func: number, base: number) => number;
  resume: (call: number, status: number, base: number, width: number) => number;
  release: (handle: number) => void;
  released: () => Iterable<number>;
  memoryNew: (
    initial: number,
    maximum: number,
    isIndex64: boolean,
    isShared: boolean,
  ) => number;
  memoryBuffer: (memory: number) => ArrayBuffer;
  memoryGrow: (memory: number, delta: number) => number;
  memoryResizable: (memory: number) => ArrayBuffer | null;
  memoryResize?: (memory: number, length: number) => boolean;
  detach: (buffer: ArrayBuffer) => boolean;
  isDetachable: (buffer: ArrayBuffer) => boolean;
  memoryType: (memory: number) => boolean;
  globalNew: (type: string, isMutable: boolean, base: number) => number;
  globalType: (global: number) => boolean;
  globalGet: (global: number, base: number) => number;
  globalSet: (global: number, base: number) => number;
  tableNew: (
    element: string,
    initial: number,
    maximum: number,
    isIndex64: boolean,
    base: number,
  ) => number;
  tableType: (table: number) => boolean;
  tableSize: (table: number) => number;
  tableGet: (table: number, index: number, base: number) => number;
  tableSet: (table: number, index: number, base: number) => number;
  tableGrow: (table: number, delta: number, base: number) => number;
  customSections: (module: number, name: string) => boolean;
  share: (handle: number) => number;
  adopt: (token: number) => number;
  jsTag: () => number;
  tagNew: (params: string) => number;
  tagType: (tag: number) => boolean;
  exceptionNew: (tag: number, base: number) => number;
  exceptionTag: (exception: number) => number;
  exceptionGet: (exception: number, index: number, base: number) => number;
};

export type ImportCallback = (index: number, base: number) => number;

export type WasmFactory = {
  create: (callback: ImportCallback, canBlock: boolean) => WasmHost;
  internal?: { namespace: object; isCaller: () => boolean };
};

export const STATUS = {
  ok: 0,
  thrown: 1,
  trap: 2,
  error: 3,
  stack: 4,
  type: 5,
  exception: 6,
  js: 7,
  suspended: 8,
} as const;

export const EPOCH_SLOT = 0;
export const STATUS_SLOT = 1;
export const FIRST_SLOT = 2;
export const IMPORT_JS = 1;
export const CREATE = Symbol("create");

export function detach(host: WasmHost, buffer: ArrayBuffer): void {
  if (!buffer.detached && !host.detach(buffer)) buffer.transfer(0);
}
