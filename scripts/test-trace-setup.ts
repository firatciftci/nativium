import { expect } from "vitest";
import type { Tracer } from "./test-trace.ts";

const tracer = Reflect.get(globalThis, Symbol.for("nativium.trace")) as
  | Tracer
  | undefined;
if (tracer != null) {
  tracer.begin(expect.getState().testPath ?? "");
  const worker = Reflect.get(globalThis, "__vitest_worker__") as
    | { providedContext?: Record<string, unknown> }
    | undefined;
  const provided = worker?.providedContext;
  if (worker == null || provided == null)
    tracer.emit({ kind: "opaque", reason: "provided context" });
  else
    worker.providedContext = new Proxy(provided, {
      get(target, key, receiver) {
        if (typeof key === "string")
          tracer.emit({
            kind: "provide",
            key,
            value: JSON.stringify(Reflect.get(target, key)),
          });
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
}
