import type { CSSFace, FontFaceStatus } from "#web/font-faces";
import {
  addStyle,
  document,
  flush,
  nativeHost,
  removeStyle,
  SNDocument,
} from "#renderer";
import {
  createFontFaceSet,
  cssFace,
  describeCSSFace,
  FontFace,
  FontFaceSet,
  FontFaceSetLoadEvent,
  releaseFont,
  scriptFace,
  setFontBase,
  settle,
  startLoad,
  storeFont,
} from "#web/font-faces";
import { loadedResource } from "#web/performance";

type Described = CSSFace & {
  status: FontFaceStatus;
  url?: string;
  start?: number;
  end?: number;
};

type Placed = { id: number; sheet: number; rule: string; isLoaded: boolean };

const SCHEME = "nativium-font:";
const NO_FACE = 0x7f_ff_ff_ff;

function quoted(text: string): string {
  return `"${text.replaceAll(/["\\]/g, String.raw`\$&`).replaceAll("\n", String.raw`\a `)}"`;
}

class DocumentFonts {
  set: FontFaceSet | null = null;
  report = "";
  described: Array<Described> = [];
  css: Array<FontFace> = [];
  readonly byKey = new Map<string, FontFace>();
  readonly indices = new Map<FontFace, number>();
  readonly placed = new Map<FontFace, Placed>();
  readonly scripts = new Set<FontFace>();

  sync(): Array<FontFace> {
    flush();
    const report = nativeHost()?.fonts?.() ?? "[]";
    if (report === this.report) return this.css;
    this.report = report;
    this.described = JSON.parse(report) as Array<Described>;
    const faces: Array<FontFace> = [];
    const statuses: Array<[FontFace, FontFaceStatus]> = [];
    for (const [index, entry] of this.described.entries()) {
      if (entry.url?.startsWith(SCHEME) === true) {
        if (entry.status === "loading") this.wanted(entry.url);
        continue;
      }
      let face = this.byKey.get(entry.key);
      if (face == null && this.set != null) {
        face = cssFace(this.set, (loading) => {
          settle(loading, "loading");
          nativeHost()?.loadFont?.(this.indices.get(loading) ?? -1);
        });
        this.byKey.set(entry.key, face);
      }
      if (face == null) continue;
      describeCSSFace(face, entry);
      this.indices.set(face, index);
      faces.push(face);
      this.measure(entry);
      statuses.push([face, entry.status]);
    }
    this.css = faces;
    for (const [face, status] of statuses) settle(face, status);
    return this.css;
  }

  measure(entry: Described): void {
    const { url, start, end } = entry;
    if (
      url == null ||
      start == null ||
      end == null ||
      (entry.status !== "loaded" && entry.status !== "error")
    )
      return;
    loadedResource(new URL(url, document.baseURI).href, "css", start, end);
  }

  wanted(url: string): void {
    for (const [face, placed] of this.placed)
      if (`${SCHEME}${placed.id}` === url && face.status === "unloaded")
        queueMicrotask(() => {
          startLoad(face);
        });
  }

  place(face: FontFace): void {
    const info = scriptFace(face);
    if (info.status === "error") {
      this.remove(face);
      return;
    }
    const isLoaded = info.status === "loaded";
    const local = isLoaded ? info.local : null;
    const { descriptors } = info;
    const rule = [
      `font-family: ${quoted(info.name)}`,
      `font-style: ${descriptors.style}`,
      `font-weight: ${descriptors.weight}`,
      `font-stretch: ${descriptors.stretch}`,
      `unicode-range: ${descriptors.unicodeRange}`,
      `font-display: ${descriptors.display}`,
    ].join("; ");
    const known = this.placed.get(face);
    if (known?.rule === rule && known.isLoaded === isLoaded) return;
    this.unplace(face);
    const id = storeFont(isLoaded && local == null ? info.bytes : null);
    if (id === 0) return;
    const url = `${SCHEME}${id}`;
    const src =
      local == null
        ? `url("${url}")`
        : `local(${quoted(local)}), url("${url}")`;
    const sheet = addStyle(`@font-face { ${rule}; src: ${src}; }`);
    this.placed.set(face, { id, sheet, rule, isLoaded });
    if (!isLoaded) return;
    this.sync();
    const index = this.described.findIndex((entry) => entry.url === url);
    if (index !== -1) nativeHost()?.loadFont?.(index);
  }

  unplace(face: FontFace): void {
    const placed = this.placed.get(face);
    if (placed == null) return;
    this.placed.delete(face);
    removeStyle(placed.sheet);
    releaseFont(placed.id);
  }

  remove(face: FontFace): void {
    if (!this.placed.has(face)) return;
    this.unplace(face);
    flush();
    nativeHost()?.loadFont?.(NO_FACE);
  }
}

const backend = new DocumentFonts();
const fonts = createFontFaceSet(
  {
    css: () => backend.sync(),
    added: (face) => {
      backend.scripts.add(face);
      backend.place(face);
    },
    deleted: (face) => {
      backend.scripts.delete(face);
      backend.remove(face);
    },
    changed: (face) => {
      if (backend.scripts.has(face)) backend.place(face);
    },
  },
  true,
);
backend.set = fonts;

export function installFonts(): Record<string, unknown> {
  Object.defineProperty(SNDocument.prototype, "fonts", {
    configurable: true,
    enumerable: true,
    get: () => fonts,
  });
  setFontBase(() => document.baseURI);
  const host = nativeHost();
  if (host != null)
    host.fontsChanged = () => {
      backend.sync();
    };
  return { FontFace, FontFaceSet, FontFaceSetLoadEvent };
}

export { FontFace, FontFaceSet, FontFaceSetLoadEvent } from "#web/font-faces";
