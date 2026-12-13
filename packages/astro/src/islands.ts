type Load = (url: string) => Promise<unknown>;

const modules = new Map<string, () => Promise<unknown>>();
const state: { fallback: Load | null } = { fallback: null };

export function register(
  table: Record<string, () => Promise<unknown>>,
  fallback: Load | null,
): void {
  for (const [url, load] of Object.entries(table)) modules.set(url, load);
  state.fallback = fallback;
}

export async function load(url: string): Promise<unknown> {
  const found = modules.get(new URL(url, document.baseURI).pathname);
  if (found != null) return found();
  if (state.fallback != null) return state.fallback(url);
  throw new Error(`${url} isn't in the app's bundle`);
}
