import {
  setPrefetchTarget,
  takePrefetch,
} from "@nativium/core/internal/navigation";

export const DATA_TYPES = ["application/json", "text/sveltekit-data"];

export function isData(url: URL): boolean {
  return url.origin === location.origin && url.pathname.endsWith("__data.json");
}

function dataKey(input: RequestInfo | URL, init?: RequestInit): string | null {
  if (typeof input !== "string" && !(input instanceof URL)) return null;
  if ((init?.method ?? "GET").toUpperCase() !== "GET") return null;
  const url = new URL(input, location.href);
  return isData(url) ? url.href : null;
}

export function pageOf(id: string, base: string): string {
  const page = base + id.replaceAll(/\/\([^/]+\)/gu, "");
  return page === "" ? "/" : page;
}

export function dataURL(page: URL): URL {
  const url = new URL(page);
  url.hash = "";
  url.pathname = url.pathname.endsWith(".html")
    ? url.pathname.replace(/\.html$/, ".html__data.json")
    : `${url.pathname.replace(/\/$/, "")}/__data.json`;
  if (page.pathname.endsWith("/"))
    url.searchParams.append("x-sveltekit-trailing-slash", "1");
  return url;
}

export function servePrefetches(): void {
  const network = fetch;
  setPrefetchTarget({ url: dataURL, fetch: network, types: DATA_TYPES });
  const served: typeof fetch = async (input, init) => {
    const key = dataKey(input, init);
    if (key == null) return network(input, init);
    const url = new URL(key);
    url.searchParams.delete("x-sveltekit-invalidated");
    return takePrefetch(url.href) ?? network(input, init);
  };
  Object.assign(globalThis, { fetch: served });
}
