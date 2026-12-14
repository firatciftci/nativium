use crate::{Context, ImportCallback, SLOTS};
use std::ffi::c_void;

unsafe fn context<'a>(context: *mut Context) -> &'a mut Context {
    unsafe { &mut *context }
}

unsafe fn bytes<'a>(data: *const u8, len: usize) -> &'a [u8] {
    if data.is_null() {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(data, len) }
    }
}

unsafe fn text<'a>(data: *const u8, len: usize) -> &'a str {
    std::str::from_utf8(unsafe { bytes(data, len) }).unwrap_or("")
}

fn maximum(value: f64) -> Option<u64> {
    if value < 0.0 {
        None
    } else {
        Some(value as u64)
    }
}

/// # Safety
/// `user` is passed back to `callback` unchanged.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_new(
    callback: Option<ImportCallback>,
    user: *mut c_void,
    can_block: bool,
) -> *mut Context {
    crate::waiters::install(can_block);
    Box::into_raw(Context::new(callback, user))
}

/// # Safety
/// `directory` is a NUL-terminated UTF-8 path.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_set_cache_directory(directory: *const std::ffi::c_char) {
    if directory.is_null() {
        return;
    }
    if let Ok(path) = unsafe { std::ffi::CStr::from_ptr(directory) }.to_str() {
        crate::engine::set_cache_directory(path.into());
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_wasm_set_waiters(wait: crate::waiters::Wait, notify: crate::waiters::Notify) {
    crate::waiters::set_waiters(wait, notify);
}

/// # Safety
/// `context` came from `sn_wasm_new` and isn't used afterward.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_free(context: *mut Context) {
    if !context.is_null() {
        drop(unsafe { Box::from_raw(context) });
    }
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_scratch(context: *mut Context, length: *mut usize) -> *mut u64 {
    unsafe { *length = SLOTS };
    unsafe { self::context(context) }.scratch().as_mut_ptr()
}

/// # Safety
/// `context` came from `sn_wasm_new`; the text stays valid until the next call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_text(context: *mut Context, length: *mut usize) -> *const u8 {
    let text = unsafe { self::context(context) }.text();
    unsafe { *length = text.len() };
    text.as_ptr()
}

/// # Safety
/// `data` points to `len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_validate(
    context: *mut Context,
    data: *const u8,
    len: usize,
) -> bool {
    unsafe { self::context(context).validate(bytes(data, len)) }
}

