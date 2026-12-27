import { evaluate } from "#dev/evaluate";
import type { Emit } from "./dom.ts";
import type { Objects, RemoteObject } from "./objects.ts";
import { exceptionDetails } from "./objects.ts";

type Params = Record<string, unknown>;
type Call = { type: string; args: Array<unknown>; timestamp: number };

const LEVELS: Record<string, string> = {
  log: "log",
  info: "info",
  warn: "warning",
  error: "error",
  debug: "debug",
  dir: "dir",
  table: "table",
  trace: "trace",
  clear: "clear",
  group: "startGroup",
  groupCollapsed: "startGroupCollapsed",
  groupEnd: "endGroup",
};
const KEPT_CALLS = 200;

const calls: Array<Call> = [];
const listeners = new Set<(call: Call) => void>();
export function watchConsole(): void {
  for (const [level, type] of Object.entries(LEVELS)) {
    const original: unknown = Reflect.get(console, level);
    Reflect.set(console, level, (...args: Array<unknown>) => {
      if (typeof original === "function")
        Reflect.apply(original, console, args);
      const call = { type, args, timestamp: Date.now() };
      calls.push(call);
      if (calls.length > KEPT_CALLS) calls.shift();
      for (const listener of listeners) listener(call);
    });
  }
}

export const CONTEXT_ID = 1;

async function settle(value: unknown, isAwaited: boolean): Promise<unknown> {
  return isAwaited ? Promise.resolve(value) : value;
}

export class Runtime {
  private readonly objects: Objects;
  private readonly emit: Emit;
  private readonly onCall = (call: Call): void => {
    this.report(call);
  };

  constructor(objects: Objects, emit: Emit) {
    this.objects = objects;
    this.emit = emit;
  }

  private report(call: Call): void {
    this.emit("Runtime.consoleAPICalled", {
      type: call.type,
      args: call.args.map((value) =>
        this.objects.wrap(value, { group: "console", preview: true }),
      ),
      executionContextId: CONTEXT_ID,
      timestamp: call.timestamp,
    });
  }

  private async result(
    run: () => unknown,
    params: Params,
  ): Promise<{ result: RemoteObject; exceptionDetails?: object }> {
    const group =
      params.objectGroup == null ? undefined : String(params.objectGroup);
    try {
      const value = await settle(run(), params.awaitPromise === true);
      return {
        result: this.objects.wrap(value, {
          group,
          byValue: params.returnByValue === true,
          preview: params.generatePreview === true,
        }),
      };
    } catch (error) {
      return {
        result: this.objects.wrap(error, { group }),
        exceptionDetails: exceptionDetails(error, this.objects),
      };
    }
  }

  enable(): void {
    this.emit("Runtime.executionContextCreated", {
      context: {
        id: CONTEXT_ID,
        origin: location.origin,
        name: document.title,
        uniqueId: String(CONTEXT_ID),
        auxData: { isDefault: true, type: "default", frameId: "main" },
      },
    });
    for (const call of calls) this.report(call);
    listeners.add(this.onCall);
  }

  thrown(error: unknown, text: string): void {
    this.emit("Runtime.exceptionThrown", {
      timestamp: Date.now(),
      exceptionDetails: exceptionDetails(error, this.objects, text),
    });
  }

  close(): void {
    listeners.delete(this.onCall);
  }

  async command(method: string, params: Params): Promise<object | undefined> {
    switch (method) {
      case "enable": {
        this.enable();
        return {};
      }
      case "evaluate": {
        if (params.throwOnSideEffect === true)
          throw new Error("possible side-effect in debug-evaluate");
        const expression = String(params.expression);
        return this.result(() => evaluate(expression), params);
      }
      case "callFunctionOn": {
        const target =
          params.objectId == null
            ? globalThis
            : this.objects.get(String(params.objectId));
        const args = (
          (params.arguments as Array<Params> | undefined) ?? []
        ).map((argument) => this.objects.argument(argument));
        const declaration = String(params.functionDeclaration);
        return this.result(() => {
          const fn = evaluate(`(${declaration})`) as (
            ...values: Array<unknown>
          ) => unknown;
          return Reflect.apply(fn, target, args);
        }, params);
      }
      case "getProperties": {
        return {
          result:
            params.accessorPropertiesOnly === true
              ? []
              : this.objects.properties(
                  String(params.objectId),
                  params.ownProperties === true,
                  params.generatePreview === true,
                ),
          internalProperties: [],
        };
      }
      case "releaseObject": {
        this.objects.release(String(params.objectId));
        return {};
      }
      case "releaseObjectGroup": {
        this.objects.releaseGroup(String(params.objectGroup));
        return {};
      }
      case "discardConsoleEntries": {
        calls.length = 0;
        return {};
      }
      case "getIsolateId": {
        return { id: "nativium" };
      }
      case "getHeapUsage": {
        return { usedSize: 0, totalSize: 0 };
      }
      case "globalLexicalScopeNames": {
        return { names: [] };
      }
      case "compileScript": {
        return {};
      }
      case "disable":
      case "runIfWaitingForDebugger":
      case "setAsyncCallStackDepth":
      case "addBinding":
      case "setCustomObjectFormatterEnabled":
      case "setMaxCallStackSizeToCapture": {
        return {};
      }
      default: {
        return undefined;
      }
    }
  }
}
