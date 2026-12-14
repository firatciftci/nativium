import { bench } from "./bench.ts";
import { ISOLATED, PACKAGES } from "./packages.ts";

async function load(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  return response.arrayBuffer();
}

const runs = crossOriginIsolated ? { ...PACKAGES, ...ISOLATED } : PACKAGES;

Reflect.set(globalThis, "wasmPackages", async (name: string) =>
  runs[name]?.(load),
);
Reflect.set(globalThis, "wasmPackageNames", Object.keys(runs));
Reflect.set(globalThis, "wasmBench", async () => bench(load));
if (location.search === "?bench")
  void bench(load).then(async (times) =>
    fetch("/bench", { method: "POST", body: JSON.stringify(times) }),
  );
