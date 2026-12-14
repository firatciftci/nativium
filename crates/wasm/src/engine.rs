use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
#[cfg(unix)]
use std::sync::Arc;
use std::sync::OnceLock;
use wasmtime::{Config, Engine, Module};

static ENGINE: OnceLock<Engine> = OnceLock::new();
static PULLEY: OnceLock<Engine> = OnceLock::new();
static BUNDLED: OnceLock<Option<PathBuf>> = OnceLock::new();
static CACHE: OnceLock<PathBuf> = OnceLock::new();

pub const PRECOMPILED: &str = "pulley";
pub const IOS_DEVICE: &str = "aarch64-apple-ios";
pub const IOS_SIMULATOR: &str = "aarch64-apple-ios-sim";
pub const ANDROID: &str = "aarch64-linux-android";
const CACHED: &str = if cfg!(target_os = "ios") {
    PRECOMPILED
} else {
    "cwasm"
};
const CACHE_THRESHOLD: usize = 128 << 10;
const CACHE_LIMIT: u64 = 256 << 20;

enum Target<'a> {
    Host,
    Pulley,
    Ios(&'a str),
    Android(&'a str),
}

fn config(target: &Target<'_>) -> Config {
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
    if let Target::Pulley | Target::Ios(_) = target {
        config.memory_reservation(0);
        config.memory_guard_size(0);
        config.memory_reservation_for_growth(16 << 20);
    }
    let triple = match target {
        Target::Host => None,
        Target::Pulley => Some("pulley64"),
        Target::Ios(triple) | Target::Android(triple) => Some(*triple),
    };
    if let Some(triple) = triple {
        config.target(triple).expect("the target is built in");
    }
    config.wasm_threads(true);
    config.shared_memory(true);
    config
}

#[cfg(target_os = "ios")]
pub fn native_config(triple: &str) -> Config {
    config(&Target::Ios(triple))
}

pub fn host_config() -> Config {
    config(&Target::Host)
}

pub fn engine() -> &'static Engine {
    if cfg!(target_os = "ios") {
        return pulley();
    }
    ENGINE.get_or_init(|| Engine::new(&host_config()).expect("the engine configuration is valid"))
}

pub fn pulley() -> &'static Engine {
    PULLEY.get_or_init(|| {
        Engine::new(&config(&Target::Pulley)).expect("the engine configuration is valid")
    })
}

