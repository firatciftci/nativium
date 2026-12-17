---
title: "@nativium/vite"
---

<!-- generated: vite -->

```ts
import { nativium } from "@nativium/vite";
```

<!-- end generated -->

## nativium

Returns the Vite plugins that build your app for iOS and Android next to the web build. Put it after your framework's plugin and after any other plugins in `vite.config.ts`. It finds the Nativium integration packages listed in your `package.json` (such as [`@nativium/svelte`](nativium-svelte) and [`@nativium/sveltekit`](nativium-sveltekit)) and pairs each one with its framework's own Vite plugin.

- `entry` is the module the native build starts from (`/src/main.ts` by default)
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

The native settings of `nativium()` are listed key by key in [Native settings](building-for-release#native-settings).

<!-- generated: vite-AppConfig -->

```ts
export type AppConfig = {
  native?: {
    ios?: {
      sources?: string;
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
      storeKit?: string;
    };
    android?: {
      sources?: string;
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
      compose?: boolean;
      proguard?: Array<string>;
      resources?: Array<string>;
      blockedPermissions?: Array<string>;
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
  origin?: string;
  icon?: string;
  splash?: { image?: string; background?: string };
  updates?: { url: string; publicKey: string };
};
```

<!-- end generated -->

### IntlOptions

Lists the locales whose data the `Intl` polyfills bundle; setting `false` turns the polyfills off (see [Internationalization](internationalization)).

<!-- generated: vite-IntlOptions -->

```ts
export type IntlOptions = false | { locales?: Array<string> };
```

<!-- end generated -->

### IosProject

`hooks.ios` receives the XcodeGen spec before the build writes it.

<!-- generated: vite-IosProject -->

```ts
export type IosProject = {
  name: string;
  options: Record<string, PlistValue>;
  packages: Record<string, Record<string, string>>;
  targets: Record<
    string,
    {
      type: string;
      platform: string;
      sources: Array<
        string | { path: string; type?: string; buildPhase?: string }
      >;
      dependencies: Array<Record<string, string | boolean>>;
      info: { path: string; properties: Record<string, PlistValue> };
      entitlements?: { path: string; properties: Record<string, PlistValue> };
      settings: { base: Record<string, string> };
    }
  >;
};
```

<!-- end generated -->

### PlistValue

A value that a property list can hold, for `Info.plist` keys and entitlements.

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
