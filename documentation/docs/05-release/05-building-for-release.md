---
title: Building for release
---

`nativium build` makes the app that you test on a phone and upload to a store:

```sh
pnpm nativium build ios
pnpm nativium build android
```

The command bundles your code as Hermes bytecode, generates an Xcode or Gradle project in `.nativium/`, and builds it. The app runs without a dev server and can start offline.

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
- `id` identifies the app in the stores. You can't change it after the first release.
- `buildNumber` replaces the [build number](#build-numbers) that the build derives from the version.
- `icon` is a square PNG (1024 by 1024 pixels).
- `splash` sets the launch screen, which shows an image centered on a solid background color.
- `origin` is the [origin of the page](#the-page-origin).

## Build numbers

The stores tell uploads apart by the build number (`versionCode` on Android and `CFBundleVersion` on iOS). Google Play takes each number once, and App Store Connect takes it once per version. The build derives it from the version in `package.json`, so increase the version for each upload. For example, version `1.2.3` gets the build number `1002003`. The minor and patch versions go up to 999, so version `1.1.0` follows `1.0.999`.

Set the build number yourself in these cases:

- You upload more than one build of a version. Test versions such as `1.0.0-beta.1` and `1.0.0-beta.2` get the same number as `1.0.0`, so a store that has one of them rejects the others.
- You move an app that's already in a store to Nativium, and its last build number is higher than the one from the version.

```sh
pnpm nativium build android --build-number 412
```

Google Play only takes a number higher than the last one you uploaded, up to 2100000000. If the numbers you set are higher than the ones from your versions, keep setting them.

In CI, use a number that goes up with each run, and add an offset so that the first one is higher than your last upload. For example, after version `1.0.0` (build number `1000000`), a GitHub Actions workflow can add its run number to 1000000:

```yaml
- run: pnpm nativium build android --build-number $((1000000 + ${{ github.run_number }}))
```

This line works in Bash and PowerShell. Rerunning a workflow keeps its run number, so start a new run for each upload.

To keep the number in your project instead, set `app.buildNumber`. The flag overrides it.

On iOS, app extensions get the same build number as the app. App Store Connect takes only digits and periods in a version, so an iOS build of `1.0.0-beta.1` has the version `1.0.0`. The Android build keeps the full version. Native SDKs, such as crash reporters, see these versions too.

## The page origin

Like a page in a browser, an app has an origin, which is `https://localhost` unless you set `origin`.

- The app includes the files from your build and your public folder and serves them at that origin, even offline.
- Any other request to that origin goes to the network. If your code calls `fetch("/api/posts")`, set `origin` to the server that answers it.
- A server on another origin must allow requests from your app's origin through [CORS](network#the-app-has-an-origin).

## Build variants

To install a staging build alongside the production build, give it its own app ID.

Both `nativium build` and `nativium update` accept Vite's `--mode` flag. Your config can read the selected mode, which determines which `.env.[mode]` file supplies the values in `import.meta.env`:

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

Without `--mode`, a build uses `production` mode.

Nuxt doesn't use Vite modes. With Nuxt, `--mode` sets the environment name and applies the corresponding `$env` overrides from `nuxt.config`.

Build each variant's update with that variant's mode. Only apps with the same ID receive the update. If two modes build apps with the same ID, give each mode its own `updates.channel` so that neither gets the other's updates.

## The web app manifest

If your app has a web app manifest, the build reads it so the native app uses the same settings as your web app. The build looks for `manifest.webmanifest`, `manifest.json`, or `site.webmanifest` in `static/` or `public/`.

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

Shares reach the page the same way they do in Chrome on Android. A `GET` share target opens its `action` URL with the shared title and text in the query string. A `POST` share target sends a form with the shared title, text, and files to its `action`. Your service worker responds to the request, usually with a redirect.

When the app opens a file, the page at the file handler's `action` gets the file from `window.launchQueue` as a `FileSystemFileHandle`.

On iOS, the build adds a share extension for the share target and document types for the file handlers.

If the scope is an `https` URL, links to that scope open the app once your site allows it with an `apple-app-site-association` file and an `assetlinks.json` file. The app can then also use the site's passkeys.

If the manifest and the `app` option specify different values for the same setting, the build stops and names both files.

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

Sign the app with your own key. Without one, the build stops. If you don't have a key yet, make one outside your project, so you never commit it. On Windows, run the command in PowerShell:

```sh
keytool -genkeypair -keystore "$HOME/upload.jks" -alias upload -keyalg RSA -keysize 2048 -validity 10000
```

Name the key in your own Gradle settings, because each build regenerates the project. On Windows, write the path with forward slashes, such as `C:/Users/you/upload.jks`:

```properties
/// file: ~/.gradle/gradle.properties
nativiumKeystore=/Users/you/upload.jks
nativiumKeystorePassword=*****
nativiumKeyAlias=upload
nativiumKeyPassword=*****
```

To try the release app before you have a key, sign it with this computer's debug key:

```sh
pnpm nativium build android --debug-key
```

Google Play rejects an app signed with a debug key. An app signed with another key can't update it either, so uninstall it before you install the real one.

## Test the release app

Try the app on a phone before you upload it, because a release build removes code that it thinks is unused.

To use [`nativium drive`](driving-a-device) and [`nativium verify`](verifying-an-app) on a release app, build it with `--driver` and start it with the address of your dev server. The address includes your project's token, which `nativium dev` saves in `.nativium/private/token`:

```sh
pnpm nativium build ios --simulator --driver
xcrun simctl install booted dist/ios/simulator/Todos.app
xcrun simctl launch booted com.example.todos -nativiumServer "http://localhost:5173/?token=$(cat .nativium/private/token)"
```

```sh
pnpm nativium build android --debug-key --driver
adb install dist/android/Todos.apk
adb reverse tcp:5173 tcp:5173
adb shell am start -n com.example.todos/dev.nativium.NativiumActivity --es nativiumServer "http://localhost:5173/?token=$(cat .nativium/private/token)"
```

Don't upload a build made with `--driver`. The flag also allows unencrypted connections.

## Upload to the stores

`nativium submit` uploads the release build through the store's API, so you don't need Xcode, Transporter, or Play Console for each build.

```sh
pnpm nativium submit ios --key ~/keys/AuthKey_ABC123DEF4.p8 --issuer 69a6de70-0000-47e3-e053-5b8c7c11a4d1
pnpm nativium submit android --key ~/keys/play-service-account.json
```

On iOS, the app must already exist under Apps in App Store Connect. Under Users and Access > Integrations, create an App Store Connect API key with the App Manager role. Keep the file name App Store Connect gives you because it contains the key ID. You'll also need the issuer ID shown above the list of keys.

The command uploads the signed `.ipa` from `dist/ios/device` to App Store Connect and waits for Apple to process it. Once processing finishes, the build appears in TestFlight.

On Android, upload a new app through Play Console the first time to create the app. For subsequent uploads, use the JSON key of a Google Cloud service account. In Play Console, invite the service account under Users and permissions and give it permission to release to testing tracks.

The command uploads the `.aab` from `dist/android` to the internal testing track of Google Play. If the app has never been published, Google Play keeps the release as a draft. Roll it out in Play Console.

To upload a build from another location, pass the file path after the platform name: `nativium submit ios path/to/App.ipa --key ...`.

## Store privacy answers

For each release build, `nativium build` drafts answers about the data your app collects and writes them to `privacy.md` in `dist/ios` or `dist/android`. Apple asks for this information in the App Privacy section of App Store Connect, and Google asks for it in the Data safety form in Play Console.

The draft is based on the web APIs your code calls. For each API that reads personal data, such as `navigator.geolocation` or `getUserMedia()`, it lists the store's data types and the lines of code that call the API. The stores only ask about data that leaves the device, so keep only the data types your app sends to a server. Answer the rest of the form yourself.

On iOS, the app's `Info.plist` sets `ITSAppUsesNonExemptEncryption` to `false`, so App Store Connect doesn't ask about export compliance for each build. HTTPS and the Web Crypto API are exempt. If your app uses other encryption, set the key to `true` in `ios.info`.

## Open-source licenses

The build writes `licenses.json` next to your app's other files. It lists the npm packages in your bundle, which Vite's [`build.license`](https://vite.dev/config/build-options#build-license) collects.

On iOS and Android, the file also lists the native code the app links to: Nativium itself, Hermes, the engine's Rust crates (such as Taffy and Wasmtime), the JavaScript behind `Intl` and other web APIs, and the video and audio codecs used for recording and playback. It also lists the iOS app's Swift packages (such as Nuke) or the Android app's Maven libraries.

For Maven libraries, each entry includes the license name and URL from the library's POM file instead of the full license text, as Google's `oss-licenses-plugin` does.

Each entry follows Vite's license metadata format:

```json
{
  "name": "taffy",
  "version": "0.16.1",
  "identifier": "MIT",
  "text": "MIT License\n\nCopyright (c) 2018 Visly Inc. ..."
}
```

Most of these licenses require you to give people their text along with your app, and writing the file doesn't do that by itself. Add a screen that shows it, such as a **Licenses** link in your app's settings. The app serves the file at its origin, so the same code works on every platform:

```ts
const response = await fetch(`${import.meta.env.BASE_URL}licenses.json`);
const licenses = await response.json();
document.querySelector("pre")!.textContent = licenses
  .map(({ name, version, text }) => `${name} ${version}\n\n${text}`)
  .join("\n\n");
```

Keep each entry's full text. For libraries under the MPL-2.0, it starts with the link to their source code that the license requires.

To name the file differently on the web, set `build.license` in your Vite config. Native builds always write `licenses.json`, which dev servers don't serve.

## Stack traces

A release app runs Hermes bytecode, so `error.stack` gives each frame a bytecode address instead of a source line and column:

```
Error: empty name
    at check (address at main.js:1:4821)
```

The build writes a source map beside each bytecode file in `dist/native`: `main.hbc.map` for `main.js` and one map for each chunk in `__nativium/chunks`.

Use `nativium symbolicate` to convert bytecode addresses in a stack trace to source locations. Pass it a file containing the stack trace or pipe the trace in:

```sh
pnpm nativium symbolicate stack.txt
```

```
Error: empty name
    at check (src/lib/check.ts:4:31)
```

Keep `dist/native` for every build you release. Only the source maps from that build match its bytecode addresses.

To read stack traces in an error service, upload the maps with the service's own tool when you release. Match each map to the script name shown in the stack frames: upload `main.hbc.map` for `main.js` and each chunk's map for that chunk's URL. In every frame, the line is 1 and the column is the bytecode address.

The maps aren't part of the app. Don't publish them, because they contain your source files, including server code that the build removed from a page, such as `getServerSideProps` in Next.js.

## Over-the-air updates

An update replaces the app's code, styles, and files without a new store release. Set the URL that serves updates and the public keys for verifying their signatures:

```ts
/// file: vite.config.ts
nativium({
  app: {
    updates: {
      url: "https://updates.example.com/todos/",
      publicKeys: [
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE...",
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAF...",
      ],
    },
  },
});
```

Make each key pair with OpenSSL and keep the private keys out of your repository. The second command prints the public key:

```sh
openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out update-key.pem
openssl ec -in update-key.pem -pubout -outform der | openssl base64 -A
```

Sign with the first key, and store the second one somewhere offline. If the first key is lost or stolen, sign the next update with the second. Once a phone installs that update, it never accepts the first key again. Put a new spare key at the end of the list in your next store release. An app only knows the keys it was built with, so list two before your first release.

To publish an update, build it and upload the contents of `dist/update` to the URL. Each platform gets its own build and its own signed manifest, `ios.json` or `android.json`; add `ios` or `android` to the command to build only one. Upload the `files` folder before the manifests so that all the files are available when a phone reads one.

```sh
pnpm nativium update --key update-key.pem
```

In the app, `updates.update()` fetches the manifest and checks its signature. If an update is available, it downloads the changed files and resolves with the new version. Otherwise, it resolves with `null`. Like a waiting service worker, the new version takes over on the next launch.

```ts
import { updates } from "@nativium/core/native";

await updates.update();
```

- `updates.active` describes the running version, and `updates.waiting` describes the version waiting for the next launch. Both give the version's `id` and `created` time.
- `update()` rejects, and the app keeps the version it has, when the update has a bad signature, belongs to another app, platform, or channel, needs something this build lacks, or has a file with the wrong size or hash.
- An update can use only the native modules, API families, permissions, and Nativium version that the store release was built with. The error names what's missing. To add one, publish a new store release. The `name` in your `package.json` is part of the names of your own native modules, so renaming the app counts as a change too.
- A file can have at most 256 MiB, and an update at most 1 GiB.

### Going back

If a new version crashes before its first frame, the next launch goes back to the version before it. The app also goes back after three launches in a row that end within 10 seconds of the first frame without going to the background, or that the user leaves before the first frame. It goes to the version before, and then to the one from the store.

The app never installs a version it went back from. Data that version stored stays, so the older code must be able to read it.

To withdraw an update yourself, publish the older code again. Each build gets a higher number than the last, and phones install only higher numbers, so nobody can send your users an old update. The number is the build's time in Unix seconds. `nativium update` stops if this computer's clock is more than a day ahead of the update server's or if the number isn't above the last one published for the platform; `--sequence` sets the number yourself.

### Channels and store releases

A store release replaces the updates that were published before it. To keep updating two store releases, or to test updates before everyone gets them, build each with its own `updates.url` and `updates.channel`. A phone refuses an update for another channel, even with the right signature.

### What signing doesn't cover

Updates don't expire. Someone who controls the update server can't change an update or bring back an old one, but can keep new ones from reaching phones. A store release always gets through.

Both stores allow updates to interpreted code. Apple requires that they don't change the app's primary purpose, and Google Play requires that they follow its policies like the app itself.

On the web, `updates.supported` is `false` (a service worker does this job).

## Native settings

The build detects which web APIs your code uses and adds what they require, such as permissions. For other settings, use the `native` option:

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

Use `permissions` to explain why your app needs each permission. iOS shows the explanation when it asks the user for permission. If an explanation is missing, the build fails and tells you where your code needs it. To supply explanations in several languages, pass an object such as `{ en: "…", fr: "…" }`.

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
| `namespace`          | the Kotlin package of the native code in `android`, required if there is any                                |
| `dependencies`       | Gradle dependencies                                                                                         |
| `plugins`            | Gradle plugins (`id` and `version`)                                                                         |
| `proguard`           | rule files for R8                                                                                           |
| `resources`          | resource folders                                                                                            |
| `blockedPermissions` | permissions to remove, even if a library adds them                                                          |
| `backupExclusions`   | files that a library keeps out of backups, such as `{ domain: "sharedpref", path: "sdk.xml" }`              |
| `googleServices`     | the path to the `google-services.json` file of your Firebase project, which push needs on Android           |

A package sets the same keys in the `nativium` field of its `package.json`. In a package with [native modules](native-modules#publish-it) or views, `settings`, `dependencies`, and `plugins` apply to the package's own code. All other keys apply to the whole app.

The first iOS build of an app with Swift packages writes the versions it used to `Package.resolved` in the app's folder. Commit this file: later builds use the versions it lists. To move a package to a newer version that `from` allows, delete its entry (or the whole file) and build again. A build that changes the file prints which versions changed.

If the build can't detect that your code uses an API, list the API in `capabilities.include`. To make other changes to the generated projects, use [`hooks`](nativium-vite).
