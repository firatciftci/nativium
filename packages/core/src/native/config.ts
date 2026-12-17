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
  sources?: string;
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

export type AndroidConfig = {
  sources?: string;
  manifest?: AndroidManifest;
  dependencies?: Array<string>;
  plugins?: Array<{ id: string; version?: string }>;
  compose?: boolean;
  proguard?: Array<string>;
  resources?: Array<string>;
  blockedPermissions?: Array<string>;
  googleServices?: string;
};

export type NativeConfig = { ios?: IosConfig; android?: AndroidConfig };

export type CapabilitiesConfig = {
  include?: Array<string>;
  exclude?: Array<string>;
};

export type PurposeStrings = Record<string, string | Record<string, string>>;

export type XcodegenSource =
  | string
  | { path: string; type?: string; buildPhase?: string };

export type XcodegenTarget = {
  type: string;
  platform: string;
  sources: Array<XcodegenSource>;
  dependencies: Array<Record<string, string | boolean>>;
  info: { path: string; properties: Record<string, PlistValue> };
  entitlements?: { path: string; properties: Record<string, PlistValue> };
  settings: { base: Record<string, string> };
};

export type IosProject = {
  name: string;
  options: Record<string, PlistValue>;
  packages: Record<string, Record<string, string>>;
  targets: Record<string, XcodegenTarget>;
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
