---
title: Getting started
---

Create an app and open it in a browser:

```sh
pnpm create nativium my-app
cd my-app
pnpm install
pnpm dev
```

Open the address Vite prints in your browser to see the app running as an ordinary web app. Next, run the same app on a phone.

## Run it on iOS

On a Mac with Xcode 27.3 or later, boot a simulator with iOS 26 or later, then run:

```sh
pnpm dev:ios
```

## Run it on Android

You need the Android SDK and JDK 21, on a Mac or on Windows. Start an emulator with Android 9 or later, then run:

```sh
pnpm dev:android
```

The first run on each platform takes about a minute because the command builds and installs the Nativium dev app. The dev app then loads your code from the dev server. Each time you save a file, the app updates on both the phone and the browser.

To run everything at once, specify both platforms:

```sh
pnpm nativium dev ios android
```

[Devices and simulators](devices-and-simulators) explains how to pick a device.

## Pick a template

The default template uses Svelte. To choose a different template, use `--template`:

```sh
pnpm create nativium my-app --template preact
```

- `svelte` for a [Svelte](svelte) app
- `sveltekit` for a [SvelteKit](sveltekit-on-native) app
- `preact` for a [Preact](other-frameworks) app

Add `--tailwind` for Tailwind CSS, or `--preflight` for only its CSS reset (Preflight), which evens out the browser's default styles. If your app uses Svelte or SvelteKit, `--ui` adds [native dialogs, sheets, and menus](native-components).

To start without a framework, see [other frameworks](other-frameworks#without-a-framework). If you already have a web app, see [adding to an existing app](adding-to-an-existing-app).

## Requirements

- Node.js 26 or later
- Vite 8, starting with 8.4.4
- for iOS, a Mac with Xcode 27.3 or later
- for Android, the Android SDK and JDK 21

To check the requirements, run `pnpm nativium doctor` in your app. It lists what's missing and the command to fix each problem.

You don't need Rust or the Android NDK because the native parts of Nativium come prebuilt.
