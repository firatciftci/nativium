import type { Capabilities } from "@nativium/core/internal/build";
import type {
  AndroidConfig,
  AppConfig,
  IosConfig,
  NativeConfig,
  PlistValue,
} from "@nativium/core/internal/specs";
import type { ErrorObject } from "ajv";
import { FAMILIES } from "@nativium/core/internal/specs";
import schema from "@nativium/vite/schema.json" with { type: "json" };
import { Ajv } from "ajv";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

const isNativeConfig = new Ajv({ allErrors: true }).compile<NativeConfig>(
  schema,
);

function problem({
  instancePath,
  keyword,
  params,
  message = "is invalid",
}: ErrorObject): string {
  const at = `nativium${instancePath.replaceAll("/", ".")}`;
  if (keyword === "additionalProperties")
    return `${at}.${String(params.additionalProperty)} isn't a setting`;
  return `${at} ${message}`;
}

export function nativeConfig(value: unknown, file: string): NativeConfig {
  if (isNativeConfig(value)) return value;
  const problems = (isNativeConfig.errors ?? []).map((error) => problem(error));
  throw new Error(
    `${file} has an invalid nativium config:\n  ${problems.join("\n  ")}`,
  );
}

export type Source = {
  origin: string;
  directory: string;
  config: NativeConfig;
};

export type Merged = {
  ios: IosConfig;
  android: AndroidConfig;
  localized: Record<string, Record<string, string>>;
  units: { ios: Array<string>; android: Array<string>; modules: Array<string> };
};

type Tree = Record<string, unknown>;

function isTree(value: unknown): value is Tree {
  return typeof value === "object" && value != null && !Array.isArray(value);
}

function ownerOf(owners: Map<string, string>, key: string): string {
  for (let at = key; ; at = at.slice(0, Math.max(0, at.lastIndexOf(".")))) {
    const owner = owners.get(at);
    if (owner != null || at === "") return owner ?? "an earlier source";
  }
}

type Merge = { origin: string; owners: Map<string, string> };

function mergeValue(
  target: Tree,
  key: string,
  value: unknown,
  at: string,
  merge: Merge,
): void {
  const current = target[key];
  if (current === undefined) {
    target[key] = structuredClone(value);
    merge.owners.set(at, merge.origin);
  } else if (Array.isArray(current) && Array.isArray(value)) {
    const added = value.filter((item) =>
      current.every((each) => !isDeepStrictEqual(each, item)),
    );
    current.push(...(structuredClone(added) as Array<unknown>));
  } else if (isTree(current) && isTree(value)) {
    mergeInto(current, value, merge, at);
  } else if (!isDeepStrictEqual(current, value)) {
    throw new Error(
      `${at} is ${JSON.stringify(current)} in ${ownerOf(merge.owners, at)} and ${JSON.stringify(value)} in ${merge.origin}; set it in one place`,
    );
  }
}

function mergeInto(
  target: Tree,
  source: Tree,
  merge: Merge,
  prefix = "",
): void {
  for (const [key, value] of Object.entries(source))
    if (value !== undefined)
      mergeValue(
        target,
        key,
        value,
        prefix === "" ? key : `${prefix}.${key}`,
        merge,
      );
}

const BACKUP_DOMAINS: Array<string> =
  schema.definitions.BackupExclusion.properties.domain.enum;

function checkBackupExclusions({ origin, config }: Source): void {
  const entries = config.android?.backupExclusions ?? [];
  for (const entry of entries) {
    const at = `${origin} has ${JSON.stringify(entry)} in native.android.backupExclusions`;
    if (!BACKUP_DOMAINS.includes(entry.domain))
      throw new Error(
        `${at}; domain must be one of ${BACKUP_DOMAINS.join(", ")}`,
      );
    if (
      typeof entry.path !== "string" ||
      /[*?]/.test(entry.path) ||
      entry.path.split("/").some((part) => ["", ".", ".."].includes(part))
    )
      throw new Error(
        `${at}; path must name one file or folder in the domain's folder, such as "sdk.xml", with no wildcard, no "." or "..", and no slash at either end`,
      );
  }
}

