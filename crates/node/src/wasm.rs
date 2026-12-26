use napi::bindgen_prelude::{Buffer, Result, Uint8Array, Uint32Array, Unknown};
use napi::{Env, JsValue, sys};
use napi_derive::napi;
use nativium_wasm::{Context, STATUS_THROWN};
use std::cell::Cell;
use std::ffi::c_void;
use std::ptr;

struct User {
    env: Cell<sys::napi_env>,
    callback: sys::napi_ref,
}

unsafe extern "C" fn call_import(user: *mut c_void, import: u32, base: u32) -> u32 {
    let user = unsafe { &*(user as *const User) };
    let env = user.env.get();
    unsafe {
        let mut callback = ptr::null_mut();
        let mut receiver = ptr::null_mut();
        let mut args = [ptr::null_mut(); 2];
        let mut result = ptr::null_mut();
        let mut status = STATUS_THROWN;
        if sys::napi_get_reference_value(env, user.callback, &mut callback) != sys::Status::napi_ok
            || sys::napi_get_undefined(env, &mut receiver) != sys::Status::napi_ok
            || sys::napi_create_uint32(env, import, &mut args[0]) != sys::Status::napi_ok
            || sys::napi_create_uint32(env, base, &mut args[1]) != sys::Status::napi_ok
            || sys::napi_call_function(env, receiver, callback, 2, args.as_ptr(), &mut result)
                != sys::Status::napi_ok
            || sys::napi_get_value_uint32(env, result, &mut status) != sys::Status::napi_ok
        {
            return STATUS_THROWN;
        }
        status
    }
}

#[cfg(not(windows))]
enum V8Backing {
    Resizable(crate::v8::ResizableBuffer),
    Growable(crate::v8::GrowableShared),
}

#[cfg(not(windows))]
impl V8Backing {
    unsafe fn value(&self) -> sys::napi_value {
        match self {
            Self::Resizable(buffer) => pin(unsafe { buffer.value() }),
            Self::Growable(buffer) => unsafe { buffer.value() },
        }
    }
}

#[cfg(not(windows))]
unsafe impl Send for V8Backing {}

#[cfg(not(windows))]
impl nativium_wasm::linear::Backing for V8Backing {
    fn raw(&self) -> *mut c_void {
        ptr::from_ref(self).cast_mut().cast()
    }

    fn data(&self) -> *mut u8 {
        match self {
            Self::Resizable(buffer) => buffer.data(),
            Self::Growable(buffer) => buffer.data(),
        }
    }

    fn resize(&mut self, length: usize) -> bool {
        match self {
            Self::Resizable(buffer) => buffer.resize(length),
            Self::Growable(buffer) => buffer.grow(length),
        }
    }
}

#[cfg(not(windows))]
fn allocate(
    length: usize,
    maximum: usize,
    shared: bool,
) -> Option<Box<dyn nativium_wasm::linear::Backing>> {
    let backing = if shared {
        V8Backing::Growable(unsafe { crate::v8::GrowableShared::new(length, maximum) }?)
    } else {
        V8Backing::Resizable(unsafe { crate::v8::ResizableBuffer::new(length, maximum) }?)
    };
    Some(Box::new(backing))
}

#[cfg(not(windows))]
fn pin(value: sys::napi_value) -> sys::napi_value {
    unsafe { crate::v8::set_detachable(value, false) };
    value
}

unsafe extern "C" fn keep(_env: sys::napi_env, _data: *mut c_void, _hint: *mut c_void) {}

fn external(env: &Env, data: *mut u8, len: usize) -> Result<Unknown<'static>> {
    let raw = env.raw();
    let mut value = ptr::null_mut();
    let status = if data.is_null() || len == 0 {
        unsafe { sys::napi_create_arraybuffer(raw, 0, ptr::null_mut(), &mut value) }
    } else {
        unsafe {
            sys::napi_create_external_arraybuffer(
                raw,
                data.cast(),
                len,
                Some(keep),
                ptr::null_mut(),
                &mut value,
            )
        }
    };
    if status != sys::Status::napi_ok {
        return Err(napi::Error::from_reason("couldn't create an ArrayBuffer"));
    }
    Ok(unsafe { Unknown::from_raw_unchecked(raw, value) })
}

