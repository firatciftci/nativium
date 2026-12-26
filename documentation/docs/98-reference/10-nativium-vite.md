---
title: "@nativium/vite"
---

<!-- generated: vite -->

```ts
import { nativium } from "@nativium/vite";
```

<!-- end generated -->

## nativium

Returns the Vite plugins that build your app for iOS and Android alongside the web build. Put it last in the plugin list in `vite.config.ts`, after your framework's plugin and any other plugins.

It finds the Nativium integration packages listed in your `package.json` (such as [`@nativium/svelte`](nativium-svelte) and [`@nativium/sveltekit`](nativium-sveltekit)) and pairs each one with its framework's own Vite plugin.

- `entry` is the module the native build starts from (by default, the one that `index.html` starts, or `/src/main.ts` if it starts none)
- `intl` sets up the [`Intl` polyfills](internationalization)
- `app` describes the release app

<!-- generated: vite-nativium -->

```ts
export function nativium(
  options?: AppConfig & {
    entry?: string;
    intl?: IntlOptions;
    app?: AppOptions;
  },
): Promise<Array<Plugin>>;
```

<!-- end generated -->

## Types

### AndroidProject

The Android project that `hooks.android` receives before the build writes it: the manifest additions, the Gradle plugins and dependencies, and the R8 rule files.

<!-- generated: vite-AndroidProject -->

```ts
export type AndroidProject = {
  manifest: {
    permissions?: Array<string | { name: string; maxSdkVersion: number }>;
    features?: Array<{ name: string; required?: boolean }>;
    queries?: Array<
      | { package: string }
      | {
          intent: {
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
        }
    >;
    metaData?: Record<string, string>;
    intentFilters?: Array<{
      actions: Array<string>;
      categories?: Array<string>;
      data?: Array<{
        scheme?: string;
        host?: string;
        pathPrefix?: string;
        mimeType?: string;
      }>;
      autoVerify?: boolean;
    }>;
    services?: Array<{
      name: string;
      exported?: boolean;
      permission?: string;
      authorities?: string;
      foregroundServiceType?: string;
      intentFilters?: Array<{
        actions: Array<string>;
        categories?: Array<string>;
        data?: Array<{
          scheme?: string;
          host?: string;
          pathPrefix?: string;
          mimeType?: string;
        }>;
        autoVerify?: boolean;
      }>;
      metaData?: Record<string, string>;
    }>;
    receivers?: Array<{
      name: string;
      exported?: boolean;
      permission?: string;
      authorities?: string;
      foregroundServiceType?: string;
      intentFilters?: Array<{
        actions: Array<string>;
        categories?: Array<string>;
        data?: Array<{
          scheme?: string;
          host?: string;
          pathPrefix?: string;
          mimeType?: string;
        }>;
        autoVerify?: boolean;
      }>;
      metaData?: Record<string, string>;
    }>;
    providers?: Array<{
      name: string;
      exported?: boolean;
      permission?: string;
      authorities?: string;
      foregroundServiceType?: string;
      intentFilters?: Array<{
        actions: Array<string>;
        categories?: Array<string>;
        data?: Array<{
          scheme?: string;
          host?: string;
          pathPrefix?: string;
          mimeType?: string;
        }>;
        autoVerify?: boolean;
      }>;
      metaData?: Record<string, string>;
    }>;
  };
  gradle: {
    plugins: Array<{ id: string; version?: string }>;
    dependencies: Array<string>;
    proguard: Array<string>;
  };
};
```

<!-- end generated -->

### AppConfig

