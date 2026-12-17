import type {
  IntentFilter,
  NativeConfig,
  PlistValue,
} from "@nativium/core/internal/specs";
import type { CssColor } from "lightningcss";
import { transform } from "lightningcss";
import { Buffer } from "node:buffer";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

type Icon = { src: string; sizes?: string; type?: string; purpose?: string };

type Manifest = {
  name?: string;
  short_name?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  display_override?: Array<string>;
  orientation?: string;
  theme_color?: string;
  background_color?: string;
  lang?: string;
  icons?: Array<Icon>;
  shortcuts?: Array<{
    name?: string;
    short_name?: string;
    description?: string;
    url?: string;
  }>;
  protocol_handlers?: Array<{ protocol?: string; url?: string }>;
  share_target?: {
    action?: string;
    method?: string;
    enctype?: string;
    params?: {
      title?: string;
      text?: string;
      url?: string;
      files?: ShareFiles | Array<ShareFiles>;
    };
  };
  file_handlers?: Array<{
    action?: string;
    accept?: Record<string, string | Array<string>>;
  }>;
  launch_handler?: { client_mode?: string | Array<string> };
};

type ShareFiles = { name?: string; accept?: string | Array<string> };

export type ShareTarget = {
  action: string;
  method: "GET" | "POST";
  enctype: string;
  params: { title?: string; text?: string; url?: string };
  files: Array<{ name: string; accept: Array<string> }>;
};

export type FileHandler = {
  action: string;
  types: Array<string>;
  extensions: Array<string>;
};

export type Display = "fullscreen" | "standalone" | "minimal-ui" | "browser";

export type WebApp = {
  file: string;
  name: string | null;
  label: string | null;
  start: string;
  icon: string | null;
  maskable: string | null;
  background: string | null;
  theme: string | null;
  display: Display;
  orientation: string | null;
  shortcuts: Array<Shortcut>;
  native: NativeConfig;
};

type Shortcut = {
  id: string;
  label: string;
  long: string;
  description: string | null;
  url: string;
};

type Handler = { protocol: string; url: string };

const FOLDERS = ["static", "public"];
const NAMES = ["manifest.webmanifest", "manifest.json", "site.webmanifest"];
const DISPLAYS = new Set<string>([
  "fullscreen",
  "standalone",
  "minimal-ui",
  "browser",
]);
const SAFELISTED = new Set(
  "bitcoin cabal dat did dweb ethereum ftp ftps geo im ipfs ipns irc ircs magnet mailto matrix mms news nntp openpgp4fpr sftp sip sms smsto ssb ssh tel urn webcal wtai xmpp".split(
    " ",
  ),
);
const IOS_ORIENTATIONS: Record<string, Array<string>> = {
  any: ["Portrait", "PortraitUpsideDown", "LandscapeLeft", "LandscapeRight"],
  natural: ["Portrait"],
  portrait: ["Portrait", "PortraitUpsideDown"],
  "portrait-primary": ["Portrait"],
  "portrait-secondary": ["PortraitUpsideDown"],
  landscape: ["LandscapeLeft", "LandscapeRight"],
  "landscape-primary": ["LandscapeRight"],
  "landscape-secondary": ["LandscapeLeft"],
};
const ANDROID_ORIENTATIONS: Record<string, string> = {
  any: "fullSensor",
  natural: "nosensor",
  portrait: "sensorPortrait",
  "portrait-primary": "portrait",
  "portrait-secondary": "reversePortrait",
  landscape: "sensorLandscape",
  "landscape-primary": "landscape",
  "landscape-secondary": "reverseLandscape",
};

export function findManifest(root: string): string | null {
  for (const folder of FOLDERS)
    for (const name of NAMES) {
      const file = path.join(root, folder, name);
      if (existsSync(file)) return file;
    }
  return null;
}

function hexByte(value: number): string {
  return Math.round(value).toString(16).padStart(2, "0");
}

