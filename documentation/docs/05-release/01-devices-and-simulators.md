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

Choose a simulator with iOS 26 or later. Use its name or UDID from `xcrun simctl list devices`. The command that selects the simulator also boots it if it isn't running.

For Android, start an emulator with Android 9 or later in Android Studio or with `emulator -avd <name>`. Then select it by its AVD name or the serial shown by `adb devices`.

## Run on a phone

Name a phone with `--on` to install the dev app on it and open your app from the dev server:

```sh
pnpm nativium dev --on "Ada's iPhone"
pnpm nativium dev --on "Pixel 8"
```

Pair your iPhone with Xcode over USB or Wi-Fi and turn on Developer Mode. The iPhone loads your app over the local network, so connect it to the same Wi-Fi as your computer.

The first run builds the dev app and signs it with your Apple development team. You can use the free personal team that Xcode creates when you sign in with your Apple ID. If your keychain has certificates for more than one team, select one with `--team`.

If you use a personal team, trust your certificate on the iPhone under Settings > General > VPN & Device Management. Allow local network access when the dev app asks for it.

On an Android phone, turn on USB debugging and check that `adb devices` lists the phone. The phone loads your app through the cable.

A phone gets the same hot updates as a simulator. The dev app stays on the phone and reconnects whenever you open it, as long as the dev server is running.

## Connect without a cable

A phone that already has the dev app can connect over Wi-Fi:

```sh
pnpm nativium dev --lan
```

The command serves your app on the local network and prints a QR code. Scan the code with the phone's camera to open the dev app. The first time, the dev app shows the server's address and asks before it connects. Tap **Connect** if it's the address that `nativium dev` printed. The dev app remembers the server and reconnects to it the next time you open the app from its icon.

With `--lan`, any browser on the network can open the web version of your app. Controlling the app on a device takes a token that belongs to your project, and `nativium dev` puts the token in the QR code and in the apps it launches. The dev server refuses a control connection without the token, and prints where it came from and why it was refused. Anyone who has the QR code can run code in the app you're developing, so don't share a picture of it. To get a new token, stop the dev server, delete `.nativium/private/token`, and start it again.

## Logs and errors

The terminal running `nativium dev` prints every `console` call from the app. The device's name appears in brackets so you can tell which device logged each call.

For an uncaught exception or an unhandled promise rejection, the terminal prints the stack trace mapped back to your source files, along with the lines around the error.

On the device, the error appears in an overlay. Compilation errors appear there too. Tap to dismiss the overlay, or save a fix and it closes on the next hot update.

## List what's connected

```sh
pnpm nativium devices
```

Run this in a second terminal, from anywhere in your app's folder.
