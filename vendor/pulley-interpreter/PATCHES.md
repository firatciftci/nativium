# Patches

This folder holds pulley-interpreter 51.0.1 from crates.io (Apache-2.0 with the LLVM exception, see LICENSE), which Wasmtime uses through `[patch.crates-io]` in the workspace Cargo.toml. The patch adds atomic instructions to Pulley, Wasmtime's interpreter, so that modules using shared memory and atomics can run on iOS when they are compiled at run time. You can drop the folder once a Wasmtime release supports the threads proposal on Pulley ([wasmtime#11747](https://github.com/bytecodealliance/wasmtime/issues/11747)).

- `Cargo.toml`: the `readme` key, the example, and the test target are removed, so the copy only needs `src`.
- `src/lib.rs`: five extended opcodes: `xatomic_load`, `xatomic_store`, `xatomic_rmw` (add, sub, and, or, xor, and xchg), `xatomic_cas`, and `fence`. Each one takes the address in a register and its width in bytes.
- `src/interp.rs`: the interpreter runs them with Rust's sequentially consistent atomics on the host address. Because plain loads and stores stay as they are, a race between a plain access and an atomic one behaves on the hardware as it does in native Cranelift code.
