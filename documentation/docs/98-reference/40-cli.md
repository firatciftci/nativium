---
title: Command line interface
---

Run the `nativium` command from your app's directory. `nativium dev` starts the Vite dev server and connects the devices you ask for. The other commands talk to that server, so they work while it's running:

```sh
pnpm nativium dev ios
```

<!-- generated: cli -->

## nativium dev

Starts the Vite dev server for the app in the current directory and connects a device on each platform you name (`ios`, `android`, `web`, or `headless`). For `ios` and `android`, it launches the dev app on the running simulator or emulator. To install and launch the dev app on a phone, name the phone with `--on`: an iPhone paired with Xcode over USB or Wi-Fi, or an Android phone that `adb devices` lists. With `--port`, the server listens on that port. If another process already listens there, `dev` names that process and exits instead of picking another port. When the process that started `dev` exits, the dev server stops too.

```sh
nativium dev [platforms...]
```

Options:

- `--on <device>`: Picks one device by its simulator name or UDID, its emulator AVD name or `adb` serial, or, for a phone, its name, UDID, model, or `adb` serial. `dev` launches the dev app on that device, while `drive` and `verify` run against it. Repeat it in `dev` to pick one device per platform, or in `verify` to check several. `drive` and `verify` also accept a platform (`ios`, `android`, `web`, or `headless`) in place of a device.
- `--port <port>`: Uses the dev server on this port instead of the one recorded in `.nativium/dev.json`.
- `--team <id>`: Signs the iOS build with this Apple development team and exports an `.ipa` for App Store Connect. Without it, a device build is an unsigned `.app`. In `dev`, it signs the dev app for the iPhone you name with `--on`. Without it, `dev` takes `DEVELOPMENT_TEAM` from `native.ios.settings`, or else the only team with an Apple Development certificate in your keychain.
- `--lan`: Serves the app on the local network and prints a QR code. When you scan the code with the camera of a phone that has the dev app, the dev app connects to this dev server over Wi-Fi instead of a cable.

## nativium smoke

Starts the dev server for the app in the current directory, waits until every device you name has loaded the app, runs the checks of `nativium verify` on each one, and then stops. If the app doesn't load, logs an error, or fails a check, it exits with an error. If you name neither a platform nor `--on`, it checks the app on the headless host.

```sh
nativium smoke [platforms...]
```

Options:

- `--on <device>`: Picks one device by its simulator name or UDID, its emulator AVD name or `adb` serial, or, for a phone, its name, UDID, model, or `adb` serial. `dev` launches the dev app on that device, while `drive` and `verify` run against it. Repeat it in `dev` to pick one device per platform, or in `verify` to check several. `drive` and `verify` also accept a platform (`ios`, `android`, `web`, or `headless`) in place of a device.
- `--port <port>`: Uses the dev server on this port instead of the one recorded in `.nativium/dev.json`.
- `--team <id>`: Signs the iOS build with this Apple development team and exports an `.ipa` for App Store Connect. Without it, a device build is an unsigned `.app`. In `dev`, it signs the dev app for the iPhone you name with `--on`. Without it, `dev` takes `DEVELOPMENT_TEAM` from `native.ios.settings`, or else the only team with an Apple Development certificate in your keychain.
- `--lan`: Serves the app on the local network and prints a QR code. When you scan the code with the camera of a phone that has the dev app, the dev app connects to this dev server over Wi-Fi instead of a cable.

## nativium devices

Lists the devices connected to the running dev server.

```sh
nativium devices
```

Options:

- `--port <port>`: Uses the dev server on this port instead of the one recorded in `.nativium/dev.json`.

## nativium doctor

Checks that this computer can build and run Nativium apps: Node.js, Xcode, the iOS simulator runtime, a JDK, the Android SDK and NDK, adb, and running devices. For each problem, it prints the fix and exits with an error if a check fails. Name `ios` or `android` to check one platform.

```sh
nativium doctor [ios] [android]
```

Options:

- `--json`: Prints the result as JSON, for scripts and agents.

## nativium ps

Lists the dev servers running for the app in the current directory. For each server it shows the URL, the process ID, and the start time, along with the devices connected to it.

```sh
nativium ps
```

Options:

- `--json`: Prints the result as JSON, for scripts and agents.

## nativium events

Prints what happens on the running dev server until it stops: devices connecting and disconnecting, console output and errors with source-mapped stacks, and hot updates. With `--json`, it prints one JSON object per line.

```sh
nativium events
```

Options:

- `--json`: Prints the result as JSON, for scripts and agents.
- `--port <port>`: Uses the dev server on this port instead of the one recorded in `.nativium/dev.json`.

## nativium drive

Runs one driver operation on a connected device and prints the result.

```sh
nativium drive <op> [args...]
```

Options:

- `--on <device>`: Picks one device by its simulator name or UDID, its emulator AVD name or `adb` serial, or, for a phone, its name, UDID, model, or `adb` serial. `dev` launches the dev app on that device, while `drive` and `verify` run against it. Repeat it in `dev` to pick one device per platform, or in `verify` to check several. `drive` and `verify` also accept a platform (`ios`, `android`, `web`, or `headless`) in place of a device.
- `--out <file>`: Writes the screenshot to this file, which defaults to `screenshot.png`.
- `--port <port>`: Uses the dev server on this port instead of the one recorded in `.nativium/dev.json`.

## nativium build

