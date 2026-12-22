---
title: "@nativium/core/native"
---

Use these functions to declare [native modules](native-modules) and [native views](native-views) without a framework. In a Svelte app, import them from [`@nativium/svelte/native`](nativium-svelte), where `defineView` returns a Svelte component.

<!-- generated: native -->

```ts
import {
  appleSignIn,
  AppleSignIn,
  appReview,
  AppReview,
  BundleUpdates,
  defineModule,
  defineView,
  extensionStorage,
  ExtensionStorage,
  haptics,
  Haptics,
  NativeObject,
  openPermissionSettings,
  permissionDetails,
  requestPermission,
  secureStorage,
  SecureStorage,
  updates,
} from "@nativium/core/native";
```

<!-- end generated -->

## AppleSignIn

The class of `appleSignIn`.

<!-- generated: native-AppleSignIn -->

```ts
export class AppleSignIn {
  get supported(): boolean;
  signIn(options?: AppleSignInOptions): Promise<AppleSignInResponse>;
}
```

<!-- end generated -->

## appleSignIn

Signs the user in with Sign in with Apple and resolves with the response from Sign in with Apple JS.

iOS shows the system sheet. Android and the web use Apple's web flow with `clientId` and `redirectURI`. If neither flow is available, `supported` is `false` (see [Sign in with Apple](web-apis#sign-in-with-apple)).

<!-- generated: native-appleSignIn -->

```ts
export const appleSignIn: AppleSignIn;
```

<!-- end generated -->

## AppReview

The class of `appReview`.

<!-- generated: native-AppReview -->

```ts
export class AppReview {
  get supported(): boolean;
  request(): Promise<void>;
}
```

<!-- end generated -->

## appReview

Asks the App Store or Google Play to show its rating and review prompt. The store decides whether to show the prompt and doesn't tell the app whether it did, so `request()` resolves either way. Call it after the user finishes something in the app, not in response to a tap.

On the web and on Android devices without Google Play, `supported` is `false` and `request()` does nothing.

<!-- generated: native-appReview -->

```ts
export const appReview: AppReview;
```

<!-- end generated -->

## BundleUpdates

`updates` is an instance of this class. When `update()` downloads a new version, the instance fires `updatefound`.

<!-- generated: native-BundleUpdates -->

```ts
export class BundleUpdates extends EventTarget {
  get supported(): boolean;
  get active(): BundleVersion | null;
  get waiting(): BundleVersion | null;
  update(): Promise<BundleVersion | null>;
}
```

<!-- end generated -->

## defineModule

Defines a native module from the interface you pass as `Spec`. Use the call as the default export of a `.native.ts` file. The Vite plugin compiles the file into calls to the native side. In the web build, the module uses its `web` implementation.

<!-- generated: native-defineModule -->

```ts
export function defineModule<Spec>(
  name: string,
  options: ModuleOptions<Spec>,
): NativeModule<Spec>;
```

<!-- end generated -->

## defineView

Defines a native view from the interface you pass as `Spec`. Call it in a `.native.ts` file so the Vite plugin can connect the view to the native side. In the web build, the view uses its `web` implementation instead.

<!-- generated: native-defineView -->

```ts
export function defineView<Spec extends ViewSpec>(
  name: string,
  options: ViewOptions<Spec>,
): NativeView<Spec>;
```

<!-- end generated -->

## ExtensionStorage

The class of `extensionStorage`.

<!-- generated: native-ExtensionStorage -->

```ts
export class ExtensionStorage {
  get supported(): boolean;
  get(key: string): ExtensionValue | undefined;
  set(key: string, value: ExtensionValue): void;
  delete(key: string): void;
  keys(): Array<string>;
  reloadWidgets(kind?: string): void;
}
```

<!-- end generated -->

## extensionStorage

Stores values that the app's extensions can read, such as a widget's data.