pub fn key(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn precompile_with(engine: &Engine, bytes: &[u8]) -> wasmtime::Result<Vec<u8>> {
    engine.precompile_module(bytes).or_else(|error| {
        crate::legacy::translate(bytes).map_or(Err(error), |translated| {
            engine.precompile_module(&translated)
        })
    })
}

pub fn precompile(bytes: &[u8]) -> wasmtime::Result<Vec<u8>> {
    precompile_with(pulley(), bytes)
}

pub fn precompile_native(bytes: &[u8], triple: &str) -> wasmtime::Result<Vec<u8>> {
    static DEVICE: OnceLock<Engine> = OnceLock::new();
    static SIMULATOR: OnceLock<Engine> = OnceLock::new();
    static ANDROID_ENGINE: OnceLock<Engine> = OnceLock::new();
    let (cell, target) = match triple {
        IOS_DEVICE => (&DEVICE, Target::Ios(triple)),
        IOS_SIMULATOR => (&SIMULATOR, Target::Ios(triple)),
        ANDROID => (&ANDROID_ENGINE, Target::Android(triple)),
        _ => return Err(wasmtime::Error::msg(format!("no native target {triple}"))),
    };
    let engine = cell
        .get_or_init(|| Engine::new(&config(&target)).expect("the engine configuration is valid"));
    precompile_with(engine, bytes)
}

pub fn load(engine: &Engine, directory: &Path, bytes: &[u8], suffix: &str) -> Option<Module> {
    let file = directory.join(format!("{}.{suffix}", key(bytes)));
    if !file.is_file() {
        return None;
    }
    unsafe { Module::deserialize_file(engine, file) }.ok()
}

pub fn set_cache_directory(directory: PathBuf) {
    let _ = CACHE.set(directory);
}

fn store(directory: &Path, bytes: &[u8], module: &Module) -> std::io::Result<()> {
    std::fs::create_dir_all(directory)?;
    let name = format!("{}.{CACHED}", key(bytes));
    let partial = directory.join(format!("{name}.partial"));
    let code = module.serialize().map_err(std::io::Error::other)?;
    std::fs::write(&partial, code)?;
    std::fs::rename(&partial, directory.join(name))?;
    let mut entries: Vec<(std::time::SystemTime, u64, PathBuf)> = std::fs::read_dir(directory)?
        .filter_map(|entry| {
            let entry = entry.ok()?;
            let metadata = entry.metadata().ok()?;
            Some((metadata.modified().ok()?, metadata.len(), entry.path()))
        })
        .collect();
    entries.sort();
    let mut total: u64 = entries.iter().map(|(_, length, _)| length).sum();
    for (_, length, path) in entries {
        if total <= CACHE_LIMIT {
            break;
        }
        if std::fs::remove_file(path).is_ok() {
            total -= length;
        }
    }
    Ok(())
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
    let engine = if cfg!(target_os = "ios") {
        crate::native::engine()
    } else {
        engine()
    };
    Module::validate(engine, bytes).or_else(|error| {
        crate::legacy::translate(bytes).map_or(Err(error), |translated| {
            Module::validate(engine, &translated)
        })
    })
}

pub fn compile(bytes: &[u8]) -> wasmtime::Result<Module> {
    if let Some(module) =
        bundled().and_then(|directory| load(engine(), directory, bytes, PRECOMPILED))
    {
        return Ok(module);
    }
    if cfg!(target_os = "ios")
        && let Some(module) = crate::native::module(bytes)
    {
        return Ok(module);
    }
    let cache = CACHE.get();
    if let Some(module) = cache.and_then(|directory| load(engine(), directory, bytes, CACHED)) {
        return Ok(module);
    }
    let module =
        Module::new(engine(), bytes).or_else(|error| translated(engine(), bytes, error))?;
    if let Some(directory) = cache.filter(|_| bytes.len() >= CACHE_THRESHOLD) {
        let (directory, bytes, saved) = (directory.clone(), bytes.to_vec(), module.clone());
        std::thread::spawn(move || store(&directory, &bytes, &saved));
    }
    Ok(module)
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
        let module =
            load(pulley(), &directory, ANSWER, PRECOMPILED).expect("the precompiled module loads");
        let mut other = ANSWER.to_vec();
        other[32] = 0x2b;
        assert!(load(pulley(), &directory, &other, PRECOMPILED).is_none());
        std::fs::remove_dir_all(&directory).unwrap();
        let mut store = Store::new(pulley(), ());
        let instance = Instance::new(&mut store, &module, &[]).unwrap();
        let answer = instance.get_typed_func::<(), i32>(&mut store, "f").unwrap();
        assert_eq!(answer.call(&mut store, ()).unwrap(), 42);
    }

    fn atomics_module() -> Vec<u8> {
        use wasm_encoder::{
            CodeSection, EntityType, ExportKind, ExportSection, Function, FunctionSection,
            ImportSection, Instruction, MemArg, MemArgTarget, MemoryType, Ordering, TypeSection,
            ValType,
        };
        let arg = |align| MemArg {
            offset: 0,
            align,
            target: MemArgTarget::Memory(0),
            ordering: None,
        };
        let i32 = ValType::I32;
        let functions: [(&str, Vec<ValType>, ValType, Vec<Instruction>); 4] = [
            (
                "add",
                vec![i32, i32],
                i32,
                vec![Instruction::I32AtomicRmwAdd(arg(2))],
            ),
            (
                "cas",
                vec![i32, i32, i32],
                i32,
                vec![Instruction::I32AtomicRmwCmpxchg(arg(2))],
            ),
            (
                "xchg8",
                vec![i32, i32],
                i32,
                vec![
                    Instruction::AtomicFence(Ordering::SeqCst),
                    Instruction::I32AtomicRmw8XchgU(arg(0)),
                ],
            ),
            (
                "load64",
                vec![i32],
                ValType::I64,
                vec![Instruction::I64AtomicLoad(arg(3))],
            ),
        ];
        let mut types = TypeSection::new();
        let mut section = FunctionSection::new();
        let mut exports = ExportSection::new();
        let mut code = CodeSection::new();
        for (index, (name, params, result, body)) in functions.into_iter().enumerate() {
            let count = params.len() as u32;
            types.ty().function(params, [result]);
            section.function(index as u32);
            exports.export(name, ExportKind::Func, index as u32);
            let mut function = Function::new([]);
            for local in 0..count {
                function.instruction(&Instruction::LocalGet(local));
            }
            for instruction in &body {
                function.instruction(instruction);
            }
            function.instruction(&Instruction::End);
            code.function(&function);
        }
        let mut imports = ImportSection::new();
        imports.import(
            "env",
            "memory",
            EntityType::Memory(MemoryType {
                minimum: 1,
                maximum: Some(1),
                memory64: false,
                shared: true,
                page_size_log2: None,
            }),
        );
        let mut module = wasm_encoder::Module::new();
        module
            .section(&types)
            .section(&imports)
            .section(&section)
            .section(&exports)
            .section(&code);
        module.finish()
    }

    #[test]
    fn runs_atomics_on_pulley_across_threads() {
        use wasmtime::{MemoryType, SharedMemory};
        let module = Module::new(pulley(), atomics_module()).unwrap();
        let memory = SharedMemory::new(pulley(), MemoryType::shared(1, 1).unwrap()).unwrap();
        let threads: Vec<_> = (0..4)
            .map(|_| {
                let (module, memory) = (module.clone(), memory.clone());
                std::thread::spawn(move || {
                    let mut store = Store::new(pulley(), ());
                    let instance = Instance::new(&mut store, &module, &[memory.into()]).unwrap();
                    let add = instance
                        .get_typed_func::<(i32, i32), i32>(&mut store, "add")
                        .unwrap();
                    for _ in 0..10_000 {
                        add.call(&mut store, (8, 1)).unwrap();
                    }
                })
            })
            .collect();
        for thread in threads {
            thread.join().unwrap();
        }
        let mut store = Store::new(pulley(), ());
        let instance = Instance::new(&mut store, &module, &[memory.into()]).unwrap();
        let cas = instance
            .get_typed_func::<(i32, i32, i32), i32>(&mut store, "cas")
            .unwrap();
        let xchg8 = instance
            .get_typed_func::<(i32, i32), i32>(&mut store, "xchg8")
            .unwrap();
        let load64 = instance
            .get_typed_func::<i32, i64>(&mut store, "load64")
            .unwrap();
        assert_eq!(cas.call(&mut store, (8, 40_000, 7)).unwrap(), 40_000);
        assert_eq!(cas.call(&mut store, (8, 40_000, 9)).unwrap(), 7);
        assert_eq!(xchg8.call(&mut store, (12, 0x1ff)).unwrap(), 0);
        assert_eq!(xchg8.call(&mut store, (12, 3)).unwrap(), 0xff);
        assert_eq!(load64.call(&mut store, 8).unwrap(), (3 << 32) | 7);
        assert!(cas.call(&mut store, (9, 0, 0)).is_err());
    }

    #[test]
    fn grows_an_empty_shared_memory() {
        use wasmtime::{MemoryType, SharedMemory};
        let memory = SharedMemory::new(pulley(), MemoryType::shared(0, 4).unwrap()).unwrap();
        let grown = memory.grow(2);
        assert!(grown.is_ok(), "{grown:?}");
        assert_eq!(memory.data_size(), 2 << 16);
    }

    #[test]
    fn caches_compiled_modules() {
        let directory =
            std::env::temp_dir().join(format!("nativium-wasm-cache-{}", std::process::id()));
        let module = Module::new(engine(), ANSWER).unwrap();
        store(&directory, ANSWER, &module).unwrap();
        assert!(load(engine(), &directory, ANSWER, CACHED).is_some());
        std::fs::remove_dir_all(&directory).unwrap();
    }

    #[test]
    #[cfg(feature = "all-arch")]
    fn precompiles_for_android() {
        assert!(precompile_native(ANSWER, ANDROID).is_ok());
    }
}

