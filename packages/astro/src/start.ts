import { serverData } from "@nativium/core/integration";
import {
  leaveEmptyPage,
  loadAppPage,
  settleLink,
  showPage,
} from "@nativium/core/internal/navigation";
import { hydrateAfter, load, register } from "./islands.ts";

const pages = new Set<string>();
const shown = { path: "" };

function isPageData({ href }: URL): boolean {
  return (
    pages.has(href) ||
    [...document.querySelectorAll("link")].some(
      (link) => link.rel === "stylesheet" && link.href === href,
    )
  );
}

async function open(runtime: Array<string>): Promise<void> {
  await settleLink();
  await show(runtime);
}

async function show(runtime: Array<string>): Promise<void> {
  shown.path = location.pathname;
  const page = await loadAppPage(
    new URL(location.href),
    async (url, init, answer) => {
      if (answer != null) return answer;
      pages.add(new URL(url).href);
      return fetch(url, init);
    },
  );
  if (page.kind === "outside") leaveEmptyPage(page.url);
  if (page.kind !== "engine") return;
  if (page.url.href !== location.href)
    history.replaceState(history.state, "", page.url);
  shown.path = page.url.pathname;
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
  serverData({
    match: isPageData,
    types: ["text/html", "text/css"],
    refresh: async ({ pathname }) => {
      if ([shown.path, pathname].includes(location.pathname))
        await show(runtime);
    },
  });
  void open(runtime);
}
