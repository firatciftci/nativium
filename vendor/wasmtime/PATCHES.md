# Patches

This folder holds Wasmtime 51.0.1 from crates.io (Apache-2.0 with the LLVM exception, see LICENSE), which `crates/wasm` uses through `[patch.crates-io]` in the workspace Cargo.toml. The patch lets a core wasm call suspend while it releases its store, which the WebAssembly JS Promise Integration API (JSPI) needs. Drop the folder once a Wasmtime release has an equivalent. The upstream issue is drafted in the WebAssembly track.

- `Cargo.toml`: the `readme` key is removed, so the copy needs no README. The `tests` folder and `proptest-regressions` aren't copied.
- `src/runtime/fiber.rs`: `StoreFiberYield::ReleaseStore`, `OnRelease`, `resolve_or_release`, and `StoreFiber::trace_gc_roots` no longer need the `component-model-async` feature; they need only `async` (and `gc` for the tracing). `AsyncState` gets `suspended` (the fibers of suspended core calls).
- `src/runtime/vm/traphandlers.rs`: `AsyncWasmCallState::trace_gc_roots` and its imports need `async` and `gc` instead of `component-model-async` and `gc`.
- `src/runtime/suspend.rs` (new, with `async` and `std`): `Func::call_suspendable` runs a call on its own fiber and returns `CallOutcome::Finished` with the results or `CallOutcome::Suspended` with a `SuspendedCall`. `Caller::suspend` suspends that fiber with `ReleaseStore` when `Caller::can_suspend` says the current call can suspend. `SuspendedCall::resume` resumes it. While a call is suspended, its fiber sits in `AsyncState::suspended` and the store can be used for anything, other calls included.
- `src/runtime/func.rs`: `Func::call_impl_check_args` and `Func::call_impl_do_call` are `pub(crate)`, so `suspend.rs` can call them.
- `src/runtime.rs`: declares the module and exports `CallOutcome` and `SuspendedCall`.
- `src/runtime/store/gc.rs`: `trace_wasm_stack_roots` traces the stacks of suspended core calls, as it already does for component-model-async fibers.
- `src/runtime/gc/enabled/rooting.rs`: `RootSet` gets `lifo_floor`, with `raise_lifo_floor` and `restore_lifo_floor`. `exit_lifo_scope` never pops roots below the floor, and the `debug_assert` that the scope isn't above the current length is gone, because a resumed call exits scopes it entered before it was suspended, after the embedder popped them.
- `src/runtime/store/gc.rs` and `src/runtime/store/gc_disabled.rs`: `StoreOpaque::raise_gc_lifo_floor` and `restore_gc_lifo_floor`. `suspend.rs` raises the floor to the current LIFO length while a suspendable call runs, so that the call never pops roots that belong to the code that started or resumed it.
- `src/runtime/store.rs`: `Drop for Store` disposes of suspended core calls first, which unwinds their fibers.