#[cfg(test)]
mod suspend_tests {
    use wasmtime::{
        CallOutcome, Config, Engine, ExternRef, Func, FuncType, Global, Instance, Module,
        RootScope, Store, SuspendedCall, Val, ValType,
    };

    const SANDWICH: &[u8] = &[
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x06, 0x01, 0x60, 0x01, 0x7f, 0x01,
        0x7f, 0x02, 0x15, 0x02, 0x01, 0x6d, 0x05, 0x6f, 0x75, 0x74, 0x65, 0x72, 0x00, 0x00, 0x01,
        0x6d, 0x05, 0x69, 0x6e, 0x6e, 0x65, 0x72, 0x00, 0x00, 0x03, 0x04, 0x03, 0x00, 0x00, 0x00,
        0x07, 0x17, 0x03, 0x03, 0x74, 0x6f, 0x70, 0x00, 0x02, 0x06, 0x62, 0x6f, 0x74, 0x74, 0x6f,
        0x6d, 0x00, 0x03, 0x04, 0x64, 0x65, 0x65, 0x70, 0x00, 0x04, 0x0a, 0x24, 0x03, 0x09, 0x00,
        0x20, 0x00, 0x10, 0x00, 0x41, 0x01, 0x6a, 0x0b, 0x09, 0x00, 0x20, 0x00, 0x10, 0x01, 0x41,
        0x0a, 0x6a, 0x0b, 0x0e, 0x00, 0x20, 0x00, 0x10, 0x04, 0x1a, 0x20, 0x00, 0x41, 0x01, 0x6a,
        0x10, 0x04, 0x0b,
    ];

