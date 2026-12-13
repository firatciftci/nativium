#![allow(clippy::too_many_arguments)]

use napi::bindgen_prelude::*;
use napi_derive::napi;
use nativium_gl::abi::*;

use crate::{bytes, strings};

#[napi(js_name = "activeTexture")]
pub fn active_texture(ctx: u32, texture: u32) -> Result<()> {
    unsafe { sn_gl_active_texture(ctx, texture) };
    Ok(())
}

#[napi(js_name = "attachShader")]
pub fn attach_shader(ctx: u32, program: u32, shader: u32) -> Result<()> {
    unsafe { sn_gl_attach_shader(ctx, program, shader) };
    Ok(())
}

#[napi(js_name = "beginPixelLocalStorageANGLE")]
pub fn begin_pixel_local_storage_angle(
    ctx: u32,
    n: i32,
    loadops: Option<ArrayBuffer>,
    loadops_offset: f64,
    loadops_length: f64,
) -> Result<()> {
    let (loadops_ptr, loadops_len) = bytes(loadops, loadops_offset, loadops_length)?;
    unsafe { sn_gl_begin_pixel_local_storage_angle(ctx, n, loadops_ptr, loadops_len) };
    Ok(())
}

#[napi(js_name = "beginQuery")]
pub fn begin_query(ctx: u32, target: u32, id: u32) -> Result<()> {
    unsafe { sn_gl_begin_query(ctx, target, id) };
    Ok(())
}

#[napi(js_name = "beginQueryEXT")]
pub fn begin_query_ext(ctx: u32, target: u32, id: u32) -> Result<()> {
    unsafe { sn_gl_begin_query_ext(ctx, target, id) };
    Ok(())
}

#[napi(js_name = "beginTransformFeedback")]
pub fn begin_transform_feedback(ctx: u32, primitive_mode: u32) -> Result<()> {
    unsafe { sn_gl_begin_transform_feedback(ctx, primitive_mode) };
    Ok(())
}

#[napi(js_name = "bindAttribLocation")]
pub fn bind_attrib_location(ctx: u32, program: u32, index: u32, name: String) -> Result<()> {
    let name = std::ffi::CString::new(name).unwrap_or_default();
    unsafe { sn_gl_bind_attrib_location(ctx, program, index, name.as_ptr()) };
    Ok(())
}

#[napi(js_name = "bindBuffer")]
pub fn bind_buffer(ctx: u32, target: u32, buffer: u32) -> Result<()> {
    unsafe { sn_gl_bind_buffer(ctx, target, buffer) };
    Ok(())
}

#[napi(js_name = "bindBufferBase")]
pub fn bind_buffer_base(ctx: u32, target: u32, index: u32, buffer: u32) -> Result<()> {
    unsafe { sn_gl_bind_buffer_base(ctx, target, index, buffer) };
    Ok(())
}

#[napi(js_name = "bindBufferRange")]
pub fn bind_buffer_range(
    ctx: u32,
    target: u32,
    index: u32,
    buffer: u32,
    offset: f64,
    size: f64,
) -> Result<()> {
    unsafe { sn_gl_bind_buffer_range(ctx, target, index, buffer, offset as isize, size as isize) };
    Ok(())
}

#[napi(js_name = "bindFramebuffer")]
pub fn bind_framebuffer(ctx: u32, target: u32, framebuffer: u32) -> Result<()> {
    unsafe { sn_gl_bind_framebuffer(ctx, target, framebuffer) };
    Ok(())
}

#[napi(js_name = "bindRenderbuffer")]
pub fn bind_renderbuffer(ctx: u32, target: u32, renderbuffer: u32) -> Result<()> {
    unsafe { sn_gl_bind_renderbuffer(ctx, target, renderbuffer) };
    Ok(())
}

#[napi(js_name = "bindSampler")]
pub fn bind_sampler(ctx: u32, unit: u32, sampler: u32) -> Result<()> {
    unsafe { sn_gl_bind_sampler(ctx, unit, sampler) };
    Ok(())
}

#[napi(js_name = "bindTexture")]
pub fn bind_texture(ctx: u32, target: u32, texture: u32) -> Result<()> {
    unsafe { sn_gl_bind_texture(ctx, target, texture) };
    Ok(())
}

#[napi(js_name = "bindTransformFeedback")]
pub fn bind_transform_feedback(ctx: u32, target: u32, id: u32) -> Result<()> {
    unsafe { sn_gl_bind_transform_feedback(ctx, target, id) };
    Ok(())
}

#[napi(js_name = "bindVertexArray")]
pub fn bind_vertex_array(ctx: u32, array: u32) -> Result<()> {
    unsafe { sn_gl_bind_vertex_array(ctx, array) };
    Ok(())
}

#[napi(js_name = "bindVertexArrayOES")]
pub fn bind_vertex_array_oes(ctx: u32, array: u32) -> Result<()> {
    unsafe { sn_gl_bind_vertex_array_oes(ctx, array) };
    Ok(())
}

#[napi(js_name = "blendColor")]
pub fn blend_color(ctx: u32, red: f64, green: f64, blue: f64, alpha: f64) -> Result<()> {
    unsafe { sn_gl_blend_color(ctx, red as f32, green as f32, blue as f32, alpha as f32) };
    Ok(())
}

#[napi(js_name = "blendEquation")]
pub fn blend_equation(ctx: u32, mode: u32) -> Result<()> {
    unsafe { sn_gl_blend_equation(ctx, mode) };
    Ok(())
}

#[napi(js_name = "blendEquationiOES")]
pub fn blend_equationi_oes(ctx: u32, buf: u32, mode: u32) -> Result<()> {
    unsafe { sn_gl_blend_equationi_oes(ctx, buf, mode) };
    Ok(())
}

#[napi(js_name = "blendEquationSeparate")]
pub fn blend_equation_separate(ctx: u32, mode_rgb: u32, mode_alpha: u32) -> Result<()> {
    unsafe { sn_gl_blend_equation_separate(ctx, mode_rgb, mode_alpha) };
    Ok(())
}

#[napi(js_name = "blendEquationSeparateiOES")]
pub fn blend_equation_separatei_oes(
    ctx: u32,
    buf: u32,
    mode_rgb: u32,
    mode_alpha: u32,
) -> Result<()> {
    unsafe { sn_gl_blend_equation_separatei_oes(ctx, buf, mode_rgb, mode_alpha) };
    Ok(())
}

#[napi(js_name = "blendFunc")]
pub fn blend_func(ctx: u32, sfactor: u32, dfactor: u32) -> Result<()> {
    unsafe { sn_gl_blend_func(ctx, sfactor, dfactor) };
    Ok(())
}

#[napi(js_name = "blendFunciOES")]
pub fn blend_funci_oes(ctx: u32, buf: u32, src: u32, dst: u32) -> Result<()> {
    unsafe { sn_gl_blend_funci_oes(ctx, buf, src, dst) };
    Ok(())
}

#[napi(js_name = "blendFuncSeparate")]
pub fn blend_func_separate(
    ctx: u32,
    sfactor_rgb: u32,
    dfactor_rgb: u32,
    sfactor_alpha: u32,
    dfactor_alpha: u32,
) -> Result<()> {
    unsafe {
        sn_gl_blend_func_separate(ctx, sfactor_rgb, dfactor_rgb, sfactor_alpha, dfactor_alpha)
    };
    Ok(())
}

#[napi(js_name = "blendFuncSeparateiOES")]
pub fn blend_func_separatei_oes(
    ctx: u32,
    buf: u32,
    src_rgb: u32,
    dst_rgb: u32,
    src_alpha: u32,
    dst_alpha: u32,
) -> Result<()> {
    unsafe { sn_gl_blend_func_separatei_oes(ctx, buf, src_rgb, dst_rgb, src_alpha, dst_alpha) };
    Ok(())
}

#[napi(js_name = "blitFramebuffer")]
pub fn blit_framebuffer(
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
) -> Result<()> {
    unsafe {
        sn_gl_blit_framebuffer(
            ctx, src_x_0, src_y_0, src_x_1, src_y_1, dst_x_0, dst_y_0, dst_x_1, dst_y_1, mask,
            filter,
        )
    };
    Ok(())
}

#[napi(js_name = "blitFramebufferANGLE")]
pub fn blit_framebuffer_angle(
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
) -> Result<()> {
    unsafe {
        sn_gl_blit_framebuffer_angle(
            ctx, src_x_0, src_y_0, src_x_1, src_y_1, dst_x_0, dst_y_0, dst_x_1, dst_y_1, mask,
            filter,
        )
    };
    Ok(())
}

#[napi(js_name = "bufferData")]
pub fn buffer_data(
    ctx: u32,
    target: u32,
    size: f64,
    data: Option<ArrayBuffer>,
    data_offset: f64,
    data_length: f64,
    usage: u32,
) -> Result<()> {
    let (data_ptr, data_len) = bytes(data, data_offset, data_length)?;
    unsafe { sn_gl_buffer_data(ctx, target, size as isize, data_ptr, data_len, usage) };
    Ok(())
}

#[napi(js_name = "bufferSubData")]
pub fn buffer_sub_data(
    ctx: u32,
    target: u32,
    offset: f64,
    size: f64,
    data: Option<ArrayBuffer>,
    data_offset: f64,
    data_length: f64,
) -> Result<()> {
    let (data_ptr, data_len) = bytes(data, data_offset, data_length)?;
    unsafe {
        sn_gl_buffer_sub_data(
            ctx,
            target,
            offset as isize,
            size as isize,
            data_ptr,
            data_len,
        )
    };
    Ok(())
}

#[napi(js_name = "checkFramebufferStatus")]
pub fn check_framebuffer_status(ctx: u32, target: u32) -> Result<u32> {
    Ok(unsafe { sn_gl_check_framebuffer_status(ctx, target) })
}

#[napi(js_name = "clear")]
pub fn clear(ctx: u32, mask: u32) -> Result<()> {
    unsafe { sn_gl_clear(ctx, mask) };
    Ok(())
}

#[napi(js_name = "clearBufferfi")]
pub fn clear_bufferfi(
    ctx: u32,
    buffer: u32,
    drawbuffer: i32,
    depth: f64,
    stencil: i32,
) -> Result<()> {
    unsafe { sn_gl_clear_bufferfi(ctx, buffer, drawbuffer, depth as f32, stencil) };
    Ok(())
}

#[napi(js_name = "clearBufferfv")]
pub fn clear_bufferfv(
    ctx: u32,
    buffer: u32,
    drawbuffer: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_clear_bufferfv(ctx, buffer, drawbuffer, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "clearBufferiv")]
pub fn clear_bufferiv(
    ctx: u32,
    buffer: u32,
    drawbuffer: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_clear_bufferiv(ctx, buffer, drawbuffer, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "clearBufferuiv")]
pub fn clear_bufferuiv(
    ctx: u32,
    buffer: u32,
    drawbuffer: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_clear_bufferuiv(ctx, buffer, drawbuffer, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "clearColor")]
pub fn clear_color(ctx: u32, red: f64, green: f64, blue: f64, alpha: f64) -> Result<()> {
    unsafe { sn_gl_clear_color(ctx, red as f32, green as f32, blue as f32, alpha as f32) };
    Ok(())
}

#[napi(js_name = "clearDepthf")]
pub fn clear_depthf(ctx: u32, d: f64) -> Result<()> {
    unsafe { sn_gl_clear_depthf(ctx, d as f32) };
    Ok(())
}

#[napi(js_name = "clearStencil")]
pub fn clear_stencil(ctx: u32, s: i32) -> Result<()> {
    unsafe { sn_gl_clear_stencil(ctx, s) };
    Ok(())
}

#[napi(js_name = "clientWaitSync")]
pub fn client_wait_sync(ctx: u32, sync: u32, flags: u32, timeout: f64) -> Result<u32> {
    Ok(unsafe { sn_gl_client_wait_sync(ctx, sync, flags, timeout as u64) })
}

#[napi(js_name = "clipControlEXT")]
pub fn clip_control_ext(ctx: u32, origin: u32, depth: u32) -> Result<()> {
    unsafe { sn_gl_clip_control_ext(ctx, origin, depth) };
    Ok(())
}

#[napi(js_name = "colorMask")]
pub fn color_mask(ctx: u32, red: bool, green: bool, blue: bool, alpha: bool) -> Result<()> {
    unsafe {
        sn_gl_color_mask(
            ctx,
            u8::from(red),
            u8::from(green),
            u8::from(blue),
            u8::from(alpha),
        )
    };
    Ok(())
}

#[napi(js_name = "colorMaskiOES")]
pub fn color_maski_oes(ctx: u32, index: u32, r: bool, g: bool, b: bool, a: bool) -> Result<()> {
    unsafe {
        sn_gl_color_maski_oes(
            ctx,
            index,
            u8::from(r),
            u8::from(g),
            u8::from(b),
            u8::from(a),
        )
    };
    Ok(())
}

