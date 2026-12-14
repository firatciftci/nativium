import { bench } from "./bench.ts";
import { PACKAGES } from "./packages.ts";

async function load(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  return response.arrayBuffer();
}

Reflect.set(globalThis, "wasmPackages", async (name: string) =>
  PACKAGES[name]?.(load),
);
Reflect.set(globalThis, "wasmPackageNames", Object.keys(PACKAGES));
Reflect.set(globalThis, "wasmBench", async () => bench(load));
if (location.search === "?bench")
  void bench(load).then(async (times) =>
    fetch("/bench", { method: "POST", body: JSON.stringify(times) }),
  );
