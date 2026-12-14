use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, OnceLock};
use wasmtime::{Engine, Module};

static MODULES: LazyLock<Mutex<HashMap<String, Option<Module>>>> = LazyLock::new(Default::default);

#[cfg(target_os = "ios")]
mod signed {
    use std::ptr::NonNull;
    use wasmtime::{CustomCodeMemory, Engine, Module};

    #[repr(C)]
    struct Entry {
        code: *const u8,
        length: u64,
        key: [u8; 64],
    }

    unsafe extern "C" {
        fn _dyld_get_image_header(index: u32) -> *const u8;
        fn getsectiondata(
            header: *const u8,
            segment: *const std::ffi::c_char,
            section: *const std::ffi::c_char,
            size: *mut std::ffi::c_ulong,
        ) -> *mut u8;
    }

    struct Signed;

    impl CustomCodeMemory for Signed {
        fn required_alignment(&self) -> usize {
            1 << 14
        }

        fn publish_executable(&self, _ptr: *const u8, _len: usize) -> wasmtime::Result<()> {
            Ok(())
        }

        fn unpublish_executable(&self, _ptr: *const u8, _len: usize) -> wasmtime::Result<()> {
            Ok(())
        }
    }

    pub fn configure(config: &mut wasmtime::Config) {
        config.with_custom_code_memory(Some(std::sync::Arc::new(Signed)));
    }

    fn table() -> Option<(*mut u8, usize)> {
        let mut size = 0;
        let table = unsafe {
            getsectiondata(
                _dyld_get_image_header(0),
                c"__DATA".as_ptr(),
                c"__wasmtable".as_ptr(),
                &mut size,
            )
        };
        if table.is_null() || size < 8 {
            return None;
        }
        let count = unsafe { *table.cast::<u64>() } as usize;
        (count > 0).then_some((table, count))
    }

    pub fn linked() -> bool {
        table().is_some()
    }

    pub fn load(engine: &Engine, key: &str) -> Option<Module> {
        let (table, count) = table()?;
        let entries = unsafe {
            std::slice::from_raw_parts(table.cast::<u64>().add(1).cast::<Entry>(), count)
        };
        let entry = entries.iter().find(|entry| entry.key == key.as_bytes())?;
        let code = NonNull::slice_from_raw_parts(
            NonNull::new(entry.code.cast_mut())?,
            entry.length as usize,
        );
        unsafe { Module::deserialize_raw(engine, code) }.ok()
    }
}

pub fn engine() -> &'static Engine {
    static ENGINE: OnceLock<Engine> = OnceLock::new();
    ENGINE.get_or_init(|| {
        #[cfg(target_os = "ios")]
        let config = {
            let triple = if cfg!(target_abi = "sim") {
                crate::engine::IOS_SIMULATOR
            } else {
                crate::engine::IOS_DEVICE
            };
            let mut config = crate::engine::native_config(triple);
            signed::configure(&mut config);
            config
        };
        #[cfg(not(target_os = "ios"))]
        let config = crate::engine::host_config();
        Engine::new(&config).expect("the engine configuration is valid")
    })
}

fn load(bytes: &[u8], key: &str) -> Option<Module> {
    #[cfg(target_os = "ios")]
    {
        let _ = bytes;
        signed::load(engine(), key)
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = key;
        std::env::var_os("NATIVIUM_WASM_NATIVE")?;
        Module::new(engine(), bytes)
            .or_else(|error| {
                crate::legacy::translate(bytes)
                    .map_or(Err(error), |translated| Module::new(engine(), &translated))
            })
            .ok()
    }
}

#[cfg(target_os = "ios")]
pub fn linked() -> bool {
    static LINKED: OnceLock<bool> = OnceLock::new();
    *LINKED.get_or_init(signed::linked)
}

pub fn module(bytes: &[u8]) -> Option<Module> {
    let key = crate::engine::key(bytes);
    let mut modules = MODULES.lock().ok()?;
    modules
        .entry(key)
        .or_insert_with_key(|key| load(bytes, key))
        .clone()
}
