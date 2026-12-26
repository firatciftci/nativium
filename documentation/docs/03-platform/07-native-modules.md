---
title: Native modules
---

Use a native module to call Swift and Kotlin from TypeScript when the web has no API for what you need, such as a haptic tap or access to a vendor's SDK. You write a TypeScript interface, and Nativium generates the code that connects it to your native implementation.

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
  ios: "DeviceModule",
  android: "DeviceModule",
  web: () => import("./device.web.ts"),
});
```

`ios` and `android` name the Swift and Kotlin classes that implement the interface.

A method that returns a Promise is asynchronous. All other methods are synchronous. [Native specs](native-specs) lists the types you can use and shows how to work with streams, cancellation, callbacks, and native objects.

## Write the native side

Pick a Kotlin package for your Android code and set it as the namespace in `vite.config.ts`:

```ts
/// file: vite.config.ts
nativium({ native: { android: { namespace: "com.example" } } });
```

On iOS, implement the generated protocol. Its name is the module name followed by `Spec`:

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

class DeviceModule : DeviceSpec() {
  override fun haptic(style: DeviceHapticStyle) = vibrate(style)

  override suspend fun battery(): Double = readBattery()

  override fun observe(member: DeviceObservable, active: Boolean) {
    if (active) startTicking() else stopTicking()
  }

  // ...
}
```

You don't need to register the module. The build compiles the Swift files in `ios/` and the Kotlin files in `android/`, and creates the class that the spec names. The generated types belong to the same Swift module and the same Kotlin package as your code, so you don't import them.

If the class is missing or doesn't implement the interface, the build fails with an error that names the package, the spec, and the fix. A class name in `android` is relative to the namespace, so `"audio.DeviceModule"` is `com.example.audio.DeviceModule`. A class in a subpackage like this one imports the generated types it uses, such as `com.example.DeviceSpec`.

On Android, the module also has a `context` and an `activity`.

`observe` tells the native side when to start and stop producing events. `active` is true when the first listener subscribes and false when the last listener unsubscribes.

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

Synchronous methods and events run on the main thread, so keep them quick. On iOS, JavaScript waits on its own thread while a synchronous method runs. On Android, JavaScript runs on the main thread. There, the Kotlin code of a synchronous method runs on the main thread too, unless the module has `workers: true`: its methods run on the thread that calls them.

In Kotlin, you can raise an event from any thread. If you raise it outside the main thread, it reaches your listeners later on the main thread, and an event with a result returns `null`. In a [worker](workers), the same goes for the worker's thread: an event that a synchronous method raises there runs at once and returns its result, and an event from any other thread reaches the worker's listeners later.

If a synchronous method raises an event, the event's listeners run before the method returns. Events without a result that the same module or native object raised earlier run first if they're still waiting, but an earlier event with a result can run after this one. Any other event waits until the current JavaScript task ends. On iOS, an event with a result makes the main thread wait for that task too, so give an event a result only if native code needs the answer.

Events that wait are queued, so a source that reports many times a second can fill the queue during a long task. If only the newest value matters, wrap the call in `nativeLatest` in Swift, which replaces the event that's already queued:

```swift
/// file: ios/DeviceModule.swift
nativeLatest { emitTick(DeviceTickDetail(count: count)) }
```

Asynchronous methods run on other threads. If an asynchronous method needs UIKit or a View, mark it `@MainActor` in Swift or wrap it in `withContext(Dispatchers.Main)` in Kotlin.

## On the web

Use the `web` option to point to a browser implementation of the module. It has the same methods as the native module. Its `observe` method starts producing events and returns a function that stops them:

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

If you leave it out, `Device.supported` is `false` in a browser and calls to the module throw a `NotSupportedError`.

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
  ios: "ContactsModule",
  android: "ContactsModule",
  permissions: { contacts: "Count the people in your address book" },
});
```

Implement two additional methods on the native side: `permissionState(name:)` and `requestPermission(name:)`. The app calls them before it calls `count()`. If the user denies permission, the call rejects with a `NotAllowedError` and `count()` never runs.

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

## When a page closes

Work that JavaScript had already queued when its page closes still runs, and its calls reach your module, so a page can save data on its way out. The page's window is gone by then: `nativeWindow` and `nativePresenter` in Swift and `activity` in Kotlin are null.

After that work, the module is released and its unfinished asynchronous methods are canceled. If a method must finish, such as one that saves, wrap that part in `withContext(NonCancellable)` in Kotlin. A Swift method runs on unless it checks for cancellation or calls something that does.

Native code that you posted to run later can still read `context` on Android. Events that it raises are dropped.

The next page can start before the last page's module is released. If your module changes something that the whole app shares, such as a notification or the audio session, its cleanup should undo only what that module set itself.

## In a worker

A [worker](workers) can call a module that has `workers: true`:

```ts
export default defineModule<Hasher>("Hasher", {
  ios: "HasherModule",
  android: "HasherModule",
  workers: true,
});
```

Each worker gets its own instance of the module on its own thread. The Swift class must be `Sendable`. You're responsible for moving any UIKit or View work to the main thread.

A module with permissions, native objects, callbacks, or streams can't run in a worker.

## Publish it

To distribute a native module in an npm package, include the `.native.ts` file and the `ios` and `android` folders. The build finds the module in any app that depends on the package. A release app includes the native code only if it imports the module.

Each package compiles into a Swift module and a Gradle module of its own, so two packages can both have a module named `Camera`, a class named `CameraModule`, and a type named `Options`. A module's full name includes the package's npm name, as in `@acme/camera/Camera`. Errors, logs, and [headless tests](headless-tests) use the full name.

- Set `nativium.android.namespace` in the package's `package.json` to a Kotlin package that no other package uses, such as `com.acme.camera`. If two packages share one, the build stops and names both.
- An app can contain one version of a package with native code. If two versions are installed, the build stops and tells you where each one is.
- Two packages can't add an Android resource or an iOS app resource with the same name. Start each name with your package's name, as in `acme_camera_title`.
- A spec can't use another package's native object.

Use the `nativium` field to add libraries and build settings (see [native settings](building-for-release#native-settings)). `dependencies`, `plugins`, and `settings` apply only to the package's own module.

To create a package, run:

```sh
pnpm dlx nativium create module my-greeter
```

The generated package contains a module named `MyGreeter` with two methods. The spec and web implementation are in `src`, the Swift code is in `ios`, and the Kotlin code is in `android`.

The `test` folder contains a fake implementation. Run `pnpm test` to run the same checks on the web implementation and the fake in Node, without a device.

Publish the `.native.ts` file itself and point the package's `exports` at it, not at the compiled JavaScript. The package that `nativium create module` generates already lists `src` in `files` and points `exports` at the spec.

The Nativium Vite plugin compiles the spec inside each app, both in the dev server and in release builds. You can use any tool to build the rest of your package. If an app imports a compiled spec and the package doesn't include its source, the build stops with an error explaining that the source is missing.
