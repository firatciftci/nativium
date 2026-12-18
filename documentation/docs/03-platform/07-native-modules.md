---
title: Native modules
---

When the web has no API for something, such as a haptic tap or a vendor's SDK, call Swift and Kotlin from your code: you write a TypeScript interface, and Nativium generates the code that connects the two sides.

## Declare it

Put the interface in a file whose name ends in `.native.ts`:

```ts
/// file: src/device.native.ts
import { defineModule, type Event, type Int } from "@nativium/core/native";

export interface Device {
  /** Plays one haptic tap. */
  haptic(style: "light" | "heavy"): void;
  /** The battery level, from 0 to 1. */
  battery(): Promise<number>;
  /** Fires once a second while something listens. */
  tick: Event<{ count: Int }>;
}

export default defineModule<Device>("Device", {
  web: () => import("./device.web.ts"),
});
```

A method that returns a Promise is asynchronous; any other method returns its value at once. [Native specs](native-specs) lists the types you can use, and shows streams, cancellation, callbacks, and native objects.

## Write the native side

On iOS, implement the generated protocol, which is the name of the module with `Spec` after it:

```swift
/// file: ios/DeviceModule.swift
import Nativium
import UIKit

final class DeviceModule: DeviceSpec {
  private var timer: Timer?
  private var count = 0

  func haptic(style: DeviceHapticStyle) {
    UIImpactFeedbackGenerator(style: style == .heavy ? .heavy : .light).impactOccurred()
  }

  @MainActor func battery() async -> Double {
    UIDevice.current.isBatteryMonitoringEnabled = true
    return Double(UIDevice.current.batteryLevel)
  }

  func observe(_ member: DeviceObservable, active: Bool) {
    timer?.invalidate()
    guard active else { return }
    timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.count += 1
        self.emitTick(DeviceTickDetail(count: self.count))
      }
    }
  }
}
```

On Android, extend the generated class:

```kotlin
/// file: android/com/example/DeviceModule.kt
package com.example

import dev.nativium.specs.DeviceHapticStyle
import dev.nativium.specs.DeviceObservable
import dev.nativium.specs.DeviceSpec

class DeviceModule : DeviceSpec() {
  override fun haptic(style: DeviceHapticStyle) = vibrate(style)

  override suspend fun battery(): Double = readBattery()

  override fun observe(member: DeviceObservable, active: Boolean) {
    if (active) startTicking() else stopTicking()
  }

  // ...
}
```

There's nothing to register: the build compiles the Swift files in `ios/` and the Kotlin files in `android/` and then finds the class that implements each interface. If a method is missing or a type has changed, the build fails. A module on Android also has a `context` and an `activity`.

`observe` tells the native side when to produce an event: `active` is true when the first listener arrives and false when the last one leaves.

## Use it

```ts
import Device from "./device.native.ts";

Device.haptic("light");
const level = await Device.battery();
const stop = Device.on("tick", ({ count }) => console.log(count));
```

If the native code throws an error, your code receives a `DOMException`.

`nativium dev` builds a dev app that contains your native code and rebuilds it when that code changes. Everything else still updates without a build.

## Threads

Synchronous methods and events run on the main thread, so keep them quick. On iOS, your JavaScript waits on its own thread while a synchronous method runs, unlike on Android, where it runs on the main thread. Asynchronous methods run on other threads. If one needs UIKit or a View, mark it `@MainActor` in Swift, or wrap it in `withContext(Dispatchers.Main)` in Kotlin.

## On the web

The `web` option points to a version for the browser, which has the same methods and an `observe` that starts an event and returns a function to stop it:

```ts
/// file: src/device.web.ts
import type { WebModule } from "@nativium/core/native";
import type { Device } from "./device.native.ts";

export default {
  haptic: () => {
    navigator.vibrate(10);
  },
  battery: async () => 1,
  observe: (type, emit) => {
    let count = 0;
    const timer = setInterval(() => emit({ count: ++count }), 1000);
    return () => clearInterval(timer);
  },
} satisfies WebModule<Device>;
```

You can leave it out. `Device.supported` is then `false` in a browser, where a call throws a `NotSupportedError`.

## Permissions

Name the permission in `permissions`, and add `@requires` to the methods that need it:

```ts
/// file: src/contacts.native.ts
import { defineModule } from "@nativium/core/native";

export interface Contacts {
  /**
   * Counts the people in the address book.
   * @requires contacts
   */
  count(): Promise<number>;
}

export default defineModule<Contacts>("Contacts", {
  permissions: { contacts: "Count the people in your address book" },
});
```

The native side gets two more methods to implement, `permissionState(name:)` and `requestPermission(name:)`. The app calls them before it calls `count()`. If the user refuses, the call rejects with a `NotAllowedError`, which stops `count()` from running.

List the permission itself in `package.json`:

```json
/// file: package.json
{
  "nativium": {
    "ios": { "purposes": { "contacts": "NSContactsUsageDescription" } },
    "android": {
      "manifest": { "permissions": ["android.permission.READ_CONTACTS"] }
    }
  }
}
```

## In a worker

A [worker](workers) can call a module that has `workers: true`:

```ts
export default defineModule<Hasher>("Hasher", { workers: true });
```

Each worker then has its own instance, on its own thread. The Swift class has to be `Sendable`, and any UIKit or View work has to go to the main thread, which you handle yourself. A module with permissions, native objects, callbacks, or streams can't run in a worker.

## Publish it

An npm package can carry a module. Put the `.native.ts` file in the package with its `ios` and `android` folders, and the build finds it in any app that depends on the package. The same `nativium` field adds libraries and build settings (see [native settings](building-for-release#native-settings)). A release app includes the native code only if it imports the module.

To create a package, run:

```sh
pnpm dlx nativium create module my-greeter
```

The package it writes holds a module named `MyGreeter`, which has two methods. The spec is in `src` with the web version, the Swift is in `ios`, and the Kotlin is in `android`. There's a fake in `test`. A test runs the same checks on the web version and on the fake. `pnpm test` runs that test in Node, without a device.

Publish the `.native.ts` file itself, and point the package's `exports` at it instead of at JavaScript compiled from it. The Nativium Vite plugin compiles the spec inside each app, in the dev server and in release builds, so it doesn't matter which tool builds the rest of your package. If an app imports a compiled spec whose source isn't in the package, the build stops with an error that says so. The package that `nativium create module` writes already lists `src` in `files` and points `exports` at the spec.
