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
};

function iosConfig(launch: Launch): NonNullable<NativeConfig["ios"]> {
  const { start, scope, display, orientation, lang, shortcuts, protocols } =
    launch;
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
    nativiumStartURL: start.href,
    nativiumDisplay: display,
  };
  return {
    info,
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

function androidConfig({
  start,
  scope,
  display,
  protocols,
}: Launch): NonNullable<NativeConfig["android"]> {
  return {
    manifest: {
      metaData: {
        "dev.nativium.startURL": start.href,
        "dev.nativium.display": display,
        ...(protocols.length > 0 && {
          "dev.nativium.protocolHandlers": JSON.stringify(protocols),
        }),
      },
      intentFilters: [
        ...linkFilters(scope),
        ...protocols.map((handler) => ({
          ...VIEW,
          data: [{ scheme: handler.protocol }],
        })),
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
