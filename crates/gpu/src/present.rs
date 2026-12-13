use core::cell::RefCell;
use core::ffi::c_void;
use std::collections::HashMap;

use crate::ffi::*;
#[cfg(not(target_os = "ios"))]
use crate::instance;
use crate::ops::scope_ignored;
use crate::wire::Reader;
use crate::{Kind, Procs, get, insert, release, shared, view};

struct Presenter {
    window: usize,
    device: WGPUDevice,
    width: u32,
    height: u32,
    front: u32,
    front_format: WGPUTextureFormat,
    #[cfg(not(target_os = "ios"))]
    surface: WGPUSurface,
    #[cfg(not(target_os = "ios"))]
    format: WGPUTextureFormat,
    #[cfg(not(target_os = "ios"))]
    opaque: bool,
    #[cfg(target_os = "ios")]
    ring: nativium_layer::Ring<Imported>,
}

#[cfg(target_os = "ios")]
struct Imported {
    memory: WGPUSharedTextureMemory,
    texture: WGPUTexture,
}

#[cfg(target_os = "ios")]
impl Drop for Imported {
    fn drop(&mut self) {
        if let Some(shared) = shared() {
            let p = &shared.procs;
            unsafe {
                p.texture_release.unwrap()(self.texture);
                p.shared_texture_memory_release.unwrap()(self.memory);
            }
        }
    }
}

#[cfg(target_os = "ios")]
unsafe extern "C" {
    fn sn_gpu_wait_scheduled(device: WGPUDevice);
}

#[cfg(target_os = "ios")]
unsafe fn import(
    p: &Procs,
    device: WGPUDevice,
    surface: &nativium_layer::Surface,
) -> Option<Imported> {
    let mut source = WGPUSharedTextureMemoryIOSurfaceDescriptor {
        chain: WGPUChainedStruct {
            next: core::ptr::null_mut(),
            sType: WGPUSType_SharedTextureMemoryIOSurfaceDescriptor,
        },
        ioSurface: surface.as_ptr(),
        allowStorageBinding: 0,
    };
    let descriptor = WGPUSharedTextureMemoryDescriptor {
        nextInChain: (&raw mut source).cast(),
        label: view(""),
    };
    unsafe {
        let memory = p.device_import_shared_texture_memory.unwrap()(device, &descriptor);
        if memory.is_null() {
            return None;
        }
        let texture = p.shared_texture_memory_create_texture.unwrap()(memory, core::ptr::null());
        if texture.is_null() {
            p.shared_texture_memory_release.unwrap()(memory);
            return None;
        }
        Some(Imported { memory, texture })
    }
}

thread_local! {
    static WINDOWS: RefCell<HashMap<u32, usize>> = RefCell::new(HashMap::new());
    static PRESENTERS: RefCell<HashMap<u32, Presenter>> = RefCell::new(HashMap::new());
}

unsafe fn drop_presenter(p: &Procs, presenter: Presenter) {
    #[cfg(not(target_os = "ios"))]
    unsafe {
        p.surface_unconfigure.unwrap()(presenter.surface);
        p.surface_release.unwrap()(presenter.surface);
    }
    #[cfg(target_os = "ios")]
    let _ = p;
    release(presenter.front);
}

/// # Safety
/// `window` must be null or a `CALayer` (iOS) or `ANativeWindow` (Android)
/// that stays alive until it is replaced or removed for `canvas`.
pub unsafe fn set_window(canvas: u32, window: *mut c_void) {
    WINDOWS.with_borrow_mut(|windows| {
        if window.is_null() {
            windows.remove(&canvas);
        } else {
            windows.insert(canvas, window as usize);
        }
    });
    let stale = PRESENTERS.with_borrow_mut(|presenters| {
        if presenters
            .get(&canvas)
            .is_some_and(|presenter| presenter.window != window as usize)
        {
            presenters.remove(&canvas)
        } else {
            None
        }
    });
    if let (Some(presenter), Some(shared)) = (stale, shared()) {
        unsafe { drop_presenter(&shared.procs, presenter) };
    }
}

