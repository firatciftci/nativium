use core::ffi::c_void;

use crate::ffi::*;
use crate::wire::{Reader, Writer};
use crate::{Kind, STATE, get, insert, shared, text, view};

pub const REQUEST_ADAPTER: u32 = 1;
pub const ADAPTER_INFO: u32 = 2;
pub const ADAPTER_LIMITS: u32 = 3;
pub const ADAPTER_FEATURES: u32 = 4;
pub const REQUEST_DEVICE: u32 = 5;
pub const DEVICE_QUEUE: u32 = 6;
pub const DEVICE_DESTROY: u32 = 7;
pub const CREATE_BUFFER: u32 = 8;
pub const BUFFER_MAP: u32 = 9;
pub const BUFFER_READ: u32 = 10;
pub const BUFFER_WRITE: u32 = 11;
pub const BUFFER_UNMAP: u32 = 12;
pub const BUFFER_DESTROY: u32 = 13;
pub const CREATE_TEXTURE: u32 = 14;
pub const TEXTURE_VIEW: u32 = 15;
pub const TEXTURE_DESTROY: u32 = 16;
pub const CREATE_SAMPLER: u32 = 17;
pub const CREATE_BIND_GROUP_LAYOUT: u32 = 18;
pub const CREATE_PIPELINE_LAYOUT: u32 = 19;
pub const CREATE_BIND_GROUP: u32 = 20;
pub const CREATE_SHADER_MODULE: u32 = 21;
pub const COMPILATION_INFO: u32 = 22;
pub const CREATE_COMPUTE_PIPELINE: u32 = 23;
pub const CREATE_RENDER_PIPELINE: u32 = 24;
pub const PIPELINE_BIND_GROUP_LAYOUT: u32 = 25;
pub const CREATE_COMMAND_ENCODER: u32 = 26;
pub const BEGIN_COMPUTE_PASS: u32 = 27;
pub const BEGIN_RENDER_PASS: u32 = 28;
pub const COPY_BUFFER_TO_BUFFER: u32 = 29;
pub const COPY_BUFFER_TO_TEXTURE: u32 = 30;
pub const COPY_TEXTURE_TO_BUFFER: u32 = 31;
pub const COPY_TEXTURE_TO_TEXTURE: u32 = 32;
pub const CLEAR_BUFFER: u32 = 33;
pub const RESOLVE_QUERY_SET: u32 = 34;
pub const ENCODER_FINISH: u32 = 35;
pub const PUSH_DEBUG_GROUP: u32 = 36;
pub const POP_DEBUG_GROUP: u32 = 37;
pub const INSERT_DEBUG_MARKER: u32 = 38;
pub const SET_PIPELINE: u32 = 39;
pub const SET_BIND_GROUP: u32 = 40;
pub const DISPATCH: u32 = 41;
pub const DISPATCH_INDIRECT: u32 = 42;
pub const PASS_END: u32 = 43;
pub const SET_VERTEX_BUFFER: u32 = 44;
pub const SET_INDEX_BUFFER: u32 = 45;
pub const DRAW: u32 = 46;
pub const DRAW_INDEXED: u32 = 47;
pub const DRAW_INDIRECT: u32 = 48;
pub const DRAW_INDEXED_INDIRECT: u32 = 49;
pub const SET_VIEWPORT: u32 = 50;
pub const SET_SCISSOR_RECT: u32 = 51;
pub const SET_BLEND_CONSTANT: u32 = 52;
pub const SET_STENCIL_REFERENCE: u32 = 53;
pub const BEGIN_OCCLUSION_QUERY: u32 = 54;
pub const END_OCCLUSION_QUERY: u32 = 55;
pub const EXECUTE_BUNDLES: u32 = 56;
pub const CREATE_RENDER_BUNDLE_ENCODER: u32 = 57;
pub const BUNDLE_FINISH: u32 = 58;
pub const QUEUE_SUBMIT: u32 = 59;
pub const QUEUE_WRITE_BUFFER: u32 = 60;
pub const QUEUE_WRITE_TEXTURE: u32 = 61;
pub const QUEUE_WORK_DONE: u32 = 62;
pub const CREATE_QUERY_SET: u32 = 63;
pub const QUERY_SET_DESTROY: u32 = 64;
pub const PUSH_ERROR_SCOPE: u32 = 65;
pub const POP_ERROR_SCOPE: u32 = 66;
pub const DEVICE_LIMITS: u32 = 67;
pub const DEVICE_FEATURES: u32 = 68;
pub const WGSL_FEATURES: u32 = 69;
pub const READ_TEXTURE: u32 = 70;
pub const INJECT_ERROR: u32 = 71;
pub const COPY_EXTERNAL_IMAGE: u32 = 72;
pub const SET_IMMEDIATES: u32 = 73;
pub const IMPORT_EXTERNAL_TEXTURE: u32 = 74;
pub const EXPIRE_EXTERNAL_TEXTURE: u32 = 75;
pub const VALIDATE_TEXTURE: u32 = 76;
pub const PRESENT: u32 = 77;

pub const EVENT_ADAPTER: f64 = 1.0;
pub const EVENT_DEVICE: f64 = 2.0;
pub const EVENT_LOST: f64 = 3.0;
pub const EVENT_ERROR: f64 = 4.0;
pub const EVENT_MAP: f64 = 5.0;
pub const EVENT_WORK_DONE: f64 = 6.0;
pub const EVENT_ERROR_SCOPE: f64 = 7.0;
pub const EVENT_COMPILATION: f64 = 8.0;
pub const EVENT_COMPUTE_PIPELINE: f64 = 9.0;
pub const EVENT_RENDER_PIPELINE: f64 = 10.0;

fn zeroed<T>() -> T {
    unsafe { core::mem::zeroed() }
}

fn push(write: impl FnOnce(&mut Writer)) {
    STATE.with_borrow_mut(|state| write(&mut state.events));
}

fn token(userdata: *mut c_void) -> f64 {
    userdata as usize as f64
}

fn userdata(token: f64) -> *mut c_void {
    token as usize as *mut c_void
}

unsafe extern "C" fn adapter_done(
    status: WGPURequestAdapterStatus,
    adapter: WGPUAdapter,
    message: WGPUStringView,
    userdata1: *mut c_void,
    _: *mut c_void,
) {
    let id = insert(Kind::Adapter, adapter);
    push(|w| {
        w.f64(EVENT_ADAPTER);
        w.f64(token(userdata1));
        w.f64(f64::from(status));
        w.f64(f64::from(id));
        w.str(&text(message));
    });
}

unsafe extern "C" fn device_done(
    status: WGPURequestDeviceStatus,
    device: WGPUDevice,
    message: WGPUStringView,
    userdata1: *mut c_void,
    _: *mut c_void,
) {
    let id = insert(Kind::Device, device);
    push(|w| {
        w.f64(EVENT_DEVICE);
        w.f64(token(userdata1));
        w.f64(f64::from(status));
        w.f64(f64::from(id));
        w.str(&text(message));
    });
}

unsafe extern "C" fn device_lost(
    _: *const WGPUDevice,
    reason: WGPUDeviceLostReason,
    message: WGPUStringView,
    userdata1: *mut c_void,
    _: *mut c_void,
) {
    push(|w| {
        w.f64(EVENT_LOST);
        w.f64(token(userdata1));
        w.f64(f64::from(reason));
        w.str(&text(message));
    });
}

unsafe extern "C" fn uncaptured(
    _: *const WGPUDevice,
    kind: WGPUErrorType,
    message: WGPUStringView,
    userdata1: *mut c_void,
    _: *mut c_void,
) {
    push(|w| {
        w.f64(EVENT_ERROR);
        w.f64(token(userdata1));
        w.f64(f64::from(kind));
        w.str(&text(message));
    });
}

unsafe extern "C" fn map_done(
    status: WGPUMapAsyncStatus,
    message: WGPUStringView,
    userdata1: *mut c_void,
    _: *mut c_void,
) {
    push(|w| {
        w.f64(EVENT_MAP);
        w.f64(token(userdata1));
        w.f64(f64::from(status));
        w.str(&text(message));
    });
}

unsafe extern "C" fn work_done(
    status: WGPUQueueWorkDoneStatus,
    _: WGPUStringView,
    userdata1: *mut c_void,
    _: *mut c_void,
) {
    push(|w| {
        w.f64(EVENT_WORK_DONE);
        w.f64(token(userdata1));
        w.f64(f64::from(status));
    });
}

pub(crate) unsafe extern "C" fn scope_ignored(
    _: WGPUPopErrorScopeStatus,
    _: WGPUErrorType,
    _: WGPUStringView,
    _: *mut c_void,
    _: *mut c_void,
) {
}

unsafe extern "C" fn scope_done(
    status: WGPUPopErrorScopeStatus,
    kind: WGPUErrorType,
    message: WGPUStringView,
    userdata1: *mut c_void,
    _: *mut c_void,
) {
    push(|w| {
        w.f64(EVENT_ERROR_SCOPE);
        w.f64(token(userdata1));
        w.f64(f64::from(status));
        w.f64(f64::from(kind));
        w.str(&text(message));
    });
}

