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

This is a Vite project, so the address it prints shows an ordinary web app. Next, put the same app on a phone.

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

The first run on each platform takes about a minute, because the command builds and installs the Nativium dev app. After that, the dev app loads your code from the dev server. Every file you save updates the phone and the browser together.

To run everything at once, name both platforms:

```sh
pnpm nativium dev ios android
```

[Devices and simulators](devices-and-simulators) explains how to pick a device.

## Pick a template

To pick another one (the default template uses Svelte), use `--template`:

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
- Vite 8, from 8.4.4 on
- for iOS, a Mac with Xcode 27.3 or later
- for Android, the Android SDK and JDK 21

You don't need Rust or the Android NDK, since the native parts of Nativium come prebuilt.

To check them, run `pnpm nativium doctor` in your app, which lists what's missing and the command that fixes each problem.
