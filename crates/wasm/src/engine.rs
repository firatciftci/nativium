#[cfg(unix)]
use std::sync::Arc;
use std::sync::OnceLock;
use wasmtime::{Config, Engine, Module};

static ENGINE: OnceLock<Engine> = OnceLock::new();

fn config() -> Config {
    let mut config = Config::new();
    config.signals_based_traps(false);
    config.wasm_gc(true);
    config.wasm_function_references(true);
    config.wasm_exceptions(true);
    config.wasm_tail_call(true);
    config.wasm_multi_memory(true);
    config.wasm_memory64(true);
    config.wasm_simd(true);
    config.wasm_relaxed_simd(true);
    config.wasm_extended_const(true);
    #[cfg(unix)]
    config.with_host_memory(Arc::new(crate::linear::Creator));
    if cfg!(target_os = "ios") {
        config.target("pulley64").expect("pulley64 is built in");
        config.memory_reservation(0);
        config.memory_guard_size(0);
        config.memory_reservation_for_growth(16 << 20);
    } else {
        config.wasm_threads(true);
        config.shared_memory(true);
    }
    config
}

pub fn engine() -> &'static Engine {
    ENGINE.get_or_init(|| Engine::new(&config()).expect("the engine configuration is valid"))
}

pub fn validate(bytes: &[u8]) -> wasmtime::Result<()> {
    Module::validate(engine(), bytes)
}

pub fn compile(bytes: &[u8]) -> wasmtime::Result<Module> {
    Module::new(engine(), bytes)
}
