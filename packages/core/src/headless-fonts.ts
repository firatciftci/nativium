import { binding } from "#binding";
import type { Host } from "./host.ts";
import { nodeFetch } from "./headless-web.ts";

type FontCore = {
  fontFaces: () => Array<{ sources: Array<{ url: string; local: boolean }> }>;
  setFontStatus: (index: number, status: number) => void;
};

const TAGS = new Set(["\0\u{1}\0\0", "OTTO", "true", "wOFF", "wOF2", "ttcf"]);
const SCRIPT_FONT = "nativium-font:";
const BLOCKED = 1;
const VIOLATED = 2;

const csp = binding as {
  cspCheck: (policy: string, directive: string, url: string) => number;
};
const policies = new WeakMap<Host, string>();

export function trackLoadPolicy(host: Host): void {
  host.setLoadPolicy = (policy) => {
    policies.set(host, policy);
  };
}

export function canHostLoad(
  host: Host | null,
  directive: string,
  url: string,
): boolean {
  if (host == null) return true;
  const flags = csp.cspCheck(policies.get(host) ?? "", directive, url);
  if ((flags & VIOLATED) !== 0)
    setTimeout(() => host.allowsLoad?.(directive, url), 0);
  return (flags & BLOCKED) === 0;
}

export async function loadFontFace(
  core: FontCore,
  index: number,
  base: string,
  host: Host | null,
): Promise<void> {
  const face = core.fontFaces()[index];
  if (face == null) return;
  core.setFontStatus(index, 1);
  if (face.sources.some((source) => source.url.startsWith(SCRIPT_FONT))) return;
  let status = 3;
  for (const source of face.sources) {
    if (source.local) continue;
    const url = new URL(source.url, base);
    if (!canHostLoad(host, "font-src", url.href)) continue;
    try {
      const response = await nodeFetch(url);
      const tag = String.fromCodePoint(
        ...new Uint8Array(await response.arrayBuffer()).subarray(0, 4),
      );
      if (response.ok && TAGS.has(tag)) {
        status = 2;
        break;
      }
    } catch {}
  }
  core.setFontStatus(index, status);
}
