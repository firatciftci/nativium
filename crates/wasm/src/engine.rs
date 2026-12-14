use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
#[cfg(unix)]
use std::sync::Arc;
use std::sync::OnceLock;
use wasmtime::{Config, Engine, Module};

static ENGINE: OnceLock<Engine> = OnceLock::new();
static PULLEY: OnceLock<Engine> = OnceLock::new();
static BUNDLED: OnceLock<Option<PathBuf>> = OnceLock::new();

pub const PRECOMPILED: &str = "pulley";

fn config(is_pulley: bool) -> Config {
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
    if is_pulley {
        config.target("pulley64").expect("pulley64 is built in");
        config.memory_reservation(0);
        config.memory_guard_size(0);
        config.memory_reservation_for_growth(16 << 20);
    } else {
        config.wasm_threads(true);
    }
    config.shared_memory(true);
    config
}

pub fn engine() -> &'static Engine {
    if cfg!(target_os = "ios") {
        return pulley();
    }
    ENGINE.get_or_init(|| Engine::new(&config(false)).expect("the engine configuration is valid"))
}

pub fn pulley() -> &'static Engine {
    PULLEY.get_or_init(|| Engine::new(&config(true)).expect("the engine configuration is valid"))
}

pub fn key(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub fn precompile(bytes: &[u8]) -> wasmtime::Result<Vec<u8>> {
    pulley().precompile_module(bytes).or_else(|error| {
        crate::legacy::translate(bytes).map_or(Err(error), |translated| {
            pulley().precompile_module(&translated)
        })
    })
}

pub fn load(engine: &Engine, directory: &Path, bytes: &[u8]) -> Option<Module> {
    let file = directory.join(format!("{}.{PRECOMPILED}", key(bytes)));
    if !file.is_file() {
        return None;
    }
    unsafe { Module::deserialize_file(engine, file) }.ok()
}

fn bundled() -> Option<&'static Path> {
    BUNDLED
        .get_or_init(|| {
            if !cfg!(target_os = "ios") {
                return None;
            }
            let executable = std::env::current_exe().ok()?;
            let directory = executable.parent()?.join("app/__nativium/precompiled");
            directory.is_dir().then_some(directory)
        })
        .as_deref()
}

fn translated(engine: &Engine, bytes: &[u8], error: wasmtime::Error) -> wasmtime::Result<Module> {
    crate::legacy::translate(bytes)
        .map_or(Err(error), |translated| Module::new(engine, &translated))
}

pub fn validate(bytes: &[u8]) -> wasmtime::Result<()> {
    Module::validate(engine(), bytes).or_else(|error| {
        crate::legacy::translate(bytes).map_or(Err(error), |translated| {
            Module::validate(engine(), &translated)
        })
    })
}

pub fn compile(bytes: &[u8]) -> wasmtime::Result<Module> {
    if let Some(module) = bundled().and_then(|directory| load(engine(), directory, bytes)) {
        return Ok(module);
    }
    Module::new(engine(), bytes).or_else(|error| translated(engine(), bytes, error))
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasmtime::{Instance, Store};

    const ANSWER: &[u8] = &[
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f,
        0x03, 0x02, 0x01, 0x00, 0x07, 0x05, 0x01, 0x01, 0x66, 0x00, 0x00, 0x0a, 0x06, 0x01, 0x04,
        0x00, 0x41, 0x2a, 0x0b,
    ];

    #[test]
    fn runs_a_module_precompiled_for_ios() {
        let directory = std::env::temp_dir().join(format!("nativium-wasm-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        let file = directory.join(format!("{}.{PRECOMPILED}", key(ANSWER)));
        std::fs::write(&file, precompile(ANSWER).unwrap()).unwrap();
        let module = load(pulley(), &directory, ANSWER).expect("the precompiled module loads");
        let mut other = ANSWER.to_vec();
        other[32] = 0x2b;
        assert!(load(pulley(), &directory, &other).is_none());
        std::fs::remove_dir_all(&directory).unwrap();
        let mut store = Store::new(pulley(), ());
        let instance = Instance::new(&mut store, &module, &[]).unwrap();
        let answer = instance.get_typed_func::<(), i32>(&mut store, "f").unwrap();
        assert_eq!(answer.call(&mut store, ()).unwrap(), 42);
    }
}
