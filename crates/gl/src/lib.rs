pub mod abi;
mod api;
mod context_abi;
mod egl;

use core::cell::{Cell, RefCell};
use core::ffi::{CStr, c_char, c_void};
use std::collections::HashMap;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU32, Ordering};

use api::Api;
use egl::Egl;

pub use egl::Platform;

const FRAMEBUFFER: u32 = 0x8D40;
const READ_FRAMEBUFFER: u32 = 0x8CA8;
const DRAW_FRAMEBUFFER: u32 = 0x8CA9;
const RENDERBUFFER: u32 = 0x8D41;
const TEXTURE_2D: u32 = 0x0DE1;
const COLOR_ATTACHMENT0: u32 = 0x8CE0;
const DEPTH_STENCIL_ATTACHMENT: u32 = 0x821A;
const DEPTH24_STENCIL8: u32 = 0x88F0;
const DEPTH_STENCIL: u32 = 0x84F9;
const RGBA8: u32 = 0x8058;
const RGB8: u32 = 0x8051;
const RGBA: u32 = 0x1908;
const RGB: u32 = 0x1907;
const UNSIGNED_BYTE: u32 = 0x1401;
const FLOAT: u32 = 0x1406;
const HALF_FLOAT: u32 = 0x140B;
const HALF_FLOAT_OES: u32 = 0x8D61;
const RGBA16F: u32 = 0x881A;
const SRGB_ALPHA: u32 = 0x8C42;
const SRGB8_ALPHA8: u32 = 0x8C43;
const TEXTURE_MIN_FILTER: u32 = 0x2801;
const TEXTURE_MAG_FILTER: u32 = 0x2800;
const TEXTURE_WRAP_S: u32 = 0x2802;
const TEXTURE_WRAP_T: u32 = 0x2803;
const LINEAR: i32 = 0x2601;
const CLAMP_TO_EDGE: i32 = 0x812F;
const COLOR_BUFFER_BIT: u32 = 0x4000;
const DEPTH_BUFFER_BIT: u32 = 0x0100;
const STENCIL_BUFFER_BIT: u32 = 0x0400;
const NEAREST: u32 = 0x2600;
const SCISSOR_TEST: u32 = 0x0C11;
const RASTERIZER_DISCARD: u32 = 0x8C89;
const READ_FRAMEBUFFER_BINDING: u32 = 0x8CAA;
const DRAW_FRAMEBUFFER_BINDING: u32 = 0x8CA6;
const FRAMEBUFFER_BINDING: u32 = 0x8CA6;
const RENDERBUFFER_BINDING: u32 = 0x8CA7;
const TEXTURE_BINDING_2D: u32 = 0x8069;
const ACTIVE_TEXTURE: u32 = 0x84E0;
const TEXTURE0: u32 = 0x84C0;
const COLOR_CLEAR_VALUE: u32 = 0x0C22;
const COLOR_WRITEMASK: u32 = 0x0C23;
const DEPTH_CLEAR_VALUE: u32 = 0x0B73;
const DEPTH_WRITEMASK: u32 = 0x0B72;
const STENCIL_CLEAR_VALUE: u32 = 0x0B91;
const STENCIL_WRITEMASK: u32 = 0x0B98;
const STENCIL_BACK_WRITEMASK: u32 = 0x8CA5;
const FRONT: u32 = 0x0404;
const BACK: u32 = 0x0405;
const MAX_SAMPLES: u32 = 0x8D57;
const PIXEL_PACK_BUFFER_BINDING: u32 = 0x88ED;
const PIXEL_UNPACK_BUFFER_BINDING: u32 = 0x88EF;
const PIXEL_PACK_BUFFER: u32 = 0x88EB;
const PIXEL_UNPACK_BUFFER: u32 = 0x88EC;
const PACK_ALIGNMENT: u32 = 0x0D05;
const MAP_READ_BIT: u32 = 0x0001;

pub const ALPHA: u32 = 1;
pub const DEPTH: u32 = 2;
pub const STENCIL: u32 = 4;
pub const ANTIALIAS: u32 = 8;
pub const PRESERVE: u32 = 16;

struct Shared {
    egl: Egl,
    api: Api,
}

unsafe impl Send for Shared {}
unsafe impl Sync for Shared {}

static SHARED: OnceLock<Option<Shared>> = OnceLock::new();
static NEXT: AtomicU32 = AtomicU32::new(1);

#[derive(Default)]
struct Buffers {
    width: i32,
    height: i32,
    format: u32,
    texture: u32,
    framebuffer: u32,
    depth_stencil: u32,
    multisample: u32,
    multisample_color: u32,
    multisample_depth_stencil: u32,
}

struct Context {
    handle: *mut c_void,
    version: u32,
    flags: u32,
    buffers: Buffers,
    surface: *mut c_void,
    window: *mut c_void,
    #[cfg(target_os = "ios")]
    ring: nativium_layer::Ring<Pbuffer>,
    syncs: HashMap<u32, *const c_void>,
    next_sync: u32,
}