function resolvePaths(config: NativeConfig, directory: string): Tree {
  const resolve = (file: string): string => path.resolve(directory, file);
  const ios: Tree = {
    ...config.ios,
    resources: config.ios?.resources?.map((file) => resolve(file)),
    extensions: config.ios?.extensions?.map((extension) => ({
      ...extension,
      sources: resolve(extension.sources),
    })),
  };
  const android: Tree = {
    ...config.android,
    proguard: config.android?.proguard?.map((file) => resolve(file)),
    resources: config.android?.resources?.map((file) => resolve(file)),
    googleServices:
      config.android?.googleServices == null
        ? undefined
        : resolve(config.android.googleServices),
  };
  Reflect.deleteProperty(android, "namespace");
  return { ios, android };
}

function baseText(text: string | Record<string, string>): string {
  if (typeof text === "string") return text;
  return text.en ?? Object.values(text)[0] ?? "";
}

function purposeError(
  family: string,
  permission: string,
  capabilities: Capabilities,
): Error {
  const sites = (capabilities.families[family] ?? []).map(
    (site) => `${site.file}:${site.line}:${site.column + 1}`,
  );
  const where =
    sites.length === 0
      ? "capabilities.include links it"
      : `the app uses it at ${sites.join(", ")}`;
  return new Error(
    `${family} needs a purpose string on iOS; add permissions: { ${JSON.stringify(permission)}: "Why the app needs it" } to nativium() in vite.config.ts (${where})`,
  );
}

function purposeStrings(
  app: AppConfig,
  purposes: Array<{
    permission: string;
    key: string;
    dev?: string;
    family: string | null;
  }>,
  declared: Record<string, string>,
  capabilities: Capabilities | null,
): Pick<Merged, "localized"> & { info: Record<string, PlistValue> } {
  const info: Record<string, PlistValue> = {};
  const localized: Merged["localized"] = {};
  for (const { permission, key, dev, family } of purposes) {
    const text = app.permissions?.[permission] ?? declared[permission];
    if (text == null && family != null && capabilities != null)
      throw purposeError(family, permission, capabilities);
    info[key] = baseText(
      text ?? dev ?? `The app you're developing uses ${permission}.`,
    );
    const translations = typeof text === "object" ? text : {};
    for (const [locale, value] of Object.entries(translations))
      (localized[locale] ??= {})[key] = value;
  }
  return { info, localized };
}

export function mergeConfig(
  sources: Array<Source>,
  app: AppConfig,
  names: Array<string>,
  capabilities: Capabilities | null,
  declared: Record<string, string> = {},
): Merged {
  const tree: Tree = { ios: {}, android: {} };
  const owners = new Map<string, string>();
  const families = FAMILIES.filter((family) => names.includes(family.name));
  for (const source of sources) {
    checkBackupExclusions(source);
    mergeInto(tree, resolvePaths(source.config, source.directory), {
      origin: source.origin,
      owners,
    });
  }
  for (const family of families)
    mergeInto(tree, family.native, {
      origin: `the ${family.name} API family`,
      owners,
    });
  const ios = tree.ios as IosConfig;
  const own = ios.purposes ?? {};
  Reflect.deleteProperty(ios, "purposes");
  const { info, localized } = purposeStrings(
    app,
    [
      ...families.flatMap((family) =>
        family.purposes.map((purpose) => ({ ...purpose, family: family.name })),
      ),
      ...Object.entries(own).map(([permission, key]) => ({
        permission,
        key,
        family: null,
      })),
    ],
    declared,
    capabilities,
  );
  if (Object.keys(info).length > 0)
    mergeInto(
      tree,
      { ios: { info } },
      { origin: "permissions in vite.config.ts", owners },
    );
  const android = tree.android as AndroidConfig;
  return {
    ios,
    android,
    localized,
    units: {
      ios: [...new Set(families.flatMap((family) => family.units?.ios ?? []))],
      android: [
        ...new Set(families.flatMap((family) => family.units?.android ?? [])),
      ],
      modules: families.flatMap((family) =>
        family.units?.hasModules === true ? (family.units.ios ?? []) : [],
      ),
    },
  };
}