#[cfg(not(target_os = "ios"))]
unsafe fn create_surface(p: &Procs, window: *mut c_void) -> WGPUSurface {
    let mut source = WGPUSurfaceSourceMetalLayer {
        chain: WGPUChainedStruct {
            next: core::ptr::null_mut(),
            sType: if cfg!(target_os = "android") {
                WGPUSType_SurfaceSourceAndroidNativeWindow
            } else {
                WGPUSType_SurfaceSourceMetalLayer
            },
        },
        layer: window,
    };
    let descriptor = WGPUSurfaceDescriptor {
        nextInChain: (&raw mut source).cast(),
        label: view(""),
    };
    unsafe { p.instance_create_surface.unwrap()(instance(), &descriptor) }
}

#[cfg(not(target_os = "ios"))]
fn pick<T: Copy + PartialEq>(available: &[T], wanted: &[T]) -> Option<T> {
    wanted
        .iter()
        .copied()
        .find(|value| available.contains(value))
        .or_else(|| available.first().copied())
}

#[cfg(not(target_os = "ios"))]
unsafe fn configure(
    p: &Procs,
    surface: WGPUSurface,
    device: WGPUDevice,
    width: u32,
    height: u32,
    opaque: bool,
) -> Option<WGPUTextureFormat> {
    unsafe {
        let adapter = p.device_get_adapter.unwrap()(device);
        let mut capabilities: WGPUSurfaceCapabilities = core::mem::zeroed();
        let status = p.surface_get_capabilities.unwrap()(surface, adapter, &mut capabilities);
        p.adapter_release.unwrap()(adapter);
        if status != WGPUStatus_Success {
            return None;
        }
        let formats = if capabilities.formats.is_null() {
            &[][..]
        } else {
            core::slice::from_raw_parts(capabilities.formats, capabilities.formatCount)
        };
        let alphas = if capabilities.alphaModes.is_null() {
            &[][..]
        } else {
            core::slice::from_raw_parts(capabilities.alphaModes, capabilities.alphaModeCount)
        };
        let format = pick(
            formats,
            &[WGPUTextureFormat_BGRA8Unorm, WGPUTextureFormat_RGBA8Unorm],
        );
        let alpha = pick(
            alphas,
            if opaque {
                &[
                    WGPUCompositeAlphaMode_Opaque,
                    WGPUCompositeAlphaMode_Inherit,
                ]
            } else {
                &[
                    WGPUCompositeAlphaMode_Premultiplied,
                    WGPUCompositeAlphaMode_Inherit,
                ]
            },
        );
        p.surface_capabilities_free_members.unwrap()(capabilities);
        let format = format?;
        let configuration = WGPUSurfaceConfiguration {
            nextInChain: core::ptr::null_mut(),
            device,
            format,
            usage: WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopyDst,
            width,
            height,
            viewFormatCount: 0,
            viewFormats: core::ptr::null(),
            alphaMode: alpha.unwrap_or(WGPUCompositeAlphaMode_Auto),
            presentMode: WGPUPresentMode_Fifo,
        };
        p.surface_configure.unwrap()(surface, &configuration);
        Some(format)
    }
}

unsafe fn front_texture(
    p: &Procs,
    device: WGPUDevice,
    format: WGPUTextureFormat,
    width: u32,
    height: u32,
) -> u32 {
    let descriptor = WGPUTextureDescriptor {
        nextInChain: core::ptr::null_mut(),
        label: view(""),
        usage: WGPUTextureUsage_CopyDst | WGPUTextureUsage_CopySrc,
        dimension: WGPUTextureDimension_2D,
        size: WGPUExtent3D {
            width,
            height,
            depthOrArrayLayers: 1,
        },
        format,
        mipLevelCount: 1,
        sampleCount: 1,
        viewFormatCount: 0,
        viewFormats: core::ptr::null(),
    };
    insert(Kind::Texture, unsafe {
        p.device_create_texture.unwrap()(device, &descriptor)
    })
}

