---
title: Native specs
---

The interface in a `.native.ts` file is called a spec. This page lists what a spec can contain (for how to write one, see [Native modules](native-modules)).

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

An inline type takes its name from where it stands: the detail of an event `tick` in the module `Device` is `DeviceTickDetail`. The parameter `style` of its method `haptic` is `DeviceHapticStyle`.

In a synchronous method, a buffer points to the memory of JavaScript, without a copy. It's valid only until the method returns.

In development, each call checks its arguments and throws a `TypeError` naming the argument that doesn't match.

## Errors

A native error arrives in JavaScript as a `DOMException` whose name you set with `DOMError.notAllowed("...")` in Swift or `DOMException.notAllowed("...")` in Kotlin. Any error becomes an `OperationError`, except a canceled task, which becomes an `AbortError`.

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

The native side gets a `JSFunction` that takes one argument at most. Call it from any thread with `try await step(1)` in Swift or `step(1)` in a Kotlin coroutine. On the main thread, `callSync` calls it and returns at once. Because on iOS it waits for the JavaScript thread, use it only while JavaScript is calling your method, or when a stock control needs an answer right away.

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
import dev.nativium.specs.RecorderSpec

class Recorder(name: String) : RecorderSpec() {
  override suspend fun stop(): BlobRef =
    BlobRef("audio/mp4", ByteArray(0), "memo.m4a")

  override fun close() {}

  override fun onRelease() {}
}
```

- After `close()` releases the native object right away, any call to it throws an `InvalidStateError`.
- The garbage collector releases an object that you never closed. Free what it holds in `deinit` in Swift and in `onRelease()` in Kotlin.
- If an object holds a lot of memory, override `nativeSize` so that the garbage collector frees it sooner.
- Objects can pass in and out of a module's methods, including inside arrays and records. JavaScript always gets the same object back, so `===` works.

## Your own app delegate or activity

If you write your own app delegate or activity, register your modules and views there before the first view appears. Call `registerNativeModules(DeviceModule.self, SliderViewModule.self)` on iOS or `registerNativeModules("Device" to { DeviceModule() }, "Slider" to { SliderViewModule() })` on Android.
