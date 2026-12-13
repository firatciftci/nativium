#[cfg(any(target_os = "ios", target_os = "android"))]
mod abi;
mod ffi;
mod ops;
mod present;
mod wire;

use core::cell::RefCell;
use core::ffi::c_void;
use std::sync::OnceLock;

use ffi::*;
pub use ops::call;
pub use present::set_window;
use wire::Writer;

macro_rules! procs {
    ($($(#[$meta:meta])* $field:ident: $kind:ident = $name:literal,)*) => {
        pub(crate) struct Procs {
            $($(#[$meta])* pub $field: $kind,)*
        }

        impl Procs {
            unsafe fn load(get: WGPUProcGetProcAddress) -> Option<Procs> {
                let get = get?;
                Some(Procs {
                    $($(#[$meta])* $field: unsafe {
                        core::mem::transmute::<WGPUProc, $kind>(get(view($name)))
                    },)*
                })
            }
        }
    };
}

procs! {
    create_instance: WGPUProcCreateInstance = "wgpuCreateInstance",
    instance_process_events: WGPUProcInstanceProcessEvents = "wgpuInstanceProcessEvents",
    instance_release: WGPUProcInstanceRelease = "wgpuInstanceRelease",
    instance_request_adapter: WGPUProcInstanceRequestAdapter = "wgpuInstanceRequestAdapter",
    instance_wait_any: WGPUProcInstanceWaitAny = "wgpuInstanceWaitAny",
    instance_get_wgsl_language_features: WGPUProcInstanceGetWGSLLanguageFeatures = "wgpuInstanceGetWGSLLanguageFeatures",
    adapter_get_info: WGPUProcAdapterGetInfo = "wgpuAdapterGetInfo",
    adapter_get_limits: WGPUProcAdapterGetLimits = "wgpuAdapterGetLimits",
    adapter_get_features: WGPUProcAdapterGetFeatures = "wgpuAdapterGetFeatures",
    adapter_request_device: WGPUProcAdapterRequestDevice = "wgpuAdapterRequestDevice",
    adapter_info_free_members: WGPUProcAdapterInfoFreeMembers = "wgpuAdapterInfoFreeMembers",
    supported_features_free_members: WGPUProcSupportedFeaturesFreeMembers = "wgpuSupportedFeaturesFreeMembers",
    supported_wgsl_language_features_free_members: WGPUProcSupportedWGSLLanguageFeaturesFreeMembers = "wgpuSupportedWGSLLanguageFeaturesFreeMembers",
    device_get_limits: WGPUProcDeviceGetLimits = "wgpuDeviceGetLimits",
    device_get_features: WGPUProcDeviceGetFeatures = "wgpuDeviceGetFeatures",
    device_get_queue: WGPUProcDeviceGetQueue = "wgpuDeviceGetQueue",
    device_destroy: WGPUProcDeviceDestroy = "wgpuDeviceDestroy",
    device_create_buffer: WGPUProcDeviceCreateBuffer = "wgpuDeviceCreateBuffer",
    device_create_texture: WGPUProcDeviceCreateTexture = "wgpuDeviceCreateTexture",
    device_create_sampler: WGPUProcDeviceCreateSampler = "wgpuDeviceCreateSampler",
    device_create_bind_group_layout: WGPUProcDeviceCreateBindGroupLayout = "wgpuDeviceCreateBindGroupLayout",
    device_create_pipeline_layout: WGPUProcDeviceCreatePipelineLayout = "wgpuDeviceCreatePipelineLayout",
    device_create_bind_group: WGPUProcDeviceCreateBindGroup = "wgpuDeviceCreateBindGroup",
    device_create_shader_module: WGPUProcDeviceCreateShaderModule = "wgpuDeviceCreateShaderModule",
    device_create_compute_pipeline: WGPUProcDeviceCreateComputePipeline = "wgpuDeviceCreateComputePipeline",
    device_create_compute_pipeline_async: WGPUProcDeviceCreateComputePipelineAsync = "wgpuDeviceCreateComputePipelineAsync",
    device_create_render_pipeline: WGPUProcDeviceCreateRenderPipeline = "wgpuDeviceCreateRenderPipeline",
    device_create_render_pipeline_async: WGPUProcDeviceCreateRenderPipelineAsync = "wgpuDeviceCreateRenderPipelineAsync",
    device_create_command_encoder: WGPUProcDeviceCreateCommandEncoder = "wgpuDeviceCreateCommandEncoder",
    device_create_render_bundle_encoder: WGPUProcDeviceCreateRenderBundleEncoder = "wgpuDeviceCreateRenderBundleEncoder",
    device_create_query_set: WGPUProcDeviceCreateQuerySet = "wgpuDeviceCreateQuerySet",
    device_push_error_scope: WGPUProcDevicePushErrorScope = "wgpuDevicePushErrorScope",
    device_pop_error_scope: WGPUProcDevicePopErrorScope = "wgpuDevicePopErrorScope",
    device_inject_error: WGPUProcDeviceInjectError = "wgpuDeviceInjectError",
    buffer_map_async: WGPUProcBufferMapAsync = "wgpuBufferMapAsync",
    buffer_read_mapped_range: WGPUProcBufferReadMappedRange = "wgpuBufferReadMappedRange",
    buffer_write_mapped_range: WGPUProcBufferWriteMappedRange = "wgpuBufferWriteMappedRange",
    buffer_unmap: WGPUProcBufferUnmap = "wgpuBufferUnmap",
    buffer_destroy: WGPUProcBufferDestroy = "wgpuBufferDestroy",
    texture_create_view: WGPUProcTextureCreateView = "wgpuTextureCreateView",
    texture_destroy: WGPUProcTextureDestroy = "wgpuTextureDestroy",
    query_set_destroy: WGPUProcQuerySetDestroy = "wgpuQuerySetDestroy",
    shader_module_get_compilation_info: WGPUProcShaderModuleGetCompilationInfo = "wgpuShaderModuleGetCompilationInfo",
    compute_pipeline_get_bind_group_layout: WGPUProcComputePipelineGetBindGroupLayout = "wgpuComputePipelineGetBindGroupLayout",
    render_pipeline_get_bind_group_layout: WGPUProcRenderPipelineGetBindGroupLayout = "wgpuRenderPipelineGetBindGroupLayout",
    command_encoder_begin_compute_pass: WGPUProcCommandEncoderBeginComputePass = "wgpuCommandEncoderBeginComputePass",
    command_encoder_begin_render_pass: WGPUProcCommandEncoderBeginRenderPass = "wgpuCommandEncoderBeginRenderPass",
    command_encoder_clear_buffer: WGPUProcCommandEncoderClearBuffer = "wgpuCommandEncoderClearBuffer",
    command_encoder_copy_buffer_to_buffer: WGPUProcCommandEncoderCopyBufferToBuffer = "wgpuCommandEncoderCopyBufferToBuffer",
    command_encoder_copy_buffer_to_texture: WGPUProcCommandEncoderCopyBufferToTexture = "wgpuCommandEncoderCopyBufferToTexture",
    command_encoder_copy_texture_to_buffer: WGPUProcCommandEncoderCopyTextureToBuffer = "wgpuCommandEncoderCopyTextureToBuffer",
    command_encoder_copy_texture_to_texture: WGPUProcCommandEncoderCopyTextureToTexture = "wgpuCommandEncoderCopyTextureToTexture",
    command_encoder_finish: WGPUProcCommandEncoderFinish = "wgpuCommandEncoderFinish",
    command_encoder_insert_debug_marker: WGPUProcCommandEncoderInsertDebugMarker = "wgpuCommandEncoderInsertDebugMarker",
    command_encoder_pop_debug_group: WGPUProcCommandEncoderPopDebugGroup = "wgpuCommandEncoderPopDebugGroup",
    command_encoder_push_debug_group: WGPUProcCommandEncoderPushDebugGroup = "wgpuCommandEncoderPushDebugGroup",
    command_encoder_resolve_query_set: WGPUProcCommandEncoderResolveQuerySet = "wgpuCommandEncoderResolveQuerySet",
    compute_pass_encoder_dispatch_workgroups: WGPUProcComputePassEncoderDispatchWorkgroups = "wgpuComputePassEncoderDispatchWorkgroups",
    compute_pass_encoder_dispatch_workgroups_indirect: WGPUProcComputePassEncoderDispatchWorkgroupsIndirect = "wgpuComputePassEncoderDispatchWorkgroupsIndirect",
    compute_pass_encoder_end: WGPUProcComputePassEncoderEnd = "wgpuComputePassEncoderEnd",
    compute_pass_encoder_insert_debug_marker: WGPUProcComputePassEncoderInsertDebugMarker = "wgpuComputePassEncoderInsertDebugMarker",
    compute_pass_encoder_pop_debug_group: WGPUProcComputePassEncoderPopDebugGroup = "wgpuComputePassEncoderPopDebugGroup",
    compute_pass_encoder_push_debug_group: WGPUProcComputePassEncoderPushDebugGroup = "wgpuComputePassEncoderPushDebugGroup",
    compute_pass_encoder_set_bind_group: WGPUProcComputePassEncoderSetBindGroup = "wgpuComputePassEncoderSetBindGroup",
    compute_pass_encoder_set_pipeline: WGPUProcComputePassEncoderSetPipeline = "wgpuComputePassEncoderSetPipeline",
    render_pass_encoder_begin_occlusion_query: WGPUProcRenderPassEncoderBeginOcclusionQuery = "wgpuRenderPassEncoderBeginOcclusionQuery",
    render_pass_encoder_draw: WGPUProcRenderPassEncoderDraw = "wgpuRenderPassEncoderDraw",
    render_pass_encoder_draw_indexed: WGPUProcRenderPassEncoderDrawIndexed = "wgpuRenderPassEncoderDrawIndexed",
    render_pass_encoder_draw_indexed_indirect: WGPUProcRenderPassEncoderDrawIndexedIndirect = "wgpuRenderPassEncoderDrawIndexedIndirect",
    render_pass_encoder_draw_indirect: WGPUProcRenderPassEncoderDrawIndirect = "wgpuRenderPassEncoderDrawIndirect",
    render_pass_encoder_end: WGPUProcRenderPassEncoderEnd = "wgpuRenderPassEncoderEnd",
    render_pass_encoder_end_occlusion_query: WGPUProcRenderPassEncoderEndOcclusionQuery = "wgpuRenderPassEncoderEndOcclusionQuery",
    render_pass_encoder_execute_bundles: WGPUProcRenderPassEncoderExecuteBundles = "wgpuRenderPassEncoderExecuteBundles",
    render_pass_encoder_insert_debug_marker: WGPUProcRenderPassEncoderInsertDebugMarker = "wgpuRenderPassEncoderInsertDebugMarker",
    render_pass_encoder_pop_debug_group: WGPUProcRenderPassEncoderPopDebugGroup = "wgpuRenderPassEncoderPopDebugGroup",
    render_pass_encoder_push_debug_group: WGPUProcRenderPassEncoderPushDebugGroup = "wgpuRenderPassEncoderPushDebugGroup",
    render_pass_encoder_set_bind_group: WGPUProcRenderPassEncoderSetBindGroup = "wgpuRenderPassEncoderSetBindGroup",
    render_pass_encoder_set_blend_constant: WGPUProcRenderPassEncoderSetBlendConstant = "wgpuRenderPassEncoderSetBlendConstant",
    render_pass_encoder_set_index_buffer: WGPUProcRenderPassEncoderSetIndexBuffer = "wgpuRenderPassEncoderSetIndexBuffer",
    render_pass_encoder_set_pipeline: WGPUProcRenderPassEncoderSetPipeline = "wgpuRenderPassEncoderSetPipeline",
    render_pass_encoder_set_scissor_rect: WGPUProcRenderPassEncoderSetScissorRect = "wgpuRenderPassEncoderSetScissorRect",
    render_pass_encoder_set_stencil_reference: WGPUProcRenderPassEncoderSetStencilReference = "wgpuRenderPassEncoderSetStencilReference",
    render_pass_encoder_set_vertex_buffer: WGPUProcRenderPassEncoderSetVertexBuffer = "wgpuRenderPassEncoderSetVertexBuffer",
    render_pass_encoder_set_viewport: WGPUProcRenderPassEncoderSetViewport = "wgpuRenderPassEncoderSetViewport",
    render_bundle_encoder_draw: WGPUProcRenderBundleEncoderDraw = "wgpuRenderBundleEncoderDraw",
    render_bundle_encoder_draw_indexed: WGPUProcRenderBundleEncoderDrawIndexed = "wgpuRenderBundleEncoderDrawIndexed",
    render_bundle_encoder_draw_indexed_indirect: WGPUProcRenderBundleEncoderDrawIndexedIndirect = "wgpuRenderBundleEncoderDrawIndexedIndirect",
    render_bundle_encoder_draw_indirect: WGPUProcRenderBundleEncoderDrawIndirect = "wgpuRenderBundleEncoderDrawIndirect",
    render_bundle_encoder_finish: WGPUProcRenderBundleEncoderFinish = "wgpuRenderBundleEncoderFinish",
    render_bundle_encoder_insert_debug_marker: WGPUProcRenderBundleEncoderInsertDebugMarker = "wgpuRenderBundleEncoderInsertDebugMarker",
    render_bundle_encoder_pop_debug_group: WGPUProcRenderBundleEncoderPopDebugGroup = "wgpuRenderBundleEncoderPopDebugGroup",
    render_bundle_encoder_push_debug_group: WGPUProcRenderBundleEncoderPushDebugGroup = "wgpuRenderBundleEncoderPushDebugGroup",
    render_bundle_encoder_set_bind_group: WGPUProcRenderBundleEncoderSetBindGroup = "wgpuRenderBundleEncoderSetBindGroup",
    render_bundle_encoder_set_index_buffer: WGPUProcRenderBundleEncoderSetIndexBuffer = "wgpuRenderBundleEncoderSetIndexBuffer",
    render_bundle_encoder_set_pipeline: WGPUProcRenderBundleEncoderSetPipeline = "wgpuRenderBundleEncoderSetPipeline",
    render_bundle_encoder_set_vertex_buffer: WGPUProcRenderBundleEncoderSetVertexBuffer = "wgpuRenderBundleEncoderSetVertexBuffer",
    queue_submit: WGPUProcQueueSubmit = "wgpuQueueSubmit",
    queue_write_buffer: WGPUProcQueueWriteBuffer = "wgpuQueueWriteBuffer",
    queue_write_texture: WGPUProcQueueWriteTexture = "wgpuQueueWriteTexture",
    adapter_has_feature: WGPUProcAdapterHasFeature = "wgpuAdapterHasFeature",
    device_validate_texture_descriptor: WGPUProcDeviceValidateTextureDescriptor =
        "wgpuDeviceValidateTextureDescriptor",
    device_create_external_texture: WGPUProcDeviceCreateExternalTexture = "wgpuDeviceCreateExternalTexture",
    external_texture_expire: WGPUProcExternalTextureExpire = "wgpuExternalTextureExpire",
    external_texture_refresh: WGPUProcExternalTextureRefresh = "wgpuExternalTextureRefresh",
    external_texture_release: WGPUProcExternalTextureRelease = "wgpuExternalTextureRelease",
    compute_pass_encoder_set_immediates: WGPUProcComputePassEncoderSetImmediates = "wgpuComputePassEncoderSetImmediates",
    render_pass_encoder_set_immediates: WGPUProcRenderPassEncoderSetImmediates = "wgpuRenderPassEncoderSetImmediates",
    render_bundle_encoder_set_immediates: WGPUProcRenderBundleEncoderSetImmediates = "wgpuRenderBundleEncoderSetImmediates",
    queue_copy_texture_for_browser: WGPUProcQueueCopyTextureForBrowser = "wgpuQueueCopyTextureForBrowser",
    queue_on_submitted_work_done: WGPUProcQueueOnSubmittedWorkDone = "wgpuQueueOnSubmittedWorkDone",
    adapter_release: WGPUProcAdapterRelease = "wgpuAdapterRelease",
    bind_group_release: WGPUProcBindGroupRelease = "wgpuBindGroupRelease",
    bind_group_layout_release: WGPUProcBindGroupLayoutRelease = "wgpuBindGroupLayoutRelease",
    buffer_release: WGPUProcBufferRelease = "wgpuBufferRelease",
    command_buffer_release: WGPUProcCommandBufferRelease = "wgpuCommandBufferRelease",
    command_encoder_release: WGPUProcCommandEncoderRelease = "wgpuCommandEncoderRelease",
    compute_pass_encoder_release: WGPUProcComputePassEncoderRelease = "wgpuComputePassEncoderRelease",
    compute_pipeline_release: WGPUProcComputePipelineRelease = "wgpuComputePipelineRelease",
    device_release: WGPUProcDeviceRelease = "wgpuDeviceRelease",
    pipeline_layout_release: WGPUProcPipelineLayoutRelease = "wgpuPipelineLayoutRelease",
    query_set_release: WGPUProcQuerySetRelease = "wgpuQuerySetRelease",
    queue_release: WGPUProcQueueRelease = "wgpuQueueRelease",
    render_bundle_release: WGPUProcRenderBundleRelease = "wgpuRenderBundleRelease",
    render_bundle_encoder_release: WGPUProcRenderBundleEncoderRelease = "wgpuRenderBundleEncoderRelease",
    render_pass_encoder_release: WGPUProcRenderPassEncoderRelease = "wgpuRenderPassEncoderRelease",
    render_pipeline_release: WGPUProcRenderPipelineRelease = "wgpuRenderPipelineRelease",
    sampler_release: WGPUProcSamplerRelease = "wgpuSamplerRelease",
    shader_module_release: WGPUProcShaderModuleRelease = "wgpuShaderModuleRelease",
    texture_release: WGPUProcTextureRelease = "wgpuTextureRelease",
    texture_view_release: WGPUProcTextureViewRelease = "wgpuTextureViewRelease",
    #[cfg(not(target_os = "ios"))]
    instance_create_surface: WGPUProcInstanceCreateSurface = "wgpuInstanceCreateSurface",
    #[cfg(not(target_os = "ios"))]
    surface_configure: WGPUProcSurfaceConfigure = "wgpuSurfaceConfigure",
    #[cfg(not(target_os = "ios"))]
    surface_get_capabilities: WGPUProcSurfaceGetCapabilities = "wgpuSurfaceGetCapabilities",
    #[cfg(not(target_os = "ios"))]
    surface_get_current_texture: WGPUProcSurfaceGetCurrentTexture = "wgpuSurfaceGetCurrentTexture",
    #[cfg(not(target_os = "ios"))]
    surface_present: WGPUProcSurfacePresent = "wgpuSurfacePresent",
    #[cfg(not(target_os = "ios"))]
    surface_unconfigure: WGPUProcSurfaceUnconfigure = "wgpuSurfaceUnconfigure",
    #[cfg(not(target_os = "ios"))]
    surface_release: WGPUProcSurfaceRelease = "wgpuSurfaceRelease",
    #[cfg(not(target_os = "ios"))]
    surface_capabilities_free_members: WGPUProcSurfaceCapabilitiesFreeMembers =
        "wgpuSurfaceCapabilitiesFreeMembers",
    #[cfg(not(target_os = "ios"))]
    device_get_adapter: WGPUProcDeviceGetAdapter = "wgpuDeviceGetAdapter",
    #[cfg(target_os = "ios")]
    device_import_shared_texture_memory: WGPUProcDeviceImportSharedTextureMemory =
        "wgpuDeviceImportSharedTextureMemory",
    #[cfg(target_os = "ios")]
    shared_texture_memory_create_texture: WGPUProcSharedTextureMemoryCreateTexture =
        "wgpuSharedTextureMemoryCreateTexture",
    #[cfg(target_os = "ios")]
    shared_texture_memory_begin_access: WGPUProcSharedTextureMemoryBeginAccess =
        "wgpuSharedTextureMemoryBeginAccess",
    #[cfg(target_os = "ios")]
    shared_texture_memory_end_access: WGPUProcSharedTextureMemoryEndAccess =
        "wgpuSharedTextureMemoryEndAccess",
    #[cfg(target_os = "ios")]
    shared_texture_memory_end_access_state_free_members:
        WGPUProcSharedTextureMemoryEndAccessStateFreeMembers =
        "wgpuSharedTextureMemoryEndAccessStateFreeMembers",
    #[cfg(target_os = "ios")]
    shared_texture_memory_release: WGPUProcSharedTextureMemoryRelease =
        "wgpuSharedTextureMemoryRelease",
}

pub(crate) fn view(text: &str) -> WGPUStringView {
    WGPUStringView {
        data: text.as_ptr().cast(),
        length: text.len(),
    }
}

pub(crate) fn text(view: WGPUStringView) -> String {
    if view.data.is_null() {
        return String::new();
    }
    let length = if view.length == usize::MAX {
        unsafe { core::ffi::CStr::from_ptr(view.data) }.count_bytes()
    } else {
        view.length
    };
    let bytes = unsafe { core::slice::from_raw_parts(view.data.cast::<u8>(), length) };
    String::from_utf8_lossy(bytes).into_owned()
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Adapter,
    BindGroup,
    BindGroupLayout,
    Buffer,
    CommandBuffer,
    CommandEncoder,
    ComputePassEncoder,
    ComputePipeline,
    Device,
    ExternalTexture,
    PipelineLayout,
    QuerySet,
    Queue,
    RenderBundle,
    RenderBundleEncoder,
    RenderPassEncoder,
    RenderPipeline,
    Sampler,
    ShaderModule,
    Texture,
    TextureView,
}

pub(crate) struct Shared {
    pub procs: Procs,
    main: std::thread::ThreadId,
}

unsafe impl Send for Shared {}
unsafe impl Sync for Shared {}

static SHARED: OnceLock<Option<Shared>> = OnceLock::new();

pub(crate) fn shared() -> Option<&'static Shared> {
    SHARED.get().and_then(Option::as_ref)
}

pub(crate) struct State {
    objects: Vec<Option<(Kind, *mut c_void)>>,
    free: Vec<u32>,
    instance: WGPUInstance,
    pub events: Writer,
}

impl Drop for State {
    fn drop(&mut self) {
        let Some(shared) = shared() else { return };
        if self.instance.is_null() || std::thread::current().id() == shared.main {
            return;
        }
        for (kind, handle) in self.objects.drain(..).flatten() {
            unsafe { release_handle(&shared.procs, kind, handle) };
        }
        unsafe { shared.procs.instance_release.unwrap()(self.instance) };
    }
}

fn create_instance(procs: &Procs) -> WGPUInstance {
    let features = [WGPUInstanceFeatureName_TimedWaitAny];
    let descriptor = WGPUInstanceDescriptor {
        nextInChain: core::ptr::null_mut(),
        requiredFeatureCount: features.len(),
        requiredFeatures: features.as_ptr(),
        requiredLimits: core::ptr::null(),
    };
    match procs.create_instance {
        Some(create) => unsafe { create(&descriptor) },
        None => core::ptr::null_mut(),
    }
}

pub(crate) fn instance() -> WGPUInstance {
    let Some(shared) = shared() else {
        return core::ptr::null_mut();
    };
    STATE.with_borrow_mut(|state| {
        if state.instance.is_null() {
            state.instance = create_instance(&shared.procs);
        }
        state.instance
    })
}

thread_local! {
    pub(crate) static STATE: RefCell<State> = RefCell::new(State {
        objects: vec![None],
        free: Vec::new(),
        instance: core::ptr::null_mut(),
        events: Writer::default(),
    });
}

pub(crate) fn insert(kind: Kind, handle: *mut c_void) -> u32 {
    if handle.is_null() {
        return 0;
    }
    STATE.with_borrow_mut(|state| {
        let slot = Some((kind, handle));
        if let Some(id) = state.free.pop() {
            state.objects[id as usize] = slot;
            id
        } else {
            state.objects.push(slot);
            (state.objects.len() - 1) as u32
        }
    })
}

pub(crate) fn get(id: u32, kind: Kind) -> *mut c_void {
    STATE.with_borrow(|state| match state.objects.get(id as usize) {
        Some(Some((found, handle))) if *found == kind => *handle,
        _ => core::ptr::null_mut(),
    })
}

pub(crate) fn kind_of(id: u32) -> Option<Kind> {
    STATE.with_borrow(|state| {
        state
            .objects
            .get(id as usize)
            .copied()
            .flatten()
            .map(|(kind, _)| kind)
    })
}

pub fn release(id: u32) {
    let Some(shared) = shared() else { return };
    let Some((kind, handle)) = STATE.with_borrow_mut(|state| {
        let slot = state.objects.get_mut(id as usize)?.take()?;
        state.free.push(id);
        Some(slot)
    }) else {
        return;
    };
    unsafe { release_handle(&shared.procs, kind, handle) };
}

unsafe fn release_handle(p: &Procs, kind: Kind, handle: *mut c_void) {
    unsafe {
        match kind {
            Kind::Adapter => p.adapter_release.unwrap()(handle),
            Kind::BindGroup => p.bind_group_release.unwrap()(handle),
            Kind::BindGroupLayout => p.bind_group_layout_release.unwrap()(handle),
            Kind::Buffer => p.buffer_release.unwrap()(handle),
            Kind::CommandBuffer => p.command_buffer_release.unwrap()(handle),
            Kind::CommandEncoder => p.command_encoder_release.unwrap()(handle),
            Kind::ComputePassEncoder => p.compute_pass_encoder_release.unwrap()(handle),
            Kind::ComputePipeline => p.compute_pipeline_release.unwrap()(handle),
            Kind::Device => p.device_release.unwrap()(handle),
            Kind::ExternalTexture => p.external_texture_release.unwrap()(handle),
            Kind::PipelineLayout => p.pipeline_layout_release.unwrap()(handle),
            Kind::QuerySet => p.query_set_release.unwrap()(handle),
            Kind::Queue => p.queue_release.unwrap()(handle),
            Kind::RenderBundle => p.render_bundle_release.unwrap()(handle),
            Kind::RenderBundleEncoder => p.render_bundle_encoder_release.unwrap()(handle),
            Kind::RenderPassEncoder => p.render_pass_encoder_release.unwrap()(handle),
            Kind::RenderPipeline => p.render_pipeline_release.unwrap()(handle),
            Kind::Sampler => p.sampler_release.unwrap()(handle),
            Kind::ShaderModule => p.shader_module_release.unwrap()(handle),
            Kind::Texture => p.texture_release.unwrap()(handle),
            Kind::TextureView => p.texture_view_release.unwrap()(handle),
        }
    }
}

/// # Safety
/// `get_proc_address` must be Dawn's `wgpuGetProcAddress`.
pub unsafe fn init(get_proc_address: WGPUProcGetProcAddress) -> bool {
    SHARED
        .get_or_init(|| {
            let procs = unsafe { Procs::load(get_proc_address)? };
            let instance = create_instance(&procs);
            if instance.is_null() {
                return None;
            }
            STATE.with_borrow_mut(|state| state.instance = instance);
            Some(Shared {
                procs,
                main: std::thread::current().id(),
            })
        })
        .is_some()
        && !instance().is_null()
}

pub fn poll(out: &mut [u8]) -> usize {
    let Some(shared) = shared() else { return 0 };
    unsafe { shared.procs.instance_process_events.unwrap()(instance()) };
    STATE.with_borrow_mut(|state| state.events.drain_into(out))
}

pub fn load(path: &str) -> bool {
    let Ok(library) = (unsafe { libloading::Library::new(path) }) else {
        return false;
    };
    let library = Box::leak(Box::new(library));
    let Ok(symbol) = (unsafe { library.get::<WGPUProcGetProcAddress>(b"wgpuGetProcAddress\0") })
    else {
        return false;
    };
    let get: WGPUProcGetProcAddress = unsafe { core::mem::transmute_copy(&*symbol) };
    unsafe { init(get) }
}