fn texel(texture: WGPUTexture) -> WGPUTexelCopyTextureInfo {
    WGPUTexelCopyTextureInfo {
        texture,
        mipLevel: 0,
        origin: WGPUOrigin3D { x: 0, y: 0, z: 0 },
        aspect: WGPUTextureAspect_All,
    }
}

pub(crate) unsafe fn present(r: &mut Reader) -> f64 {
    let Some(shared) = shared() else { return 0.0 };
    let p = &shared.procs;
    let device = get(r.u32(), Kind::Device);
    let queue = get(r.u32(), Kind::Queue);
    let texture = get(r.u32(), Kind::Texture);
    let canvas = r.u32();
    let width = r.u32();
    let height = r.u32();
    let format = r.u32();
    let opaque = r.bool() != 0;
    let window = WINDOWS.with_borrow(|windows| windows.get(&canvas).copied());
    let Some(window) = window else { return 0.0 };
    if device.is_null() || queue.is_null() || texture.is_null() || width == 0 || height == 0 {
        return 0.0;
    }
    unsafe {
        p.device_push_error_scope.unwrap()(device, WGPUErrorFilter_Validation);
        let front = presented(
            p, device, queue, texture, canvas, window, width, height, format, opaque,
        );
        p.device_pop_error_scope.unwrap()(
            device,
            WGPUPopErrorScopeCallbackInfo {
                nextInChain: core::ptr::null_mut(),
                mode: WGPUCallbackMode_AllowProcessEvents,
                callback: Some(scope_ignored),
                userdata1: core::ptr::null_mut(),
                userdata2: core::ptr::null_mut(),
            },
        );
        f64::from(front)
    }
}

