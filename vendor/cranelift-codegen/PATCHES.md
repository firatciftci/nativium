# Patches

This folder holds cranelift-codegen 0.138.1 from crates.io (Apache-2.0 with the LLVM exception, see LICENSE), which Wasmtime uses through `[patch.crates-io]` in the workspace Cargo.toml. The patch lowers Cranelift's atomic instructions to the Pulley opcodes that `vendor/pulley-interpreter` adds. Drop this folder together with the pulley-interpreter one.

- `Cargo.toml`: the `readme` key is removed.
- `src/isa/pulley_shared/lower.isle`: rules for `atomic_load`, `atomic_store`, `atomic_rmw`, `atomic_cas`, and `fence` on 8-, 16-, 32-, and 64-bit integers. The `atomic_rmw` rule covers the operations that WebAssembly uses.
