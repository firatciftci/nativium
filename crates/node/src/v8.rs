use std::ffi::c_void;
use std::ptr::NonNull;

use napi::sys::napi_value;

type Release = unsafe extern "C" fn(context: *mut c_void);

#[repr(C)]
struct RawResizable {
    _private: [u8; 0],
}

#[repr(C)]
struct RawGrowable {
    _private: [u8; 0],
}

unsafe extern "C" {
    pub fn nativium_v8_wait(address: *mut u8, expected: u64, is64: bool, timeout: f64) -> i32;
    pub fn nativium_v8_notify(address: *mut u8, count: u32) -> i64;
    fn nativium_v8_external_shared_array_buffer(
        data: *mut u8,
        length: usize,
        release: Release,
        context: *mut c_void,
    ) -> napi_value;
    fn nativium_v8_set_detachable(buffer: napi_value, detachable: bool) -> bool;
    fn nativium_v8_is_detachable(buffer: napi_value) -> bool;
    fn nativium_v8_detach(buffer: napi_value) -> bool;
    fn nativium_v8_resizable_buffer_new(length: usize, max_length: usize) -> *mut RawResizable;
    fn nativium_v8_borrowed_array_buffer(data: *mut u8, length: usize) -> napi_value;
    fn nativium_v8_capture_resize();
    fn nativium_v8_resizable_buffer_value(buffer: *mut RawResizable) -> napi_value;
    fn nativium_v8_resizable_buffer_data(buffer: *const RawResizable) -> *mut u8;
    fn nativium_v8_resizable_buffer_length(buffer: *const RawResizable) -> usize;
    fn nativium_v8_resizable_buffer_resize(buffer: *mut RawResizable, length: usize) -> bool;
    fn nativium_v8_resizable_buffer_free(buffer: *mut RawResizable);
    fn nativium_v8_growable_shared_new(length: usize, max_length: usize) -> *mut RawGrowable;
    fn nativium_v8_growable_shared_value(buffer: *const RawGrowable) -> napi_value;
    fn nativium_v8_growable_shared_data(buffer: *const RawGrowable) -> *mut u8;
    fn nativium_v8_growable_shared_grow(buffer: *const RawGrowable, length: usize) -> bool;
    fn nativium_v8_growable_shared_free(buffer: *mut RawGrowable);
}

unsafe extern "C" fn release_box<T: Send + 'static>(context: *mut c_void) {
    drop(unsafe { Box::from_raw(context.cast::<T>()) });
}

/// # Safety
/// `data` must stay valid for `length` bytes until V8 drops `owner`, on any
/// thread, and the caller must be in a Node-API call on a JS thread.
pub unsafe fn external_shared_array_buffer<T: Send + 'static>(
    data: *mut u8,
    length: usize,
    owner: T,
) -> napi_value {
    let context = Box::into_raw(Box::new(owner)).cast::<c_void>();
    unsafe { nativium_v8_external_shared_array_buffer(data, length, release_box::<T>, context) }
}

/// # Safety
/// `buffer` must be a live value in a Node-API call on its JS thread.
pub unsafe fn set_detachable(buffer: napi_value, detachable: bool) -> bool {
    unsafe { nativium_v8_set_detachable(buffer, detachable) }
}

/// # Safety
/// `buffer` must be a live value in a Node-API call on its JS thread.
pub unsafe fn is_detachable(buffer: napi_value) -> bool {
    unsafe { nativium_v8_is_detachable(buffer) }
}

/// # Safety
/// `buffer` must be a live value in a Node-API call on its JS thread.
pub unsafe fn detach(buffer: napi_value) -> bool {
    unsafe { nativium_v8_detach(buffer) }
}

/// # Safety
/// `data` must stay valid for `length` bytes while the buffer is attached, and
/// the caller must be in a Node-API call on a JS thread.
pub unsafe fn borrowed_array_buffer(data: *mut u8, length: usize) -> napi_value {
    unsafe { nativium_v8_borrowed_array_buffer(data, length) }
}

/// # Safety
/// The caller must be in a Node-API call on a JS thread, before app code
/// can replace `ArrayBuffer.prototype.resize`.
pub unsafe fn capture_resize() {
    unsafe { nativium_v8_capture_resize() }
}

pub struct ResizableBuffer(NonNull<RawResizable>);

impl ResizableBuffer {
    /// # Safety
    /// The caller must be in a Node-API call on a JS thread.
    pub unsafe fn new(length: usize, max_length: usize) -> Option<Self> {
        NonNull::new(unsafe { nativium_v8_resizable_buffer_new(length, max_length) }).map(Self)
    }

    /// # Safety
    /// The caller must be in a Node-API call on the buffer's JS thread.
    pub unsafe fn value(&self) -> napi_value {
        unsafe { nativium_v8_resizable_buffer_value(self.0.as_ptr()) }
    }

    pub fn data(&self) -> *mut u8 {
        unsafe { nativium_v8_resizable_buffer_data(self.0.as_ptr()) }
    }

    pub fn len(&self) -> usize {
        unsafe { nativium_v8_resizable_buffer_length(self.0.as_ptr()) }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn resize(&mut self, length: usize) -> bool {
        unsafe { nativium_v8_resizable_buffer_resize(self.0.as_ptr(), length) }
    }
}

impl Drop for ResizableBuffer {
    fn drop(&mut self) {
        unsafe { nativium_v8_resizable_buffer_free(self.0.as_ptr()) }
    }
}

pub struct GrowableShared(NonNull<RawGrowable>);

unsafe impl Send for GrowableShared {}
unsafe impl Sync for GrowableShared {}

impl GrowableShared {
    /// # Safety
    /// The caller must be in a Node-API call on a JS thread, after
    /// `capture_resize` ran on that thread.
    pub unsafe fn new(length: usize, max_length: usize) -> Option<Self> {
        NonNull::new(unsafe { nativium_v8_growable_shared_new(length, max_length) }).map(Self)
    }

    /// # Safety
    /// The caller must be in a Node-API call on a JS thread.
    pub unsafe fn value(&self) -> napi_value {
        unsafe { nativium_v8_growable_shared_value(self.0.as_ptr()) }
    }

    pub fn data(&self) -> *mut u8 {
        unsafe { nativium_v8_growable_shared_data(self.0.as_ptr()) }
    }

    pub fn grow(&self, length: usize) -> bool {
        unsafe { nativium_v8_growable_shared_grow(self.0.as_ptr(), length) }
    }
}

impl Drop for GrowableShared {
    fn drop(&mut self) {
        unsafe { nativium_v8_growable_shared_free(self.0.as_ptr()) }
    }
}
