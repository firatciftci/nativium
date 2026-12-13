use core::ffi::{CStr, c_char, c_void};

use libloading::Library;

type Display = *mut c_void;
type Handle = *mut c_void;

#[derive(Clone, Copy, PartialEq, Eq)]
#[repr(u32)]
pub enum Platform {
    Default = 0,
    Metal = 1,
    Vulkan = 2,
    OpenGles = 3,
    SwiftShader = 4,
}

impl Platform {
    pub fn from_u32(value: u32) -> Platform {
        match value {
            1 => Platform::Metal,
            2 => Platform::Vulkan,
            3 => Platform::OpenGles,
            4 => Platform::SwiftShader,
            _ => Platform::Default,
        }
    }
}

const NONE: i32 = 0x3038;
const TRUE: i32 = 1;
const FALSE: i32 = 0;
const PLATFORM_ANGLE: u32 = 0x3202;
const PLATFORM_TYPE: i32 = 0x3203;
const PLATFORM_DEVICE_TYPE: i32 = 0x3209;
const TYPE_OPENGLES: i32 = 0x320E;
const TYPE_VULKAN: i32 = 0x3450;
const TYPE_METAL: i32 = 0x3489;
const DEVICE_SWIFTSHADER: i32 = 0x3487;
const RED_SIZE: i32 = 0x3024;
const GREEN_SIZE: i32 = 0x3023;
const BLUE_SIZE: i32 = 0x3022;
const ALPHA_SIZE: i32 = 0x3021;
const SURFACE_TYPE: i32 = 0x3033;
const RENDERABLE_TYPE: i32 = 0x3040;
const WINDOW_BIT: i32 = 0x0004;
const PBUFFER_BIT: i32 = 0x0001;
const WIDTH: i32 = 0x3057;
const HEIGHT: i32 = 0x3056;
const DISPLAY_EXTENSIONS: i32 = 0x3055;
const OPENGL_ES2_BIT: i32 = 0x0004;
const OPENGL_ES3_BIT: i32 = 0x0040;
const CONTEXT_MAJOR_VERSION: i32 = 0x3098;
const CONTEXT_MINOR_VERSION: i32 = 0x30FB;
const ROBUST_ACCESS: i32 = 0x30BF;
const RESET_STRATEGY: i32 = 0x3138;
const LOSE_ON_RESET: i32 = 0x31BF;
const BIND_GENERATES_RESOURCE: i32 = 0x33AD;
const WEBGL_COMPATIBILITY: i32 = 0x33AC;
const EXTENSIONS_ENABLED: i32 = 0x345F;
const CLIENT_ARRAYS: i32 = 0x3452;
const ROBUST_RESOURCE_INITIALIZATION: i32 = 0x3453;
const BACKWARDS_COMPATIBLE: i32 = 0x3483;
const VENDOR: i32 = 0x3053;
const VERSION: i32 = 0x3054;
#[cfg(target_os = "ios")]
const IOSURFACE: u32 = 0x3454;
#[cfg(target_os = "ios")]
const IOSURFACE_PLANE: i32 = 0x345A;
#[cfg(target_os = "ios")]
const TEXTURE_TYPE: i32 = 0x345C;
#[cfg(target_os = "ios")]
const TEXTURE_INTERNAL_FORMAT: i32 = 0x345D;
#[cfg(target_os = "ios")]
const TEXTURE_FORMAT: i32 = 0x3080;
#[cfg(target_os = "ios")]
const TEXTURE_RGBA: i32 = 0x305E;
#[cfg(target_os = "ios")]
const TEXTURE_TARGET: i32 = 0x3081;
#[cfg(target_os = "ios")]
const TEXTURE_2D: i32 = 0x305F;
#[cfg(target_os = "ios")]
const BGRA: i32 = 0x80E1;
#[cfg(target_os = "ios")]
const UNSIGNED_BYTE: i32 = 0x1401;

type GetProcAddress = unsafe extern "C" fn(*const c_char) -> *const c_void;
type GetPlatformDisplay = unsafe extern "C" fn(u32, *mut c_void, *const i32) -> Display;
type Initialize = unsafe extern "C" fn(Display, *mut i32, *mut i32) -> u32;
type ChooseConfig = unsafe extern "C" fn(Display, *const i32, *mut Handle, i32, *mut i32) -> u32;
type CreateContext = unsafe extern "C" fn(Display, Handle, Handle, *const i32) -> Handle;
type MakeCurrent = unsafe extern "C" fn(Display, Handle, Handle, Handle) -> u32;
type DestroyContext = unsafe extern "C" fn(Display, Handle) -> u32;
#[cfg(not(target_os = "ios"))]
type CreateWindowSurface = unsafe extern "C" fn(Display, Handle, *mut c_void, *const i32) -> Handle;
type DestroySurface = unsafe extern "C" fn(Display, Handle) -> u32;
#[cfg(not(target_os = "ios"))]
type SwapBuffers = unsafe extern "C" fn(Display, Handle) -> u32;
type QueryString = unsafe extern "C" fn(Display, i32) -> *const c_char;
type CreatePbufferSurface = unsafe extern "C" fn(Display, Handle, *const i32) -> Handle;
#[cfg(target_os = "ios")]
type CreatePbufferFromClientBuffer =
    unsafe extern "C" fn(Display, u32, *mut c_void, Handle, *const i32) -> Handle;
