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

type Platform<Config> = Omit<Config, "sources"> & { sources: Array<string> };

export type Merged = {
  ios: Platform<IosConfig>;
  android: Platform<AndroidConfig>;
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
  Reflect.deleteProperty(ios, "sources");
  Reflect.deleteProperty(android, "sources");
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
  purposes: Array<{ permission: string; key: string; family: string | null }>,
  declared: Record<string, string>,
  capabilities: Capabilities | null,
): Pick<Merged, "localized"> & { info: Record<string, PlistValue> } {
  const info: Record<string, PlistValue> = {};
  const localized: Merged["localized"] = {};
  for (const { permission, key, family } of purposes) {
    const text = app.permissions?.[permission] ?? declared[permission];
    if (text == null && family != null && capabilities != null)
      throw purposeError(family, permission, capabilities);
    info[key] = baseText(
      text ?? `The app you're developing uses ${permission}.`,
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
  for (const source of sources)
    mergeInto(tree, resolvePaths(source.config, source.directory), {
      origin: source.origin,
      owners,
    });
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
    ios: { ...ios, sources: [] },
    android: { ...android, sources: [] },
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