unsafe extern "C" fn compilation_done(
    status: WGPUCompilationInfoRequestStatus,
    info: *const WGPUCompilationInfo,
    userdata1: *mut c_void,
    _: *mut c_void,
) {
    let messages = if info.is_null() || unsafe { (*info).messages.is_null() } {
        &[][..]
    } else {
        unsafe { core::slice::from_raw_parts((*info).messages, (*info).messageCount) }
    };
    push(|w| {
        w.f64(EVENT_COMPILATION);
        w.f64(token(userdata1));
        w.f64(f64::from(status));
        w.f64(messages.len() as f64);
        for message in messages {
            w.f64(f64::from(message.r#type));
            w.f64(message.lineNum as f64);
            w.f64(message.linePos as f64);
            w.f64(message.offset as f64);
            w.f64(message.length as f64);
            w.str(&text(message.message));
        }
    });
}

unsafe extern "C" fn compute_pipeline_done(
    status: WGPUCreatePipelineAsyncStatus,
    pipeline: WGPUComputePipeline,
    message: WGPUStringView,
    userdata1: *mut c_void,
    _: *mut c_void,
) {
    let id = insert(Kind::ComputePipeline, pipeline);
    push(|w| {
        w.f64(EVENT_COMPUTE_PIPELINE);
        w.f64(token(userdata1));
        w.f64(f64::from(status));
        w.f64(f64::from(id));
        w.str(&text(message));
    });
}

unsafe extern "C" fn render_pipeline_done(
    status: WGPUCreatePipelineAsyncStatus,
    pipeline: WGPURenderPipeline,
    message: WGPUStringView,
    userdata1: *mut c_void,
    _: *mut c_void,
) {
    let id = insert(Kind::RenderPipeline, pipeline);
    push(|w| {
        w.f64(EVENT_RENDER_PIPELINE);
        w.f64(token(userdata1));
        w.f64(f64::from(status));
        w.f64(f64::from(id));
        w.str(&text(message));
    });
}

pub(crate) struct Limits {
    pub base: WGPULimits,
    pub compat: WGPUCompatibilityModeLimits,
}

enum Limit<'a> {
    Narrow(&'a mut u32),
    Wide(&'a mut u64),
}

impl Limits {
    const COUNT: usize = 36;

    fn new(fill: u32) -> Box<Limits> {
        let wide = if fill == 0 { 0 } else { u64::MAX };
        let mut limits = Box::new(Limits {
            base: WGPULimits {
                nextInChain: core::ptr::null_mut(),
                maxTextureDimension1D: fill,
                maxTextureDimension2D: fill,
                maxTextureDimension3D: fill,
                maxTextureArrayLayers: fill,
                maxBindGroups: fill,
                maxBindGroupsPlusVertexBuffers: fill,
                maxImmediateSize: fill,
                maxBindingsPerBindGroup: fill,
                maxDynamicUniformBuffersPerPipelineLayout: fill,
                maxDynamicStorageBuffersPerPipelineLayout: fill,
                maxSampledTexturesPerShaderStage: fill,
                maxSamplersPerShaderStage: fill,
                maxStorageBuffersPerShaderStage: fill,
                maxStorageTexturesPerShaderStage: fill,
                maxUniformBuffersPerShaderStage: fill,
                minUniformBufferOffsetAlignment: fill,
                minStorageBufferOffsetAlignment: fill,
                maxVertexBuffers: fill,
                maxVertexAttributes: fill,
                maxVertexBufferArrayStride: fill,
                maxInterStageShaderVariables: fill,
                maxColorAttachments: fill,
                maxColorAttachmentBytesPerSample: fill,
                maxComputeWorkgroupStorageSize: fill,
                maxComputeInvocationsPerWorkgroup: fill,
                maxComputeWorkgroupSizeX: fill,
                maxComputeWorkgroupSizeY: fill,
                maxComputeWorkgroupSizeZ: fill,
                maxComputeWorkgroupsPerDimension: fill,
                maxUniformBufferBindingSize: wide,
                maxStorageBufferBindingSize: wide,
                maxBufferSize: wide,
            },
            compat: WGPUCompatibilityModeLimits {
                chain: WGPUChainedStruct {
                    next: core::ptr::null_mut(),
                    sType: WGPUSType_CompatibilityModeLimits,
                },
                maxStorageBuffersInVertexStage: fill,
                maxStorageBuffersInFragmentStage: fill,
                maxStorageTexturesInVertexStage: fill,
                maxStorageTexturesInFragmentStage: fill,
            },
        });
        limits.base.nextInChain = (&raw mut limits.compat.chain).cast();
        limits
    }

    fn slot(&mut self, index: usize) -> Option<Limit<'_>> {
        Some(match index {
            0 => Limit::Narrow(&mut self.base.maxTextureDimension1D),
            1 => Limit::Narrow(&mut self.base.maxTextureDimension2D),
            2 => Limit::Narrow(&mut self.base.maxTextureDimension3D),
            3 => Limit::Narrow(&mut self.base.maxTextureArrayLayers),
            4 => Limit::Narrow(&mut self.base.maxBindGroups),
            5 => Limit::Narrow(&mut self.base.maxBindGroupsPlusVertexBuffers),
            6 => Limit::Narrow(&mut self.base.maxImmediateSize),
            7 => Limit::Narrow(&mut self.base.maxBindingsPerBindGroup),
            8 => Limit::Narrow(&mut self.base.maxDynamicUniformBuffersPerPipelineLayout),
            9 => Limit::Narrow(&mut self.base.maxDynamicStorageBuffersPerPipelineLayout),
            10 => Limit::Narrow(&mut self.base.maxSampledTexturesPerShaderStage),
            11 => Limit::Narrow(&mut self.base.maxSamplersPerShaderStage),
            12 => Limit::Narrow(&mut self.base.maxStorageBuffersPerShaderStage),
            13 => Limit::Narrow(&mut self.compat.maxStorageBuffersInVertexStage),
            14 => Limit::Narrow(&mut self.compat.maxStorageBuffersInFragmentStage),
            15 => Limit::Narrow(&mut self.base.maxStorageTexturesPerShaderStage),
            16 => Limit::Narrow(&mut self.compat.maxStorageTexturesInVertexStage),
            17 => Limit::Narrow(&mut self.compat.maxStorageTexturesInFragmentStage),
            18 => Limit::Narrow(&mut self.base.maxUniformBuffersPerShaderStage),
            19 => Limit::Wide(&mut self.base.maxUniformBufferBindingSize),
            20 => Limit::Wide(&mut self.base.maxStorageBufferBindingSize),
            21 => Limit::Narrow(&mut self.base.minUniformBufferOffsetAlignment),
            22 => Limit::Narrow(&mut self.base.minStorageBufferOffsetAlignment),
            23 => Limit::Narrow(&mut self.base.maxVertexBuffers),
            24 => Limit::Wide(&mut self.base.maxBufferSize),
            25 => Limit::Narrow(&mut self.base.maxVertexAttributes),
            26 => Limit::Narrow(&mut self.base.maxVertexBufferArrayStride),
            27 => Limit::Narrow(&mut self.base.maxInterStageShaderVariables),
            28 => Limit::Narrow(&mut self.base.maxColorAttachments),
            29 => Limit::Narrow(&mut self.base.maxColorAttachmentBytesPerSample),
            30 => Limit::Narrow(&mut self.base.maxComputeWorkgroupStorageSize),
            31 => Limit::Narrow(&mut self.base.maxComputeInvocationsPerWorkgroup),
            32 => Limit::Narrow(&mut self.base.maxComputeWorkgroupSizeX),
            33 => Limit::Narrow(&mut self.base.maxComputeWorkgroupSizeY),
            34 => Limit::Narrow(&mut self.base.maxComputeWorkgroupSizeZ),
            35 => Limit::Narrow(&mut self.base.maxComputeWorkgroupsPerDimension),
            _ => return None,
        })
    }

    fn write(&mut self, w: &mut Writer) {
        for index in 0..Limits::COUNT {
            match self.slot(index) {
                Some(Limit::Narrow(value)) => w.f64(f64::from(*value)),
                Some(Limit::Wide(value)) => w.f64(*value as f64),
                None => {}
            }
        }
    }

    fn read(&mut self, r: &mut Reader) {
        for _ in 0..r.usize() {
            let index = r.usize();
            let value = r.u64();
            match self.slot(index) {
                Some(Limit::Narrow(slot)) => *slot = value.min(u64::from(u32::MAX)) as u32,
                Some(Limit::Wide(slot)) => *slot = value,
                None => {}
            }
        }
    }
}

fn write_features(w: &mut Writer, features: &WGPUSupportedFeatures) {
    let list = if features.features.is_null() {
        &[][..]
    } else {
        unsafe { core::slice::from_raw_parts(features.features, features.featureCount) }
    };
    w.f64(list.len() as f64);
    for feature in list {
        w.f64(f64::from(*feature));
    }
}

fn label(r: &mut Reader) -> WGPUStringView {
    view(r.str())
}

fn texture_format_list(r: &mut Reader) -> Vec<WGPUTextureFormat> {
    let count = r.usize();
    (0..count).map(|_| r.u32()).collect()
}

fn texel_copy_texture(r: &mut Reader) -> WGPUTexelCopyTextureInfo {
    WGPUTexelCopyTextureInfo {
        texture: get(r.u32(), Kind::Texture),
        mipLevel: r.u32(),
        origin: WGPUOrigin3D {
            x: r.u32(),
            y: r.u32(),
            z: r.u32(),
        },
        aspect: r.u32(),
    }
}

fn texel_layout(r: &mut Reader) -> WGPUTexelCopyBufferLayout {
    WGPUTexelCopyBufferLayout {
        offset: r.u64(),
        bytesPerRow: r.u32(),
        rowsPerImage: r.u32(),
    }
}

fn extent(r: &mut Reader) -> WGPUExtent3D {
    WGPUExtent3D {
        width: r.u32(),
        height: r.u32(),
        depthOrArrayLayers: r.u32(),
    }
}

fn constants(r: &mut Reader) -> Vec<WGPUConstantEntry> {
    (0..r.usize())
        .map(|_| WGPUConstantEntry {
            nextInChain: core::ptr::null_mut(),
            key: view(r.str()),
            value: r.f64(),
        })
        .collect()
}

fn entry_point(r: &mut Reader) -> WGPUStringView {
    let has = r.bool() != 0;
    let name = r.str();
    if has {
        view(name)
    } else {
        WGPUStringView {
            data: core::ptr::null(),
            length: usize::MAX,
        }
    }
}

struct Stage {
    module: WGPUShaderModule,
    entry: WGPUStringView,
    constants: Vec<WGPUConstantEntry>,
}

fn stage(r: &mut Reader) -> Stage {
    Stage {
        module: get(r.u32(), Kind::ShaderModule),
        entry: entry_point(r),
        constants: constants(r),
    }
}

fn stencil_face(r: &mut Reader) -> WGPUStencilFaceState {
    WGPUStencilFaceState {
        compare: r.u32(),
        failOp: r.u32(),
        depthFailOp: r.u32(),
        passOp: r.u32(),
    }
}

fn blend_component(r: &mut Reader) -> WGPUBlendComponent {
    WGPUBlendComponent {
        operation: r.u32(),
        srcFactor: r.u32(),
        dstFactor: r.u32(),
    }
}

fn pipeline_layout(r: &mut Reader) -> WGPUPipelineLayout {
    get(r.u32(), Kind::PipelineLayout)
}

fn render_pipeline(r: &mut Reader, run: impl FnOnce(&WGPURenderPipelineDescriptor) -> f64) -> f64 {
    let label = label(r);
    let layout = pipeline_layout(r);
    let vertex = stage(r);
    let buffer_count = r.usize();
    let mut attribute_lists = Vec::with_capacity(buffer_count);
    let mut buffer_heads = Vec::with_capacity(buffer_count);
    for _ in 0..buffer_count {
        let step_mode = r.u32();
        let stride = r.u64();
        let count = r.usize();
        let attributes: Vec<WGPUVertexAttribute> = (0..count)
            .map(|_| WGPUVertexAttribute {
                nextInChain: core::ptr::null_mut(),
                format: r.u32(),
                offset: r.u64(),
                shaderLocation: r.u32(),
            })
            .collect();
        buffer_heads.push((step_mode, stride));
        attribute_lists.push(attributes);
    }
    let buffers: Vec<WGPUVertexBufferLayout> = buffer_heads
        .iter()
        .zip(&attribute_lists)
        .map(|((step_mode, stride), attributes)| WGPUVertexBufferLayout {
            nextInChain: core::ptr::null_mut(),
            stepMode: *step_mode,
            arrayStride: *stride,
            attributeCount: attributes.len(),
            attributes: attributes.as_ptr(),
        })
        .collect();
    let primitive = WGPUPrimitiveState {
        nextInChain: core::ptr::null_mut(),
        topology: r.u32(),
        stripIndexFormat: r.u32(),
        frontFace: r.u32(),
        cullMode: r.u32(),
        unclippedDepth: r.bool(),
    };
    let has_depth = r.bool() != 0;
    let depth = WGPUDepthStencilState {
        nextInChain: core::ptr::null_mut(),
        format: r.u32(),
        depthWriteEnabled: r.u32(),
        depthCompare: r.u32(),
        stencilFront: stencil_face(r),
        stencilBack: stencil_face(r),
        stencilReadMask: r.u32(),
        stencilWriteMask: r.u32(),
        depthBias: r.i32(),
        depthBiasSlopeScale: r.f32(),
        depthBiasClamp: r.f32(),
    };
    let multisample = WGPUMultisampleState {
        nextInChain: core::ptr::null_mut(),
        count: r.u32(),
        mask: r.u32(),
        alphaToCoverageEnabled: r.bool(),
    };
    let has_fragment = r.bool() != 0;
    let fragment_stage = stage(r);
    let target_count = r.usize();
    let mut blends = Vec::with_capacity(target_count);
    let mut target_heads = Vec::with_capacity(target_count);
    for _ in 0..target_count {
        let format = r.u32();
        let has_blend = r.bool() != 0;
        let blend = WGPUBlendState {
            color: blend_component(r),
            alpha: blend_component(r),
        };
        let write_mask = r.u64();
        blends.push((has_blend, blend));
        target_heads.push((format, write_mask));
    }
    let targets: Vec<WGPUColorTargetState> = target_heads
        .iter()
        .zip(&blends)
        .map(
            |((format, write_mask), (has_blend, blend))| WGPUColorTargetState {
                nextInChain: core::ptr::null_mut(),
                format: *format,
                blend: if *has_blend { blend } else { core::ptr::null() },
                writeMask: *write_mask,
            },
        )
        .collect();
    let fragment = WGPUFragmentState {
        nextInChain: core::ptr::null_mut(),
        module: fragment_stage.module,
        entryPoint: fragment_stage.entry,
        constantCount: fragment_stage.constants.len(),
        constants: fragment_stage.constants.as_ptr(),
        targetCount: targets.len(),
        targets: targets.as_ptr(),
    };
    let descriptor = WGPURenderPipelineDescriptor {
        nextInChain: core::ptr::null_mut(),
        label,
        layout,
        vertex: WGPUVertexState {
            nextInChain: core::ptr::null_mut(),
            module: vertex.module,
            entryPoint: vertex.entry,
            constantCount: vertex.constants.len(),
            constants: vertex.constants.as_ptr(),
            bufferCount: buffers.len(),
            buffers: buffers.as_ptr(),
        },
        primitive,
        depthStencil: if has_depth { &depth } else { core::ptr::null() },
        multisample,
        fragment: if has_fragment {
            &fragment
        } else {
            core::ptr::null()
        },
    };
    run(&descriptor)
}

fn compute_pipeline(
    r: &mut Reader,
    run: impl FnOnce(&WGPUComputePipelineDescriptor) -> f64,
) -> f64 {
    let label = label(r);
    let layout = pipeline_layout(r);
    let compute = stage(r);
    let descriptor = WGPUComputePipelineDescriptor {
        nextInChain: core::ptr::null_mut(),
        label,
        layout,
        compute: WGPUComputeState {
            nextInChain: core::ptr::null_mut(),
            module: compute.module,
            entryPoint: compute.entry,
            constantCount: compute.constants.len(),
            constants: compute.constants.as_ptr(),
        },
    };
    run(&descriptor)
}

fn timestamp_writes(r: &mut Reader) -> Option<WGPUPassTimestampWrites> {
    let has = r.bool() != 0;
    let writes = WGPUPassTimestampWrites {
        nextInChain: core::ptr::null_mut(),
        querySet: get(r.u32(), Kind::QuerySet),
        beginningOfPassWriteIndex: r.u32(),
        endOfPassWriteIndex: r.u32(),
    };
    has.then_some(writes)
}

fn dynamic_offsets(r: &mut Reader) -> Vec<u32> {
    let count = r.usize();
    (0..count).map(|_| r.u32()).collect()
}

fn encoder_kind(id: u32) -> Option<Kind> {
    crate::kind_of(id)
}

pub fn call(op: u32, args: &[u8], out: &mut [u8], data: &mut [u8]) -> f64 {
    let Some(shared) = shared() else { return 0.0 };
    let p = &shared.procs;
    let mut r = Reader::new(args);
    let mut w = Writer::default();
    let result = unsafe {
        match op {
            REQUEST_ADAPTER => {
                let token = r.f64();
                let options = WGPURequestAdapterOptions {
                    nextInChain: core::ptr::null_mut(),
                    featureLevel: r.u32(),
                    powerPreference: r.u32(),
                    forceFallbackAdapter: r.bool(),
                    backendType: r.u32(),
                    compatibleSurface: core::ptr::null_mut(),
                };
                p.instance_request_adapter.unwrap()(
                    crate::instance(),
                    &options,
                    WGPURequestAdapterCallbackInfo {
                        nextInChain: core::ptr::null_mut(),
                        mode: WGPUCallbackMode_AllowProcessEvents,
                        callback: Some(adapter_done),
                        userdata1: userdata(token),
                        userdata2: core::ptr::null_mut(),
                    },
                );
                0.0
            }
            ADAPTER_INFO => {
                let adapter = get(r.u32(), Kind::Adapter);
                let mut info: WGPUAdapterInfo = zeroed();
                if p.adapter_get_info.unwrap()(adapter, &mut info) == WGPUStatus_Success {
                    if cfg!(target_os = "ios") {
                        let name: String = text(info.device)
                            .split(' ')
                            .next()
                            .unwrap_or_default()
                            .chars()
                            .filter(char::is_ascii_alphanumeric)
                            .map(|c| c.to_ascii_lowercase())
                            .collect();
                        for _ in 0..4 {
                            w.str(&name);
                        }
                    } else {
                        w.str(&text(info.vendor));
                        w.str(&text(info.architecture));
                        w.str(&text(info.device));
                        w.str(&text(info.description));
                    }
                    w.f64(f64::from(info.subgroupMinSize));
                    w.f64(f64::from(info.subgroupMaxSize));
                    w.f64(f64::from(info.adapterType));
                    w.f64(f64::from(info.backendType));
                    p.adapter_info_free_members.unwrap()(info);
                }
                0.0
            }
            ADAPTER_LIMITS | DEVICE_LIMITS => {
                let id = r.u32();
                let mut limits = Limits::new(0);
                let status = if op == ADAPTER_LIMITS {
                    p.adapter_get_limits.unwrap()(get(id, Kind::Adapter), &mut limits.base)
                } else {
                    p.device_get_limits.unwrap()(get(id, Kind::Device), &mut limits.base)
                };
                if status == WGPUStatus_Success {
                    limits.write(&mut w);
                }
                0.0
            }
            ADAPTER_FEATURES | DEVICE_FEATURES => {
                let id = r.u32();
                let mut features: WGPUSupportedFeatures = zeroed();
                if op == ADAPTER_FEATURES {
                    p.adapter_get_features.unwrap()(get(id, Kind::Adapter), &mut features);
                } else {
                    p.device_get_features.unwrap()(get(id, Kind::Device), &mut features);
                }
                write_features(&mut w, &features);
                p.supported_features_free_members.unwrap()(features);
                0.0
            }
            WGSL_FEATURES => {
                let mut features: WGPUSupportedWGSLLanguageFeatures = zeroed();
                p.instance_get_wgsl_language_features.unwrap()(crate::instance(), &mut features);
                let list = if features.features.is_null() {
                    &[][..]
                } else {
                    core::slice::from_raw_parts(features.features, features.featureCount)
                };
                w.f64(list.len() as f64);
                for feature in list {
                    w.f64(f64::from(*feature));
                }
                p.supported_wgsl_language_features_free_members.unwrap()(features);
                0.0
            }
            REQUEST_DEVICE => {
                let token = r.f64();
                let adapter = get(r.u32(), Kind::Adapter);
                let label = label(&mut r);
                let mut features: Vec<WGPUFeatureName> = (0..r.usize()).map(|_| r.u32()).collect();
                if p.adapter_has_feature.unwrap()(adapter, WGPUFeatureName_DawnInternalUsages) != 0
                {
                    features.push(WGPUFeatureName_DawnInternalUsages);
                }
                if cfg!(target_os = "ios")
                    && p.adapter_has_feature.unwrap()(
                        adapter,
                        WGPUFeatureName_SharedTextureMemoryIOSurface,
                    ) != 0
                {
                    features.push(WGPUFeatureName_SharedTextureMemoryIOSurface);
                }
                let mut limits = Limits::new(u32::MAX);
                limits.read(&mut r);
                let queue_label = r.str();
                let descriptor = WGPUDeviceDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label,
                    requiredFeatureCount: features.len(),
                    requiredFeatures: features.as_ptr(),
                    requiredLimits: &limits.base,
                    defaultQueue: WGPUQueueDescriptor {
                        nextInChain: core::ptr::null_mut(),
                        label: view(queue_label),
                    },
                    deviceLostCallbackInfo: WGPUDeviceLostCallbackInfo {
                        nextInChain: core::ptr::null_mut(),
                        mode: WGPUCallbackMode_AllowProcessEvents,
                        callback: Some(device_lost),
                        userdata1: userdata(token),
                        userdata2: core::ptr::null_mut(),
                    },
                    uncapturedErrorCallbackInfo: WGPUUncapturedErrorCallbackInfo {
                        nextInChain: core::ptr::null_mut(),
                        callback: Some(uncaptured),
                        userdata1: userdata(token),
                        userdata2: core::ptr::null_mut(),
                    },
                };
                p.adapter_request_device.unwrap()(
                    adapter,
                    &descriptor,
                    WGPURequestDeviceCallbackInfo {
                        nextInChain: core::ptr::null_mut(),
                        mode: WGPUCallbackMode_AllowProcessEvents,
                        callback: Some(device_done),
                        userdata1: userdata(token),
                        userdata2: core::ptr::null_mut(),
                    },
                );
                0.0
            }
            DEVICE_QUEUE => {
                let device = get(r.u32(), Kind::Device);
                f64::from(insert(Kind::Queue, p.device_get_queue.unwrap()(device)))
            }
            DEVICE_DESTROY => {
                p.device_destroy.unwrap()(get(r.u32(), Kind::Device));
                0.0
            }
            CREATE_BUFFER => {
                let device = get(r.u32(), Kind::Device);
                let descriptor = WGPUBufferDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label: label(&mut r),
                    usage: r.u64(),
                    size: r.u64(),
                    mappedAtCreation: r.bool(),
                };
                f64::from(insert(
                    Kind::Buffer,
                    p.device_create_buffer.unwrap()(device, &descriptor),
                ))
            }
            BUFFER_MAP => {
                let token = r.f64();
                let buffer = get(r.u32(), Kind::Buffer);
                let mode = r.u64();
                let offset = r.usize();
                let size = r.usize();
                p.buffer_map_async.unwrap()(
                    buffer,
                    mode,
                    offset,
                    size,
                    WGPUBufferMapCallbackInfo {
                        nextInChain: core::ptr::null_mut(),
                        mode: WGPUCallbackMode_AllowProcessEvents,
                        callback: Some(map_done),
                        userdata1: userdata(token),
                        userdata2: core::ptr::null_mut(),
                    },
                );
                0.0
            }
            BUFFER_READ => {
                let buffer = get(r.u32(), Kind::Buffer);
                let offset = r.usize();
                f64::from(p.buffer_read_mapped_range.unwrap()(
                    buffer,
                    offset,
                    data.as_mut_ptr().cast(),
                    data.len(),
                ))
            }
            BUFFER_WRITE => {
                let buffer = get(r.u32(), Kind::Buffer);
                let offset = r.usize();
                f64::from(p.buffer_write_mapped_range.unwrap()(
                    buffer,
                    offset,
                    data.as_ptr().cast(),
                    data.len(),
                ))
            }
            BUFFER_UNMAP => {
                p.buffer_unmap.unwrap()(get(r.u32(), Kind::Buffer));
                0.0
            }
            BUFFER_DESTROY => {
                p.buffer_destroy.unwrap()(get(r.u32(), Kind::Buffer));
                0.0
            }
            CREATE_TEXTURE | VALIDATE_TEXTURE => {
                let device = get(r.u32(), Kind::Device);
                let label = label(&mut r);
                let usage = r.u64();
                let dimension = r.u32();
                let size = extent(&mut r);
                let format = r.u32();
                let mip_level_count = r.u32();
                let sample_count = r.u32();
                let view_formats = texture_format_list(&mut r);
                let is_canvas = r.bool() != 0;
                let mut internal = WGPUDawnTextureInternalUsageDescriptor {
                    chain: WGPUChainedStruct {
                        next: core::ptr::null_mut(),
                        sType: WGPUSType_DawnTextureInternalUsageDescriptor,
                    },
                    internalUsage: WGPUTextureUsage_CopySrc | WGPUTextureUsage_TextureBinding,
                };
                let descriptor = WGPUTextureDescriptor {
                    nextInChain: if is_canvas && op == CREATE_TEXTURE {
                        (&raw mut internal).cast()
                    } else {
                        core::ptr::null_mut()
                    },
                    label,
                    usage,
                    dimension,
                    size,
                    format,
                    mipLevelCount: mip_level_count,
                    sampleCount: sample_count,
                    viewFormatCount: view_formats.len(),
                    viewFormats: view_formats.as_ptr(),
                };
                if op == VALIDATE_TEXTURE {
                    p.device_validate_texture_descriptor.unwrap()(device, &descriptor);
                    return 0.0;
                }
                f64::from(insert(
                    Kind::Texture,
                    p.device_create_texture.unwrap()(device, &descriptor),
                ))
            }
            TEXTURE_VIEW => {
                let texture = get(r.u32(), Kind::Texture);
                let descriptor = WGPUTextureViewDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label: label(&mut r),
                    format: r.u32(),
                    dimension: r.u32(),
                    baseMipLevel: r.u32(),
                    mipLevelCount: r.u32(),
                    baseArrayLayer: r.u32(),
                    arrayLayerCount: r.u32(),
                    aspect: r.u32(),
                    usage: r.u64(),
                };
                f64::from(insert(
                    Kind::TextureView,
                    p.texture_create_view.unwrap()(texture, &descriptor),
                ))
            }
            TEXTURE_DESTROY => {
                p.texture_destroy.unwrap()(get(r.u32(), Kind::Texture));
                0.0
            }
            CREATE_SAMPLER => {
                let device = get(r.u32(), Kind::Device);
                let descriptor = WGPUSamplerDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label: label(&mut r),
                    addressModeU: r.u32(),
                    addressModeV: r.u32(),
                    addressModeW: r.u32(),
                    magFilter: r.u32(),
                    minFilter: r.u32(),
                    mipmapFilter: r.u32(),
                    lodMinClamp: r.f32(),
                    lodMaxClamp: r.f32(),
                    compare: r.u32(),
                    maxAnisotropy: r.u32().min(u32::from(u16::MAX)) as u16,
                };
                f64::from(insert(
                    Kind::Sampler,
                    p.device_create_sampler.unwrap()(device, &descriptor),
                ))
            }
            CREATE_BIND_GROUP_LAYOUT => {
                let device = get(r.u32(), Kind::Device);
                let label = label(&mut r);
                let count = r.usize();
                let mut entries = Vec::with_capacity(count);
                let mut chains: Vec<Box<WGPUExternalTextureBindingLayout>> = Vec::new();
                for _ in 0..count {
                    let mut entry: WGPUBindGroupLayoutEntry = zeroed();
                    entry.binding = r.u32();
                    entry.visibility = r.u64();
                    if r.bool() != 0 {
                        entry.buffer.r#type = r.u32();
                        entry.buffer.hasDynamicOffset = r.bool();
                        entry.buffer.minBindingSize = r.u64();
                    }
                    if r.bool() != 0 {
                        entry.sampler.r#type = r.u32();
                    }
                    if r.bool() != 0 {
                        entry.texture.sampleType = r.u32();
                        entry.texture.viewDimension = r.u32();
                        entry.texture.multisampled = r.bool();
                    }
                    if r.bool() != 0 {
                        entry.storageTexture.access = r.u32();
                        entry.storageTexture.format = r.u32();
                        entry.storageTexture.viewDimension = r.u32();
                    }
                    if r.bool() != 0 {
                        let mut chain = Box::new(WGPUExternalTextureBindingLayout {
                            chain: WGPUChainedStruct {
                                next: core::ptr::null_mut(),
                                sType: WGPUSType_ExternalTextureBindingLayout,
                            },
                        });
                        entry.nextInChain = (&raw mut *chain).cast();
                        chains.push(chain);
                    }
                    entries.push(entry);
                }
                let descriptor = WGPUBindGroupLayoutDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label,
                    entryCount: entries.len(),
                    entries: entries.as_ptr(),
                };
                f64::from(insert(
                    Kind::BindGroupLayout,
                    p.device_create_bind_group_layout.unwrap()(device, &descriptor),
                ))
            }
            CREATE_PIPELINE_LAYOUT => {
                let device = get(r.u32(), Kind::Device);
                let label = label(&mut r);
                let layouts: Vec<WGPUBindGroupLayout> = (0..r.usize())
                    .map(|_| get(r.u32(), Kind::BindGroupLayout))
                    .collect();
                let descriptor = WGPUPipelineLayoutDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label,
                    bindGroupLayoutCount: layouts.len(),
                    bindGroupLayouts: layouts.as_ptr(),
                    immediateSize: r.u32(),
                };
                f64::from(insert(
                    Kind::PipelineLayout,
                    p.device_create_pipeline_layout.unwrap()(device, &descriptor),
                ))
            }
            CREATE_BIND_GROUP => {
                let device = get(r.u32(), Kind::Device);
                let label = label(&mut r);
                let layout = get(r.u32(), Kind::BindGroupLayout);
                let count = r.usize();
                let mut entries = Vec::with_capacity(count);
                let mut chains: Vec<Box<WGPUExternalTextureBindingEntry>> = Vec::new();
                for _ in 0..count {
                    let mut entry: WGPUBindGroupEntry = zeroed();
                    entry.binding = r.u32();
                    let kind = r.u32();
                    let id = r.u32();
                    entry.offset = r.u64();
                    entry.size = r.u64();
                    match kind {
                        0 => entry.buffer = get(id, Kind::Buffer),
                        1 => entry.sampler = get(id, Kind::Sampler),
                        3 => {
                            let mut chain = Box::new(WGPUExternalTextureBindingEntry {
                                chain: WGPUChainedStruct {
                                    next: core::ptr::null_mut(),
                                    sType: WGPUSType_ExternalTextureBindingEntry,
                                },
                                externalTexture: get(id, Kind::ExternalTexture),
                            });
                            entry.nextInChain = (&raw mut *chain).cast();
                            chains.push(chain);
                        }
                        _ => entry.textureView = get(id, Kind::TextureView),
                    }
                    entries.push(entry);
                }
                let descriptor = WGPUBindGroupDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label,
                    layout,
                    entryCount: entries.len(),
                    entries: entries.as_ptr(),
                };
                f64::from(insert(
                    Kind::BindGroup,
                    p.device_create_bind_group.unwrap()(device, &descriptor),
                ))
            }
            CREATE_SHADER_MODULE => {
                let device = get(r.u32(), Kind::Device);
                let label = label(&mut r);
                let code = r.str();
                let mut source = WGPUShaderSourceWGSL {
                    chain: WGPUChainedStruct {
                        next: core::ptr::null_mut(),
                        sType: WGPUSType_ShaderSourceWGSL,
                    },
                    code: view(code),
                };
                let descriptor = WGPUShaderModuleDescriptor {
                    nextInChain: (&raw mut source).cast(),
                    label,
                };
                f64::from(insert(
                    Kind::ShaderModule,
                    p.device_create_shader_module.unwrap()(device, &descriptor),
                ))
            }
            COMPILATION_INFO => {
                let token = r.f64();
                let module = get(r.u32(), Kind::ShaderModule);
                p.shader_module_get_compilation_info.unwrap()(
                    module,
                    WGPUCompilationInfoCallbackInfo {
                        nextInChain: core::ptr::null_mut(),
                        mode: WGPUCallbackMode_AllowProcessEvents,
                        callback: Some(compilation_done),
                        userdata1: userdata(token),
                        userdata2: core::ptr::null_mut(),
                    },
                );
                0.0
            }
            CREATE_COMPUTE_PIPELINE => {
                let token = r.f64();
                let device = get(r.u32(), Kind::Device);
                compute_pipeline(&mut r, |descriptor| {
                    if token == 0.0 {
                        f64::from(insert(
                            Kind::ComputePipeline,
                            p.device_create_compute_pipeline.unwrap()(device, descriptor),
                        ))
                    } else {
                        p.device_create_compute_pipeline_async.unwrap()(
                            device,
                            descriptor,
                            WGPUCreateComputePipelineAsyncCallbackInfo {
                                nextInChain: core::ptr::null_mut(),
                                mode: WGPUCallbackMode_AllowProcessEvents,
                                callback: Some(compute_pipeline_done),
                                userdata1: userdata(token),
                                userdata2: core::ptr::null_mut(),
                            },
                        );
                        0.0
                    }
                })
            }
            CREATE_RENDER_PIPELINE => {
                let token = r.f64();
                let device = get(r.u32(), Kind::Device);
                render_pipeline(&mut r, |descriptor| {
                    if token == 0.0 {
                        f64::from(insert(
                            Kind::RenderPipeline,
                            p.device_create_render_pipeline.unwrap()(device, descriptor),
                        ))
                    } else {
                        p.device_create_render_pipeline_async.unwrap()(
                            device,
                            descriptor,
                            WGPUCreateRenderPipelineAsyncCallbackInfo {
                                nextInChain: core::ptr::null_mut(),
                                mode: WGPUCallbackMode_AllowProcessEvents,
                                callback: Some(render_pipeline_done),
                                userdata1: userdata(token),
                                userdata2: core::ptr::null_mut(),
                            },
                        );
                        0.0
                    }
                })
            }
            PIPELINE_BIND_GROUP_LAYOUT => {
                let id = r.u32();
                let index = r.u32();
                let layout = match crate::kind_of(id) {
                    Some(Kind::ComputePipeline) => p
                        .compute_pipeline_get_bind_group_layout
                        .unwrap()(
                        get(id, Kind::ComputePipeline), index
                    ),
                    Some(Kind::RenderPipeline) => p.render_pipeline_get_bind_group_layout.unwrap()(
                        get(id, Kind::RenderPipeline),
                        index,
                    ),
                    _ => core::ptr::null_mut(),
                };
                f64::from(insert(Kind::BindGroupLayout, layout))
            }
            CREATE_COMMAND_ENCODER => {
                let device = get(r.u32(), Kind::Device);
                let descriptor = WGPUCommandEncoderDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label: label(&mut r),
                };
                f64::from(insert(
                    Kind::CommandEncoder,
                    p.device_create_command_encoder.unwrap()(device, &descriptor),
                ))
            }
            BEGIN_COMPUTE_PASS => {
                let encoder = get(r.u32(), Kind::CommandEncoder);
                let label = label(&mut r);
                let writes = timestamp_writes(&mut r);
                let descriptor = WGPUComputePassDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label,
                    timestampWrites: writes.as_ref().map_or(core::ptr::null(), |w| w),
                };
                f64::from(insert(
                    Kind::ComputePassEncoder,
                    p.command_encoder_begin_compute_pass.unwrap()(encoder, &descriptor),
                ))
            }
            BEGIN_RENDER_PASS => {
                let encoder = get(r.u32(), Kind::CommandEncoder);
                let label = label(&mut r);
                let count = r.usize();
                let mut attachments = Vec::with_capacity(count);
                for _ in 0..count {
                    let view_id = r.u32();
                    attachments.push(WGPURenderPassColorAttachment {
                        nextInChain: core::ptr::null_mut(),
                        view: get(view_id, Kind::TextureView),
                        depthSlice: r.u32(),
                        resolveTarget: get(r.u32(), Kind::TextureView),
                        loadOp: r.u32(),
                        storeOp: r.u32(),
                        clearValue: WGPUColor {
                            r: r.f64(),
                            g: r.f64(),
                            b: r.f64(),
                            a: r.f64(),
                        },
                    });
                }
                let has_depth = r.bool() != 0;
                let depth = WGPURenderPassDepthStencilAttachment {
                    nextInChain: core::ptr::null_mut(),
                    view: get(r.u32(), Kind::TextureView),
                    depthLoadOp: r.u32(),
                    depthStoreOp: r.u32(),
                    depthClearValue: r.f32(),
                    depthReadOnly: r.bool(),
                    stencilLoadOp: r.u32(),
                    stencilStoreOp: r.u32(),
                    stencilClearValue: r.u32(),
                    stencilReadOnly: r.bool(),
                };
                let occlusion = get(r.u32(), Kind::QuerySet);
                let writes = timestamp_writes(&mut r);
                let max_draw_count = r.u64();
                let mut max = WGPURenderPassMaxDrawCount {
                    chain: WGPUChainedStruct {
                        next: core::ptr::null_mut(),
                        sType: WGPUSType_RenderPassMaxDrawCount,
                    },
                    maxDrawCount: max_draw_count,
                };
                let descriptor = WGPURenderPassDescriptor {
                    nextInChain: (&raw mut max).cast(),
                    label,
                    colorAttachmentCount: attachments.len(),
                    colorAttachments: attachments.as_ptr(),
                    depthStencilAttachment: if has_depth { &depth } else { core::ptr::null() },
                    occlusionQuerySet: occlusion,
                    timestampWrites: writes.as_ref().map_or(core::ptr::null(), |w| w),
                };
                f64::from(insert(
                    Kind::RenderPassEncoder,
                    p.command_encoder_begin_render_pass.unwrap()(encoder, &descriptor),
                ))
            }
            COPY_BUFFER_TO_BUFFER => {
                let encoder = get(r.u32(), Kind::CommandEncoder);
                let source = get(r.u32(), Kind::Buffer);
                let source_offset = r.u64();
                let destination = get(r.u32(), Kind::Buffer);
                let destination_offset = r.u64();
                let size = r.u64();
                p.command_encoder_copy_buffer_to_buffer.unwrap()(
                    encoder,
                    source,
                    source_offset,
                    destination,
                    destination_offset,
                    size,
                );
                0.0
            }
            COPY_BUFFER_TO_TEXTURE => {
                let encoder = get(r.u32(), Kind::CommandEncoder);
                let buffer = get(r.u32(), Kind::Buffer);
                let layout = texel_layout(&mut r);
                let source = WGPUTexelCopyBufferInfo { layout, buffer };
                let destination = texel_copy_texture(&mut r);
                let size = extent(&mut r);
                p.command_encoder_copy_buffer_to_texture.unwrap()(
                    encoder,
                    &source,
                    &destination,
                    &size,
                );
                0.0
            }
            COPY_TEXTURE_TO_BUFFER => {
                let encoder = get(r.u32(), Kind::CommandEncoder);
                let source = texel_copy_texture(&mut r);
                let buffer = get(r.u32(), Kind::Buffer);
                let layout = texel_layout(&mut r);
                let destination = WGPUTexelCopyBufferInfo { layout, buffer };
                let size = extent(&mut r);
                p.command_encoder_copy_texture_to_buffer.unwrap()(
                    encoder,
                    &source,
                    &destination,
                    &size,
                );
                0.0
            }
            COPY_TEXTURE_TO_TEXTURE => {
                let encoder = get(r.u32(), Kind::CommandEncoder);
                let source = texel_copy_texture(&mut r);
                let destination = texel_copy_texture(&mut r);
                let size = extent(&mut r);
                p.command_encoder_copy_texture_to_texture.unwrap()(
                    encoder,
                    &source,
                    &destination,
                    &size,
                );
                0.0
            }
            CLEAR_BUFFER => {
                let encoder = get(r.u32(), Kind::CommandEncoder);
                let buffer = get(r.u32(), Kind::Buffer);
                let offset = r.u64();
                let size = r.u64();
                p.command_encoder_clear_buffer.unwrap()(encoder, buffer, offset, size);
                0.0
            }
            RESOLVE_QUERY_SET => {
                let encoder = get(r.u32(), Kind::CommandEncoder);
                let set = get(r.u32(), Kind::QuerySet);
                let first = r.u32();
                let count = r.u32();
                let destination = get(r.u32(), Kind::Buffer);
                let offset = r.u64();
                p.command_encoder_resolve_query_set.unwrap()(
                    encoder,
                    set,
                    first,
                    count,
                    destination,
                    offset,
                );
                0.0
            }
            ENCODER_FINISH => {
                let encoder = get(r.u32(), Kind::CommandEncoder);
                let descriptor = WGPUCommandBufferDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label: label(&mut r),
                };
                f64::from(insert(
                    Kind::CommandBuffer,
                    p.command_encoder_finish.unwrap()(encoder, &descriptor),
                ))
            }
            PUSH_DEBUG_GROUP | INSERT_DEBUG_MARKER | POP_DEBUG_GROUP => {
                let id = r.u32();
                let label = label(&mut r);
                match (encoder_kind(id), op) {
                    (Some(Kind::CommandEncoder), PUSH_DEBUG_GROUP) => {
                        p.command_encoder_push_debug_group.unwrap()(
                            get(id, Kind::CommandEncoder),
                            label,
                        )
                    }
                    (Some(Kind::CommandEncoder), INSERT_DEBUG_MARKER) => {
                        p.command_encoder_insert_debug_marker.unwrap()(
                            get(id, Kind::CommandEncoder),
                            label,
                        )
                    }
                    (Some(Kind::CommandEncoder), _) => {
                        p.command_encoder_pop_debug_group.unwrap()(get(id, Kind::CommandEncoder))
                    }
                    (Some(Kind::ComputePassEncoder), PUSH_DEBUG_GROUP) => {
                        p.compute_pass_encoder_push_debug_group.unwrap()(
                            get(id, Kind::ComputePassEncoder),
                            label,
                        )
                    }
                    (Some(Kind::ComputePassEncoder), INSERT_DEBUG_MARKER) => {
                        p.compute_pass_encoder_insert_debug_marker.unwrap()(
                            get(id, Kind::ComputePassEncoder),
                            label,
                        )
                    }
                    (Some(Kind::ComputePassEncoder), _) => {
                        p.compute_pass_encoder_pop_debug_group.unwrap()(get(
                            id,
                            Kind::ComputePassEncoder,
                        ))
                    }
                    (Some(Kind::RenderPassEncoder), PUSH_DEBUG_GROUP) => {
                        p.render_pass_encoder_push_debug_group.unwrap()(
                            get(id, Kind::RenderPassEncoder),
                            label,
                        )
                    }
                    (Some(Kind::RenderPassEncoder), INSERT_DEBUG_MARKER) => {
                        p.render_pass_encoder_insert_debug_marker.unwrap()(
                            get(id, Kind::RenderPassEncoder),
                            label,
                        )
                    }
                    (Some(Kind::RenderPassEncoder), _) => {
                        p.render_pass_encoder_pop_debug_group.unwrap()(get(
                            id,
                            Kind::RenderPassEncoder,
                        ))
                    }
                    (Some(Kind::RenderBundleEncoder), PUSH_DEBUG_GROUP) => {
                        p.render_bundle_encoder_push_debug_group.unwrap()(
                            get(id, Kind::RenderBundleEncoder),
                            label,
                        )
                    }
                    (Some(Kind::RenderBundleEncoder), INSERT_DEBUG_MARKER) => {
                        p.render_bundle_encoder_insert_debug_marker.unwrap()(
                            get(id, Kind::RenderBundleEncoder),
                            label,
                        )
                    }
                    (Some(Kind::RenderBundleEncoder), _) => {
                        p.render_bundle_encoder_pop_debug_group.unwrap()(get(
                            id,
                            Kind::RenderBundleEncoder,
                        ))
                    }
                    _ => {}
                }
                0.0
            }
            SET_PIPELINE => {
                let id = r.u32();
                let pipeline = r.u32();
                match encoder_kind(id) {
                    Some(Kind::ComputePassEncoder) => p.compute_pass_encoder_set_pipeline.unwrap()(
                        get(id, Kind::ComputePassEncoder),
                        get(pipeline, Kind::ComputePipeline),
                    ),
                    Some(Kind::RenderPassEncoder) => p.render_pass_encoder_set_pipeline.unwrap()(
                        get(id, Kind::RenderPassEncoder),
                        get(pipeline, Kind::RenderPipeline),
                    ),
                    Some(Kind::RenderBundleEncoder) => {
                        p.render_bundle_encoder_set_pipeline.unwrap()(
                            get(id, Kind::RenderBundleEncoder),
                            get(pipeline, Kind::RenderPipeline),
                        )
                    }
                    _ => {}
                }
                0.0
            }
            SET_IMMEDIATES => {
                let id = r.u32();
                let offset = r.u32();
                let bytes = data.as_ptr().cast();
                match encoder_kind(id) {
                    Some(Kind::ComputePassEncoder) => {
                        p.compute_pass_encoder_set_immediates.unwrap()(
                            get(id, Kind::ComputePassEncoder),
                            offset,
                            bytes,
                            data.len(),
                        )
                    }
                    Some(Kind::RenderPassEncoder) => p.render_pass_encoder_set_immediates.unwrap()(
                        get(id, Kind::RenderPassEncoder),
                        offset,
                        bytes,
                        data.len(),
                    ),
                    Some(Kind::RenderBundleEncoder) => {
                        p.render_bundle_encoder_set_immediates.unwrap()(
                            get(id, Kind::RenderBundleEncoder),
                            offset,
                            bytes,
                            data.len(),
                        )
                    }
                    _ => {}
                }
                0.0
            }
            SET_BIND_GROUP => {
                let id = r.u32();
                let index = r.u32();
                let group = get(r.u32(), Kind::BindGroup);
                let offsets = dynamic_offsets(&mut r);
                match encoder_kind(id) {
                    Some(Kind::ComputePassEncoder) => {
                        p.compute_pass_encoder_set_bind_group.unwrap()(
                            get(id, Kind::ComputePassEncoder),
                            index,
                            group,
                            offsets.len(),
                            offsets.as_ptr(),
                        )
                    }
                    Some(Kind::RenderPassEncoder) => p.render_pass_encoder_set_bind_group.unwrap()(
                        get(id, Kind::RenderPassEncoder),
                        index,
                        group,
                        offsets.len(),
                        offsets.as_ptr(),
                    ),
                    Some(Kind::RenderBundleEncoder) => {
                        p.render_bundle_encoder_set_bind_group.unwrap()(
                            get(id, Kind::RenderBundleEncoder),
                            index,
                            group,
                            offsets.len(),
                            offsets.as_ptr(),
                        )
                    }
                    _ => {}
                }
                0.0
            }
            DISPATCH => {
                let pass = get(r.u32(), Kind::ComputePassEncoder);
                p.compute_pass_encoder_dispatch_workgroups.unwrap()(
                    pass,
                    r.u32(),
                    r.u32(),
                    r.u32(),
                );
                0.0
            }
            DISPATCH_INDIRECT => {
                let pass = get(r.u32(), Kind::ComputePassEncoder);
                let buffer = get(r.u32(), Kind::Buffer);
                p.compute_pass_encoder_dispatch_workgroups_indirect.unwrap()(pass, buffer, r.u64());
                0.0
            }
            PASS_END => {
                let id = r.u32();
                match encoder_kind(id) {
                    Some(Kind::ComputePassEncoder) => {
                        p.compute_pass_encoder_end.unwrap()(get(id, Kind::ComputePassEncoder))
                    }
                    Some(Kind::RenderPassEncoder) => {
                        p.render_pass_encoder_end.unwrap()(get(id, Kind::RenderPassEncoder))
                    }
                    _ => {}
                }
                0.0
            }
            SET_VERTEX_BUFFER => {
                let id = r.u32();
                let slot = r.u32();
                let buffer = get(r.u32(), Kind::Buffer);
                let offset = r.u64();
                let size = r.u64();
                match encoder_kind(id) {
                    Some(Kind::RenderPassEncoder) => {
                        p.render_pass_encoder_set_vertex_buffer.unwrap()(
                            get(id, Kind::RenderPassEncoder),
                            slot,
                            buffer,
                            offset,
                            size,
                        )
                    }
                    Some(Kind::RenderBundleEncoder) => {
                        p.render_bundle_encoder_set_vertex_buffer.unwrap()(
                            get(id, Kind::RenderBundleEncoder),
                            slot,
                            buffer,
                            offset,
                            size,
                        )
                    }
                    _ => {}
                }
                0.0
            }
            SET_INDEX_BUFFER => {
                let id = r.u32();
                let buffer = get(r.u32(), Kind::Buffer);
                let format = r.u32();
                let offset = r.u64();
                let size = r.u64();
                match encoder_kind(id) {
                    Some(Kind::RenderPassEncoder) => {
                        p.render_pass_encoder_set_index_buffer.unwrap()(
                            get(id, Kind::RenderPassEncoder),
                            buffer,
                            format,
                            offset,
                            size,
                        )
                    }
                    Some(Kind::RenderBundleEncoder) => {
                        p.render_bundle_encoder_set_index_buffer.unwrap()(
                            get(id, Kind::RenderBundleEncoder),
                            buffer,
                            format,
                            offset,
                            size,
                        )
                    }
                    _ => {}
                }
                0.0
            }
            DRAW => {
                let id = r.u32();
                let (a, b, c, d) = (r.u32(), r.u32(), r.u32(), r.u32());
                match encoder_kind(id) {
                    Some(Kind::RenderPassEncoder) => p.render_pass_encoder_draw.unwrap()(
                        get(id, Kind::RenderPassEncoder),
                        a,
                        b,
                        c,
                        d,
                    ),
                    Some(Kind::RenderBundleEncoder) => p.render_bundle_encoder_draw.unwrap()(
                        get(id, Kind::RenderBundleEncoder),
                        a,
                        b,
                        c,
                        d,
                    ),
                    _ => {}
                }
                0.0
            }
            DRAW_INDEXED => {
                let id = r.u32();
                let (a, b, c, d, e) = (r.u32(), r.u32(), r.u32(), r.i32(), r.u32());
                match encoder_kind(id) {
                    Some(Kind::RenderPassEncoder) => p.render_pass_encoder_draw_indexed.unwrap()(
                        get(id, Kind::RenderPassEncoder),
                        a,
                        b,
                        c,
                        d,
                        e,
                    ),
                    Some(Kind::RenderBundleEncoder) => {
                        p.render_bundle_encoder_draw_indexed.unwrap()(
                            get(id, Kind::RenderBundleEncoder),
                            a,
                            b,
                            c,
                            d,
                            e,
                        )
                    }
                    _ => {}
                }
                0.0
            }
            DRAW_INDIRECT | DRAW_INDEXED_INDIRECT => {
                let id = r.u32();
                let buffer = get(r.u32(), Kind::Buffer);
                let offset = r.u64();
                match (encoder_kind(id), op) {
                    (Some(Kind::RenderPassEncoder), DRAW_INDIRECT) => {
                        p.render_pass_encoder_draw_indirect.unwrap()(
                            get(id, Kind::RenderPassEncoder),
                            buffer,
                            offset,
                        )
                    }
                    (Some(Kind::RenderPassEncoder), _) => {
                        p.render_pass_encoder_draw_indexed_indirect.unwrap()(
                            get(id, Kind::RenderPassEncoder),
                            buffer,
                            offset,
                        )
                    }
                    (Some(Kind::RenderBundleEncoder), DRAW_INDIRECT) => {
                        p.render_bundle_encoder_draw_indirect.unwrap()(
                            get(id, Kind::RenderBundleEncoder),
                            buffer,
                            offset,
                        )
                    }
                    (Some(Kind::RenderBundleEncoder), _) => {
                        p.render_bundle_encoder_draw_indexed_indirect.unwrap()(
                            get(id, Kind::RenderBundleEncoder),
                            buffer,
                            offset,
                        )
                    }
                    _ => {}
                }
                0.0
            }
            SET_VIEWPORT => {
                let pass = get(r.u32(), Kind::RenderPassEncoder);
                let (x, y, width, height, min, max) =
                    (r.f32(), r.f32(), r.f32(), r.f32(), r.f32(), r.f32());
                p.render_pass_encoder_set_viewport.unwrap()(pass, x, y, width, height, min, max);
                0.0
            }
            SET_SCISSOR_RECT => {
                let pass = get(r.u32(), Kind::RenderPassEncoder);
                let (x, y, width, height) = (r.u32(), r.u32(), r.u32(), r.u32());
                p.render_pass_encoder_set_scissor_rect.unwrap()(pass, x, y, width, height);
                0.0
            }
            SET_BLEND_CONSTANT => {
                let pass = get(r.u32(), Kind::RenderPassEncoder);
                let color = WGPUColor {
                    r: r.f64(),
                    g: r.f64(),
                    b: r.f64(),
                    a: r.f64(),
                };
                p.render_pass_encoder_set_blend_constant.unwrap()(pass, &color);
                0.0
            }
            SET_STENCIL_REFERENCE => {
                let pass = get(r.u32(), Kind::RenderPassEncoder);
                p.render_pass_encoder_set_stencil_reference.unwrap()(pass, r.u32());
                0.0
            }
            BEGIN_OCCLUSION_QUERY => {
                let pass = get(r.u32(), Kind::RenderPassEncoder);
                p.render_pass_encoder_begin_occlusion_query.unwrap()(pass, r.u32());
                0.0
            }
            END_OCCLUSION_QUERY => {
                p.render_pass_encoder_end_occlusion_query.unwrap()(get(
                    r.u32(),
                    Kind::RenderPassEncoder,
                ));
                0.0
            }
            EXECUTE_BUNDLES => {
                let pass = get(r.u32(), Kind::RenderPassEncoder);
                let bundles: Vec<WGPURenderBundle> = (0..r.usize())
                    .map(|_| get(r.u32(), Kind::RenderBundle))
                    .collect();
                p.render_pass_encoder_execute_bundles.unwrap()(
                    pass,
                    bundles.len(),
                    bundles.as_ptr(),
                );
                0.0
            }
            CREATE_RENDER_BUNDLE_ENCODER => {
                let device = get(r.u32(), Kind::Device);
                let label = label(&mut r);
                let formats = texture_format_list(&mut r);
                let descriptor = WGPURenderBundleEncoderDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label,
                    colorFormatCount: formats.len(),
                    colorFormats: formats.as_ptr(),
                    depthStencilFormat: r.u32(),
                    sampleCount: r.u32(),
                    depthReadOnly: r.bool(),
                    stencilReadOnly: r.bool(),
                };
                f64::from(insert(
                    Kind::RenderBundleEncoder,
                    p.device_create_render_bundle_encoder.unwrap()(device, &descriptor),
                ))
            }
            BUNDLE_FINISH => {
                let encoder = get(r.u32(), Kind::RenderBundleEncoder);
                let descriptor = WGPURenderBundleDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label: label(&mut r),
                };
                f64::from(insert(
                    Kind::RenderBundle,
                    p.render_bundle_encoder_finish.unwrap()(encoder, &descriptor),
                ))
            }
            QUEUE_SUBMIT => {
                let queue = get(r.u32(), Kind::Queue);
                let buffers: Vec<WGPUCommandBuffer> = (0..r.usize())
                    .map(|_| get(r.u32(), Kind::CommandBuffer))
                    .collect();
                p.queue_submit.unwrap()(queue, buffers.len(), buffers.as_ptr());
                0.0
            }
            QUEUE_WRITE_BUFFER => {
                let queue = get(r.u32(), Kind::Queue);
                let buffer = get(r.u32(), Kind::Buffer);
                let offset = r.u64();
                p.queue_write_buffer.unwrap()(
                    queue,
                    buffer,
                    offset,
                    data.as_ptr().cast(),
                    data.len(),
                );
                0.0
            }
            QUEUE_WRITE_TEXTURE => {
                let queue = get(r.u32(), Kind::Queue);
                let destination = texel_copy_texture(&mut r);
                let layout = texel_layout(&mut r);
                let size = extent(&mut r);
                p.queue_write_texture.unwrap()(
                    queue,
                    &destination,
                    data.as_ptr().cast(),
                    data.len(),
                    &layout,
                    &size,
                );
                0.0
            }
            QUEUE_WORK_DONE => {
                let token = r.f64();
                let queue = get(r.u32(), Kind::Queue);
                p.queue_on_submitted_work_done.unwrap()(
                    queue,
                    WGPUQueueWorkDoneCallbackInfo {
                        nextInChain: core::ptr::null_mut(),
                        mode: WGPUCallbackMode_AllowProcessEvents,
                        callback: Some(work_done),
                        userdata1: userdata(token),
                        userdata2: core::ptr::null_mut(),
                    },
                );
                0.0
            }
            CREATE_QUERY_SET => {
                let device = get(r.u32(), Kind::Device);
                let descriptor = WGPUQuerySetDescriptor {
                    nextInChain: core::ptr::null_mut(),
                    label: label(&mut r),
                    r#type: r.u32(),
                    count: r.u32(),
                };
                f64::from(insert(
                    Kind::QuerySet,
                    p.device_create_query_set.unwrap()(device, &descriptor),
                ))
            }
            QUERY_SET_DESTROY => {
                p.query_set_destroy.unwrap()(get(r.u32(), Kind::QuerySet));
                0.0
            }
            PUSH_ERROR_SCOPE => {
                let device = get(r.u32(), Kind::Device);
                p.device_push_error_scope.unwrap()(device, r.u32());
                0.0
            }
            POP_ERROR_SCOPE => {
                let token = r.f64();
                let device = get(r.u32(), Kind::Device);
                p.device_pop_error_scope.unwrap()(
                    device,
                    WGPUPopErrorScopeCallbackInfo {
                        nextInChain: core::ptr::null_mut(),
                        mode: WGPUCallbackMode_AllowProcessEvents,
                        callback: Some(scope_done),
                        userdata1: userdata(token),
                        userdata2: core::ptr::null_mut(),
                    },
                );
                0.0
            }
            INJECT_ERROR => {
                let device = get(r.u32(), Kind::Device);
                let kind = r.u32();
                p.device_inject_error.unwrap()(device, kind, view(r.str()));
                0.0
            }
            READ_TEXTURE => read_texture(shared, &mut r, data),
            IMPORT_EXTERNAL_TEXTURE => import_external_texture(shared, &mut r, data),
            EXPIRE_EXTERNAL_TEXTURE => {
                let texture = get(r.u32(), Kind::ExternalTexture);
                if !texture.is_null() {
                    if r.bool() != 0 {
                        p.external_texture_refresh.unwrap()(texture);
                    } else {
                        p.external_texture_expire.unwrap()(texture);
                    }
                }
                0.0
            }
            COPY_EXTERNAL_IMAGE => copy_external_image(shared, &mut r, data),
            PRESENT => crate::present::present(&mut r),
            _ => 0.0,
        }
    };
    w.copy_into(out);
    result
}