#[cfg(target_os = "ios")]
type WaitUntilWorkScheduled = unsafe extern "C" fn(Display);

pub struct Egl {
    _egl: Library,
    gles: Library,
    display: Display,
    config: Handle,
    get_proc_address: GetProcAddress,
    create_context: CreateContext,
    make_current: MakeCurrent,
    destroy_context: DestroyContext,
    #[cfg(not(target_os = "ios"))]
    create_window_surface: CreateWindowSurface,
    destroy_surface: DestroySurface,
    #[cfg(not(target_os = "ios"))]
    swap_buffers: SwapBuffers,
    query_string: QueryString,
    #[cfg(target_os = "ios")]
    create_pbuffer_from_client_buffer: CreatePbufferFromClientBuffer,
    #[cfg(target_os = "ios")]
    wait_until_work_scheduled: WaitUntilWorkScheduled,
    idle: Handle,
    is_robust: bool,
}

impl Egl {
    pub unsafe fn open(egl_path: &str, gles_path: &str, platform: Platform) -> Option<Egl> {
        unsafe {
            let gles = Library::new(gles_path).ok()?;
            let egl = Library::new(egl_path).ok()?;
            let get_proc_address: GetProcAddress = *egl.get(b"eglGetProcAddress\0").ok()?;
            let lookup = |name: &CStr| get_proc_address(name.as_ptr());
            let get_platform_display: GetPlatformDisplay =
                core::mem::transmute(nonnull(lookup(c"eglGetPlatformDisplayEXT"))?);
            let initialize: Initialize = *egl.get(b"eglInitialize\0").ok()?;
            let choose_config: ChooseConfig = *egl.get(b"eglChooseConfig\0").ok()?;
            let mut attributes = Vec::new();
            match platform {
                Platform::Metal => attributes.extend([PLATFORM_TYPE, TYPE_METAL]),
                Platform::Vulkan => attributes.extend([PLATFORM_TYPE, TYPE_VULKAN]),
                Platform::OpenGles => attributes.extend([PLATFORM_TYPE, TYPE_OPENGLES]),
                Platform::SwiftShader => attributes.extend([
                    PLATFORM_TYPE,
                    TYPE_VULKAN,
                    PLATFORM_DEVICE_TYPE,
                    DEVICE_SWIFTSHADER,
                ]),
                Platform::Default => {}
            }
            attributes.push(NONE);
            let display =
                get_platform_display(PLATFORM_ANGLE, core::ptr::null_mut(), attributes.as_ptr());
            if display.is_null() {
                return None;
            }
            let (mut major, mut minor) = (0, 0);
            if initialize(display, &mut major, &mut minor) == 0 {
                return None;
            }
            let mut config: Handle = core::ptr::null_mut();
            for surfaces in [WINDOW_BIT | PBUFFER_BIT, PBUFFER_BIT, 0] {
                let mut wanted = vec![
                    RED_SIZE,
                    8,
                    GREEN_SIZE,
                    8,
                    BLUE_SIZE,
                    8,
                    ALPHA_SIZE,
                    8,
                    RENDERABLE_TYPE,
                    OPENGL_ES2_BIT | OPENGL_ES3_BIT,
                ];
                if surfaces != 0 {
                    wanted.extend([SURFACE_TYPE, surfaces]);
                }
                wanted.push(NONE);
                let mut count = 0;
                if choose_config(display, wanted.as_ptr(), &mut config, 1, &mut count) != 0
                    && count > 0
                {
                    break;
                }
                config = core::ptr::null_mut();
            }
            if config.is_null() {
                return None;
            }
            let query_string: QueryString = *egl.get(b"eglQueryString\0").ok()?;
            let extensions = query_string(display, DISPLAY_EXTENSIONS);
            let advertised = if extensions.is_null() {
                &[][..]
            } else {
                CStr::from_ptr(extensions).to_bytes()
            };
            let has = |wanted: &[u8]| {
                advertised
                    .split(|byte| *byte == b' ')
                    .any(|name| name == wanted)
            };
            let is_surfaceless = has(b"EGL_KHR_surfaceless_context");
            let is_robust = has(b"EGL_EXT_create_context_robustness");
            let idle = if is_surfaceless {
                core::ptr::null_mut()
            } else {
                let create_pbuffer: CreatePbufferSurface =
                    *egl.get(b"eglCreatePbufferSurface\0").ok()?;
                let idle = create_pbuffer(display, config, [WIDTH, 1, HEIGHT, 1, NONE].as_ptr());
                if idle.is_null() {
                    return None;
                }
                idle
            };
            Some(Egl {
                get_proc_address,
                create_context: *egl.get(b"eglCreateContext\0").ok()?,
                make_current: *egl.get(b"eglMakeCurrent\0").ok()?,
                destroy_context: *egl.get(b"eglDestroyContext\0").ok()?,
                #[cfg(not(target_os = "ios"))]
                create_window_surface: *egl.get(b"eglCreateWindowSurface\0").ok()?,
                destroy_surface: *egl.get(b"eglDestroySurface\0").ok()?,
                #[cfg(not(target_os = "ios"))]
                swap_buffers: *egl.get(b"eglSwapBuffers\0").ok()?,
                query_string,
                #[cfg(target_os = "ios")]
                create_pbuffer_from_client_buffer: *egl
                    .get(b"eglCreatePbufferFromClientBuffer\0")
                    .ok()?,
                #[cfg(target_os = "ios")]
                wait_until_work_scheduled: core::mem::transmute::<
                    *const c_void,
                    WaitUntilWorkScheduled,
                >(nonnull(lookup(
                    c"eglWaitUntilWorkScheduledANGLE",
                ))?),
                idle,
                is_robust,
                display,
                config,
                gles,
                _egl: egl,
            })
        }
    }

