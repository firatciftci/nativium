#![allow(clippy::missing_safety_doc, clippy::too_many_arguments)]

use core::ffi::{c_char, c_void};

use crate::{forget_sync, split_strings, store_sync, with_api, with_sync};

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_active_texture(ctx: u32, texture: u32) {
    with_api(ctx, (), |api| unsafe { (api.active_texture)(texture) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_attach_shader(ctx: u32, program: u32, shader: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.attach_shader)(program, shader)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_begin_pixel_local_storage_angle(
    ctx: u32,
    n: i32,
    loadops: *mut c_void,
    loadops_len: usize,
) {
    let _ = loadops_len;
    with_api(ctx, (), |api| unsafe {
        (api.begin_pixel_local_storage_angle)(n, loadops)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_begin_query(ctx: u32, target: u32, id: u32) {
    with_api(ctx, (), |api| unsafe { (api.begin_query)(target, id) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_begin_query_ext(ctx: u32, target: u32, id: u32) {
    with_api(ctx, (), |api| unsafe { (api.begin_query_ext)(target, id) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_begin_transform_feedback(ctx: u32, primitive_mode: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.begin_transform_feedback)(primitive_mode)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_bind_attrib_location(
    ctx: u32,
    program: u32,
    index: u32,
    name: *const c_char,
) {
    with_api(ctx, (), |api| unsafe {
        (api.bind_attrib_location)(program, index, name)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_bind_buffer(ctx: u32, target: u32, buffer: u32) {
    with_api(ctx, (), |api| unsafe { (api.bind_buffer)(target, buffer) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_bind_buffer_base(ctx: u32, target: u32, index: u32, buffer: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.bind_buffer_base)(target, index, buffer)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_bind_buffer_range(
    ctx: u32,
    target: u32,
    index: u32,
    buffer: u32,
    offset: isize,
    size: isize,
) {
    with_api(ctx, (), |api| unsafe {
        (api.bind_buffer_range)(target, index, buffer, offset, size)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_bind_framebuffer(ctx: u32, target: u32, framebuffer: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.bind_framebuffer)(target, framebuffer)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_bind_renderbuffer(ctx: u32, target: u32, renderbuffer: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.bind_renderbuffer)(target, renderbuffer)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_bind_sampler(ctx: u32, unit: u32, sampler: u32) {
    with_api(ctx, (), |api| unsafe { (api.bind_sampler)(unit, sampler) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_bind_texture(ctx: u32, target: u32, texture: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.bind_texture)(target, texture)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_bind_transform_feedback(ctx: u32, target: u32, id: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.bind_transform_feedback)(target, id)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_bind_vertex_array(ctx: u32, array: u32) {
    with_api(ctx, (), |api| unsafe { (api.bind_vertex_array)(array) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_bind_vertex_array_oes(ctx: u32, array: u32) {
    with_api(ctx, (), |api| unsafe { (api.bind_vertex_array_oes)(array) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_blend_color(ctx: u32, red: f32, green: f32, blue: f32, alpha: f32) {
    with_api(ctx, (), |api| unsafe {
        (api.blend_color)(red, green, blue, alpha)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_blend_equation(ctx: u32, mode: u32) {
    with_api(ctx, (), |api| unsafe { (api.blend_equation)(mode) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_blend_equationi_oes(ctx: u32, buf: u32, mode: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.blend_equationi_oes)(buf, mode)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_blend_equation_separate(ctx: u32, mode_rgb: u32, mode_alpha: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.blend_equation_separate)(mode_rgb, mode_alpha)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_blend_equation_separatei_oes(
    ctx: u32,
    buf: u32,
    mode_rgb: u32,
    mode_alpha: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.blend_equation_separatei_oes)(buf, mode_rgb, mode_alpha)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_blend_func(ctx: u32, sfactor: u32, dfactor: u32) {
    with_api(ctx, (), |api| unsafe { (api.blend_func)(sfactor, dfactor) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_blend_funci_oes(ctx: u32, buf: u32, src: u32, dst: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.blend_funci_oes)(buf, src, dst)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_blend_func_separate(
    ctx: u32,
    sfactor_rgb: u32,
    dfactor_rgb: u32,
    sfactor_alpha: u32,
    dfactor_alpha: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.blend_func_separate)(sfactor_rgb, dfactor_rgb, sfactor_alpha, dfactor_alpha)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_blend_func_separatei_oes(
    ctx: u32,
    buf: u32,
    src_rgb: u32,
    dst_rgb: u32,
    src_alpha: u32,
    dst_alpha: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.blend_func_separatei_oes)(buf, src_rgb, dst_rgb, src_alpha, dst_alpha)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_blit_framebuffer(
    ctx: u32,
    src_x_0: i32,
    src_y_0: i32,
    src_x_1: i32,
    src_y_1: i32,
    dst_x_0: i32,
    dst_y_0: i32,
    dst_x_1: i32,
    dst_y_1: i32,
    mask: u32,
    filter: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.blit_framebuffer)(
            src_x_0, src_y_0, src_x_1, src_y_1, dst_x_0, dst_y_0, dst_x_1, dst_y_1, mask, filter,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_blit_framebuffer_angle(
    ctx: u32,
    src_x_0: i32,
    src_y_0: i32,
    src_x_1: i32,
    src_y_1: i32,
    dst_x_0: i32,
    dst_y_0: i32,
    dst_x_1: i32,
    dst_y_1: i32,
    mask: u32,
    filter: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.blit_framebuffer_angle)(
            src_x_0, src_y_0, src_x_1, src_y_1, dst_x_0, dst_y_0, dst_x_1, dst_y_1, mask, filter,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_buffer_data(
    ctx: u32,
    target: u32,
    size: isize,
    data: *mut c_void,
    data_len: usize,
    usage: u32,
) {
    let _ = data_len;
    with_api(ctx, (), |api| unsafe {
        (api.buffer_data)(target, size, data, usage)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_buffer_sub_data(
    ctx: u32,
    target: u32,
    offset: isize,
    size: isize,
    data: *mut c_void,
    data_len: usize,
) {
    let _ = data_len;
    with_api(ctx, (), |api| unsafe {
        (api.buffer_sub_data)(target, offset, size, data)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_check_framebuffer_status(ctx: u32, target: u32) -> u32 {
    with_api(ctx, 0, |api| unsafe {
        (api.check_framebuffer_status)(target)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_clear(ctx: u32, mask: u32) {
    with_api(ctx, (), |api| unsafe { (api.clear)(mask) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_clear_bufferfi(
    ctx: u32,
    buffer: u32,
    drawbuffer: i32,
    depth: f32,
    stencil: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.clear_bufferfi)(buffer, drawbuffer, depth, stencil)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_clear_bufferfv(
    ctx: u32,
    buffer: u32,
    drawbuffer: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.clear_bufferfv)(buffer, drawbuffer, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_clear_bufferiv(
    ctx: u32,
    buffer: u32,
    drawbuffer: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.clear_bufferiv)(buffer, drawbuffer, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_clear_bufferuiv(
    ctx: u32,
    buffer: u32,
    drawbuffer: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.clear_bufferuiv)(buffer, drawbuffer, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_clear_color(ctx: u32, red: f32, green: f32, blue: f32, alpha: f32) {
    with_api(ctx, (), |api| unsafe {
        (api.clear_color)(red, green, blue, alpha)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_clear_depthf(ctx: u32, d: f32) {
    with_api(ctx, (), |api| unsafe { (api.clear_depthf)(d) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_clear_stencil(ctx: u32, s: i32) {
    with_api(ctx, (), |api| unsafe { (api.clear_stencil)(s) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_client_wait_sync(
    ctx: u32,
    sync: u32,
    flags: u32,
    timeout: u64,
) -> u32 {
    let sync = with_sync(ctx, sync);
    with_api(ctx, 0, |api| unsafe {
        (api.client_wait_sync)(sync, flags, timeout)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_clip_control_ext(ctx: u32, origin: u32, depth: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.clip_control_ext)(origin, depth)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_color_mask(ctx: u32, red: u8, green: u8, blue: u8, alpha: u8) {
    with_api(ctx, (), |api| unsafe {
        (api.color_mask)(red, green, blue, alpha)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_color_maski_oes(ctx: u32, index: u32, r: u8, g: u8, b: u8, a: u8) {
    with_api(ctx, (), |api| unsafe {
        (api.color_maski_oes)(index, r, g, b, a)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_compile_shader(ctx: u32, shader: u32) {
    with_api(ctx, (), |api| unsafe { (api.compile_shader)(shader) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_compressed_tex_image_2d(
    ctx: u32,
    target: u32,
    level: i32,
    internalformat: u32,
    width: i32,
    height: i32,
    border: i32,
    image_size: i32,
    data: *mut c_void,
    data_len: usize,
) {
    let _ = data_len;
    with_api(ctx, (), |api| unsafe {
        (api.compressed_tex_image_2d)(
            target,
            level,
            internalformat,
            width,
            height,
            border,
            image_size,
            data,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_compressed_tex_image_3d(
    ctx: u32,
    target: u32,
    level: i32,
    internalformat: u32,
    width: i32,
    height: i32,
    depth: i32,
    border: i32,
    image_size: i32,
    data: *mut c_void,
    data_len: usize,
) {
    let _ = data_len;
    with_api(ctx, (), |api| unsafe {
        (api.compressed_tex_image_3d)(
            target,
            level,
            internalformat,
            width,
            height,
            depth,
            border,
            image_size,
            data,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_compressed_tex_sub_image_2d(
    ctx: u32,
    target: u32,
    level: i32,
    xoffset: i32,
    yoffset: i32,
    width: i32,
    height: i32,
    format: u32,
    image_size: i32,
    data: *mut c_void,
    data_len: usize,
) {
    let _ = data_len;
    with_api(ctx, (), |api| unsafe {
        (api.compressed_tex_sub_image_2d)(
            target, level, xoffset, yoffset, width, height, format, image_size, data,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_compressed_tex_sub_image_3d(
    ctx: u32,
    target: u32,
    level: i32,
    xoffset: i32,
    yoffset: i32,
    zoffset: i32,
    width: i32,
    height: i32,
    depth: i32,
    format: u32,
    image_size: i32,
    data: *mut c_void,
    data_len: usize,
) {
    let _ = data_len;
    with_api(ctx, (), |api| unsafe {
        (api.compressed_tex_sub_image_3d)(
            target, level, xoffset, yoffset, zoffset, width, height, depth, format, image_size,
            data,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_copy_buffer_sub_data(
    ctx: u32,
    read_target: u32,
    write_target: u32,
    read_offset: isize,
    write_offset: isize,
    size: isize,
) {
    with_api(ctx, (), |api| unsafe {
        (api.copy_buffer_sub_data)(read_target, write_target, read_offset, write_offset, size)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_copy_tex_image_2d(
    ctx: u32,
    target: u32,
    level: i32,
    internalformat: u32,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    border: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.copy_tex_image_2d)(target, level, internalformat, x, y, width, height, border)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_copy_tex_sub_image_2d(
    ctx: u32,
    target: u32,
    level: i32,
    xoffset: i32,
    yoffset: i32,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.copy_tex_sub_image_2d)(target, level, xoffset, yoffset, x, y, width, height)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_copy_tex_sub_image_3d(
    ctx: u32,
    target: u32,
    level: i32,
    xoffset: i32,
    yoffset: i32,
    zoffset: i32,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.copy_tex_sub_image_3d)(
            target, level, xoffset, yoffset, zoffset, x, y, width, height,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_create_program(ctx: u32) -> u32 {
    with_api(ctx, 0, |api| unsafe { (api.create_program)() })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_create_shader(ctx: u32, kind: u32) -> u32 {
    with_api(ctx, 0, |api| unsafe { (api.create_shader)(kind) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_cull_face(ctx: u32, mode: u32) {
    with_api(ctx, (), |api| unsafe { (api.cull_face)(mode) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_buffers(
    ctx: u32,
    n: i32,
    buffers: *mut c_void,
    buffers_len: usize,
) {
    let _ = buffers_len;
    with_api(ctx, (), |api| unsafe { (api.delete_buffers)(n, buffers) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_framebuffers(
    ctx: u32,
    n: i32,
    framebuffers: *mut c_void,
    framebuffers_len: usize,
) {
    let _ = framebuffers_len;
    with_api(ctx, (), |api| unsafe {
        (api.delete_framebuffers)(n, framebuffers)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_program(ctx: u32, program: u32) {
    with_api(ctx, (), |api| unsafe { (api.delete_program)(program) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_queries(ctx: u32, n: i32, ids: *mut c_void, ids_len: usize) {
    let _ = ids_len;
    with_api(ctx, (), |api| unsafe { (api.delete_queries)(n, ids) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_queries_ext(
    ctx: u32,
    n: i32,
    ids: *mut c_void,
    ids_len: usize,
) {
    let _ = ids_len;
    with_api(ctx, (), |api| unsafe { (api.delete_queries_ext)(n, ids) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_renderbuffers(
    ctx: u32,
    n: i32,
    renderbuffers: *mut c_void,
    renderbuffers_len: usize,
) {
    let _ = renderbuffers_len;
    with_api(ctx, (), |api| unsafe {
        (api.delete_renderbuffers)(n, renderbuffers)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_samplers(
    ctx: u32,
    count: i32,
    samplers: *mut c_void,
    samplers_len: usize,
) {
    let _ = samplers_len;
    with_api(ctx, (), |api| unsafe {
        (api.delete_samplers)(count, samplers)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_shader(ctx: u32, shader: u32) {
    with_api(ctx, (), |api| unsafe { (api.delete_shader)(shader) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_sync(ctx: u32, sync: u32) {
    let sync_id = sync;
    let sync = with_sync(ctx, sync);
    with_api(ctx, (), |api| unsafe { (api.delete_sync)(sync) });
    forget_sync(ctx, sync_id);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_textures(
    ctx: u32,
    n: i32,
    textures: *mut c_void,
    textures_len: usize,
) {
    let _ = textures_len;
    with_api(ctx, (), |api| unsafe { (api.delete_textures)(n, textures) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_transform_feedbacks(
    ctx: u32,
    n: i32,
    ids: *mut c_void,
    ids_len: usize,
) {
    let _ = ids_len;
    with_api(ctx, (), |api| unsafe {
        (api.delete_transform_feedbacks)(n, ids)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_vertex_arrays(
    ctx: u32,
    n: i32,
    arrays: *mut c_void,
    arrays_len: usize,
) {
    let _ = arrays_len;
    with_api(ctx, (), |api| unsafe {
        (api.delete_vertex_arrays)(n, arrays)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_delete_vertex_arrays_oes(
    ctx: u32,
    n: i32,
    arrays: *mut c_void,
    arrays_len: usize,
) {
    let _ = arrays_len;
    with_api(ctx, (), |api| unsafe {
        (api.delete_vertex_arrays_oes)(n, arrays)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_depth_func(ctx: u32, func: u32) {
    with_api(ctx, (), |api| unsafe { (api.depth_func)(func) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_depth_mask(ctx: u32, flag: u8) {
    with_api(ctx, (), |api| unsafe { (api.depth_mask)(flag) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_depth_rangef(ctx: u32, n: f32, f: f32) {
    with_api(ctx, (), |api| unsafe { (api.depth_rangef)(n, f) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_detach_shader(ctx: u32, program: u32, shader: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.detach_shader)(program, shader)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_disable(ctx: u32, cap: u32) {
    with_api(ctx, (), |api| unsafe { (api.disable)(cap) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_disablei_oes(ctx: u32, target: u32, index: u32) {
    with_api(ctx, (), |api| unsafe { (api.disablei_oes)(target, index) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_disable_vertex_attrib_array(ctx: u32, index: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.disable_vertex_attrib_array)(index)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_draw_arrays(ctx: u32, mode: u32, first: i32, count: i32) {
    with_api(ctx, (), |api| unsafe {
        (api.draw_arrays)(mode, first, count)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_draw_arrays_instanced(
    ctx: u32,
    mode: u32,
    first: i32,
    count: i32,
    instancecount: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.draw_arrays_instanced)(mode, first, count, instancecount)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_draw_arrays_instanced_angle(
    ctx: u32,
    mode: u32,
    first: i32,
    count: i32,
    primcount: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.draw_arrays_instanced_angle)(mode, first, count, primcount)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_draw_arrays_instanced_base_instance_angle(
    ctx: u32,
    mode: u32,
    first: i32,
    count: i32,
    instance_count: i32,
    base_instance: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.draw_arrays_instanced_base_instance_angle)(
            mode,
            first,
            count,
            instance_count,
            base_instance,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_draw_buffers(ctx: u32, n: i32, bufs: *mut c_void, bufs_len: usize) {
    let _ = bufs_len;
    with_api(ctx, (), |api| unsafe { (api.draw_buffers)(n, bufs) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_draw_buffers_ext(
    ctx: u32,
    n: i32,
    bufs: *mut c_void,
    bufs_len: usize,
) {
    let _ = bufs_len;
    with_api(ctx, (), |api| unsafe { (api.draw_buffers_ext)(n, bufs) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_draw_elements(
    ctx: u32,
    mode: u32,
    count: i32,
    kind: u32,
    indices: *mut c_void,
    indices_len: usize,
) {
    let _ = indices_len;
    with_api(ctx, (), |api| unsafe {
        (api.draw_elements)(mode, count, kind, indices)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_draw_elements_instanced(
    ctx: u32,
    mode: u32,
    count: i32,
    kind: u32,
    indices: *mut c_void,
    indices_len: usize,
    instancecount: i32,
) {
    let _ = indices_len;
    with_api(ctx, (), |api| unsafe {
        (api.draw_elements_instanced)(mode, count, kind, indices, instancecount)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_draw_elements_instanced_angle(
    ctx: u32,
    mode: u32,
    count: i32,
    kind: u32,
    indices: *mut c_void,
    indices_len: usize,
    primcount: i32,
) {
    let _ = indices_len;
    with_api(ctx, (), |api| unsafe {
        (api.draw_elements_instanced_angle)(mode, count, kind, indices, primcount)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_draw_elements_instanced_base_vertex_base_instance_angle(
    ctx: u32,
    mode: u32,
    count: i32,
    kind: u32,
    indices: *mut c_void,
    indices_len: usize,
    instance_count: i32,
    base_vertex: i32,
    base_instance: u32,
) {
    let _ = indices_len;
    with_api(ctx, (), |api| unsafe {
        (api.draw_elements_instanced_base_vertex_base_instance_angle)(
            mode,
            count,
            kind,
            indices,
            instance_count,
            base_vertex,
            base_instance,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_draw_range_elements(
    ctx: u32,
    mode: u32,
    start: u32,
    end: u32,
    count: i32,
    kind: u32,
    indices: *mut c_void,
    indices_len: usize,
) {
    let _ = indices_len;
    with_api(ctx, (), |api| unsafe {
        (api.draw_range_elements)(mode, start, end, count, kind, indices)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_enable(ctx: u32, cap: u32) {
    with_api(ctx, (), |api| unsafe { (api.enable)(cap) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_enablei_oes(ctx: u32, target: u32, index: u32) {
    with_api(ctx, (), |api| unsafe { (api.enablei_oes)(target, index) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_enable_vertex_attrib_array(ctx: u32, index: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.enable_vertex_attrib_array)(index)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_end_pixel_local_storage_angle(
    ctx: u32,
    n: i32,
    storeops: *mut c_void,
    storeops_len: usize,
) {
    let _ = storeops_len;
    with_api(ctx, (), |api| unsafe {
        (api.end_pixel_local_storage_angle)(n, storeops)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_end_query(ctx: u32, target: u32) {
    with_api(ctx, (), |api| unsafe { (api.end_query)(target) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_end_query_ext(ctx: u32, target: u32) {
    with_api(ctx, (), |api| unsafe { (api.end_query_ext)(target) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_end_transform_feedback(ctx: u32) {
    with_api(ctx, (), |api| unsafe { (api.end_transform_feedback)() })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_fence_sync(ctx: u32, condition: u32, flags: u32) -> u32 {
    let made = with_api(ctx, core::ptr::null(), |api| unsafe {
        (api.fence_sync)(condition, flags)
    });
    store_sync(ctx, made)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_finish(ctx: u32) {
    with_api(ctx, (), |api| unsafe { (api.finish)() })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_flush(ctx: u32) {
    with_api(ctx, (), |api| unsafe { (api.flush)() })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_framebuffer_pixel_local_clear_valuefv_angle(
    ctx: u32,
    plane: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.framebuffer_pixel_local_clear_valuefv_angle)(plane, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_framebuffer_pixel_local_clear_valueiv_angle(
    ctx: u32,
    plane: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.framebuffer_pixel_local_clear_valueiv_angle)(plane, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_framebuffer_pixel_local_clear_valueuiv_angle(
    ctx: u32,
    plane: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.framebuffer_pixel_local_clear_valueuiv_angle)(plane, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_framebuffer_renderbuffer(
    ctx: u32,
    target: u32,
    attachment: u32,
    renderbuffertarget: u32,
    renderbuffer: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.framebuffer_renderbuffer)(target, attachment, renderbuffertarget, renderbuffer)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_framebuffer_texture_2d(
    ctx: u32,
    target: u32,
    attachment: u32,
    textarget: u32,
    texture: u32,
    level: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.framebuffer_texture_2d)(target, attachment, textarget, texture, level)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_framebuffer_texture_2d_multisample_ext(
    ctx: u32,
    target: u32,
    attachment: u32,
    textarget: u32,
    texture: u32,
    level: i32,
    samples: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.framebuffer_texture_2d_multisample_ext)(
            target, attachment, textarget, texture, level, samples,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_framebuffer_texture_layer(
    ctx: u32,
    target: u32,
    attachment: u32,
    texture: u32,
    level: i32,
    layer: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.framebuffer_texture_layer)(target, attachment, texture, level, layer)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_framebuffer_texture_multiview_ovr(
    ctx: u32,
    target: u32,
    attachment: u32,
    texture: u32,
    level: i32,
    base_view_index: i32,
    num_views: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.framebuffer_texture_multiview_ovr)(
            target,
            attachment,
            texture,
            level,
            base_view_index,
            num_views,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_framebuffer_texture_pixel_local_storage_angle(
    ctx: u32,
    plane: i32,
    backingtexture: u32,
    level: i32,
    layer: i32,
    usage: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.framebuffer_texture_pixel_local_storage_angle)(
            plane,
            backingtexture,
            level,
            layer,
            usage,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_front_face(ctx: u32, mode: u32) {
    with_api(ctx, (), |api| unsafe { (api.front_face)(mode) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_gen_buffers(
    ctx: u32,
    n: i32,
    buffers: *mut c_void,
    buffers_len: usize,
) {
    let _ = buffers_len;
    with_api(ctx, (), |api| unsafe { (api.gen_buffers)(n, buffers) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_generate_mipmap(ctx: u32, target: u32) {
    with_api(ctx, (), |api| unsafe { (api.generate_mipmap)(target) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_gen_framebuffers(
    ctx: u32,
    n: i32,
    framebuffers: *mut c_void,
    framebuffers_len: usize,
) {
    let _ = framebuffers_len;
    with_api(ctx, (), |api| unsafe {
        (api.gen_framebuffers)(n, framebuffers)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_gen_queries(ctx: u32, n: i32, ids: *mut c_void, ids_len: usize) {
    let _ = ids_len;
    with_api(ctx, (), |api| unsafe { (api.gen_queries)(n, ids) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_gen_queries_ext(ctx: u32, n: i32, ids: *mut c_void, ids_len: usize) {
    let _ = ids_len;
    with_api(ctx, (), |api| unsafe { (api.gen_queries_ext)(n, ids) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_gen_renderbuffers(
    ctx: u32,
    n: i32,
    renderbuffers: *mut c_void,
    renderbuffers_len: usize,
) {
    let _ = renderbuffers_len;
    with_api(ctx, (), |api| unsafe {
        (api.gen_renderbuffers)(n, renderbuffers)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_gen_samplers(
    ctx: u32,
    count: i32,
    samplers: *mut c_void,
    samplers_len: usize,
) {
    let _ = samplers_len;
    with_api(ctx, (), |api| unsafe {
        (api.gen_samplers)(count, samplers)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_gen_textures(
    ctx: u32,
    n: i32,
    textures: *mut c_void,
    textures_len: usize,
) {
    let _ = textures_len;
    with_api(ctx, (), |api| unsafe { (api.gen_textures)(n, textures) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_gen_transform_feedbacks(
    ctx: u32,
    n: i32,
    ids: *mut c_void,
    ids_len: usize,
) {
    let _ = ids_len;
    with_api(ctx, (), |api| unsafe {
        (api.gen_transform_feedbacks)(n, ids)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_gen_vertex_arrays(
    ctx: u32,
    n: i32,
    arrays: *mut c_void,
    arrays_len: usize,
) {
    let _ = arrays_len;
    with_api(ctx, (), |api| unsafe { (api.gen_vertex_arrays)(n, arrays) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_gen_vertex_arrays_oes(
    ctx: u32,
    n: i32,
    arrays: *mut c_void,
    arrays_len: usize,
) {
    let _ = arrays_len;
    with_api(ctx, (), |api| unsafe {
        (api.gen_vertex_arrays_oes)(n, arrays)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_active_attrib(
    ctx: u32,
    program: u32,
    index: u32,
    buf_size: i32,
    length: *mut c_void,
    length_len: usize,
    size: *mut c_void,
    size_len: usize,
    kind: *mut c_void,
    kind_len: usize,
    name: *mut c_void,
    name_len: usize,
) {
    let _ = length_len;
    let _ = size_len;
    let _ = kind_len;
    let _ = name_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_active_attrib)(program, index, buf_size, length, size, kind, name)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_active_uniform(
    ctx: u32,
    program: u32,
    index: u32,
    buf_size: i32,
    length: *mut c_void,
    length_len: usize,
    size: *mut c_void,
    size_len: usize,
    kind: *mut c_void,
    kind_len: usize,
    name: *mut c_void,
    name_len: usize,
) {
    let _ = length_len;
    let _ = size_len;
    let _ = kind_len;
    let _ = name_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_active_uniform)(program, index, buf_size, length, size, kind, name)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_active_uniform_blockiv(
    ctx: u32,
    program: u32,
    uniform_block_index: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_active_uniform_blockiv_robust_angle)(
            program,
            uniform_block_index,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_active_uniform_block_name(
    ctx: u32,
    program: u32,
    uniform_block_index: u32,
    buf_size: i32,
    length: *mut c_void,
    length_len: usize,
    uniform_block_name: *mut c_void,
    uniform_block_name_len: usize,
) {
    let _ = length_len;
    let _ = uniform_block_name_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_active_uniform_block_name)(
            program,
            uniform_block_index,
            buf_size,
            length,
            uniform_block_name,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_active_uniformsiv(
    ctx: u32,
    program: u32,
    uniform_count: i32,
    uniform_indices: *mut c_void,
    uniform_indices_len: usize,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let _ = uniform_indices_len;
    let _ = params_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_active_uniformsiv)(program, uniform_count, uniform_indices, pname, params)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_attached_shaders(
    ctx: u32,
    program: u32,
    max_count: i32,
    count: *mut c_void,
    count_len: usize,
    shaders: *mut c_void,
    shaders_len: usize,
) {
    let _ = count_len;
    let _ = shaders_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_attached_shaders)(program, max_count, count, shaders)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_attrib_location(
    ctx: u32,
    program: u32,
    name: *const c_char,
) -> i32 {
    with_api(ctx, 0, |api| unsafe {
        (api.get_attrib_location)(program, name)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_booleanv(
    ctx: u32,
    pname: u32,
    data: *mut c_void,
    data_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_booleanv_robust_angle)(
            pname,
            data_len.min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            data,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_buffer_parameteri_64v(
    ctx: u32,
    target: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_buffer_parameteri_64v_robust_angle)(
            target,
            pname,
            (params_len / 8).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_buffer_parameteriv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_buffer_parameteriv_robust_angle)(
            target,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_error(ctx: u32) -> u32 {
    with_api(ctx, 0, |api| unsafe { (api.get_error)() })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_floatv(
    ctx: u32,
    pname: u32,
    data: *mut c_void,
    data_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_floatv_robust_angle)(
            pname,
            (data_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            data,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_frag_data_location(
    ctx: u32,
    program: u32,
    name: *const c_char,
) -> i32 {
    with_api(ctx, 0, |api| unsafe {
        (api.get_frag_data_location)(program, name)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_framebuffer_attachment_parameteriv(
    ctx: u32,
    target: u32,
    attachment: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_framebuffer_attachment_parameteriv_robust_angle)(
            target,
            attachment,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_framebuffer_pixel_local_storage_parameterfv_angle(
    ctx: u32,
    plane: i32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let _ = params_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_framebuffer_pixel_local_storage_parameterfv_angle)(plane, pname, params)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_framebuffer_pixel_local_storage_parameteriv_angle(
    ctx: u32,
    plane: i32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let _ = params_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_framebuffer_pixel_local_storage_parameteriv_angle)(plane, pname, params)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_graphics_reset_status_ext(ctx: u32) -> u32 {
    with_api(ctx, 0, |api| unsafe {
        (api.get_graphics_reset_status_ext)()
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_integer_64i_v(
    ctx: u32,
    target: u32,
    index: u32,
    data: *mut c_void,
    data_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_integer_64i_v_robust_angle)(
            target,
            index,
            (data_len / 8).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            data,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_integer_64v(
    ctx: u32,
    pname: u32,
    data: *mut c_void,
    data_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_integer_64v_robust_angle)(
            pname,
            (data_len / 8).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            data,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_integeri_v(
    ctx: u32,
    target: u32,
    index: u32,
    data: *mut c_void,
    data_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_integeri_v_robust_angle)(
            target,
            index,
            (data_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            data,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_integerv(
    ctx: u32,
    pname: u32,
    data: *mut c_void,
    data_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_integerv_robust_angle)(
            pname,
            (data_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            data,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_internalformativ(
    ctx: u32,
    target: u32,
    internalformat: u32,
    pname: u32,
    count: i32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    let _ = count;
    with_api(ctx, (), |api| unsafe {
        (api.get_internalformativ_robust_angle)(
            target,
            internalformat,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_program_info_log(
    ctx: u32,
    program: u32,
    buf_size: i32,
    length: *mut c_void,
    length_len: usize,
    info_log: *mut c_void,
    info_log_len: usize,
) {
    let _ = length_len;
    let _ = info_log_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_program_info_log)(program, buf_size, length, info_log)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_programiv(
    ctx: u32,
    program: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_programiv_robust_angle)(
            program,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_queryiv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_queryiv_robust_angle)(
            target,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_queryiv_ext(
    ctx: u32,
    target: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let _ = params_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_queryiv_ext)(target, pname, params)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_query_objecti_64v_ext(
    ctx: u32,
    id: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let _ = params_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_query_objecti_64v_ext)(id, pname, params)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_query_objectui_64v_ext(
    ctx: u32,
    id: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let _ = params_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_query_objectui_64v_ext)(id, pname, params)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_query_objectuiv(
    ctx: u32,
    id: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_query_objectuiv_robust_angle)(
            id,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_query_objectuiv_ext(
    ctx: u32,
    id: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let _ = params_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_query_objectuiv_ext)(id, pname, params)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_renderbuffer_parameteriv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_renderbuffer_parameteriv_robust_angle)(
            target,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_sampler_parameterfv(
    ctx: u32,
    sampler: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_sampler_parameterfv_robust_angle)(
            sampler,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_sampler_parameteriv(
    ctx: u32,
    sampler: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_sampler_parameteriv_robust_angle)(
            sampler,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_shader_info_log(
    ctx: u32,
    shader: u32,
    buf_size: i32,
    length: *mut c_void,
    length_len: usize,
    info_log: *mut c_void,
    info_log_len: usize,
) {
    let _ = length_len;
    let _ = info_log_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_shader_info_log)(shader, buf_size, length, info_log)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_shaderiv(
    ctx: u32,
    shader: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_shaderiv_robust_angle)(
            shader,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_shader_precision_format(
    ctx: u32,
    shadertype: u32,
    precisiontype: u32,
    range: *mut c_void,
    range_len: usize,
    precision: *mut c_void,
    precision_len: usize,
) {
    let _ = range_len;
    let _ = precision_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_shader_precision_format)(shadertype, precisiontype, range, precision)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_shader_source(
    ctx: u32,
    shader: u32,
    buf_size: i32,
    length: *mut c_void,
    length_len: usize,
    source: *mut c_void,
    source_len: usize,
) {
    let _ = length_len;
    let _ = source_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_shader_source)(shader, buf_size, length, source)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_synciv(
    ctx: u32,
    sync: u32,
    pname: u32,
    count: i32,
    length: *mut c_void,
    length_len: usize,
    values: *mut c_void,
    values_len: usize,
) {
    let _ = length_len;
    let _ = values_len;
    let sync = with_sync(ctx, sync);
    with_api(ctx, (), |api| unsafe {
        (api.get_synciv)(sync, pname, count, length, values)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_tex_parameterfv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_tex_parameterfv_robust_angle)(
            target,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_tex_parameteriv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_tex_parameteriv_robust_angle)(
            target,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_transform_feedback_varying(
    ctx: u32,
    program: u32,
    index: u32,
    buf_size: i32,
    length: *mut c_void,
    length_len: usize,
    size: *mut c_void,
    size_len: usize,
    kind: *mut c_void,
    kind_len: usize,
    name: *mut c_void,
    name_len: usize,
) {
    let _ = length_len;
    let _ = size_len;
    let _ = kind_len;
    let _ = name_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_transform_feedback_varying)(program, index, buf_size, length, size, kind, name)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_translated_shader_source_angle(
    ctx: u32,
    shader: u32,
    buf_size: i32,
    length: *mut c_void,
    length_len: usize,
    source: *mut c_void,
    source_len: usize,
) {
    let _ = length_len;
    let _ = source_len;
    with_api(ctx, (), |api| unsafe {
        (api.get_translated_shader_source_angle)(shader, buf_size, length, source)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_uniform_block_index(
    ctx: u32,
    program: u32,
    uniform_block_name: *const c_char,
) -> u32 {
    with_api(ctx, 0, |api| unsafe {
        (api.get_uniform_block_index)(program, uniform_block_name)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_uniformfv(
    ctx: u32,
    program: u32,
    location: i32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_uniformfv_robust_angle)(
            program,
            location,
            params_len.min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_uniform_indices(
    ctx: u32,
    program: u32,
    uniform_count: i32,
    uniform_names: *const c_char,
    uniform_names_len: usize,
    uniform_indices: *mut c_void,
    uniform_indices_len: usize,
) {
    let _ = uniform_indices_len;
    let uniform_names_list = unsafe { split_strings(uniform_names, uniform_names_len) };
    with_api(ctx, (), |api| unsafe {
        (api.get_uniform_indices)(
            program,
            uniform_count,
            uniform_names_list.pointers.as_ptr(),
            uniform_indices,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_uniformiv(
    ctx: u32,
    program: u32,
    location: i32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_uniformiv_robust_angle)(
            program,
            location,
            params_len.min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_uniform_location(
    ctx: u32,
    program: u32,
    name: *const c_char,
) -> i32 {
    with_api(ctx, 0, |api| unsafe {
        (api.get_uniform_location)(program, name)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_uniformuiv(
    ctx: u32,
    program: u32,
    location: i32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_uniformuiv_robust_angle)(
            program,
            location,
            params_len.min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_vertex_attribfv(
    ctx: u32,
    index: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_vertex_attribfv_robust_angle)(
            index,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_vertex_attrib_iiv(
    ctx: u32,
    index: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_vertex_attrib_iiv_robust_angle)(
            index,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_vertex_attrib_iuiv(
    ctx: u32,
    index: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_vertex_attrib_iuiv_robust_angle)(
            index,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_vertex_attribiv(
    ctx: u32,
    index: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_vertex_attribiv_robust_angle)(
            index,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_vertex_attrib_pointerv(
    ctx: u32,
    index: u32,
    pname: u32,
    pointer: *mut c_void,
    pointer_len: usize,
) {
    let mut length = 0i32;
    with_api(ctx, (), |api| unsafe {
        (api.get_vertex_attrib_pointerv_robust_angle)(
            index,
            pname,
            (pointer_len / 8).min(i32::MAX as usize) as i32,
            (&raw mut length).cast(),
            pointer,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_hint(ctx: u32, target: u32, mode: u32) {
    with_api(ctx, (), |api| unsafe { (api.hint)(target, mode) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_invalidate_framebuffer(
    ctx: u32,
    target: u32,
    num_attachments: i32,
    attachments: *mut c_void,
    attachments_len: usize,
) {
    let _ = attachments_len;
    with_api(ctx, (), |api| unsafe {
        (api.invalidate_framebuffer)(target, num_attachments, attachments)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_invalidate_sub_framebuffer(
    ctx: u32,
    target: u32,
    num_attachments: i32,
    attachments: *mut c_void,
    attachments_len: usize,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) {
    let _ = attachments_len;
    with_api(ctx, (), |api| unsafe {
        (api.invalidate_sub_framebuffer)(target, num_attachments, attachments, x, y, width, height)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_buffer(ctx: u32, buffer: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_buffer)(buffer) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_enabled(ctx: u32, cap: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_enabled)(cap) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_framebuffer(ctx: u32, framebuffer: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_framebuffer)(framebuffer) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_program(ctx: u32, program: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_program)(program) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_query(ctx: u32, id: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_query)(id) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_query_ext(ctx: u32, id: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_query_ext)(id) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_renderbuffer(ctx: u32, renderbuffer: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_renderbuffer)(renderbuffer) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_sampler(ctx: u32, sampler: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_sampler)(sampler) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_shader(ctx: u32, shader: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_shader)(shader) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_sync(ctx: u32, sync: u32) -> u8 {
    let sync = with_sync(ctx, sync);
    with_api(ctx, 0, |api| unsafe { (api.is_sync)(sync) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_texture(ctx: u32, texture: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_texture)(texture) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_transform_feedback(ctx: u32, id: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_transform_feedback)(id) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_vertex_array(ctx: u32, array: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_vertex_array)(array) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_is_vertex_array_oes(ctx: u32, array: u32) -> u8 {
    with_api(ctx, 0, |api| unsafe { (api.is_vertex_array_oes)(array) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_line_width(ctx: u32, width: f32) {
    with_api(ctx, (), |api| unsafe { (api.line_width)(width) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_link_program(ctx: u32, program: u32) {
    with_api(ctx, (), |api| unsafe { (api.link_program)(program) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_lose_context_chromium(ctx: u32, current: u32, other: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.lose_context_chromium)(current, other)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_multi_draw_arrays_angle(
    ctx: u32,
    mode: u32,
    firsts: *mut c_void,
    firsts_len: usize,
    counts: *mut c_void,
    counts_len: usize,
    drawcount: i32,
) {
    let _ = firsts_len;
    let _ = counts_len;
    with_api(ctx, (), |api| unsafe {
        (api.multi_draw_arrays_angle)(mode, firsts, counts, drawcount)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_multi_draw_arrays_instanced_angle(
    ctx: u32,
    mode: u32,
    firsts: *mut c_void,
    firsts_len: usize,
    counts: *mut c_void,
    counts_len: usize,
    instance_counts: *mut c_void,
    instance_counts_len: usize,
    drawcount: i32,
) {
    let _ = firsts_len;
    let _ = counts_len;
    let _ = instance_counts_len;
    with_api(ctx, (), |api| unsafe {
        (api.multi_draw_arrays_instanced_angle)(mode, firsts, counts, instance_counts, drawcount)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_multi_draw_arrays_instanced_base_instance_angle(
    ctx: u32,
    mode: u32,
    firsts: *mut c_void,
    firsts_len: usize,
    counts: *mut c_void,
    counts_len: usize,
    instance_counts: *mut c_void,
    instance_counts_len: usize,
    base_instances: *mut c_void,
    base_instances_len: usize,
    draw_count: i32,
) {
    let _ = firsts_len;
    let _ = counts_len;
    let _ = instance_counts_len;
    let _ = base_instances_len;
    with_api(ctx, (), |api| unsafe {
        (api.multi_draw_arrays_instanced_base_instance_angle)(
            mode,
            firsts,
            counts,
            instance_counts,
            base_instances,
            draw_count,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_multi_draw_elements_angle(
    ctx: u32,
    mode: u32,
    counts: *mut c_void,
    counts_len: usize,
    kind: u32,
    indices: *mut c_void,
    indices_len: usize,
    drawcount: i32,
) {
    let _ = counts_len;
    let _ = indices_len;
    with_api(ctx, (), |api| unsafe {
        (api.multi_draw_elements_angle)(mode, counts, kind, indices, drawcount)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_multi_draw_elements_instanced_angle(
    ctx: u32,
    mode: u32,
    counts: *mut c_void,
    counts_len: usize,
    kind: u32,
    indices: *mut c_void,
    indices_len: usize,
    instance_counts: *mut c_void,
    instance_counts_len: usize,
    drawcount: i32,
) {
    let _ = counts_len;
    let _ = indices_len;
    let _ = instance_counts_len;
    with_api(ctx, (), |api| unsafe {
        (api.multi_draw_elements_instanced_angle)(
            mode,
            counts,
            kind,
            indices,
            instance_counts,
            drawcount,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_multi_draw_elements_instanced_base_vertex_base_instance_angle(
    ctx: u32,
    mode: u32,
    counts: *mut c_void,
    counts_len: usize,
    kind: u32,
    indices: *mut c_void,
    indices_len: usize,
    instance_counts: *mut c_void,
    instance_counts_len: usize,
    base_vertices: *mut c_void,
    base_vertices_len: usize,
    base_instances: *mut c_void,
    base_instances_len: usize,
    draw_count: i32,
) {
    let _ = counts_len;
    let _ = indices_len;
    let _ = instance_counts_len;
    let _ = base_vertices_len;
    let _ = base_instances_len;
    with_api(ctx, (), |api| unsafe {
        (api.multi_draw_elements_instanced_base_vertex_base_instance_angle)(
            mode,
            counts,
            kind,
            indices,
            instance_counts,
            base_vertices,
            base_instances,
            draw_count,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_pause_transform_feedback(ctx: u32) {
    with_api(ctx, (), |api| unsafe { (api.pause_transform_feedback)() })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_pixel_local_storage_barrier_angle(ctx: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.pixel_local_storage_barrier_angle)()
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_pixel_storei(ctx: u32, pname: u32, param: i32) {
    with_api(ctx, (), |api| unsafe { (api.pixel_storei)(pname, param) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_polygon_mode_angle(ctx: u32, face: u32, mode: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.polygon_mode_angle)(face, mode)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_polygon_offset(ctx: u32, factor: f32, units: f32) {
    with_api(ctx, (), |api| unsafe {
        (api.polygon_offset)(factor, units)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_polygon_offset_clamp_ext(
    ctx: u32,
    factor: f32,
    units: f32,
    clamp: f32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.polygon_offset_clamp_ext)(factor, units, clamp)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_provoking_vertex_angle(ctx: u32, provoke_mode: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.provoking_vertex_angle)(provoke_mode)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_query_counter_ext(ctx: u32, id: u32, target: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.query_counter_ext)(id, target)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_read_buffer(ctx: u32, src: u32) {
    with_api(ctx, (), |api| unsafe { (api.read_buffer)(src) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_read_pixels(
    ctx: u32,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    format: u32,
    kind: u32,
    pixels: *mut c_void,
    pixels_len: usize,
) {
    with_api(ctx, (), |api| {
        crate::read_pixels(
            ctx,
            api,
            [x, y, width, height],
            format,
            kind,
            pixels,
            pixels_len,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_renderbuffer_storage(
    ctx: u32,
    target: u32,
    internalformat: u32,
    width: i32,
    height: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.renderbuffer_storage)(target, internalformat, width, height)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_renderbuffer_storage_multisample(
    ctx: u32,
    target: u32,
    samples: i32,
    internalformat: u32,
    width: i32,
    height: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.renderbuffer_storage_multisample)(target, samples, internalformat, width, height)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_renderbuffer_storage_multisample_angle(
    ctx: u32,
    target: u32,
    samples: i32,
    internalformat: u32,
    width: i32,
    height: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.renderbuffer_storage_multisample_angle)(target, samples, internalformat, width, height)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_request_extension_angle(ctx: u32, name: *const c_char) {
    with_api(ctx, (), |api| unsafe {
        (api.request_extension_angle)(name)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_resume_transform_feedback(ctx: u32) {
    with_api(ctx, (), |api| unsafe { (api.resume_transform_feedback)() })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_sample_coverage(ctx: u32, value: f32, invert: u8) {
    with_api(ctx, (), |api| unsafe {
        (api.sample_coverage)(value, invert)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_sampler_parameterf(ctx: u32, sampler: u32, pname: u32, param: f32) {
    with_api(ctx, (), |api| unsafe {
        (api.sampler_parameterf)(sampler, pname, param)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_sampler_parameterfv(
    ctx: u32,
    sampler: u32,
    pname: u32,
    param: *mut c_void,
    param_len: usize,
) {
    with_api(ctx, (), |api| unsafe {
        (api.sampler_parameterfv_robust_angle)(
            sampler,
            pname,
            (param_len / 4).min(i32::MAX as usize) as i32,
            param,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_sampler_parameteri(ctx: u32, sampler: u32, pname: u32, param: i32) {
    with_api(ctx, (), |api| unsafe {
        (api.sampler_parameteri)(sampler, pname, param)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_sampler_parameteriv(
    ctx: u32,
    sampler: u32,
    pname: u32,
    param: *mut c_void,
    param_len: usize,
) {
    with_api(ctx, (), |api| unsafe {
        (api.sampler_parameteriv_robust_angle)(
            sampler,
            pname,
            (param_len / 4).min(i32::MAX as usize) as i32,
            param,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_scissor(ctx: u32, x: i32, y: i32, width: i32, height: i32) {
    with_api(ctx, (), |api| unsafe { (api.scissor)(x, y, width, height) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_stencil_func(ctx: u32, func: u32, reference: i32, mask: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.stencil_func)(func, reference, mask)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_stencil_func_separate(
    ctx: u32,
    face: u32,
    func: u32,
    reference: i32,
    mask: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.stencil_func_separate)(face, func, reference, mask)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_stencil_mask(ctx: u32, mask: u32) {
    with_api(ctx, (), |api| unsafe { (api.stencil_mask)(mask) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_stencil_mask_separate(ctx: u32, face: u32, mask: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.stencil_mask_separate)(face, mask)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_stencil_op(ctx: u32, fail: u32, zfail: u32, zpass: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.stencil_op)(fail, zfail, zpass)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_stencil_op_separate(
    ctx: u32,
    face: u32,
    sfail: u32,
    dpfail: u32,
    dppass: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.stencil_op_separate)(face, sfail, dpfail, dppass)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_tex_image_2d(
    ctx: u32,
    target: u32,
    level: i32,
    internalformat: i32,
    width: i32,
    height: i32,
    border: i32,
    format: u32,
    kind: u32,
    pixels: *mut c_void,
    pixels_len: usize,
) {
    with_api(ctx, (), |api| unsafe {
        (api.tex_image_2d_robust_angle)(
            target,
            level,
            internalformat,
            width,
            height,
            border,
            format,
            kind,
            pixels_len.min(i32::MAX as usize) as i32,
            pixels,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_tex_image_3d(
    ctx: u32,
    target: u32,
    level: i32,
    internalformat: i32,
    width: i32,
    height: i32,
    depth: i32,
    border: i32,
    format: u32,
    kind: u32,
    pixels: *mut c_void,
    pixels_len: usize,
) {
    with_api(ctx, (), |api| unsafe {
        (api.tex_image_3d_robust_angle)(
            target,
            level,
            internalformat,
            width,
            height,
            depth,
            border,
            format,
            kind,
            pixels_len.min(i32::MAX as usize) as i32,
            pixels,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_tex_parameterf(ctx: u32, target: u32, pname: u32, param: f32) {
    with_api(ctx, (), |api| unsafe {
        (api.tex_parameterf)(target, pname, param)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_tex_parameterfv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    with_api(ctx, (), |api| unsafe {
        (api.tex_parameterfv_robust_angle)(
            target,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_tex_parameteri(ctx: u32, target: u32, pname: u32, param: i32) {
    with_api(ctx, (), |api| unsafe {
        (api.tex_parameteri)(target, pname, param)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_tex_parameteriv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: *mut c_void,
    params_len: usize,
) {
    with_api(ctx, (), |api| unsafe {
        (api.tex_parameteriv_robust_angle)(
            target,
            pname,
            (params_len / 4).min(i32::MAX as usize) as i32,
            params,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_tex_storage_2d(
    ctx: u32,
    target: u32,
    levels: i32,
    internalformat: u32,
    width: i32,
    height: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.tex_storage_2d)(target, levels, internalformat, width, height)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_tex_storage_3d(
    ctx: u32,
    target: u32,
    levels: i32,
    internalformat: u32,
    width: i32,
    height: i32,
    depth: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.tex_storage_3d)(target, levels, internalformat, width, height, depth)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_tex_sub_image_2d(
    ctx: u32,
    target: u32,
    level: i32,
    xoffset: i32,
    yoffset: i32,
    width: i32,
    height: i32,
    format: u32,
    kind: u32,
    pixels: *mut c_void,
    pixels_len: usize,
) {
    with_api(ctx, (), |api| unsafe {
        (api.tex_sub_image_2d_robust_angle)(
            target,
            level,
            xoffset,
            yoffset,
            width,
            height,
            format,
            kind,
            pixels_len.min(i32::MAX as usize) as i32,
            pixels,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_tex_sub_image_3d(
    ctx: u32,
    target: u32,
    level: i32,
    xoffset: i32,
    yoffset: i32,
    zoffset: i32,
    width: i32,
    height: i32,
    depth: i32,
    format: u32,
    kind: u32,
    pixels: *mut c_void,
    pixels_len: usize,
) {
    with_api(ctx, (), |api| unsafe {
        (api.tex_sub_image_3d_robust_angle)(
            target,
            level,
            xoffset,
            yoffset,
            zoffset,
            width,
            height,
            depth,
            format,
            kind,
            pixels_len.min(i32::MAX as usize) as i32,
            pixels,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_transform_feedback_varyings(
    ctx: u32,
    program: u32,
    count: i32,
    varyings: *const c_char,
    varyings_len: usize,
    buffer_mode: u32,
) {
    let varyings_list = unsafe { split_strings(varyings, varyings_len) };
    with_api(ctx, (), |api| unsafe {
        (api.transform_feedback_varyings)(
            program,
            count,
            varyings_list.pointers.as_ptr(),
            buffer_mode,
        )
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_1f(ctx: u32, location: i32, v_0: f32) {
    with_api(ctx, (), |api| unsafe { (api.uniform_1f)(location, v_0) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_1fv(
    ctx: u32,
    location: i32,
    count: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_1fv)(location, count, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_1i(ctx: u32, location: i32, v_0: i32) {
    with_api(ctx, (), |api| unsafe { (api.uniform_1i)(location, v_0) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_1iv(
    ctx: u32,
    location: i32,
    count: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_1iv)(location, count, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_1ui(ctx: u32, location: i32, v_0: u32) {
    with_api(ctx, (), |api| unsafe { (api.uniform_1ui)(location, v_0) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_1uiv(
    ctx: u32,
    location: i32,
    count: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_1uiv)(location, count, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_2f(ctx: u32, location: i32, v_0: f32, v_1: f32) {
    with_api(ctx, (), |api| unsafe {
        (api.uniform_2f)(location, v_0, v_1)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_2fv(
    ctx: u32,
    location: i32,
    count: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_2fv)(location, count, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_2i(ctx: u32, location: i32, v_0: i32, v_1: i32) {
    with_api(ctx, (), |api| unsafe {
        (api.uniform_2i)(location, v_0, v_1)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_2iv(
    ctx: u32,
    location: i32,
    count: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_2iv)(location, count, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_2ui(ctx: u32, location: i32, v_0: u32, v_1: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.uniform_2ui)(location, v_0, v_1)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_2uiv(
    ctx: u32,
    location: i32,
    count: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_2uiv)(location, count, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_3f(ctx: u32, location: i32, v_0: f32, v_1: f32, v_2: f32) {
    with_api(ctx, (), |api| unsafe {
        (api.uniform_3f)(location, v_0, v_1, v_2)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_3fv(
    ctx: u32,
    location: i32,
    count: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_3fv)(location, count, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_3i(ctx: u32, location: i32, v_0: i32, v_1: i32, v_2: i32) {
    with_api(ctx, (), |api| unsafe {
        (api.uniform_3i)(location, v_0, v_1, v_2)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_3iv(
    ctx: u32,
    location: i32,
    count: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_3iv)(location, count, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_3ui(ctx: u32, location: i32, v_0: u32, v_1: u32, v_2: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.uniform_3ui)(location, v_0, v_1, v_2)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_3uiv(
    ctx: u32,
    location: i32,
    count: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_3uiv)(location, count, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_4f(
    ctx: u32,
    location: i32,
    v_0: f32,
    v_1: f32,
    v_2: f32,
    v_3: f32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.uniform_4f)(location, v_0, v_1, v_2, v_3)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_4fv(
    ctx: u32,
    location: i32,
    count: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_4fv)(location, count, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_4i(
    ctx: u32,
    location: i32,
    v_0: i32,
    v_1: i32,
    v_2: i32,
    v_3: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.uniform_4i)(location, v_0, v_1, v_2, v_3)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_4iv(
    ctx: u32,
    location: i32,
    count: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_4iv)(location, count, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_4ui(
    ctx: u32,
    location: i32,
    v_0: u32,
    v_1: u32,
    v_2: u32,
    v_3: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.uniform_4ui)(location, v_0, v_1, v_2, v_3)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_4uiv(
    ctx: u32,
    location: i32,
    count: i32,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_4uiv)(location, count, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_block_binding(
    ctx: u32,
    program: u32,
    uniform_block_index: u32,
    uniform_block_binding: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.uniform_block_binding)(program, uniform_block_index, uniform_block_binding)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_matrix_2fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: u8,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_matrix_2fv)(location, count, transpose, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_matrix_2x_3fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: u8,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_matrix_2x_3fv)(location, count, transpose, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_matrix_2x_4fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: u8,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_matrix_2x_4fv)(location, count, transpose, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_matrix_3fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: u8,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_matrix_3fv)(location, count, transpose, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_matrix_3x_2fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: u8,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_matrix_3x_2fv)(location, count, transpose, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_matrix_3x_4fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: u8,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_matrix_3x_4fv)(location, count, transpose, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_matrix_4fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: u8,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_matrix_4fv)(location, count, transpose, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_matrix_4x_2fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: u8,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_matrix_4x_2fv)(location, count, transpose, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_uniform_matrix_4x_3fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: u8,
    value: *mut c_void,
    value_len: usize,
) {
    let _ = value_len;
    with_api(ctx, (), |api| unsafe {
        (api.uniform_matrix_4x_3fv)(location, count, transpose, value)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_use_program(ctx: u32, program: u32) {
    with_api(ctx, (), |api| unsafe { (api.use_program)(program) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_validate_program(ctx: u32, program: u32) {
    with_api(ctx, (), |api| unsafe { (api.validate_program)(program) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_1f(ctx: u32, index: u32, x: f32) {
    with_api(ctx, (), |api| unsafe { (api.vertex_attrib_1f)(index, x) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_1fv(
    ctx: u32,
    index: u32,
    v: *mut c_void,
    v_len: usize,
) {
    let _ = v_len;
    with_api(ctx, (), |api| unsafe { (api.vertex_attrib_1fv)(index, v) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_2f(ctx: u32, index: u32, x: f32, y: f32) {
    with_api(ctx, (), |api| unsafe {
        (api.vertex_attrib_2f)(index, x, y)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_2fv(
    ctx: u32,
    index: u32,
    v: *mut c_void,
    v_len: usize,
) {
    let _ = v_len;
    with_api(ctx, (), |api| unsafe { (api.vertex_attrib_2fv)(index, v) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_3f(ctx: u32, index: u32, x: f32, y: f32, z: f32) {
    with_api(ctx, (), |api| unsafe {
        (api.vertex_attrib_3f)(index, x, y, z)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_3fv(
    ctx: u32,
    index: u32,
    v: *mut c_void,
    v_len: usize,
) {
    let _ = v_len;
    with_api(ctx, (), |api| unsafe { (api.vertex_attrib_3fv)(index, v) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_4f(
    ctx: u32,
    index: u32,
    x: f32,
    y: f32,
    z: f32,
    w: f32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.vertex_attrib_4f)(index, x, y, z, w)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_4fv(
    ctx: u32,
    index: u32,
    v: *mut c_void,
    v_len: usize,
) {
    let _ = v_len;
    with_api(ctx, (), |api| unsafe { (api.vertex_attrib_4fv)(index, v) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_divisor(ctx: u32, index: u32, divisor: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.vertex_attrib_divisor)(index, divisor)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_divisor_angle(ctx: u32, index: u32, divisor: u32) {
    with_api(ctx, (), |api| unsafe {
        (api.vertex_attrib_divisor_angle)(index, divisor)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_i_4i(
    ctx: u32,
    index: u32,
    x: i32,
    y: i32,
    z: i32,
    w: i32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.vertex_attrib_i_4i)(index, x, y, z, w)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_i_4iv(
    ctx: u32,
    index: u32,
    v: *mut c_void,
    v_len: usize,
) {
    let _ = v_len;
    with_api(ctx, (), |api| unsafe {
        (api.vertex_attrib_i_4iv)(index, v)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_i_4ui(
    ctx: u32,
    index: u32,
    x: u32,
    y: u32,
    z: u32,
    w: u32,
) {
    with_api(ctx, (), |api| unsafe {
        (api.vertex_attrib_i_4ui)(index, x, y, z, w)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_i_4uiv(
    ctx: u32,
    index: u32,
    v: *mut c_void,
    v_len: usize,
) {
    let _ = v_len;
    with_api(ctx, (), |api| unsafe {
        (api.vertex_attrib_i_4uiv)(index, v)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_i_pointer(
    ctx: u32,
    index: u32,
    size: i32,
    kind: u32,
    stride: i32,
    pointer: *mut c_void,
    pointer_len: usize,
) {
    let _ = pointer_len;
    with_api(ctx, (), |api| unsafe {
        (api.vertex_attrib_i_pointer)(index, size, kind, stride, pointer)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_vertex_attrib_pointer(
    ctx: u32,
    index: u32,
    size: i32,
    kind: u32,
    normalized: u8,
    stride: i32,
    pointer: *mut c_void,
    pointer_len: usize,
) {
    let _ = pointer_len;
    with_api(ctx, (), |api| unsafe {
        (api.vertex_attrib_pointer)(index, size, kind, normalized, stride, pointer)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_viewport(ctx: u32, x: i32, y: i32, width: i32, height: i32) {
    with_api(ctx, (), |api| unsafe {
        (api.viewport)(x, y, width, height)
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_wait_sync(ctx: u32, sync: u32, flags: u32, timeout: u64) {
    let sync = with_sync(ctx, sync);
    with_api(ctx, (), |api| unsafe {
        (api.wait_sync)(sync, flags, timeout)
    })
}
