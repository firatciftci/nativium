---
title: WebAssembly
---

WebAssembly works on iOS, Android, and the web the same way it does in Chrome. `WebAssembly.Module`, `Instance`, `Memory`, `Table`, `Global`, `Tag`, and `Exception` are there, along with `validate()`, `compile()`, `instantiate()`, and their streaming versions. The proposals Chrome ships are there too (threads, exception handling, garbage collection, reference types, SIMD, memory64, tail calls, and JS string builtins), except JavaScript Promise Integration, which [Known differences](known-differences) covers. Packages that ship a `.wasm` file run unmodified (sql.js, esbuild-wasm, Shiki, and image codecs, for example).

Nativium runs modules on [Wasmtime](https://wasmtime.dev), which your app includes only if it touches `WebAssembly`.

## Compiling ahead of time

When you build a release, `nativium build` finds every module in your bundle (both `.wasm` files and modules inlined as base64) and compiles them to machine code for iOS and arm64 Android. The app then starts them without compiling anything.

A module that the build can't see, since the app downloads or generates it at run time, is compiled on the device:

- On Android, Wasmtime compiles it to machine code, as Chrome does.
- On iOS, apps can't create machine code at run time, so the module runs on Wasmtime's interpreter instead. It behaves the same, but runs about 15 times slower than compiled code.

On both platforms, modules of 128 KB or more go to a code cache, which lets the next launch load them without compiling. Because in development every module is compiled on the device, the dev app on iOS runs WebAssembly on the interpreter.

## Threads

A module can use a shared `WebAssembly.Memory` and its atomic instructions when the app is [cross-origin isolated](workers#sharing-memory). When you post the memory and the module to a worker, both threads see the same bytes. `memory.atomic.wait32` in a worker and `Atomics.notify()` in JavaScript wake each other, as do `Atomics.wait()` and `memory.atomic.notify`. As in Chrome, a wait on the main thread throws a `RuntimeError`, because the main thread can't block.

On iOS, only a module that the build compiles ahead of time can use threads. The interpreter doesn't support them, so a module compiled at run time that has a shared memory or atomic instructions throws a `CompileError`, and so does every such module in the dev app.

## Speed

Lower is better; times are in milliseconds for release builds, measured on a Mac in an iOS Simulator and an arm64 Android emulator.

|                                    | iOS | Safari | Android | Chrome |
| ---------------------------------- | --- | ------ | ------- | ------ |
| Compile esbuild-wasm (14 MB)       | 32  | 19     | 57      | 102    |
| Load sql.js and sum 1,000,000 rows | 230 | 177    | 485     | 803    |

Chrome compiles a module's functions lazily, so its first calls into a module pay for the compilation that `WebAssembly.compile()` skipped. By the time `compile()` returns, Nativium has already finished compiling.