unsafe extern "C" fn sync_map_done(
    status: WGPUMapAsyncStatus,
    _: WGPUStringView,
    userdata1: *mut c_void,
    _: *mut c_void,
) {
    unsafe { *userdata1.cast::<WGPUMapAsyncStatus>() = status };
}

unsafe fn copy_external_image(shared: &crate::Shared, r: &mut Reader, data: &[u8]) -> f64 {
    let p = &shared.procs;
    let device = get(r.u32(), Kind::Device);
    let queue = get(r.u32(), Kind::Queue);
    let destination = texel_copy_texture(r);
    let size = extent(r);
    let flip_y = r.u32();
    let premultiplied = r.u32() != 0;
    if device.is_null() || queue.is_null() {
        return 0.0;
    }
    let source_size = WGPUExtent3D {
        width: size.width.max(1),
        height: size.height.max(1),
        depthOrArrayLayers: 1,
    };
    unsafe {
        let descriptor = WGPUTextureDescriptor {
            nextInChain: core::ptr::null_mut(),
            label: view(""),
            usage: WGPUTextureUsage_CopyDst
                | WGPUTextureUsage_CopySrc
                | WGPUTextureUsage_TextureBinding,
            dimension: WGPUTextureDimension_2D,
            size: source_size,
            format: WGPUTextureFormat_RGBA8Unorm,
            mipLevelCount: 1,
            sampleCount: 1,
            viewFormatCount: 0,
            viewFormats: core::ptr::null(),
        };
        let staging = p.device_create_texture.unwrap()(device, &descriptor);
        let source = WGPUTexelCopyTextureInfo {
            texture: staging,
            mipLevel: 0,
            origin: WGPUOrigin3D { x: 0, y: 0, z: 0 },
            aspect: WGPUTextureAspect_All,
        };
        if size.width > 0 && size.height > 0 {
            let layout = WGPUTexelCopyBufferLayout {
                offset: 0,
                bytesPerRow: size.width * 4,
                rowsPerImage: size.height,
            };
            p.queue_write_texture.unwrap()(
                queue,
                &source,
                data.as_ptr().cast(),
                data.len(),
                &layout,
                &source_size,
            );
        }
        let options = WGPUCopyTextureForBrowserOptions {
            nextInChain: core::ptr::null_mut(),
            flipY: flip_y,
            needsColorSpaceConversion: 0,
            srcAlphaMode: WGPUAlphaMode_Unpremultiplied,
            srcTransferFunctionParameters: core::ptr::null(),
            conversionMatrix: core::ptr::null(),
            dstTransferFunctionParameters: core::ptr::null(),
            dstAlphaMode: if premultiplied {
                WGPUAlphaMode_Premultiplied
            } else {
                WGPUAlphaMode_Unpremultiplied
            },
            internalUsage: 0,
        };
        p.queue_copy_texture_for_browser.unwrap()(queue, &source, &destination, &size, &options);
        p.texture_release.unwrap()(staging);
    }
    1.0
}