Builds a release app from the app in the current directory, with its code compiled to Hermes bytecode: an `.app` or `.ipa` in `dist/ios`, or an `.apk` and an `.aab` in `dist/android`.

```sh
nativium build <ios|android>
```

Options:

- `--simulator`: Builds for the iOS simulator instead of a device.
- `--team <id>`: Signs the iOS build with this Apple development team and exports an `.ipa` for App Store Connect. Without it, a device build is an unsigned `.app`. In `dev`, it signs the dev app for the iPhone you name with `--on`. Without it, `dev` takes `DEVELOPMENT_TEAM` from `native.ios.settings`, or else the only team with an Apple Development certificate in your keychain.
- `--debug-key`: Signs the Android build with this computer's debug key, so you can try the release app before you have your own key. Google Play rejects such a build. Without the flag, the build needs the key that the `nativiumKeystore` Gradle property names.
- `--build-number <number>`: Gives the app this build number (`versionCode` on Android, `CFBundleVersion` on iOS) instead of `app.buildNumber` or the number derived from the version. Use it in CI, where each upload needs a higher number than the last.
- `--driver`: Includes the driver so that `nativium drive` can test the release app. While `nativium dev` runs, launch the app with `-nativiumServer <url>` on iOS or `--es nativiumServer <url>` on Android. The URL is the dev server's address followed by `?token=` and the contents of `.nativium/private/token`.
- `--mode <mode>`: Builds the app in this Vite mode instead of `production`, which picks the `.env.[mode]` file and what a config function sees as `mode` (with Nuxt, it sets the environment name).
- `--sequence <number>`: Numbers the app's bundle or the update with this instead of the time of the build in Unix seconds. An app installs only updates with a higher number than what it has, so use it when the build says that this computer's clock or the last published update is ahead.

## nativium update

Builds an over-the-air update from the app in the current directory, signed with the key you pass, and writes it to `dist/update`, which you upload to the URL in `updates.url`. It builds for iOS and Android, or only for the one you name. It asks that server for each platform's last published update and the time, and stops if the new update's number is too low or more than a day ahead. An app refuses an update that needs native code it doesn't have.

```sh
nativium update [ios|android]
```

Options:

- `--key <file>`: `update` signs the update with the ECDSA P-256 private key in this PEM file, whose public key must be in `updates.publicKeys`. `submit ios` takes the App Store Connect API key file (`AuthKey_<key ID>.p8`). For Google Play, `submit android` takes the JSON key of a Google Cloud service account, which needs access to the app in Play Console.
- `--mode <mode>`: Builds the app in this Vite mode instead of `production`, which picks the `.env.[mode]` file and what a config function sees as `mode` (with Nuxt, it sets the environment name).
- `--sequence <number>`: Numbers the app's bundle or the update with this instead of the time of the build in Unix seconds. An app installs only updates with a higher number than what it has, so use it when the build says that this computer's clock or the last published update is ahead.

## nativium submit

Uploads a release build to the store: the signed `.ipa` in `dist/ios/device` to App Store Connect, where it shows in TestFlight once Apple processes it, or the `.aab` in `dist/android` to the internal testing track of Google Play. Name a file to upload another build.

```sh
nativium submit <ios|android> [file]
```

Options:

- `--key <file>`: `update` signs the update with the ECDSA P-256 private key in this PEM file, whose public key must be in `updates.publicKeys`. `submit ios` takes the App Store Connect API key file (`AuthKey_<key ID>.p8`). For Google Play, `submit android` takes the JSON key of a Google Cloud service account, which needs access to the app in Play Console.
- `--issuer <id>`: The issuer ID of your App Store Connect API keys (shown above the list of keys in App Store Connect).

## nativium create

Creates a new app in the directory, which must be empty or missing. `nativium create module <directory>` creates a package with a native module instead (a spec, Swift, Kotlin, and web versions of the module, a fake, and a test). `pnpm create nativium` runs the same command.

```sh
nativium create <directory>
```

Options:

- `--template <svelte|sveltekit|preact|react-router|tanstack-start|next|nuxt|astro>`: Picks the framework of the app (default: `svelte`).
- `--tailwind`: Adds Tailwind CSS.
- `--preflight`: Adds only Preflight (the CSS reset of Tailwind CSS) without its utility classes. `--tailwind` already includes it.
- `--ui`: Adds `@nativium/ui`, whose custom elements (dialogs, sheets, menus, and more) use native controls on iOS and Android.

## nativium symbolicate

Maps a stack trace from a release app back to your source files and prints it. It reads the stack from the file or from standard input and maps it with the source maps that `nativium build` wrote to `dist/native`.

```sh
nativium symbolicate [file]
```

## nativium verify

Checks every connected device in light mode, dark mode, and at the largest text size, and exits with an error if it finds problems.

```sh
nativium verify
```

Options:

- `--on <device>`: Picks one device by its simulator name or UDID, its emulator AVD name or `adb` serial, or, for a phone, its name, UDID, model, or `adb` serial. `dev` launches the dev app on that device, while `drive` and `verify` run against it. Repeat it in `dev` to pick one device per platform, or in `verify` to check several. `drive` and `verify` also accept a platform (`ios`, `android`, `web`, or `headless`) in place of a device.
- `--port <port>`: Uses the dev server on this port instead of the one recorded in `.nativium/dev.json`.

<!-- end generated -->