/// # Safety
/// `data` points to `len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_compile(
    context: *mut Context,
    data: *const u8,
    len: usize,
) -> u32 {
    unsafe { self::context(context).compile(bytes(data, len)) }
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_describe(context: *mut Context, module: u32) -> bool {
    unsafe { self::context(context) }.describe(module)
}

/// # Safety
/// `data` points to `len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_compile_start(
    context: *mut Context,
    data: *const u8,
    len: usize,
) -> f64 {
    unsafe { self::context(context).compile_start(bytes(data, len)) as f64 }
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_array_length(context: *mut Context, handle: u32) -> f64 {
    unsafe { self::context(context) }.array_length(handle)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_array_copy(
    context: *mut Context,
    handle: u32,
    start: u32,
    count: u32,
    base: u32,
    is_write: bool,
) -> bool {
    unsafe { self::context(context) }.array_copy(handle, start, count, base, is_write)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_compile_poll(context: *mut Context, job: f64) -> f64 {
    unsafe { self::context(context) }.compile_poll(job as u64) as f64
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_instantiate(
    context: *mut Context,
    module: u32,
    base: u32,
) -> bool {
    unsafe { self::context(context) }.instantiate(module, base)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_func_type(context: *mut Context, func: u32) -> bool {
    unsafe { self::context(context) }.func_type(func)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_invoke(context: *mut Context, func: u32, base: u32) -> u32 {
    unsafe { self::context(context) }.invoke(func, base)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_invoke_suspendable(
    context: *mut Context,
    func: u32,
    base: u32,
) -> u32 {
    unsafe { self::context(context) }.invoke_suspendable(func, base)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_resume(
    context: *mut Context,
    call: u32,
    status: u32,
    base: u32,
    width: u32,
) -> u32 {
    unsafe { self::context(context) }.resume(call, status, base, width)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_release(context: *mut Context, handle: u32) {
    unsafe { self::context(context) }.release(handle);
}

/// # Safety
/// `out` has room for `capacity` values.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_released(
    context: *mut Context,
    out: *mut u32,
    capacity: usize,
) -> usize {
    let released = unsafe { self::context(context) }.released();
    let count = released.len().min(capacity);
    for (index, id) in released.iter().take(count).enumerate() {
        unsafe { *out.add(index) = *id };
    }
    count
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_memory_new(
    context: *mut Context,
    initial: f64,
    maximum: f64,
    index64: bool,
    shared: bool,
) -> u32 {
    unsafe { self::context(context) }.memory_new(
        initial as u64,
        self::maximum(maximum),
        index64,
        shared,
    )
}

/// # Safety
/// `context` came from `sn_wasm_new`. Pass a non-null result to
/// `sn_wasm_owner_free` once nothing uses the memory.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_memory_owner(context: *mut Context, memory: u32) -> *mut c_void {
    match unsafe { self::context(context) }.memory_owner(memory) {
        Some(owner) => Box::into_raw(Box::new(owner)).cast(),
        None => std::ptr::null_mut(),
    }
}

#[repr(C)]
pub struct Region {
    data: *mut u8,
    maximum: usize,
    length: *const std::sync::atomic::AtomicU32,
    owner: *const c_void,
}

/// # Safety
/// `context` came from `sn_wasm_new` and `region` is writable. The caller
/// frees `owner` with `sn_wasm_region_free` once nothing reads `length`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_memory_region(
    context: *mut Context,
    memory: u32,
    region: *mut Region,
) -> bool {
    #[cfg(unix)]
    {
        let context = unsafe { self::context(context) };
        let Some(found) = context.memory_region(memory) else {
            return false;
        };
        let (data, _) = context.memory_data(memory);
        unsafe {
            *region = Region {
                data,
                maximum: found.maximum,
                length: std::sync::Arc::as_ptr(&found.length),
                owner: std::sync::Arc::into_raw(found).cast(),
            };
        }
        true
    }
    #[cfg(not(unix))]
    {
        let _ = (context, memory, region);
        false
    }
}

/// # Safety
/// `owner` came from `sn_wasm_memory_region`, on any thread, once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_region_free(owner: *const c_void) {
    #[cfg(unix)]
    if !owner.is_null() {
        drop(unsafe { std::sync::Arc::from_raw(owner.cast::<crate::linear::Region>()) });
    }
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_memory_resize(
    context: *mut Context,
    memory: u32,
    length: f64,
) -> bool {
    unsafe { self::context(context) }.memory_resize(memory, length as u64)
}

/// # Safety
/// `owner` came from `sn_wasm_memory_owner` and isn't freed yet, on any thread.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_shared_resize(owner: *const c_void, length: f64) -> bool {
    !owner.is_null()
        && crate::shared_resize(
            unsafe { &*owner.cast::<wasmtime::SharedMemory>() },
            length as u64,
        )
}

/// # Safety
/// `owner` came from `sn_wasm_memory_owner`, on any thread, once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_owner_free(owner: *mut c_void) {
    if !owner.is_null() {
        drop(unsafe { Box::from_raw(owner.cast::<wasmtime::SharedMemory>()) });
    }
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_share(context: *mut Context, handle: u32) -> f64 {
    unsafe { self::context(context) }.share(handle) as f64
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_adopt(context: *mut Context, token: f64) -> u32 {
    unsafe { self::context(context) }.adopt(token as u64)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_memory_data(
    context: *mut Context,
    memory: u32,
    length: *mut usize,
) -> *mut u8 {
    let (data, size) = unsafe { self::context(context) }.memory_data(memory);
    unsafe { *length = size };
    data
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_memory_grow(
    context: *mut Context,
    memory: u32,
    delta: f64,
) -> f64 {
    unsafe { self::context(context) }.memory_grow(memory, delta as u64) as f64
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_memory_type(context: *mut Context, memory: u32) -> bool {
    unsafe { self::context(context) }.memory_type(memory)
}

/// # Safety
/// `ty` points to `ty_len` bytes of UTF-8.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_global_new(
    context: *mut Context,
    ty: *const u8,
    ty_len: usize,
    mutable: bool,
    base: u32,
) -> u32 {
    unsafe { self::context(context).global_new(text(ty, ty_len), mutable, base) }
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_global_type(context: *mut Context, global: u32) -> bool {
    unsafe { self::context(context) }.global_type(global)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_global_get(context: *mut Context, global: u32, base: u32) -> u32 {
    unsafe { self::context(context) }.global_get(global, base)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_global_set(context: *mut Context, global: u32, base: u32) -> u32 {
    unsafe { self::context(context) }.global_set(global, base)
}

/// # Safety
/// `element` points to `element_len` bytes of UTF-8.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_table_new(
    context: *mut Context,
    element: *const u8,
    element_len: usize,
    initial: f64,
    maximum: f64,
    index64: bool,
    base: u32,
) -> u32 {
    unsafe {
        self::context(context).table_new(
            text(element, element_len),
            initial as u64,
            self::maximum(maximum),
            index64,
            base,
        )
    }
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_table_type(context: *mut Context, table: u32) -> bool {
    unsafe { self::context(context) }.table_type(table)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_table_size(context: *mut Context, table: u32) -> f64 {
    unsafe { self::context(context) }.table_size(table) as f64
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_table_get(
    context: *mut Context,
    table: u32,
    index: f64,
    base: u32,
) -> u32 {
    unsafe { self::context(context) }.table_get(table, index as u64, base)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_table_set(
    context: *mut Context,
    table: u32,
    index: f64,
    base: u32,
) -> u32 {
    unsafe { self::context(context) }.table_set(table, index as u64, base)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_table_grow(
    context: *mut Context,
    table: u32,
    delta: f64,
    base: u32,
) -> f64 {
    unsafe { self::context(context) }.table_grow(table, delta as u64, base) as f64
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_js_tag(context: *mut Context) -> u32 {
    unsafe { self::context(context) }.js_tag()
}

/// # Safety
/// `context` came from `sn_wasm_new`; `params` points to `params_len` bytes of UTF-8.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_tag_new(
    context: *mut Context,
    params: *const u8,
    params_len: usize,
) -> u32 {
    unsafe { self::context(context).tag_new(text(params, params_len)) }
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_tag_type(context: *mut Context, tag: u32) -> bool {
    unsafe { self::context(context) }.tag_type(tag)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_exception_new(context: *mut Context, tag: u32, base: u32) -> u32 {
    unsafe { self::context(context) }.exception_new(tag, base)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_exception_tag(context: *mut Context, exception: u32) -> u32 {
    unsafe { self::context(context) }.exception_tag(exception)
}

/// # Safety
/// `context` came from `sn_wasm_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_exception_get(
    context: *mut Context,
    exception: u32,
    index: u32,
    base: u32,
) -> u32 {
    unsafe { self::context(context) }.exception_get(exception, index, base)
}

/// # Safety
/// `context` came from `sn_wasm_new`; `name` points to `name_len` bytes of UTF-8.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_wasm_custom_sections(
    context: *mut Context,
    module: u32,
    name: *const u8,
    name_len: usize,
) -> bool {
    unsafe { self::context(context).custom_sections(module, text(name, name_len)) }
}
