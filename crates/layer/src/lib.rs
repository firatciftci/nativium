#![cfg(target_os = "ios")]

use core::ffi::{c_char, c_void};

unsafe extern "C" {
    static kIOSurfaceWidth: *const c_void;
    static kIOSurfaceHeight: *const c_void;
    static kIOSurfaceBytesPerElement: *const c_void;
    static kIOSurfacePixelFormat: *const c_void;
    static kCFTypeDictionaryKeyCallBacks: [usize; 6];
    static kCFTypeDictionaryValueCallBacks: [usize; 5];
    fn CFNumberCreate(allocator: *const c_void, kind: isize, value: *const c_void)
    -> *const c_void;
    fn CFDictionaryCreate(
        allocator: *const c_void,
        keys: *const *const c_void,
        values: *const *const c_void,
        count: isize,
        key_callbacks: *const c_void,
        value_callbacks: *const c_void,
    ) -> *const c_void;
    fn CFRelease(object: *const c_void);
    fn IOSurfaceCreate(properties: *const c_void) -> *mut c_void;
    fn IOSurfaceIsInUse(surface: *mut c_void) -> u8;
    fn sel_registerName(name: *const c_char) -> *const c_void;
    fn objc_msgSend();
}

const SINT32: isize = 3;
const BGRA: i32 = 0x4247_5241;
const SLOTS: usize = 3;

pub struct Surface(*mut c_void);

impl Surface {
    fn new(width: u32, height: u32) -> Option<Surface> {
        let values = [width as i32, height as i32, 4, BGRA];
        unsafe {
            let numbers = values
                .map(|value| CFNumberCreate(core::ptr::null(), SINT32, (&raw const value).cast()));
            let keys = [
                kIOSurfaceWidth,
                kIOSurfaceHeight,
                kIOSurfaceBytesPerElement,
                kIOSurfacePixelFormat,
            ];
            let properties = CFDictionaryCreate(
                core::ptr::null(),
                keys.as_ptr(),
                numbers.as_ptr(),
                keys.len() as isize,
                (&raw const kCFTypeDictionaryKeyCallBacks).cast(),
                (&raw const kCFTypeDictionaryValueCallBacks).cast(),
            );
            for number in numbers {
                CFRelease(number);
            }
            let surface = IOSurfaceCreate(properties);
            CFRelease(properties);
            (!surface.is_null()).then_some(Surface(surface))
        }
    }

    pub fn as_ptr(&self) -> *mut c_void {
        self.0
    }

    fn is_in_use(&self) -> bool {
        unsafe { IOSurfaceIsInUse(self.0) != 0 }
    }
}

impl Drop for Surface {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0) };
    }
}

pub struct Slot<T> {
    pub value: T,
    pub surface: Surface,
}

pub struct Ring<T> {
    width: u32,
    height: u32,
    slots: Vec<Slot<T>>,
    shown: Option<usize>,
}

impl<T> Default for Ring<T> {
    fn default() -> Self {
        Ring {
            width: 0,
            height: 0,
            slots: Vec::new(),
            shown: None,
        }
    }
}

impl<T> Ring<T> {
    pub fn next(
        &mut self,
        width: u32,
        height: u32,
        make: impl FnOnce(&Surface) -> Option<T>,
    ) -> Option<&mut Slot<T>> {
        if width != self.width || height != self.height {
            self.slots.clear();
            self.shown = None;
            self.width = width;
            self.height = height;
        }
        let free = (0..self.slots.len())
            .find(|index| Some(*index) != self.shown && !self.slots[*index].surface.is_in_use());
        let index = match free {
            Some(index) => index,
            None if self.slots.len() < SLOTS => {
                let surface = Surface::new(width, height)?;
                let value = make(&surface)?;
                self.slots.push(Slot { value, surface });
                self.slots.len() - 1
            }
            None => (0..self.slots.len()).find(|index| Some(*index) != self.shown)?,
        };
        self.shown = Some(index);
        self.slots.get_mut(index)
    }
}

/// # Safety
/// `layer` must be a live `CALayer`, and the call must run on the main thread.
pub unsafe fn show(layer: *mut c_void, surface: &Surface) {
    unsafe {
        let send: unsafe extern "C" fn(*mut c_void, *const c_void, *mut c_void) =
            core::mem::transmute(objc_msgSend as unsafe extern "C" fn());
        send(layer, sel_registerName(c"setContents:".as_ptr()), surface.0);
    }
}