#[cfg(target_os = "ios")]
struct Pbuffer(*mut c_void);

#[cfg(target_os = "ios")]
impl Drop for Pbuffer {
    fn drop(&mut self) {
        if let Some(shared) = shared() {
            unsafe { shared.egl.destroy_surface(self.0) };
        }
    }
}

thread_local! {
    static CONTEXTS: RefCell<HashMap<u32, Context>> = RefCell::new(HashMap::new());
    static CURRENT: Cell<u32> = const { Cell::new(0) };
    static WINDOWS: RefCell<HashMap<u32, usize>> = RefCell::new(HashMap::new());
}

fn shared() -> Option<&'static Shared> {
    SHARED.get().and_then(Option::as_ref)
}

pub fn init(egl_path: &str, gles_path: &str, platform: Platform) -> bool {
    SHARED
        .get_or_init(|| {
            let egl = unsafe { Egl::open(egl_path, gles_path, platform)? };
            let api = unsafe { Api::load(&|name| egl.proc_address(name))? };
            Some(Shared { egl, api })
        })
        .is_some()
}

fn make_current(id: u32, context: &Context, shared: &Shared) -> bool {
    if CURRENT.get() == id {
        return true;
    }
    let made = unsafe {
        shared
            .egl
            .make_current(core::ptr::null_mut(), context.handle)
    };
    if made {
        CURRENT.set(id);
    }
    made
}

pub(crate) fn with_api<R>(ctx: u32, fallback: R, f: impl FnOnce(&Api) -> R) -> R {
    let Some(shared) = shared() else {
        return fallback;
    };
    let ready = CONTEXTS.with_borrow(|contexts| {
        contexts
            .get(&ctx)
            .is_some_and(|context| make_current(ctx, context, shared))
    });
    if ready { f(&shared.api) } else { fallback }
}

pub(crate) fn with_sync(ctx: u32, id: u32) -> *const c_void {
    CONTEXTS.with_borrow(|contexts| {
        contexts
            .get(&ctx)
            .and_then(|context| context.syncs.get(&id).copied())
            .unwrap_or(core::ptr::null())
    })
}

pub(crate) fn store_sync(ctx: u32, sync: *const c_void) -> u32 {
    if sync.is_null() {
        return 0;
    }
    CONTEXTS.with_borrow_mut(|contexts| {
        let Some(context) = contexts.get_mut(&ctx) else {
            return 0;
        };
        context.next_sync += 1;
        let id = context.next_sync;
        context.syncs.insert(id, sync);
        id
    })
}

pub(crate) fn forget_sync(ctx: u32, id: u32) {
    CONTEXTS.with_borrow_mut(|contexts| {
        if let Some(context) = contexts.get_mut(&ctx) {
            context.syncs.remove(&id);
        }
    });
}

pub(crate) struct Strings {
    _storage: Vec<u8>,
    pub pointers: Vec<*const c_char>,
}

pub(crate) unsafe fn split_strings(data: *const c_char, len: usize) -> Strings {
    let mut storage = if data.is_null() || len == 0 {
        Vec::new()
    } else {
        unsafe { core::slice::from_raw_parts(data.cast::<u8>(), len) }.to_vec()
    };
    storage.push(0);
    let mut pointers = Vec::new();
    let mut start = 0;
    for index in 0..storage.len() {
        if storage[index] == 0 {
            if index > start || index + 1 < storage.len() {
                pointers.push(unsafe { storage.as_ptr().add(start) }.cast::<c_char>());
            }
            start = index + 1;
        }
    }
    Strings {
        _storage: storage,
        pointers,
    }
}

pub fn create(version: u32, flags: u32, width: i32, height: i32) -> u32 {
    let Some(shared) = shared() else { return 0 };
    let handle = unsafe { shared.egl.create_context(version) };
    if handle.is_null() {
        return 0;
    }
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let context = Context {
        handle,
        version,
        flags,
        buffers: Buffers::default(),
        surface: core::ptr::null_mut(),
        window: core::ptr::null_mut(),
        #[cfg(target_os = "ios")]
        ring: nativium_layer::Ring::default(),
        syncs: HashMap::new(),
        next_sync: 0,
    };
    CONTEXTS.with_borrow_mut(|contexts| contexts.insert(id, context));
    if !with_api(id, false, |api| unsafe { prepare(api, version) }) {
        destroy(id);
        return 0;
    }
    resize(id, width, height, 0);
    id
}

unsafe fn prepare(api: &Api, version: u32) -> bool {
    if version < 2 {
        for name in [
            c"GL_ANGLE_framebuffer_multisample",
            c"GL_ANGLE_framebuffer_blit",
            c"GL_OES_rgb8_rgba8",
        ] {
            unsafe { (api.request_extension_angle)(name.as_ptr()) };
        }
    }
    true
}