const XML_TEXT = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g;
const XML_TAG = /<([\w-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))+)\s*\/?>/g;
const XML_ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const ANDROID_VALUES: Record<string, string> = {
  string: "string",
  color: "color",
  dimen: "dimen",
  bool: "bool",
  integer: "integer",
  fraction: "fraction",
  style: "style",
  plurals: "plurals",
  drawable: "drawable",
  array: "array",
  "string-array": "array",
  "integer-array": "array",
  "declare-styleable": "styleable",
};
export const GENERATED_ANDROID = [
  "string/app_name",
  "color/launch_background",
  "bool/light_theme",
  "style/Theme.App",
  "drawable/launch",
  "drawable/launch_image",
  "drawable/ic_launcher_image",
  "mipmap/ic_launcher",
  "xml/nativium_backup_rules",
  "xml/nativium_clipboard_paths",
  "xml/nativium_data_extraction_rules",
  "string/nativium_notifications",
  "string/nativium_silent_notifications",
  "string/nativium_downloads",
];
const GENERATED_IOS = [
  "PrivacyInfo.xcprivacy",
  "app",
  "AppIcon.appiconset",
  "LaunchBackground.colorset",
  "LaunchImage.imageset",
];

function androidValues(xml: string): Array<string> {
  return [...xml.replaceAll(XML_TEXT, "").matchAll(XML_TAG)].flatMap(
    ([, tag = "", text = ""]) => {
      const attributes = new Map(
        [...text.matchAll(XML_ATTRIBUTE)].map(([, key, double, single]) => [
          key,
          double ?? single,
        ]),
      );
      const kind =
        tag === "item" ? attributes.get("type") : ANDROID_VALUES[tag];
      const name = attributes.get("name");
      return kind == null || kind === "id" || name == null
        ? []
        : `${kind}/${name}`;
    },
  );
}

export function androidResources(directory: string): Array<string> {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).flatMap((folder) => {
    if (folder.startsWith(".")) return [];
    const kind = folder.split("-", 1)[0] ?? "";
    const files = readdirSync(path.join(directory, folder)).filter(
      (file) => !file.startsWith("."),
    );
    if (kind !== "values")
      return files.map((file) => `${kind}/${file.split(".", 1)[0] ?? ""}`);
    return files.flatMap((file) =>
      androidValues(readFileSync(path.join(directory, folder, file), "utf8")),
    );
  });
}

function iosResources(resource: string): Array<string> {
  return resource.endsWith(".xcassets") && existsSync(resource)
    ? readdirSync(resource).filter((name) => /\.\w+set$/.test(name))
    : [path.basename(resource)];
}

export type Resources = {
  origin: string;
  ios: Array<string>;
  android: Array<string>;
};

export function resourcesOf({ origin, directory, config }: Source): Resources {
  const resolve = (files: Array<string> = []): Array<string> =>
    files.map((file) => path.resolve(directory, file));
  return {
    origin,
    ios: resolve(config.ios?.resources),
    android: resolve(config.android?.resources),
  };
}

export function checkResources(all: Array<Resources>): void {
  const owners = new Map<string, string>([
    ...GENERATED_IOS.map((name): [string, string] => [
      `iOS resource ${name}`,
      "Nativium",
    ]),
    ...GENERATED_ANDROID.map((name): [string, string] => [
      `Android resource ${name}`,
      "Nativium",
    ]),
  ]);
  for (const { origin, ios, android } of all) {
    const names = new Set([
      ...ios.flatMap((file) =>
        iosResources(file).map((name) => `iOS resource ${name}`),
      ),
      ...android.flatMap((folder) =>
        androidResources(folder).map((name) => `Android resource ${name}`),
      ),
    ]);
    for (const name of names) {
      const first = owners.get(name);
      if (first != null)
        throw new Error(
          `${first} and ${origin} both add the ${name}, and an app keeps only one of that name; rename it in one of them, for example with the package's name in front`,
        );
      owners.set(name, origin);
    }
  }
}
