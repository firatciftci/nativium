export type PlistValue =
  | string
  | number
  | boolean
  | Array<PlistValue>
  | { [key: string]: PlistValue };

export type SwiftPackage = {
  url: string;
  from?: string;
  exact?: string;
  products: Array<string>;
};

export type IosExtension = {
  name?: string;
  kind:
    | "notification-service"
    | "notification-content"
    | "widget"
    | "share"
    | "intents";
  sources: string;
  info?: Record<string, PlistValue>;
  entitlements?: Record<string, PlistValue>;
};

export type PrivacyConfig = {
  tracking?: boolean;
  trackingDomains?: Array<string>;
  collectedDataTypes?: Array<Record<string, PlistValue>>;
  accessedApiTypes?: Array<{ type: string; reasons: Array<string> }>;
};

export type IosConfig = {
  info?: Record<string, PlistValue>;
  purposes?: Record<string, string>;
  entitlements?: Record<string, PlistValue>;
  privacy?: PrivacyConfig;
  packages?: Array<SwiftPackage>;
  frameworks?: Array<string>;
  resources?: Array<string>;
  settings?: Record<string, string>;
  backgroundModes?: Array<string>;
  urlSchemes?: Array<string>;
  extensions?: Array<IosExtension>;
  appGroup?: string;
  pushService?: boolean;
  shareService?: string;
  storeKit?: string;
};

export type IntentFilter = {
  actions: Array<string>;
  categories?: Array<string>;
  data?: Array<{
    scheme?: string;
    host?: string;
    pathPrefix?: string;
    mimeType?: string;
  }>;
  autoVerify?: boolean;
};

export type AndroidComponent = {
  name: string;
  exported?: boolean;
  permission?: string;
  authorities?: string;
  foregroundServiceType?: string;
  intentFilters?: Array<IntentFilter>;
  metaData?: Record<string, string>;
};

export type AndroidManifest = {
  permissions?: Array<string | { name: string; maxSdkVersion: number }>;
  features?: Array<{ name: string; required?: boolean }>;
  queries?: Array<{ package: string } | { intent: IntentFilter }>;
  metaData?: Record<string, string>;
  intentFilters?: Array<IntentFilter>;
  services?: Array<AndroidComponent>;
  receivers?: Array<AndroidComponent>;
  providers?: Array<AndroidComponent>;
};

export type BackupExclusion = {
  domain: "database" | "external" | "file" | "root" | "sharedpref";
  path: string;
};

export type AndroidConfig = {
  namespace?: string;
  manifest?: AndroidManifest;
  dependencies?: Array<string>;
  plugins?: Array<{ id: string; version?: string }>;
  proguard?: Array<string>;
  resources?: Array<string>;
  blockedPermissions?: Array<string>;
  backupExclusions?: Array<BackupExclusion>;
  googleServices?: string;
};

export type NativeConfig = { ios?: IosConfig; android?: AndroidConfig };

export type CapabilitiesConfig = {
  include?: Array<string>;
  exclude?: Array<string>;
};

export type PurposeStrings = Record<string, string | Record<string, string>>;

export type XcodeSettings = Record<string, string | Array<string>>;

export type XcodeFile = {
  kind?: "file-reference" | "group" | "folder";
  path?: string;
  name?: string;
  id?: string;
  type?: string;
  index?: boolean;
  children?: Array<XcodeFile>;
  "target-membership"?: Array<
    | string
    | {
        "build-phase": string;
        "code-sign-on-copy"?: boolean;
        "header-preservation"?: "keep" | "remove-on-copy";
      }
  >;
  "membership-exceptions"?: Array<{
    target: string;
    exclusions: Array<string>;
  }>;
};

export type XcodeTarget = {
  name: string;
  id: string;
  product: string;
  "product-type": string;
  dependencies?: Array<string>;
  "build-phases": Array<
    | string
    | {
        kind: "copy";
        name: string;
        "bundle-base-path": string;
        "relative-path"?: string;
      }
  >;
  "package-product-members"?: Array<{
    package?: string;
    "product-name": string;
    "build-phase": { "build-phase": string };
  }>;
  "build-settings": XcodeSettings;
};

export type XcodeProject = {
  "default-configuration": string;
  configurations: Array<string>;
  localizations: { development: string; supported: Array<string> };
  packages: Array<
    | { kind: "local"; path: string }
    | { kind: "remote"; repository: string; version: Record<string, string> }
  >;
  files: Array<XcodeFile>;
  targets: Array<XcodeTarget>;
  "build-settings": XcodeSettings;
};

export type IosProject = {
  project: XcodeProject;
  plists: Record<
    string,
    {
      info: Record<string, PlistValue>;
      entitlements?: Record<string, PlistValue>;
    }
  >;
};

export type AndroidProject = {
  manifest: AndroidManifest;
  gradle: {
    plugins: Array<{ id: string; version?: string }>;
    dependencies: Array<string>;
    proguard: Array<string>;
  };
};

export type AppConfig = {
  native?: NativeConfig;
  permissions?: PurposeStrings;
  capabilities?: CapabilitiesConfig;
  hooks?: {
    ios?: (project: IosProject) => void;
    android?: (project: AndroidProject) => void;
  };
};
