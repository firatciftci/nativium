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

## Build variants

To install a staging build next to the production one, give it its own app ID. `nativium build` and `nativium update` take Vite's `--mode`, a mode your config can read, which picks the `.env.[mode]` file that sets `import.meta.env`:

```ts
/// file: vite.config.ts
export default defineConfig(({ mode }) => ({
  plugins: [
    nativium({
      app:
        mode === "staging"
          ? {
              name: "Todos Staging",
              id: "com.example.todos.staging",
              icon: "./icon-staging.png",
            }
          : { name: "Todos", id: "com.example.todos", icon: "./icon.png" },
    }),
  ],
}));
```

```sh
pnpm nativium build ios --mode staging
```

Without `--mode`, a build uses the `production` mode. Nuxt doesn't use Vite modes, so with Nuxt, `--mode` sets the environment name, which applies the `$env` overrides of `nuxt.config`. Because an update goes only to apps with the same ID, build each variant's update with its own mode.

## The web app manifest

If your app has a web app manifest (`manifest.webmanifest`, `manifest.json`, or `site.webmanifest` in `static/` or `public/`), the build reads it, so the app on a phone gets the config your web app already uses.

| Manifest member                  | On a phone                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `short_name` or `name`           | the name under the icon                                                                                |
| `icons`                          | the app icon (the largest PNG or JPEG) and, on Android, the adaptive icon (the largest `maskable` one) |
| `background_color`               | the color of the launch screen                                                                         |
| `theme_color`                    | the primary color on Android                                                                           |
| `start_url`                      | the page the app opens at                                                                              |
| `scope`                          | the pages that open in the app instead of the browser                                                  |
| `display` and `display_override` | with `fullscreen`, the app hides the system bars                                                       |
| `orientation`                    | the orientations the app supports                                                                      |
| `shortcuts`                      | the quick actions you get when you press and hold the app icon                                         |
| `protocol_handlers`              | URL schemes that open the app at the handler's URL                                                     |
| `share_target`                   | the app's entry in the share sheet, and the page that receives what people share                       |
| `file_handlers`                  | the file types the app opens, and the page that opens them                                             |
| `launch_handler`                 | with `focus-existing`, a share or a file reaches the open page instead of loading a new one            |

Shares reach the page the same way they do in Chrome on Android. A `GET` share target opens its `action` URL with the shared title and text in the query. A `POST` share target sends a form with the shared title, text, and files to its `action`, which your service worker answers, usually with a redirect. When the app opens a file, the page at the file handler's `action` gets it from `window.launchQueue` as a `FileSystemFileHandle`. On iOS, the build adds a share extension for the share target and document types for the file handlers.

When the scope is an `https` URL, links to it open the app once your site allows it with an `apple-app-site-association` file and an `assetlinks.json` file. The app can also use the site's passkeys, under that same condition. If the manifest and the `app` option set the same thing to different values, the build stops and names both files.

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

## Upload to the stores

`nativium submit` uploads the release build to the store through the store's own API, so you don't need Xcode, Transporter, or Play Console for each build.

```sh
pnpm nativium submit ios --key ~/keys/AuthKey_ABC123DEF4.p8 --issuer 69a6de70-0000-47e3-e053-5b8c7c11a4d1
pnpm nativium submit android --key ~/keys/play-service-account.json
```

On iOS, it uploads the signed `.ipa` from `dist/ios/device` to App Store Connect and waits while Apple processes it. Once processing finishes, the build shows up in TestFlight. You need an App Store Connect API key with the App Manager role, which you create under Users and Access > Integrations. Keep the file name that App Store Connect gives it, since the name carries the key ID. You also need the issuer ID, which is shown above the list of keys. The app must already exist under Apps in App Store Connect.

On Android, it uploads the `.aab` from `dist/android` to the internal testing track of Google Play. The key is the JSON key of a Google Cloud service account that you invite to Play Console under Users and permissions, with permission to release to testing tracks. The first upload of a new app still goes through Play Console, which creates the app. If the app has never been published, Google Play keeps the release as a draft that you roll out in Play Console.

To upload a build from somewhere else, name its file after the platform: `nativium submit ios path/to/App.ipa --key ...`.

## Store privacy answers

Apple asks what data your app collects in the App Privacy section of App Store Connect, and Google asks the same question in the Data safety form of Play Console. For each release build, `nativium build` writes a draft of those answers (`privacy.md` in `dist/ios` or `dist/android`) from the web APIs that your app's code calls. For each API that reads personal data, such as `navigator.geolocation` or `getUserMedia()`, the draft lists the store's data types and the lines that call it. Because the stores only ask about data that leaves the device, keep the data types that your app sends to a server and answer the rest of the form yourself.

On iOS, the app's `Info.plist` sets `ITSAppUsesNonExemptEncryption` to `false`, so App Store Connect doesn't ask about export compliance for each build. HTTPS and the Web Crypto API are exempt. If your app uses other encryption, set the key to `true` in `ios.info`.

