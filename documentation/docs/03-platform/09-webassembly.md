---
title: WebAssembly
---

WebAssembly works on iOS, Android, and the web the same way it does in Chrome. `WebAssembly.Module`, `Instance`, `Memory`, `Table`, `Global`, `Tag`, and `Exception` are there, along with `validate()`, `compile()`, `instantiate()`, and their streaming versions. The proposals Chrome ships are there too (threads, exception handling, garbage collection, reference types, SIMD, memory64, tail calls, and JS string builtins), except JavaScript Promise Integration, which [Known differences](known-differences) covers. Packages that ship a `.wasm` file run unmodified (sql.js, esbuild-wasm, Shiki, and image codecs, for example).

Nativium runs modules on [Wasmtime](https://wasmtime.dev), which your app includes only if it touches `WebAssembly`.

## Compiling ahead of time

For release builds, `nativium build` finds every module in your bundle, including `.wasm` files and modules inlined as base64. It compiles them to machine code for iOS and arm64 Android, so the app can start them without recompiling them.

If your app downloads or generates a module at run time, the build can't compile it ahead of time. Instead, the device compiles it according to the platform:

- On Android, Wasmtime compiles it to machine code, as Chrome does.
- On iOS, apps can't create machine code at run time, so the module runs on Wasmtime's interpreter instead. It behaves the same, but runs about 15 times slower than compiled code.

On both platforms, modules of 128 KB or more go to a code cache, which lets the next launch load them without compiling. Because in development every module is compiled on the device, the dev app on iOS runs WebAssembly on the interpreter.

## Threads

To use a shared `WebAssembly.Memory` and atomic instructions, your app must be [cross-origin isolated](workers#sharing-memory). When you post the memory and the module to a worker, both threads see the same bytes.

A worker waiting on `memory.atomic.wait32` can be woken by `Atomics.notify()` in JavaScript. Similarly, a thread waiting on `Atomics.wait()` can be woken by `memory.atomic.notify`. As in Chrome, a wait on the main thread throws a `RuntimeError` because the main thread can't block.

On iOS, only modules compiled ahead of time can use threads. The interpreter doesn't support threads, so compiling a module with shared memory or atomic instructions at run time throws a `CompileError`. In the iOS dev app, this applies to every module with shared memory or atomic instructions.

## Speed

Times are in milliseconds for release builds. Lower is better. Measurements were taken on a Mac using an iOS Simulator and an arm64 Android emulator.

|                                    | iOS | Safari | Android | Chrome |
| ---------------------------------- | --- | ------ | ------- | ------ |
| Compile esbuild-wasm (14 MB)       | 32  | 19     | 57      | 102    |
| Load sql.js and sum 1,000,000 rows | 230 | 177    | 485     | 803    |

Chrome compiles a module's functions lazily, so its first calls into a module pay for the compilation that `WebAssembly.compile()` skipped. By the time `compile()` returns, Nativium has already finished compiling.
