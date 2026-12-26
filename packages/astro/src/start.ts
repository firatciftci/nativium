import { serverData } from "@nativium/core/integration";
import { loadAppPage, showPage } from "@nativium/core/internal/navigation";
import { hydrateAfter, load, register } from "./islands.ts";

async function show(runtime: Array<string>): Promise<void> {
  const page = await loadAppPage(new URL(location.href), fetch);
  if (page.kind === "outside") location.assign(page.url);
  if (page.kind !== "engine") return;
  if (page.url.href !== location.href)
    history.replaceState(history.state, "", page.url);
  const { promise, resolve } = Promise.withResolvers<string | null>();
  hydrateAfter(promise);
  const found = { own: 0, allowed: 0, nonce: "" };
  showPage(page, (script) => {
    const { src } = script;
    if (src !== "" && script.type === "module") return () => void load(src);
    const index = runtime.indexOf(script.textContent?.trim() ?? "");
    if (index === -1) return null;
    found.own += 1;
    return (nonce) => {
      found.allowed += 1;
      if (index === 0) found.nonce = nonce;
    };
  });
  resolve(found.own === found.allowed ? found.nonce : null);
}

export function start(
  table: Record<string, () => Promise<unknown>>,
  directives: Record<string, unknown>,
  scripts: Array<string>,
  fallback: ((url: string) => Promise<unknown>) | null,
): void {
  register(table, fallback);
  Reflect.set(globalThis, "Astro", directives);
  const runtime = scripts.map((script) => script.trim());
  serverData({ refresh: async () => show(runtime) });
  void show(runtime);
}