On iOS, the build gives the app and each of its extensions access to the same App Group. Values go into the App Group's `UserDefaults`, and integers are stored as integers. To read a value in a widget, call `UserDefaults(suiteName:)` with the group name from the `nativiumAppGroup` key in the widget's `Info.plist`.

On Android, values go into the `SharedPreferences` file named `nativium.extensionStorage`. Integers are stored as `Long` and other numbers as `Float`.

`reloadWidgets()` asks the system to redraw the app's widgets. To reload only one widget, pass its kind on iOS or its receiver class on Android.

Values can be strings, finite numbers, or booleans. `set()` throws a `TypeError` for any other value.

On the web, `supported` is `false` and the values stay in `localStorage`.

<!-- generated: native-extensionStorage -->

```ts
export const extensionStorage: ExtensionStorage;
```

<!-- end generated -->

## Haptics

The class of `haptics`.

<!-- generated: native-Haptics -->

```ts
export class Haptics {
  get supported(): boolean;
  impact(style?: HapticImpactStyle): void;
  notification(type?: HapticNotificationType): void;
  selection(): void;
}
```

<!-- end generated -->

## haptics

Plays the platform's haptic feedback for an impact, a success, a warning, or an error. It also plays a tick when the selection changes. The feedback follows the user's system settings because iOS uses its feedback generators and Android uses the view's haptic feedback.

On the web, `haptics` falls back to `navigator.vibrate()` with a short pattern for each kind of feedback. In browsers without vibration support, such as Safari, `supported` is `false`.

<!-- generated: native-haptics -->

```ts
export const haptics: Haptics;
```

<!-- end generated -->

## NativeObject

The base class of a `declare class` in a spec. Its `on` method listens to one object's events and returns a function that stops listening. On the web, `on` calls the object's `observe` method when you add the first listener for an event.

<!-- generated: native-NativeObject -->

```ts
export class NativeObject {
  on<Name extends keyof this & string>(
    type: Name,
    listener: this[Name] extends Event<infer Detail, infer Result>
      ? (detail: Detail) => Result
      : never,
  ): () => void;
}
```

<!-- end generated -->

## openPermissionSettings

Opens the app's page in the system settings, where the user can change a permission they refused. On the web, it rejects with a `NotSupportedError`.

<!-- generated: native-openPermissionSettings -->

```ts
export function openPermissionSettings(): Promise<void>;
```

<!-- end generated -->

## permissionDetails

Returns the permission's state and any additional details the platform reports: whether the app can still ask (`canAsk`) and whether the grant is limited, provisional, precise, or extends to the background.

On the web, only `state` and `canAsk` come from the browser.

<!-- generated: native-permissionDetails -->

```ts
export function permissionDetails(name: string): Promise<PermissionDetails>;
```

<!-- end generated -->

## requestPermission

Asks the user for a permission, without calling the API that needs it, and returns the new state. If the permission isn't `prompt`, it returns the state without asking.

<!-- generated: native-requestPermission -->

```ts
export function requestPermission(
  name: string,
  options?: Record<string, unknown>,
): Promise<PermissionState>;
```

<!-- end generated -->

## SecureStorage

The class of `secureStorage`.

<!-- generated: native-SecureStorage -->

```ts
export class SecureStorage {
  get supported(): boolean;
  get authenticationSupported(): boolean;
  get(key: string, options?: SecureStorageGetOptions): Promise<string | null>;
  set(
    key: string,
    value: string,
    options?: SecureStorageSetOptions,
  ): Promise<void>;
  delete(key: string): Promise<void>;
}
```

<!-- end generated -->

## secureStorage

