use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
#[cfg(unix)]
use std::sync::Arc;
use std::sync::{
    OnceLock,
    atomic::{AtomicU64, Ordering},
};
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
    config.wasm_threads(!matches!(target, Target::Pulley));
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

fn hex(digest: &[u8]) -> String {
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn key(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

pub fn cached_name(bytes: &[u8], code: &[u8]) -> String {
    format!("{}.{}.{CACHED}", key(bytes), key(code))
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

fn file_digest(file: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(file)?;
    let mut digest = Sha256::new();
    let mut buffer = vec![0; 1 << 18];
    loop {
        match file.read(&mut buffer)? {
            0 => return Ok(hex(&digest.finalize())),
            length => digest.update(&buffer[..length]),
        }
    }
}

fn load_cached(engine: &Engine, directory: &Path, bytes: &[u8]) -> Option<Module> {
    let start = format!("{}.", key(bytes));
    let end = format!(".{CACHED}");
    for entry in std::fs::read_dir(directory).ok()?.flatten() {
        let name = entry.file_name();
        let Some(digest) = name
            .to_str()
            .and_then(|name| name.strip_prefix(&start)?.strip_suffix(&end))
        else {
            continue;
        };
        let file = entry.path();
        if file_digest(&file).is_ok_and(|found| found == digest)
            && let Ok(module) = unsafe { Module::deserialize_file(engine, &file) }
        {
            return Some(module);
        }
        let _ = std::fs::remove_file(&file);
    }
    None
}

pub fn set_cache_directory(directory: PathBuf) {
    let _ = CACHE.set(directory);
}

fn store(directory: &Path, bytes: &[u8], module: &Module) -> std::io::Result<()> {
    static WRITES: AtomicU64 = AtomicU64::new(0);
    std::fs::create_dir_all(directory)?;
    let code = module.serialize().map_err(std::io::Error::other)?;
    let name = cached_name(bytes, &code);
    let write = WRITES.fetch_add(1, Ordering::Relaxed);
    let partial = directory.join(format!("{name}.{}-{write}.partial", std::process::id()));
    std::fs::File::create(&partial)
        .and_then(|mut file| {
            file.write_all(&code)?;
            file.sync_all()
        })
        .and_then(|()| std::fs::rename(&partial, directory.join(name)))
        .inspect_err(|_| {
            let _ = std::fs::remove_file(&partial);
        })?;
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
    if cfg!(target_os = "ios") && crate::native::module(bytes).is_some() {
        return Ok(());
    }
    Module::validate(engine(), bytes).or_else(|error| {
        crate::legacy::translate(bytes).map_or(Err(error), |translated| {
            Module::validate(engine(), &translated)
        })
    })
}

pub fn compile(bytes: &[u8]) -> wasmtime::Result<Module> {
    compile_with(CACHE.get().map(PathBuf::as_path), bytes)
}

fn compile_with(cache: Option<&Path>, bytes: &[u8]) -> wasmtime::Result<Module> {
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
    if let Some(module) = cache.and_then(|directory| load_cached(engine(), directory, bytes)) {
        return Ok(module);
    }
    let module =
        Module::new(engine(), bytes).or_else(|error| translated(engine(), bytes, error))?;
    if let Some(directory) = cache.filter(|_| bytes.len() >= CACHE_THRESHOLD) {
        let (directory, bytes, saved) = (directory.to_owned(), bytes.to_vec(), module.clone());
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
    fn pulley_rejects_threads() {
        assert!(Module::new(pulley(), atomics_module()).is_err());
        assert!(Module::new(engine(), atomics_module()).is_ok());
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
        assert!(load_cached(engine(), &directory, ANSWER).is_some());
        std::fs::remove_dir_all(&directory).unwrap();
    }

    fn large_module(answer: i32) -> Vec<u8> {
        use wasm_encoder::{
            CodeSection, ExportKind, ExportSection, Function, FunctionSection, Instruction,
            TypeSection, ValType,
        };
        const FUNCTIONS: u32 = 400;
        let mut types = TypeSection::new();
        types.ty().function([], [ValType::I32]);
        let mut section = FunctionSection::new();
        let mut code = CodeSection::new();
        for index in 0..=FUNCTIONS {
            section.function(0);
            let mut function = Function::new([]);
            if index < FUNCTIONS {
                function.instruction(&Instruction::Call(index + 1));
                for step in 0..100 {
                    function.instruction(&Instruction::I32Const(answer + step));
                    function.instruction(&Instruction::I32Xor);
                }
                for step in 0..100 {
                    function.instruction(&Instruction::I32Const(answer + step));
                    function.instruction(&Instruction::I32Xor);
                }
            } else {
                function.instruction(&Instruction::I32Const(answer));
            }
            function.instruction(&Instruction::End);
            code.function(&function);
        }
        let mut exports = ExportSection::new();
        exports.export("f", ExportKind::Func, 0);
        let mut module = wasm_encoder::Module::new();
        module
            .section(&types)
            .section(&section)
            .section(&exports)
            .section(&code);
        let bytes = module.finish();
        assert!(bytes.len() >= CACHE_THRESHOLD);
        bytes
    }

    fn answer(module: &Module) -> i32 {
        let mut store = Store::new(module.engine(), ());
        let instance = Instance::new(&mut store, module, &[]).unwrap();
        let function = instance.get_typed_func::<(), i32>(&mut store, "f").unwrap();
        function.call(&mut store, ()).unwrap()
    }

    fn eventually(done: impl Fn() -> bool) -> bool {
        (0..1000).any(|_| {
            done() || {
                std::thread::sleep(std::time::Duration::from_millis(20));
                false
            }
        })
    }

    fn cached_file(directory: &Path, bytes: &[u8]) -> PathBuf {
        let start = key(bytes);
        let find = || {
            let mut paths = std::fs::read_dir(directory).ok()?.flatten();
            paths.find_map(|entry| {
                let name = entry.file_name().into_string().unwrap();
                (name.starts_with(&start) && name.ends_with(CACHED)).then(|| entry.path())
            })
        };
        assert!(eventually(|| find().is_some()), "the module is cached");
        find().unwrap()
    }

    #[test]
    fn a_damaged_cache_file_is_compiled_again() {
        let directory =
            std::env::temp_dir().join(format!("nativium-wasm-damaged-{}", std::process::id()));
        type Damage = fn(&mut Vec<u8>);
        let damages: [(&str, Damage); 2] = [
            ("cut in half", |code| code.truncate(code.len() / 2)),
            ("a part never written", |code| {
                let length = code.len();
                code[length / 4..length / 2].fill(0);
            }),
        ];
        for (expected, (name, damage)) in (1000..).zip(damages) {
            let bytes = large_module(expected);
            let run = || answer(&compile_with(Some(&directory), &bytes).unwrap());
            assert_eq!(run(), expected);
            let file = cached_file(&directory, &bytes);
            let good = std::fs::read(&file).unwrap();
            let mut code = good.clone();
            damage(&mut code);
            std::fs::remove_file(&file).unwrap();
            std::fs::write(&file, code).unwrap();
            assert_eq!(run(), expected, "{name}");
            assert!(
                eventually(|| std::fs::read(&file).is_ok_and(|code| code == good)),
                "{name}"
            );
        }
        std::fs::remove_dir_all(&directory).unwrap();
    }

    #[test]
    fn threads_that_compile_one_module_at_once_cache_it_whole() {
        let directory =
            std::env::temp_dir().join(format!("nativium-wasm-writers-{}", std::process::id()));
        for expected in 2000..2005 {
            let bytes = large_module(expected);
            let run = || answer(&compile_with(Some(&directory), &bytes).unwrap());
            let start = std::sync::Barrier::new(4);
            std::thread::scope(|scope| {
                for _ in 0..4 {
                    scope.spawn(|| {
                        start.wait();
                        for _ in 0..10 {
                            assert_eq!(run(), expected);
                        }
                    });
                }
            });
            cached_file(&directory, &bytes);
            assert_eq!(run(), expected);
        }
        assert!(eventually(|| {
            std::fs::read_dir(&directory)
                .unwrap()
                .flatten()
                .all(|entry| entry.path().extension().unwrap() == CACHED)
        }));
        std::fs::remove_dir_all(&directory).unwrap();
    }

    #[test]
    #[cfg(feature = "all-arch")]
    fn precompiles_for_android() {
        assert!(precompile_native(ANSWER, ANDROID).is_ok());
    }
}