#[napi(js_name = "compileShader")]
pub fn compile_shader(ctx: u32, shader: u32) -> Result<()> {
    unsafe { sn_gl_compile_shader(ctx, shader) };
    Ok(())
}

#[napi(js_name = "compressedTexImage2D")]
pub fn compressed_tex_image_2d(
    ctx: u32,
    target: u32,
    level: i32,
    internalformat: u32,
    width: i32,
    height: i32,
    border: i32,
    image_size: i32,
    data: Option<ArrayBuffer>,
    data_offset: f64,
    data_length: f64,
) -> Result<()> {
    let (data_ptr, data_len) = bytes(data, data_offset, data_length)?;
    unsafe {
        sn_gl_compressed_tex_image_2d(
            ctx,
            target,
            level,
            internalformat,
            width,
            height,
            border,
            image_size,
            data_ptr,
            data_len,
        )
    };
    Ok(())
}

#[napi(js_name = "compressedTexImage3D")]
pub fn compressed_tex_image_3d(
    ctx: u32,
    target: u32,
    level: i32,
    internalformat: u32,
    width: i32,
    height: i32,
    depth: i32,
    border: i32,
    image_size: i32,
    data: Option<ArrayBuffer>,
    data_offset: f64,
    data_length: f64,
) -> Result<()> {
    let (data_ptr, data_len) = bytes(data, data_offset, data_length)?;
    unsafe {
        sn_gl_compressed_tex_image_3d(
            ctx,
            target,
            level,
            internalformat,
            width,
            height,
            depth,
            border,
            image_size,
            data_ptr,
            data_len,
        )
    };
    Ok(())
}

#[napi(js_name = "compressedTexSubImage2D")]
pub fn compressed_tex_sub_image_2d(
    ctx: u32,
    target: u32,
    level: i32,
    xoffset: i32,
    yoffset: i32,
    width: i32,
    height: i32,
    format: u32,
    image_size: i32,
    data: Option<ArrayBuffer>,
    data_offset: f64,
    data_length: f64,
) -> Result<()> {
    let (data_ptr, data_len) = bytes(data, data_offset, data_length)?;
    unsafe {
        sn_gl_compressed_tex_sub_image_2d(
            ctx, target, level, xoffset, yoffset, width, height, format, image_size, data_ptr,
            data_len,
        )
    };
    Ok(())
}

#[napi(js_name = "compressedTexSubImage3D")]
pub fn compressed_tex_sub_image_3d(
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
    data: Option<ArrayBuffer>,
    data_offset: f64,
    data_length: f64,
) -> Result<()> {
    let (data_ptr, data_len) = bytes(data, data_offset, data_length)?;
    unsafe {
        sn_gl_compressed_tex_sub_image_3d(
            ctx, target, level, xoffset, yoffset, zoffset, width, height, depth, format,
            image_size, data_ptr, data_len,
        )
    };
    Ok(())
}

#[napi(js_name = "copyBufferSubData")]
pub fn copy_buffer_sub_data(
    ctx: u32,
    read_target: u32,
    write_target: u32,
    read_offset: f64,
    write_offset: f64,
    size: f64,
) -> Result<()> {
    unsafe {
        sn_gl_copy_buffer_sub_data(
            ctx,
            read_target,
            write_target,
            read_offset as isize,
            write_offset as isize,
            size as isize,
        )
    };
    Ok(())
}

#[napi(js_name = "copyTexImage2D")]
pub fn copy_tex_image_2d(
    ctx: u32,
    target: u32,
    level: i32,
    internalformat: u32,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    border: i32,
) -> Result<()> {
    unsafe {
        sn_gl_copy_tex_image_2d(
            ctx,
            target,
            level,
            internalformat,
            x,
            y,
            width,
            height,
            border,
        )
    };
    Ok(())
}

