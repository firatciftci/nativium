---
title: Building for release
---

`nativium build` makes the app that you test on a phone and upload to a store:

```sh
pnpm nativium build ios
pnpm nativium build android
```

It bundles your code as Hermes bytecode, generates an Xcode or a Gradle project in `.nativium/`, and builds it. The app runs without a dev server and starts without a network.

## The app option

```ts
/// file: vite.config.ts
nativium({
  app: {
    name: "Todos",
    id: "com.example.todos",
    icon: "./icon.png",
    splash: { image: "./splash.png", background: "#0e1a17" },
    origin: "https://todos.example.com",
  },
});
```

- `name` goes under the icon. If you leave it out, the app uses the `name` in `package.json`.
- After the first release, you can't change `id`, which identifies the app in the stores.
- `icon` is a square PNG (1024 by 1024 pixels).
- `splash` is the launch screen, which shows an image in the center of a color.
- `origin` is the [origin of the page](#the-page-origin).

The version comes from `package.json`. Version `1.2.3` gets the build number `1002003`, and the stores refuse any build number they have already seen, so raise the version for each upload.

## The page origin

Like a page in a browser, an app has an origin, which is `https://localhost` unless you set `origin`.

- The files in your build and your public folder are in the app. The app serves them at that origin, offline.
- Any other request to that origin goes to the network. If your code calls `fetch("/api/posts")`, set `origin` to the server that answers it.
- A server on another origin has to allow yours with [CORS](network#the-app-has-an-origin).

## iOS

| Command                                | Makes                                                      |
| -------------------------------------- | ---------------------------------------------------------- |
| `nativium build ios --simulator`       | an app for the simulator in `dist/ios/simulator`           |
| `nativium build ios`                   | an unsigned app for phones in `dist/ios/device`            |
| `nativium build ios --team ABCDE12345` | a signed `.ipa` for App Store Connect in `dist/ios/device` |

Your team ID is in your Apple developer account, and Xcode creates the certificates and profiles it needs.

> [!NOTE]
> The export with `--team` hasn't been tested yet.

## Android

The build puts an `.apk` and an `.aab` in `dist/android`. Install the `.apk` on a phone with `adb install`, then upload the `.aab` to Google Play.

Google Play needs an app that you signed with your own key. Put the key in your own Gradle settings, since each build writes the project again:

```properties
/// file: ~/.gradle/gradle.properties
nativiumKeystore=/Users/you/keys/upload.jks
nativiumKeystorePassword=*****
nativiumKeyAlias=upload
nativiumKeyPassword=*****
```

## Test the release app

Try the app on a phone before you upload it, because a release build removes code that it thinks is unused.

To use [`nativium drive`](driving-a-device) and [`nativium verify`](verifying-an-app) on a release app, build it with `--driver` and start it with the address of your dev server:

```sh
pnpm nativium build ios --simulator --driver
xcrun simctl install booted dist/ios/simulator/Todos.app
xcrun simctl launch booted com.example.todos -nativiumServer http://localhost:5173/
```

```sh
pnpm nativium build android --driver
adb install dist/android/Todos.apk
adb reverse tcp:5173 tcp:5173
adb shell am start -n com.example.todos/dev.nativium.NativiumActivity --es nativiumServer http://localhost:5173/
```

Don't upload a build with `--driver`, because it also allows connections without encryption.

## Native settings

The build knows which web APIs your code uses and adds what each of them needs, such as a permission. For anything else, use the `native` option:

```ts
nativium({
  permissions: { geolocation: "Show stores near you" },
  native: {
    ios: {
      info: { ITSAppUsesNonExemptEncryption: false },
      urlSchemes: ["todos"],
    },
    android: {
      dependencies: ["com.example:sdk:4.2.0"],
      manifest: { metaData: { "com.example.sdk.key": "public-key" } },
    },
  },
});
```

`permissions` holds the reasons that iOS shows when it asks the user. If a reason is missing, the build fails and tells you where your code needs it. For several languages, pass an object such as `{ en: "…", fr: "…" }`.

The keys for iOS:

| Key               | What it sets                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| `info`            | keys of `Info.plist`                                                                                |
| `entitlements`    | entitlements                                                                                        |
| `privacy`         | the privacy manifest                                                                                |
| `packages`        | Swift packages (`url`, `from` or `exact`, and `products`)                                           |
| `frameworks`      | system frameworks                                                                                   |
| `resources`       | files and folders to copy into the app                                                              |
| `settings`        | Xcode build settings                                                                                |
| `backgroundModes` | what the app may do in the background, such as `audio`                                              |
| `urlSchemes`      | URL schemes that open the app                                                                       |
| `extensions`      | app extensions, each with a `kind` and a `sources` folder                                           |
| `purposes`        | the `Info.plist` key of each permission that a [native module](native-modules#permissions) declares |

The keys for Android:

| Key                  | What it sets                                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------------------------- |
| `manifest`           | `permissions`, `features`, `queries`, `metaData`, `intentFilters`, `services`, `receivers`, and `providers` |
| `dependencies`       | Gradle dependencies                                                                                         |
| `plugins`            | Gradle plugins (`id` and `version`)                                                                         |
| `compose`            | the Compose compiler                                                                                        |
| `proguard`           | rule files for R8                                                                                           |
| `resources`          | resource folders                                                                                            |
| `blockedPermissions` | permissions to remove, even if a library adds them                                                          |

A package sets the same keys in the `nativium` field of its `package.json`.

If your code reaches an API in a way the build can't see, name the API in `capabilities.include`. To change anything else in the generated projects, use [`hooks`](nativium-vite).
