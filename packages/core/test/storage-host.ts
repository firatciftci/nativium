import { vi } from "vitest";
import type { HeadlessData } from "#headless-data";
import type { Host } from "#host";
import { HeadlessWeb } from "#headless-web";
import { createCacheStorage } from "#web/caches";
import { structuredClone } from "#web/clone";
import { Blob, File } from "#web/form-data";
import { createIndexedDB } from "#web/parts/indexeddb/indexeddb";
import { hostDataStore } from "#web/storage";

export type Globals = ReturnType<typeof createIndexedDB>;

export function launch(
  data: HeadlessData,
  latency = 0,
  cacheSize?: number,
): Globals {
  const web = new HeadlessWeb(undefined, data);
  web.storeLatency = latency;
  const host: Host = { apply: () => {} };
  web.serve(host);
  const store = hostDataStore("http://localhost");
  if (store == null) throw new Error("no store");
  const globals = createIndexedDB(store, cacheSize);
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
  vi.stubGlobal("structuredClone", structuredClone);
  vi.stubGlobal("Blob", Blob);
  vi.stubGlobal("File", File);
  vi.stubGlobal("caches", createCacheStorage(store));
  return globals;
}