pub fn destroy(id: u32) {
    let Some(shared) = shared() else { return };
    let removed = CONTEXTS.with_borrow_mut(|contexts| contexts.remove(&id));
    if let Some(context) = removed {
        if CURRENT.get() == id {
            unsafe {
                shared
                    .egl
                    .make_current(core::ptr::null_mut(), core::ptr::null_mut())
            };
            CURRENT.set(0);
        }
        unsafe {
            if !context.surface.is_null() {
                shared.egl.destroy_surface(context.surface);
            }
            shared.egl.destroy_context(context.handle);
        }
    }
}

fn integer(api: &Api, name: u32) -> i32 {
    let mut value = [0i32; 4];
    let mut length = 0i32;
    unsafe {
        (api.get_integerv_robust_angle)(
            name,
            4,
            (&raw mut length).cast(),
            value.as_mut_ptr().cast(),
        )
    };
    value[0]
}

fn floats(api: &Api, name: u32) -> [f32; 4] {
    let mut value = [0f32; 4];
    let mut length = 0i32;
    unsafe {
        (api.get_floatv_robust_angle)(name, 4, (&raw mut length).cast(), value.as_mut_ptr().cast())
    };
    value
}

fn booleans(api: &Api, name: u32) -> [u8; 4] {
    let mut value = [0u8; 4];
    let mut length = 0i32;
    unsafe {
        (api.get_booleanv_robust_angle)(
            name,
            4,
            (&raw mut length).cast(),
            value.as_mut_ptr().cast(),
        )
    };
    value
}

#[cfg(target_os = "android")]
pub(crate) fn prime_read(ctx: u32, api: &Api) {
    const FRAMEBUFFER_COMPLETE: u32 = 0x8CD5;
    const SCISSOR_BOX: u32 = 0x0C10;
    let es3 = CONTEXTS.with_borrow(|contexts| contexts.get(&ctx).is_some_and(|c| c.version >= 2));
    let (read_target, read_binding) = if es3 {
        (READ_FRAMEBUFFER, READ_FRAMEBUFFER_BINDING)
    } else {
        (FRAMEBUFFER, FRAMEBUFFER_BINDING)
    };
    let read = integer(api, read_binding);
    unsafe {
        if read == 0 || (api.check_framebuffer_status)(read_target) != FRAMEBUFFER_COMPLETE {
            return;
        }
        let draw = integer(
            api,
            if es3 {
                DRAW_FRAMEBUFFER_BINDING
            } else {
                FRAMEBUFFER_BINDING
            },
        );
        let scissor = (api.is_enabled)(SCISSOR_TEST);
        let mut rect = [0i32; 4];
        let mut length = 0i32;
        (api.get_integerv_robust_angle)(
            SCISSOR_BOX,
            4,
            (&raw mut length).cast(),
            rect.as_mut_ptr().cast(),
        );
        let depth_mask = booleans(api, DEPTH_WRITEMASK);
        let front = integer(api, STENCIL_WRITEMASK);
        let back = integer(api, STENCIL_BACK_WRITEMASK);
        if es3 && draw != read {
            (api.bind_framebuffer)(DRAW_FRAMEBUFFER, read as u32);
        }
        (api.enable)(SCISSOR_TEST);
        (api.scissor)(0, 0, 0, 0);
        (api.depth_mask)(1);
        (api.stencil_mask_separate)(FRONT, u32::MAX);
        (api.stencil_mask_separate)(BACK, u32::MAX);
        (api.clear)(DEPTH_BUFFER_BIT | STENCIL_BUFFER_BIT);
        (api.depth_mask)(depth_mask[0]);
        (api.stencil_mask_separate)(FRONT, front as u32);
        (api.stencil_mask_separate)(BACK, back as u32);
        (api.scissor)(rect[0], rect[1], rect[2], rect[3]);
        if scissor == 0 {
            (api.disable)(SCISSOR_TEST);
        }
        if es3 && draw != read {
            (api.bind_framebuffer)(DRAW_FRAMEBUFFER, draw as u32);
        }
    }
}

#[cfg(not(target_os = "android"))]
pub(crate) fn prime_read(_: u32, _: &Api) {}

#[cfg(target_os = "android")]
fn pixel_bytes(format: u32, kind: u32) -> Option<usize> {
    let components = match format {
        0x1902 | 0x1903 | 0x1906 | 0x1909 | 0x8D94 => 1,
        0x190A | 0x8227 | 0x8228 => 2,
        0x1907 | 0x8D98 => 3,
        0x1908 | 0x8D99 | 0x80E1 => 4,
        _ => return None,
    };
    match kind {
        0x1400 | 0x1401 => Some(components),
        0x1402 | 0x1403 | 0x140B | 0x8D61 => Some(components * 2),
        0x1404..=0x1406 => Some(components * 4),
        0x8033 | 0x8034 | 0x8363 => Some(2),
        0x8368 | 0x8C3B | 0x8C3E | 0x84FA => Some(4),
        _ => None,
    }
}