#[cfg(not(windows))]
fn memory_external(env: &Env, data: *mut u8, len: usize) -> Result<Unknown<'static>> {
    let value = pin(unsafe { crate::v8::borrowed_array_buffer(data, len) });
    Ok(unsafe { Unknown::from_raw_unchecked(env.raw(), value) })
}

#[cfg(windows)]
fn memory_external(env: &Env, data: *mut u8, len: usize) -> Result<Unknown<'static>> {
    external(env, data, len)
}

#[napi]
pub struct WasmContext {
    context: *mut Context,
    user: Box<User>,
}

impl Drop for WasmContext {
    fn drop(&mut self) {
        unsafe { nativium_wasm::sn_wasm_free(self.context) };
    }
}

impl WasmContext {
    #[allow(clippy::mut_from_ref)]
    fn inner(&self, env: &Env) -> &mut Context {
        self.user.env.set(env.raw());
        unsafe { &mut *self.context }
    }
}

#[napi]
impl WasmContext {
    #[napi(constructor)]
    pub fn new(env: Env, callback: Unknown, can_block: bool) -> Result<Self> {
        let mut reference = ptr::null_mut();
        let status =
            unsafe { sys::napi_create_reference(env.raw(), callback.raw(), 1, &mut reference) };
        if status != sys::Status::napi_ok {
            return Err(napi::Error::from_reason(
                "couldn't keep the import callback",
            ));
        }
        let mut user = Box::new(User {
            env: Cell::new(env.raw()),
            callback: reference,
        });
        #[cfg(not(windows))]
        unsafe {
            crate::v8::capture_resize();
            nativium_wasm::linear::set_allocator(allocate);
            nativium_wasm::sn_wasm_set_waiters(
                crate::v8::nativium_v8_wait,
                crate::v8::nativium_v8_notify,
            );
        }
        let pointer = (&mut *user as *mut User).cast::<c_void>();
        let context = unsafe { nativium_wasm::sn_wasm_new(Some(call_import), pointer, can_block) };
        Ok(WasmContext { context, user })
    }