    const KEEP: &[u8] = &[
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x09, 0x02, 0x60, 0x00, 0x00, 0x60,
        0x01, 0x6f, 0x01, 0x6f, 0x02, 0x0b, 0x01, 0x01, 0x6d, 0x05, 0x70, 0x61, 0x75, 0x73, 0x65,
        0x00, 0x00, 0x03, 0x02, 0x01, 0x01, 0x07, 0x08, 0x01, 0x04, 0x6b, 0x65, 0x65, 0x70, 0x00,
        0x01, 0x0a, 0x08, 0x01, 0x06, 0x00, 0x10, 0x00, 0x20, 0x00, 0x0b,
    ];

    #[test]
    fn a_collection_keeps_the_refs_on_a_suspended_stack() {
        keeps(&Engine::new(&Config::new()).unwrap());
        keeps(super::pulley());
    }

    fn keeps(engine: &Engine) {
        let mut store = Store::new(engine, ());
        let pause = Func::new(
            &mut store,
            FuncType::new(engine, [], []),
            |mut caller, _, _| caller.suspend(),
        );
        let module = Module::new(engine, KEEP).unwrap();
        let instance = Instance::new(&mut store, &module, &[pause.into()]).unwrap();
        let keep = instance.get_func(&mut store, "keep").unwrap();
        let call = {
            let mut scope = RootScope::new(&mut store);
            let value = ExternRef::new(&mut scope, 1234u32).unwrap();
            let CallOutcome::Suspended(call) = keep
                .call_suspendable(&mut scope, &[Val::ExternRef(Some(value))])
                .unwrap()
            else {
                panic!("keep should suspend");
            };
            call
        };
        for _ in 0..3 {
            store.gc(None).unwrap();
            let mut scope = RootScope::new(&mut store);
            for index in 0..1000u32 {
                ExternRef::new(&mut scope, index).unwrap();
            }
        }
        let mut scope = RootScope::new(&mut store);
        let CallOutcome::Finished(values) = call.resume(&mut scope).unwrap() else {
            panic!("keep should finish");
        };
        let value = values[0].unwrap_externref().unwrap();
        let data = value.data(&scope).unwrap().unwrap();
        assert_eq!(data.downcast_ref::<u32>(), Some(&1234));
    }

    #[derive(Default)]
    struct Sandwich {
        bottom: Option<Func>,
        inner: Option<SuspendedCall>,
        value: i32,
    }

    #[test]
    fn a_suspendable_call_nests_inside_a_suspended_one() {
        sandwich(&Engine::new(&Config::new()).unwrap());
        sandwich(super::pulley());
    }