export function cssColor(value: string, where: string): string {
  const found: Array<string> = [];
  transform({
    filename: where,
    code: Buffer.from(`a{color:${value}}`),
    visitor: {
      Color(color: CssColor) {
        if (typeof color === "object" && color.type === "rgb")
          found.push(
            `#${hexByte(color.r)}${hexByte(color.g)}${hexByte(color.b)}`,
          );
        return color;
      },
    },
  });
  const [hex] = found;
  if (hex == null)
    throw new Error(
      `${where} is ${JSON.stringify(value)}; use a hex, rgb(), hsl(), or named color`,
    );
  return hex;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function isWithin(url: URL, scope: URL): boolean {
  return url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
}

function area(icon: Icon): number {
  const sizes = (icon.sizes ?? "").split(/\s+/);
  if (sizes.includes("any")) return Infinity;
  let best = 0;
  for (const size of sizes) {
    const [width = 0, height = 0] = size.split(/x/i).map(Number);
    best = Math.max(best, width * height);
  }
  return best;
}

function iconFile(
  icons: Array<Icon>,
  purpose: string,
  base: URL,
  folder: string,
): string | null {
  const candidates = icons
    .map((icon) => ({ icon, url: new URL(icon.src, base) }))
    .filter(
      ({ icon, url }) =>
        (icon.purpose ?? "any").split(/\s+/).includes(purpose) &&
        url.origin === base.origin &&
        /\.(?:png|jpe?g)$/i.test(url.pathname),
    )
    .toSorted((a, b) => area(b.icon) - area(a.icon));
  for (const { url } of candidates) {
    const file = path.join(folder, decodeURIComponent(url.pathname));
    if (existsSync(file)) return file;
  }
  return null;
}

function protocolHandlers(
  manifest: Manifest,
  base: URL,
  scope: URL,
): Array<Handler> {
  const handlers: Array<Handler> = [];
  const declared = manifest.protocol_handlers ?? [];
  for (const handler of declared) {
    const protocol = text(handler.protocol)?.toLowerCase() ?? "";
    const template = text(handler.url) ?? "";
    const isAllowed =
      SAFELISTED.has(protocol) || /^web\+[a-z]+$/.test(protocol);
    if (!isAllowed || !template.includes("%s")) continue;
    const url = new URL(template, base);
    if (isWithin(url, scope)) handlers.push({ protocol, url: url.href });
  }
  return handlers;
}

const FILE_TYPES: Array<[string, string, string]> = [
  ["text/plain", "public.plain-text", "txt text"],
  ["text/html", "public.html", "html htm"],
  ["text/csv", "public.comma-separated-values-text", "csv"],
  ["text/markdown", "net.daringfireball.markdown", "md markdown"],
  ["text/calendar", "com.apple.ical.ics", "ics"],
  ["text/vcard", "public.vcard", "vcf"],
  ["application/json", "public.json", "json"],
  ["application/xml", "public.xml", "xml"],
  ["application/pdf", "com.adobe.pdf", "pdf"],
  ["application/zip", "public.zip-archive", "zip"],
  ["image/png", "public.png", "png"],
  ["image/jpeg", "public.jpeg", "jpg jpeg"],
  ["image/gif", "com.compuserve.gif", "gif"],
  ["image/webp", "org.webmproject.webp", "webp"],
  ["image/heic", "public.heic", "heic"],
  ["image/svg+xml", "public.svg-image", "svg"],
  ["video/mp4", "public.mpeg-4", "mp4"],
  ["video/quicktime", "com.apple.quicktime-movie", "mov"],
  ["audio/mpeg", "public.mp3", "mp3"],
  ["audio/mp4", "public.mpeg-4-audio", "m4a"],
  ["audio/wav", "com.microsoft.waveform-audio", "wav"],
];
const WILDCARD_TYPES: Record<string, string> = {
  "*": "public.data",
  application: "public.data",
  image: "public.image",
  video: "public.movie",
  audio: "public.audio",
  text: "public.text",
};
const MIME = /^(?:\*\/\*|[\w!#$&^.+-]+\/(?:\*|[\w!#$&^.+-]+))$/;
const EXTENSION = /^\.[\w-]+$/;
const ENCTYPES = new Set([
  "application/x-www-form-urlencoded",
  "multipart/form-data",
]);
const CLIENT_MODES = new Set([
  "auto",
  "navigate-new",
  "navigate-existing",
  "focus-existing",
]);

export type FileType =
  | { kind: "known"; uti: string; mime: string | null }
  | {
      kind: "imported";
      uti: string;
      mime: string | null;
      tags: Record<string, Array<string>>;
    };

export function fileType(accept: string): FileType {
  const value = accept.toLowerCase();
  if (value.startsWith(".")) {
    const extension = value.slice(1);
    const known = FILE_TYPES.find((entry) =>
      entry[2].split(" ").includes(extension),
    );
    return known == null
      ? {
          kind: "imported",
          uti: `dev.nativium.file.${extension}`,
          mime: null,
          tags: { "public.filename-extension": [extension] },
        }
      : { kind: "known", uti: known[1], mime: known[0] };
  }
  const known = FILE_TYPES.find(([mime]) => mime === value);
  if (known != null) return { kind: "known", uti: known[1], mime: value };
  const [major = "", minor = ""] = value.split("/", 2);
  const wildcard = minor === "*" ? WILDCARD_TYPES[major] : undefined;
  if (wildcard != null) return { kind: "known", uti: wildcard, mime: value };
  return {
    kind: "imported",
    uti: `dev.nativium.type.${value.replaceAll(/[^a-z0-9.-]/g, "-")}`,
    mime: value,
    tags: { "public.mime-type": [value] },
  };
}

function acceptList(value: unknown): Array<string> {
  const list = typeof value === "string" ? [value] : value;
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => MIME.test(item) || EXTENSION.test(item));
}

function shareTargetOf(
  manifest: Manifest,
  base: URL,
  scope: URL,
): ShareTarget | null {
  const declared = manifest.share_target;
  if (declared == null || typeof declared !== "object") return null;
  const action = new URL(declared.action ?? "", base);
  if (!isWithin(action, scope)) return null;
  const method = (declared.method ?? "GET").toUpperCase();
  const enctype = (
    declared.enctype ?? "application/x-www-form-urlencoded"
  ).toLowerCase();
  if ((method !== "GET" && method !== "POST") || !ENCTYPES.has(enctype))
    return null;
  if (method === "GET" && enctype !== "application/x-www-form-urlencoded")
    return null;
  const params = declared.params ?? {};
  const declaredFiles = params.files ?? [];
  const files = (Array.isArray(declaredFiles) ? declaredFiles : [declaredFiles])
    .map((entry) => ({
      name: text(entry.name) ?? "",
      accept: acceptList(entry.accept),
    }))
    .filter((entry) => entry.name !== "" && entry.accept.length > 0);
  if (
    files.length > 0 &&
    (method !== "POST" || enctype !== "multipart/form-data")
  )
    return null;
  const named: ShareTarget["params"] = {};
  for (const key of ["title", "text", "url"] as const) {
    const name = text(params[key]);
    if (name != null) named[key] = name;
  }
  return { action: action.href, method, enctype, params: named, files };
}

function fileHandlersOf(
  manifest: Manifest,
  base: URL,
  scope: URL,
): Array<FileHandler> {
  const handlers: Array<FileHandler> = [];
  const declared = Array.isArray(manifest.file_handlers)
    ? manifest.file_handlers
    : [];
  for (const handler of declared) {
    if (typeof handler.action !== "string") continue;
    const action = new URL(handler.action, base);
    if (!isWithin(action, scope)) continue;
    const types: Array<string> = [];
    const extensions: Array<string> = [];
    const accepted = Object.entries(handler.accept ?? {});
    for (const [type, listed] of accepted) {
      const mime = type.trim().toLowerCase();
      if (!MIME.test(mime)) continue;
      const found = acceptList(listed).filter((item) => EXTENSION.test(item));
      types.push(mime);
      extensions.push(...found);
    }
    if (types.length > 0)
      handlers.push({ action: action.href, types, extensions });
  }
  return handlers;
}

function clientModeOf(manifest: Manifest): string {
  const declared = manifest.launch_handler?.client_mode;
  const modes = Array.isArray(declared) ? declared : [declared];
  const found = modes.find(
    (mode): mode is string =>
      typeof mode === "string" && CLIENT_MODES.has(mode),
  );
  return found == null || found === "auto" ? "navigate-existing" : found;
}

function shareTypes(share: ShareTarget): Array<string> {
  const types = share.files.flatMap((entry) => entry.accept);
  if (Object.keys(share.params).length > 0) types.unshift("text/plain");
  return [...new Set(types)];
}

function shortcutsOf(
  manifest: Manifest,
  base: URL,
  scope: URL,
): Array<Shortcut> {
  const shortcuts: Array<Shortcut> = [];
  const declared = (manifest.shortcuts ?? []).entries();
  for (const [index, shortcut] of declared) {
    const name = text(shortcut.name);
    const url = shortcut.url == null ? null : new URL(shortcut.url, base);
    if (name == null || url == null || !isWithin(url, scope)) continue;
    shortcuts.push({
      id: `shortcut${index}`,
      label: text(shortcut.short_name) ?? name,
      long: name,
      description: text(shortcut.description),
      url: url.href,
    });
  }
  return shortcuts;
}

const VIEW = {
  actions: ["android.intent.action.VIEW"],
  categories: [
    "android.intent.category.DEFAULT",
    "android.intent.category.BROWSABLE",
  ],
};

function linkFilters(scope: URL): Array<IntentFilter> {
  if (scope.protocol !== "https:" || scope.hostname === "localhost") return [];
  return [
    {
      ...VIEW,
      data: [
        { scheme: "https", host: scope.hostname, pathPrefix: scope.pathname },
      ],
      autoVerify: true,
    },
  ];
}

type Launch = {
  start: URL;
  scope: URL;
  display: Display;
  orientation: string | null;
  lang: string | null;
  shortcuts: Array<Shortcut>;
  protocols: Array<Handler>;
  share: ShareTarget | null;
  files: Array<FileHandler>;
  clientMode: string;
};

function documentTypes(launch: Launch): Record<string, PlistValue> {
  const accepts = launch.files.flatMap((handler) => [
    ...handler.types,
    ...handler.extensions,
  ]);
  const shared = launch.share == null ? [] : shareTypes(launch.share);
  const imported = new Map<string, Record<string, PlistValue>>();
  for (const accept of [...accepts, ...shared]) {
    const type = fileType(accept);
    if (type.kind === "imported")
      imported.set(type.uti, {
        UTTypeIdentifier: type.uti,
        UTTypeConformsTo: ["public.data"],
        UTTypeTagSpecification: type.tags,
      });
  }
  const utis = [...new Set(accepts.map((accept) => fileType(accept).uti))];
  return {
    ...(utis.length > 0 && {
      CFBundleDocumentTypes: [
        {
          CFBundleTypeName: "Files",
          CFBundleTypeRole: "Viewer",
          LSHandlerRank: "Alternate",
          LSItemContentTypes: utis,
        },
      ],
      LSSupportsOpeningDocumentsInPlace: false,
    }),
    ...(imported.size > 0 && {
      UTImportedTypeDeclarations: [...imported.values()],
    }),
  };
}

export function shareActivation(share: ShareTarget): string {
  const utis = new Set(shareTypes(share).map((type) => fileType(type).uti));
  if (Object.keys(share.params).length > 0) utis.add("public.url");
  const tests = [...utis]
    .map((uti) => `ANY $a.registeredTypeIdentifiers UTI-CONFORMS-TO "${uti}"`)
    .join(" OR ");
  return `SUBQUERY(extensionItems, $e, SUBQUERY($e.attachments, $a, ${tests}).@count >= 1).@count >= 1`;
}

function iosConfig(launch: Launch): NonNullable<NativeConfig["ios"]> {
  const {
    start,
    scope,
    display,
    orientation,
    lang,
    shortcuts,
    protocols,
    share,
    files,
    clientMode,
  } = launch;
  const info: Record<string, PlistValue> = {
    ...(orientation != null && {
      UISupportedInterfaceOrientations: (
        IOS_ORIENTATIONS[orientation] ?? []
      ).map((name) => `UIInterfaceOrientation${name}`),
    }),
    ...(display === "fullscreen" && { UIStatusBarHidden: true }),
    ...(lang != null && { CFBundleDevelopmentRegion: lang }),
    ...(shortcuts.length > 0 && {
      UIApplicationShortcutItems: shortcuts.map((shortcut) => ({
        UIApplicationShortcutItemType: shortcut.url,
        UIApplicationShortcutItemTitle: shortcut.label,
        ...(shortcut.description != null && {
          UIApplicationShortcutItemSubtitle: shortcut.description,
        }),
      })),
    }),
    ...(protocols.length > 0 && { nativiumProtocolHandlers: protocols }),
    ...(share != null && { nativiumShareTarget: JSON.stringify(share) }),
    ...(files.length > 0 && { nativiumFileHandlers: JSON.stringify(files) }),
    ...documentTypes(launch),
    nativiumClientMode: clientMode,
    nativiumStartURL: start.href,
    nativiumDisplay: display,
  };
  return {
    info,
    ...(share != null && { shareService: shareActivation(share) }),
    ...(protocols.length > 0 && {
      urlSchemes: protocols.map((handler) => handler.protocol),
    }),
    ...(linkFilters(scope).length > 0 && {
      entitlements: {
        "com.apple.developer.associated-domains": [
          `applinks:${scope.hostname}`,
          `webcredentials:${scope.hostname}`,
        ],
      },
    }),
  };
}

function androidMimes(accepts: Array<string>): Array<{ mimeType: string }> {
  const types = accepts.flatMap((accept) => fileType(accept).mime ?? []);
  return [...new Set(types)].map((mimeType) => ({ mimeType }));
}

function shareFilters(share: ShareTarget | null): Array<IntentFilter> {
  if (share == null) return [];
  return [
    {
      actions: [
        "android.intent.action.SEND",
        ...(share.files.length > 0
          ? ["android.intent.action.SEND_MULTIPLE"]
          : []),
      ],
      categories: ["android.intent.category.DEFAULT"],
      data: androidMimes(shareTypes(share)),
    },
  ];
}

function fileFilters(files: Array<FileHandler>): Array<IntentFilter> {
  const types = androidMimes(files.flatMap((handler) => handler.types));
  if (types.length === 0) return [];
  return [
    {
      actions: ["android.intent.action.VIEW"],
      categories: ["android.intent.category.DEFAULT"],
      data: [{ scheme: "content" }, { scheme: "file" }, ...types],
    },
  ];
}

function androidConfig({
  start,
  scope,
  display,
  protocols,
  share,
  files,
  clientMode,
}: Launch): NonNullable<NativeConfig["android"]> {
  return {
    manifest: {
      metaData: {
        "dev.nativium.startURL": start.href,
        "dev.nativium.display": display,
        "dev.nativium.clientMode": clientMode,
        ...(protocols.length > 0 && {
          "dev.nativium.protocolHandlers": JSON.stringify(protocols),
        }),
        ...(share != null && {
          "dev.nativium.shareTarget": JSON.stringify(share),
        }),
        ...(files.length > 0 && {
          "dev.nativium.fileHandlers": JSON.stringify(files),
        }),
      },
      intentFilters: [
        ...linkFilters(scope),
        ...protocols.map((handler) => ({
          ...VIEW,
          data: [{ scheme: handler.protocol }],
        })),
        ...shareFilters(share),
        ...fileFilters(files),
      ],
    },
  };
}

function launchOf(manifest: Manifest, base: URL, document: URL): Launch {
  const startURL =
    manifest.start_url == null ? null : new URL(manifest.start_url, base);
  const start = startURL?.origin === document.origin ? startURL : document;
  const scopeURL =
    manifest.scope == null ? null : new URL(manifest.scope, base);
  const scope =
    scopeURL != null && isWithin(start, scopeURL)
      ? scopeURL
      : new URL(".", start);
  const modes = [...(manifest.display_override ?? []), manifest.display ?? ""];
  const orientation = manifest.orientation ?? "";
  return {
    start,
    scope,
    display: (modes.find((mode) => DISPLAYS.has(mode)) ?? "browser") as Display,
    orientation: Object.hasOwn(IOS_ORIENTATIONS, orientation)
      ? orientation
      : null,
    lang: text(manifest.lang),
    shortcuts: shortcutsOf(manifest, base, scope),
    protocols: protocolHandlers(manifest, base, scope),
    share: shareTargetOf(manifest, base, scope),
    files: fileHandlersOf(manifest, base, scope),
    clientMode: clientModeOf(manifest),
  };
}

export function webApp(
  file: string,
  origin: string,
  manifest: Manifest = JSON.parse(readFileSync(file, "utf8")) as Manifest,
): WebApp {
  const where = path.basename(file);
  const document = new URL("/", origin);
  const base = new URL(where, document);
  const launch = launchOf(manifest, base, document);
  const icons = manifest.icons ?? [];
  const color = (value: string | undefined, key: string): string | null =>
    value == null ? null : cssColor(value, `${where} ${key}`);
  return {
    file,
    name: text(manifest.name),
    label: text(manifest.short_name) ?? text(manifest.name),
    start: launch.start.href,
    icon: iconFile(icons, "any", base, path.dirname(file)),
    maskable: iconFile(icons, "maskable", base, path.dirname(file)),
    background: color(manifest.background_color, "background_color"),
    theme: color(manifest.theme_color, "theme_color"),
    display: launch.display,
    orientation:
      launch.orientation == null
        ? null
        : (ANDROID_ORIENTATIONS[launch.orientation] ?? null),
    shortcuts: launch.shortcuts,
    native: { ios: iosConfig(launch), android: androidConfig(launch) },
  };
}
