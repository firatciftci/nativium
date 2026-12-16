import type {
  ImportCallback,
  WasmFactory,
  WasmHost,
} from "./web/parts/wasm/host.ts";
import { binding } from "./binding.ts";

type Binding = {
  WasmContext?: new (callback: ImportCallback, canBlock: boolean) => WasmHost;
};

const node: unknown = Reflect.get(globalThis, "WebAssembly");

type CallSite = { getFileName: () => string | null };

function isNodeCaller(): boolean {
  const prepare: unknown = Reflect.get(Error, "prepareStackTrace");
  const limit: unknown = Reflect.get(Error, "stackTraceLimit");
  const capture: unknown = Reflect.get(Error, "captureStackTrace");
  if (typeof capture !== "function") return false;
  const holder: { stack?: unknown } = {};
  Reflect.set(Error, "stackTraceLimit", 32);
  Reflect.set(
    Error,
    "prepareStackTrace",
    (_error: unknown, sites: Array<CallSite>) => {
      const own = sites[0]?.getFileName();
      const caller = sites.find((site) => site.getFileName() !== own);
      return caller?.getFileName()?.startsWith("node:") === true;
    },
  );
  try {
    Reflect.apply(capture, Error, [holder, isNodeCaller]);
    return holder.stack === true;
  } finally {
    Reflect.set(Error, "prepareStackTrace", prepare);
    Reflect.set(Error, "stackTraceLimit", limit);
  }
}

export function headlessWasm(): WasmFactory | null {
  const { WasmContext } = binding as Binding;
  if (WasmContext == null) return null;
  return {
    create: (callback, canBlock) => new WasmContext(callback, canBlock),
    ...(typeof node === "object" &&
      node !== null && {
        internal: { namespace: node, isCaller: isNodeCaller },
      }),
  };
}
