use std::ffi::c_void;
use std::ptr::NonNull;

use napi::sys::napi_value;

type Release = unsafe extern "C" fn(context: *mut c_void);

#[repr(C)]
struct RawResizable {
    _private: [u8; 0],
}

unsafe extern "C" {
    fn nativium_v8_external_shared_array_buffer(
        data: *mut u8,
        length: usize,
        release: Release,
        context: *mut c_void,
    ) -> napi_value;
    fn nativium_v8_resizable_buffer_new(length: usize, max_length: usize) -> *mut RawResizable;
    fn nativium_v8_resizable_buffer_value(buffer: *const RawResizable) -> napi_value;
    fn nativium_v8_resizable_buffer_data(buffer: *const RawResizable) -> *mut u8;
    fn nativium_v8_resizable_buffer_length(buffer: *const RawResizable) -> usize;
    fn nativium_v8_resizable_buffer_resize(buffer: *mut RawResizable, length: usize) -> bool;
    fn nativium_v8_resizable_buffer_free(buffer: *mut RawResizable);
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