unsafe fn import_external_texture(shared: &crate::Shared, r: &mut Reader, data: &[u8]) -> f64 {
    let p = &shared.procs;
    let device = get(r.u32(), Kind::Device);
    let queue = get(r.u32(), Kind::Queue);
    let label = label(r);
    let width = r.u32();
    let height = r.u32();
    if device.is_null() || queue.is_null() {
        return 0.0;
    }
    let size = WGPUExtent3D {
        width: width.max(1),
        height: height.max(1),
        depthOrArrayLayers: 1,
    };
    unsafe {
        let descriptor = WGPUTextureDescriptor {
            nextInChain: core::ptr::null_mut(),
            label: view(""),
            usage: WGPUTextureUsage_CopyDst | WGPUTextureUsage_TextureBinding,
            dimension: WGPUTextureDimension_2D,
            size,
            format: WGPUTextureFormat_RGBA8Unorm,
            mipLevelCount: 1,
            sampleCount: 1,
            viewFormatCount: 0,
            viewFormats: core::ptr::null(),
        };
        let texture = p.device_create_texture.unwrap()(device, &descriptor);
        if width > 0 && height > 0 {
            let destination = WGPUTexelCopyTextureInfo {
                texture,
                mipLevel: 0,
                origin: WGPUOrigin3D { x: 0, y: 0, z: 0 },
                aspect: WGPUTextureAspect_All,
            };
            let layout = WGPUTexelCopyBufferLayout {
                offset: 0,
                bytesPerRow: width * 4,
                rowsPerImage: height,
            };
            p.queue_write_texture.unwrap()(
                queue,
                &destination,
                data.as_ptr().cast(),
                data.len(),
                &layout,
                &size,
            );
        }
        let plane = p.texture_create_view.unwrap()(texture, core::ptr::null());
        let transfer = [1.0f32, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0];
        let gamut = [1.0f32, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
        let extent = WGPUExtent2D {
            width: size.width,
            height: size.height,
        };
        let external = WGPUExternalTextureDescriptor {
            nextInChain: core::ptr::null_mut(),
            label,
            plane0: plane,
            plane1: core::ptr::null_mut(),
            cropOrigin: WGPUOrigin2D { x: 0, y: 0 },
            cropSize: extent,
            apparentSize: extent,
            doYuvToRgbConversionOnly: 1,
            yuvToRgbConversionMatrix: core::ptr::null(),
            srcTransferFunctionParameters: transfer.as_ptr(),
            dstTransferFunctionParameters: transfer.as_ptr(),
            gamutConversionMatrix: gamut.as_ptr(),
            mirrored: 0,
            rotation: WGPUExternalTextureRotation_Rotate0Degrees,
        };
        let handle = p.device_create_external_texture.unwrap()(device, &external);
        p.texture_view_release.unwrap()(plane);
        p.texture_release.unwrap()(texture);
        f64::from(insert(Kind::ExternalTexture, handle))
    }
}

unsafe fn read_texture(shared: &crate::Shared, r: &mut Reader, data: &mut [u8]) -> f64 {
    let p = &shared.procs;
    let device = get(r.u32(), Kind::Device);
    let queue = get(r.u32(), Kind::Queue);
    let texture = get(r.u32(), Kind::Texture);
    let width = r.u32();
    let height = r.u32();
    let row = width * r.u32();
    let stride = row.div_ceil(256) * 256;
    let size = u64::from(stride) * u64::from(height);
    if device.is_null()
        || queue.is_null()
        || texture.is_null()
        || data.len() < (row * height) as usize
    {
        return 0.0;
    }
    unsafe {
        let descriptor = WGPUBufferDescriptor {
            nextInChain: core::ptr::null_mut(),
            label: view(""),
            usage: WGPUBufferUsage_CopyDst | WGPUBufferUsage_MapRead,
            size,
            mappedAtCreation: 0,
        };
        p.device_push_error_scope.unwrap()(device, WGPUErrorFilter_Validation);
        let buffer = p.device_create_buffer.unwrap()(device, &descriptor);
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
        let source = WGPUTexelCopyTextureInfo {
            texture,
            mipLevel: 0,
            origin: WGPUOrigin3D { x: 0, y: 0, z: 0 },
            aspect: WGPUTextureAspect_All,
        };
        let destination = WGPUTexelCopyBufferInfo {
            layout: WGPUTexelCopyBufferLayout {
                offset: 0,
                bytesPerRow: stride,
                rowsPerImage: height,
            },
            buffer,
        };
        let extent = WGPUExtent3D {
            width,
            height,
            depthOrArrayLayers: 1,
        };
        p.command_encoder_copy_texture_to_buffer.unwrap()(encoder, &source, &destination, &extent);
        let commands = p.command_encoder_finish.unwrap()(encoder, core::ptr::null());
        p.queue_submit.unwrap()(queue, 1, &commands);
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
        let mut status: WGPUMapAsyncStatus = 0;
        let future = p.buffer_map_async.unwrap()(
            buffer,
            WGPUMapMode_Read,
            0,
            size as usize,
            WGPUBufferMapCallbackInfo {
                nextInChain: core::ptr::null_mut(),
                mode: WGPUCallbackMode_WaitAnyOnly,
                callback: Some(sync_map_done),
                userdata1: (&raw mut status).cast(),
                userdata2: core::ptr::null_mut(),
            },
        );
        let mut wait = WGPUFutureWaitInfo {
            future,
            completed: 0,
        };
        p.instance_wait_any.unwrap()(crate::instance(), 1, &mut wait, u64::MAX);
        let mut ok = status == WGPUMapAsyncStatus_Success;
        if ok {
            for y in 0..height as usize {
                let at = y * row as usize;
                ok &= p.buffer_read_mapped_range.unwrap()(
                    buffer,
                    y * stride as usize,
                    data[at..at + row as usize].as_mut_ptr().cast(),
                    row as usize,
                ) == WGPUStatus_Success;
            }
            p.buffer_unmap.unwrap()(buffer);
        }
        p.command_buffer_release.unwrap()(commands);
        p.command_encoder_release.unwrap()(encoder);
        p.buffer_destroy.unwrap()(buffer);
        p.buffer_release.unwrap()(buffer);
        if ok { 1.0 } else { 0.0 }
    }
}
