---
title: Native specs
---

The interface in a `.native.ts` file is called a spec. This reference lists what a spec can contain. To learn how to write one, see [Native modules](native-modules).

## Types

| TypeScript                                          | Swift                                               | Kotlin                                                               |
| --------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------- |
| `number`                                            | `Double`                                            | `Double`                                                             |
| `Int`                                               | `Int`                                               | `Int`                                                                |
| `bigint`                                            | `Int64`                                             | `Long`                                                               |
| `boolean`                                           | `Bool`                                              | `Boolean`                                                            |
| `string`                                            | `String`                                            | `String`                                                             |
| a union of string literals                          | `enum`                                              | `enum class`                                                         |
| an interface or an object type                      | `struct`                                            | `data class`                                                         |
| a union of object types that share a literal field  | `enum` with associated values                       | `sealed interface`                                                   |
| `Array<T>`                                          | `[T]`                                               | `List<T>`                                                            |
| `Record<string, T>`                                 | `[String: T]`                                       | `Map<String, T>`                                                     |
| `T \| null`, `T \| undefined`, or an optional field | `T?`                                                | `T?`                                                                 |
| `ArrayBuffer` or a typed array                      | `RawSpan` in a synchronous method, otherwise `Data` | `java.nio.ByteBuffer` in a synchronous method, otherwise `ByteArray` |
| `Blob` or `File`                                    | `BlobRef`                                           | `BlobRef`                                                            |
| `unknown`                                           | `JSONValue`                                         | `JSONValue`                                                          |
| `Date`                                              | `Date`                                              | `java.util.Date`                                                     |
| `URL`                                               | `URL`                                               | `java.net.URI`                                                       |
| `AbortSignal` (a parameter)                         | task cancellation                                   | coroutine cancellation                                               |
| a function type (a parameter)                       | `JSFunction<A, R>`                                  | `JSFunction<A, R>`                                                   |
| `ReadableStream<T>` (a result)                      | `AsyncThrowingStream<T, Error>`                     | `Flow<T>`                                                            |
| a `declare class`                                   | the class                                           | the class's `Spec` class                                             |

Any other type, such as `any`, a tuple, or a generic, fails the build.

The name of an inline type depends on where you use it. In the `Device` module, the detail type for the `tick` event is `DeviceTickDetail`, and the type of the `style` parameter of the `haptic` method is `DeviceHapticStyle`.

In a synchronous method, a buffer points directly to JavaScript memory without copying it. The buffer is valid only until the method returns.

While the method runs, JavaScript can't transfer the buffer: `transfer()` and `structuredClone()` throw a `TypeError`. A callback or an event listener that runs during the method can still change its bytes, so copy them first if they must stay the same. Resizable buffers and WebAssembly memory are copied for you, because they can move.

In development, each call checks its arguments. If an argument doesn't match its type, the call throws a `TypeError` that names the argument. An `Int` and a string union are checked in release builds too, wherever they appear in an argument: an `Int` takes whole numbers from -2147483648 to 2147483647, so `NaN`, `1.5`, and `2 ** 31` throw. An async method rejects with the error instead. In a class's web implementation, members written as fields are checked only on objects that your app constructs.

## Errors

A native error arrives in JavaScript as a `DOMException`. To set its name, use `DOMError.notAllowed("...")` in Swift or `DOMException.notAllowed("...")` in Kotlin.

Any error becomes an `OperationError`, except a canceled task, which becomes an `AbortError`.

## Observed values

`Observed<T>` is a value that changes, such as a battery level:

```ts
export interface Device {
  readonly level: Observed<number>;
}
```

JavaScript reads `Device.level`. When the value changes, the native side calls the generated `levelDidChange()`, and the next read gets the new value. In Svelte, a template or a `$derived` that reads it updates on its own.

## Cancellation

A method that takes an `AbortSignal` can be canceled:

```ts
export interface Device {
  wait(ms: number, signal?: AbortSignal): Promise<void>;
}
```

In Swift and Kotlin, the signal isn't a parameter. When it aborts, the Promise rejects, and the native task or coroutine is canceled.

## Streams

A method that returns a `ReadableStream` produces values until the reader stops:

```ts
export interface Device {
  count(interval: number): ReadableStream<Int>;
}
```

```swift
func count(interval: Double) -> AsyncThrowingStream<Int, Error> {
  AsyncThrowingStream { continuation in
    let task = Task {
      var value = 0
      while !Task.isCancelled {
        try? await Task.sleep(for: .milliseconds(interval))
        value += 1
        continuation.yield(value)
      }
    }
    continuation.onTermination = { _ in task.cancel() }
  }
}
```

```kotlin
override fun count(interval: Double): Flow<Int> = flow {
  var value = 0
  while (true) {
    delay(interval.toLong())
    emit(++value)
  }
}
```

A Kotlin flow waits until the reader asks for the next value, while a Swift stream buffers its values. `ReadableStream<Latest<T>>` keeps only the newest one.

## Callbacks

A method can take a function, which native code calls later:

```ts
export interface Device {
  steps(total: Int, step: (index: Int) => Int): Promise<Int>;
}
```

Native code receives a `JSFunction` that takes at most one argument. You can call it from any thread with `try await step(1)` in Swift or `step(1)` in a Kotlin coroutine.

On the main thread, `callSync` calls the function synchronously. On iOS, it waits for the JavaScript thread, so use it only while JavaScript is calling your method or when a stock control needs an answer right away.

## Native objects

`declare class` describes an object that lives on the native side, such as a recorder or an open file:

```ts
/// file: src/recorder.native.ts
import { type Event, NativeObject } from "@nativium/core/native";

export declare class Recorder extends NativeObject {
  clipped: Event<number>;
  constructor(name: string);
  stop(): Promise<File>;
  close(): void;
}
```

```ts
const recorder = new Recorder("memo");
recorder.on("clipped", (level) => console.log(level));
const file = await recorder.stop();
recorder.close();
```

On iOS, write a class with the same name that extends `NativeObject` and implements `RecorderSpec`. On Android, extend the generated `RecorderSpec`:

```swift
/// file: ios/Recorder.swift
import Nativium

final class Recorder: NativeObject, RecorderSpec {
  init(name: String) {
    super.init()
  }

  func stop() async throws -> BlobRef {
    BlobRef(type: "audio/mp4", data: Data(), name: "memo.m4a")
  }

  func close() {}
}
```

```kotlin
/// file: android/com/example/Recorder.kt
package com.example

import dev.nativium.BlobRef

class Recorder(name: String) : RecorderSpec() {
  override suspend fun stop(): BlobRef =
    BlobRef("audio/mp4", ByteArray(0), "memo.m4a")

  override fun close() {}

  override fun onRelease() {}
}
```

- `close()` releases the native object immediately. Any subsequent call to the object throws an `InvalidStateError`.
- If you never close an object, the garbage collector releases it. Free the resources the object holds in `deinit` in Swift and in `onRelease()` in Kotlin.
- If an object holds a lot of memory, override `nativeSize` so that the garbage collector frees it sooner.
- A module's methods can take and return objects, including inside arrays and records. JavaScript always gets the same object back, so `===` works.
- A spec can use only the objects that its own package declares.

## Your own app delegate or activity

The generated app registers every module and view before its first screen appears, so your own app delegate or activity doesn't have to.

If you replace the generated `main.swift`, call `registerAppModules()` before `UIApplicationMain`. If you replace the generated Android `Application` class, call `NativiumModules.register()` from the namespace of each package that has native code, as in `com.example.NativiumModules.register()`.
