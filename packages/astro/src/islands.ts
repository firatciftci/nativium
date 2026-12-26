import { canLoad } from "@nativium/core/internal/navigation";

type Load = (url: string) => Promise<unknown>;

const modules = new Map<string, () => Promise<unknown>>();
const state: { fallback: Load | null; nonce: Promise<string | null> } = {
  fallback: null,
  nonce: Promise.resolve(""),
};

export function register(
  table: Record<string, () => Promise<unknown>>,
  fallback: Load | null,
): void {
  for (const [url, load] of Object.entries(table)) modules.set(url, load);
  state.fallback = fallback;
}

export function hydrateAfter(nonce: Promise<string | null>): void {
  state.nonce = nonce;
}

export async function load(url: string): Promise<unknown> {
  const found = modules.get(new URL(url, document.baseURI).pathname);
  if (found != null) return found();
  if (state.fallback != null) return state.fallback(url);
  throw new Error(`${url} isn't in the app's bundle`);
}

export async function loadIsland(url: string): Promise<unknown> {
  const nonce = await state.nonce;
  if (nonce == null) return new Promise(() => {});
  const { href } = new URL(url, document.baseURI);
  if (!canLoad("script-src-elem", href, nonce))
    throw new TypeError(`the page's policy doesn't allow the module ${href}`);
  return load(url);
}