#[cfg(target_os = "android")]
#[allow(clippy::too_many_arguments)]
fn read_tight(
    ctx: u32,
    api: &Api,
    area: [i32; 4],
    format: u32,
    kind: u32,
    pixels: *mut c_void,
    len: usize,
) -> bool {
    const PACK_ROW_LENGTH: u32 = 0x0D02;
    const PACK_SKIP_ROWS: u32 = 0x0D03;
    const PACK_SKIP_PIXELS: u32 = 0x0D04;
    let [x, y, width, height] = area;
    let es3 = CONTEXTS.with_borrow(|contexts| contexts.get(&ctx).is_some_and(|c| c.version >= 2));
    let Some(bytes) = pixel_bytes(format, kind) else {
        return false;
    };
    if pixels.is_null()
        || width <= 0
        || height <= 0
        || (es3 && integer(api, PIXEL_PACK_BUFFER_BINDING) != 0)
    {
        return false;
    }
    let alignment = integer(api, PACK_ALIGNMENT).max(1) as usize;
    let [row_length, skip_rows, skip_pixels] = if es3 {
        [PACK_ROW_LENGTH, PACK_SKIP_ROWS, PACK_SKIP_PIXELS]
            .map(|name| integer(api, name).max(0) as usize)
    } else {
        [0, 0, 0]
    };
    let (width, height) = (width as usize, height as usize);
    let tight = width * bytes;
    let stride =
        (if row_length > 0 { row_length } else { width } * bytes).div_ceil(alignment) * alignment;
    let start = skip_rows * stride + skip_pixels * bytes;
    let end = start + (height - 1) * stride + tight;
    if (start == 0 && (stride == tight || height == 1))
        || end > len
        || skip_pixels + width > if row_length > 0 { row_length } else { width }
    {
        return false;
    }
    let destination = unsafe { core::slice::from_raw_parts_mut(pixels.cast::<u8>(), len) };
    let mut temporary = vec![0u8; tight * height];
    for (row, chunk) in temporary.chunks_exact_mut(tight).enumerate() {
        let at = start + row * stride;
        chunk.copy_from_slice(&destination[at..at + tight]);
    }
    let mut length = 0i32;
    let mut columns = 0i32;
    let mut rows = 0i32;
    unsafe {
        (api.pixel_storei)(PACK_ALIGNMENT, 1);
        if es3 {
            for name in [PACK_ROW_LENGTH, PACK_SKIP_ROWS, PACK_SKIP_PIXELS] {
                (api.pixel_storei)(name, 0);
            }
        }
        (api.read_pixels_robust_angle)(
            x,
            y,
            width as i32,
            height as i32,
            format,
            kind,
            temporary.len().min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            (&raw mut columns).cast(),
            (&raw mut rows).cast(),
            temporary.as_mut_ptr().cast(),
        );
        (api.pixel_storei)(PACK_ALIGNMENT, alignment as i32);
        if es3 {
            for (name, value) in [
                (PACK_ROW_LENGTH, row_length),
                (PACK_SKIP_ROWS, skip_rows),
                (PACK_SKIP_PIXELS, skip_pixels),
            ] {
                (api.pixel_storei)(name, value as i32);
            }
        }
    }
    for (row, chunk) in temporary.chunks_exact(tight).enumerate() {
        let at = start + row * stride;
        destination[at..at + tight].copy_from_slice(chunk);
    }
    true
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn read_pixels(
    ctx: u32,
    api: &Api,
    area: [i32; 4],
    format: u32,
    kind: u32,
    pixels: *mut c_void,
    len: usize,
) {
    prime_read(ctx, api);
    #[cfg(target_os = "android")]
    if read_tight(ctx, api, area, format, kind, pixels, len) {
        return;
    }
    let [x, y, width, height] = area;
    let mut length = 0i32;
    let mut columns = 0i32;
    let mut rows = 0i32;
    unsafe {
        (api.read_pixels_robust_angle)(
            x,
            y,
            width,
            height,
            format,
            kind,
            len.min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            (&raw mut columns).cast(),
            (&raw mut rows).cast(),
            pixels,
        );
    }
}

struct Saved {
    read: i32,
    draw: i32,
    renderbuffer: i32,
    texture: i32,
    active: i32,
    scissor: bool,
    discard: bool,
    pack: i32,
    unpack: i32,
}

fn save(api: &Api, version: u32) -> Saved {
    let es3 = version >= 2;
    let active = integer(api, ACTIVE_TEXTURE);
    unsafe { (api.active_texture)(TEXTURE0) };
    let saved = Saved {
        read: integer(
            api,
            if es3 {
                READ_FRAMEBUFFER_BINDING
            } else {
                FRAMEBUFFER_BINDING
            },
        ),
        draw: integer(
            api,
            if es3 {
                DRAW_FRAMEBUFFER_BINDING
            } else {
                FRAMEBUFFER_BINDING
            },
        ),
        renderbuffer: integer(api, RENDERBUFFER_BINDING),
        texture: integer(api, TEXTURE_BINDING_2D),
        active,
        scissor: unsafe { (api.is_enabled)(SCISSOR_TEST) } != 0,
        discard: es3 && unsafe { (api.is_enabled)(RASTERIZER_DISCARD) } != 0,
        pack: if es3 {
            integer(api, PIXEL_PACK_BUFFER_BINDING)
        } else {
            0
        },
        unpack: if es3 {
            integer(api, PIXEL_UNPACK_BUFFER_BINDING)
        } else {
            0
        },
    };
    unsafe {
        (api.disable)(SCISSOR_TEST);
        if es3 {
            (api.disable)(RASTERIZER_DISCARD);
            (api.bind_buffer)(PIXEL_PACK_BUFFER, 0);
            (api.bind_buffer)(PIXEL_UNPACK_BUFFER, 0);
        }
    }
    saved
}

fn restore(api: &Api, version: u32, saved: &Saved) {
    unsafe {
        if version >= 2 {
            (api.bind_framebuffer)(READ_FRAMEBUFFER, saved.read as u32);
            (api.bind_framebuffer)(DRAW_FRAMEBUFFER, saved.draw as u32);
            if saved.discard {
                (api.enable)(RASTERIZER_DISCARD);
            }
            (api.bind_buffer)(PIXEL_PACK_BUFFER, saved.pack as u32);
            (api.bind_buffer)(PIXEL_UNPACK_BUFFER, saved.unpack as u32);
        } else {
            (api.bind_framebuffer)(FRAMEBUFFER, saved.draw as u32);
        }
        (api.bind_renderbuffer)(RENDERBUFFER, saved.renderbuffer as u32);
        (api.active_texture)(TEXTURE0);
        (api.bind_texture)(TEXTURE_2D, saved.texture as u32);
        (api.active_texture)(saved.active as u32);
        if saved.scissor {
            (api.enable)(SCISSOR_TEST);
        }
    }
}

fn depth_format(version: u32) -> u32 {
    if version >= 2 {
        DEPTH24_STENCIL8
    } else {
        DEPTH_STENCIL
    }
}

fn storage(api: &Api, version: u32, samples: i32, format: u32, width: i32, height: i32) {
    unsafe {
        if samples == 0 {
            (api.renderbuffer_storage)(RENDERBUFFER, format, width, height);
        } else if version >= 2 {
            (api.renderbuffer_storage_multisample)(RENDERBUFFER, samples, format, width, height);
        } else {
            (api.renderbuffer_storage_multisample_angle)(
                RENDERBUFFER,
                samples,
                format,
                width,
                height,
            );
        }
    }
}

pub fn resize(id: u32, width: i32, height: i32, format: u32) -> u32 {
    let Some(shared) = shared() else { return 0 };
    let Some((version, flags, old)) = CONTEXTS.with_borrow_mut(|contexts| {
        let context = contexts.get_mut(&id)?;
        Some((
            context.version,
            context.flags,
            core::mem::take(&mut context.buffers),
        ))
    }) else {
        return 0;
    };
    let buffers = with_api(id, Buffers::default(), |api| {
        let saved = save(api, version);
        unsafe {
            let mut names = [old.texture];
            (api.delete_textures)(1, names.as_mut_ptr().cast());
            let mut names = [old.framebuffer, old.multisample];
            (api.delete_framebuffers)(2, names.as_mut_ptr().cast());
            let mut names = [
                old.depth_stencil,
                old.multisample_color,
                old.multisample_depth_stencil,
            ];
            (api.delete_renderbuffers)(3, names.as_mut_ptr().cast());
        }
        let width = width.max(1);
        let height = height.max(1);
        let alpha = flags & ALPHA != 0;
        let depth_stencil = flags & (DEPTH | STENCIL) != 0;
        let samples = if flags & ANTIALIAS != 0 {
            integer(api, MAX_SAMPLES).min(4)
        } else {
            0
        };
        let mut buffers = Buffers {
            width,
            height,
            format,
            ..Buffers::default()
        };
        unsafe {
            let mut name = [0u32];
            (api.gen_textures)(1, name.as_mut_ptr().cast());
            buffers.texture = name[0];
            (api.active_texture)(TEXTURE0);
            (api.bind_texture)(TEXTURE_2D, buffers.texture);
            for (pname, value) in [
                (TEXTURE_MIN_FILTER, LINEAR),
                (TEXTURE_MAG_FILTER, LINEAR),
                (TEXTURE_WRAP_S, CLAMP_TO_EDGE),
                (TEXTURE_WRAP_T, CLAMP_TO_EDGE),
            ] {
                (api.tex_parameteri)(TEXTURE_2D, pname, value);
            }
            let es3 = version >= 2;
            let (internal, layout, kind, sized) = match format {
                SRGB8_ALPHA8 if es3 => (SRGB8_ALPHA8, RGBA, UNSIGNED_BYTE, SRGB8_ALPHA8),
                SRGB8_ALPHA8 => (SRGB_ALPHA, SRGB_ALPHA, UNSIGNED_BYTE, SRGB8_ALPHA8),
                RGBA16F if es3 => (RGBA16F, RGBA, HALF_FLOAT, RGBA16F),
                RGBA16F => (RGBA, RGBA, HALF_FLOAT_OES, RGBA16F),
                _ if !alpha => (if es3 { RGB8 } else { RGB }, RGB, UNSIGNED_BYTE, RGB8),
                _ => (if es3 { RGBA8 } else { RGBA }, RGBA, UNSIGNED_BYTE, RGBA8),
            };
            (api.tex_image_2d_robust_angle)(
                TEXTURE_2D,
                0,
                internal as i32,
                width,
                height,
                0,
                layout,
                kind,
                0,
                core::ptr::null_mut(),
            );
            (api.gen_framebuffers)(1, name.as_mut_ptr().cast());
            buffers.framebuffer = name[0];
            (api.bind_framebuffer)(FRAMEBUFFER, buffers.framebuffer);
            (api.framebuffer_texture_2d)(
                FRAMEBUFFER,
                COLOR_ATTACHMENT0,
                TEXTURE_2D,
                buffers.texture,
                0,
            );
            if samples == 0 && depth_stencil {
                (api.gen_renderbuffers)(1, name.as_mut_ptr().cast());
                buffers.depth_stencil = name[0];
                (api.bind_renderbuffer)(RENDERBUFFER, buffers.depth_stencil);
                storage(api, version, 0, depth_format(version), width, height);
                attach_depth_stencil(api, buffers.depth_stencil);
            }
            if samples > 0 {
                (api.gen_framebuffers)(1, name.as_mut_ptr().cast());
                buffers.multisample = name[0];
                (api.bind_framebuffer)(FRAMEBUFFER, buffers.multisample);
                (api.gen_renderbuffers)(1, name.as_mut_ptr().cast());
                buffers.multisample_color = name[0];
                (api.bind_renderbuffer)(RENDERBUFFER, buffers.multisample_color);
                storage(api, version, samples, sized, width, height);
                (api.framebuffer_renderbuffer)(
                    FRAMEBUFFER,
                    COLOR_ATTACHMENT0,
                    RENDERBUFFER,
                    buffers.multisample_color,
                );
                if depth_stencil {
                    (api.gen_renderbuffers)(1, name.as_mut_ptr().cast());
                    buffers.multisample_depth_stencil = name[0];
                    (api.bind_renderbuffer)(RENDERBUFFER, buffers.multisample_depth_stencil);
                    storage(api, version, samples, depth_format(version), width, height);
                    attach_depth_stencil(api, buffers.multisample_depth_stencil);
                }
            }
        }
        restore(api, version, &saved);
        buffers
    });
    let target = if buffers.multisample != 0 {
        buffers.multisample
    } else {
        buffers.framebuffer
    };
    CONTEXTS.with_borrow_mut(|contexts| {
        if let Some(context) = contexts.get_mut(&id) {
            context.buffers = buffers;
        }
    });
    let _ = shared;
    target
}

fn attach_depth_stencil(api: &Api, renderbuffer: u32) {
    unsafe {
        (api.framebuffer_renderbuffer)(
            FRAMEBUFFER,
            DEPTH_STENCIL_ATTACHMENT,
            RENDERBUFFER,
            renderbuffer,
        );
    }
}

fn buffers_of(id: u32) -> Option<(u32, u32, i32, i32, u32, u32)> {
    CONTEXTS.with_borrow(|contexts| {
        let context = contexts.get(&id)?;
        let b = &context.buffers;
        Some((
            context.version,
            context.flags,
            b.width,
            b.height,
            b.framebuffer,
            b.multisample,
        ))
    })
}

fn blit(api: &Api, version: u32, width: i32, height: i32, mask: u32, is_flipped: bool) {
    let (bottom, top) = if is_flipped { (height, 0) } else { (0, height) };
    unsafe {
        if version >= 2 {
            (api.blit_framebuffer)(0, 0, width, height, 0, bottom, width, top, mask, NEAREST);
        } else {
            (api.blit_framebuffer_angle)(0, 0, width, height, 0, bottom, width, top, mask, NEAREST);
        }
    }
}

pub fn resolve(id: u32) -> u32 {
    let Some((version, _, width, height, framebuffer, multisample)) = buffers_of(id) else {
        return 0;
    };
    if multisample != 0 {
        with_api(id, (), |api| {
            let saved = save(api, version);
            unsafe {
                (api.bind_framebuffer)(READ_FRAMEBUFFER, multisample);
                (api.bind_framebuffer)(DRAW_FRAMEBUFFER, framebuffer);
            }
            blit(api, version, width, height, COLOR_BUFFER_BIT, false);
            restore(api, version, &saved);
        });
    }
    framebuffer
}

pub fn clear_drawing_buffer(id: u32) {
    let Some((version, flags, _, _, framebuffer, multisample)) = buffers_of(id) else {
        return;
    };
    with_api(id, (), |api| unsafe {
        let saved = save(api, version);
        let color = floats(api, COLOR_CLEAR_VALUE);
        let mask = booleans(api, COLOR_WRITEMASK);
        let depth_mask = booleans(api, DEPTH_WRITEMASK);
        let depth = floats(api, DEPTH_CLEAR_VALUE);
        let stencil = integer(api, STENCIL_CLEAR_VALUE);
        let front = integer(api, STENCIL_WRITEMASK);
        let back = integer(api, STENCIL_BACK_WRITEMASK);
        (api.clear_color)(0.0, 0.0, 0.0, 0.0);
        (api.color_mask)(1, 1, 1, 1);
        (api.depth_mask)(1);
        (api.clear_depthf)(1.0);
        (api.clear_stencil)(0);
        (api.stencil_mask_separate)(FRONT, u32::MAX);
        (api.stencil_mask_separate)(BACK, u32::MAX);
        let mut bits = COLOR_BUFFER_BIT;
        if flags & DEPTH != 0 {
            bits |= DEPTH_BUFFER_BIT;
        }
        if flags & STENCIL != 0 {
            bits |= STENCIL_BUFFER_BIT;
        }
        for target in [framebuffer, multisample] {
            if target != 0 {
                (api.bind_framebuffer)(FRAMEBUFFER, target);
                (api.clear)(bits);
            }
        }
        (api.clear_color)(color[0], color[1], color[2], color[3]);
        (api.color_mask)(mask[0], mask[1], mask[2], mask[3]);
        (api.depth_mask)(depth_mask[0]);
        (api.clear_depthf)(depth[0]);
        (api.clear_stencil)(stencil);
        (api.stencil_mask_separate)(FRONT, front as u32);
        (api.stencil_mask_separate)(BACK, back as u32);
        restore(api, version, &saved);
    });
}

pub fn read(id: u32, out: &mut [u8]) -> bool {
    let Some((version, _, width, height, _, _)) = buffers_of(id) else {
        return false;
    };
    let needed = width as usize * height as usize * 4;
    if out.len() < needed {
        return false;
    }
    let is_float = CONTEXTS.with_borrow(|contexts| {
        contexts
            .get(&id)
            .is_some_and(|context| context.buffers.format == RGBA16F)
    });
    let mut floats = vec![0f32; if is_float { needed } else { 0 }];
    let framebuffer = resolve(id);
    with_api(id, false, |api| unsafe {
        let saved = save(api, version);
        let alignment = integer(api, PACK_ALIGNMENT);
        (api.pixel_storei)(PACK_ALIGNMENT, 4);
        if version >= 2 {
            (api.bind_buffer)(PIXEL_PACK_BUFFER, 0);
            (api.bind_framebuffer)(READ_FRAMEBUFFER, framebuffer);
        } else {
            (api.bind_framebuffer)(FRAMEBUFFER, framebuffer);
        }
        prime_read(id, api);
        let mut length = 0i32;
        let mut columns = 0i32;
        let mut rows = 0i32;
        let (kind, size, pointer): (u32, usize, *mut c_void) = if is_float {
            (FLOAT, needed * 4, floats.as_mut_ptr().cast())
        } else {
            (UNSIGNED_BYTE, out.len(), out.as_mut_ptr().cast())
        };
        (api.read_pixels_robust_angle)(
            0,
            0,
            width,
            height,
            RGBA,
            kind,
            size.min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            (&raw mut columns).cast(),
            (&raw mut rows).cast(),
            pointer,
        );
        for (byte, value) in out.iter_mut().zip(&floats) {
            *byte = (value.clamp(0.0, 1.0) * 255.0).round() as u8;
        }
        (api.pixel_storei)(PACK_ALIGNMENT, alignment);
        restore(api, version, &saved);
        true
    })
}

pub fn size(id: u32) -> (i32, i32) {
    buffers_of(id).map_or((0, 0), |(_, _, width, height, _, _)| (width, height))
}

pub fn get_string(id: u32, name: u32, index: i32) -> Option<String> {
    with_api(id, None, |api| unsafe {
        let pointer = if index < 0 {
            (api.get_string)(name)
        } else {
            (api.get_stringi)(name, index as u32)
        };
        if pointer.is_null() {
            None
        } else {
            Some(
                CStr::from_ptr(pointer.cast())
                    .to_string_lossy()
                    .into_owned(),
            )
        }
    })
}

pub fn shader_source(id: u32, shader: u32, source: &[u8]) {
    with_api(id, (), |api| unsafe {
        let pointer = source.as_ptr().cast::<c_char>();
        let length = source.len() as i32;
        (api.shader_source)(shader, 1, &pointer, &length);
    });
}

pub fn get_buffer_sub_data(id: u32, target: u32, offset: isize, out: &mut [u8]) -> bool {
    if out.is_empty() {
        return true;
    }
    with_api(id, false, |api| unsafe {
        let mapped = (api.map_buffer_range)(target, offset, out.len() as isize, MAP_READ_BIT);
        if mapped.is_null() {
            return false;
        }
        core::ptr::copy_nonoverlapping(mapped.cast::<u8>(), out.as_mut_ptr(), out.len());
        (api.unmap_buffer)(target);
        true
    })
}

unsafe fn detach(shared: &Shared, id: u32, context: &mut Context) {
    #[cfg(target_os = "ios")]
    {
        context.ring = nativium_layer::Ring::default();
    }
    if !context.surface.is_null() {
        unsafe {
            if CURRENT.get() == id {
                shared
                    .egl
                    .make_current(core::ptr::null_mut(), context.handle);
            }
            shared.egl.destroy_surface(context.surface);
        }
    }
    context.surface = core::ptr::null_mut();
    context.window = core::ptr::null_mut();
}

/// # Safety
/// `window` must be null or a `CALayer` (iOS) or native window (Android), and stay
/// alive until it is replaced or removed for `canvas`.
pub unsafe fn set_window(canvas: u32, window: *mut c_void) {
    let old = WINDOWS.with_borrow_mut(|windows| {
        if window.is_null() {
            windows.remove(&canvas)
        } else {
            windows.insert(canvas, window as usize)
        }
    });
    let Some(old) = old.filter(|old| *old != window as usize) else {
        return;
    };
    let Some(shared) = shared() else { return };
    CONTEXTS.with_borrow_mut(|contexts| {
        for (id, context) in contexts.iter_mut() {
            if context.window as usize == old {
                unsafe { detach(shared, *id, context) };
            }
        }
    });
}

fn window_of(canvas: u32) -> *mut c_void {
    WINDOWS.with_borrow(|windows| {
        windows
            .get(&canvas)
            .map_or(core::ptr::null_mut(), |window| *window as *mut c_void)
    })
}

fn attach(shared: &Shared, id: u32, window: *mut c_void) -> bool {
    CONTEXTS.with_borrow_mut(|contexts| {
        let Some(context) = contexts.get_mut(&id) else {
            return false;
        };
        if context.window == window && (cfg!(target_os = "ios") || !context.surface.is_null()) {
            return true;
        }
        unsafe { detach(shared, id, context) };
        #[cfg(not(target_os = "ios"))]
        {
            context.surface = unsafe { shared.egl.create_window_surface(window) };
            if context.surface.is_null() {
                return false;
            }
        }
        context.window = window;
        true
    })
}

pub fn present(id: u32, canvas: u32) -> bool {
    let Some(shared) = shared() else { return false };
    let window = window_of(canvas);
    if window.is_null() || !attach(shared, id, window) {
        return false;
    }
    let Some((version, flags, width, height, _, _)) = buffers_of(id) else {
        return false;
    };
    let resolved = resolve(id);
    let presented = CONTEXTS.with_borrow_mut(|contexts| {
        let Some(context) = contexts.get_mut(&id) else {
            return false;
        };
        if !make_current(id, context, shared) {
            return false;
        }
        let handle = context.handle;
        #[cfg(target_os = "ios")]
        let Some(slot) = context.ring.next(width as u32, height as u32, |surface| {
            let pbuffer = unsafe {
                shared
                    .egl
                    .create_iosurface_pbuffer(surface.as_ptr(), width as u32, height as u32)
            };
            (!pbuffer.is_null()).then_some(Pbuffer(pbuffer))
        }) else {
            return false;
        };
        #[cfg(target_os = "ios")]
        let target = slot.value.0;
        #[cfg(not(target_os = "ios"))]
        let target = context.surface;
        unsafe {
            if !shared.egl.make_current(target, handle) {
                return false;
            }
            let api = &shared.api;
            let saved = save(api, version);
            (api.bind_framebuffer)(READ_FRAMEBUFFER, resolved);
            (api.bind_framebuffer)(DRAW_FRAMEBUFFER, 0);
            blit(
                api,
                version,
                width,
                height,
                COLOR_BUFFER_BIT,
                cfg!(target_os = "ios"),
            );
            restore(api, version, &saved);
            #[cfg(target_os = "ios")]
            let shown = {
                shared.egl.wait_until_scheduled();
                nativium_layer::show(window, &slot.surface);
                true
            };
            #[cfg(not(target_os = "ios"))]
            let shown = shared.egl.swap(target);
            shared.egl.make_current(core::ptr::null_mut(), handle);
            shown
        }
    });
    if presented && flags & PRESERVE == 0 {
        clear_drawing_buffer(id);
    }
    presented
}

pub fn description() -> String {
    shared()
        .map(|shared| shared.egl.description())
        .unwrap_or_default()
}
