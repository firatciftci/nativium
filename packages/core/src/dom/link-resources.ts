import type { SNElement } from "#renderer";
import type { Preload } from "#web/load";
import { document, readAttribute } from "#renderer";
import { isAllowedURL, PREFETCH } from "#web/csp";
import { dispatch, Event, trust } from "#web/events";
import { isPreloaded } from "#web/load";
import { mainModules } from "#web/modules";
import { elementPolicies, nonceOf } from "./csp.ts";

type Kind = { directive: string; types: RegExp | null };

type Wanted = {
  key: string;
  parent: unknown;
  url: string;
  directive: string;
  start: () => Promise<boolean>;
};

const SCRIPT_TYPES =
  /^(?:application\/(?:x-)?|text\/(?:x-)?)(?:java|ecma)script$|^text\/(?:javascript1\.[0-5]|jscript|livescript)$/;
const KINDS: Record<string, Kind | undefined> = {
  style: { directive: "style-src-elem", types: /^text\/css$/ },
  script: { directive: "script-src-elem", types: SCRIPT_TYPES },
  font: {
    directive: "font-src",
    types:
      /^(?:font\/(?:collection|otf|sfnt|ttf|woff2?)|application\/(?:font-woff2?|x-font-(?:otf|ttf|woff2?)|vnd\.ms-opentype))$/,
  },
  image: {
    directive: "img-src",
    types:
      /^image\/(?:apng|avif|bmp|gif|jpe?g|pjpeg|png|svg\+xml|vnd\.microsoft\.icon|webp|x-icon|x-png)$/,
  },
  fetch: { directive: "connect-src", types: null },
  track: { directive: "media-src", types: /^text\/vtt$/ },
};
const MODULE_KINDS: Record<string, string | undefined> = {
  "": "javascript",
  script: "javascript",
  json: "json",
  style: "css",
};

const wanted = new WeakMap<SNElement, Wanted>();

function lowered(element: SNElement, name: string): string {
  return (readAttribute(element, name) ?? "").trim().toLowerCase();
}

function urlOf(href: string): string | null {
  return href === "" ? null : (URL.parse(href, document.baseURI)?.href ?? null);
}

function wantedBy(element: SNElement): Wanted | null {
  if (!element.isConnected || element.ownerDocument !== document) return null;
  const rel = new Set(lowered(element, "rel").split(/\s+/));
  const as = lowered(element, "as");
  const href = (readAttribute(element, "href") ?? "").trim();
  const media = readAttribute(element, "media") ?? "";
  if (media.trim() !== "" && !matchMedia(media).matches) return null;
  const parent = element.parentNode;
  const url = urlOf(href);
  const from = (kind: Preload["kind"]): Preload => ({
    kind,
    url: url ?? "",
    integrity: readAttribute(element, "integrity") ?? "",
    crossorigin: readAttribute(element, "crossorigin"),
  });
  if (rel.has("preload")) {
    const found = KINDS[as];
    const type = lowered(element, "type").split(";", 1)[0]?.trim() ?? "";
    const hasSet =
      as === "image" && (readAttribute(element, "imagesrcset") ?? "") !== "";
    if (
      found == null ||
      (url == null && !hasSet) ||
      (type !== "" && found.types?.test(type) === false)
    )
      return null;
    return {
      key: `${as} ${url}`,
      parent,
      url: url ?? document.baseURI,
      directive: found.directive,
      start: async () =>
        as === "image" || isPreloaded(from(as as Preload["kind"])),
    };
  }
  if (url == null) return null;
  if (rel.has("modulepreload")) {
    const type = MODULE_KINDS[as];
    return {
      key: `module ${as} ${url}`,
      parent,
      url,
      directive: type === "css" ? "style-src-elem" : "script-src-elem",
      start: async () =>
        type != null &&
        (mainModules.records.has(`${type} ${url}`) ||
          isPreloaded({ ...from("module"), type })),
    };
  }
  return rel.has("prefetch")
    ? {
        key: `prefetch ${url}`,
        parent,
        url,
        directive: PREFETCH,
        start: async () => isPreloaded(from("prefetch")),
      }
    : null;
}

export function linkResourceChanged(element: SNElement): void {
  const next = wantedBy(element);
  if (next == null) {
    wanted.delete(element);
    return;
  }
  const last = wanted.get(element);
  if (last?.key === next.key && last.parent === next.parent) return;
  wanted.set(element, next);
  void settle(element, next);
}

async function settle(element: SNElement, current: Wanted): Promise<void> {
  const isAllowed = isAllowedURL(
    elementPolicies(element),
    current.directive,
    current.url,
    {
      nonce: nonceOf(element),
      ...(current.directive === PREFETCH && { disposition: "enforce" }),
    },
  );
  const isLoaded = isAllowed && (await current.start());
  await Promise.resolve();
  if (wanted.get(element) !== current) return;
  const event = new Event(isLoaded ? "load" : "error");
  trust(event);
  dispatch(element, event);
}