#[allow(clippy::too_many_arguments)]
unsafe fn presented(
    p: &Procs,
    device: WGPUDevice,
    queue: WGPUQueue,
    texture: WGPUTexture,
    canvas: u32,
    window: usize,
    width: u32,
    height: u32,
    format: WGPUTextureFormat,
    opaque: bool,
) -> u32 {
    let current = PRESENTERS.with_borrow_mut(|presenters| presenters.remove(&canvas));
    let mut presenter = match current {
        Some(found) if found.window == window && found.device == device => found,
        other => {
            if let Some(old) = other {
                unsafe { drop_presenter(p, old) };
            }
            #[cfg(not(target_os = "ios"))]
            let surface = unsafe { create_surface(p, window as *mut c_void) };
            #[cfg(not(target_os = "ios"))]
            if surface.is_null() {
                return 0;
            }
            Presenter {
                window,
                device,
                width: 0,
                height: 0,
                front: 0,
                front_format: 0,
                #[cfg(not(target_os = "ios"))]
                surface,
                #[cfg(not(target_os = "ios"))]
                format: 0,
                #[cfg(not(target_os = "ios"))]
                opaque,
                #[cfg(target_os = "ios")]
                ring: nativium_layer::Ring::default(),
            }
        }
    };
    #[cfg(target_os = "ios")]
    let _ = opaque;
    unsafe {
        let resized = presenter.width != width || presenter.height != height;
        #[cfg(not(target_os = "ios"))]
        if presenter.format == 0 || resized || presenter.opaque != opaque {
            let Some(chosen) = configure(p, presenter.surface, device, width, height, opaque)
            else {
                drop_presenter(p, presenter);
                return 0;
            };
            presenter.format = chosen;
            presenter.opaque = opaque;
        }
        if presenter.front == 0 || presenter.front_format != format || resized {
            release(presenter.front);
            presenter.front = front_texture(p, device, format, width, height);
            presenter.front_format = format;
        }
        presenter.width = width;
        presenter.height = height;
        #[cfg(not(target_os = "ios"))]
        let target = {
            let mut target: WGPUSurfaceTexture = core::mem::zeroed();
            p.surface_get_current_texture.unwrap()(presenter.surface, &mut target);
            let ok = target.status == WGPUSurfaceGetCurrentTextureStatus_SuccessOptimal
                || target.status == WGPUSurfaceGetCurrentTextureStatus_SuccessSuboptimal;
            if !ok || target.texture.is_null() {
                presenter.format = 0;
                PRESENTERS.with_borrow_mut(|presenters| presenters.insert(canvas, presenter));
                return 0;
            }
            target.texture
        };
        #[cfg(target_os = "ios")]
        let Some(slot) = presenter
            .ring
            .next(width, height, |surface| import(p, device, surface))
        else {
            PRESENTERS.with_borrow_mut(|presenters| presenters.insert(canvas, presenter));
            return 0;
        };
        #[cfg(target_os = "ios")]
        let target = {
            let access = WGPUSharedTextureMemoryBeginAccessDescriptor {
                nextInChain: core::ptr::null_mut(),
                concurrentRead: 0,
                initialized: 1,
                fenceCount: 0,
                fences: core::ptr::null(),
                signaledValueCount: 0,
                signaledValues: core::ptr::null(),
            };
            p.shared_texture_memory_begin_access.unwrap()(
                slot.value.memory,
                slot.value.texture,
                &access,
            );
            slot.value.texture
        };
        let size = WGPUExtent3D {
            width,
            height,
            depthOrArrayLayers: 1,
        };
        let options = WGPUCopyTextureForBrowserOptions {
            nextInChain: core::ptr::null_mut(),
            flipY: 0,
            needsColorSpaceConversion: 0,
            srcAlphaMode: WGPUAlphaMode_Premultiplied,
            srcTransferFunctionParameters: core::ptr::null(),
            conversionMatrix: core::ptr::null(),
            dstTransferFunctionParameters: core::ptr::null(),
            dstAlphaMode: WGPUAlphaMode_Premultiplied,
            internalUsage: 1,
        };
        p.queue_copy_texture_for_browser.unwrap()(
            queue,
            &texel(texture),
            &texel(target),
            &size,
            &options,
        );
        let mut internal = WGPUDawnEncoderInternalUsageDescriptor {
            chain: WGPUChainedStruct {
                next: core::ptr::null_mut(),
                sType: WGPUSType_DawnEncoderInternalUsageDescriptor,
            },
            useInternalUsages: 1,
        };
        let encoder_descriptor = WGPUCommandEncoderDescriptor {
            nextInChain: (&raw mut internal).cast(),
            label: view(""),
        };
        let encoder = p.device_create_command_encoder.unwrap()(device, &encoder_descriptor);
        p.command_encoder_copy_texture_to_texture.unwrap()(
            encoder,
            &texel(texture),
            &texel(get(presenter.front, Kind::Texture)),
            &size,
        );
        let commands = p.command_encoder_finish.unwrap()(encoder, core::ptr::null());
        p.queue_submit.unwrap()(queue, 1, &commands);
        p.command_buffer_release.unwrap()(commands);
        p.command_encoder_release.unwrap()(encoder);
        #[cfg(not(target_os = "ios"))]
        {
            p.surface_present.unwrap()(presenter.surface);
            p.texture_release.unwrap()(target);
        }
        #[cfg(target_os = "ios")]
        {
            let mut state: WGPUSharedTextureMemoryEndAccessState = core::mem::zeroed();
            p.shared_texture_memory_end_access.unwrap()(slot.value.memory, target, &mut state);
            p.shared_texture_memory_end_access_state_free_members
                .unwrap()(state);
            sn_gpu_wait_scheduled(device);
            nativium_layer::show(window as *mut c_void, &slot.surface);
        }
        let front = presenter.front;
        PRESENTERS.with_borrow_mut(|presenters| presenters.insert(canvas, presenter));
        front
    }
}