    fn sandwich(engine: &Engine) {
        let mut store = Store::new(engine, Sandwich::default());
        let ty = FuncType::new(engine, [ValType::I32], [ValType::I32]);
        let outer = Func::new(&mut store, ty.clone(), |mut caller, params, results| {
            let bottom = caller.data().bottom.unwrap();
            let CallOutcome::Suspended(inner) = bottom.call_suspendable(&mut caller, params)?
            else {
                panic!("bottom should suspend");
            };
            caller.data_mut().inner = Some(inner);
            caller.suspend()?;
            results[0] = Val::I32(caller.data().value);
            Ok(())
        });
        let inner = Func::new(&mut store, ty, |mut caller, params, results| {
            caller.suspend()?;
            results[0] = Val::I32(params[0].unwrap_i32() * caller.data().value);
            Ok(())
        });
        let module = Module::new(engine, SANDWICH).unwrap();
        let instance = Instance::new(&mut store, &module, &[outer.into(), inner.into()]).unwrap();
        let top = instance.get_func(&mut store, "top").unwrap();
        store.data_mut().bottom = instance.get_func(&mut store, "bottom");
        let CallOutcome::Suspended(outer_call) =
            top.call_suspendable(&mut store, &[Val::I32(4)]).unwrap()
        else {
            panic!("top should suspend");
        };
        store.data_mut().value = 5;
        let inner_call = store.data_mut().inner.take().unwrap();
        let CallOutcome::Finished(values) = inner_call.resume(&mut store).unwrap() else {
            panic!("bottom should finish");
        };
        assert_eq!(values[0].unwrap_i32(), 30);
        store.data_mut().value = 30;
        let CallOutcome::Finished(values) = outer_call.resume(&mut store).unwrap() else {
            panic!("top should finish");
        };
        assert_eq!(values[0].unwrap_i32(), 31);
        let deep = instance.get_func(&mut store, "deep").unwrap();
        assert!(deep.call_suspendable(&mut store, &[Val::I32(0)]).is_err());
        let CallOutcome::Suspended(_) = top.call_suspendable(&mut store, &[Val::I32(1)]).unwrap()
        else {
            panic!("top should suspend");
        };
    }

    const TWICE: &[u8] = &[
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x60, 0x00, 0x01, 0x7f,
        0x60, 0x00, 0x00, 0x02, 0x07, 0x01, 0x01, 0x6d, 0x01, 0x66, 0x00, 0x00, 0x03, 0x03, 0x02,
        0x01, 0x00, 0x06, 0x06, 0x01, 0x7f, 0x01, 0x41, 0x00, 0x0b, 0x07, 0x0d, 0x03, 0x01, 0x67,
        0x03, 0x00, 0x01, 0x72, 0x00, 0x01, 0x01, 0x76, 0x00, 0x02, 0x0a, 0x1a, 0x02, 0x10, 0x00,
        0x23, 0x00, 0x10, 0x00, 0x6a, 0x24, 0x00, 0x23, 0x00, 0x10, 0x00, 0x6a, 0x24, 0x00, 0x0b,
        0x07, 0x00, 0x23, 0x00, 0x41, 0x01, 0x6a, 0x0b,
    ];

    #[test]
    fn a_suspended_call_releases_the_store() {
        suspends(&Engine::new(&Config::new()).unwrap());
    }

    #[test]
    fn a_suspended_pulley_call_releases_the_store() {
        suspends(super::pulley());
    }

    fn suspends(engine: &Engine) {
        let engine = engine.clone();
        let mut store = Store::new(&engine, 0i32);
        let ty = FuncType::new(&engine, [], [ValType::I32]);
        let import = Func::new(&mut store, ty, |mut caller, _, results| {
            caller.suspend()?;
            results[0] = Val::I32(*caller.data());
            Ok(())
        });
        let module = Module::new(&engine, TWICE).unwrap();
        let instance = Instance::new(&mut store, &module, &[import.into()]).unwrap();
        let run = instance.get_func(&mut store, "r").unwrap();
        let peek = instance.get_func(&mut store, "v").unwrap();
        let global: Global = instance.get_global(&mut store, "g").unwrap();
        let CallOutcome::Suspended(first) = run.call_suspendable(&mut store, &[]).unwrap() else {
            panic!("the call should suspend");
        };
        let mut results = [Val::I32(0)];
        peek.call(&mut store, &[], &mut results).unwrap();
        assert_eq!(results[0].unwrap_i32(), 1);
        assert_eq!(global.get(&mut store).unwrap_i32(), 0);
        *store.data_mut() = 20;
        let CallOutcome::Suspended(second) = first.resume(&mut store).unwrap() else {
            panic!("the call should suspend again");
        };
        assert_eq!(global.get(&mut store).unwrap_i32(), 20);
        *store.data_mut() = 3;
        let CallOutcome::Finished(values) = second.resume(&mut store).unwrap() else {
            panic!("the call should finish");
        };
        assert!(values.is_empty());
        assert_eq!(global.get(&mut store).unwrap_i32(), 23);
        assert!(run.call(&mut store, &[], &mut []).is_err());
        let CallOutcome::Suspended(_) = run.call_suspendable(&mut store, &[]).unwrap() else {
            panic!("the call should suspend");
        };
    }
}
