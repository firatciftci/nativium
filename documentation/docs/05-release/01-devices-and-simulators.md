---
title: Devices and simulators
---

`nativium dev` starts one Vite dev server, and any number of devices can run your app from it. Every save updates all of them:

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

## Pick a simulator or an emulator

Pick one of several running devices with `--on`, or repeat the flag to use more than one:

```sh
pnpm nativium dev --on "iPhone 17" --on emulator-5556
```

A simulator, which needs iOS 26 or later, is picked by the name or UDID that `xcrun simctl list devices` shows. If it isn't running, the command boots it.

An emulator, which needs Android 9 or later, has an AVD name or a serial that `adb devices` shows. Start it first, either in Android Studio or with `emulator -avd <name>`.

## Run on a phone

Name a phone with `--on` to install the dev app on it and open your app from the dev server:

```sh
pnpm nativium dev --on "Ada's iPhone"
pnpm nativium dev --on "Pixel 8"
```

An iPhone has to be paired with Xcode, over USB or Wi-Fi, and have Developer Mode turned on. The first run builds the dev app and signs it with your Apple development team, which can be the free personal team that Xcode makes when you sign in with your Apple ID. If your keychain has certificates for more than one team, pick one with `--team`. With a personal team, trust your certificate on the iPhone in Settings, under General and then VPN & Device Management. The iPhone loads your app over the local network, so it has to be on the same Wi-Fi as your computer. Allow local network access when the dev app asks for it.

An Android phone loads your app through the cable once you turn on USB debugging and `adb devices` lists the phone.

A phone gets the same hot updates as a simulator. The dev app stays on the phone and connects again whenever you open it, as long as the dev server is running.

## Connect without a cable

A phone that already has the dev app can connect over Wi-Fi:

```sh
pnpm nativium dev --lan
```

The command serves your app on the local network and prints a QR code. Scan it with the phone's camera to open the dev app on this dev server. Because the dev app remembers the server, it connects to the same one the next time you open it from its icon.

## Logs and errors

The terminal running `nativium dev` prints every `console` call from the app, with the device's name in brackets, so that you can tell several devices apart.

If the app throws an error that nothing catches, or a promise rejects and nothing handles it, the terminal prints the stack mapped back to your source files, along with the lines around the one that threw. The device also shows that error over the app. The overlay closes when you tap it, or when the next hot update arrives after you save a fix. A file that doesn't compile shows its error in the same overlay.

## List what's connected

```sh
pnpm nativium devices
```

Run this in a second terminal, from anywhere in your app's folder.