    pub fn proc_address(&self, name: &CStr) -> *const c_void {
        unsafe {
            if let Ok(symbol) = self.gles.get::<*const c_void>(name.to_bytes_with_nul()) {
                let pointer = *symbol;
                if !pointer.is_null() {
                    return pointer;
                }
            }
            (self.get_proc_address)(name.as_ptr())
        }
    }

    pub unsafe fn create_context(&self, version: u32) -> Handle {
        let robust = [ROBUST_ACCESS, TRUE, RESET_STRATEGY, LOSE_ON_RESET];
        let common = [
            CONTEXT_MAJOR_VERSION,
            if version >= 2 { 3 } else { 2 },
            CONTEXT_MINOR_VERSION,
            0,
            BIND_GENERATES_RESOURCE,
            FALSE,
            WEBGL_COMPATIBILITY,
            TRUE,
            EXTENSIONS_ENABLED,
            FALSE,
            CLIENT_ARRAYS,
            FALSE,
            ROBUST_RESOURCE_INITIALIZATION,
            TRUE,
            BACKWARDS_COMPATIBLE,
            FALSE,
        ];
        let extra = if self.is_robust { &robust[..] } else { &[] };
        let attributes: Vec<i32> = common.iter().chain(extra).copied().chain([NONE]).collect();
        unsafe {
            (self.create_context)(
                self.display,
                self.config,
                core::ptr::null_mut(),
                attributes.as_ptr(),
            )
        }
    }

    pub unsafe fn make_current(&self, surface: Handle, context: Handle) -> bool {
        let surface = if surface.is_null() && !context.is_null() {
            self.idle
        } else {
            surface
        };
        unsafe { (self.make_current)(self.display, surface, surface, context) != 0 }
    }

    pub unsafe fn destroy_context(&self, context: Handle) {
        unsafe { (self.destroy_context)(self.display, context) };
    }

    #[cfg(not(target_os = "ios"))]
    pub unsafe fn create_window_surface(&self, window: *mut c_void) -> Handle {
        let attributes = [NONE];
        unsafe {
            (self.create_window_surface)(self.display, self.config, window, attributes.as_ptr())
        }
    }

    pub unsafe fn destroy_surface(&self, surface: Handle) {
        unsafe { (self.destroy_surface)(self.display, surface) };
    }

    #[cfg(target_os = "ios")]
    pub unsafe fn create_iosurface_pbuffer(
        &self,
        surface: *mut c_void,
        width: u32,
        height: u32,
    ) -> Handle {
        let attributes = [
            WIDTH,
            width as i32,
            HEIGHT,
            height as i32,
            IOSURFACE_PLANE,
            0,
            TEXTURE_TARGET,
            TEXTURE_2D,
            TEXTURE_INTERNAL_FORMAT,
            BGRA,
            TEXTURE_FORMAT,
            TEXTURE_RGBA,
            TEXTURE_TYPE,
            UNSIGNED_BYTE,
            NONE,
        ];
        unsafe {
            (self.create_pbuffer_from_client_buffer)(
                self.display,
                IOSURFACE,
                surface,
                self.config,
                attributes.as_ptr(),
            )
        }
    }

    #[cfg(target_os = "ios")]
    pub fn wait_until_scheduled(&self) {
        unsafe { (self.wait_until_work_scheduled)(self.display) };
    }

    #[cfg(not(target_os = "ios"))]
    pub unsafe fn swap(&self, surface: Handle) -> bool {
        unsafe { (self.swap_buffers)(self.display, surface) != 0 }
    }

    pub fn description(&self) -> String {
        let read = |name| unsafe {
            let pointer = (self.query_string)(self.display, name);
            if pointer.is_null() {
                String::new()
            } else {
                CStr::from_ptr(pointer).to_string_lossy().into_owned()
            }
        };
        format!("{} {}", read(VENDOR), read(VERSION))
    }
}

fn nonnull(pointer: *const c_void) -> Option<*const c_void> {
    if pointer.is_null() {
        None
    } else {
        Some(pointer)
    }
}
