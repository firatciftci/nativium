import { PACKAGES } from "./packages.ts";

async function load(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  return response.arrayBuffer();
}

Reflect.set(globalThis, "wasmPackages", async (name: string) =>
  PACKAGES[name]?.(load),
);
Reflect.set(globalThis, "wasmPackageNames", Object.keys(PACKAGES));
