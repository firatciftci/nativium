---
title: Devices and simulators
---

`nativium dev` starts a single Vite dev server, and any number of devices can run your app from it. Every save updates all of them:

```sh
pnpm nativium dev ios android web
```

| Device     | What it is                                 |
| ---------- | ------------------------------------------ |
| `ios`      | the dev app on an iOS simulator            |
| `android`  | the dev app on an Android emulator         |
| `web`      | your web app in Chromium, without a window |
| `headless` | the core in Node, without a screen         |

`web` and `headless` are for [scripts](driving-a-device) and checks. To view the web app, open the dev server address in your browser.

The dev app runs only on simulators and emulators. To try your app on a phone, [build it for release](building-for-release).

## Pick a simulator or an emulator

Pick one of several running devices with `--on`, or repeat the flag to use more than one:

```sh
pnpm nativium dev --on "iPhone 17" --on emulator-5556
```

A simulator, which needs iOS 26 or later, has a name or a UDID that `xcrun simctl list devices` shows. If it isn't running, the command boots it.

An emulator, which needs Android 9 or later, has an AVD name or a serial that `adb devices` shows. Start it first, in Android Studio or with `emulator -avd <name>`.

## List what's connected

```sh
pnpm nativium devices
```

Run this in a second terminal, from anywhere in your app's folder.