Keeps small secrets, such as tokens and passwords, in the iOS keychain or the Android keystore. With `requireAuthentication`, the user unlocks each value with biometrics when the app reads it. On the web, it keeps values encrypted in IndexedDB (see [secrets](storage#secrets) for details).

<!-- generated: native-secureStorage -->

```ts
export const secureStorage: SecureStorage;
```

<!-- end generated -->

## updates

Checks for over-the-air updates and reports which version of the app's bundle is running and which version is ready for the next launch.

On the web, `supported` is `false` and `update()` resolves with `null` (see [over-the-air updates](building-for-release#over-the-air-updates) for details).

<!-- generated: native-updates -->

```ts
export const updates: BundleUpdates;
```

<!-- end generated -->

## Types

### AppleSignInOptions

Options for `appleSignIn.signIn()`. `clientId` is the Services ID, and `redirectURI` is its return URL. Apple's web flow requires the return URL, but iOS ignores it.

`scope` lists `name` and `email`, separated by a space. The response includes `state` unchanged, and Apple copies `nonce` into the `id_token`.

<!-- generated: native-AppleSignInOptions -->

```ts
export type AppleSignInOptions = {
  clientId?: string;
  redirectURI?: string;
  scope?: string;
  state?: string;
  nonce?: string;
  signal?: AbortSignal;
};
```

<!-- end generated -->

### AppleSignInResponse

What `appleSignIn.signIn()` resolves with, in the shape of Sign in with Apple JS. `user` is there only on the person's first sign-in to the app, and only for the scopes the app asked for.

<!-- generated: native-AppleSignInResponse -->

```ts
export type AppleSignInResponse = {
  authorization: { code: string; id_token: string; state?: string };
  user?: { email?: string; name?: { firstName?: string; lastName?: string } };
};
```

<!-- end generated -->

### Bindable

Marks a view prop whose value the native side can change. The `EventName` event (`change` by default) carries the new value in its detail. A framework integration uses the event to write the value back to the prop, as `bind:` does in Svelte.

<!-- generated: native-Bindable -->

```ts
export type Bindable<Value, EventName extends string = "change"> = Value & {
  readonly [BINDABLE]: EventName;
};
```

<!-- end generated -->

### BundleVersion

A version of the app's bundle: its `id` (a SHA-256 hash of its files) and the time it was `created`.

<!-- generated: native-BundleVersion -->

```ts
export type BundleVersion = { readonly id: string; readonly created: string };
```

<!-- end generated -->

### Event

Declares an event and the type of its detail in a spec.

<!-- generated: native-Event -->

```ts
export type Event<Detail, Result = void> = {
  readonly [EVENT]: (detail: Detail) => Result;
};
```

<!-- end generated -->

### ExtensionValue

A value that `extensionStorage` keeps.

<!-- generated: native-ExtensionValue -->

```ts
export type ExtensionValue = string | number | boolean;
```

<!-- end generated -->

### HapticImpactStyle

The weight of `haptics.impact()`, which defaults to `"medium"`.

<!-- generated: native-HapticImpactStyle -->

```ts
export type HapticImpactStyle = "light" | "medium" | "heavy" | "soft" | "rigid";
```

<!-- end generated -->

### HapticNotificationType

The kind of `haptics.notification()`, which defaults to `"success"`.

<!-- generated: native-HapticNotificationType -->

```ts
export type HapticNotificationType = "success" | "warning" | "error";
```

<!-- end generated -->

### Int

A number that the native side receives as a 32-bit integer (`Int` in Swift and Kotlin). As an argument, any other number, such as `NaN` or `1.5`, throws a `TypeError`.

<!-- generated: native-Int -->

```ts
export type Int = number;
```

<!-- end generated -->

### Latest

Wraps the item type of a stream that keeps only the newest value when the reader falls behind (as in `ReadableStream<Latest<T>>`).

<!-- generated: native-Latest -->

```ts
export type Latest<Item> = { readonly [LATEST]: Item };
```

<!-- end generated -->

### ModuleOptions

Options for `defineModule`. `ios` and `android` name the Swift and Kotlin classes that implement the module, and the build fails without them. Set `workers: true` to make the module available in Web Workers. `web` loads the module's web implementation.

<!-- generated: native-ModuleOptions -->

```ts
export type ModuleOptions<Spec> = {
  ios: string;
  android: string;
  permissions?: Record<string, string>;
  workers?: boolean;
  web?: () => Promise<{ default: WebModule<Spec> }>;
};
```

<!-- end generated -->

### MountedView

The object returned by a view's `mount` method. `methods` holds the view's methods, `update` passes new props to the view, and `close` removes the view from its element.

<!-- generated: native-MountedView -->

```ts
export type MountedView<Spec extends ViewSpec> = {
  methods: ViewMethods<Spec>;
  update: (props: ViewProps<Spec>) => void;
  close: () => void;
};
```

<!-- end generated -->

### NativeModule

The module returned by `defineModule`. It exposes the functions in the spec. Use `supported` to check whether the running app links the module and `on` to listen for an event.

<!-- generated: native-NativeModule -->

```ts
export type NativeModule<Spec> = {
  [
    Key in keyof Spec as Spec[Key] extends Event<never, unknown> ? never : Key
  ]: Spec[Key] extends Observed<infer Value>
    ? Value
    : Spec[Key] extends (
          ...args: infer Args
        ) => ReadableStream<Latest<infer Item>>
      ? (...args: Args) => ReadableStream<Item>
      : Spec[Key];
} & {
  readonly supported: boolean;
  on: <Name extends keyof Spec & string>(
    type: Name,
    listener: Spec[Name] extends Event<infer Detail, infer Result>
      ? (detail: Detail) => Result
      : never,
  ) => () => void;
};
```

<!-- end generated -->

### NativeView

The view that `defineView` returns. `mount` shows it in an element with its first props, and returns `null` when the running app doesn't link the view, which `supported` tells you in advance.

<!-- generated: native-NativeView -->

```ts
export type NativeView<Spec extends ViewSpec> = {
  readonly supported: boolean;
  mount: (
    element: HTMLElement,
    props: ViewProps<Spec>,
  ) => MountedView<Spec> | null;
};
```

<!-- end generated -->

### Observed

Declares a property in a spec. The native side reports each change to the property's value, so templates and `$derived` expressions that read it stay up to date.

<!-- generated: native-Observed -->

```ts
export type Observed<Value> = Value & { readonly [OBSERVED]: Value };
```

<!-- end generated -->

### PermissionDetails

What `permissionDetails` returns.

<!-- generated: native-PermissionDetails -->

```ts
export type PermissionDetails = {
  state: PermissionState;
  canAsk: boolean;
  limited: boolean;
  provisional: boolean;
  precise: boolean;
  background: boolean;
};
```

<!-- end generated -->

### PermissionState

The state of a permission, as `PermissionStatus.state` reports it.

<!-- generated: native-PermissionState -->

```ts
export type PermissionState = "granted" | "denied" | "prompt";
```

<!-- end generated -->

### SecureStorageGetOptions

Options for `secureStorage.get()`. `prompt` sets the text shown in the biometric prompt when the value requires authentication.

<!-- generated: native-SecureStorageGetOptions -->

```ts
export type SecureStorageGetOptions = { prompt?: string };
```

<!-- end generated -->

### SecureStorageSetOptions

Options for `secureStorage.set()`. With `requireAuthentication`, the user must unlock the value with biometrics each time the app reads it.

<!-- generated: native-SecureStorageSetOptions -->

```ts
export type SecureStorageSetOptions = { requireAuthentication?: boolean };
```

<!-- end generated -->

### ViewMethods

The methods declared in a view's spec, available on the mounted view as `methods`.

<!-- generated: native-ViewMethods -->

```ts
export type ViewMethods<Spec extends ViewSpec> = Spec extends {
  methods: infer Methods extends object;
}
  ? Methods
  : object;
```

<!-- end generated -->

### ViewOptions

Options for `defineView`. `ios` names a SwiftUI view (`swiftui`) or a `UIView` (`uikit`), and `android` names a Compose object (`compose`) or a `View` (`view`). The build fails without them. `web` loads a module whose default export mounts the web implementation of the view and returns a [`MountedView`](#mountedview).

<!-- generated: native-ViewOptions -->

```ts
export type ViewOptions<Spec extends ViewSpec> = {
  ios: { uikit: string } | { swiftui: string };
  android: { view: string } | { compose: string };
  web?: () => Promise<{
    default: (
      element: HTMLElement,
      props: ViewProps<Spec>,
    ) => MountedView<Spec>;
  }>;
};
```

<!-- end generated -->

### ViewProps

The props and event handlers of a view (for example `onchange` for a `change` event).

<!-- generated: native-ViewProps -->

```ts
export type ViewProps<Spec extends ViewSpec> = {
  [Key in keyof Spec["props"]]: Spec["props"][Key] extends infer Value
    ? Value extends Bindable<infer Inner, string>
      ? Inner
      : Value
    : never;
} & {
  [
    Key in keyof Spec["events"] as `on${Lowercase<Key & string>}`
  ]?: Spec["events"][Key] extends Event<infer Detail, infer Result>
    ? (detail: Detail) => Result
    : never;
};
```

<!-- end generated -->

### ViewSpec

A view's spec has three parts: `props`, `events`, and `methods`.

<!-- generated: native-ViewSpec -->

```ts
export type ViewSpec = { props: object; events?: object; methods?: object };
```

<!-- end generated -->

### WebModule

The web implementation of a module, with the spec's functions. Its `observe` starts an event and returns a function that stops it.

<!-- generated: native-WebModule -->

```ts
export type WebModule<Spec> = {
  [
    Key in keyof Spec as Spec[Key] extends Event<never, unknown> ? never : Key
  ]: Spec[Key] extends Observed<infer Value>
    ? WebValue<Value>
    : Spec[Key] extends (
          ...args: infer Args
        ) => ReadableStream<Latest<infer Item>>
      ? (
          ...args: {
            [Index in keyof Args]: WebValue<Args[Index]>;
          }
        ) => ReadableStream<WebValue<Item>>
      : Spec[Key] extends (...args: infer Args) => infer Result
        ? (
            ...args: {
              [Index in keyof Args]: WebValue<Args[Index]>;
            }
          ) => WebValue<Result>
        : WebValue<Spec[Key]>;
} & {
  observe?: (
    ...args: {
      [Key in keyof Spec]: Spec[Key] extends Event<infer Detail, infer Result>
        ? [type: Key, emit: (detail: Detail) => Result]
        : Spec[Key] extends Observed<unknown>
          ? [type: Key, changed: () => void]
          : never;
    }[keyof Spec]
  ) => () => void;
  permissionState?: (name: string) => Promise<PermissionState>;
  requestPermission?: (name: string) => Promise<PermissionState>;
};
```

<!-- end generated -->

### WebValue

The type a web implementation receives or returns in place of the type declared in a spec. Each native object takes the shape of its web class, with `Observed` properties as plain values and no events. This also applies to native objects inside arrays, records, and Promises.

<!-- generated: native-WebValue -->

```ts
export type WebValue<Value> = Value extends NativeObject
  ? {
      [
        Key in keyof Value as Key extends "on"
          ? never
          : Value[Key] extends Event<never, unknown>
            ? never
            : Key
      ]: Value[Key] extends Observed<infer Inner> ? Inner : Value[Key];
    }
  : Value extends
        | Date
        | URL
        | Blob
        | ArrayBuffer
        | ArrayBufferView
        | AbortSignal
        | ReadableStream<unknown>
    ? Value
    : Value extends Array<infer Item>
      ? Array<WebValue<Item>>
      : Value extends Promise<infer Item>
        ? Promise<WebValue<Item>>
        : Value extends (...args: never) => unknown
          ? Value
          : Value extends object
            ? {
                [Key in keyof Value]: WebValue<Value[Key]>;
              }
            : Value;
```

<!-- end generated -->