For a description of each native setting for `nativium()`, see [Native settings](building-for-release#native-settings).

<!-- generated: vite-AppConfig -->

```ts
export type AppConfig = {
  native?: {
    ios?: {
      info?: Record<string, PlistValue>;
      purposes?: Record<string, string>;
      entitlements?: Record<string, PlistValue>;
      privacy?: {
        tracking?: boolean;
        trackingDomains?: Array<string>;
        collectedDataTypes?: Array<Record<string, PlistValue>>;
        accessedApiTypes?: Array<{ type: string; reasons: Array<string> }>;
      };
      packages?: Array<{
        url: string;
        from?: string;
        exact?: string;
        products: Array<string>;
      }>;
      frameworks?: Array<string>;
      resources?: Array<string>;
      settings?: Record<string, string>;
      backgroundModes?: Array<string>;
      urlSchemes?: Array<string>;
      extensions?: Array<{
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
      }>;
      appGroup?: string;
      pushService?: boolean;
      shareService?: string;
      storeKit?: string;
    };
    android?: {
      namespace?: string;
      manifest?: {
        permissions?: Array<string | { name: string; maxSdkVersion: number }>;
        features?: Array<{ name: string; required?: boolean }>;
        queries?: Array<
          | { package: string }
          | {
              intent: {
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
            }
        >;
        metaData?: Record<string, string>;
        intentFilters?: Array<{
          actions: Array<string>;
          categories?: Array<string>;
          data?: Array<{
            scheme?: string;
            host?: string;
            pathPrefix?: string;
            mimeType?: string;
          }>;
          autoVerify?: boolean;
        }>;
        services?: Array<{
          name: string;
          exported?: boolean;
          permission?: string;
          authorities?: string;
          foregroundServiceType?: string;
          intentFilters?: Array<{
            actions: Array<string>;
            categories?: Array<string>;
            data?: Array<{
              scheme?: string;
              host?: string;
              pathPrefix?: string;
              mimeType?: string;
            }>;
            autoVerify?: boolean;
          }>;
          metaData?: Record<string, string>;
        }>;
        receivers?: Array<{
          name: string;
          exported?: boolean;
          permission?: string;
          authorities?: string;
          foregroundServiceType?: string;
          intentFilters?: Array<{
            actions: Array<string>;
            categories?: Array<string>;
            data?: Array<{
              scheme?: string;
              host?: string;
              pathPrefix?: string;
              mimeType?: string;
            }>;
            autoVerify?: boolean;
          }>;
          metaData?: Record<string, string>;
        }>;
        providers?: Array<{
          name: string;
          exported?: boolean;
          permission?: string;
          authorities?: string;
          foregroundServiceType?: string;
          intentFilters?: Array<{
            actions: Array<string>;
            categories?: Array<string>;
            data?: Array<{
              scheme?: string;
              host?: string;
              pathPrefix?: string;
              mimeType?: string;
            }>;
            autoVerify?: boolean;
          }>;
          metaData?: Record<string, string>;
        }>;
      };
      dependencies?: Array<string>;
      plugins?: Array<{ id: string; version?: string }>;
      proguard?: Array<string>;
      resources?: Array<string>;
      blockedPermissions?: Array<string>;
      backupExclusions?: Array<{
        domain: "database" | "external" | "file" | "root" | "sharedpref";
        path: string;
      }>;
      googleServices?: string;
    };
  };
  permissions?: Record<string, string | Record<string, string>>;
  capabilities?: { include?: Array<string>; exclude?: Array<string> };
  hooks?: {
    ios?: (project: IosProject) => void;
    android?: (project: AndroidProject) => void;
  };
};
```

<!-- end generated -->

### AppOptions

Describes the release app. [Building for release](building-for-release#the-app-option) covers each option.

<!-- generated: vite-AppOptions -->

```ts
export type AppOptions = {
  name?: string;
  id?: string;
  buildNumber?: number;
  origin?: string;
  icon?: string;
  splash?: { image?: string; background?: string };
  updates?: { url: string; publicKeys: Array<string>; channel?: string };
};
```

<!-- end generated -->

### IntlOptions

Lists the locales for which the `Intl` polyfills bundle data. Set this option to `false` to turn off the polyfills. See [Internationalization](internationalization).

<!-- generated: vite-IntlOptions -->

```ts
export type IntlOptions = false | { locales?: Array<string> };
```

<!-- end generated -->

### IosProject

`hooks.ios` receives the Xcode project in [Xcode's JSON project format](https://github.com/apple/xcode-project-format), along with each target's `Info.plist` keys and entitlements, keyed by target name. The build writes the project, keys, and entitlements after the hook returns.

<!-- generated: vite-IosProject -->

```ts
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
```

<!-- end generated -->

### PlistValue

A property list value for an `Info.plist` key or entitlement.

<!-- generated: vite-PlistValue -->

```ts
export type PlistValue =
  | string
  | number
  | boolean
  | Array<PlistValue>
  | { [key: string]: PlistValue };
```

<!-- end generated -->

### XcodeFile

An entry in the Xcode project's `files` tree can be a file, a group of entries, or a folder. For a folder, Xcode adds the files to the targets named in the folder entry.

<!-- generated: vite-XcodeFile -->

```ts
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
```

<!-- end generated -->

### XcodeProject

Apple's [`xcode-project-format`](https://github.com/apple/xcode-project-format) package documents each key in the Xcode project. The build writes the project as `project.xcproj`.

<!-- generated: vite-XcodeProject -->

```ts
export type XcodeProject = {
  "default-configuration": string;
  configurations: Array<string>;
  localizations: { development: string; supported: Array<string> };
  packages: Array<
    | { kind: "local"; path: string }
    | { kind: "remote"; repository: string; version: Record<string, string> }
  >;
  files: Array<XcodeFile>;
  targets: Array<{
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
    "build-settings": Record<string, string | Array<string>>;
  }>;
  "build-settings": Record<string, string | Array<string>>;
};
```

<!-- end generated -->