#[napi(js_name = "copyTexSubImage2D")]
pub fn copy_tex_sub_image_2d(
    ctx: u32,
    target: u32,
    level: i32,
    xoffset: i32,
    yoffset: i32,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<()> {
    unsafe {
        sn_gl_copy_tex_sub_image_2d(ctx, target, level, xoffset, yoffset, x, y, width, height)
    };
    Ok(())
}

#[napi(js_name = "copyTexSubImage3D")]
pub fn copy_tex_sub_image_3d(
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
) -> Result<()> {
    unsafe {
        sn_gl_copy_tex_sub_image_3d(
            ctx, target, level, xoffset, yoffset, zoffset, x, y, width, height,
        )
    };
    Ok(())
}

#[napi(js_name = "createProgram")]
pub fn create_program(ctx: u32) -> Result<u32> {
    Ok(unsafe { sn_gl_create_program(ctx) })
}

#[napi(js_name = "createShader")]
pub fn create_shader(ctx: u32, kind: u32) -> Result<u32> {
    Ok(unsafe { sn_gl_create_shader(ctx, kind) })
}

#[napi(js_name = "cullFace")]
pub fn cull_face(ctx: u32, mode: u32) -> Result<()> {
    unsafe { sn_gl_cull_face(ctx, mode) };
    Ok(())
}

#[napi(js_name = "deleteBuffers")]
pub fn delete_buffers(
    ctx: u32,
    n: i32,
    buffers: Option<ArrayBuffer>,
    buffers_offset: f64,
    buffers_length: f64,
) -> Result<()> {
    let (buffers_ptr, buffers_len) = bytes(buffers, buffers_offset, buffers_length)?;
    unsafe { sn_gl_delete_buffers(ctx, n, buffers_ptr, buffers_len) };
    Ok(())
}

#[napi(js_name = "deleteFramebuffers")]
pub fn delete_framebuffers(
    ctx: u32,
    n: i32,
    framebuffers: Option<ArrayBuffer>,
    framebuffers_offset: f64,
    framebuffers_length: f64,
) -> Result<()> {
    let (framebuffers_ptr, framebuffers_len) =
        bytes(framebuffers, framebuffers_offset, framebuffers_length)?;
    unsafe { sn_gl_delete_framebuffers(ctx, n, framebuffers_ptr, framebuffers_len) };
    Ok(())
}

#[napi(js_name = "deleteProgram")]
pub fn delete_program(ctx: u32, program: u32) -> Result<()> {
    unsafe { sn_gl_delete_program(ctx, program) };
    Ok(())
}

#[napi(js_name = "deleteQueries")]
pub fn delete_queries(
    ctx: u32,
    n: i32,
    ids: Option<ArrayBuffer>,
    ids_offset: f64,
    ids_length: f64,
) -> Result<()> {
    let (ids_ptr, ids_len) = bytes(ids, ids_offset, ids_length)?;
    unsafe { sn_gl_delete_queries(ctx, n, ids_ptr, ids_len) };
    Ok(())
}

#[napi(js_name = "deleteQueriesEXT")]
pub fn delete_queries_ext(
    ctx: u32,
    n: i32,
    ids: Option<ArrayBuffer>,
    ids_offset: f64,
    ids_length: f64,
) -> Result<()> {
    let (ids_ptr, ids_len) = bytes(ids, ids_offset, ids_length)?;
    unsafe { sn_gl_delete_queries_ext(ctx, n, ids_ptr, ids_len) };
    Ok(())
}

#[napi(js_name = "deleteRenderbuffers")]
pub fn delete_renderbuffers(
    ctx: u32,
    n: i32,
    renderbuffers: Option<ArrayBuffer>,
    renderbuffers_offset: f64,
    renderbuffers_length: f64,
) -> Result<()> {
    let (renderbuffers_ptr, renderbuffers_len) =
        bytes(renderbuffers, renderbuffers_offset, renderbuffers_length)?;
    unsafe { sn_gl_delete_renderbuffers(ctx, n, renderbuffers_ptr, renderbuffers_len) };
    Ok(())
}

#[napi(js_name = "deleteSamplers")]
pub fn delete_samplers(
    ctx: u32,
    count: i32,
    samplers: Option<ArrayBuffer>,
    samplers_offset: f64,
    samplers_length: f64,
) -> Result<()> {
    let (samplers_ptr, samplers_len) = bytes(samplers, samplers_offset, samplers_length)?;
    unsafe { sn_gl_delete_samplers(ctx, count, samplers_ptr, samplers_len) };
    Ok(())
}

#[napi(js_name = "deleteShader")]
pub fn delete_shader(ctx: u32, shader: u32) -> Result<()> {
    unsafe { sn_gl_delete_shader(ctx, shader) };
    Ok(())
}

#[napi(js_name = "deleteSync")]
pub fn delete_sync(ctx: u32, sync: u32) -> Result<()> {
    unsafe { sn_gl_delete_sync(ctx, sync) };
    Ok(())
}

#[napi(js_name = "deleteTextures")]
pub fn delete_textures(
    ctx: u32,
    n: i32,
    textures: Option<ArrayBuffer>,
    textures_offset: f64,
    textures_length: f64,
) -> Result<()> {
    let (textures_ptr, textures_len) = bytes(textures, textures_offset, textures_length)?;
    unsafe { sn_gl_delete_textures(ctx, n, textures_ptr, textures_len) };
    Ok(())
}

#[napi(js_name = "deleteTransformFeedbacks")]
pub fn delete_transform_feedbacks(
    ctx: u32,
    n: i32,
    ids: Option<ArrayBuffer>,
    ids_offset: f64,
    ids_length: f64,
) -> Result<()> {
    let (ids_ptr, ids_len) = bytes(ids, ids_offset, ids_length)?;
    unsafe { sn_gl_delete_transform_feedbacks(ctx, n, ids_ptr, ids_len) };
    Ok(())
}

#[napi(js_name = "deleteVertexArrays")]
pub fn delete_vertex_arrays(
    ctx: u32,
    n: i32,
    arrays: Option<ArrayBuffer>,
    arrays_offset: f64,
    arrays_length: f64,
) -> Result<()> {
    let (arrays_ptr, arrays_len) = bytes(arrays, arrays_offset, arrays_length)?;
    unsafe { sn_gl_delete_vertex_arrays(ctx, n, arrays_ptr, arrays_len) };
    Ok(())
}

#[napi(js_name = "deleteVertexArraysOES")]
pub fn delete_vertex_arrays_oes(
    ctx: u32,
    n: i32,
    arrays: Option<ArrayBuffer>,
    arrays_offset: f64,
    arrays_length: f64,
) -> Result<()> {
    let (arrays_ptr, arrays_len) = bytes(arrays, arrays_offset, arrays_length)?;
    unsafe { sn_gl_delete_vertex_arrays_oes(ctx, n, arrays_ptr, arrays_len) };
    Ok(())
}

#[napi(js_name = "depthFunc")]
pub fn depth_func(ctx: u32, func: u32) -> Result<()> {
    unsafe { sn_gl_depth_func(ctx, func) };
    Ok(())
}

#[napi(js_name = "depthMask")]
pub fn depth_mask(ctx: u32, flag: bool) -> Result<()> {
    unsafe { sn_gl_depth_mask(ctx, u8::from(flag)) };
    Ok(())
}

#[napi(js_name = "depthRangef")]
pub fn depth_rangef(ctx: u32, n: f64, f: f64) -> Result<()> {
    unsafe { sn_gl_depth_rangef(ctx, n as f32, f as f32) };
    Ok(())
}

#[napi(js_name = "detachShader")]
pub fn detach_shader(ctx: u32, program: u32, shader: u32) -> Result<()> {
    unsafe { sn_gl_detach_shader(ctx, program, shader) };
    Ok(())
}

#[napi(js_name = "disable")]
pub fn disable(ctx: u32, cap: u32) -> Result<()> {
    unsafe { sn_gl_disable(ctx, cap) };
    Ok(())
}

#[napi(js_name = "disableiOES")]
pub fn disablei_oes(ctx: u32, target: u32, index: u32) -> Result<()> {
    unsafe { sn_gl_disablei_oes(ctx, target, index) };
    Ok(())
}

#[napi(js_name = "disableVertexAttribArray")]
pub fn disable_vertex_attrib_array(ctx: u32, index: u32) -> Result<()> {
    unsafe { sn_gl_disable_vertex_attrib_array(ctx, index) };
    Ok(())
}

#[napi(js_name = "drawArrays")]
pub fn draw_arrays(ctx: u32, mode: u32, first: i32, count: i32) -> Result<()> {
    unsafe { sn_gl_draw_arrays(ctx, mode, first, count) };
    Ok(())
}

#[napi(js_name = "drawArraysInstanced")]
pub fn draw_arrays_instanced(
    ctx: u32,
    mode: u32,
    first: i32,
    count: i32,
    instancecount: i32,
) -> Result<()> {
    unsafe { sn_gl_draw_arrays_instanced(ctx, mode, first, count, instancecount) };
    Ok(())
}

#[napi(js_name = "drawArraysInstancedANGLE")]
pub fn draw_arrays_instanced_angle(
    ctx: u32,
    mode: u32,
    first: i32,
    count: i32,
    primcount: i32,
) -> Result<()> {
    unsafe { sn_gl_draw_arrays_instanced_angle(ctx, mode, first, count, primcount) };
    Ok(())
}

#[napi(js_name = "drawArraysInstancedBaseInstanceANGLE")]
pub fn draw_arrays_instanced_base_instance_angle(
    ctx: u32,
    mode: u32,
    first: i32,
    count: i32,
    instance_count: i32,
    base_instance: u32,
) -> Result<()> {
    unsafe {
        sn_gl_draw_arrays_instanced_base_instance_angle(
            ctx,
            mode,
            first,
            count,
            instance_count,
            base_instance,
        )
    };
    Ok(())
}

#[napi(js_name = "drawBuffers")]
pub fn draw_buffers(
    ctx: u32,
    n: i32,
    bufs: Option<ArrayBuffer>,
    bufs_offset: f64,
    bufs_length: f64,
) -> Result<()> {
    let (bufs_ptr, bufs_len) = bytes(bufs, bufs_offset, bufs_length)?;
    unsafe { sn_gl_draw_buffers(ctx, n, bufs_ptr, bufs_len) };
    Ok(())
}

#[napi(js_name = "drawBuffersEXT")]
pub fn draw_buffers_ext(
    ctx: u32,
    n: i32,
    bufs: Option<ArrayBuffer>,
    bufs_offset: f64,
    bufs_length: f64,
) -> Result<()> {
    let (bufs_ptr, bufs_len) = bytes(bufs, bufs_offset, bufs_length)?;
    unsafe { sn_gl_draw_buffers_ext(ctx, n, bufs_ptr, bufs_len) };
    Ok(())
}

#[napi(js_name = "drawElements")]
pub fn draw_elements(
    ctx: u32,
    mode: u32,
    count: i32,
    kind: u32,
    indices: Option<ArrayBuffer>,
    indices_offset: f64,
    indices_length: f64,
) -> Result<()> {
    let (indices_ptr, indices_len) = bytes(indices, indices_offset, indices_length)?;
    unsafe { sn_gl_draw_elements(ctx, mode, count, kind, indices_ptr, indices_len) };
    Ok(())
}

#[napi(js_name = "drawElementsInstanced")]
pub fn draw_elements_instanced(
    ctx: u32,
    mode: u32,
    count: i32,
    kind: u32,
    indices: Option<ArrayBuffer>,
    indices_offset: f64,
    indices_length: f64,
    instancecount: i32,
) -> Result<()> {
    let (indices_ptr, indices_len) = bytes(indices, indices_offset, indices_length)?;
    unsafe {
        sn_gl_draw_elements_instanced(
            ctx,
            mode,
            count,
            kind,
            indices_ptr,
            indices_len,
            instancecount,
        )
    };
    Ok(())
}

#[napi(js_name = "drawElementsInstancedANGLE")]
pub fn draw_elements_instanced_angle(
    ctx: u32,
    mode: u32,
    count: i32,
    kind: u32,
    indices: Option<ArrayBuffer>,
    indices_offset: f64,
    indices_length: f64,
    primcount: i32,
) -> Result<()> {
    let (indices_ptr, indices_len) = bytes(indices, indices_offset, indices_length)?;
    unsafe {
        sn_gl_draw_elements_instanced_angle(
            ctx,
            mode,
            count,
            kind,
            indices_ptr,
            indices_len,
            primcount,
        )
    };
    Ok(())
}

#[napi(js_name = "drawElementsInstancedBaseVertexBaseInstanceANGLE")]
pub fn draw_elements_instanced_base_vertex_base_instance_angle(
    ctx: u32,
    mode: u32,
    count: i32,
    kind: u32,
    indices: Option<ArrayBuffer>,
    indices_offset: f64,
    indices_length: f64,
    instance_count: i32,
    base_vertex: i32,
    base_instance: u32,
) -> Result<()> {
    let (indices_ptr, indices_len) = bytes(indices, indices_offset, indices_length)?;
    unsafe {
        sn_gl_draw_elements_instanced_base_vertex_base_instance_angle(
            ctx,
            mode,
            count,
            kind,
            indices_ptr,
            indices_len,
            instance_count,
            base_vertex,
            base_instance,
        )
    };
    Ok(())
}

#[napi(js_name = "drawRangeElements")]
pub fn draw_range_elements(
    ctx: u32,
    mode: u32,
    start: u32,
    end: u32,
    count: i32,
    kind: u32,
    indices: Option<ArrayBuffer>,
    indices_offset: f64,
    indices_length: f64,
) -> Result<()> {
    let (indices_ptr, indices_len) = bytes(indices, indices_offset, indices_length)?;
    unsafe {
        sn_gl_draw_range_elements(ctx, mode, start, end, count, kind, indices_ptr, indices_len)
    };
    Ok(())
}

#[napi(js_name = "enable")]
pub fn enable(ctx: u32, cap: u32) -> Result<()> {
    unsafe { sn_gl_enable(ctx, cap) };
    Ok(())
}

#[napi(js_name = "enableiOES")]
pub fn enablei_oes(ctx: u32, target: u32, index: u32) -> Result<()> {
    unsafe { sn_gl_enablei_oes(ctx, target, index) };
    Ok(())
}

#[napi(js_name = "enableVertexAttribArray")]
pub fn enable_vertex_attrib_array(ctx: u32, index: u32) -> Result<()> {
    unsafe { sn_gl_enable_vertex_attrib_array(ctx, index) };
    Ok(())
}

#[napi(js_name = "endPixelLocalStorageANGLE")]
pub fn end_pixel_local_storage_angle(
    ctx: u32,
    n: i32,
    storeops: Option<ArrayBuffer>,
    storeops_offset: f64,
    storeops_length: f64,
) -> Result<()> {
    let (storeops_ptr, storeops_len) = bytes(storeops, storeops_offset, storeops_length)?;
    unsafe { sn_gl_end_pixel_local_storage_angle(ctx, n, storeops_ptr, storeops_len) };
    Ok(())
}

#[napi(js_name = "endQuery")]
pub fn end_query(ctx: u32, target: u32) -> Result<()> {
    unsafe { sn_gl_end_query(ctx, target) };
    Ok(())
}

#[napi(js_name = "endQueryEXT")]
pub fn end_query_ext(ctx: u32, target: u32) -> Result<()> {
    unsafe { sn_gl_end_query_ext(ctx, target) };
    Ok(())
}

#[napi(js_name = "endTransformFeedback")]
pub fn end_transform_feedback(ctx: u32) -> Result<()> {
    unsafe { sn_gl_end_transform_feedback(ctx) };
    Ok(())
}

#[napi(js_name = "fenceSync")]
pub fn fence_sync(ctx: u32, condition: u32, flags: u32) -> Result<u32> {
    Ok(unsafe { sn_gl_fence_sync(ctx, condition, flags) })
}

#[napi(js_name = "finish")]
pub fn finish(ctx: u32) -> Result<()> {
    unsafe { sn_gl_finish(ctx) };
    Ok(())
}

#[napi(js_name = "flush")]
pub fn flush(ctx: u32) -> Result<()> {
    unsafe { sn_gl_flush(ctx) };
    Ok(())
}

#[napi(js_name = "framebufferPixelLocalClearValuefvANGLE")]
pub fn framebuffer_pixel_local_clear_valuefv_angle(
    ctx: u32,
    plane: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_framebuffer_pixel_local_clear_valuefv_angle(ctx, plane, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "framebufferPixelLocalClearValueivANGLE")]
pub fn framebuffer_pixel_local_clear_valueiv_angle(
    ctx: u32,
    plane: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_framebuffer_pixel_local_clear_valueiv_angle(ctx, plane, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "framebufferPixelLocalClearValueuivANGLE")]
pub fn framebuffer_pixel_local_clear_valueuiv_angle(
    ctx: u32,
    plane: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_framebuffer_pixel_local_clear_valueuiv_angle(ctx, plane, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "framebufferRenderbuffer")]
pub fn framebuffer_renderbuffer(
    ctx: u32,
    target: u32,
    attachment: u32,
    renderbuffertarget: u32,
    renderbuffer: u32,
) -> Result<()> {
    unsafe {
        sn_gl_framebuffer_renderbuffer(ctx, target, attachment, renderbuffertarget, renderbuffer)
    };
    Ok(())
}

#[napi(js_name = "framebufferTexture2D")]
pub fn framebuffer_texture_2d(
    ctx: u32,
    target: u32,
    attachment: u32,
    textarget: u32,
    texture: u32,
    level: i32,
) -> Result<()> {
    unsafe { sn_gl_framebuffer_texture_2d(ctx, target, attachment, textarget, texture, level) };
    Ok(())
}

#[napi(js_name = "framebufferTexture2DMultisampleEXT")]
pub fn framebuffer_texture_2d_multisample_ext(
    ctx: u32,
    target: u32,
    attachment: u32,
    textarget: u32,
    texture: u32,
    level: i32,
    samples: i32,
) -> Result<()> {
    unsafe {
        sn_gl_framebuffer_texture_2d_multisample_ext(
            ctx, target, attachment, textarget, texture, level, samples,
        )
    };
    Ok(())
}

#[napi(js_name = "framebufferTextureLayer")]
pub fn framebuffer_texture_layer(
    ctx: u32,
    target: u32,
    attachment: u32,
    texture: u32,
    level: i32,
    layer: i32,
) -> Result<()> {
    unsafe { sn_gl_framebuffer_texture_layer(ctx, target, attachment, texture, level, layer) };
    Ok(())
}

#[napi(js_name = "framebufferTextureMultiviewOVR")]
pub fn framebuffer_texture_multiview_ovr(
    ctx: u32,
    target: u32,
    attachment: u32,
    texture: u32,
    level: i32,
    base_view_index: i32,
    num_views: i32,
) -> Result<()> {
    unsafe {
        sn_gl_framebuffer_texture_multiview_ovr(
            ctx,
            target,
            attachment,
            texture,
            level,
            base_view_index,
            num_views,
        )
    };
    Ok(())
}

#[napi(js_name = "framebufferTexturePixelLocalStorageANGLE")]
pub fn framebuffer_texture_pixel_local_storage_angle(
    ctx: u32,
    plane: i32,
    backingtexture: u32,
    level: i32,
    layer: i32,
    usage: u32,
) -> Result<()> {
    unsafe {
        sn_gl_framebuffer_texture_pixel_local_storage_angle(
            ctx,
            plane,
            backingtexture,
            level,
            layer,
            usage,
        )
    };
    Ok(())
}

#[napi(js_name = "frontFace")]
pub fn front_face(ctx: u32, mode: u32) -> Result<()> {
    unsafe { sn_gl_front_face(ctx, mode) };
    Ok(())
}

#[napi(js_name = "genBuffers")]
pub fn gen_buffers(
    ctx: u32,
    n: i32,
    buffers: Option<ArrayBuffer>,
    buffers_offset: f64,
    buffers_length: f64,
) -> Result<()> {
    let (buffers_ptr, buffers_len) = bytes(buffers, buffers_offset, buffers_length)?;
    unsafe { sn_gl_gen_buffers(ctx, n, buffers_ptr, buffers_len) };
    Ok(())
}

#[napi(js_name = "generateMipmap")]
pub fn generate_mipmap(ctx: u32, target: u32) -> Result<()> {
    unsafe { sn_gl_generate_mipmap(ctx, target) };
    Ok(())
}

#[napi(js_name = "genFramebuffers")]
pub fn gen_framebuffers(
    ctx: u32,
    n: i32,
    framebuffers: Option<ArrayBuffer>,
    framebuffers_offset: f64,
    framebuffers_length: f64,
) -> Result<()> {
    let (framebuffers_ptr, framebuffers_len) =
        bytes(framebuffers, framebuffers_offset, framebuffers_length)?;
    unsafe { sn_gl_gen_framebuffers(ctx, n, framebuffers_ptr, framebuffers_len) };
    Ok(())
}

#[napi(js_name = "genQueries")]
pub fn gen_queries(
    ctx: u32,
    n: i32,
    ids: Option<ArrayBuffer>,
    ids_offset: f64,
    ids_length: f64,
) -> Result<()> {
    let (ids_ptr, ids_len) = bytes(ids, ids_offset, ids_length)?;
    unsafe { sn_gl_gen_queries(ctx, n, ids_ptr, ids_len) };
    Ok(())
}

#[napi(js_name = "genQueriesEXT")]
pub fn gen_queries_ext(
    ctx: u32,
    n: i32,
    ids: Option<ArrayBuffer>,
    ids_offset: f64,
    ids_length: f64,
) -> Result<()> {
    let (ids_ptr, ids_len) = bytes(ids, ids_offset, ids_length)?;
    unsafe { sn_gl_gen_queries_ext(ctx, n, ids_ptr, ids_len) };
    Ok(())
}

#[napi(js_name = "genRenderbuffers")]
pub fn gen_renderbuffers(
    ctx: u32,
    n: i32,
    renderbuffers: Option<ArrayBuffer>,
    renderbuffers_offset: f64,
    renderbuffers_length: f64,
) -> Result<()> {
    let (renderbuffers_ptr, renderbuffers_len) =
        bytes(renderbuffers, renderbuffers_offset, renderbuffers_length)?;
    unsafe { sn_gl_gen_renderbuffers(ctx, n, renderbuffers_ptr, renderbuffers_len) };
    Ok(())
}

#[napi(js_name = "genSamplers")]
pub fn gen_samplers(
    ctx: u32,
    count: i32,
    samplers: Option<ArrayBuffer>,
    samplers_offset: f64,
    samplers_length: f64,
) -> Result<()> {
    let (samplers_ptr, samplers_len) = bytes(samplers, samplers_offset, samplers_length)?;
    unsafe { sn_gl_gen_samplers(ctx, count, samplers_ptr, samplers_len) };
    Ok(())
}

#[napi(js_name = "genTextures")]
pub fn gen_textures(
    ctx: u32,
    n: i32,
    textures: Option<ArrayBuffer>,
    textures_offset: f64,
    textures_length: f64,
) -> Result<()> {
    let (textures_ptr, textures_len) = bytes(textures, textures_offset, textures_length)?;
    unsafe { sn_gl_gen_textures(ctx, n, textures_ptr, textures_len) };
    Ok(())
}

#[napi(js_name = "genTransformFeedbacks")]
pub fn gen_transform_feedbacks(
    ctx: u32,
    n: i32,
    ids: Option<ArrayBuffer>,
    ids_offset: f64,
    ids_length: f64,
) -> Result<()> {
    let (ids_ptr, ids_len) = bytes(ids, ids_offset, ids_length)?;
    unsafe { sn_gl_gen_transform_feedbacks(ctx, n, ids_ptr, ids_len) };
    Ok(())
}

#[napi(js_name = "genVertexArrays")]
pub fn gen_vertex_arrays(
    ctx: u32,
    n: i32,
    arrays: Option<ArrayBuffer>,
    arrays_offset: f64,
    arrays_length: f64,
) -> Result<()> {
    let (arrays_ptr, arrays_len) = bytes(arrays, arrays_offset, arrays_length)?;
    unsafe { sn_gl_gen_vertex_arrays(ctx, n, arrays_ptr, arrays_len) };
    Ok(())
}

#[napi(js_name = "genVertexArraysOES")]
pub fn gen_vertex_arrays_oes(
    ctx: u32,
    n: i32,
    arrays: Option<ArrayBuffer>,
    arrays_offset: f64,
    arrays_length: f64,
) -> Result<()> {
    let (arrays_ptr, arrays_len) = bytes(arrays, arrays_offset, arrays_length)?;
    unsafe { sn_gl_gen_vertex_arrays_oes(ctx, n, arrays_ptr, arrays_len) };
    Ok(())
}

#[napi(js_name = "getActiveAttrib")]
pub fn get_active_attrib(
    ctx: u32,
    program: u32,
    index: u32,
    buf_size: i32,
    length: Option<ArrayBuffer>,
    length_offset: f64,
    length_length: f64,
    size: Option<ArrayBuffer>,
    size_offset: f64,
    size_length: f64,
    kind: Option<ArrayBuffer>,
    kind_offset: f64,
    kind_length: f64,
    name: Option<ArrayBuffer>,
    name_offset: f64,
    name_length: f64,
) -> Result<()> {
    let (length_ptr, length_len) = bytes(length, length_offset, length_length)?;
    let (size_ptr, size_len) = bytes(size, size_offset, size_length)?;
    let (kind_ptr, kind_len) = bytes(kind, kind_offset, kind_length)?;
    let (name_ptr, name_len) = bytes(name, name_offset, name_length)?;
    unsafe {
        sn_gl_get_active_attrib(
            ctx, program, index, buf_size, length_ptr, length_len, size_ptr, size_len, kind_ptr,
            kind_len, name_ptr, name_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getActiveUniform")]
pub fn get_active_uniform(
    ctx: u32,
    program: u32,
    index: u32,
    buf_size: i32,
    length: Option<ArrayBuffer>,
    length_offset: f64,
    length_length: f64,
    size: Option<ArrayBuffer>,
    size_offset: f64,
    size_length: f64,
    kind: Option<ArrayBuffer>,
    kind_offset: f64,
    kind_length: f64,
    name: Option<ArrayBuffer>,
    name_offset: f64,
    name_length: f64,
) -> Result<()> {
    let (length_ptr, length_len) = bytes(length, length_offset, length_length)?;
    let (size_ptr, size_len) = bytes(size, size_offset, size_length)?;
    let (kind_ptr, kind_len) = bytes(kind, kind_offset, kind_length)?;
    let (name_ptr, name_len) = bytes(name, name_offset, name_length)?;
    unsafe {
        sn_gl_get_active_uniform(
            ctx, program, index, buf_size, length_ptr, length_len, size_ptr, size_len, kind_ptr,
            kind_len, name_ptr, name_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getActiveUniformBlockiv")]
pub fn get_active_uniform_blockiv(
    ctx: u32,
    program: u32,
    uniform_block_index: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe {
        sn_gl_get_active_uniform_blockiv(
            ctx,
            program,
            uniform_block_index,
            pname,
            params_ptr,
            params_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getActiveUniformBlockName")]
pub fn get_active_uniform_block_name(
    ctx: u32,
    program: u32,
    uniform_block_index: u32,
    buf_size: i32,
    length: Option<ArrayBuffer>,
    length_offset: f64,
    length_length: f64,
    uniform_block_name: Option<ArrayBuffer>,
    uniform_block_name_offset: f64,
    uniform_block_name_length: f64,
) -> Result<()> {
    let (length_ptr, length_len) = bytes(length, length_offset, length_length)?;
    let (uniform_block_name_ptr, uniform_block_name_len) = bytes(
        uniform_block_name,
        uniform_block_name_offset,
        uniform_block_name_length,
    )?;
    unsafe {
        sn_gl_get_active_uniform_block_name(
            ctx,
            program,
            uniform_block_index,
            buf_size,
            length_ptr,
            length_len,
            uniform_block_name_ptr,
            uniform_block_name_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getActiveUniformsiv")]
pub fn get_active_uniformsiv(
    ctx: u32,
    program: u32,
    uniform_count: i32,
    uniform_indices: Option<ArrayBuffer>,
    uniform_indices_offset: f64,
    uniform_indices_length: f64,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (uniform_indices_ptr, uniform_indices_len) = bytes(
        uniform_indices,
        uniform_indices_offset,
        uniform_indices_length,
    )?;
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe {
        sn_gl_get_active_uniformsiv(
            ctx,
            program,
            uniform_count,
            uniform_indices_ptr,
            uniform_indices_len,
            pname,
            params_ptr,
            params_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getAttachedShaders")]
pub fn get_attached_shaders(
    ctx: u32,
    program: u32,
    max_count: i32,
    count: Option<ArrayBuffer>,
    count_offset: f64,
    count_length: f64,
    shaders: Option<ArrayBuffer>,
    shaders_offset: f64,
    shaders_length: f64,
) -> Result<()> {
    let (count_ptr, count_len) = bytes(count, count_offset, count_length)?;
    let (shaders_ptr, shaders_len) = bytes(shaders, shaders_offset, shaders_length)?;
    unsafe {
        sn_gl_get_attached_shaders(
            ctx,
            program,
            max_count,
            count_ptr,
            count_len,
            shaders_ptr,
            shaders_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getAttribLocation")]
pub fn get_attrib_location(ctx: u32, program: u32, name: String) -> Result<i32> {
    let name = std::ffi::CString::new(name).unwrap_or_default();
    Ok(unsafe { sn_gl_get_attrib_location(ctx, program, name.as_ptr()) })
}

#[napi(js_name = "getBooleanv")]
pub fn get_booleanv(
    ctx: u32,
    pname: u32,
    data: Option<ArrayBuffer>,
    data_offset: f64,
    data_length: f64,
) -> Result<()> {
    let (data_ptr, data_len) = bytes(data, data_offset, data_length)?;
    unsafe { sn_gl_get_booleanv(ctx, pname, data_ptr, data_len) };
    Ok(())
}

#[napi(js_name = "getBufferParameteri64v")]
pub fn get_buffer_parameteri_64v(
    ctx: u32,
    target: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_buffer_parameteri_64v(ctx, target, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getBufferParameteriv")]
pub fn get_buffer_parameteriv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_buffer_parameteriv(ctx, target, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getError")]
pub fn get_error(ctx: u32) -> Result<u32> {
    Ok(unsafe { sn_gl_get_error(ctx) })
}

#[napi(js_name = "getFloatv")]
pub fn get_floatv(
    ctx: u32,
    pname: u32,
    data: Option<ArrayBuffer>,
    data_offset: f64,
    data_length: f64,
) -> Result<()> {
    let (data_ptr, data_len) = bytes(data, data_offset, data_length)?;
    unsafe { sn_gl_get_floatv(ctx, pname, data_ptr, data_len) };
    Ok(())
}

#[napi(js_name = "getFragDataLocation")]
pub fn get_frag_data_location(ctx: u32, program: u32, name: String) -> Result<i32> {
    let name = std::ffi::CString::new(name).unwrap_or_default();
    Ok(unsafe { sn_gl_get_frag_data_location(ctx, program, name.as_ptr()) })
}

#[napi(js_name = "getFramebufferAttachmentParameteriv")]
pub fn get_framebuffer_attachment_parameteriv(
    ctx: u32,
    target: u32,
    attachment: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe {
        sn_gl_get_framebuffer_attachment_parameteriv(
            ctx, target, attachment, pname, params_ptr, params_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getFramebufferPixelLocalStorageParameterfvANGLE")]
pub fn get_framebuffer_pixel_local_storage_parameterfv_angle(
    ctx: u32,
    plane: i32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe {
        sn_gl_get_framebuffer_pixel_local_storage_parameterfv_angle(
            ctx, plane, pname, params_ptr, params_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getFramebufferPixelLocalStorageParameterivANGLE")]
pub fn get_framebuffer_pixel_local_storage_parameteriv_angle(
    ctx: u32,
    plane: i32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe {
        sn_gl_get_framebuffer_pixel_local_storage_parameteriv_angle(
            ctx, plane, pname, params_ptr, params_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getGraphicsResetStatusEXT")]
pub fn get_graphics_reset_status_ext(ctx: u32) -> Result<u32> {
    Ok(unsafe { sn_gl_get_graphics_reset_status_ext(ctx) })
}

#[napi(js_name = "getInteger64i_v")]
pub fn get_integer_64i_v(
    ctx: u32,
    target: u32,
    index: u32,
    data: Option<ArrayBuffer>,
    data_offset: f64,
    data_length: f64,
) -> Result<()> {
    let (data_ptr, data_len) = bytes(data, data_offset, data_length)?;
    unsafe { sn_gl_get_integer_64i_v(ctx, target, index, data_ptr, data_len) };
    Ok(())
}

#[napi(js_name = "getInteger64v")]
pub fn get_integer_64v(
    ctx: u32,
    pname: u32,
    data: Option<ArrayBuffer>,
    data_offset: f64,
    data_length: f64,
) -> Result<()> {
    let (data_ptr, data_len) = bytes(data, data_offset, data_length)?;
    unsafe { sn_gl_get_integer_64v(ctx, pname, data_ptr, data_len) };
    Ok(())
}

#[napi(js_name = "getIntegeri_v")]
pub fn get_integeri_v(
    ctx: u32,
    target: u32,
    index: u32,
    data: Option<ArrayBuffer>,
    data_offset: f64,
    data_length: f64,
) -> Result<()> {
    let (data_ptr, data_len) = bytes(data, data_offset, data_length)?;
    unsafe { sn_gl_get_integeri_v(ctx, target, index, data_ptr, data_len) };
    Ok(())
}

#[napi(js_name = "getIntegerv")]
pub fn get_integerv(
    ctx: u32,
    pname: u32,
    data: Option<ArrayBuffer>,
    data_offset: f64,
    data_length: f64,
) -> Result<()> {
    let (data_ptr, data_len) = bytes(data, data_offset, data_length)?;
    unsafe { sn_gl_get_integerv(ctx, pname, data_ptr, data_len) };
    Ok(())
}

#[napi(js_name = "getInternalformativ")]
pub fn get_internalformativ(
    ctx: u32,
    target: u32,
    internalformat: u32,
    pname: u32,
    count: i32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe {
        sn_gl_get_internalformativ(
            ctx,
            target,
            internalformat,
            pname,
            count,
            params_ptr,
            params_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getProgramInfoLog")]
pub fn get_program_info_log(
    ctx: u32,
    program: u32,
    buf_size: i32,
    length: Option<ArrayBuffer>,
    length_offset: f64,
    length_length: f64,
    info_log: Option<ArrayBuffer>,
    info_log_offset: f64,
    info_log_length: f64,
) -> Result<()> {
    let (length_ptr, length_len) = bytes(length, length_offset, length_length)?;
    let (info_log_ptr, info_log_len) = bytes(info_log, info_log_offset, info_log_length)?;
    unsafe {
        sn_gl_get_program_info_log(
            ctx,
            program,
            buf_size,
            length_ptr,
            length_len,
            info_log_ptr,
            info_log_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getProgramiv")]
pub fn get_programiv(
    ctx: u32,
    program: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_programiv(ctx, program, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getQueryiv")]
pub fn get_queryiv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_queryiv(ctx, target, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getQueryivEXT")]
pub fn get_queryiv_ext(
    ctx: u32,
    target: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_queryiv_ext(ctx, target, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getQueryObjecti64vEXT")]
pub fn get_query_objecti_64v_ext(
    ctx: u32,
    id: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_query_objecti_64v_ext(ctx, id, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getQueryObjectui64vEXT")]
pub fn get_query_objectui_64v_ext(
    ctx: u32,
    id: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_query_objectui_64v_ext(ctx, id, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getQueryObjectuiv")]
pub fn get_query_objectuiv(
    ctx: u32,
    id: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_query_objectuiv(ctx, id, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getQueryObjectuivEXT")]
pub fn get_query_objectuiv_ext(
    ctx: u32,
    id: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_query_objectuiv_ext(ctx, id, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getRenderbufferParameteriv")]
pub fn get_renderbuffer_parameteriv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_renderbuffer_parameteriv(ctx, target, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getSamplerParameterfv")]
pub fn get_sampler_parameterfv(
    ctx: u32,
    sampler: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_sampler_parameterfv(ctx, sampler, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getSamplerParameteriv")]
pub fn get_sampler_parameteriv(
    ctx: u32,
    sampler: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_sampler_parameteriv(ctx, sampler, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getShaderInfoLog")]
pub fn get_shader_info_log(
    ctx: u32,
    shader: u32,
    buf_size: i32,
    length: Option<ArrayBuffer>,
    length_offset: f64,
    length_length: f64,
    info_log: Option<ArrayBuffer>,
    info_log_offset: f64,
    info_log_length: f64,
) -> Result<()> {
    let (length_ptr, length_len) = bytes(length, length_offset, length_length)?;
    let (info_log_ptr, info_log_len) = bytes(info_log, info_log_offset, info_log_length)?;
    unsafe {
        sn_gl_get_shader_info_log(
            ctx,
            shader,
            buf_size,
            length_ptr,
            length_len,
            info_log_ptr,
            info_log_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getShaderiv")]
pub fn get_shaderiv(
    ctx: u32,
    shader: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_shaderiv(ctx, shader, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getShaderPrecisionFormat")]
pub fn get_shader_precision_format(
    ctx: u32,
    shadertype: u32,
    precisiontype: u32,
    range: Option<ArrayBuffer>,
    range_offset: f64,
    range_length: f64,
    precision: Option<ArrayBuffer>,
    precision_offset: f64,
    precision_length: f64,
) -> Result<()> {
    let (range_ptr, range_len) = bytes(range, range_offset, range_length)?;
    let (precision_ptr, precision_len) = bytes(precision, precision_offset, precision_length)?;
    unsafe {
        sn_gl_get_shader_precision_format(
            ctx,
            shadertype,
            precisiontype,
            range_ptr,
            range_len,
            precision_ptr,
            precision_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getShaderSource")]
pub fn get_shader_source(
    ctx: u32,
    shader: u32,
    buf_size: i32,
    length: Option<ArrayBuffer>,
    length_offset: f64,
    length_length: f64,
    source: Option<ArrayBuffer>,
    source_offset: f64,
    source_length: f64,
) -> Result<()> {
    let (length_ptr, length_len) = bytes(length, length_offset, length_length)?;
    let (source_ptr, source_len) = bytes(source, source_offset, source_length)?;
    unsafe {
        sn_gl_get_shader_source(
            ctx, shader, buf_size, length_ptr, length_len, source_ptr, source_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getSynciv")]
pub fn get_synciv(
    ctx: u32,
    sync: u32,
    pname: u32,
    count: i32,
    length: Option<ArrayBuffer>,
    length_offset: f64,
    length_length: f64,
    values: Option<ArrayBuffer>,
    values_offset: f64,
    values_length: f64,
) -> Result<()> {
    let (length_ptr, length_len) = bytes(length, length_offset, length_length)?;
    let (values_ptr, values_len) = bytes(values, values_offset, values_length)?;
    unsafe {
        sn_gl_get_synciv(
            ctx, sync, pname, count, length_ptr, length_len, values_ptr, values_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getTexParameterfv")]
pub fn get_tex_parameterfv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_tex_parameterfv(ctx, target, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getTexParameteriv")]
pub fn get_tex_parameteriv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_tex_parameteriv(ctx, target, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getTransformFeedbackVarying")]
pub fn get_transform_feedback_varying(
    ctx: u32,
    program: u32,
    index: u32,
    buf_size: i32,
    length: Option<ArrayBuffer>,
    length_offset: f64,
    length_length: f64,
    size: Option<ArrayBuffer>,
    size_offset: f64,
    size_length: f64,
    kind: Option<ArrayBuffer>,
    kind_offset: f64,
    kind_length: f64,
    name: Option<ArrayBuffer>,
    name_offset: f64,
    name_length: f64,
) -> Result<()> {
    let (length_ptr, length_len) = bytes(length, length_offset, length_length)?;
    let (size_ptr, size_len) = bytes(size, size_offset, size_length)?;
    let (kind_ptr, kind_len) = bytes(kind, kind_offset, kind_length)?;
    let (name_ptr, name_len) = bytes(name, name_offset, name_length)?;
    unsafe {
        sn_gl_get_transform_feedback_varying(
            ctx, program, index, buf_size, length_ptr, length_len, size_ptr, size_len, kind_ptr,
            kind_len, name_ptr, name_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getTranslatedShaderSourceANGLE")]
pub fn get_translated_shader_source_angle(
    ctx: u32,
    shader: u32,
    buf_size: i32,
    length: Option<ArrayBuffer>,
    length_offset: f64,
    length_length: f64,
    source: Option<ArrayBuffer>,
    source_offset: f64,
    source_length: f64,
) -> Result<()> {
    let (length_ptr, length_len) = bytes(length, length_offset, length_length)?;
    let (source_ptr, source_len) = bytes(source, source_offset, source_length)?;
    unsafe {
        sn_gl_get_translated_shader_source_angle(
            ctx, shader, buf_size, length_ptr, length_len, source_ptr, source_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getUniformBlockIndex")]
pub fn get_uniform_block_index(ctx: u32, program: u32, uniform_block_name: String) -> Result<u32> {
    let uniform_block_name = std::ffi::CString::new(uniform_block_name).unwrap_or_default();
    Ok(unsafe { sn_gl_get_uniform_block_index(ctx, program, uniform_block_name.as_ptr()) })
}

#[napi(js_name = "getUniformfv")]
pub fn get_uniformfv(
    ctx: u32,
    program: u32,
    location: i32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_uniformfv(ctx, program, location, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getUniformIndices")]
pub fn get_uniform_indices(
    ctx: u32,
    program: u32,
    uniform_count: i32,
    uniform_names: String,
    uniform_indices: Option<ArrayBuffer>,
    uniform_indices_offset: f64,
    uniform_indices_length: f64,
) -> Result<()> {
    let uniform_names = strings(uniform_names);
    let (uniform_indices_ptr, uniform_indices_len) = bytes(
        uniform_indices,
        uniform_indices_offset,
        uniform_indices_length,
    )?;
    unsafe {
        sn_gl_get_uniform_indices(
            ctx,
            program,
            uniform_count,
            uniform_names.as_ptr().cast(),
            uniform_names.len(),
            uniform_indices_ptr,
            uniform_indices_len,
        )
    };
    Ok(())
}

#[napi(js_name = "getUniformiv")]
pub fn get_uniformiv(
    ctx: u32,
    program: u32,
    location: i32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_uniformiv(ctx, program, location, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getUniformLocation")]
pub fn get_uniform_location(ctx: u32, program: u32, name: String) -> Result<i32> {
    let name = std::ffi::CString::new(name).unwrap_or_default();
    Ok(unsafe { sn_gl_get_uniform_location(ctx, program, name.as_ptr()) })
}

#[napi(js_name = "getUniformuiv")]
pub fn get_uniformuiv(
    ctx: u32,
    program: u32,
    location: i32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_uniformuiv(ctx, program, location, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getVertexAttribfv")]
pub fn get_vertex_attribfv(
    ctx: u32,
    index: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_vertex_attribfv(ctx, index, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getVertexAttribIiv")]
pub fn get_vertex_attrib_iiv(
    ctx: u32,
    index: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_vertex_attrib_iiv(ctx, index, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getVertexAttribIuiv")]
pub fn get_vertex_attrib_iuiv(
    ctx: u32,
    index: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_vertex_attrib_iuiv(ctx, index, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getVertexAttribiv")]
pub fn get_vertex_attribiv(
    ctx: u32,
    index: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_get_vertex_attribiv(ctx, index, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "getVertexAttribPointerv")]
pub fn get_vertex_attrib_pointerv(
    ctx: u32,
    index: u32,
    pname: u32,
    pointer: Option<ArrayBuffer>,
    pointer_offset: f64,
    pointer_length: f64,
) -> Result<()> {
    let (pointer_ptr, pointer_len) = bytes(pointer, pointer_offset, pointer_length)?;
    unsafe { sn_gl_get_vertex_attrib_pointerv(ctx, index, pname, pointer_ptr, pointer_len) };
    Ok(())
}

#[napi(js_name = "hint")]
pub fn hint(ctx: u32, target: u32, mode: u32) -> Result<()> {
    unsafe { sn_gl_hint(ctx, target, mode) };
    Ok(())
}

#[napi(js_name = "invalidateFramebuffer")]
pub fn invalidate_framebuffer(
    ctx: u32,
    target: u32,
    num_attachments: i32,
    attachments: Option<ArrayBuffer>,
    attachments_offset: f64,
    attachments_length: f64,
) -> Result<()> {
    let (attachments_ptr, attachments_len) =
        bytes(attachments, attachments_offset, attachments_length)?;
    unsafe {
        sn_gl_invalidate_framebuffer(
            ctx,
            target,
            num_attachments,
            attachments_ptr,
            attachments_len,
        )
    };
    Ok(())
}

#[napi(js_name = "invalidateSubFramebuffer")]
pub fn invalidate_sub_framebuffer(
    ctx: u32,
    target: u32,
    num_attachments: i32,
    attachments: Option<ArrayBuffer>,
    attachments_offset: f64,
    attachments_length: f64,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<()> {
    let (attachments_ptr, attachments_len) =
        bytes(attachments, attachments_offset, attachments_length)?;
    unsafe {
        sn_gl_invalidate_sub_framebuffer(
            ctx,
            target,
            num_attachments,
            attachments_ptr,
            attachments_len,
            x,
            y,
            width,
            height,
        )
    };
    Ok(())
}

#[napi(js_name = "isBuffer")]
pub fn is_buffer(ctx: u32, buffer: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_buffer(ctx, buffer) } != 0)
}

#[napi(js_name = "isEnabled")]
pub fn is_enabled(ctx: u32, cap: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_enabled(ctx, cap) } != 0)
}

#[napi(js_name = "isFramebuffer")]
pub fn is_framebuffer(ctx: u32, framebuffer: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_framebuffer(ctx, framebuffer) } != 0)
}

#[napi(js_name = "isProgram")]
pub fn is_program(ctx: u32, program: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_program(ctx, program) } != 0)
}

#[napi(js_name = "isQuery")]
pub fn is_query(ctx: u32, id: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_query(ctx, id) } != 0)
}

#[napi(js_name = "isQueryEXT")]
pub fn is_query_ext(ctx: u32, id: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_query_ext(ctx, id) } != 0)
}

#[napi(js_name = "isRenderbuffer")]
pub fn is_renderbuffer(ctx: u32, renderbuffer: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_renderbuffer(ctx, renderbuffer) } != 0)
}

#[napi(js_name = "isSampler")]
pub fn is_sampler(ctx: u32, sampler: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_sampler(ctx, sampler) } != 0)
}

#[napi(js_name = "isShader")]
pub fn is_shader(ctx: u32, shader: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_shader(ctx, shader) } != 0)
}

#[napi(js_name = "isSync")]
pub fn is_sync(ctx: u32, sync: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_sync(ctx, sync) } != 0)
}

#[napi(js_name = "isTexture")]
pub fn is_texture(ctx: u32, texture: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_texture(ctx, texture) } != 0)
}

#[napi(js_name = "isTransformFeedback")]
pub fn is_transform_feedback(ctx: u32, id: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_transform_feedback(ctx, id) } != 0)
}

#[napi(js_name = "isVertexArray")]
pub fn is_vertex_array(ctx: u32, array: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_vertex_array(ctx, array) } != 0)
}

#[napi(js_name = "isVertexArrayOES")]
pub fn is_vertex_array_oes(ctx: u32, array: u32) -> Result<bool> {
    Ok(unsafe { sn_gl_is_vertex_array_oes(ctx, array) } != 0)
}

#[napi(js_name = "lineWidth")]
pub fn line_width(ctx: u32, width: f64) -> Result<()> {
    unsafe { sn_gl_line_width(ctx, width as f32) };
    Ok(())
}

#[napi(js_name = "linkProgram")]
pub fn link_program(ctx: u32, program: u32) -> Result<()> {
    unsafe { sn_gl_link_program(ctx, program) };
    Ok(())
}

#[napi(js_name = "loseContextCHROMIUM")]
pub fn lose_context_chromium(ctx: u32, current: u32, other: u32) -> Result<()> {
    unsafe { sn_gl_lose_context_chromium(ctx, current, other) };
    Ok(())
}

#[napi(js_name = "multiDrawArraysANGLE")]
pub fn multi_draw_arrays_angle(
    ctx: u32,
    mode: u32,
    firsts: Option<ArrayBuffer>,
    firsts_offset: f64,
    firsts_length: f64,
    counts: Option<ArrayBuffer>,
    counts_offset: f64,
    counts_length: f64,
    drawcount: i32,
) -> Result<()> {
    let (firsts_ptr, firsts_len) = bytes(firsts, firsts_offset, firsts_length)?;
    let (counts_ptr, counts_len) = bytes(counts, counts_offset, counts_length)?;
    unsafe {
        sn_gl_multi_draw_arrays_angle(
            ctx, mode, firsts_ptr, firsts_len, counts_ptr, counts_len, drawcount,
        )
    };
    Ok(())
}

#[napi(js_name = "multiDrawArraysInstancedANGLE")]
pub fn multi_draw_arrays_instanced_angle(
    ctx: u32,
    mode: u32,
    firsts: Option<ArrayBuffer>,
    firsts_offset: f64,
    firsts_length: f64,
    counts: Option<ArrayBuffer>,
    counts_offset: f64,
    counts_length: f64,
    instance_counts: Option<ArrayBuffer>,
    instance_counts_offset: f64,
    instance_counts_length: f64,
    drawcount: i32,
) -> Result<()> {
    let (firsts_ptr, firsts_len) = bytes(firsts, firsts_offset, firsts_length)?;
    let (counts_ptr, counts_len) = bytes(counts, counts_offset, counts_length)?;
    let (instance_counts_ptr, instance_counts_len) = bytes(
        instance_counts,
        instance_counts_offset,
        instance_counts_length,
    )?;
    unsafe {
        sn_gl_multi_draw_arrays_instanced_angle(
            ctx,
            mode,
            firsts_ptr,
            firsts_len,
            counts_ptr,
            counts_len,
            instance_counts_ptr,
            instance_counts_len,
            drawcount,
        )
    };
    Ok(())
}

#[napi(js_name = "multiDrawArraysInstancedBaseInstanceANGLE")]
pub fn multi_draw_arrays_instanced_base_instance_angle(
    ctx: u32,
    mode: u32,
    firsts: Option<ArrayBuffer>,
    firsts_offset: f64,
    firsts_length: f64,
    counts: Option<ArrayBuffer>,
    counts_offset: f64,
    counts_length: f64,
    instance_counts: Option<ArrayBuffer>,
    instance_counts_offset: f64,
    instance_counts_length: f64,
    base_instances: Option<ArrayBuffer>,
    base_instances_offset: f64,
    base_instances_length: f64,
    draw_count: i32,
) -> Result<()> {
    let (firsts_ptr, firsts_len) = bytes(firsts, firsts_offset, firsts_length)?;
    let (counts_ptr, counts_len) = bytes(counts, counts_offset, counts_length)?;
    let (instance_counts_ptr, instance_counts_len) = bytes(
        instance_counts,
        instance_counts_offset,
        instance_counts_length,
    )?;
    let (base_instances_ptr, base_instances_len) =
        bytes(base_instances, base_instances_offset, base_instances_length)?;
    unsafe {
        sn_gl_multi_draw_arrays_instanced_base_instance_angle(
            ctx,
            mode,
            firsts_ptr,
            firsts_len,
            counts_ptr,
            counts_len,
            instance_counts_ptr,
            instance_counts_len,
            base_instances_ptr,
            base_instances_len,
            draw_count,
        )
    };
    Ok(())
}

#[napi(js_name = "multiDrawElementsANGLE")]
pub fn multi_draw_elements_angle(
    ctx: u32,
    mode: u32,
    counts: Option<ArrayBuffer>,
    counts_offset: f64,
    counts_length: f64,
    kind: u32,
    indices: Option<ArrayBuffer>,
    indices_offset: f64,
    indices_length: f64,
    drawcount: i32,
) -> Result<()> {
    let (counts_ptr, counts_len) = bytes(counts, counts_offset, counts_length)?;
    let (indices_ptr, indices_len) = bytes(indices, indices_offset, indices_length)?;
    unsafe {
        sn_gl_multi_draw_elements_angle(
            ctx,
            mode,
            counts_ptr,
            counts_len,
            kind,
            indices_ptr,
            indices_len,
            drawcount,
        )
    };
    Ok(())
}

#[napi(js_name = "multiDrawElementsInstancedANGLE")]
pub fn multi_draw_elements_instanced_angle(
    ctx: u32,
    mode: u32,
    counts: Option<ArrayBuffer>,
    counts_offset: f64,
    counts_length: f64,
    kind: u32,
    indices: Option<ArrayBuffer>,
    indices_offset: f64,
    indices_length: f64,
    instance_counts: Option<ArrayBuffer>,
    instance_counts_offset: f64,
    instance_counts_length: f64,
    drawcount: i32,
) -> Result<()> {
    let (counts_ptr, counts_len) = bytes(counts, counts_offset, counts_length)?;
    let (indices_ptr, indices_len) = bytes(indices, indices_offset, indices_length)?;
    let (instance_counts_ptr, instance_counts_len) = bytes(
        instance_counts,
        instance_counts_offset,
        instance_counts_length,
    )?;
    unsafe {
        sn_gl_multi_draw_elements_instanced_angle(
            ctx,
            mode,
            counts_ptr,
            counts_len,
            kind,
            indices_ptr,
            indices_len,
            instance_counts_ptr,
            instance_counts_len,
            drawcount,
        )
    };
    Ok(())
}

#[napi(js_name = "multiDrawElementsInstancedBaseVertexBaseInstanceANGLE")]
pub fn multi_draw_elements_instanced_base_vertex_base_instance_angle(
    ctx: u32,
    mode: u32,
    counts: Option<ArrayBuffer>,
    counts_offset: f64,
    counts_length: f64,
    kind: u32,
    indices: Option<ArrayBuffer>,
    indices_offset: f64,
    indices_length: f64,
    instance_counts: Option<ArrayBuffer>,
    instance_counts_offset: f64,
    instance_counts_length: f64,
    base_vertices: Option<ArrayBuffer>,
    base_vertices_offset: f64,
    base_vertices_length: f64,
    base_instances: Option<ArrayBuffer>,
    base_instances_offset: f64,
    base_instances_length: f64,
    draw_count: i32,
) -> Result<()> {
    let (counts_ptr, counts_len) = bytes(counts, counts_offset, counts_length)?;
    let (indices_ptr, indices_len) = bytes(indices, indices_offset, indices_length)?;
    let (instance_counts_ptr, instance_counts_len) = bytes(
        instance_counts,
        instance_counts_offset,
        instance_counts_length,
    )?;
    let (base_vertices_ptr, base_vertices_len) =
        bytes(base_vertices, base_vertices_offset, base_vertices_length)?;
    let (base_instances_ptr, base_instances_len) =
        bytes(base_instances, base_instances_offset, base_instances_length)?;
    unsafe {
        sn_gl_multi_draw_elements_instanced_base_vertex_base_instance_angle(
            ctx,
            mode,
            counts_ptr,
            counts_len,
            kind,
            indices_ptr,
            indices_len,
            instance_counts_ptr,
            instance_counts_len,
            base_vertices_ptr,
            base_vertices_len,
            base_instances_ptr,
            base_instances_len,
            draw_count,
        )
    };
    Ok(())
}

#[napi(js_name = "pauseTransformFeedback")]
pub fn pause_transform_feedback(ctx: u32) -> Result<()> {
    unsafe { sn_gl_pause_transform_feedback(ctx) };
    Ok(())
}

#[napi(js_name = "pixelLocalStorageBarrierANGLE")]
pub fn pixel_local_storage_barrier_angle(ctx: u32) -> Result<()> {
    unsafe { sn_gl_pixel_local_storage_barrier_angle(ctx) };
    Ok(())
}

#[napi(js_name = "pixelStorei")]
pub fn pixel_storei(ctx: u32, pname: u32, param: i32) -> Result<()> {
    unsafe { sn_gl_pixel_storei(ctx, pname, param) };
    Ok(())
}

#[napi(js_name = "polygonModeANGLE")]
pub fn polygon_mode_angle(ctx: u32, face: u32, mode: u32) -> Result<()> {
    unsafe { sn_gl_polygon_mode_angle(ctx, face, mode) };
    Ok(())
}

#[napi(js_name = "polygonOffset")]
pub fn polygon_offset(ctx: u32, factor: f64, units: f64) -> Result<()> {
    unsafe { sn_gl_polygon_offset(ctx, factor as f32, units as f32) };
    Ok(())
}

#[napi(js_name = "polygonOffsetClampEXT")]
pub fn polygon_offset_clamp_ext(ctx: u32, factor: f64, units: f64, clamp: f64) -> Result<()> {
    unsafe { sn_gl_polygon_offset_clamp_ext(ctx, factor as f32, units as f32, clamp as f32) };
    Ok(())
}

#[napi(js_name = "provokingVertexANGLE")]
pub fn provoking_vertex_angle(ctx: u32, provoke_mode: u32) -> Result<()> {
    unsafe { sn_gl_provoking_vertex_angle(ctx, provoke_mode) };
    Ok(())
}

#[napi(js_name = "queryCounterEXT")]
pub fn query_counter_ext(ctx: u32, id: u32, target: u32) -> Result<()> {
    unsafe { sn_gl_query_counter_ext(ctx, id, target) };
    Ok(())
}

#[napi(js_name = "readBuffer")]
pub fn read_buffer(ctx: u32, src: u32) -> Result<()> {
    unsafe { sn_gl_read_buffer(ctx, src) };
    Ok(())
}

#[napi(js_name = "readPixels")]
pub fn read_pixels(
    ctx: u32,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    format: u32,
    kind: u32,
    pixels: Option<ArrayBuffer>,
    pixels_offset: f64,
    pixels_length: f64,
) -> Result<()> {
    let (pixels_ptr, pixels_len) = bytes(pixels, pixels_offset, pixels_length)?;
    unsafe {
        sn_gl_read_pixels(
            ctx, x, y, width, height, format, kind, pixels_ptr, pixels_len,
        )
    };
    Ok(())
}

#[napi(js_name = "renderbufferStorage")]
pub fn renderbuffer_storage(
    ctx: u32,
    target: u32,
    internalformat: u32,
    width: i32,
    height: i32,
) -> Result<()> {
    unsafe { sn_gl_renderbuffer_storage(ctx, target, internalformat, width, height) };
    Ok(())
}

#[napi(js_name = "renderbufferStorageMultisample")]
pub fn renderbuffer_storage_multisample(
    ctx: u32,
    target: u32,
    samples: i32,
    internalformat: u32,
    width: i32,
    height: i32,
) -> Result<()> {
    unsafe {
        sn_gl_renderbuffer_storage_multisample(ctx, target, samples, internalformat, width, height)
    };
    Ok(())
}

#[napi(js_name = "renderbufferStorageMultisampleANGLE")]
pub fn renderbuffer_storage_multisample_angle(
    ctx: u32,
    target: u32,
    samples: i32,
    internalformat: u32,
    width: i32,
    height: i32,
) -> Result<()> {
    unsafe {
        sn_gl_renderbuffer_storage_multisample_angle(
            ctx,
            target,
            samples,
            internalformat,
            width,
            height,
        )
    };
    Ok(())
}

#[napi(js_name = "requestExtensionANGLE")]
pub fn request_extension_angle(ctx: u32, name: String) -> Result<()> {
    let name = std::ffi::CString::new(name).unwrap_or_default();
    unsafe { sn_gl_request_extension_angle(ctx, name.as_ptr()) };
    Ok(())
}

#[napi(js_name = "resumeTransformFeedback")]
pub fn resume_transform_feedback(ctx: u32) -> Result<()> {
    unsafe { sn_gl_resume_transform_feedback(ctx) };
    Ok(())
}

#[napi(js_name = "sampleCoverage")]
pub fn sample_coverage(ctx: u32, value: f64, invert: bool) -> Result<()> {
    unsafe { sn_gl_sample_coverage(ctx, value as f32, u8::from(invert)) };
    Ok(())
}

#[napi(js_name = "samplerParameterf")]
pub fn sampler_parameterf(ctx: u32, sampler: u32, pname: u32, param: f64) -> Result<()> {
    unsafe { sn_gl_sampler_parameterf(ctx, sampler, pname, param as f32) };
    Ok(())
}

#[napi(js_name = "samplerParameterfv")]
pub fn sampler_parameterfv(
    ctx: u32,
    sampler: u32,
    pname: u32,
    param: Option<ArrayBuffer>,
    param_offset: f64,
    param_length: f64,
) -> Result<()> {
    let (param_ptr, param_len) = bytes(param, param_offset, param_length)?;
    unsafe { sn_gl_sampler_parameterfv(ctx, sampler, pname, param_ptr, param_len) };
    Ok(())
}

#[napi(js_name = "samplerParameteri")]
pub fn sampler_parameteri(ctx: u32, sampler: u32, pname: u32, param: i32) -> Result<()> {
    unsafe { sn_gl_sampler_parameteri(ctx, sampler, pname, param) };
    Ok(())
}

#[napi(js_name = "samplerParameteriv")]
pub fn sampler_parameteriv(
    ctx: u32,
    sampler: u32,
    pname: u32,
    param: Option<ArrayBuffer>,
    param_offset: f64,
    param_length: f64,
) -> Result<()> {
    let (param_ptr, param_len) = bytes(param, param_offset, param_length)?;
    unsafe { sn_gl_sampler_parameteriv(ctx, sampler, pname, param_ptr, param_len) };
    Ok(())
}

#[napi(js_name = "scissor")]
pub fn scissor(ctx: u32, x: i32, y: i32, width: i32, height: i32) -> Result<()> {
    unsafe { sn_gl_scissor(ctx, x, y, width, height) };
    Ok(())
}

#[napi(js_name = "stencilFunc")]
pub fn stencil_func(ctx: u32, func: u32, reference: i32, mask: u32) -> Result<()> {
    unsafe { sn_gl_stencil_func(ctx, func, reference, mask) };
    Ok(())
}

#[napi(js_name = "stencilFuncSeparate")]
pub fn stencil_func_separate(
    ctx: u32,
    face: u32,
    func: u32,
    reference: i32,
    mask: u32,
) -> Result<()> {
    unsafe { sn_gl_stencil_func_separate(ctx, face, func, reference, mask) };
    Ok(())
}

#[napi(js_name = "stencilMask")]
pub fn stencil_mask(ctx: u32, mask: u32) -> Result<()> {
    unsafe { sn_gl_stencil_mask(ctx, mask) };
    Ok(())
}

#[napi(js_name = "stencilMaskSeparate")]
pub fn stencil_mask_separate(ctx: u32, face: u32, mask: u32) -> Result<()> {
    unsafe { sn_gl_stencil_mask_separate(ctx, face, mask) };
    Ok(())
}

#[napi(js_name = "stencilOp")]
pub fn stencil_op(ctx: u32, fail: u32, zfail: u32, zpass: u32) -> Result<()> {
    unsafe { sn_gl_stencil_op(ctx, fail, zfail, zpass) };
    Ok(())
}

#[napi(js_name = "stencilOpSeparate")]
pub fn stencil_op_separate(
    ctx: u32,
    face: u32,
    sfail: u32,
    dpfail: u32,
    dppass: u32,
) -> Result<()> {
    unsafe { sn_gl_stencil_op_separate(ctx, face, sfail, dpfail, dppass) };
    Ok(())
}

#[napi(js_name = "texImage2D")]
pub fn tex_image_2d(
    ctx: u32,
    target: u32,
    level: i32,
    internalformat: i32,
    width: i32,
    height: i32,
    border: i32,
    format: u32,
    kind: u32,
    pixels: Option<ArrayBuffer>,
    pixels_offset: f64,
    pixels_length: f64,
) -> Result<()> {
    let (pixels_ptr, pixels_len) = bytes(pixels, pixels_offset, pixels_length)?;
    unsafe {
        sn_gl_tex_image_2d(
            ctx,
            target,
            level,
            internalformat,
            width,
            height,
            border,
            format,
            kind,
            pixels_ptr,
            pixels_len,
        )
    };
    Ok(())
}

#[napi(js_name = "texImage3D")]
pub fn tex_image_3d(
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
    pixels: Option<ArrayBuffer>,
    pixels_offset: f64,
    pixels_length: f64,
) -> Result<()> {
    let (pixels_ptr, pixels_len) = bytes(pixels, pixels_offset, pixels_length)?;
    unsafe {
        sn_gl_tex_image_3d(
            ctx,
            target,
            level,
            internalformat,
            width,
            height,
            depth,
            border,
            format,
            kind,
            pixels_ptr,
            pixels_len,
        )
    };
    Ok(())
}

#[napi(js_name = "texParameterf")]
pub fn tex_parameterf(ctx: u32, target: u32, pname: u32, param: f64) -> Result<()> {
    unsafe { sn_gl_tex_parameterf(ctx, target, pname, param as f32) };
    Ok(())
}

#[napi(js_name = "texParameterfv")]
pub fn tex_parameterfv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_tex_parameterfv(ctx, target, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "texParameteri")]
pub fn tex_parameteri(ctx: u32, target: u32, pname: u32, param: i32) -> Result<()> {
    unsafe { sn_gl_tex_parameteri(ctx, target, pname, param) };
    Ok(())
}

#[napi(js_name = "texParameteriv")]
pub fn tex_parameteriv(
    ctx: u32,
    target: u32,
    pname: u32,
    params: Option<ArrayBuffer>,
    params_offset: f64,
    params_length: f64,
) -> Result<()> {
    let (params_ptr, params_len) = bytes(params, params_offset, params_length)?;
    unsafe { sn_gl_tex_parameteriv(ctx, target, pname, params_ptr, params_len) };
    Ok(())
}

#[napi(js_name = "texStorage2D")]
pub fn tex_storage_2d(
    ctx: u32,
    target: u32,
    levels: i32,
    internalformat: u32,
    width: i32,
    height: i32,
) -> Result<()> {
    unsafe { sn_gl_tex_storage_2d(ctx, target, levels, internalformat, width, height) };
    Ok(())
}

#[napi(js_name = "texStorage3D")]
pub fn tex_storage_3d(
    ctx: u32,
    target: u32,
    levels: i32,
    internalformat: u32,
    width: i32,
    height: i32,
    depth: i32,
) -> Result<()> {
    unsafe { sn_gl_tex_storage_3d(ctx, target, levels, internalformat, width, height, depth) };
    Ok(())
}

#[napi(js_name = "texSubImage2D")]
pub fn tex_sub_image_2d(
    ctx: u32,
    target: u32,
    level: i32,
    xoffset: i32,
    yoffset: i32,
    width: i32,
    height: i32,
    format: u32,
    kind: u32,
    pixels: Option<ArrayBuffer>,
    pixels_offset: f64,
    pixels_length: f64,
) -> Result<()> {
    let (pixels_ptr, pixels_len) = bytes(pixels, pixels_offset, pixels_length)?;
    unsafe {
        sn_gl_tex_sub_image_2d(
            ctx, target, level, xoffset, yoffset, width, height, format, kind, pixels_ptr,
            pixels_len,
        )
    };
    Ok(())
}

#[napi(js_name = "texSubImage3D")]
pub fn tex_sub_image_3d(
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
    pixels: Option<ArrayBuffer>,
    pixels_offset: f64,
    pixels_length: f64,
) -> Result<()> {
    let (pixels_ptr, pixels_len) = bytes(pixels, pixels_offset, pixels_length)?;
    unsafe {
        sn_gl_tex_sub_image_3d(
            ctx, target, level, xoffset, yoffset, zoffset, width, height, depth, format, kind,
            pixels_ptr, pixels_len,
        )
    };
    Ok(())
}

#[napi(js_name = "transformFeedbackVaryings")]
pub fn transform_feedback_varyings(
    ctx: u32,
    program: u32,
    count: i32,
    varyings: String,
    buffer_mode: u32,
) -> Result<()> {
    let varyings = strings(varyings);
    unsafe {
        sn_gl_transform_feedback_varyings(
            ctx,
            program,
            count,
            varyings.as_ptr().cast(),
            varyings.len(),
            buffer_mode,
        )
    };
    Ok(())
}

#[napi(js_name = "uniform1f")]
pub fn uniform_1f(ctx: u32, location: i32, v_0: f64) -> Result<()> {
    unsafe { sn_gl_uniform_1f(ctx, location, v_0 as f32) };
    Ok(())
}

#[napi(js_name = "uniform1fv")]
pub fn uniform_1fv(
    ctx: u32,
    location: i32,
    count: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_uniform_1fv(ctx, location, count, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "uniform1i")]
pub fn uniform_1i(ctx: u32, location: i32, v_0: i32) -> Result<()> {
    unsafe { sn_gl_uniform_1i(ctx, location, v_0) };
    Ok(())
}

#[napi(js_name = "uniform1iv")]
pub fn uniform_1iv(
    ctx: u32,
    location: i32,
    count: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_uniform_1iv(ctx, location, count, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "uniform1ui")]
pub fn uniform_1ui(ctx: u32, location: i32, v_0: u32) -> Result<()> {
    unsafe { sn_gl_uniform_1ui(ctx, location, v_0) };
    Ok(())
}

#[napi(js_name = "uniform1uiv")]
pub fn uniform_1uiv(
    ctx: u32,
    location: i32,
    count: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_uniform_1uiv(ctx, location, count, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "uniform2f")]
pub fn uniform_2f(ctx: u32, location: i32, v_0: f64, v_1: f64) -> Result<()> {
    unsafe { sn_gl_uniform_2f(ctx, location, v_0 as f32, v_1 as f32) };
    Ok(())
}

#[napi(js_name = "uniform2fv")]
pub fn uniform_2fv(
    ctx: u32,
    location: i32,
    count: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_uniform_2fv(ctx, location, count, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "uniform2i")]
pub fn uniform_2i(ctx: u32, location: i32, v_0: i32, v_1: i32) -> Result<()> {
    unsafe { sn_gl_uniform_2i(ctx, location, v_0, v_1) };
    Ok(())
}

#[napi(js_name = "uniform2iv")]
pub fn uniform_2iv(
    ctx: u32,
    location: i32,
    count: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_uniform_2iv(ctx, location, count, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "uniform2ui")]
pub fn uniform_2ui(ctx: u32, location: i32, v_0: u32, v_1: u32) -> Result<()> {
    unsafe { sn_gl_uniform_2ui(ctx, location, v_0, v_1) };
    Ok(())
}

#[napi(js_name = "uniform2uiv")]
pub fn uniform_2uiv(
    ctx: u32,
    location: i32,
    count: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_uniform_2uiv(ctx, location, count, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "uniform3f")]
pub fn uniform_3f(ctx: u32, location: i32, v_0: f64, v_1: f64, v_2: f64) -> Result<()> {
    unsafe { sn_gl_uniform_3f(ctx, location, v_0 as f32, v_1 as f32, v_2 as f32) };
    Ok(())
}

#[napi(js_name = "uniform3fv")]
pub fn uniform_3fv(
    ctx: u32,
    location: i32,
    count: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_uniform_3fv(ctx, location, count, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "uniform3i")]
pub fn uniform_3i(ctx: u32, location: i32, v_0: i32, v_1: i32, v_2: i32) -> Result<()> {
    unsafe { sn_gl_uniform_3i(ctx, location, v_0, v_1, v_2) };
    Ok(())
}

#[napi(js_name = "uniform3iv")]
pub fn uniform_3iv(
    ctx: u32,
    location: i32,
    count: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_uniform_3iv(ctx, location, count, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "uniform3ui")]
pub fn uniform_3ui(ctx: u32, location: i32, v_0: u32, v_1: u32, v_2: u32) -> Result<()> {
    unsafe { sn_gl_uniform_3ui(ctx, location, v_0, v_1, v_2) };
    Ok(())
}

#[napi(js_name = "uniform3uiv")]
pub fn uniform_3uiv(
    ctx: u32,
    location: i32,
    count: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_uniform_3uiv(ctx, location, count, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "uniform4f")]
pub fn uniform_4f(ctx: u32, location: i32, v_0: f64, v_1: f64, v_2: f64, v_3: f64) -> Result<()> {
    unsafe {
        sn_gl_uniform_4f(
            ctx, location, v_0 as f32, v_1 as f32, v_2 as f32, v_3 as f32,
        )
    };
    Ok(())
}

#[napi(js_name = "uniform4fv")]
pub fn uniform_4fv(
    ctx: u32,
    location: i32,
    count: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_uniform_4fv(ctx, location, count, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "uniform4i")]
pub fn uniform_4i(ctx: u32, location: i32, v_0: i32, v_1: i32, v_2: i32, v_3: i32) -> Result<()> {
    unsafe { sn_gl_uniform_4i(ctx, location, v_0, v_1, v_2, v_3) };
    Ok(())
}

#[napi(js_name = "uniform4iv")]
pub fn uniform_4iv(
    ctx: u32,
    location: i32,
    count: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_uniform_4iv(ctx, location, count, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "uniform4ui")]
pub fn uniform_4ui(ctx: u32, location: i32, v_0: u32, v_1: u32, v_2: u32, v_3: u32) -> Result<()> {
    unsafe { sn_gl_uniform_4ui(ctx, location, v_0, v_1, v_2, v_3) };
    Ok(())
}

#[napi(js_name = "uniform4uiv")]
pub fn uniform_4uiv(
    ctx: u32,
    location: i32,
    count: i32,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe { sn_gl_uniform_4uiv(ctx, location, count, value_ptr, value_len) };
    Ok(())
}

#[napi(js_name = "uniformBlockBinding")]
pub fn uniform_block_binding(
    ctx: u32,
    program: u32,
    uniform_block_index: u32,
    uniform_block_binding: u32,
) -> Result<()> {
    unsafe {
        sn_gl_uniform_block_binding(ctx, program, uniform_block_index, uniform_block_binding)
    };
    Ok(())
}

#[napi(js_name = "uniformMatrix2fv")]
pub fn uniform_matrix_2fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: bool,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe {
        sn_gl_uniform_matrix_2fv(
            ctx,
            location,
            count,
            u8::from(transpose),
            value_ptr,
            value_len,
        )
    };
    Ok(())
}

#[napi(js_name = "uniformMatrix2x3fv")]
pub fn uniform_matrix_2x_3fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: bool,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe {
        sn_gl_uniform_matrix_2x_3fv(
            ctx,
            location,
            count,
            u8::from(transpose),
            value_ptr,
            value_len,
        )
    };
    Ok(())
}

#[napi(js_name = "uniformMatrix2x4fv")]
pub fn uniform_matrix_2x_4fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: bool,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe {
        sn_gl_uniform_matrix_2x_4fv(
            ctx,
            location,
            count,
            u8::from(transpose),
            value_ptr,
            value_len,
        )
    };
    Ok(())
}

#[napi(js_name = "uniformMatrix3fv")]
pub fn uniform_matrix_3fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: bool,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe {
        sn_gl_uniform_matrix_3fv(
            ctx,
            location,
            count,
            u8::from(transpose),
            value_ptr,
            value_len,
        )
    };
    Ok(())
}

#[napi(js_name = "uniformMatrix3x2fv")]
pub fn uniform_matrix_3x_2fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: bool,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe {
        sn_gl_uniform_matrix_3x_2fv(
            ctx,
            location,
            count,
            u8::from(transpose),
            value_ptr,
            value_len,
        )
    };
    Ok(())
}

#[napi(js_name = "uniformMatrix3x4fv")]
pub fn uniform_matrix_3x_4fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: bool,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe {
        sn_gl_uniform_matrix_3x_4fv(
            ctx,
            location,
            count,
            u8::from(transpose),
            value_ptr,
            value_len,
        )
    };
    Ok(())
}

#[napi(js_name = "uniformMatrix4fv")]
pub fn uniform_matrix_4fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: bool,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe {
        sn_gl_uniform_matrix_4fv(
            ctx,
            location,
            count,
            u8::from(transpose),
            value_ptr,
            value_len,
        )
    };
    Ok(())
}

#[napi(js_name = "uniformMatrix4x2fv")]
pub fn uniform_matrix_4x_2fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: bool,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe {
        sn_gl_uniform_matrix_4x_2fv(
            ctx,
            location,
            count,
            u8::from(transpose),
            value_ptr,
            value_len,
        )
    };
    Ok(())
}

#[napi(js_name = "uniformMatrix4x3fv")]
pub fn uniform_matrix_4x_3fv(
    ctx: u32,
    location: i32,
    count: i32,
    transpose: bool,
    value: Option<ArrayBuffer>,
    value_offset: f64,
    value_length: f64,
) -> Result<()> {
    let (value_ptr, value_len) = bytes(value, value_offset, value_length)?;
    unsafe {
        sn_gl_uniform_matrix_4x_3fv(
            ctx,
            location,
            count,
            u8::from(transpose),
            value_ptr,
            value_len,
        )
    };
    Ok(())
}

#[napi(js_name = "useProgram")]
pub fn use_program(ctx: u32, program: u32) -> Result<()> {
    unsafe { sn_gl_use_program(ctx, program) };
    Ok(())
}

#[napi(js_name = "validateProgram")]
pub fn validate_program(ctx: u32, program: u32) -> Result<()> {
    unsafe { sn_gl_validate_program(ctx, program) };
    Ok(())
}

#[napi(js_name = "vertexAttrib1f")]
pub fn vertex_attrib_1f(ctx: u32, index: u32, x: f64) -> Result<()> {
    unsafe { sn_gl_vertex_attrib_1f(ctx, index, x as f32) };
    Ok(())
}

#[napi(js_name = "vertexAttrib1fv")]
pub fn vertex_attrib_1fv(
    ctx: u32,
    index: u32,
    v: Option<ArrayBuffer>,
    v_offset: f64,
    v_length: f64,
) -> Result<()> {
    let (v_ptr, v_len) = bytes(v, v_offset, v_length)?;
    unsafe { sn_gl_vertex_attrib_1fv(ctx, index, v_ptr, v_len) };
    Ok(())
}

#[napi(js_name = "vertexAttrib2f")]
pub fn vertex_attrib_2f(ctx: u32, index: u32, x: f64, y: f64) -> Result<()> {
    unsafe { sn_gl_vertex_attrib_2f(ctx, index, x as f32, y as f32) };
    Ok(())
}

#[napi(js_name = "vertexAttrib2fv")]
pub fn vertex_attrib_2fv(
    ctx: u32,
    index: u32,
    v: Option<ArrayBuffer>,
    v_offset: f64,
    v_length: f64,
) -> Result<()> {
    let (v_ptr, v_len) = bytes(v, v_offset, v_length)?;
    unsafe { sn_gl_vertex_attrib_2fv(ctx, index, v_ptr, v_len) };
    Ok(())
}

#[napi(js_name = "vertexAttrib3f")]
pub fn vertex_attrib_3f(ctx: u32, index: u32, x: f64, y: f64, z: f64) -> Result<()> {
    unsafe { sn_gl_vertex_attrib_3f(ctx, index, x as f32, y as f32, z as f32) };
    Ok(())
}

#[napi(js_name = "vertexAttrib3fv")]
pub fn vertex_attrib_3fv(
    ctx: u32,
    index: u32,
    v: Option<ArrayBuffer>,
    v_offset: f64,
    v_length: f64,
) -> Result<()> {
    let (v_ptr, v_len) = bytes(v, v_offset, v_length)?;
    unsafe { sn_gl_vertex_attrib_3fv(ctx, index, v_ptr, v_len) };
    Ok(())
}

#[napi(js_name = "vertexAttrib4f")]
pub fn vertex_attrib_4f(ctx: u32, index: u32, x: f64, y: f64, z: f64, w: f64) -> Result<()> {
    unsafe { sn_gl_vertex_attrib_4f(ctx, index, x as f32, y as f32, z as f32, w as f32) };
    Ok(())
}

#[napi(js_name = "vertexAttrib4fv")]
pub fn vertex_attrib_4fv(
    ctx: u32,
    index: u32,
    v: Option<ArrayBuffer>,
    v_offset: f64,
    v_length: f64,
) -> Result<()> {
    let (v_ptr, v_len) = bytes(v, v_offset, v_length)?;
    unsafe { sn_gl_vertex_attrib_4fv(ctx, index, v_ptr, v_len) };
    Ok(())
}

#[napi(js_name = "vertexAttribDivisor")]
pub fn vertex_attrib_divisor(ctx: u32, index: u32, divisor: u32) -> Result<()> {
    unsafe { sn_gl_vertex_attrib_divisor(ctx, index, divisor) };
    Ok(())
}

#[napi(js_name = "vertexAttribDivisorANGLE")]
pub fn vertex_attrib_divisor_angle(ctx: u32, index: u32, divisor: u32) -> Result<()> {
    unsafe { sn_gl_vertex_attrib_divisor_angle(ctx, index, divisor) };
    Ok(())
}

#[napi(js_name = "vertexAttribI4i")]
pub fn vertex_attrib_i_4i(ctx: u32, index: u32, x: i32, y: i32, z: i32, w: i32) -> Result<()> {
    unsafe { sn_gl_vertex_attrib_i_4i(ctx, index, x, y, z, w) };
    Ok(())
}

#[napi(js_name = "vertexAttribI4iv")]
pub fn vertex_attrib_i_4iv(
    ctx: u32,
    index: u32,
    v: Option<ArrayBuffer>,
    v_offset: f64,
    v_length: f64,
) -> Result<()> {
    let (v_ptr, v_len) = bytes(v, v_offset, v_length)?;
    unsafe { sn_gl_vertex_attrib_i_4iv(ctx, index, v_ptr, v_len) };
    Ok(())
}

#[napi(js_name = "vertexAttribI4ui")]
pub fn vertex_attrib_i_4ui(ctx: u32, index: u32, x: u32, y: u32, z: u32, w: u32) -> Result<()> {
    unsafe { sn_gl_vertex_attrib_i_4ui(ctx, index, x, y, z, w) };
    Ok(())
}

#[napi(js_name = "vertexAttribI4uiv")]
pub fn vertex_attrib_i_4uiv(
    ctx: u32,
    index: u32,
    v: Option<ArrayBuffer>,
    v_offset: f64,
    v_length: f64,
) -> Result<()> {
    let (v_ptr, v_len) = bytes(v, v_offset, v_length)?;
    unsafe { sn_gl_vertex_attrib_i_4uiv(ctx, index, v_ptr, v_len) };
    Ok(())
}

#[napi(js_name = "vertexAttribIPointer")]
pub fn vertex_attrib_i_pointer(
    ctx: u32,
    index: u32,
    size: i32,
    kind: u32,
    stride: i32,
    pointer: Option<ArrayBuffer>,
    pointer_offset: f64,
    pointer_length: f64,
) -> Result<()> {
    let (pointer_ptr, pointer_len) = bytes(pointer, pointer_offset, pointer_length)?;
    unsafe {
        sn_gl_vertex_attrib_i_pointer(ctx, index, size, kind, stride, pointer_ptr, pointer_len)
    };
    Ok(())
}

#[napi(js_name = "vertexAttribPointer")]
pub fn vertex_attrib_pointer(
    ctx: u32,
    index: u32,
    size: i32,
    kind: u32,
    normalized: bool,
    stride: i32,
    pointer: Option<ArrayBuffer>,
    pointer_offset: f64,
    pointer_length: f64,
) -> Result<()> {
    let (pointer_ptr, pointer_len) = bytes(pointer, pointer_offset, pointer_length)?;
    unsafe {
        sn_gl_vertex_attrib_pointer(
            ctx,
            index,
            size,
            kind,
            u8::from(normalized),
            stride,
            pointer_ptr,
            pointer_len,
        )
    };
    Ok(())
}

#[napi(js_name = "viewport")]
pub fn viewport(ctx: u32, x: i32, y: i32, width: i32, height: i32) -> Result<()> {
    unsafe { sn_gl_viewport(ctx, x, y, width, height) };
    Ok(())
}

#[napi(js_name = "waitSync")]
pub fn wait_sync(ctx: u32, sync: u32, flags: u32, timeout: f64) -> Result<()> {
    unsafe { sn_gl_wait_sync(ctx, sync, flags, timeout as u64) };
    Ok(())
}