## Open-source licenses

The build writes `licenses.json` next to your app's other files. It lists the npm packages in your bundle, which Vite's [`build.license`](https://vite.dev/config/build-options#build-license) collects. On iOS and Android, it also lists the native code the app links: Nativium itself, Hermes, the Rust crates of the engine (such as Taffy and Wasmtime), the video and audio codecs that recording and playback use, the Swift packages of the iOS app (such as Nuke), and the Maven libraries of the Android app. For a Maven library, the entry holds the license name and URL from the library's POM file instead of the full text, as Google's `oss-licenses-plugin` does. Each entry has the shape of Vite's license metadata:

```json
{
  "name": "taffy",
  "version": "0.16.1",
  "identifier": "MIT",
  "text": "MIT License\n\nCopyright (c) 2018 Visly Inc. ..."
}
```

The app serves the file at its origin, so one piece of code shows the licenses on every platform:

```ts
const response = await fetch(`${import.meta.env.BASE_URL}licenses.json`);
const licenses = await response.json();
```

To name the file differently on the web, set `build.license` in your Vite config. Native builds always write `licenses.json`, which dev servers don't serve.

## Stack traces

A release app runs Hermes bytecode, so `error.stack` gives each frame a bytecode address instead of a source line and column:

```
Error: empty name
    at check (address at main.js:1:4821)
```

The build writes a source map beside each bytecode file in `dist/native`, with `main.hbc.map` for `main.js` and one map for each chunk in `__nativium/chunks`. Use `nativium symbolicate` to map a stack back to your source with these maps. Give it a file that holds the stack, or pipe the stack in:

```sh
pnpm nativium symbolicate stack.txt
```

```
Error: empty name
    at check (src/lib/check.ts:4:31)
```

Keep `dist/native` for every build you release, because only the maps from the build that made the app fit its addresses.

To read these stacks in an error service, upload the maps with the service's own tool when you release. Upload each map under the name of the script that the frames show: `main.hbc.map` as the map of `main.js`, and a chunk's map as the map of the chunk's URL. In every frame the line is 1 and the column is the address.

## Over-the-air updates

An update replaces the app's code, styles, and files without a new store release. Set the URL that serves updates and the public key that signs them:

```ts
/// file: vite.config.ts
nativium({
  app: {
    updates: {
      url: "https://updates.example.com/todos/",
      publicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE...",
    },
  },
});
```

Make the key pair with OpenSSL and keep the private key out of your repository. The second command prints the public key:

```sh
openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out update-key.pem
openssl ec -in update-key.pem -pubout -outform der | openssl base64 -A
```

To publish an update, build it and upload the contents of `dist/update` to the URL. Upload the `files` folder before `manifest.json` and `manifest.sig`, so that a phone never reads a manifest whose files aren't there yet.

```sh
pnpm nativium update --key update-key.pem
```

In the app, `updates.update()` fetches the manifest, checks its signature, downloads the files that changed, and resolves with the new version, or with `null` when there is none. Like a waiting service worker, the new version takes over on the next launch.

```ts
import { updates } from "@nativium/core/native";

await updates.update();
```

- `updates.active` and `updates.waiting` give the `id` and `created` time of the running version and of the one that waits for the next launch.
- If the new version fails before it draws its first frame, the next launch goes back to the version before it.
- The build records the native modules the app was built with. An update that needs different native code is refused, and that change needs a store release.
- A store release replaces any update that was published before it.
- On the web, `updates.supported` is `false` (a service worker does this job).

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

| Key               | What it sets                                                                                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `info`            | keys of `Info.plist`                                                                                                                                       |
| `entitlements`    | entitlements                                                                                                                                               |
| `privacy`         | the privacy manifest                                                                                                                                       |
| `packages`        | Swift packages (`url`, `from` or `exact`, and `products`)                                                                                                  |
| `frameworks`      | system frameworks                                                                                                                                          |
| `resources`       | files and folders to copy into the app                                                                                                                     |
| `settings`        | Xcode build settings                                                                                                                                       |
| `backgroundModes` | what the app may do in the background, such as `audio`                                                                                                     |
| `urlSchemes`      | URL schemes that open the app                                                                                                                              |
| `extensions`      | app extensions, each with a `kind` and a `sources` folder, in one App Group with the app (see [`extensionStorage`](nativium-core-native#extensionstorage)) |
| `purposes`        | the `Info.plist` key of each permission that a [native module](native-modules#permissions) declares                                                        |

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
| `googleServices`     | the path to the `google-services.json` file of your Firebase project, which push needs on Android           |

A package sets the same keys in the `nativium` field of its `package.json`.

If your code reaches an API in a way the build can't see, name the API in `capabilities.include`. To change anything else in the generated projects, use [`hooks`](nativium-vite).