    #[napi]
    pub fn scratch(&self, env: Env) -> Result<Unknown<'static>> {
        let scratch = self.inner(&env).scratch();
        let len = std::mem::size_of_val(scratch);
        external(&env, scratch.as_mut_ptr().cast(), len)
    }

    #[napi]
    pub fn text(&self, env: Env) -> String {
        self.inner(&env).text().to_string()
    }

    #[napi]
    pub fn validate(&self, env: Env, bytes: Uint8Array) -> bool {
        self.inner(&env).validate(&bytes)
    }

    #[napi]
    pub fn compile(&self, env: Env, bytes: Uint8Array) -> u32 {
        self.inner(&env).compile(&bytes)
    }

    #[napi]
    pub fn compile_start(&self, env: Env, bytes: Uint8Array) -> f64 {
        self.inner(&env).compile_start(&bytes) as f64
    }

    #[napi]
    pub fn array_length(&self, env: Env, handle: u32) -> f64 {
        self.inner(&env).array_length(handle)
    }

    #[napi]
    pub fn array_copy(
        &self,
        env: Env,
        handle: u32,
        start: u32,
        count: u32,
        base: u32,
        is_write: bool,
    ) -> bool {
        self.inner(&env)
            .array_copy(handle, start, count, base, is_write)
    }

    #[napi]
    pub fn compile_poll(&self, env: Env, job: f64) -> f64 {
        self.inner(&env).compile_poll(job as u64) as f64
    }

    #[napi]
    pub fn describe(&self, env: Env, module: u32) -> bool {
        self.inner(&env).describe(module)
    }

    #[napi]
    pub fn instantiate(&self, env: Env, module: u32, base: u32) -> bool {
        self.inner(&env).instantiate(module, base)
    }

    #[napi]
    pub fn func_type(&self, env: Env, func: u32) -> bool {
        self.inner(&env).func_type(func)
    }

    #[napi]
    pub fn invoke(&self, env: Env, func: u32, base: u32) -> u32 {
        self.inner(&env).invoke(func, base)
    }

    #[napi]
    pub fn release(&self, env: Env, handle: u32) {
        self.inner(&env).release(handle);
    }

    #[napi]
    pub fn released(&self, env: Env) -> Uint32Array {
        Uint32Array::new(self.inner(&env).released())
    }

    #[napi]
    pub fn memory_new(
        &self,
        env: Env,
        initial: f64,
        maximum: f64,
        index64: bool,
        shared: bool,
    ) -> u32 {
        let maximum = if maximum < 0.0 {
            None
        } else {
            Some(maximum as u64)
        };
        self.inner(&env)
            .memory_new(initial as u64, maximum, index64, shared)
    }

    #[napi]
    pub fn memory_buffer(&self, env: Env, memory: u32) -> Result<Unknown<'static>> {
        let context = self.inner(&env);
        let (data, len) = context.memory_data(memory);
        match context.memory_owner(memory) {
            #[cfg(not(windows))]
            Some(owner) => {
                let value = unsafe { crate::v8::external_shared_array_buffer(data, len, owner) };
                Ok(unsafe { Unknown::from_raw_unchecked(env.raw(), value) })
            }
            _ => memory_external(&env, data, len),
        }
    }

    #[napi]
    pub fn memory_resizable(&self, env: Env, memory: u32) -> Result<Unknown<'static>> {
        #[cfg(windows)]
        {
            let _ = (env, memory);
            Err(napi::Error::from_reason(
                "WebAssembly.Memory.prototype.toResizableBuffer isn't supported on the Windows headless host",
            ))
        }
        #[cfg(not(windows))]
        {
            if let Some(region) = self.inner(&env).memory_region(memory)
                && region.backing != 0
            {
                let backing = unsafe { &*(region.backing as *const V8Backing) };
                let value = unsafe { backing.value() };
                return Ok(unsafe { Unknown::from_raw_unchecked(env.raw(), value) });
            }
            let mut null = ptr::null_mut();
            unsafe { sys::napi_get_null(env.raw(), &mut null) };
            Ok(unsafe { Unknown::from_raw_unchecked(env.raw(), null) })
        }
    }

    #[napi]
    pub fn memory_resize(&self, env: Env, memory: u32, length: f64) -> bool {
        self.inner(&env).memory_resize(memory, length as u64)
    }

    #[napi]
    pub fn detach(&self, buffer: Unknown<'_>) -> bool {
        #[cfg(not(windows))]
        return unsafe { crate::v8::detach(buffer.raw()) };
        #[cfg(windows)]
        false
    }

    #[napi]
    pub fn is_detachable(&self, buffer: Unknown<'_>) -> bool {
        #[cfg(not(windows))]
        return unsafe { crate::v8::is_detachable(buffer.raw()) };
        #[cfg(windows)]
        true
    }

    #[napi]
    pub fn custom_sections(&self, env: Env, module: u32, name: String) -> bool {
        self.inner(&env).custom_sections(module, &name)
    }

    #[napi]
    pub fn share(&self, env: Env, handle: u32) -> f64 {
        self.inner(&env).share(handle) as f64
    }

    #[napi]
    pub fn adopt(&self, env: Env, token: f64) -> u32 {
        self.inner(&env).adopt(token as u64)
    }

    #[napi]
    pub fn memory_grow(&self, env: Env, memory: u32, delta: f64) -> f64 {
        self.inner(&env).memory_grow(memory, delta as u64) as f64
    }

    #[napi]
    pub fn memory_type(&self, env: Env, memory: u32) -> bool {
        self.inner(&env).memory_type(memory)
    }

    #[napi]
    pub fn js_tag(&self, env: Env) -> u32 {
        self.inner(&env).js_tag()
    }

    #[napi]
    pub fn tag_new(&self, env: Env, params: String) -> u32 {
        self.inner(&env).tag_new(&params)
    }

    #[napi]
    pub fn tag_type(&self, env: Env, tag: u32) -> bool {
        self.inner(&env).tag_type(tag)
    }

    #[napi]
    pub fn exception_new(&self, env: Env, tag: u32, base: u32) -> u32 {
        self.inner(&env).exception_new(tag, base)
    }

    #[napi]
    pub fn exception_tag(&self, env: Env, exception: u32) -> u32 {
        self.inner(&env).exception_tag(exception)
    }

    #[napi]
    pub fn exception_get(&self, env: Env, exception: u32, index: u32, base: u32) -> u32 {
        self.inner(&env).exception_get(exception, index, base)
    }

    #[napi]
    pub fn global_new(&self, env: Env, ty: String, mutable: bool, base: u32) -> u32 {
        self.inner(&env).global_new(&ty, mutable, base)
    }

    #[napi]
    pub fn global_type(&self, env: Env, global: u32) -> bool {
        self.inner(&env).global_type(global)
    }

    #[napi]
    pub fn global_get(&self, env: Env, global: u32, base: u32) -> u32 {
        self.inner(&env).global_get(global, base)
    }

    #[napi]
    pub fn global_set(&self, env: Env, global: u32, base: u32) -> u32 {
        self.inner(&env).global_set(global, base)
    }

    #[napi]
    pub fn table_new(
        &self,
        env: Env,
        element: String,
        initial: f64,
        maximum: f64,
        index64: bool,
        base: u32,
    ) -> u32 {
        let maximum = if maximum < 0.0 {
            None
        } else {
            Some(maximum as u64)
        };
        self.inner(&env)
            .table_new(&element, initial as u64, maximum, index64, base)
    }

    #[napi]
    pub fn table_type(&self, env: Env, table: u32) -> bool {
        self.inner(&env).table_type(table)
    }

    #[napi]
    pub fn table_size(&self, env: Env, table: u32) -> f64 {
        self.inner(&env).table_size(table) as f64
    }

    #[napi]
    pub fn table_get(&self, env: Env, table: u32, index: f64, base: u32) -> u32 {
        self.inner(&env).table_get(table, index as u64, base)
    }

    #[napi]
    pub fn table_set(&self, env: Env, table: u32, index: f64, base: u32) -> u32 {
        self.inner(&env).table_set(table, index as u64, base)
    }

    #[napi]
    pub fn table_grow(&self, env: Env, table: u32, delta: f64, base: u32) -> f64 {
        self.inner(&env).table_grow(table, delta as u64, base) as f64
    }
}

#[napi(object)]
pub struct WasmPrecompiled {
    pub key: String,
    pub name: String,
    pub code: Buffer,
}

#[napi]
pub fn wasm_precompile_native(bytes: Uint8Array, triple: String) -> Option<WasmPrecompiled> {
    let code = nativium_wasm::precompile_native(&bytes, &triple).ok()?;
    Some(WasmPrecompiled {
        key: nativium_wasm::key(&bytes),
        name: nativium_wasm::cached_name(&bytes, &code),
        code: code.into(),
    })
}

#[napi]
pub fn wasm_precompile(bytes: Uint8Array) -> Option<WasmPrecompiled> {
    let code = nativium_wasm::precompile(&bytes).ok()?;
    let key = nativium_wasm::key(&bytes);
    Some(WasmPrecompiled {
        name: format!("{key}.{}", nativium_wasm::PRECOMPILED),
        key,
        code: code.into(),
    })
}
