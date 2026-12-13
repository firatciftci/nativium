import { nativeHost } from "#connection";
import { nodeFetch } from "./headless-web.ts";

type FontCore = {
  fontFaces: () => Array<{ sources: Array<{ url: string; local: boolean }> }>;
  setFontStatus: (index: number, status: number) => void;
};

const TAGS = new Set(["\0\u{1}\0\0", "OTTO", "true", "wOFF", "wOF2", "ttcf"]);

export async function loadFontFace(
  core: FontCore,
  index: number,
  base: string,
): Promise<void> {
  const face = core.fontFaces()[index];
  if (face == null) return;
  core.setFontStatus(index, 1);
  let status = 3;
  for (const source of face.sources) {
    if (source.local) continue;
    const url = new URL(source.url, base);
    if (!(nativeHost()?.allowsLoad?.("font-src", url.href) ?? true)) continue;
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
