#![allow(
    non_camel_case_types,
    non_snake_case,
    non_upper_case_globals,
    dead_code
)]

use core::ffi::{c_char, c_void};

pub type WGPUAdapter = *mut c_void;
pub type WGPUBindGroup = *mut c_void;
pub type WGPUBindGroupLayout = *mut c_void;
pub type WGPUBuffer = *mut c_void;
pub type WGPUCommandBuffer = *mut c_void;
pub type WGPUCommandEncoder = *mut c_void;
pub type WGPUComputePassEncoder = *mut c_void;
pub type WGPUComputePipeline = *mut c_void;
pub type WGPUDevice = *mut c_void;
pub type WGPUExternalTexture = *mut c_void;
pub type WGPUInstance = *mut c_void;
pub type WGPUPipelineLayout = *mut c_void;
pub type WGPUQuerySet = *mut c_void;
pub type WGPUQueue = *mut c_void;
pub type WGPURenderBundle = *mut c_void;
pub type WGPURenderBundleEncoder = *mut c_void;
pub type WGPURenderPassEncoder = *mut c_void;
pub type WGPURenderPipeline = *mut c_void;
pub type WGPUResourceTable = *mut c_void;
pub type WGPUSampler = *mut c_void;
pub type WGPUShaderModule = *mut c_void;
pub type WGPUSharedBufferMemory = *mut c_void;
pub type WGPUSharedFence = *mut c_void;
pub type WGPUSharedTextureMemory = *mut c_void;
pub type WGPUSurface = *mut c_void;
pub type WGPUTexelBufferView = *mut c_void;
pub type WGPUTexture = *mut c_void;
pub type WGPUTextureView = *mut c_void;
pub type WGPUAdapterType = u32;
pub const WGPUAdapterType_DiscreteGPU: WGPUAdapterType = 0x00000001;
pub const WGPUAdapterType_IntegratedGPU: WGPUAdapterType = 0x00000002;
pub const WGPUAdapterType_CPU: WGPUAdapterType = 0x00000003;
pub const WGPUAdapterType_Unknown: WGPUAdapterType = 0x00000004;
pub type WGPUAddressMode = u32;
pub const WGPUAddressMode_Undefined: WGPUAddressMode = 0x00000000;
pub const WGPUAddressMode_ClampToEdge: WGPUAddressMode = 0x00000001;
pub const WGPUAddressMode_Repeat: WGPUAddressMode = 0x00000002;
pub const WGPUAddressMode_MirrorRepeat: WGPUAddressMode = 0x00000003;
pub type WGPUAlphaMode = u32;
pub const WGPUAlphaMode_Opaque: WGPUAlphaMode = 0x00000001;
pub const WGPUAlphaMode_Premultiplied: WGPUAlphaMode = 0x00000002;
pub const WGPUAlphaMode_Unpremultiplied: WGPUAlphaMode = 0x00000003;
pub type WGPUBackendType = u32;
pub const WGPUBackendType_Undefined: WGPUBackendType = 0x00000000;
pub const WGPUBackendType_Null: WGPUBackendType = 0x00000001;
pub const WGPUBackendType_WebGPU: WGPUBackendType = 0x00000002;
pub const WGPUBackendType_D3D11: WGPUBackendType = 0x00000003;
pub const WGPUBackendType_D3D12: WGPUBackendType = 0x00000004;
pub const WGPUBackendType_Metal: WGPUBackendType = 0x00000005;
pub const WGPUBackendType_Vulkan: WGPUBackendType = 0x00000006;
pub const WGPUBackendType_OpenGL: WGPUBackendType = 0x00000007;
pub const WGPUBackendType_OpenGLES: WGPUBackendType = 0x00000008;
pub type WGPUBlendFactor = u32;
pub const WGPUBlendFactor_Undefined: WGPUBlendFactor = 0x00000000;
pub const WGPUBlendFactor_Zero: WGPUBlendFactor = 0x00000001;
pub const WGPUBlendFactor_One: WGPUBlendFactor = 0x00000002;
pub const WGPUBlendFactor_Src: WGPUBlendFactor = 0x00000003;
pub const WGPUBlendFactor_OneMinusSrc: WGPUBlendFactor = 0x00000004;
pub const WGPUBlendFactor_SrcAlpha: WGPUBlendFactor = 0x00000005;
pub const WGPUBlendFactor_OneMinusSrcAlpha: WGPUBlendFactor = 0x00000006;
pub const WGPUBlendFactor_Dst: WGPUBlendFactor = 0x00000007;
pub const WGPUBlendFactor_OneMinusDst: WGPUBlendFactor = 0x00000008;
pub const WGPUBlendFactor_DstAlpha: WGPUBlendFactor = 0x00000009;
pub const WGPUBlendFactor_OneMinusDstAlpha: WGPUBlendFactor = 0x0000000A;
pub const WGPUBlendFactor_SrcAlphaSaturated: WGPUBlendFactor = 0x0000000B;
pub const WGPUBlendFactor_Constant: WGPUBlendFactor = 0x0000000C;
pub const WGPUBlendFactor_OneMinusConstant: WGPUBlendFactor = 0x0000000D;
pub const WGPUBlendFactor_Src1: WGPUBlendFactor = 0x0000000E;
pub const WGPUBlendFactor_OneMinusSrc1: WGPUBlendFactor = 0x0000000F;
pub const WGPUBlendFactor_Src1Alpha: WGPUBlendFactor = 0x00000010;
pub const WGPUBlendFactor_OneMinusSrc1Alpha: WGPUBlendFactor = 0x00000011;
pub type WGPUBlendOperation = u32;
pub const WGPUBlendOperation_Undefined: WGPUBlendOperation = 0x00000000;
pub const WGPUBlendOperation_Add: WGPUBlendOperation = 0x00000001;
pub const WGPUBlendOperation_Subtract: WGPUBlendOperation = 0x00000002;
pub const WGPUBlendOperation_ReverseSubtract: WGPUBlendOperation = 0x00000003;
pub const WGPUBlendOperation_Min: WGPUBlendOperation = 0x00000004;
pub const WGPUBlendOperation_Max: WGPUBlendOperation = 0x00000005;
pub type WGPUBufferBindingType = u32;
pub const WGPUBufferBindingType_BindingNotUsed: WGPUBufferBindingType = 0x00000000;
pub const WGPUBufferBindingType_Undefined: WGPUBufferBindingType = 0x00000001;
pub const WGPUBufferBindingType_Uniform: WGPUBufferBindingType = 0x00000002;
pub const WGPUBufferBindingType_Storage: WGPUBufferBindingType = 0x00000003;
pub const WGPUBufferBindingType_ReadOnlyStorage: WGPUBufferBindingType = 0x00000004;
pub type WGPUBufferMapState = u32;
pub const WGPUBufferMapState_Unmapped: WGPUBufferMapState = 0x00000001;
pub const WGPUBufferMapState_Pending: WGPUBufferMapState = 0x00000002;
pub const WGPUBufferMapState_Mapped: WGPUBufferMapState = 0x00000003;
pub type WGPUCallbackMode = u32;
pub const WGPUCallbackMode_WaitAnyOnly: WGPUCallbackMode = 0x00000001;
pub const WGPUCallbackMode_AllowProcessEvents: WGPUCallbackMode = 0x00000002;
pub const WGPUCallbackMode_AllowSpontaneous: WGPUCallbackMode = 0x00000003;
pub type WGPUCallbackStatus = u32;
pub const WGPUCallbackStatus_Success: WGPUCallbackStatus = 0x00000001;
pub const WGPUCallbackStatus_Error: WGPUCallbackStatus = 0x00000002;
pub type WGPUColorSpacePrimariesDawn = u32;
pub const WGPUColorSpacePrimariesDawn_SRGB: WGPUColorSpacePrimariesDawn = 0x00000001;
pub const WGPUColorSpacePrimariesDawn_Rec709: WGPUColorSpacePrimariesDawn = 0x00000001;
pub const WGPUColorSpacePrimariesDawn_Rec601: WGPUColorSpacePrimariesDawn = 0x00000002;
pub const WGPUColorSpacePrimariesDawn_Rec2020: WGPUColorSpacePrimariesDawn = 0x00000003;
pub const WGPUColorSpacePrimariesDawn_DisplayP3: WGPUColorSpacePrimariesDawn = 0x00000004;
pub type WGPUColorSpaceTransferDawn = u32;
pub const WGPUColorSpaceTransferDawn_Identity: WGPUColorSpaceTransferDawn = 0x00000001;
pub const WGPUColorSpaceTransferDawn_SRGB: WGPUColorSpaceTransferDawn = 0x00000002;
pub const WGPUColorSpaceTransferDawn_DisplayP3: WGPUColorSpaceTransferDawn = 0x00000003;
pub const WGPUColorSpaceTransferDawn_SMPTE_170M: WGPUColorSpaceTransferDawn = 0x00000004;
pub const WGPUColorSpaceTransferDawn_HLG: WGPUColorSpaceTransferDawn = 0x00000005;
pub const WGPUColorSpaceTransferDawn_PQ: WGPUColorSpaceTransferDawn = 0x00000006;
pub const WGPUColorSpaceTransferDawn_BT_1886: WGPUColorSpaceTransferDawn = 0x00000007;
pub type WGPUColorSpaceYCbCrMatrixDawn = u32;
pub const WGPUColorSpaceYCbCrMatrixDawn_Identity: WGPUColorSpaceYCbCrMatrixDawn = 0x00000001;
pub const WGPUColorSpaceYCbCrMatrixDawn_Rec601: WGPUColorSpaceYCbCrMatrixDawn = 0x00000002;
pub const WGPUColorSpaceYCbCrMatrixDawn_Rec709: WGPUColorSpaceYCbCrMatrixDawn = 0x00000003;
pub const WGPUColorSpaceYCbCrMatrixDawn_Rec2020: WGPUColorSpaceYCbCrMatrixDawn = 0x00000004;
pub type WGPUColorSpaceYCbCrRangeDawn = u32;
pub const WGPUColorSpaceYCbCrRangeDawn_Identity: WGPUColorSpaceYCbCrRangeDawn = 0x00000001;
pub const WGPUColorSpaceYCbCrRangeDawn_Narrow: WGPUColorSpaceYCbCrRangeDawn = 0x00000002;
pub const WGPUColorSpaceYCbCrRangeDawn_Full: WGPUColorSpaceYCbCrRangeDawn = 0x00000003;
pub type WGPUCompareFunction = u32;
pub const WGPUCompareFunction_Undefined: WGPUCompareFunction = 0x00000000;
pub const WGPUCompareFunction_Never: WGPUCompareFunction = 0x00000001;
pub const WGPUCompareFunction_Less: WGPUCompareFunction = 0x00000002;
pub const WGPUCompareFunction_Equal: WGPUCompareFunction = 0x00000003;
pub const WGPUCompareFunction_LessEqual: WGPUCompareFunction = 0x00000004;
pub const WGPUCompareFunction_Greater: WGPUCompareFunction = 0x00000005;
pub const WGPUCompareFunction_NotEqual: WGPUCompareFunction = 0x00000006;
pub const WGPUCompareFunction_GreaterEqual: WGPUCompareFunction = 0x00000007;
pub const WGPUCompareFunction_Always: WGPUCompareFunction = 0x00000008;
pub type WGPUCompilationInfoRequestStatus = u32;
pub const WGPUCompilationInfoRequestStatus_Success: WGPUCompilationInfoRequestStatus = 0x00000001;
pub const WGPUCompilationInfoRequestStatus_CallbackCancelled: WGPUCompilationInfoRequestStatus =
    0x00000002;
pub type WGPUCompilationMessageType = u32;
pub const WGPUCompilationMessageType_Error: WGPUCompilationMessageType = 0x00000001;
pub const WGPUCompilationMessageType_Warning: WGPUCompilationMessageType = 0x00000002;
pub const WGPUCompilationMessageType_Info: WGPUCompilationMessageType = 0x00000003;
pub type WGPUComponentSwizzle = u32;
pub const WGPUComponentSwizzle_Undefined: WGPUComponentSwizzle = 0x00000000;
pub const WGPUComponentSwizzle_Zero: WGPUComponentSwizzle = 0x00000001;
pub const WGPUComponentSwizzle_One: WGPUComponentSwizzle = 0x00000002;
pub const WGPUComponentSwizzle_R: WGPUComponentSwizzle = 0x00000003;
pub const WGPUComponentSwizzle_G: WGPUComponentSwizzle = 0x00000004;
pub const WGPUComponentSwizzle_B: WGPUComponentSwizzle = 0x00000005;
pub const WGPUComponentSwizzle_A: WGPUComponentSwizzle = 0x00000006;
pub type WGPUCompositeAlphaMode = u32;
pub const WGPUCompositeAlphaMode_Auto: WGPUCompositeAlphaMode = 0x00000000;
pub const WGPUCompositeAlphaMode_Opaque: WGPUCompositeAlphaMode = 0x00000001;
pub const WGPUCompositeAlphaMode_Premultiplied: WGPUCompositeAlphaMode = 0x00000002;
pub const WGPUCompositeAlphaMode_Unpremultiplied: WGPUCompositeAlphaMode = 0x00000003;
pub const WGPUCompositeAlphaMode_Inherit: WGPUCompositeAlphaMode = 0x00000004;
pub type WGPUCreatePipelineAsyncStatus = u32;
pub const WGPUCreatePipelineAsyncStatus_Success: WGPUCreatePipelineAsyncStatus = 0x00000001;
pub const WGPUCreatePipelineAsyncStatus_CallbackCancelled: WGPUCreatePipelineAsyncStatus =
    0x00000002;
pub const WGPUCreatePipelineAsyncStatus_ValidationError: WGPUCreatePipelineAsyncStatus = 0x00000003;
pub const WGPUCreatePipelineAsyncStatus_InternalError: WGPUCreatePipelineAsyncStatus = 0x00000004;
pub type WGPUCullMode = u32;
pub const WGPUCullMode_Undefined: WGPUCullMode = 0x00000000;
pub const WGPUCullMode_None: WGPUCullMode = 0x00000001;
pub const WGPUCullMode_Front: WGPUCullMode = 0x00000002;
pub const WGPUCullMode_Back: WGPUCullMode = 0x00000003;
pub type WGPUDeviceLostReason = u32;
pub const WGPUDeviceLostReason_Unknown: WGPUDeviceLostReason = 0x00000001;
pub const WGPUDeviceLostReason_Destroyed: WGPUDeviceLostReason = 0x00000002;
pub const WGPUDeviceLostReason_CallbackCancelled: WGPUDeviceLostReason = 0x00000003;
pub const WGPUDeviceLostReason_FailedCreation: WGPUDeviceLostReason = 0x00000004;
pub type WGPUErrorFilter = u32;
pub const WGPUErrorFilter_Validation: WGPUErrorFilter = 0x00000001;
pub const WGPUErrorFilter_OutOfMemory: WGPUErrorFilter = 0x00000002;
pub const WGPUErrorFilter_Internal: WGPUErrorFilter = 0x00000003;
pub type WGPUErrorType = u32;
pub const WGPUErrorType_NoError: WGPUErrorType = 0x00000001;
pub const WGPUErrorType_Validation: WGPUErrorType = 0x00000002;
pub const WGPUErrorType_OutOfMemory: WGPUErrorType = 0x00000003;
pub const WGPUErrorType_Internal: WGPUErrorType = 0x00000004;
pub const WGPUErrorType_Unknown: WGPUErrorType = 0x00000005;
pub type WGPUExternalTextureRotation = u32;
pub const WGPUExternalTextureRotation_Rotate0Degrees: WGPUExternalTextureRotation = 0x00000001;
pub const WGPUExternalTextureRotation_Rotate90Degrees: WGPUExternalTextureRotation = 0x00000002;
pub const WGPUExternalTextureRotation_Rotate180Degrees: WGPUExternalTextureRotation = 0x00000003;
pub const WGPUExternalTextureRotation_Rotate270Degrees: WGPUExternalTextureRotation = 0x00000004;
pub type WGPUFeatureLevel = u32;
pub const WGPUFeatureLevel_Undefined: WGPUFeatureLevel = 0x00000000;
pub const WGPUFeatureLevel_Compatibility: WGPUFeatureLevel = 0x00000001;
pub const WGPUFeatureLevel_Core: WGPUFeatureLevel = 0x00000002;
pub type WGPUFeatureName = u32;
pub const WGPUFeatureName_CoreFeaturesAndLimits: WGPUFeatureName = 0x00000001;
pub const WGPUFeatureName_DepthClipControl: WGPUFeatureName = 0x00000002;
pub const WGPUFeatureName_Depth32FloatStencil8: WGPUFeatureName = 0x00000003;
pub const WGPUFeatureName_TextureCompressionBC: WGPUFeatureName = 0x00000004;
pub const WGPUFeatureName_TextureCompressionBCSliced3D: WGPUFeatureName = 0x00000005;
pub const WGPUFeatureName_TextureCompressionETC2: WGPUFeatureName = 0x00000006;
pub const WGPUFeatureName_TextureCompressionASTC: WGPUFeatureName = 0x00000007;
pub const WGPUFeatureName_TextureCompressionASTCSliced3D: WGPUFeatureName = 0x00000008;
pub const WGPUFeatureName_TimestampQuery: WGPUFeatureName = 0x00000009;
pub const WGPUFeatureName_IndirectFirstInstance: WGPUFeatureName = 0x0000000A;
pub const WGPUFeatureName_ShaderF16: WGPUFeatureName = 0x0000000B;
pub const WGPUFeatureName_RG11B10UfloatRenderable: WGPUFeatureName = 0x0000000C;
pub const WGPUFeatureName_BGRA8UnormStorage: WGPUFeatureName = 0x0000000D;
pub const WGPUFeatureName_Float32Filterable: WGPUFeatureName = 0x0000000E;
pub const WGPUFeatureName_Float32Blendable: WGPUFeatureName = 0x0000000F;
pub const WGPUFeatureName_ClipDistances: WGPUFeatureName = 0x00000010;
pub const WGPUFeatureName_DualSourceBlending: WGPUFeatureName = 0x00000011;
pub const WGPUFeatureName_Subgroups: WGPUFeatureName = 0x00000012;
pub const WGPUFeatureName_TextureFormatsTier1: WGPUFeatureName = 0x00000013;
pub const WGPUFeatureName_TextureFormatsTier2: WGPUFeatureName = 0x00000014;
pub const WGPUFeatureName_PrimitiveIndex: WGPUFeatureName = 0x00000015;
pub const WGPUFeatureName_TextureComponentSwizzle: WGPUFeatureName = 0x00000016;
pub const WGPUFeatureName_SubgroupSizeControl: WGPUFeatureName = 0x00000017;
pub const WGPUFeatureName_TextureCompressionUnaligned: WGPUFeatureName = 0x00000018;
pub const WGPUFeatureName_AtomicVec2uMinMax: WGPUFeatureName = 0x00000019;
pub const WGPUFeatureName_DawnInternalUsages: WGPUFeatureName = 0x00050000;
pub const WGPUFeatureName_DawnMultiPlanarFormats: WGPUFeatureName = 0x00050001;
pub const WGPUFeatureName_DawnNative: WGPUFeatureName = 0x00050002;
pub const WGPUFeatureName_ChromiumExperimentalTimestampQueryInsidePasses: WGPUFeatureName =
    0x00050003;
pub const WGPUFeatureName_ImplicitDeviceSynchronization: WGPUFeatureName = 0x00050004;
pub const WGPUFeatureName_TransientAttachments: WGPUFeatureName = 0x00050006;
pub const WGPUFeatureName_MSAARenderToSingleSampled: WGPUFeatureName = 0x00050007;
pub const WGPUFeatureName_D3D11MultithreadProtected: WGPUFeatureName = 0x00050008;
pub const WGPUFeatureName_ANGLETextureSharing: WGPUFeatureName = 0x00050009;
pub const WGPUFeatureName_PixelLocalStorageCoherent: WGPUFeatureName = 0x0005000A;
pub const WGPUFeatureName_PixelLocalStorageNonCoherent: WGPUFeatureName = 0x0005000B;
pub const WGPUFeatureName_Unorm16TextureFormats: WGPUFeatureName = 0x0005000C;
pub const WGPUFeatureName_MultiPlanarFormatExtendedUsages: WGPUFeatureName = 0x0005000D;
pub const WGPUFeatureName_MultiPlanarFormatP010: WGPUFeatureName = 0x0005000E;
pub const WGPUFeatureName_HostMappedPointer: WGPUFeatureName = 0x0005000F;
pub const WGPUFeatureName_MultiPlanarRenderTargets: WGPUFeatureName = 0x00050010;
pub const WGPUFeatureName_MultiPlanarFormatNv12a: WGPUFeatureName = 0x00050011;
pub const WGPUFeatureName_FramebufferFetch: WGPUFeatureName = 0x00050012;
pub const WGPUFeatureName_BufferMapExtendedUsages: WGPUFeatureName = 0x00050013;
pub const WGPUFeatureName_AdapterPropertiesMemoryHeaps: WGPUFeatureName = 0x00050014;
pub const WGPUFeatureName_AdapterPropertiesD3D: WGPUFeatureName = 0x00050015;
pub const WGPUFeatureName_AdapterPropertiesVk: WGPUFeatureName = 0x00050016;
pub const WGPUFeatureName_DawnFormatCapabilities: WGPUFeatureName = 0x00050017;
pub const WGPUFeatureName_DawnDrmFormatCapabilities: WGPUFeatureName = 0x00050018;
pub const WGPUFeatureName_MultiPlanarFormatNv16: WGPUFeatureName = 0x00050019;
pub const WGPUFeatureName_MultiPlanarFormatNv24: WGPUFeatureName = 0x0005001A;
pub const WGPUFeatureName_MultiPlanarFormatP210: WGPUFeatureName = 0x0005001B;
pub const WGPUFeatureName_MultiPlanarFormatP410: WGPUFeatureName = 0x0005001C;
pub const WGPUFeatureName_SharedTextureMemoryVkDedicatedAllocation: WGPUFeatureName = 0x0005001D;
pub const WGPUFeatureName_SharedTextureMemoryAHardwareBuffer: WGPUFeatureName = 0x0005001E;
pub const WGPUFeatureName_SharedTextureMemoryDmaBuf: WGPUFeatureName = 0x0005001F;
pub const WGPUFeatureName_SharedTextureMemoryOpaqueFD: WGPUFeatureName = 0x00050020;
pub const WGPUFeatureName_SharedTextureMemoryZirconHandle: WGPUFeatureName = 0x00050021;
pub const WGPUFeatureName_SharedTextureMemoryDXGISharedHandle: WGPUFeatureName = 0x00050022;
pub const WGPUFeatureName_SharedTextureMemoryD3D11Texture2D: WGPUFeatureName = 0x00050023;
pub const WGPUFeatureName_SharedTextureMemoryIOSurface: WGPUFeatureName = 0x00050024;
pub const WGPUFeatureName_SharedTextureMemoryEGLImage: WGPUFeatureName = 0x00050025;
pub const WGPUFeatureName_SharedFenceVkSemaphoreOpaqueFD: WGPUFeatureName = 0x00050026;
pub const WGPUFeatureName_SharedFenceSyncFD: WGPUFeatureName = 0x00050027;
pub const WGPUFeatureName_SharedFenceVkSemaphoreZirconHandle: WGPUFeatureName = 0x00050028;
pub const WGPUFeatureName_SharedFenceDXGISharedHandle: WGPUFeatureName = 0x00050029;
pub const WGPUFeatureName_SharedFenceMTLSharedEvent: WGPUFeatureName = 0x0005002A;
pub const WGPUFeatureName_SharedBufferMemoryD3D12Resource: WGPUFeatureName = 0x0005002B;
pub const WGPUFeatureName_StaticSamplers: WGPUFeatureName = 0x0005002C;
pub const WGPUFeatureName_YCbCrVulkanSamplers: WGPUFeatureName = 0x0005002D;
pub const WGPUFeatureName_ShaderModuleCompilationOptions: WGPUFeatureName = 0x0005002E;
pub const WGPUFeatureName_DawnLoadResolveTexture: WGPUFeatureName = 0x0005002F;
pub const WGPUFeatureName_DawnPartialLoadResolveTexture: WGPUFeatureName = 0x00050030;
pub const WGPUFeatureName_MultiDrawIndirect: WGPUFeatureName = 0x00050031;
pub const WGPUFeatureName_DawnTexelCopyBufferRowAlignment: WGPUFeatureName = 0x00050032;
pub const WGPUFeatureName_FlexibleTextureViews: WGPUFeatureName = 0x00050033;
pub const WGPUFeatureName_ChromiumExperimentalSubgroupMatrix: WGPUFeatureName = 0x00050034;
pub const WGPUFeatureName_SharedFenceEGLSync: WGPUFeatureName = 0x00050035;
pub const WGPUFeatureName_DawnDeviceAllocatorControl: WGPUFeatureName = 0x00050036;
pub const WGPUFeatureName_AdapterPropertiesWGPU: WGPUFeatureName = 0x00050037;
pub const WGPUFeatureName_SharedBufferMemoryFromWindowsHandle: WGPUFeatureName = 0x00050038;
pub const WGPUFeatureName_SharedTextureMemoryD3D12Resource: WGPUFeatureName = 0x00050039;
pub const WGPUFeatureName_ChromiumExperimentalSamplingResourceTable: WGPUFeatureName = 0x0005003A;
pub const WGPUFeatureName_Unorm16FormatsForExternalTexture: WGPUFeatureName = 0x0005003B;
pub const WGPUFeatureName_OpaqueYCbCrAndroidForExternalTexture: WGPUFeatureName = 0x0005003C;
pub const WGPUFeatureName_Unorm16Filterable: WGPUFeatureName = 0x0005003D;
pub const WGPUFeatureName_RenderPassRenderArea: WGPUFeatureName = 0x0005003E;
pub const WGPUFeatureName_AdapterPropertiesDrm: WGPUFeatureName = 0x0005003F;
pub const WGPUFeatureName_DawnAllowUndefinedLoadStoreOp: WGPUFeatureName = 0x00050040;
pub const WGPUFeatureName_BufferMapWriteExtendedUsages: WGPUFeatureName = 0x00050041;
pub const WGPUFeatureName_SharedBufferMemoryHostPointer: WGPUFeatureName = 0x00050042;
pub const WGPUFeatureName_SharedTextureMemoryDXGIY410: WGPUFeatureName = 0x00050043;
pub const WGPUFeatureName_SharedTextureMemoryDXGIY210: WGPUFeatureName = 0x00050044;
pub const WGPUFeatureName_DawnMultiPlanarPlaneCopy: WGPUFeatureName = 0x00050045;
pub type WGPUFilterMode = u32;
pub const WGPUFilterMode_Undefined: WGPUFilterMode = 0x00000000;
pub const WGPUFilterMode_Nearest: WGPUFilterMode = 0x00000001;
pub const WGPUFilterMode_Linear: WGPUFilterMode = 0x00000002;
pub type WGPUFrontFace = u32;
pub const WGPUFrontFace_Undefined: WGPUFrontFace = 0x00000000;
pub const WGPUFrontFace_CCW: WGPUFrontFace = 0x00000001;
pub const WGPUFrontFace_CW: WGPUFrontFace = 0x00000002;
pub type WGPUIndexFormat = u32;
pub const WGPUIndexFormat_Undefined: WGPUIndexFormat = 0x00000000;
pub const WGPUIndexFormat_Uint16: WGPUIndexFormat = 0x00000001;
pub const WGPUIndexFormat_Uint32: WGPUIndexFormat = 0x00000002;
pub type WGPUInstanceFeatureName = u32;
pub const WGPUInstanceFeatureName_TimedWaitAny: WGPUInstanceFeatureName = 0x00000001;
pub const WGPUInstanceFeatureName_ShaderSourceSPIRV: WGPUInstanceFeatureName = 0x00000002;
pub const WGPUInstanceFeatureName_MultipleDevicesPerAdapter: WGPUInstanceFeatureName = 0x00000003;
pub type WGPULoadOp = u32;
pub const WGPULoadOp_Undefined: WGPULoadOp = 0x00000000;
pub const WGPULoadOp_Load: WGPULoadOp = 0x00000001;
pub const WGPULoadOp_Clear: WGPULoadOp = 0x00000002;
pub const WGPULoadOp_ExpandResolveTexture: WGPULoadOp = 0x00050003;
pub type WGPULoggingType = u32;
pub const WGPULoggingType_Verbose: WGPULoggingType = 0x00000001;
pub const WGPULoggingType_Info: WGPULoggingType = 0x00000002;
pub const WGPULoggingType_Warning: WGPULoggingType = 0x00000003;
pub const WGPULoggingType_Error: WGPULoggingType = 0x00000004;
pub type WGPUMapAsyncStatus = u32;
pub const WGPUMapAsyncStatus_Success: WGPUMapAsyncStatus = 0x00000001;
pub const WGPUMapAsyncStatus_CallbackCancelled: WGPUMapAsyncStatus = 0x00000002;
pub const WGPUMapAsyncStatus_Error: WGPUMapAsyncStatus = 0x00000003;
pub const WGPUMapAsyncStatus_Aborted: WGPUMapAsyncStatus = 0x00000004;
pub type WGPUMipmapFilterMode = u32;
pub const WGPUMipmapFilterMode_Undefined: WGPUMipmapFilterMode = 0x00000000;
pub const WGPUMipmapFilterMode_Nearest: WGPUMipmapFilterMode = 0x00000001;
pub const WGPUMipmapFilterMode_Linear: WGPUMipmapFilterMode = 0x00000002;
pub type WGPUOptionalBool = u32;
pub const WGPUOptionalBool_False: WGPUOptionalBool = 0x00000000;
pub const WGPUOptionalBool_True: WGPUOptionalBool = 0x00000001;
pub const WGPUOptionalBool_Undefined: WGPUOptionalBool = 0x00000002;
pub type WGPUPopErrorScopeStatus = u32;
pub const WGPUPopErrorScopeStatus_Success: WGPUPopErrorScopeStatus = 0x00000001;
pub const WGPUPopErrorScopeStatus_CallbackCancelled: WGPUPopErrorScopeStatus = 0x00000002;
pub const WGPUPopErrorScopeStatus_Error: WGPUPopErrorScopeStatus = 0x00000003;
pub type WGPUPowerPreference = u32;
pub const WGPUPowerPreference_Undefined: WGPUPowerPreference = 0x00000000;
pub const WGPUPowerPreference_LowPower: WGPUPowerPreference = 0x00000001;
pub const WGPUPowerPreference_HighPerformance: WGPUPowerPreference = 0x00000002;
pub type WGPUPredefinedColorSpace = u32;
pub const WGPUPredefinedColorSpace_SRGB: WGPUPredefinedColorSpace = 0x00000001;
pub const WGPUPredefinedColorSpace_DisplayP3: WGPUPredefinedColorSpace = 0x00000002;
pub const WGPUPredefinedColorSpace_SRGBLinear: WGPUPredefinedColorSpace = 0x00050003;
pub const WGPUPredefinedColorSpace_DisplayP3Linear: WGPUPredefinedColorSpace = 0x00050004;
pub const WGPUPredefinedColorSpace_Rec2020Linear: WGPUPredefinedColorSpace = 0x00050005;
pub type WGPUPresentMode = u32;
pub const WGPUPresentMode_Undefined: WGPUPresentMode = 0x00000000;
pub const WGPUPresentMode_Fifo: WGPUPresentMode = 0x00000001;
pub const WGPUPresentMode_FifoRelaxed: WGPUPresentMode = 0x00000002;
pub const WGPUPresentMode_Immediate: WGPUPresentMode = 0x00000003;
pub const WGPUPresentMode_Mailbox: WGPUPresentMode = 0x00000004;
pub type WGPUPrimitiveTopology = u32;
pub const WGPUPrimitiveTopology_Undefined: WGPUPrimitiveTopology = 0x00000000;
pub const WGPUPrimitiveTopology_PointList: WGPUPrimitiveTopology = 0x00000001;
pub const WGPUPrimitiveTopology_LineList: WGPUPrimitiveTopology = 0x00000002;
pub const WGPUPrimitiveTopology_LineStrip: WGPUPrimitiveTopology = 0x00000003;
pub const WGPUPrimitiveTopology_TriangleList: WGPUPrimitiveTopology = 0x00000004;
pub const WGPUPrimitiveTopology_TriangleStrip: WGPUPrimitiveTopology = 0x00000005;
pub type WGPUQueryType = u32;
pub const WGPUQueryType_Occlusion: WGPUQueryType = 0x00000001;
pub const WGPUQueryType_Timestamp: WGPUQueryType = 0x00000002;
pub type WGPUQueueWorkDoneStatus = u32;
pub const WGPUQueueWorkDoneStatus_Success: WGPUQueueWorkDoneStatus = 0x00000001;
pub const WGPUQueueWorkDoneStatus_CallbackCancelled: WGPUQueueWorkDoneStatus = 0x00000002;
pub const WGPUQueueWorkDoneStatus_Error: WGPUQueueWorkDoneStatus = 0x00000003;
pub type WGPURequestAdapterStatus = u32;
pub const WGPURequestAdapterStatus_Success: WGPURequestAdapterStatus = 0x00000001;
pub const WGPURequestAdapterStatus_CallbackCancelled: WGPURequestAdapterStatus = 0x00000002;
pub const WGPURequestAdapterStatus_Unavailable: WGPURequestAdapterStatus = 0x00000003;
pub const WGPURequestAdapterStatus_Error: WGPURequestAdapterStatus = 0x00000004;
pub type WGPURequestDeviceStatus = u32;
pub const WGPURequestDeviceStatus_Success: WGPURequestDeviceStatus = 0x00000001;
pub const WGPURequestDeviceStatus_CallbackCancelled: WGPURequestDeviceStatus = 0x00000002;
pub const WGPURequestDeviceStatus_Error: WGPURequestDeviceStatus = 0x00000003;
pub type WGPUResourceTableUsage = u32;
pub const WGPUResourceTableUsage_None: WGPUResourceTableUsage = 0x00000001;
pub const WGPUResourceTableUsage_ReadOnly: WGPUResourceTableUsage = 0x00000002;
pub type WGPUSamplerBindingType = u32;
pub const WGPUSamplerBindingType_BindingNotUsed: WGPUSamplerBindingType = 0x00000000;
pub const WGPUSamplerBindingType_Undefined: WGPUSamplerBindingType = 0x00000001;
pub const WGPUSamplerBindingType_Filtering: WGPUSamplerBindingType = 0x00000002;
pub const WGPUSamplerBindingType_NonFiltering: WGPUSamplerBindingType = 0x00000003;
pub const WGPUSamplerBindingType_Comparison: WGPUSamplerBindingType = 0x00000004;
pub type WGPUSharedFenceType = u32;
pub const WGPUSharedFenceType_VkSemaphoreOpaqueFD: WGPUSharedFenceType = 0x00000001;
pub const WGPUSharedFenceType_SyncFD: WGPUSharedFenceType = 0x00000002;
pub const WGPUSharedFenceType_VkSemaphoreZirconHandle: WGPUSharedFenceType = 0x00000003;
pub const WGPUSharedFenceType_DXGISharedHandle: WGPUSharedFenceType = 0x00000004;
pub const WGPUSharedFenceType_MTLSharedEvent: WGPUSharedFenceType = 0x00000005;
pub const WGPUSharedFenceType_EGLSync: WGPUSharedFenceType = 0x00000006;
pub type WGPUStatus = u32;
pub const WGPUStatus_Success: WGPUStatus = 0x00000001;
pub const WGPUStatus_Error: WGPUStatus = 0x00000002;
pub type WGPUStencilOperation = u32;
pub const WGPUStencilOperation_Undefined: WGPUStencilOperation = 0x00000000;
pub const WGPUStencilOperation_Keep: WGPUStencilOperation = 0x00000001;
pub const WGPUStencilOperation_Zero: WGPUStencilOperation = 0x00000002;
pub const WGPUStencilOperation_Replace: WGPUStencilOperation = 0x00000003;
pub const WGPUStencilOperation_Invert: WGPUStencilOperation = 0x00000004;
pub const WGPUStencilOperation_IncrementClamp: WGPUStencilOperation = 0x00000005;
pub const WGPUStencilOperation_DecrementClamp: WGPUStencilOperation = 0x00000006;
pub const WGPUStencilOperation_IncrementWrap: WGPUStencilOperation = 0x00000007;
pub const WGPUStencilOperation_DecrementWrap: WGPUStencilOperation = 0x00000008;
pub type WGPUStorageTextureAccess = u32;
pub const WGPUStorageTextureAccess_BindingNotUsed: WGPUStorageTextureAccess = 0x00000000;
pub const WGPUStorageTextureAccess_Undefined: WGPUStorageTextureAccess = 0x00000001;
pub const WGPUStorageTextureAccess_WriteOnly: WGPUStorageTextureAccess = 0x00000002;
pub const WGPUStorageTextureAccess_ReadOnly: WGPUStorageTextureAccess = 0x00000003;
pub const WGPUStorageTextureAccess_ReadWrite: WGPUStorageTextureAccess = 0x00000004;
pub type WGPUStoreOp = u32;
pub const WGPUStoreOp_Undefined: WGPUStoreOp = 0x00000000;
pub const WGPUStoreOp_Store: WGPUStoreOp = 0x00000001;
pub const WGPUStoreOp_Discard: WGPUStoreOp = 0x00000002;
pub type WGPUSType = u32;
pub const WGPUSType_ShaderSourceSPIRV: WGPUSType = 0x00000001;
pub const WGPUSType_ShaderSourceWGSL: WGPUSType = 0x00000002;
pub const WGPUSType_RenderPassMaxDrawCount: WGPUSType = 0x00000003;
pub const WGPUSType_SurfaceSourceMetalLayer: WGPUSType = 0x00000004;
pub const WGPUSType_SurfaceSourceWindowsHWND: WGPUSType = 0x00000005;
pub const WGPUSType_SurfaceSourceXlibWindow: WGPUSType = 0x00000006;
pub const WGPUSType_SurfaceSourceWaylandSurface: WGPUSType = 0x00000007;
pub const WGPUSType_SurfaceSourceAndroidNativeWindow: WGPUSType = 0x00000008;
pub const WGPUSType_SurfaceSourceXCBWindow: WGPUSType = 0x00000009;
pub const WGPUSType_SurfaceColorManagement: WGPUSType = 0x0000000A;
pub const WGPUSType_RequestAdapterWebXROptions: WGPUSType = 0x0000000B;
pub const WGPUSType_TextureComponentSwizzleDescriptor: WGPUSType = 0x0000000C;
pub const WGPUSType_ExternalTextureBindingLayout: WGPUSType = 0x0000000D;
pub const WGPUSType_ExternalTextureBindingEntry: WGPUSType = 0x0000000E;
pub const WGPUSType_CompatibilityModeLimits: WGPUSType = 0x0000000F;
pub const WGPUSType_TextureBindingViewDimension: WGPUSType = 0x00000010;
pub const WGPUSType_EmscriptenSurfaceSourceCanvasHTMLSelector: WGPUSType = 0x00040000;
pub const WGPUSType_SurfaceDescriptorFromWindowsCoreWindow: WGPUSType = 0x00050000;
pub const WGPUSType_SurfaceDescriptorFromWindowsUWPSwapChainPanel: WGPUSType = 0x00050003;
pub const WGPUSType_DawnTextureInternalUsageDescriptor: WGPUSType = 0x00050004;
pub const WGPUSType_DawnEncoderInternalUsageDescriptor: WGPUSType = 0x00050005;
pub const WGPUSType_DawnInstanceDescriptor: WGPUSType = 0x00050006;
pub const WGPUSType_DawnCacheDeviceDescriptor: WGPUSType = 0x00050007;
pub const WGPUSType_DawnAdapterPropertiesPowerPreference: WGPUSType = 0x00050008;
pub const WGPUSType_DawnBufferDescriptorErrorInfoFromWireClient: WGPUSType = 0x00050009;
pub const WGPUSType_DawnTogglesDescriptor: WGPUSType = 0x0005000A;
pub const WGPUSType_DawnShaderModuleSPIRVOptionsDescriptor: WGPUSType = 0x0005000B;
pub const WGPUSType_RequestAdapterOptionsLUID: WGPUSType = 0x0005000C;
pub const WGPUSType_RequestAdapterOptionsGetGLProc: WGPUSType = 0x0005000D;
pub const WGPUSType_RequestAdapterOptionsD3D11Device: WGPUSType = 0x0005000E;
pub const WGPUSType_DawnRenderPassSampleCount: WGPUSType = 0x0005000F;
pub const WGPUSType_RenderPassPixelLocalStorage: WGPUSType = 0x00050010;
pub const WGPUSType_PipelineLayoutPixelLocalStorage: WGPUSType = 0x00050011;
pub const WGPUSType_BufferHostMappedPointer: WGPUSType = 0x00050012;
pub const WGPUSType_AdapterPropertiesMemoryHeaps: WGPUSType = 0x00050013;
pub const WGPUSType_AdapterPropertiesD3D: WGPUSType = 0x00050014;
pub const WGPUSType_AdapterPropertiesVk: WGPUSType = 0x00050015;
pub const WGPUSType_DawnWireWGSLControl: WGPUSType = 0x00050016;
pub const WGPUSType_DawnWGSLBlocklist: WGPUSType = 0x00050017;
pub const WGPUSType_DawnDrmFormatCapabilities: WGPUSType = 0x00050018;
pub const WGPUSType_ShaderModuleCompilationOptions: WGPUSType = 0x00050019;
pub const WGPUSType_ColorTargetStateExpandResolveTextureDawn: WGPUSType = 0x0005001A;
pub const WGPUSType_RenderPassRenderAreaRect: WGPUSType = 0x0005001B;
pub const WGPUSType_SharedTextureMemoryVkDedicatedAllocationDescriptor: WGPUSType = 0x0005001C;
pub const WGPUSType_SharedTextureMemoryAHardwareBufferDescriptor: WGPUSType = 0x0005001D;
pub const WGPUSType_SharedTextureMemoryDmaBufDescriptor: WGPUSType = 0x0005001E;
pub const WGPUSType_SharedTextureMemoryOpaqueFDDescriptor: WGPUSType = 0x0005001F;
pub const WGPUSType_SharedTextureMemoryZirconHandleDescriptor: WGPUSType = 0x00050020;
pub const WGPUSType_SharedTextureMemoryDXGISharedHandleDescriptor: WGPUSType = 0x00050021;
pub const WGPUSType_SharedTextureMemoryD3D11Texture2DDescriptor: WGPUSType = 0x00050022;
pub const WGPUSType_SharedTextureMemoryIOSurfaceDescriptor: WGPUSType = 0x00050023;
pub const WGPUSType_SharedTextureMemoryEGLImageDescriptor: WGPUSType = 0x00050024;
pub const WGPUSType_SharedTextureMemoryInitializedBeginState: WGPUSType = 0x00050025;
pub const WGPUSType_SharedTextureMemoryInitializedEndState: WGPUSType = 0x00050026;
pub const WGPUSType_SharedTextureMemoryVkImageLayoutBeginState: WGPUSType = 0x00050027;
pub const WGPUSType_SharedTextureMemoryVkImageLayoutEndState: WGPUSType = 0x00050028;
pub const WGPUSType_SharedTextureMemoryD3DSwapchainBeginState: WGPUSType = 0x00050029;
pub const WGPUSType_SharedFenceVkSemaphoreOpaqueFDDescriptor: WGPUSType = 0x0005002A;
pub const WGPUSType_SharedFenceVkSemaphoreOpaqueFDExportInfo: WGPUSType = 0x0005002B;
pub const WGPUSType_SharedFenceSyncFDDescriptor: WGPUSType = 0x0005002C;
pub const WGPUSType_SharedFenceSyncFDExportInfo: WGPUSType = 0x0005002D;
pub const WGPUSType_SharedFenceVkSemaphoreZirconHandleDescriptor: WGPUSType = 0x0005002E;
pub const WGPUSType_SharedFenceVkSemaphoreZirconHandleExportInfo: WGPUSType = 0x0005002F;
pub const WGPUSType_SharedFenceDXGISharedHandleDescriptor: WGPUSType = 0x00050030;
pub const WGPUSType_SharedFenceDXGISharedHandleExportInfo: WGPUSType = 0x00050031;
pub const WGPUSType_SharedFenceMTLSharedEventDescriptor: WGPUSType = 0x00050032;
pub const WGPUSType_SharedFenceMTLSharedEventExportInfo: WGPUSType = 0x00050033;
pub const WGPUSType_SharedBufferMemoryD3D12ResourceDescriptor: WGPUSType = 0x00050034;
pub const WGPUSType_StaticSamplerBindingLayout: WGPUSType = 0x00050035;
pub const WGPUSType_YCbCrVkDescriptor: WGPUSType = 0x00050036;
pub const WGPUSType_SharedTextureMemoryAHardwareBufferProperties: WGPUSType = 0x00050037;
pub const WGPUSType_AHardwareBufferProperties: WGPUSType = 0x00050038;
pub const WGPUSType_DawnTexelCopyBufferRowAlignmentLimits: WGPUSType = 0x0005003A;
pub const WGPUSType_AdapterPropertiesSubgroupMatrixConfigs: WGPUSType = 0x0005003B;
pub const WGPUSType_SharedFenceEGLSyncDescriptor: WGPUSType = 0x0005003C;
pub const WGPUSType_SharedFenceEGLSyncExportInfo: WGPUSType = 0x0005003D;
pub const WGPUSType_DawnInjectedInvalidSType: WGPUSType = 0x0005003E;
pub const WGPUSType_DawnCompilationMessageUtf16: WGPUSType = 0x0005003F;
pub const WGPUSType_DawnFakeBufferOOMForTesting: WGPUSType = 0x00050040;
pub const WGPUSType_SurfaceDescriptorFromWindowsWinUISwapChainPanel: WGPUSType = 0x00050041;
pub const WGPUSType_DawnDeviceAllocatorControl: WGPUSType = 0x00050042;
pub const WGPUSType_DawnHostMappedPointerLimits: WGPUSType = 0x00050043;
pub const WGPUSType_RenderPassDescriptorResolveRect: WGPUSType = 0x00050044;
pub const WGPUSType_RequestAdapterWebGPUBackendOptions: WGPUSType = 0x00050045;
pub const WGPUSType_DawnFakeDeviceInitializeErrorForTesting: WGPUSType = 0x00050046;
pub const WGPUSType_SharedTextureMemoryD3D11BeginState: WGPUSType = 0x00050047;
pub const WGPUSType_DawnConsumeAdapterDescriptor: WGPUSType = 0x00050048;
pub const WGPUSType_TexelBufferBindingEntry: WGPUSType = 0x00050049;
pub const WGPUSType_TexelBufferBindingLayout: WGPUSType = 0x0005004A;
pub const WGPUSType_SharedTextureMemoryMetalEndAccessState: WGPUSType = 0x0005004B;
pub const WGPUSType_AdapterPropertiesWGPU: WGPUSType = 0x0005004C;
pub const WGPUSType_SharedBufferMemoryFromWindowsHandleDescriptor: WGPUSType = 0x0005004D;
pub const WGPUSType_SharedTextureMemoryD3D12ResourceDescriptor: WGPUSType = 0x0005004E;
pub const WGPUSType_RequestAdapterOptionsAngleVirtualizationGroup: WGPUSType = 0x0005004F;
pub const WGPUSType_PipelineLayoutResourceTable: WGPUSType = 0x00050050;
pub const WGPUSType_AdapterPropertiesDrm: WGPUSType = 0x00050051;
pub const WGPUSType_RenderBundleEncoderResourceTable: WGPUSType = 0x00050052;
pub const WGPUSType_DawnShaderSourceSPIRV: WGPUSType = 0x00050053;
pub const WGPUSType_SharedBufferMemoryHostPointerDescriptor: WGPUSType = 0x00050054;
pub const WGPUSType_RequestAdapterOptionsVulkanUUIDs: WGPUSType = 0x00050055;
pub const WGPUSType_AdapterPropertiesVulkanUUIDs: WGPUSType = 0x00050056;
pub type WGPUSubgroupMatrixComponentType = u32;
pub const WGPUSubgroupMatrixComponentType_F32: WGPUSubgroupMatrixComponentType = 0x00000001;
pub const WGPUSubgroupMatrixComponentType_F16: WGPUSubgroupMatrixComponentType = 0x00000002;
pub const WGPUSubgroupMatrixComponentType_U32: WGPUSubgroupMatrixComponentType = 0x00000003;
pub const WGPUSubgroupMatrixComponentType_I32: WGPUSubgroupMatrixComponentType = 0x00000004;
pub const WGPUSubgroupMatrixComponentType_U8: WGPUSubgroupMatrixComponentType = 0x00000005;
pub const WGPUSubgroupMatrixComponentType_I8: WGPUSubgroupMatrixComponentType = 0x00000006;
pub const WGPUSubgroupMatrixComponentType_Bf16: WGPUSubgroupMatrixComponentType = 0x00000007;
pub const WGPUSubgroupMatrixComponentType_F8_e4m3: WGPUSubgroupMatrixComponentType = 0x00000008;
pub const WGPUSubgroupMatrixComponentType_F8_e5m2: WGPUSubgroupMatrixComponentType = 0x00000009;
pub type WGPUSurfaceGetCurrentTextureStatus = u32;
pub const WGPUSurfaceGetCurrentTextureStatus_SuccessOptimal: WGPUSurfaceGetCurrentTextureStatus =
    0x00000001;
pub const WGPUSurfaceGetCurrentTextureStatus_SuccessSuboptimal: WGPUSurfaceGetCurrentTextureStatus =
    0x00000002;
pub const WGPUSurfaceGetCurrentTextureStatus_Timeout: WGPUSurfaceGetCurrentTextureStatus =
    0x00000003;
pub const WGPUSurfaceGetCurrentTextureStatus_Outdated: WGPUSurfaceGetCurrentTextureStatus =
    0x00000004;
pub const WGPUSurfaceGetCurrentTextureStatus_Lost: WGPUSurfaceGetCurrentTextureStatus = 0x00000005;
pub const WGPUSurfaceGetCurrentTextureStatus_Error: WGPUSurfaceGetCurrentTextureStatus = 0x00000006;
pub type WGPUTexelBufferAccess = u32;
pub const WGPUTexelBufferAccess_Undefined: WGPUTexelBufferAccess = 0x00000000;
pub const WGPUTexelBufferAccess_ReadOnly: WGPUTexelBufferAccess = 0x00000001;
pub const WGPUTexelBufferAccess_ReadWrite: WGPUTexelBufferAccess = 0x00000002;
pub type WGPUTextureAspect = u32;
pub const WGPUTextureAspect_Undefined: WGPUTextureAspect = 0x00000000;
pub const WGPUTextureAspect_All: WGPUTextureAspect = 0x00000001;
pub const WGPUTextureAspect_StencilOnly: WGPUTextureAspect = 0x00000002;
pub const WGPUTextureAspect_DepthOnly: WGPUTextureAspect = 0x00000003;
pub const WGPUTextureAspect_Plane0Only: WGPUTextureAspect = 0x00050000;
pub const WGPUTextureAspect_Plane1Only: WGPUTextureAspect = 0x00050001;
pub const WGPUTextureAspect_Plane2Only: WGPUTextureAspect = 0x00050002;
pub type WGPUTextureDimension = u32;
pub const WGPUTextureDimension_Undefined: WGPUTextureDimension = 0x00000000;
pub const WGPUTextureDimension_1D: WGPUTextureDimension = 0x00000001;
pub const WGPUTextureDimension_2D: WGPUTextureDimension = 0x00000002;
pub const WGPUTextureDimension_3D: WGPUTextureDimension = 0x00000003;
pub type WGPUTextureFormat = u32;
pub const WGPUTextureFormat_Undefined: WGPUTextureFormat = 0x00000000;
pub const WGPUTextureFormat_R8Unorm: WGPUTextureFormat = 0x00000001;
pub const WGPUTextureFormat_R8Snorm: WGPUTextureFormat = 0x00000002;
pub const WGPUTextureFormat_R8Uint: WGPUTextureFormat = 0x00000003;
pub const WGPUTextureFormat_R8Sint: WGPUTextureFormat = 0x00000004;
pub const WGPUTextureFormat_R16Unorm: WGPUTextureFormat = 0x00000005;
pub const WGPUTextureFormat_R16Snorm: WGPUTextureFormat = 0x00000006;
pub const WGPUTextureFormat_R16Uint: WGPUTextureFormat = 0x00000007;
pub const WGPUTextureFormat_R16Sint: WGPUTextureFormat = 0x00000008;
pub const WGPUTextureFormat_R16Float: WGPUTextureFormat = 0x00000009;
pub const WGPUTextureFormat_RG8Unorm: WGPUTextureFormat = 0x0000000A;
pub const WGPUTextureFormat_RG8Snorm: WGPUTextureFormat = 0x0000000B;
pub const WGPUTextureFormat_RG8Uint: WGPUTextureFormat = 0x0000000C;
pub const WGPUTextureFormat_RG8Sint: WGPUTextureFormat = 0x0000000D;
pub const WGPUTextureFormat_R32Float: WGPUTextureFormat = 0x0000000E;
pub const WGPUTextureFormat_R32Uint: WGPUTextureFormat = 0x0000000F;
pub const WGPUTextureFormat_R32Sint: WGPUTextureFormat = 0x00000010;
pub const WGPUTextureFormat_RG16Unorm: WGPUTextureFormat = 0x00000011;
pub const WGPUTextureFormat_RG16Snorm: WGPUTextureFormat = 0x00000012;
pub const WGPUTextureFormat_RG16Uint: WGPUTextureFormat = 0x00000013;
pub const WGPUTextureFormat_RG16Sint: WGPUTextureFormat = 0x00000014;
pub const WGPUTextureFormat_RG16Float: WGPUTextureFormat = 0x00000015;
pub const WGPUTextureFormat_RGBA8Unorm: WGPUTextureFormat = 0x00000016;
pub const WGPUTextureFormat_RGBA8UnormSrgb: WGPUTextureFormat = 0x00000017;
pub const WGPUTextureFormat_RGBA8Snorm: WGPUTextureFormat = 0x00000018;
pub const WGPUTextureFormat_RGBA8Uint: WGPUTextureFormat = 0x00000019;
pub const WGPUTextureFormat_RGBA8Sint: WGPUTextureFormat = 0x0000001A;
pub const WGPUTextureFormat_BGRA8Unorm: WGPUTextureFormat = 0x0000001B;
pub const WGPUTextureFormat_BGRA8UnormSrgb: WGPUTextureFormat = 0x0000001C;
pub const WGPUTextureFormat_RGB10A2Uint: WGPUTextureFormat = 0x0000001D;
pub const WGPUTextureFormat_RGB10A2Unorm: WGPUTextureFormat = 0x0000001E;
pub const WGPUTextureFormat_RG11B10Ufloat: WGPUTextureFormat = 0x0000001F;
pub const WGPUTextureFormat_RGB9E5Ufloat: WGPUTextureFormat = 0x00000020;
pub const WGPUTextureFormat_RG32Float: WGPUTextureFormat = 0x00000021;
pub const WGPUTextureFormat_RG32Uint: WGPUTextureFormat = 0x00000022;
pub const WGPUTextureFormat_RG32Sint: WGPUTextureFormat = 0x00000023;
pub const WGPUTextureFormat_RGBA16Unorm: WGPUTextureFormat = 0x00000024;
pub const WGPUTextureFormat_RGBA16Snorm: WGPUTextureFormat = 0x00000025;
pub const WGPUTextureFormat_RGBA16Uint: WGPUTextureFormat = 0x00000026;
pub const WGPUTextureFormat_RGBA16Sint: WGPUTextureFormat = 0x00000027;
pub const WGPUTextureFormat_RGBA16Float: WGPUTextureFormat = 0x00000028;
pub const WGPUTextureFormat_RGBA32Float: WGPUTextureFormat = 0x00000029;
pub const WGPUTextureFormat_RGBA32Uint: WGPUTextureFormat = 0x0000002A;
pub const WGPUTextureFormat_RGBA32Sint: WGPUTextureFormat = 0x0000002B;
pub const WGPUTextureFormat_Stencil8: WGPUTextureFormat = 0x0000002C;
pub const WGPUTextureFormat_Depth16Unorm: WGPUTextureFormat = 0x0000002D;
pub const WGPUTextureFormat_Depth24Plus: WGPUTextureFormat = 0x0000002E;
pub const WGPUTextureFormat_Depth24PlusStencil8: WGPUTextureFormat = 0x0000002F;
pub const WGPUTextureFormat_Depth32Float: WGPUTextureFormat = 0x00000030;
pub const WGPUTextureFormat_Depth32FloatStencil8: WGPUTextureFormat = 0x00000031;
pub const WGPUTextureFormat_BC1RGBAUnorm: WGPUTextureFormat = 0x00000032;
pub const WGPUTextureFormat_BC1RGBAUnormSrgb: WGPUTextureFormat = 0x00000033;
pub const WGPUTextureFormat_BC2RGBAUnorm: WGPUTextureFormat = 0x00000034;
pub const WGPUTextureFormat_BC2RGBAUnormSrgb: WGPUTextureFormat = 0x00000035;
pub const WGPUTextureFormat_BC3RGBAUnorm: WGPUTextureFormat = 0x00000036;
pub const WGPUTextureFormat_BC3RGBAUnormSrgb: WGPUTextureFormat = 0x00000037;
pub const WGPUTextureFormat_BC4RUnorm: WGPUTextureFormat = 0x00000038;
pub const WGPUTextureFormat_BC4RSnorm: WGPUTextureFormat = 0x00000039;
pub const WGPUTextureFormat_BC5RGUnorm: WGPUTextureFormat = 0x0000003A;
pub const WGPUTextureFormat_BC5RGSnorm: WGPUTextureFormat = 0x0000003B;
pub const WGPUTextureFormat_BC6HRGBUfloat: WGPUTextureFormat = 0x0000003C;
pub const WGPUTextureFormat_BC6HRGBFloat: WGPUTextureFormat = 0x0000003D;
pub const WGPUTextureFormat_BC7RGBAUnorm: WGPUTextureFormat = 0x0000003E;
pub const WGPUTextureFormat_BC7RGBAUnormSrgb: WGPUTextureFormat = 0x0000003F;
pub const WGPUTextureFormat_ETC2RGB8Unorm: WGPUTextureFormat = 0x00000040;
pub const WGPUTextureFormat_ETC2RGB8UnormSrgb: WGPUTextureFormat = 0x00000041;
pub const WGPUTextureFormat_ETC2RGB8A1Unorm: WGPUTextureFormat = 0x00000042;
pub const WGPUTextureFormat_ETC2RGB8A1UnormSrgb: WGPUTextureFormat = 0x00000043;
pub const WGPUTextureFormat_ETC2RGBA8Unorm: WGPUTextureFormat = 0x00000044;
pub const WGPUTextureFormat_ETC2RGBA8UnormSrgb: WGPUTextureFormat = 0x00000045;
pub const WGPUTextureFormat_EACR11Unorm: WGPUTextureFormat = 0x00000046;
pub const WGPUTextureFormat_EACR11Snorm: WGPUTextureFormat = 0x00000047;
pub const WGPUTextureFormat_EACRG11Unorm: WGPUTextureFormat = 0x00000048;
pub const WGPUTextureFormat_EACRG11Snorm: WGPUTextureFormat = 0x00000049;
pub const WGPUTextureFormat_ASTC4x4Unorm: WGPUTextureFormat = 0x0000004A;
pub const WGPUTextureFormat_ASTC4x4UnormSrgb: WGPUTextureFormat = 0x0000004B;
pub const WGPUTextureFormat_ASTC5x4Unorm: WGPUTextureFormat = 0x0000004C;
pub const WGPUTextureFormat_ASTC5x4UnormSrgb: WGPUTextureFormat = 0x0000004D;
pub const WGPUTextureFormat_ASTC5x5Unorm: WGPUTextureFormat = 0x0000004E;
pub const WGPUTextureFormat_ASTC5x5UnormSrgb: WGPUTextureFormat = 0x0000004F;
pub const WGPUTextureFormat_ASTC6x5Unorm: WGPUTextureFormat = 0x00000050;
pub const WGPUTextureFormat_ASTC6x5UnormSrgb: WGPUTextureFormat = 0x00000051;
pub const WGPUTextureFormat_ASTC6x6Unorm: WGPUTextureFormat = 0x00000052;
pub const WGPUTextureFormat_ASTC6x6UnormSrgb: WGPUTextureFormat = 0x00000053;
pub const WGPUTextureFormat_ASTC8x5Unorm: WGPUTextureFormat = 0x00000054;
pub const WGPUTextureFormat_ASTC8x5UnormSrgb: WGPUTextureFormat = 0x00000055;
pub const WGPUTextureFormat_ASTC8x6Unorm: WGPUTextureFormat = 0x00000056;
pub const WGPUTextureFormat_ASTC8x6UnormSrgb: WGPUTextureFormat = 0x00000057;
pub const WGPUTextureFormat_ASTC8x8Unorm: WGPUTextureFormat = 0x00000058;
pub const WGPUTextureFormat_ASTC8x8UnormSrgb: WGPUTextureFormat = 0x00000059;
pub const WGPUTextureFormat_ASTC10x5Unorm: WGPUTextureFormat = 0x0000005A;
pub const WGPUTextureFormat_ASTC10x5UnormSrgb: WGPUTextureFormat = 0x0000005B;
pub const WGPUTextureFormat_ASTC10x6Unorm: WGPUTextureFormat = 0x0000005C;
pub const WGPUTextureFormat_ASTC10x6UnormSrgb: WGPUTextureFormat = 0x0000005D;
pub const WGPUTextureFormat_ASTC10x8Unorm: WGPUTextureFormat = 0x0000005E;
pub const WGPUTextureFormat_ASTC10x8UnormSrgb: WGPUTextureFormat = 0x0000005F;
pub const WGPUTextureFormat_ASTC10x10Unorm: WGPUTextureFormat = 0x00000060;
pub const WGPUTextureFormat_ASTC10x10UnormSrgb: WGPUTextureFormat = 0x00000061;
pub const WGPUTextureFormat_ASTC12x10Unorm: WGPUTextureFormat = 0x00000062;
pub const WGPUTextureFormat_ASTC12x10UnormSrgb: WGPUTextureFormat = 0x00000063;
pub const WGPUTextureFormat_ASTC12x12Unorm: WGPUTextureFormat = 0x00000064;
pub const WGPUTextureFormat_ASTC12x12UnormSrgb: WGPUTextureFormat = 0x00000065;
pub const WGPUTextureFormat_R8BG8Biplanar420Unorm: WGPUTextureFormat = 0x00050000;
pub const WGPUTextureFormat_R10X6BG10X6Biplanar420Unorm: WGPUTextureFormat = 0x00050001;
pub const WGPUTextureFormat_R8BG8A8Triplanar420Unorm: WGPUTextureFormat = 0x00050002;
pub const WGPUTextureFormat_R8BG8Biplanar422Unorm: WGPUTextureFormat = 0x00050003;
pub const WGPUTextureFormat_R8BG8Biplanar444Unorm: WGPUTextureFormat = 0x00050004;
pub const WGPUTextureFormat_R10X6BG10X6Biplanar422Unorm: WGPUTextureFormat = 0x00050005;
pub const WGPUTextureFormat_R10X6BG10X6Biplanar444Unorm: WGPUTextureFormat = 0x00050006;
pub const WGPUTextureFormat_OpaqueYCbCrAndroid: WGPUTextureFormat = 0x00050007;
pub type WGPUTextureSampleType = u32;
pub const WGPUTextureSampleType_BindingNotUsed: WGPUTextureSampleType = 0x00000000;
pub const WGPUTextureSampleType_Undefined: WGPUTextureSampleType = 0x00000001;
pub const WGPUTextureSampleType_Float: WGPUTextureSampleType = 0x00000002;
pub const WGPUTextureSampleType_UnfilterableFloat: WGPUTextureSampleType = 0x00000003;
pub const WGPUTextureSampleType_Depth: WGPUTextureSampleType = 0x00000004;
pub const WGPUTextureSampleType_Sint: WGPUTextureSampleType = 0x00000005;
pub const WGPUTextureSampleType_Uint: WGPUTextureSampleType = 0x00000006;
pub type WGPUTextureViewDimension = u32;
pub const WGPUTextureViewDimension_Undefined: WGPUTextureViewDimension = 0x00000000;
pub const WGPUTextureViewDimension_1D: WGPUTextureViewDimension = 0x00000001;
pub const WGPUTextureViewDimension_2D: WGPUTextureViewDimension = 0x00000002;
pub const WGPUTextureViewDimension_2DArray: WGPUTextureViewDimension = 0x00000003;
pub const WGPUTextureViewDimension_Cube: WGPUTextureViewDimension = 0x00000004;
pub const WGPUTextureViewDimension_CubeArray: WGPUTextureViewDimension = 0x00000005;
pub const WGPUTextureViewDimension_3D: WGPUTextureViewDimension = 0x00000006;
pub type WGPUToneMappingMode = u32;
pub const WGPUToneMappingMode_Standard: WGPUToneMappingMode = 0x00000001;
pub const WGPUToneMappingMode_Extended: WGPUToneMappingMode = 0x00000002;
pub type WGPUVertexFormat = u32;
pub const WGPUVertexFormat_Uint8: WGPUVertexFormat = 0x00000001;
pub const WGPUVertexFormat_Uint8x2: WGPUVertexFormat = 0x00000002;
pub const WGPUVertexFormat_Uint8x4: WGPUVertexFormat = 0x00000003;
pub const WGPUVertexFormat_Sint8: WGPUVertexFormat = 0x00000004;
pub const WGPUVertexFormat_Sint8x2: WGPUVertexFormat = 0x00000005;
pub const WGPUVertexFormat_Sint8x4: WGPUVertexFormat = 0x00000006;
pub const WGPUVertexFormat_Unorm8: WGPUVertexFormat = 0x00000007;
pub const WGPUVertexFormat_Unorm8x2: WGPUVertexFormat = 0x00000008;
pub const WGPUVertexFormat_Unorm8x4: WGPUVertexFormat = 0x00000009;
pub const WGPUVertexFormat_Snorm8: WGPUVertexFormat = 0x0000000A;
pub const WGPUVertexFormat_Snorm8x2: WGPUVertexFormat = 0x0000000B;
pub const WGPUVertexFormat_Snorm8x4: WGPUVertexFormat = 0x0000000C;
pub const WGPUVertexFormat_Uint16: WGPUVertexFormat = 0x0000000D;
pub const WGPUVertexFormat_Uint16x2: WGPUVertexFormat = 0x0000000E;
pub const WGPUVertexFormat_Uint16x4: WGPUVertexFormat = 0x0000000F;
pub const WGPUVertexFormat_Sint16: WGPUVertexFormat = 0x00000010;
pub const WGPUVertexFormat_Sint16x2: WGPUVertexFormat = 0x00000011;
pub const WGPUVertexFormat_Sint16x4: WGPUVertexFormat = 0x00000012;
pub const WGPUVertexFormat_Unorm16: WGPUVertexFormat = 0x00000013;
pub const WGPUVertexFormat_Unorm16x2: WGPUVertexFormat = 0x00000014;
pub const WGPUVertexFormat_Unorm16x4: WGPUVertexFormat = 0x00000015;
pub const WGPUVertexFormat_Snorm16: WGPUVertexFormat = 0x00000016;
pub const WGPUVertexFormat_Snorm16x2: WGPUVertexFormat = 0x00000017;
pub const WGPUVertexFormat_Snorm16x4: WGPUVertexFormat = 0x00000018;
pub const WGPUVertexFormat_Float16: WGPUVertexFormat = 0x00000019;
pub const WGPUVertexFormat_Float16x2: WGPUVertexFormat = 0x0000001A;
pub const WGPUVertexFormat_Float16x4: WGPUVertexFormat = 0x0000001B;
pub const WGPUVertexFormat_Float32: WGPUVertexFormat = 0x0000001C;
pub const WGPUVertexFormat_Float32x2: WGPUVertexFormat = 0x0000001D;
pub const WGPUVertexFormat_Float32x3: WGPUVertexFormat = 0x0000001E;
pub const WGPUVertexFormat_Float32x4: WGPUVertexFormat = 0x0000001F;
pub const WGPUVertexFormat_Uint32: WGPUVertexFormat = 0x00000020;
pub const WGPUVertexFormat_Uint32x2: WGPUVertexFormat = 0x00000021;
pub const WGPUVertexFormat_Uint32x3: WGPUVertexFormat = 0x00000022;
pub const WGPUVertexFormat_Uint32x4: WGPUVertexFormat = 0x00000023;
pub const WGPUVertexFormat_Sint32: WGPUVertexFormat = 0x00000024;
pub const WGPUVertexFormat_Sint32x2: WGPUVertexFormat = 0x00000025;
pub const WGPUVertexFormat_Sint32x3: WGPUVertexFormat = 0x00000026;
pub const WGPUVertexFormat_Sint32x4: WGPUVertexFormat = 0x00000027;
pub const WGPUVertexFormat_Unorm10_10_10_2: WGPUVertexFormat = 0x00000028;
pub const WGPUVertexFormat_Unorm8x4BGRA: WGPUVertexFormat = 0x00000029;
pub const WGPUVertexFormat_Snorm10_10_10_2: WGPUVertexFormat = 0x0000002A;
pub type WGPUVertexStepMode = u32;
pub const WGPUVertexStepMode_Undefined: WGPUVertexStepMode = 0x00000000;
pub const WGPUVertexStepMode_Vertex: WGPUVertexStepMode = 0x00000001;
pub const WGPUVertexStepMode_Instance: WGPUVertexStepMode = 0x00000002;
pub type WGPUWaitStatus = u32;
pub const WGPUWaitStatus_Success: WGPUWaitStatus = 0x00000001;
pub const WGPUWaitStatus_TimedOut: WGPUWaitStatus = 0x00000002;
pub const WGPUWaitStatus_Error: WGPUWaitStatus = 0x00000003;
pub type WGPUWGSLLanguageFeatureName = u32;
pub const WGPUWGSLLanguageFeatureName_ReadonlyAndReadwriteStorageTextures:
    WGPUWGSLLanguageFeatureName = 0x00000001;
pub const WGPUWGSLLanguageFeatureName_Packed4x8IntegerDotProduct: WGPUWGSLLanguageFeatureName =
    0x00000002;
pub const WGPUWGSLLanguageFeatureName_UnrestrictedPointerParameters: WGPUWGSLLanguageFeatureName =
    0x00000003;
pub const WGPUWGSLLanguageFeatureName_PointerCompositeAccess: WGPUWGSLLanguageFeatureName =
    0x00000004;
pub const WGPUWGSLLanguageFeatureName_UniformBufferStandardLayout: WGPUWGSLLanguageFeatureName =
    0x00000005;
pub const WGPUWGSLLanguageFeatureName_SubgroupId: WGPUWGSLLanguageFeatureName = 0x00000006;
pub const WGPUWGSLLanguageFeatureName_TextureAndSamplerLet: WGPUWGSLLanguageFeatureName =
    0x00000007;
pub const WGPUWGSLLanguageFeatureName_SubgroupUniformity: WGPUWGSLLanguageFeatureName = 0x00000008;
pub const WGPUWGSLLanguageFeatureName_TextureFormatsTier1: WGPUWGSLLanguageFeatureName = 0x00000009;
pub const WGPUWGSLLanguageFeatureName_LinearIndexing: WGPUWGSLLanguageFeatureName = 0x0000000A;
pub const WGPUWGSLLanguageFeatureName_ImmediateAddressSpace: WGPUWGSLLanguageFeatureName =
    0x0000000B;
pub const WGPUWGSLLanguageFeatureName_BufferView: WGPUWGSLLanguageFeatureName = 0x0000000C;
pub const WGPUWGSLLanguageFeatureName_SwizzleAssignment: WGPUWGSLLanguageFeatureName = 0x0000000D;
pub const WGPUWGSLLanguageFeatureName_FragmentDepth: WGPUWGSLLanguageFeatureName = 0x0000000E;
pub const WGPUWGSLLanguageFeatureName_ChromiumTestingUnimplemented: WGPUWGSLLanguageFeatureName =
    0x00050000;
pub const WGPUWGSLLanguageFeatureName_ChromiumTestingUnsafeExperimental:
    WGPUWGSLLanguageFeatureName = 0x00050001;
pub const WGPUWGSLLanguageFeatureName_ChromiumTestingExperimental: WGPUWGSLLanguageFeatureName =
    0x00050002;
pub const WGPUWGSLLanguageFeatureName_ChromiumTestingShippedWithKillswitch:
    WGPUWGSLLanguageFeatureName = 0x00050003;
pub const WGPUWGSLLanguageFeatureName_ChromiumTestingShipped: WGPUWGSLLanguageFeatureName =
    0x00050004;
pub const WGPUWGSLLanguageFeatureName_SizedBindingArray: WGPUWGSLLanguageFeatureName = 0x00050005;
pub const WGPUWGSLLanguageFeatureName_TexelBuffers: WGPUWGSLLanguageFeatureName = 0x00050006;
pub const WGPUWGSLLanguageFeatureName_ChromiumPrint: WGPUWGSLLanguageFeatureName = 0x00050007;
pub const WGPUWGSLLanguageFeatureName_MultisampledArrayTextures: WGPUWGSLLanguageFeatureName =
    0x00050008;
pub const WGPUWGSLLanguageFeatureName_UnrestrictedAliasing: WGPUWGSLLanguageFeatureName =
    0x00050009;
pub type WGPUBufferUsage = u64;
pub type WGPUColorWriteMask = u64;
pub type WGPUHeapProperty = u64;
pub type WGPUMapMode = u64;
pub type WGPUShaderStage = u64;
pub type WGPUTextureUsage = u64;
pub const WGPUBufferUsage_None: WGPUBufferUsage = 0x0000000000000000;
pub const WGPUBufferUsage_MapRead: WGPUBufferUsage = 0x0000000000000001;
pub const WGPUBufferUsage_MapWrite: WGPUBufferUsage = 0x0000000000000002;
pub const WGPUBufferUsage_CopySrc: WGPUBufferUsage = 0x0000000000000004;
pub const WGPUBufferUsage_CopyDst: WGPUBufferUsage = 0x0000000000000008;
pub const WGPUBufferUsage_Index: WGPUBufferUsage = 0x0000000000000010;
pub const WGPUBufferUsage_Vertex: WGPUBufferUsage = 0x0000000000000020;
pub const WGPUBufferUsage_Uniform: WGPUBufferUsage = 0x0000000000000040;
pub const WGPUBufferUsage_Storage: WGPUBufferUsage = 0x0000000000000080;
pub const WGPUBufferUsage_Indirect: WGPUBufferUsage = 0x0000000000000100;
pub const WGPUBufferUsage_QueryResolve: WGPUBufferUsage = 0x0000000000000200;
pub const WGPUBufferUsage_TexelBuffer: WGPUBufferUsage = 0x0000000000000400;
pub const WGPUColorWriteMask_None: WGPUColorWriteMask = 0x0000000000000000;
pub const WGPUColorWriteMask_Red: WGPUColorWriteMask = 0x0000000000000001;
pub const WGPUColorWriteMask_Green: WGPUColorWriteMask = 0x0000000000000002;
pub const WGPUColorWriteMask_Blue: WGPUColorWriteMask = 0x0000000000000004;
pub const WGPUColorWriteMask_Alpha: WGPUColorWriteMask = 0x0000000000000008;
pub const WGPUColorWriteMask_All: WGPUColorWriteMask = 0x000000000000000F;
pub const WGPUHeapProperty_None: WGPUHeapProperty = 0x0000000000000000;
pub const WGPUHeapProperty_DeviceLocal: WGPUHeapProperty = 0x0000000000000001;
pub const WGPUHeapProperty_HostVisible: WGPUHeapProperty = 0x0000000000000002;
pub const WGPUHeapProperty_HostCoherent: WGPUHeapProperty = 0x0000000000000004;
pub const WGPUHeapProperty_HostUncached: WGPUHeapProperty = 0x0000000000000008;
pub const WGPUHeapProperty_HostCached: WGPUHeapProperty = 0x0000000000000010;
pub const WGPUMapMode_None: WGPUMapMode = 0x0000000000000000;
pub const WGPUMapMode_Read: WGPUMapMode = 0x0000000000000001;
pub const WGPUMapMode_Write: WGPUMapMode = 0x0000000000000002;
pub const WGPUShaderStage_None: WGPUShaderStage = 0x0000000000000000;
pub const WGPUShaderStage_Vertex: WGPUShaderStage = 0x0000000000000001;
pub const WGPUShaderStage_Fragment: WGPUShaderStage = 0x0000000000000002;
pub const WGPUShaderStage_Compute: WGPUShaderStage = 0x0000000000000004;
pub const WGPUTextureUsage_None: WGPUTextureUsage = 0x0000000000000000;
pub const WGPUTextureUsage_CopySrc: WGPUTextureUsage = 0x0000000000000001;
pub const WGPUTextureUsage_CopyDst: WGPUTextureUsage = 0x0000000000000002;
pub const WGPUTextureUsage_TextureBinding: WGPUTextureUsage = 0x0000000000000004;
pub const WGPUTextureUsage_StorageBinding: WGPUTextureUsage = 0x0000000000000008;
pub const WGPUTextureUsage_RenderAttachment: WGPUTextureUsage = 0x0000000000000010;
pub const WGPUTextureUsage_TransientAttachment: WGPUTextureUsage = 0x0000000000000020;
pub const WGPUTextureUsage_StorageAttachment: WGPUTextureUsage = 0x0000000000000040;
pub type WGPUCallback = Option<unsafe extern "C" fn(userdata: *mut c_void)>;
pub type WGPUProc = Option<unsafe extern "C" fn()>;
pub type WGPUBufferMapCallback = Option<
    unsafe extern "C" fn(
        status: WGPUMapAsyncStatus,
        message: WGPUStringView,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPUCompilationInfoCallback = Option<
    unsafe extern "C" fn(
        status: WGPUCompilationInfoRequestStatus,
        compilationInfo: *const WGPUCompilationInfo,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPUCreateComputePipelineAsyncCallback = Option<
    unsafe extern "C" fn(
        status: WGPUCreatePipelineAsyncStatus,
        pipeline: WGPUComputePipeline,
        message: WGPUStringView,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPUCreateRenderPipelineAsyncCallback = Option<
    unsafe extern "C" fn(
        status: WGPUCreatePipelineAsyncStatus,
        pipeline: WGPURenderPipeline,
        message: WGPUStringView,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPUDawnLoadCacheDataCallback = Option<
    unsafe extern "C" fn(
        keySize: usize,
        key: *const u8,
        valueSize: usize,
        value: *mut u8,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ) -> usize,
>;
pub type WGPUDawnStoreCacheDataCallback = Option<
    unsafe extern "C" fn(
        keySize: usize,
        key: *const u8,
        valueSize: usize,
        value: *const u8,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPUDeviceLostCallback = Option<
    unsafe extern "C" fn(
        device: *const WGPUDevice,
        reason: WGPUDeviceLostReason,
        message: WGPUStringView,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPUDisposeCallback = Option<
    unsafe extern "C" fn(
        status: WGPUCallbackStatus,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPULoggingCallback = Option<
    unsafe extern "C" fn(
        r#type: WGPULoggingType,
        message: WGPUStringView,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPUPopErrorScopeCallback = Option<
    unsafe extern "C" fn(
        status: WGPUPopErrorScopeStatus,
        r#type: WGPUErrorType,
        message: WGPUStringView,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPUQueueWorkDoneCallback = Option<
    unsafe extern "C" fn(
        status: WGPUQueueWorkDoneStatus,
        message: WGPUStringView,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPURequestAdapterCallback = Option<
    unsafe extern "C" fn(
        status: WGPURequestAdapterStatus,
        adapter: WGPUAdapter,
        message: WGPUStringView,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPURequestDeviceCallback = Option<
    unsafe extern "C" fn(
        status: WGPURequestDeviceStatus,
        device: WGPUDevice,
        message: WGPUStringView,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPUUncapturedErrorCallback = Option<
    unsafe extern "C" fn(
        device: *const WGPUDevice,
        r#type: WGPUErrorType,
        message: WGPUStringView,
        userdata1: *mut c_void,
        userdata2: *mut c_void,
    ),
>;
pub type WGPUProcCreateInstance =
    Option<unsafe extern "C" fn(descriptor: *const WGPUInstanceDescriptor) -> WGPUInstance>;
pub type WGPUProcGetInstanceFeatures =
    Option<unsafe extern "C" fn(features: *mut WGPUSupportedInstanceFeatures)>;
pub type WGPUProcGetInstanceLimits =
    Option<unsafe extern "C" fn(limits: *mut WGPUInstanceLimits) -> WGPUStatus>;
pub type WGPUProcHasInstanceFeature =
    Option<unsafe extern "C" fn(feature: WGPUInstanceFeatureName) -> u32>;
pub type WGPUProcGetProcAddress =
    Option<unsafe extern "C" fn(procName: WGPUStringView) -> WGPUProc>;
pub type WGPUProcAdapterCreateDevice = Option<
    unsafe extern "C" fn(
        adapter: WGPUAdapter,
        descriptor: *const WGPUDeviceDescriptor,
    ) -> WGPUDevice,
>;
pub type WGPUProcAdapterGetFeatures =
    Option<unsafe extern "C" fn(adapter: WGPUAdapter, features: *mut WGPUSupportedFeatures)>;
pub type WGPUProcAdapterGetFormatCapabilities = Option<
    unsafe extern "C" fn(
        adapter: WGPUAdapter,
        format: WGPUTextureFormat,
        capabilities: *mut WGPUDawnFormatCapabilities,
    ) -> WGPUStatus,
>;
pub type WGPUProcAdapterGetInfo =
    Option<unsafe extern "C" fn(adapter: WGPUAdapter, info: *mut WGPUAdapterInfo) -> WGPUStatus>;
pub type WGPUProcAdapterGetInstance =
    Option<unsafe extern "C" fn(adapter: WGPUAdapter) -> WGPUInstance>;
pub type WGPUProcAdapterGetLimits =
    Option<unsafe extern "C" fn(adapter: WGPUAdapter, limits: *mut WGPULimits) -> WGPUStatus>;
pub type WGPUProcAdapterHasFeature =
    Option<unsafe extern "C" fn(adapter: WGPUAdapter, feature: WGPUFeatureName) -> u32>;
pub type WGPUProcAdapterRequestDevice = Option<
    unsafe extern "C" fn(
        adapter: WGPUAdapter,
        descriptor: *const WGPUDeviceDescriptor,
        callbackInfo: WGPURequestDeviceCallbackInfo,
    ) -> WGPUFuture,
>;
pub type WGPUProcAdapterAddRef = Option<unsafe extern "C" fn(adapter: WGPUAdapter)>;
pub type WGPUProcAdapterRelease = Option<unsafe extern "C" fn(adapter: WGPUAdapter)>;
pub type WGPUProcAdapterInfoFreeMembers =
    Option<unsafe extern "C" fn(adapterInfo: WGPUAdapterInfo)>;
pub type WGPUProcAdapterPropertiesMemoryHeapsFreeMembers =
    Option<unsafe extern "C" fn(adapterPropertiesMemoryHeaps: WGPUAdapterPropertiesMemoryHeaps)>;
pub type WGPUProcAdapterPropertiesSubgroupMatrixConfigsFreeMembers = Option<
    unsafe extern "C" fn(
        adapterPropertiesSubgroupMatrixConfigs: WGPUAdapterPropertiesSubgroupMatrixConfigs,
    ),
>;
pub type WGPUProcBindGroupSetLabel =
    Option<unsafe extern "C" fn(bindGroup: WGPUBindGroup, label: WGPUStringView)>;
pub type WGPUProcBindGroupAddRef = Option<unsafe extern "C" fn(bindGroup: WGPUBindGroup)>;
pub type WGPUProcBindGroupRelease = Option<unsafe extern "C" fn(bindGroup: WGPUBindGroup)>;
pub type WGPUProcBindGroupLayoutSetLabel =
    Option<unsafe extern "C" fn(bindGroupLayout: WGPUBindGroupLayout, label: WGPUStringView)>;
pub type WGPUProcBindGroupLayoutAddRef =
    Option<unsafe extern "C" fn(bindGroupLayout: WGPUBindGroupLayout)>;
pub type WGPUProcBindGroupLayoutRelease =
    Option<unsafe extern "C" fn(bindGroupLayout: WGPUBindGroupLayout)>;
pub type WGPUProcBufferCreateTexelView = Option<
    unsafe extern "C" fn(
        buffer: WGPUBuffer,
        descriptor: *const WGPUTexelBufferViewDescriptor,
    ) -> WGPUTexelBufferView,
>;
pub type WGPUProcBufferDestroy = Option<unsafe extern "C" fn(buffer: WGPUBuffer)>;
pub type WGPUProcBufferGetConstMappedRange =
    Option<unsafe extern "C" fn(buffer: WGPUBuffer, offset: usize, size: usize) -> *const c_void>;
pub type WGPUProcBufferGetMappedRange =
    Option<unsafe extern "C" fn(buffer: WGPUBuffer, offset: usize, size: usize) -> *mut c_void>;
pub type WGPUProcBufferGetMapState =
    Option<unsafe extern "C" fn(buffer: WGPUBuffer) -> WGPUBufferMapState>;
pub type WGPUProcBufferGetSize = Option<unsafe extern "C" fn(buffer: WGPUBuffer) -> u64>;
pub type WGPUProcBufferGetUsage =
    Option<unsafe extern "C" fn(buffer: WGPUBuffer) -> WGPUBufferUsage>;
pub type WGPUProcBufferMapAsync = Option<
    unsafe extern "C" fn(
        buffer: WGPUBuffer,
        mode: WGPUMapMode,
        offset: usize,
        size: usize,
        callbackInfo: WGPUBufferMapCallbackInfo,
    ) -> WGPUFuture,
>;
pub type WGPUProcBufferReadMappedRange = Option<
    unsafe extern "C" fn(
        buffer: WGPUBuffer,
        offset: usize,
        data: *mut c_void,
        size: usize,
    ) -> WGPUStatus,
>;
pub type WGPUProcBufferSetLabel =
    Option<unsafe extern "C" fn(buffer: WGPUBuffer, label: WGPUStringView)>;
pub type WGPUProcBufferUnmap = Option<unsafe extern "C" fn(buffer: WGPUBuffer)>;
pub type WGPUProcBufferWriteMappedRange = Option<
    unsafe extern "C" fn(
        buffer: WGPUBuffer,
        offset: usize,
        data: *const c_void,
        size: usize,
    ) -> WGPUStatus,
>;
pub type WGPUProcBufferAddRef = Option<unsafe extern "C" fn(buffer: WGPUBuffer)>;
pub type WGPUProcBufferRelease = Option<unsafe extern "C" fn(buffer: WGPUBuffer)>;
pub type WGPUProcCommandBufferSetLabel =
    Option<unsafe extern "C" fn(commandBuffer: WGPUCommandBuffer, label: WGPUStringView)>;
pub type WGPUProcCommandBufferAddRef =
    Option<unsafe extern "C" fn(commandBuffer: WGPUCommandBuffer)>;
pub type WGPUProcCommandBufferRelease =
    Option<unsafe extern "C" fn(commandBuffer: WGPUCommandBuffer)>;
pub type WGPUProcCommandEncoderBeginComputePass = Option<
    unsafe extern "C" fn(
        commandEncoder: WGPUCommandEncoder,
        descriptor: *const WGPUComputePassDescriptor,
    ) -> WGPUComputePassEncoder,
>;
pub type WGPUProcCommandEncoderBeginRenderPass = Option<
    unsafe extern "C" fn(
        commandEncoder: WGPUCommandEncoder,
        descriptor: *const WGPURenderPassDescriptor,
    ) -> WGPURenderPassEncoder,
>;
pub type WGPUProcCommandEncoderClearBuffer = Option<
    unsafe extern "C" fn(
        commandEncoder: WGPUCommandEncoder,
        buffer: WGPUBuffer,
        offset: u64,
        size: u64,
    ),
>;
pub type WGPUProcCommandEncoderCopyBufferToBuffer = Option<
    unsafe extern "C" fn(
        commandEncoder: WGPUCommandEncoder,
        source: WGPUBuffer,
        sourceOffset: u64,
        destination: WGPUBuffer,
        destinationOffset: u64,
        size: u64,
    ),
>;
pub type WGPUProcCommandEncoderCopyBufferToTexture = Option<
    unsafe extern "C" fn(
        commandEncoder: WGPUCommandEncoder,
        source: *const WGPUTexelCopyBufferInfo,
        destination: *const WGPUTexelCopyTextureInfo,
        copySize: *const WGPUExtent3D,
    ),
>;
pub type WGPUProcCommandEncoderCopyTextureToBuffer = Option<
    unsafe extern "C" fn(
        commandEncoder: WGPUCommandEncoder,
        source: *const WGPUTexelCopyTextureInfo,
        destination: *const WGPUTexelCopyBufferInfo,
        copySize: *const WGPUExtent3D,
    ),
>;
pub type WGPUProcCommandEncoderCopyTextureToTexture = Option<
    unsafe extern "C" fn(
        commandEncoder: WGPUCommandEncoder,
        source: *const WGPUTexelCopyTextureInfo,
        destination: *const WGPUTexelCopyTextureInfo,
        copySize: *const WGPUExtent3D,
    ),
>;
pub type WGPUProcCommandEncoderFinish = Option<
    unsafe extern "C" fn(
        commandEncoder: WGPUCommandEncoder,
        descriptor: *const WGPUCommandBufferDescriptor,
    ) -> WGPUCommandBuffer,
>;
pub type WGPUProcCommandEncoderInjectValidationError =
    Option<unsafe extern "C" fn(commandEncoder: WGPUCommandEncoder, message: WGPUStringView)>;
pub type WGPUProcCommandEncoderInsertDebugMarker =
    Option<unsafe extern "C" fn(commandEncoder: WGPUCommandEncoder, markerLabel: WGPUStringView)>;
pub type WGPUProcCommandEncoderPopDebugGroup =
    Option<unsafe extern "C" fn(commandEncoder: WGPUCommandEncoder)>;
pub type WGPUProcCommandEncoderPushDebugGroup =
    Option<unsafe extern "C" fn(commandEncoder: WGPUCommandEncoder, groupLabel: WGPUStringView)>;
pub type WGPUProcCommandEncoderResolveQuerySet = Option<
    unsafe extern "C" fn(
        commandEncoder: WGPUCommandEncoder,
        querySet: WGPUQuerySet,
        firstQuery: u32,
        queryCount: u32,
        destination: WGPUBuffer,
        destinationOffset: u64,
    ),
>;
pub type WGPUProcCommandEncoderSetLabel =
    Option<unsafe extern "C" fn(commandEncoder: WGPUCommandEncoder, label: WGPUStringView)>;
pub type WGPUProcCommandEncoderSetResourceUsage = Option<
    unsafe extern "C" fn(
        commandEncoder: WGPUCommandEncoder,
        table: WGPUResourceTable,
        resource: *const WGPUUsageBindingResource,
        usage: WGPUResourceTableUsage,
    ),
>;
pub type WGPUProcCommandEncoderWriteBuffer = Option<
    unsafe extern "C" fn(
        commandEncoder: WGPUCommandEncoder,
        buffer: WGPUBuffer,
        bufferOffset: u64,
        data: *const c_void,
        size: usize,
    ),
>;
pub type WGPUProcCommandEncoderWriteTimestamp = Option<
    unsafe extern "C" fn(
        commandEncoder: WGPUCommandEncoder,
        querySet: WGPUQuerySet,
        queryIndex: u32,
    ),
>;
pub type WGPUProcCommandEncoderAddRef =
    Option<unsafe extern "C" fn(commandEncoder: WGPUCommandEncoder)>;
pub type WGPUProcCommandEncoderRelease =
    Option<unsafe extern "C" fn(commandEncoder: WGPUCommandEncoder)>;
pub type WGPUProcComputePassEncoderDispatchWorkgroups = Option<
    unsafe extern "C" fn(
        computePassEncoder: WGPUComputePassEncoder,
        workgroupCountX: u32,
        workgroupCountY: u32,
        workgroupCountZ: u32,
    ),
>;
pub type WGPUProcComputePassEncoderDispatchWorkgroupsIndirect = Option<
    unsafe extern "C" fn(
        computePassEncoder: WGPUComputePassEncoder,
        indirectBuffer: WGPUBuffer,
        indirectOffset: u64,
    ),
>;
pub type WGPUProcComputePassEncoderEnd =
    Option<unsafe extern "C" fn(computePassEncoder: WGPUComputePassEncoder)>;
pub type WGPUProcComputePassEncoderInsertDebugMarker = Option<
    unsafe extern "C" fn(computePassEncoder: WGPUComputePassEncoder, markerLabel: WGPUStringView),
>;
pub type WGPUProcComputePassEncoderPopDebugGroup =
    Option<unsafe extern "C" fn(computePassEncoder: WGPUComputePassEncoder)>;
pub type WGPUProcComputePassEncoderPushDebugGroup = Option<
    unsafe extern "C" fn(computePassEncoder: WGPUComputePassEncoder, groupLabel: WGPUStringView),
>;
pub type WGPUProcComputePassEncoderSetBindGroup = Option<
    unsafe extern "C" fn(
        computePassEncoder: WGPUComputePassEncoder,
        groupIndex: u32,
        group: WGPUBindGroup,
        dynamicOffsetCount: usize,
        dynamicOffsets: *const u32,
    ),
>;
pub type WGPUProcComputePassEncoderSetImmediates = Option<
    unsafe extern "C" fn(
        computePassEncoder: WGPUComputePassEncoder,
        offset: u32,
        data: *const c_void,
        size: usize,
    ),
>;
pub type WGPUProcComputePassEncoderSetLabel =
    Option<unsafe extern "C" fn(computePassEncoder: WGPUComputePassEncoder, label: WGPUStringView)>;
pub type WGPUProcComputePassEncoderSetPipeline = Option<
    unsafe extern "C" fn(computePassEncoder: WGPUComputePassEncoder, pipeline: WGPUComputePipeline),
>;
pub type WGPUProcComputePassEncoderSetResourceTable = Option<
    unsafe extern "C" fn(computePassEncoder: WGPUComputePassEncoder, table: WGPUResourceTable),
>;
pub type WGPUProcComputePassEncoderSetResourceUsage = Option<
    unsafe extern "C" fn(
        computePassEncoder: WGPUComputePassEncoder,
        table: WGPUResourceTable,
        resource: *const WGPUUsageBindingResource,
        usage: WGPUResourceTableUsage,
    ),
>;
pub type WGPUProcComputePassEncoderWriteTimestamp = Option<
    unsafe extern "C" fn(
        computePassEncoder: WGPUComputePassEncoder,
        querySet: WGPUQuerySet,
        queryIndex: u32,
    ),
>;
pub type WGPUProcComputePassEncoderAddRef =
    Option<unsafe extern "C" fn(computePassEncoder: WGPUComputePassEncoder)>;
pub type WGPUProcComputePassEncoderRelease =
    Option<unsafe extern "C" fn(computePassEncoder: WGPUComputePassEncoder)>;
pub type WGPUProcComputePipelineGetBindGroupLayout = Option<
    unsafe extern "C" fn(
        computePipeline: WGPUComputePipeline,
        groupIndex: u32,
    ) -> WGPUBindGroupLayout,
>;
pub type WGPUProcComputePipelineSetLabel =
    Option<unsafe extern "C" fn(computePipeline: WGPUComputePipeline, label: WGPUStringView)>;
pub type WGPUProcComputePipelineAddRef =
    Option<unsafe extern "C" fn(computePipeline: WGPUComputePipeline)>;
pub type WGPUProcComputePipelineRelease =
    Option<unsafe extern "C" fn(computePipeline: WGPUComputePipeline)>;
pub type WGPUProcDawnDrmFormatCapabilitiesFreeMembers =
    Option<unsafe extern "C" fn(dawnDrmFormatCapabilities: WGPUDawnDrmFormatCapabilities)>;
pub type WGPUProcDeviceCreateBindGroup = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUBindGroupDescriptor,
    ) -> WGPUBindGroup,
>;
pub type WGPUProcDeviceCreateBindGroupLayout = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUBindGroupLayoutDescriptor,
    ) -> WGPUBindGroupLayout,
>;
pub type WGPUProcDeviceCreateBuffer = Option<
    unsafe extern "C" fn(device: WGPUDevice, descriptor: *const WGPUBufferDescriptor) -> WGPUBuffer,
>;
pub type WGPUProcDeviceCreateCommandEncoder = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUCommandEncoderDescriptor,
    ) -> WGPUCommandEncoder,
>;
pub type WGPUProcDeviceCreateComputePipeline = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUComputePipelineDescriptor,
    ) -> WGPUComputePipeline,
>;
pub type WGPUProcDeviceCreateComputePipelineAsync = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUComputePipelineDescriptor,
        callbackInfo: WGPUCreateComputePipelineAsyncCallbackInfo,
    ) -> WGPUFuture,
>;
pub type WGPUProcDeviceCreateErrorBuffer = Option<
    unsafe extern "C" fn(device: WGPUDevice, descriptor: *const WGPUBufferDescriptor) -> WGPUBuffer,
>;
pub type WGPUProcDeviceCreateErrorComputePipeline =
    Option<unsafe extern "C" fn(device: WGPUDevice, label: WGPUStringView) -> WGPUComputePipeline>;
pub type WGPUProcDeviceCreateErrorExternalTexture =
    Option<unsafe extern "C" fn(device: WGPUDevice) -> WGPUExternalTexture>;
pub type WGPUProcDeviceCreateErrorRenderPipeline =
    Option<unsafe extern "C" fn(device: WGPUDevice, label: WGPUStringView) -> WGPURenderPipeline>;
pub type WGPUProcDeviceCreateErrorShaderModule = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUShaderModuleDescriptor,
        errorMessage: WGPUStringView,
    ) -> WGPUShaderModule,
>;
pub type WGPUProcDeviceCreateErrorTexture = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUTextureDescriptor,
    ) -> WGPUTexture,
>;
pub type WGPUProcDeviceCreateExternalTexture = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        externalTextureDescriptor: *const WGPUExternalTextureDescriptor,
    ) -> WGPUExternalTexture,
>;
pub type WGPUProcDeviceCreatePipelineLayout = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUPipelineLayoutDescriptor,
    ) -> WGPUPipelineLayout,
>;
pub type WGPUProcDeviceCreateQuerySet = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUQuerySetDescriptor,
    ) -> WGPUQuerySet,
>;
pub type WGPUProcDeviceCreateRenderBundleEncoder = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPURenderBundleEncoderDescriptor,
    ) -> WGPURenderBundleEncoder,
>;
pub type WGPUProcDeviceCreateRenderPipeline = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPURenderPipelineDescriptor,
    ) -> WGPURenderPipeline,
>;
pub type WGPUProcDeviceCreateRenderPipelineAsync = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPURenderPipelineDescriptor,
        callbackInfo: WGPUCreateRenderPipelineAsyncCallbackInfo,
    ) -> WGPUFuture,
>;
pub type WGPUProcDeviceCreateResourceTable = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUResourceTableDescriptor,
    ) -> WGPUResourceTable,
>;
pub type WGPUProcDeviceCreateSampler = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUSamplerDescriptor,
    ) -> WGPUSampler,
>;
pub type WGPUProcDeviceCreateShaderModule = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUShaderModuleDescriptor,
    ) -> WGPUShaderModule,
>;
pub type WGPUProcDeviceCreateTexture = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUTextureDescriptor,
    ) -> WGPUTexture,
>;
pub type WGPUProcDeviceDestroy = Option<unsafe extern "C" fn(device: WGPUDevice)>;
pub type WGPUProcDeviceForceLoss = Option<
    unsafe extern "C" fn(device: WGPUDevice, r#type: WGPUDeviceLostReason, message: WGPUStringView),
>;
pub type WGPUProcDeviceGetAdapter = Option<unsafe extern "C" fn(device: WGPUDevice) -> WGPUAdapter>;
pub type WGPUProcDeviceGetAdapterInfo = Option<
    unsafe extern "C" fn(device: WGPUDevice, adapterInfo: *mut WGPUAdapterInfo) -> WGPUStatus,
>;
pub type WGPUProcDeviceGetAHardwareBufferProperties = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        handle: *mut c_void,
        properties: *mut WGPUAHardwareBufferProperties,
    ) -> WGPUStatus,
>;
pub type WGPUProcDeviceGetFeatures =
    Option<unsafe extern "C" fn(device: WGPUDevice, features: *mut WGPUSupportedFeatures)>;
pub type WGPUProcDeviceGetLimits =
    Option<unsafe extern "C" fn(device: WGPUDevice, limits: *mut WGPULimits) -> WGPUStatus>;
pub type WGPUProcDeviceGetLostFuture =
    Option<unsafe extern "C" fn(device: WGPUDevice) -> WGPUFuture>;
pub type WGPUProcDeviceGetQueue = Option<unsafe extern "C" fn(device: WGPUDevice) -> WGPUQueue>;
pub type WGPUProcDeviceHasFeature =
    Option<unsafe extern "C" fn(device: WGPUDevice, feature: WGPUFeatureName) -> u32>;
pub type WGPUProcDeviceImportSharedBufferMemory = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUSharedBufferMemoryDescriptor,
    ) -> WGPUSharedBufferMemory,
>;
pub type WGPUProcDeviceImportSharedFence = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUSharedFenceDescriptor,
    ) -> WGPUSharedFence,
>;
pub type WGPUProcDeviceImportSharedTextureMemory = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        descriptor: *const WGPUSharedTextureMemoryDescriptor,
    ) -> WGPUSharedTextureMemory,
>;
pub type WGPUProcDeviceInjectError = Option<
    unsafe extern "C" fn(device: WGPUDevice, r#type: WGPUErrorType, message: WGPUStringView),
>;
pub type WGPUProcDevicePopErrorScope = Option<
    unsafe extern "C" fn(
        device: WGPUDevice,
        callbackInfo: WGPUPopErrorScopeCallbackInfo,
    ) -> WGPUFuture,
>;
pub type WGPUProcDevicePushErrorScope =
    Option<unsafe extern "C" fn(device: WGPUDevice, filter: WGPUErrorFilter)>;
pub type WGPUProcDeviceSetLabel =
    Option<unsafe extern "C" fn(device: WGPUDevice, label: WGPUStringView)>;
pub type WGPUProcDeviceSetLoggingCallback =
    Option<unsafe extern "C" fn(device: WGPUDevice, callbackInfo: WGPULoggingCallbackInfo)>;
pub type WGPUProcDeviceTick = Option<unsafe extern "C" fn(device: WGPUDevice)>;
pub type WGPUProcDeviceValidateTextureDescriptor =
    Option<unsafe extern "C" fn(device: WGPUDevice, descriptor: *const WGPUTextureDescriptor)>;
pub type WGPUProcDeviceAddRef = Option<unsafe extern "C" fn(device: WGPUDevice)>;
pub type WGPUProcDeviceRelease = Option<unsafe extern "C" fn(device: WGPUDevice)>;
pub type WGPUProcExternalTextureDestroy =
    Option<unsafe extern "C" fn(externalTexture: WGPUExternalTexture)>;
pub type WGPUProcExternalTextureExpire =
    Option<unsafe extern "C" fn(externalTexture: WGPUExternalTexture)>;
pub type WGPUProcExternalTextureRefresh =
    Option<unsafe extern "C" fn(externalTexture: WGPUExternalTexture)>;
pub type WGPUProcExternalTextureSetLabel =
    Option<unsafe extern "C" fn(externalTexture: WGPUExternalTexture, label: WGPUStringView)>;
pub type WGPUProcExternalTextureAddRef =
    Option<unsafe extern "C" fn(externalTexture: WGPUExternalTexture)>;
pub type WGPUProcExternalTextureRelease =
    Option<unsafe extern "C" fn(externalTexture: WGPUExternalTexture)>;
pub type WGPUProcInstanceCreateSurface = Option<
    unsafe extern "C" fn(
        instance: WGPUInstance,
        descriptor: *const WGPUSurfaceDescriptor,
    ) -> WGPUSurface,
>;
pub type WGPUProcInstanceGetWGSLLanguageFeatures = Option<
    unsafe extern "C" fn(instance: WGPUInstance, features: *mut WGPUSupportedWGSLLanguageFeatures),
>;
pub type WGPUProcInstanceHasWGSLLanguageFeature = Option<
    unsafe extern "C" fn(instance: WGPUInstance, feature: WGPUWGSLLanguageFeatureName) -> u32,
>;
pub type WGPUProcInstanceProcessEvents = Option<unsafe extern "C" fn(instance: WGPUInstance)>;
pub type WGPUProcInstanceRequestAdapter = Option<
    unsafe extern "C" fn(
        instance: WGPUInstance,
        options: *const WGPURequestAdapterOptions,
        callbackInfo: WGPURequestAdapterCallbackInfo,
    ) -> WGPUFuture,
>;
pub type WGPUProcInstanceWaitAny = Option<
    unsafe extern "C" fn(
        instance: WGPUInstance,
        futureCount: usize,
        futures: *mut WGPUFutureWaitInfo,
        timeoutNS: u64,
    ) -> WGPUWaitStatus,
>;
pub type WGPUProcInstanceAddRef = Option<unsafe extern "C" fn(instance: WGPUInstance)>;
pub type WGPUProcInstanceRelease = Option<unsafe extern "C" fn(instance: WGPUInstance)>;
pub type WGPUProcPipelineLayoutSetLabel =
    Option<unsafe extern "C" fn(pipelineLayout: WGPUPipelineLayout, label: WGPUStringView)>;
pub type WGPUProcPipelineLayoutAddRef =
    Option<unsafe extern "C" fn(pipelineLayout: WGPUPipelineLayout)>;
pub type WGPUProcPipelineLayoutRelease =
    Option<unsafe extern "C" fn(pipelineLayout: WGPUPipelineLayout)>;
pub type WGPUProcQuerySetDestroy = Option<unsafe extern "C" fn(querySet: WGPUQuerySet)>;
pub type WGPUProcQuerySetGetCount = Option<unsafe extern "C" fn(querySet: WGPUQuerySet) -> u32>;
pub type WGPUProcQuerySetGetType =
    Option<unsafe extern "C" fn(querySet: WGPUQuerySet) -> WGPUQueryType>;
pub type WGPUProcQuerySetSetLabel =
    Option<unsafe extern "C" fn(querySet: WGPUQuerySet, label: WGPUStringView)>;
pub type WGPUProcQuerySetAddRef = Option<unsafe extern "C" fn(querySet: WGPUQuerySet)>;
pub type WGPUProcQuerySetRelease = Option<unsafe extern "C" fn(querySet: WGPUQuerySet)>;
pub type WGPUProcQueueCopyExternalTextureForBrowser = Option<
    unsafe extern "C" fn(
        queue: WGPUQueue,
        source: *const WGPUImageCopyExternalTexture,
        destination: *const WGPUTexelCopyTextureInfo,
        copySize: *const WGPUExtent3D,
        options: *const WGPUCopyTextureForBrowserOptions,
    ),
>;
pub type WGPUProcQueueCopyTextureForBrowser = Option<
    unsafe extern "C" fn(
        queue: WGPUQueue,
        source: *const WGPUTexelCopyTextureInfo,
        destination: *const WGPUTexelCopyTextureInfo,
        copySize: *const WGPUExtent3D,
        options: *const WGPUCopyTextureForBrowserOptions,
    ),
>;
pub type WGPUProcQueueOnSubmittedWorkDone = Option<
    unsafe extern "C" fn(
        queue: WGPUQueue,
        callbackInfo: WGPUQueueWorkDoneCallbackInfo,
    ) -> WGPUFuture,
>;
pub type WGPUProcQueueSetLabel =
    Option<unsafe extern "C" fn(queue: WGPUQueue, label: WGPUStringView)>;
pub type WGPUProcQueueSubmit = Option<
    unsafe extern "C" fn(queue: WGPUQueue, commandCount: usize, commands: *const WGPUCommandBuffer),
>;
pub type WGPUProcQueueWriteBuffer = Option<
    unsafe extern "C" fn(
        queue: WGPUQueue,
        buffer: WGPUBuffer,
        bufferOffset: u64,
        data: *const c_void,
        size: usize,
    ),
>;
pub type WGPUProcQueueWriteTexture = Option<
    unsafe extern "C" fn(
        queue: WGPUQueue,
        destination: *const WGPUTexelCopyTextureInfo,
        data: *const c_void,
        dataSize: usize,
        dataLayout: *const WGPUTexelCopyBufferLayout,
        writeSize: *const WGPUExtent3D,
    ),
>;
pub type WGPUProcQueueAddRef = Option<unsafe extern "C" fn(queue: WGPUQueue)>;
pub type WGPUProcQueueRelease = Option<unsafe extern "C" fn(queue: WGPUQueue)>;
pub type WGPUProcRenderBundleSetLabel =
    Option<unsafe extern "C" fn(renderBundle: WGPURenderBundle, label: WGPUStringView)>;
pub type WGPUProcRenderBundleAddRef = Option<unsafe extern "C" fn(renderBundle: WGPURenderBundle)>;
pub type WGPUProcRenderBundleRelease = Option<unsafe extern "C" fn(renderBundle: WGPURenderBundle)>;
pub type WGPUProcRenderBundleEncoderDraw = Option<
    unsafe extern "C" fn(
        renderBundleEncoder: WGPURenderBundleEncoder,
        vertexCount: u32,
        instanceCount: u32,
        firstVertex: u32,
        firstInstance: u32,
    ),
>;
pub type WGPUProcRenderBundleEncoderDrawIndexed = Option<
    unsafe extern "C" fn(
        renderBundleEncoder: WGPURenderBundleEncoder,
        indexCount: u32,
        instanceCount: u32,
        firstIndex: u32,
        baseVertex: i32,
        firstInstance: u32,
    ),
>;
pub type WGPUProcRenderBundleEncoderDrawIndexedIndirect = Option<
    unsafe extern "C" fn(
        renderBundleEncoder: WGPURenderBundleEncoder,
        indirectBuffer: WGPUBuffer,
        indirectOffset: u64,
    ),
>;
pub type WGPUProcRenderBundleEncoderDrawIndirect = Option<
    unsafe extern "C" fn(
        renderBundleEncoder: WGPURenderBundleEncoder,
        indirectBuffer: WGPUBuffer,
        indirectOffset: u64,
    ),
>;
pub type WGPUProcRenderBundleEncoderFinish = Option<
    unsafe extern "C" fn(
        renderBundleEncoder: WGPURenderBundleEncoder,
        descriptor: *const WGPURenderBundleDescriptor,
    ) -> WGPURenderBundle,
>;
pub type WGPUProcRenderBundleEncoderInsertDebugMarker = Option<
    unsafe extern "C" fn(renderBundleEncoder: WGPURenderBundleEncoder, markerLabel: WGPUStringView),
>;
pub type WGPUProcRenderBundleEncoderPopDebugGroup =
    Option<unsafe extern "C" fn(renderBundleEncoder: WGPURenderBundleEncoder)>;
pub type WGPUProcRenderBundleEncoderPushDebugGroup = Option<
    unsafe extern "C" fn(renderBundleEncoder: WGPURenderBundleEncoder, groupLabel: WGPUStringView),
>;
pub type WGPUProcRenderBundleEncoderSetBindGroup = Option<
    unsafe extern "C" fn(
        renderBundleEncoder: WGPURenderBundleEncoder,
        groupIndex: u32,
        group: WGPUBindGroup,
        dynamicOffsetCount: usize,
        dynamicOffsets: *const u32,
    ),
>;
pub type WGPUProcRenderBundleEncoderSetImmediates = Option<
    unsafe extern "C" fn(
        renderBundleEncoder: WGPURenderBundleEncoder,
        offset: u32,
        data: *const c_void,
        size: usize,
    ),
>;
pub type WGPUProcRenderBundleEncoderSetIndexBuffer = Option<
    unsafe extern "C" fn(
        renderBundleEncoder: WGPURenderBundleEncoder,
        buffer: WGPUBuffer,
        format: WGPUIndexFormat,
        offset: u64,
        size: u64,
    ),
>;
pub type WGPUProcRenderBundleEncoderSetLabel = Option<
    unsafe extern "C" fn(renderBundleEncoder: WGPURenderBundleEncoder, label: WGPUStringView),
>;
pub type WGPUProcRenderBundleEncoderSetPipeline = Option<
    unsafe extern "C" fn(
        renderBundleEncoder: WGPURenderBundleEncoder,
        pipeline: WGPURenderPipeline,
    ),
>;
pub type WGPUProcRenderBundleEncoderSetVertexBuffer = Option<
    unsafe extern "C" fn(
        renderBundleEncoder: WGPURenderBundleEncoder,
        slot: u32,
        buffer: WGPUBuffer,
        offset: u64,
        size: u64,
    ),
>;
pub type WGPUProcRenderBundleEncoderAddRef =
    Option<unsafe extern "C" fn(renderBundleEncoder: WGPURenderBundleEncoder)>;
pub type WGPUProcRenderBundleEncoderRelease =
    Option<unsafe extern "C" fn(renderBundleEncoder: WGPURenderBundleEncoder)>;
pub type WGPUProcRenderPassEncoderBeginOcclusionQuery =
    Option<unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder, queryIndex: u32)>;
pub type WGPUProcRenderPassEncoderDraw = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        vertexCount: u32,
        instanceCount: u32,
        firstVertex: u32,
        firstInstance: u32,
    ),
>;
pub type WGPUProcRenderPassEncoderDrawIndexed = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        indexCount: u32,
        instanceCount: u32,
        firstIndex: u32,
        baseVertex: i32,
        firstInstance: u32,
    ),
>;
pub type WGPUProcRenderPassEncoderDrawIndexedIndirect = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        indirectBuffer: WGPUBuffer,
        indirectOffset: u64,
    ),
>;
pub type WGPUProcRenderPassEncoderDrawIndirect = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        indirectBuffer: WGPUBuffer,
        indirectOffset: u64,
    ),
>;
pub type WGPUProcRenderPassEncoderEnd =
    Option<unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder)>;
pub type WGPUProcRenderPassEncoderEndOcclusionQuery =
    Option<unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder)>;
pub type WGPUProcRenderPassEncoderExecuteBundles = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        bundleCount: usize,
        bundles: *const WGPURenderBundle,
    ),
>;
pub type WGPUProcRenderPassEncoderInsertDebugMarker = Option<
    unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder, markerLabel: WGPUStringView),
>;
pub type WGPUProcRenderPassEncoderMultiDrawIndexedIndirect = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        indirectBuffer: WGPUBuffer,
        indirectOffset: u64,
        maxDrawCount: u32,
        drawCountBuffer: WGPUBuffer,
        drawCountBufferOffset: u64,
    ),
>;
pub type WGPUProcRenderPassEncoderMultiDrawIndirect = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        indirectBuffer: WGPUBuffer,
        indirectOffset: u64,
        maxDrawCount: u32,
        drawCountBuffer: WGPUBuffer,
        drawCountBufferOffset: u64,
    ),
>;
pub type WGPUProcRenderPassEncoderPixelLocalStorageBarrier =
    Option<unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder)>;
pub type WGPUProcRenderPassEncoderPopDebugGroup =
    Option<unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder)>;
pub type WGPUProcRenderPassEncoderPushDebugGroup = Option<
    unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder, groupLabel: WGPUStringView),
>;
pub type WGPUProcRenderPassEncoderSetBindGroup = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        groupIndex: u32,
        group: WGPUBindGroup,
        dynamicOffsetCount: usize,
        dynamicOffsets: *const u32,
    ),
>;
pub type WGPUProcRenderPassEncoderSetBlendConstant =
    Option<unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder, color: *const WGPUColor)>;
pub type WGPUProcRenderPassEncoderSetImmediates = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        offset: u32,
        data: *const c_void,
        size: usize,
    ),
>;
pub type WGPUProcRenderPassEncoderSetIndexBuffer = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        buffer: WGPUBuffer,
        format: WGPUIndexFormat,
        offset: u64,
        size: u64,
    ),
>;
pub type WGPUProcRenderPassEncoderSetLabel =
    Option<unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder, label: WGPUStringView)>;
pub type WGPUProcRenderPassEncoderSetPipeline = Option<
    unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder, pipeline: WGPURenderPipeline),
>;
pub type WGPUProcRenderPassEncoderSetResourceTable = Option<
    unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder, table: WGPUResourceTable),
>;
pub type WGPUProcRenderPassEncoderSetScissorRect = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        x: u32,
        y: u32,
        width: u32,
        height: u32,
    ),
>;
pub type WGPUProcRenderPassEncoderSetStencilReference =
    Option<unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder, reference: u32)>;
pub type WGPUProcRenderPassEncoderSetVertexBuffer = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        slot: u32,
        buffer: WGPUBuffer,
        offset: u64,
        size: u64,
    ),
>;
pub type WGPUProcRenderPassEncoderSetViewport = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        minDepth: f32,
        maxDepth: f32,
    ),
>;
pub type WGPUProcRenderPassEncoderWriteTimestamp = Option<
    unsafe extern "C" fn(
        renderPassEncoder: WGPURenderPassEncoder,
        querySet: WGPUQuerySet,
        queryIndex: u32,
    ),
>;
pub type WGPUProcRenderPassEncoderAddRef =
    Option<unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder)>;
pub type WGPUProcRenderPassEncoderRelease =
    Option<unsafe extern "C" fn(renderPassEncoder: WGPURenderPassEncoder)>;
pub type WGPUProcRenderPipelineGetBindGroupLayout = Option<
    unsafe extern "C" fn(
        renderPipeline: WGPURenderPipeline,
        groupIndex: u32,
    ) -> WGPUBindGroupLayout,
>;
pub type WGPUProcRenderPipelineSetLabel =
    Option<unsafe extern "C" fn(renderPipeline: WGPURenderPipeline, label: WGPUStringView)>;
pub type WGPUProcRenderPipelineAddRef =
    Option<unsafe extern "C" fn(renderPipeline: WGPURenderPipeline)>;
pub type WGPUProcRenderPipelineRelease =
    Option<unsafe extern "C" fn(renderPipeline: WGPURenderPipeline)>;
pub type WGPUProcResourceTableDestroy =
    Option<unsafe extern "C" fn(resourceTable: WGPUResourceTable)>;
pub type WGPUProcResourceTableGetSize =
    Option<unsafe extern "C" fn(resourceTable: WGPUResourceTable) -> u32>;
pub type WGPUProcResourceTableInsert = Option<
    unsafe extern "C" fn(
        resourceTable: WGPUResourceTable,
        resource: *const WGPUBindingResource,
    ) -> u32,
>;
pub type WGPUProcResourceTableRemove =
    Option<unsafe extern "C" fn(resourceTable: WGPUResourceTable, slot: u32) -> WGPUStatus>;
pub type WGPUProcResourceTableSetLabel =
    Option<unsafe extern "C" fn(resourceTable: WGPUResourceTable, label: WGPUStringView)>;
pub type WGPUProcResourceTableSetResourceUsage = Option<
    unsafe extern "C" fn(
        resourceTable: WGPUResourceTable,
        resource: *const WGPUUsageBindingResource,
        usage: WGPUResourceTableUsage,
    ),
>;
pub type WGPUProcResourceTableUpdate = Option<
    unsafe extern "C" fn(
        resourceTable: WGPUResourceTable,
        slot: u32,
        resource: *const WGPUBindingResource,
    ) -> WGPUStatus,
>;
pub type WGPUProcResourceTableAddRef =
    Option<unsafe extern "C" fn(resourceTable: WGPUResourceTable)>;
pub type WGPUProcResourceTableRelease =
    Option<unsafe extern "C" fn(resourceTable: WGPUResourceTable)>;
pub type WGPUProcSamplerSetLabel =
    Option<unsafe extern "C" fn(sampler: WGPUSampler, label: WGPUStringView)>;
pub type WGPUProcSamplerAddRef = Option<unsafe extern "C" fn(sampler: WGPUSampler)>;
pub type WGPUProcSamplerRelease = Option<unsafe extern "C" fn(sampler: WGPUSampler)>;
pub type WGPUProcShaderModuleGetCompilationInfo = Option<
    unsafe extern "C" fn(
        shaderModule: WGPUShaderModule,
        callbackInfo: WGPUCompilationInfoCallbackInfo,
    ) -> WGPUFuture,
>;
pub type WGPUProcShaderModuleSetLabel =
    Option<unsafe extern "C" fn(shaderModule: WGPUShaderModule, label: WGPUStringView)>;
pub type WGPUProcShaderModuleAddRef = Option<unsafe extern "C" fn(shaderModule: WGPUShaderModule)>;
pub type WGPUProcShaderModuleRelease = Option<unsafe extern "C" fn(shaderModule: WGPUShaderModule)>;
pub type WGPUProcSharedBufferMemoryBeginAccess = Option<
    unsafe extern "C" fn(
        sharedBufferMemory: WGPUSharedBufferMemory,
        buffer: WGPUBuffer,
        descriptor: *const WGPUSharedBufferMemoryBeginAccessDescriptor,
    ) -> WGPUStatus,
>;
pub type WGPUProcSharedBufferMemoryCreateBuffer = Option<
    unsafe extern "C" fn(
        sharedBufferMemory: WGPUSharedBufferMemory,
        descriptor: *const WGPUBufferDescriptor,
    ) -> WGPUBuffer,
>;
pub type WGPUProcSharedBufferMemoryEndAccess = Option<
    unsafe extern "C" fn(
        sharedBufferMemory: WGPUSharedBufferMemory,
        buffer: WGPUBuffer,
        descriptor: *mut WGPUSharedBufferMemoryEndAccessState,
    ) -> WGPUStatus,
>;
pub type WGPUProcSharedBufferMemoryGetProperties = Option<
    unsafe extern "C" fn(
        sharedBufferMemory: WGPUSharedBufferMemory,
        properties: *mut WGPUSharedBufferMemoryProperties,
    ) -> WGPUStatus,
>;
pub type WGPUProcSharedBufferMemoryIsDeviceLost =
    Option<unsafe extern "C" fn(sharedBufferMemory: WGPUSharedBufferMemory) -> u32>;
pub type WGPUProcSharedBufferMemorySetLabel =
    Option<unsafe extern "C" fn(sharedBufferMemory: WGPUSharedBufferMemory, label: WGPUStringView)>;
pub type WGPUProcSharedBufferMemoryAddRef =
    Option<unsafe extern "C" fn(sharedBufferMemory: WGPUSharedBufferMemory)>;
pub type WGPUProcSharedBufferMemoryRelease =
    Option<unsafe extern "C" fn(sharedBufferMemory: WGPUSharedBufferMemory)>;
pub type WGPUProcSharedBufferMemoryEndAccessStateFreeMembers = Option<
    unsafe extern "C" fn(sharedBufferMemoryEndAccessState: WGPUSharedBufferMemoryEndAccessState),
>;
pub type WGPUProcSharedFenceExportInfo = Option<
    unsafe extern "C" fn(sharedFence: WGPUSharedFence, info: *mut WGPUSharedFenceExportInfo),
>;
pub type WGPUProcSharedFenceSetLabel =
    Option<unsafe extern "C" fn(sharedFence: WGPUSharedFence, label: WGPUStringView)>;
pub type WGPUProcSharedFenceAddRef = Option<unsafe extern "C" fn(sharedFence: WGPUSharedFence)>;
pub type WGPUProcSharedFenceRelease = Option<unsafe extern "C" fn(sharedFence: WGPUSharedFence)>;
pub type WGPUProcSharedTextureMemoryBeginAccess = Option<
    unsafe extern "C" fn(
        sharedTextureMemory: WGPUSharedTextureMemory,
        texture: WGPUTexture,
        descriptor: *const WGPUSharedTextureMemoryBeginAccessDescriptor,
    ) -> WGPUStatus,
>;
pub type WGPUProcSharedTextureMemoryCreateTexture = Option<
    unsafe extern "C" fn(
        sharedTextureMemory: WGPUSharedTextureMemory,
        descriptor: *const WGPUTextureDescriptor,
    ) -> WGPUTexture,
>;
pub type WGPUProcSharedTextureMemoryEndAccess = Option<
    unsafe extern "C" fn(
        sharedTextureMemory: WGPUSharedTextureMemory,
        texture: WGPUTexture,
        descriptor: *mut WGPUSharedTextureMemoryEndAccessState,
    ) -> WGPUStatus,
>;
pub type WGPUProcSharedTextureMemoryGetProperties = Option<
    unsafe extern "C" fn(
        sharedTextureMemory: WGPUSharedTextureMemory,
        properties: *mut WGPUSharedTextureMemoryProperties,
    ) -> WGPUStatus,
>;
pub type WGPUProcSharedTextureMemoryIsDeviceLost =
    Option<unsafe extern "C" fn(sharedTextureMemory: WGPUSharedTextureMemory) -> u32>;
pub type WGPUProcSharedTextureMemorySetLabel = Option<
    unsafe extern "C" fn(sharedTextureMemory: WGPUSharedTextureMemory, label: WGPUStringView),
>;
pub type WGPUProcSharedTextureMemoryAddRef =
    Option<unsafe extern "C" fn(sharedTextureMemory: WGPUSharedTextureMemory)>;
pub type WGPUProcSharedTextureMemoryRelease =
    Option<unsafe extern "C" fn(sharedTextureMemory: WGPUSharedTextureMemory)>;
pub type WGPUProcSharedTextureMemoryEndAccessStateFreeMembers = Option<
    unsafe extern "C" fn(sharedTextureMemoryEndAccessState: WGPUSharedTextureMemoryEndAccessState),
>;
pub type WGPUProcSupportedFeaturesFreeMembers =
    Option<unsafe extern "C" fn(supportedFeatures: WGPUSupportedFeatures)>;
pub type WGPUProcSupportedInstanceFeaturesFreeMembers =
    Option<unsafe extern "C" fn(supportedInstanceFeatures: WGPUSupportedInstanceFeatures)>;
pub type WGPUProcSupportedWGSLLanguageFeaturesFreeMembers =
    Option<unsafe extern "C" fn(supportedWGSLLanguageFeatures: WGPUSupportedWGSLLanguageFeatures)>;
pub type WGPUProcSurfaceConfigure =
    Option<unsafe extern "C" fn(surface: WGPUSurface, config: *const WGPUSurfaceConfiguration)>;
pub type WGPUProcSurfaceGetCapabilities = Option<
    unsafe extern "C" fn(
        surface: WGPUSurface,
        adapter: WGPUAdapter,
        capabilities: *mut WGPUSurfaceCapabilities,
    ) -> WGPUStatus,
>;
pub type WGPUProcSurfaceGetCurrentTexture =
    Option<unsafe extern "C" fn(surface: WGPUSurface, surfaceTexture: *mut WGPUSurfaceTexture)>;
pub type WGPUProcSurfacePresent = Option<unsafe extern "C" fn(surface: WGPUSurface) -> WGPUStatus>;
pub type WGPUProcSurfaceSetLabel =
    Option<unsafe extern "C" fn(surface: WGPUSurface, label: WGPUStringView)>;
pub type WGPUProcSurfaceUnconfigure = Option<unsafe extern "C" fn(surface: WGPUSurface)>;
pub type WGPUProcSurfaceAddRef = Option<unsafe extern "C" fn(surface: WGPUSurface)>;
pub type WGPUProcSurfaceRelease = Option<unsafe extern "C" fn(surface: WGPUSurface)>;
pub type WGPUProcSurfaceCapabilitiesFreeMembers =
    Option<unsafe extern "C" fn(surfaceCapabilities: WGPUSurfaceCapabilities)>;
pub type WGPUProcTexelBufferViewSetLabel =
    Option<unsafe extern "C" fn(texelBufferView: WGPUTexelBufferView, label: WGPUStringView)>;
pub type WGPUProcTexelBufferViewAddRef =
    Option<unsafe extern "C" fn(texelBufferView: WGPUTexelBufferView)>;
pub type WGPUProcTexelBufferViewRelease =
    Option<unsafe extern "C" fn(texelBufferView: WGPUTexelBufferView)>;
pub type WGPUProcTextureCreateErrorView = Option<
    unsafe extern "C" fn(
        texture: WGPUTexture,
        descriptor: *const WGPUTextureViewDescriptor,
    ) -> WGPUTextureView,
>;
pub type WGPUProcTextureCreateView = Option<
    unsafe extern "C" fn(
        texture: WGPUTexture,
        descriptor: *const WGPUTextureViewDescriptor,
    ) -> WGPUTextureView,
>;
pub type WGPUProcTextureDestroy = Option<unsafe extern "C" fn(texture: WGPUTexture)>;
pub type WGPUProcTextureGetDepthOrArrayLayers =
    Option<unsafe extern "C" fn(texture: WGPUTexture) -> u32>;
pub type WGPUProcTextureGetDimension =
    Option<unsafe extern "C" fn(texture: WGPUTexture) -> WGPUTextureDimension>;
pub type WGPUProcTextureGetFormat =
    Option<unsafe extern "C" fn(texture: WGPUTexture) -> WGPUTextureFormat>;
pub type WGPUProcTextureGetHeight = Option<unsafe extern "C" fn(texture: WGPUTexture) -> u32>;
pub type WGPUProcTextureGetMipLevelCount =
    Option<unsafe extern "C" fn(texture: WGPUTexture) -> u32>;
pub type WGPUProcTextureGetSampleCount = Option<unsafe extern "C" fn(texture: WGPUTexture) -> u32>;
pub type WGPUProcTextureGetTextureBindingViewDimension =
    Option<unsafe extern "C" fn(texture: WGPUTexture) -> WGPUTextureViewDimension>;
pub type WGPUProcTextureGetUsage =
    Option<unsafe extern "C" fn(texture: WGPUTexture) -> WGPUTextureUsage>;
pub type WGPUProcTextureGetWidth = Option<unsafe extern "C" fn(texture: WGPUTexture) -> u32>;
pub type WGPUProcTextureSetLabel =
    Option<unsafe extern "C" fn(texture: WGPUTexture, label: WGPUStringView)>;
pub type WGPUProcTextureSetOwnershipForMemoryDump =
    Option<unsafe extern "C" fn(texture: WGPUTexture, ownerGuid: u64)>;
pub type WGPUProcTextureAddRef = Option<unsafe extern "C" fn(texture: WGPUTexture)>;
pub type WGPUProcTextureRelease = Option<unsafe extern "C" fn(texture: WGPUTexture)>;
pub type WGPUProcTextureViewSetLabel =
    Option<unsafe extern "C" fn(textureView: WGPUTextureView, label: WGPUStringView)>;
pub type WGPUProcTextureViewAddRef = Option<unsafe extern "C" fn(textureView: WGPUTextureView)>;
pub type WGPUProcTextureViewRelease = Option<unsafe extern "C" fn(textureView: WGPUTextureView)>;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUStringView {
    pub data: *const c_char,
    pub length: usize,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUChainedStruct {
    pub next: *mut WGPUChainedStruct,
    pub sType: WGPUSType,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUBufferMapCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub mode: WGPUCallbackMode,
    pub callback: WGPUBufferMapCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUCompilationInfoCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub mode: WGPUCallbackMode,
    pub callback: WGPUCompilationInfoCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUCreateComputePipelineAsyncCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub mode: WGPUCallbackMode,
    pub callback: WGPUCreateComputePipelineAsyncCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUCreateRenderPipelineAsyncCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub mode: WGPUCallbackMode,
    pub callback: WGPUCreateRenderPipelineAsyncCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnLoadCacheDataCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub callback: WGPUDawnLoadCacheDataCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnStoreCacheDataCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub callback: WGPUDawnStoreCacheDataCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDeviceLostCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub mode: WGPUCallbackMode,
    pub callback: WGPUDeviceLostCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDisposeCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub mode: WGPUCallbackMode,
    pub callback: WGPUDisposeCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPULoggingCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub callback: WGPULoggingCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUPopErrorScopeCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub mode: WGPUCallbackMode,
    pub callback: WGPUPopErrorScopeCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUQueueWorkDoneCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub mode: WGPUCallbackMode,
    pub callback: WGPUQueueWorkDoneCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURequestAdapterCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub mode: WGPUCallbackMode,
    pub callback: WGPURequestAdapterCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURequestDeviceCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub mode: WGPUCallbackMode,
    pub callback: WGPURequestDeviceCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUUncapturedErrorCallbackInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub callback: WGPUUncapturedErrorCallback,
    pub userdata1: *mut c_void,
    pub userdata2: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUAdapterPropertiesD3D {
    pub chain: WGPUChainedStruct,
    pub shaderModel: u32,
    pub adapterLUIDLowPart: u32,
    pub adapterLUIDHighPart: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUAdapterPropertiesDrm {
    pub chain: WGPUChainedStruct,
    pub hasPrimary: u32,
    pub hasRender: u32,
    pub primaryMajor: u64,
    pub primaryMinor: u64,
    pub renderMajor: u64,
    pub renderMinor: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUAdapterPropertiesVk {
    pub chain: WGPUChainedStruct,
    pub driverVersion: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUAdapterPropertiesWGPU {
    pub chain: WGPUChainedStruct,
    pub backendType: WGPUBackendType,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUBindingResource {
    pub nextInChain: *mut WGPUChainedStruct,
    pub buffer: WGPUBuffer,
    pub offset: u64,
    pub size: u64,
    pub sampler: WGPUSampler,
    pub textureView: WGPUTextureView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUBlendComponent {
    pub operation: WGPUBlendOperation,
    pub srcFactor: WGPUBlendFactor,
    pub dstFactor: WGPUBlendFactor,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUBufferBindingLayout {
    pub nextInChain: *mut WGPUChainedStruct,
    pub r#type: WGPUBufferBindingType,
    pub hasDynamicOffset: u32,
    pub minBindingSize: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUBufferHostMappedPointer {
    pub chain: WGPUChainedStruct,
    pub pointer: *mut c_void,
    pub disposeCallback: WGPUCallback,
    pub userdata: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUColor {
    pub r: f64,
    pub g: f64,
    pub b: f64,
    pub a: f64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUColorSpaceDawn {
    pub nextInChain: *mut WGPUChainedStruct,
    pub primaries: WGPUColorSpacePrimariesDawn,
    pub transfer: WGPUColorSpaceTransferDawn,
    pub yCbCrRange: WGPUColorSpaceYCbCrRangeDawn,
    pub yCbCrMatrix: WGPUColorSpaceYCbCrMatrixDawn,
    pub hdrReferenceWhiteLuminance: f32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUColorTargetStateExpandResolveTextureDawn {
    pub chain: WGPUChainedStruct,
    pub enabled: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUCommandBufferDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUCompatibilityModeLimits {
    pub chain: WGPUChainedStruct,
    pub maxStorageBuffersInVertexStage: u32,
    pub maxStorageTexturesInVertexStage: u32,
    pub maxStorageBuffersInFragmentStage: u32,
    pub maxStorageTexturesInFragmentStage: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUConstantEntry {
    pub nextInChain: *mut WGPUChainedStruct,
    pub key: WGPUStringView,
    pub value: f64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUCopyTextureForBrowserOptions {
    pub nextInChain: *mut WGPUChainedStruct,
    pub flipY: u32,
    pub needsColorSpaceConversion: u32,
    pub srcAlphaMode: WGPUAlphaMode,
    pub srcTransferFunctionParameters: *const f32,
    pub conversionMatrix: *const f32,
    pub dstTransferFunctionParameters: *const f32,
    pub dstAlphaMode: WGPUAlphaMode,
    pub internalUsage: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnAdapterPropertiesPowerPreference {
    pub chain: WGPUChainedStruct,
    pub powerPreference: WGPUPowerPreference,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnBufferDescriptorErrorInfoFromWireClient {
    pub chain: WGPUChainedStruct,
    pub outOfMemory: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnCacheDeviceDescriptor {
    pub chain: WGPUChainedStruct,
    pub isolationKey: WGPUStringView,
    pub dawnLoadCacheDataCallbackInfo: WGPUDawnLoadCacheDataCallbackInfo,
    pub dawnStoreCacheDataCallbackInfo: WGPUDawnStoreCacheDataCallbackInfo,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnCompilationMessageUtf16 {
    pub chain: WGPUChainedStruct,
    pub linePos: u64,
    pub offset: u64,
    pub length: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnConsumeAdapterDescriptor {
    pub chain: WGPUChainedStruct,
    pub consumeAdapter: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnDeviceAllocatorControl {
    pub chain: WGPUChainedStruct,
    pub allocatorHeapBlockSize: usize,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnDrmFormatProperties {
    pub modifier: u64,
    pub modifierPlaneCount: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnEncoderInternalUsageDescriptor {
    pub chain: WGPUChainedStruct,
    pub useInternalUsages: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnFakeBufferOOMForTesting {
    pub chain: WGPUChainedStruct,
    pub fakeOOMAtWireClientMap: u32,
    pub fakeOOMAtNativeMap: u32,
    pub fakeOOMAtDevice: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnFakeDeviceInitializeErrorForTesting {
    pub chain: WGPUChainedStruct,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnHostMappedPointerLimits {
    pub chain: WGPUChainedStruct,
    pub hostMappedPointerAlignment: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnInjectedInvalidSType {
    pub chain: WGPUChainedStruct,
    pub invalidSType: WGPUSType,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnRenderPassSampleCount {
    pub chain: WGPUChainedStruct,
    pub sampleCount: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnShaderModuleSPIRVOptionsDescriptor {
    pub chain: WGPUChainedStruct,
    pub allowNonUniformDerivatives: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnShaderSourceSPIRV {
    pub chain: WGPUChainedStruct,
    pub codeSize: usize,
    pub code: *const u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnTexelCopyBufferRowAlignmentLimits {
    pub chain: WGPUChainedStruct,
    pub minTexelCopyBufferRowAlignment: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnTextureInternalUsageDescriptor {
    pub chain: WGPUChainedStruct,
    pub internalUsage: WGPUTextureUsage,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnTogglesDescriptor {
    pub chain: WGPUChainedStruct,
    pub enabledToggleCount: usize,
    pub enabledToggles: *const *const c_char,
    pub disabledToggleCount: usize,
    pub disabledToggles: *const *const c_char,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnWGSLBlocklist {
    pub chain: WGPUChainedStruct,
    pub blocklistedFeatureCount: usize,
    pub blocklistedFeatures: *const *const c_char,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnWireWGSLControl {
    pub chain: WGPUChainedStruct,
    pub enableExperimental: u32,
    pub enableUnsafe: u32,
    pub enableTesting: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUEmscriptenSurfaceSourceCanvasHTMLSelector {
    pub chain: WGPUChainedStruct,
    pub selector: WGPUStringView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUExtent2D {
    pub width: u32,
    pub height: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUExtent3D {
    pub width: u32,
    pub height: u32,
    pub depthOrArrayLayers: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUExternalTextureBindingEntry {
    pub chain: WGPUChainedStruct,
    pub externalTexture: WGPUExternalTexture,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUExternalTextureBindingLayout {
    pub chain: WGPUChainedStruct,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUFuture {
    pub id: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUInstanceLimits {
    pub nextInChain: *mut WGPUChainedStruct,
    pub timedWaitAnyMaxCount: usize,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUINTERNAL_HAVE_EMDAWNWEBGPU_HEADER {
    pub unused: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUMemoryHeapInfo {
    pub properties: WGPUHeapProperty,
    pub size: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUMultisampleState {
    pub nextInChain: *mut WGPUChainedStruct,
    pub count: u32,
    pub mask: u32,
    pub alphaToCoverageEnabled: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUOrigin2D {
    pub x: u32,
    pub y: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUOrigin3D {
    pub x: u32,
    pub y: u32,
    pub z: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUPassTimestampWrites {
    pub nextInChain: *mut WGPUChainedStruct,
    pub querySet: WGPUQuerySet,
    pub beginningOfPassWriteIndex: u32,
    pub endOfPassWriteIndex: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUPipelineLayoutResourceTable {
    pub chain: WGPUChainedStruct,
    pub usesResourceTable: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUPipelineLayoutStorageAttachment {
    pub nextInChain: *mut WGPUChainedStruct,
    pub offset: u64,
    pub format: WGPUTextureFormat,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUPrimitiveState {
    pub nextInChain: *mut WGPUChainedStruct,
    pub topology: WGPUPrimitiveTopology,
    pub stripIndexFormat: WGPUIndexFormat,
    pub frontFace: WGPUFrontFace,
    pub cullMode: WGPUCullMode,
    pub unclippedDepth: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUQuerySetDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub r#type: WGPUQueryType,
    pub count: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUQueueDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURenderBundleDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURenderBundleEncoderResourceTable {
    pub chain: WGPUChainedStruct,
    pub usesResourceTable: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURenderPassDepthStencilAttachment {
    pub nextInChain: *mut WGPUChainedStruct,
    pub view: WGPUTextureView,
    pub depthLoadOp: WGPULoadOp,
    pub depthStoreOp: WGPUStoreOp,
    pub depthClearValue: f32,
    pub depthReadOnly: u32,
    pub stencilLoadOp: WGPULoadOp,
    pub stencilStoreOp: WGPUStoreOp,
    pub stencilClearValue: u32,
    pub stencilReadOnly: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURenderPassDescriptorResolveRect {
    pub chain: WGPUChainedStruct,
    pub colorOffsetX: u32,
    pub colorOffsetY: u32,
    pub resolveOffsetX: u32,
    pub resolveOffsetY: u32,
    pub width: u32,
    pub height: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURenderPassMaxDrawCount {
    pub chain: WGPUChainedStruct,
    pub maxDrawCount: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURequestAdapterWebGPUBackendOptions {
    pub chain: WGPUChainedStruct,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURequestAdapterWebXROptions {
    pub chain: WGPUChainedStruct,
    pub xrCompatible: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUResourceTableDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub size: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSamplerBindingLayout {
    pub nextInChain: *mut WGPUChainedStruct,
    pub r#type: WGPUSamplerBindingType,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUShaderModuleCompilationOptions {
    pub chain: WGPUChainedStruct,
    pub strictMath: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUShaderSourceSPIRV {
    pub chain: WGPUChainedStruct,
    pub codeSize: u32,
    pub code: *const u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUShaderSourceWGSL {
    pub chain: WGPUChainedStruct,
    pub code: WGPUStringView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedBufferMemoryBeginAccessDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub initialized: u32,
    pub fenceCount: usize,
    pub fences: *const WGPUSharedFence,
    pub signaledValueCount: usize,
    pub signaledValues: *const u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedBufferMemoryEndAccessState {
    pub nextInChain: *mut WGPUChainedStruct,
    pub initialized: u32,
    pub fenceCount: usize,
    pub fences: *const WGPUSharedFence,
    pub signaledValueCount: usize,
    pub signaledValues: *const u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedBufferMemoryFromWindowsHandleDescriptor {
    pub chain: WGPUChainedStruct,
    pub handle: *mut c_void,
    pub size: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedBufferMemoryHostPointerDescriptor {
    pub chain: WGPUChainedStruct,
    pub pointer: *mut c_void,
    pub size: u64,
    pub disposeCallbackInfo: WGPUDisposeCallbackInfo,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedBufferMemoryProperties {
    pub nextInChain: *mut WGPUChainedStruct,
    pub usage: WGPUBufferUsage,
    pub size: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceDXGISharedHandleDescriptor {
    pub chain: WGPUChainedStruct,
    pub handle: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceDXGISharedHandleExportInfo {
    pub chain: WGPUChainedStruct,
    pub handle: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceEGLSyncDescriptor {
    pub chain: WGPUChainedStruct,
    pub sync: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceEGLSyncExportInfo {
    pub chain: WGPUChainedStruct,
    pub sync: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceMTLSharedEventDescriptor {
    pub chain: WGPUChainedStruct,
    pub sharedEvent: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceMTLSharedEventExportInfo {
    pub chain: WGPUChainedStruct,
    pub sharedEvent: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceSyncFDDescriptor {
    pub chain: WGPUChainedStruct,
    pub handle: i32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceSyncFDExportInfo {
    pub chain: WGPUChainedStruct,
    pub handle: i32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceVkSemaphoreOpaqueFDDescriptor {
    pub chain: WGPUChainedStruct,
    pub handle: i32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceVkSemaphoreOpaqueFDExportInfo {
    pub chain: WGPUChainedStruct,
    pub handle: i32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceVkSemaphoreZirconHandleDescriptor {
    pub chain: WGPUChainedStruct,
    pub handle: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceVkSemaphoreZirconHandleExportInfo {
    pub chain: WGPUChainedStruct,
    pub handle: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryAHardwareBufferDescriptor {
    pub chain: WGPUChainedStruct,
    pub handle: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryD3D11BeginState {
    pub chain: WGPUChainedStruct,
    pub requiresEndAccessFence: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryD3DSwapchainBeginState {
    pub chain: WGPUChainedStruct,
    pub isSwapchain: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryDmaBufPlane {
    pub fd: i32,
    pub offset: u64,
    pub stride: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryDXGISharedHandleDescriptor {
    pub chain: WGPUChainedStruct,
    pub handle: *mut c_void,
    pub useKeyedMutex: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryEGLImageDescriptor {
    pub chain: WGPUChainedStruct,
    pub image: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryIOSurfaceDescriptor {
    pub chain: WGPUChainedStruct,
    pub ioSurface: *mut c_void,
    pub allowStorageBinding: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryOpaqueFDDescriptor {
    pub chain: WGPUChainedStruct,
    pub vkImageCreateInfo: *const c_void,
    pub memoryFD: i32,
    pub memoryTypeIndex: u32,
    pub allocationSize: u64,
    pub dedicatedAllocation: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryVkDedicatedAllocationDescriptor {
    pub chain: WGPUChainedStruct,
    pub dedicatedAllocation: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryVkImageLayoutBeginState {
    pub chain: WGPUChainedStruct,
    pub oldLayout: i32,
    pub newLayout: i32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryVkImageLayoutEndState {
    pub chain: WGPUChainedStruct,
    pub oldLayout: i32,
    pub newLayout: i32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryZirconHandleDescriptor {
    pub chain: WGPUChainedStruct,
    pub memoryFD: u32,
    pub allocationSize: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUStaticSamplerBindingLayout {
    pub chain: WGPUChainedStruct,
    pub sampler: WGPUSampler,
    pub sampledTextureBinding: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUStencilFaceState {
    pub compare: WGPUCompareFunction,
    pub failOp: WGPUStencilOperation,
    pub depthFailOp: WGPUStencilOperation,
    pub passOp: WGPUStencilOperation,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUStorageTextureBindingLayout {
    pub nextInChain: *mut WGPUChainedStruct,
    pub access: WGPUStorageTextureAccess,
    pub format: WGPUTextureFormat,
    pub viewDimension: WGPUTextureViewDimension,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSubgroupMatrixConfig {
    pub componentType: WGPUSubgroupMatrixComponentType,
    pub resultComponentType: WGPUSubgroupMatrixComponentType,
    pub M: u32,
    pub N: u32,
    pub K: u32,
    pub minSubgroupSize: u32,
    pub maxSubgroupSize: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSupportedFeatures {
    pub featureCount: usize,
    pub features: *const WGPUFeatureName,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSupportedInstanceFeatures {
    pub featureCount: usize,
    pub features: *const WGPUInstanceFeatureName,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSupportedWGSLLanguageFeatures {
    pub featureCount: usize,
    pub features: *const WGPUWGSLLanguageFeatureName,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceCapabilities {
    pub nextInChain: *mut WGPUChainedStruct,
    pub usages: WGPUTextureUsage,
    pub formatCount: usize,
    pub formats: *const WGPUTextureFormat,
    pub presentModeCount: usize,
    pub presentModes: *const WGPUPresentMode,
    pub alphaModeCount: usize,
    pub alphaModes: *const WGPUCompositeAlphaMode,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceColorManagement {
    pub chain: WGPUChainedStruct,
    pub colorSpace: WGPUPredefinedColorSpace,
    pub toneMappingMode: WGPUToneMappingMode,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceConfiguration {
    pub nextInChain: *mut WGPUChainedStruct,
    pub device: WGPUDevice,
    pub format: WGPUTextureFormat,
    pub usage: WGPUTextureUsage,
    pub width: u32,
    pub height: u32,
    pub viewFormatCount: usize,
    pub viewFormats: *const WGPUTextureFormat,
    pub alphaMode: WGPUCompositeAlphaMode,
    pub presentMode: WGPUPresentMode,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceDescriptorFromWindowsCoreWindow {
    pub chain: WGPUChainedStruct,
    pub coreWindow: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceDescriptorFromWindowsUWPSwapChainPanel {
    pub chain: WGPUChainedStruct,
    pub swapChainPanel: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceDescriptorFromWindowsWinUISwapChainPanel {
    pub chain: WGPUChainedStruct,
    pub swapChainPanel: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceSourceAndroidNativeWindow {
    pub chain: WGPUChainedStruct,
    pub window: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceSourceMetalLayer {
    pub chain: WGPUChainedStruct,
    pub layer: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceSourceWaylandSurface {
    pub chain: WGPUChainedStruct,
    pub display: *mut c_void,
    pub surface: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceSourceWindowsHWND {
    pub chain: WGPUChainedStruct,
    pub hinstance: *mut c_void,
    pub hwnd: *mut c_void,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceSourceXCBWindow {
    pub chain: WGPUChainedStruct,
    pub connection: *mut c_void,
    pub window: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceSourceXlibWindow {
    pub chain: WGPUChainedStruct,
    pub display: *mut c_void,
    pub window: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceTexture {
    pub nextInChain: *mut WGPUChainedStruct,
    pub texture: WGPUTexture,
    pub status: WGPUSurfaceGetCurrentTextureStatus,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUTexelBufferBindingEntry {
    pub chain: WGPUChainedStruct,
    pub texelBufferView: WGPUTexelBufferView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUTexelBufferBindingLayout {
    pub chain: WGPUChainedStruct,
    pub access: WGPUTexelBufferAccess,
    pub format: WGPUTextureFormat,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUTexelBufferViewDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub format: WGPUTextureFormat,
    pub offset: u64,
    pub size: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUTexelCopyBufferLayout {
    pub offset: u64,
    pub bytesPerRow: u32,
    pub rowsPerImage: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUTextureBindingLayout {
    pub nextInChain: *mut WGPUChainedStruct,
    pub sampleType: WGPUTextureSampleType,
    pub viewDimension: WGPUTextureViewDimension,
    pub multisampled: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUTextureBindingViewDimension {
    pub chain: WGPUChainedStruct,
    pub textureBindingViewDimension: WGPUTextureViewDimension,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUTextureComponentSwizzle {
    pub r: WGPUComponentSwizzle,
    pub g: WGPUComponentSwizzle,
    pub b: WGPUComponentSwizzle,
    pub a: WGPUComponentSwizzle,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUUsageBindingResource {
    pub nextInChain: *mut WGPUChainedStruct,
    pub buffer: WGPUBuffer,
    pub texture: WGPUTexture,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUVertexAttribute {
    pub nextInChain: *mut WGPUChainedStruct,
    pub format: WGPUVertexFormat,
    pub offset: u64,
    pub shaderLocation: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUYCbCrVkDescriptor {
    pub chain: WGPUChainedStruct,
    pub vkFormat: u32,
    pub vkYCbCrModel: u32,
    pub vkYCbCrRange: u32,
    pub vkComponentSwizzleRed: u32,
    pub vkComponentSwizzleGreen: u32,
    pub vkComponentSwizzleBlue: u32,
    pub vkComponentSwizzleAlpha: u32,
    pub vkXChromaOffset: u32,
    pub vkYChromaOffset: u32,
    pub vkChromaFilter: WGPUFilterMode,
    pub forceExplicitReconstruction: u32,
    pub externalFormat: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUAdapterPropertiesMemoryHeaps {
    pub chain: WGPUChainedStruct,
    pub heapCount: usize,
    pub heapInfo: *const WGPUMemoryHeapInfo,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUAdapterPropertiesSubgroupMatrixConfigs {
    pub chain: WGPUChainedStruct,
    pub configCount: usize,
    pub configs: *const WGPUSubgroupMatrixConfig,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUAHardwareBufferProperties {
    pub yCbCrInfo: WGPUYCbCrVkDescriptor,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUBindGroupEntry {
    pub nextInChain: *mut WGPUChainedStruct,
    pub binding: u32,
    pub buffer: WGPUBuffer,
    pub offset: u64,
    pub size: u64,
    pub sampler: WGPUSampler,
    pub textureView: WGPUTextureView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUBindGroupLayoutEntry {
    pub nextInChain: *mut WGPUChainedStruct,
    pub binding: u32,
    pub visibility: WGPUShaderStage,
    pub bindingArraySize: u32,
    pub buffer: WGPUBufferBindingLayout,
    pub sampler: WGPUSamplerBindingLayout,
    pub texture: WGPUTextureBindingLayout,
    pub storageTexture: WGPUStorageTextureBindingLayout,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUBlendState {
    pub color: WGPUBlendComponent,
    pub alpha: WGPUBlendComponent,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUBufferDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub usage: WGPUBufferUsage,
    pub size: u64,
    pub mappedAtCreation: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUCommandEncoderDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUCompilationMessage {
    pub nextInChain: *mut WGPUChainedStruct,
    pub message: WGPUStringView,
    pub r#type: WGPUCompilationMessageType,
    pub lineNum: u64,
    pub linePos: u64,
    pub offset: u64,
    pub length: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUComputePassDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub timestampWrites: *const WGPUPassTimestampWrites,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUComputeState {
    pub nextInChain: *mut WGPUChainedStruct,
    pub module: WGPUShaderModule,
    pub entryPoint: WGPUStringView,
    pub constantCount: usize,
    pub constants: *const WGPUConstantEntry,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnDrmFormatCapabilities {
    pub chain: WGPUChainedStruct,
    pub propertiesCount: usize,
    pub properties: *const WGPUDawnDrmFormatProperties,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDepthStencilState {
    pub nextInChain: *mut WGPUChainedStruct,
    pub format: WGPUTextureFormat,
    pub depthWriteEnabled: WGPUOptionalBool,
    pub depthCompare: WGPUCompareFunction,
    pub stencilFront: WGPUStencilFaceState,
    pub stencilBack: WGPUStencilFaceState,
    pub stencilReadMask: u32,
    pub stencilWriteMask: u32,
    pub depthBias: i32,
    pub depthBiasSlopeScale: f32,
    pub depthBiasClamp: f32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUExternalTextureDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub plane0: WGPUTextureView,
    pub plane1: WGPUTextureView,
    pub cropOrigin: WGPUOrigin2D,
    pub cropSize: WGPUExtent2D,
    pub apparentSize: WGPUExtent2D,
    pub doYuvToRgbConversionOnly: u32,
    pub yuvToRgbConversionMatrix: *const f32,
    pub srcTransferFunctionParameters: *const f32,
    pub dstTransferFunctionParameters: *const f32,
    pub gamutConversionMatrix: *const f32,
    pub mirrored: u32,
    pub rotation: WGPUExternalTextureRotation,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUFutureWaitInfo {
    pub future: WGPUFuture,
    pub completed: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUImageCopyExternalTexture {
    pub nextInChain: *mut WGPUChainedStruct,
    pub externalTexture: WGPUExternalTexture,
    pub origin: WGPUOrigin3D,
    pub naturalSize: WGPUExtent2D,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUInstanceDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub requiredFeatureCount: usize,
    pub requiredFeatures: *const WGPUInstanceFeatureName,
    pub requiredLimits: *const WGPUInstanceLimits,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPULimits {
    pub nextInChain: *mut WGPUChainedStruct,
    pub maxTextureDimension1D: u32,
    pub maxTextureDimension2D: u32,
    pub maxTextureDimension3D: u32,
    pub maxTextureArrayLayers: u32,
    pub maxBindGroups: u32,
    pub maxBindGroupsPlusVertexBuffers: u32,
    pub maxBindingsPerBindGroup: u32,
    pub maxDynamicUniformBuffersPerPipelineLayout: u32,
    pub maxDynamicStorageBuffersPerPipelineLayout: u32,
    pub maxSampledTexturesPerShaderStage: u32,
    pub maxSamplersPerShaderStage: u32,
    pub maxStorageBuffersPerShaderStage: u32,
    pub maxStorageTexturesPerShaderStage: u32,
    pub maxUniformBuffersPerShaderStage: u32,
    pub maxUniformBufferBindingSize: u64,
    pub maxStorageBufferBindingSize: u64,
    pub minUniformBufferOffsetAlignment: u32,
    pub minStorageBufferOffsetAlignment: u32,
    pub maxVertexBuffers: u32,
    pub maxBufferSize: u64,
    pub maxVertexAttributes: u32,
    pub maxVertexBufferArrayStride: u32,
    pub maxInterStageShaderVariables: u32,
    pub maxColorAttachments: u32,
    pub maxColorAttachmentBytesPerSample: u32,
    pub maxComputeWorkgroupStorageSize: u32,
    pub maxComputeInvocationsPerWorkgroup: u32,
    pub maxComputeWorkgroupSizeX: u32,
    pub maxComputeWorkgroupSizeY: u32,
    pub maxComputeWorkgroupSizeZ: u32,
    pub maxComputeWorkgroupsPerDimension: u32,
    pub maxImmediateSize: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUPipelineLayoutPixelLocalStorage {
    pub chain: WGPUChainedStruct,
    pub totalPixelLocalStorageSize: u64,
    pub storageAttachmentCount: usize,
    pub storageAttachments: *const WGPUPipelineLayoutStorageAttachment,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURenderBundleEncoderDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub colorFormatCount: usize,
    pub colorFormats: *const WGPUTextureFormat,
    pub depthStencilFormat: WGPUTextureFormat,
    pub sampleCount: u32,
    pub depthReadOnly: u32,
    pub stencilReadOnly: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURenderPassColorAttachment {
    pub nextInChain: *mut WGPUChainedStruct,
    pub view: WGPUTextureView,
    pub depthSlice: u32,
    pub resolveTarget: WGPUTextureView,
    pub loadOp: WGPULoadOp,
    pub storeOp: WGPUStoreOp,
    pub clearValue: WGPUColor,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURenderPassRenderAreaRect {
    pub chain: WGPUChainedStruct,
    pub origin: WGPUOrigin2D,
    pub size: WGPUExtent2D,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURenderPassStorageAttachment {
    pub nextInChain: *mut WGPUChainedStruct,
    pub offset: u64,
    pub storage: WGPUTextureView,
    pub loadOp: WGPULoadOp,
    pub storeOp: WGPUStoreOp,
    pub clearValue: WGPUColor,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURequestAdapterOptions {
    pub nextInChain: *mut WGPUChainedStruct,
    pub featureLevel: WGPUFeatureLevel,
    pub powerPreference: WGPUPowerPreference,
    pub forceFallbackAdapter: u32,
    pub backendType: WGPUBackendType,
    pub compatibleSurface: WGPUSurface,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSamplerDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub addressModeU: WGPUAddressMode,
    pub addressModeV: WGPUAddressMode,
    pub addressModeW: WGPUAddressMode,
    pub magFilter: WGPUFilterMode,
    pub minFilter: WGPUFilterMode,
    pub mipmapFilter: WGPUMipmapFilterMode,
    pub lodMinClamp: f32,
    pub lodMaxClamp: f32,
    pub compare: WGPUCompareFunction,
    pub maxAnisotropy: u16,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUShaderModuleDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedBufferMemoryDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedFenceExportInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub r#type: WGPUSharedFenceType,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryAHardwareBufferProperties {
    pub chain: WGPUChainedStruct,
    pub yCbCrInfo: WGPUYCbCrVkDescriptor,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryBeginAccessDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub concurrentRead: u32,
    pub initialized: u32,
    pub fenceCount: usize,
    pub fences: *const WGPUSharedFence,
    pub signaledValueCount: usize,
    pub signaledValues: *const u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryDmaBufDescriptor {
    pub chain: WGPUChainedStruct,
    pub size: WGPUExtent3D,
    pub drmFormat: u32,
    pub drmModifier: u64,
    pub planeCount: usize,
    pub planes: *const WGPUSharedTextureMemoryDmaBufPlane,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryMetalEndAccessState {
    pub chain: WGPUChainedStruct,
    pub commandsScheduledFuture: WGPUFuture,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSurfaceDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUTexelCopyBufferInfo {
    pub layout: WGPUTexelCopyBufferLayout,
    pub buffer: WGPUBuffer,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUTexelCopyTextureInfo {
    pub texture: WGPUTexture,
    pub mipLevel: u32,
    pub origin: WGPUOrigin3D,
    pub aspect: WGPUTextureAspect,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUTextureComponentSwizzleDescriptor {
    pub chain: WGPUChainedStruct,
    pub swizzle: WGPUTextureComponentSwizzle,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUTextureDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub usage: WGPUTextureUsage,
    pub dimension: WGPUTextureDimension,
    pub size: WGPUExtent3D,
    pub format: WGPUTextureFormat,
    pub mipLevelCount: u32,
    pub sampleCount: u32,
    pub viewFormatCount: usize,
    pub viewFormats: *const WGPUTextureFormat,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUVertexBufferLayout {
    pub nextInChain: *mut WGPUChainedStruct,
    pub stepMode: WGPUVertexStepMode,
    pub arrayStride: u64,
    pub attributeCount: usize,
    pub attributes: *const WGPUVertexAttribute,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUAdapterInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub vendor: WGPUStringView,
    pub architecture: WGPUStringView,
    pub device: WGPUStringView,
    pub description: WGPUStringView,
    pub backendType: WGPUBackendType,
    pub adapterType: WGPUAdapterType,
    pub vendorID: u32,
    pub deviceID: u32,
    pub subgroupMinSize: u32,
    pub subgroupMaxSize: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUBindGroupDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub layout: WGPUBindGroupLayout,
    pub entryCount: usize,
    pub entries: *const WGPUBindGroupEntry,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUBindGroupLayoutDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub entryCount: usize,
    pub entries: *const WGPUBindGroupLayoutEntry,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUColorTargetState {
    pub nextInChain: *mut WGPUChainedStruct,
    pub format: WGPUTextureFormat,
    pub blend: *const WGPUBlendState,
    pub writeMask: WGPUColorWriteMask,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUCompilationInfo {
    pub nextInChain: *mut WGPUChainedStruct,
    pub messageCount: usize,
    pub messages: *const WGPUCompilationMessage,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUComputePipelineDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub layout: WGPUPipelineLayout,
    pub compute: WGPUComputeState,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDawnFormatCapabilities {
    pub nextInChain: *mut WGPUChainedStruct,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUDeviceDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub requiredFeatureCount: usize,
    pub requiredFeatures: *const WGPUFeatureName,
    pub requiredLimits: *const WGPULimits,
    pub defaultQueue: WGPUQueueDescriptor,
    pub deviceLostCallbackInfo: WGPUDeviceLostCallbackInfo,
    pub uncapturedErrorCallbackInfo: WGPUUncapturedErrorCallbackInfo,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUPipelineLayoutDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub bindGroupLayoutCount: usize,
    pub bindGroupLayouts: *const WGPUBindGroupLayout,
    pub immediateSize: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURenderPassPixelLocalStorage {
    pub chain: WGPUChainedStruct,
    pub totalPixelLocalStorageSize: u64,
    pub storageAttachmentCount: usize,
    pub storageAttachments: *const WGPURenderPassStorageAttachment,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryEndAccessState {
    pub nextInChain: *mut WGPUChainedStruct,
    pub initialized: u32,
    pub fenceCount: usize,
    pub fences: *const WGPUSharedFence,
    pub signaledValueCount: usize,
    pub signaledValues: *const u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUSharedTextureMemoryProperties {
    pub nextInChain: *mut WGPUChainedStruct,
    pub usage: WGPUTextureUsage,
    pub size: WGPUExtent3D,
    pub format: WGPUTextureFormat,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUTextureViewDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub format: WGPUTextureFormat,
    pub dimension: WGPUTextureViewDimension,
    pub baseMipLevel: u32,
    pub mipLevelCount: u32,
    pub baseArrayLayer: u32,
    pub arrayLayerCount: u32,
    pub aspect: WGPUTextureAspect,
    pub usage: WGPUTextureUsage,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUVertexState {
    pub nextInChain: *mut WGPUChainedStruct,
    pub module: WGPUShaderModule,
    pub entryPoint: WGPUStringView,
    pub constantCount: usize,
    pub constants: *const WGPUConstantEntry,
    pub bufferCount: usize,
    pub buffers: *const WGPUVertexBufferLayout,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPUFragmentState {
    pub nextInChain: *mut WGPUChainedStruct,
    pub module: WGPUShaderModule,
    pub entryPoint: WGPUStringView,
    pub constantCount: usize,
    pub constants: *const WGPUConstantEntry,
    pub targetCount: usize,
    pub targets: *const WGPUColorTargetState,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURenderPassDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub colorAttachmentCount: usize,
    pub colorAttachments: *const WGPURenderPassColorAttachment,
    pub depthStencilAttachment: *const WGPURenderPassDepthStencilAttachment,
    pub occlusionQuerySet: WGPUQuerySet,
    pub timestampWrites: *const WGPUPassTimestampWrites,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WGPURenderPipelineDescriptor {
    pub nextInChain: *mut WGPUChainedStruct,
    pub label: WGPUStringView,
    pub layout: WGPUPipelineLayout,
    pub vertex: WGPUVertexState,
    pub primitive: WGPUPrimitiveState,
    pub depthStencil: *const WGPUDepthStencilState,
    pub multisample: WGPUMultisampleState,
    pub fragment: *const WGPUFragmentState,
}

#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUStringView>() == 16 && core::mem::align_of::<WGPUStringView>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUChainedStruct>() == 16
        && core::mem::align_of::<WGPUChainedStruct>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUBufferMapCallbackInfo>() == 40
        && core::mem::align_of::<WGPUBufferMapCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUCompilationInfoCallbackInfo>() == 40
        && core::mem::align_of::<WGPUCompilationInfoCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUCreateComputePipelineAsyncCallbackInfo>() == 40
        && core::mem::align_of::<WGPUCreateComputePipelineAsyncCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUCreateRenderPipelineAsyncCallbackInfo>() == 40
        && core::mem::align_of::<WGPUCreateRenderPipelineAsyncCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnLoadCacheDataCallbackInfo>() == 32
        && core::mem::align_of::<WGPUDawnLoadCacheDataCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnStoreCacheDataCallbackInfo>() == 32
        && core::mem::align_of::<WGPUDawnStoreCacheDataCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDeviceLostCallbackInfo>() == 40
        && core::mem::align_of::<WGPUDeviceLostCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDisposeCallbackInfo>() == 40
        && core::mem::align_of::<WGPUDisposeCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPULoggingCallbackInfo>() == 32
        && core::mem::align_of::<WGPULoggingCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUPopErrorScopeCallbackInfo>() == 40
        && core::mem::align_of::<WGPUPopErrorScopeCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUQueueWorkDoneCallbackInfo>() == 40
        && core::mem::align_of::<WGPUQueueWorkDoneCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURequestAdapterCallbackInfo>() == 40
        && core::mem::align_of::<WGPURequestAdapterCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURequestDeviceCallbackInfo>() == 40
        && core::mem::align_of::<WGPURequestDeviceCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUUncapturedErrorCallbackInfo>() == 32
        && core::mem::align_of::<WGPUUncapturedErrorCallbackInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUAdapterPropertiesD3D>() == 32
        && core::mem::align_of::<WGPUAdapterPropertiesD3D>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUAdapterPropertiesDrm>() == 56
        && core::mem::align_of::<WGPUAdapterPropertiesDrm>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUAdapterPropertiesVk>() == 24
        && core::mem::align_of::<WGPUAdapterPropertiesVk>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUAdapterPropertiesWGPU>() == 24
        && core::mem::align_of::<WGPUAdapterPropertiesWGPU>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUBindingResource>() == 48
        && core::mem::align_of::<WGPUBindingResource>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUBlendComponent>() == 12
        && core::mem::align_of::<WGPUBlendComponent>() == 4
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUBufferBindingLayout>() == 24
        && core::mem::align_of::<WGPUBufferBindingLayout>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUBufferHostMappedPointer>() == 40
        && core::mem::align_of::<WGPUBufferHostMappedPointer>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () =
    assert!(core::mem::size_of::<WGPUColor>() == 32 && core::mem::align_of::<WGPUColor>() == 8);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUColorSpaceDawn>() == 32
        && core::mem::align_of::<WGPUColorSpaceDawn>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUColorTargetStateExpandResolveTextureDawn>() == 24
        && core::mem::align_of::<WGPUColorTargetStateExpandResolveTextureDawn>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUCommandBufferDescriptor>() == 24
        && core::mem::align_of::<WGPUCommandBufferDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUCompatibilityModeLimits>() == 32
        && core::mem::align_of::<WGPUCompatibilityModeLimits>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUConstantEntry>() == 32
        && core::mem::align_of::<WGPUConstantEntry>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUCopyTextureForBrowserOptions>() == 56
        && core::mem::align_of::<WGPUCopyTextureForBrowserOptions>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnAdapterPropertiesPowerPreference>() == 24
        && core::mem::align_of::<WGPUDawnAdapterPropertiesPowerPreference>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnBufferDescriptorErrorInfoFromWireClient>() == 24
        && core::mem::align_of::<WGPUDawnBufferDescriptorErrorInfoFromWireClient>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnCacheDeviceDescriptor>() == 96
        && core::mem::align_of::<WGPUDawnCacheDeviceDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnCompilationMessageUtf16>() == 40
        && core::mem::align_of::<WGPUDawnCompilationMessageUtf16>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnConsumeAdapterDescriptor>() == 24
        && core::mem::align_of::<WGPUDawnConsumeAdapterDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnDeviceAllocatorControl>() == 24
        && core::mem::align_of::<WGPUDawnDeviceAllocatorControl>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnDrmFormatProperties>() == 16
        && core::mem::align_of::<WGPUDawnDrmFormatProperties>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnEncoderInternalUsageDescriptor>() == 24
        && core::mem::align_of::<WGPUDawnEncoderInternalUsageDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnFakeBufferOOMForTesting>() == 32
        && core::mem::align_of::<WGPUDawnFakeBufferOOMForTesting>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnFakeDeviceInitializeErrorForTesting>() == 16
        && core::mem::align_of::<WGPUDawnFakeDeviceInitializeErrorForTesting>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnHostMappedPointerLimits>() == 24
        && core::mem::align_of::<WGPUDawnHostMappedPointerLimits>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnInjectedInvalidSType>() == 24
        && core::mem::align_of::<WGPUDawnInjectedInvalidSType>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnRenderPassSampleCount>() == 24
        && core::mem::align_of::<WGPUDawnRenderPassSampleCount>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnShaderModuleSPIRVOptionsDescriptor>() == 24
        && core::mem::align_of::<WGPUDawnShaderModuleSPIRVOptionsDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnShaderSourceSPIRV>() == 32
        && core::mem::align_of::<WGPUDawnShaderSourceSPIRV>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnTexelCopyBufferRowAlignmentLimits>() == 24
        && core::mem::align_of::<WGPUDawnTexelCopyBufferRowAlignmentLimits>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnTextureInternalUsageDescriptor>() == 24
        && core::mem::align_of::<WGPUDawnTextureInternalUsageDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnTogglesDescriptor>() == 48
        && core::mem::align_of::<WGPUDawnTogglesDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnWGSLBlocklist>() == 32
        && core::mem::align_of::<WGPUDawnWGSLBlocklist>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnWireWGSLControl>() == 32
        && core::mem::align_of::<WGPUDawnWireWGSLControl>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUEmscriptenSurfaceSourceCanvasHTMLSelector>() == 32
        && core::mem::align_of::<WGPUEmscriptenSurfaceSourceCanvasHTMLSelector>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUExtent2D>() == 8 && core::mem::align_of::<WGPUExtent2D>() == 4
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUExtent3D>() == 12 && core::mem::align_of::<WGPUExtent3D>() == 4
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUExternalTextureBindingEntry>() == 24
        && core::mem::align_of::<WGPUExternalTextureBindingEntry>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUExternalTextureBindingLayout>() == 16
        && core::mem::align_of::<WGPUExternalTextureBindingLayout>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () =
    assert!(core::mem::size_of::<WGPUFuture>() == 8 && core::mem::align_of::<WGPUFuture>() == 8);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUInstanceLimits>() == 16
        && core::mem::align_of::<WGPUInstanceLimits>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUINTERNAL_HAVE_EMDAWNWEBGPU_HEADER>() == 4
        && core::mem::align_of::<WGPUINTERNAL_HAVE_EMDAWNWEBGPU_HEADER>() == 4
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUMemoryHeapInfo>() == 16
        && core::mem::align_of::<WGPUMemoryHeapInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUMultisampleState>() == 24
        && core::mem::align_of::<WGPUMultisampleState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUOrigin2D>() == 8 && core::mem::align_of::<WGPUOrigin2D>() == 4
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUOrigin3D>() == 12 && core::mem::align_of::<WGPUOrigin3D>() == 4
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUPassTimestampWrites>() == 24
        && core::mem::align_of::<WGPUPassTimestampWrites>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUPipelineLayoutResourceTable>() == 24
        && core::mem::align_of::<WGPUPipelineLayoutResourceTable>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUPipelineLayoutStorageAttachment>() == 24
        && core::mem::align_of::<WGPUPipelineLayoutStorageAttachment>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUPrimitiveState>() == 32
        && core::mem::align_of::<WGPUPrimitiveState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUQuerySetDescriptor>() == 32
        && core::mem::align_of::<WGPUQuerySetDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUQueueDescriptor>() == 24
        && core::mem::align_of::<WGPUQueueDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURenderBundleDescriptor>() == 24
        && core::mem::align_of::<WGPURenderBundleDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURenderBundleEncoderResourceTable>() == 24
        && core::mem::align_of::<WGPURenderBundleEncoderResourceTable>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURenderPassDepthStencilAttachment>() == 48
        && core::mem::align_of::<WGPURenderPassDepthStencilAttachment>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURenderPassDescriptorResolveRect>() == 40
        && core::mem::align_of::<WGPURenderPassDescriptorResolveRect>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURenderPassMaxDrawCount>() == 24
        && core::mem::align_of::<WGPURenderPassMaxDrawCount>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURequestAdapterWebGPUBackendOptions>() == 16
        && core::mem::align_of::<WGPURequestAdapterWebGPUBackendOptions>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURequestAdapterWebXROptions>() == 24
        && core::mem::align_of::<WGPURequestAdapterWebXROptions>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUResourceTableDescriptor>() == 32
        && core::mem::align_of::<WGPUResourceTableDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSamplerBindingLayout>() == 16
        && core::mem::align_of::<WGPUSamplerBindingLayout>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUShaderModuleCompilationOptions>() == 24
        && core::mem::align_of::<WGPUShaderModuleCompilationOptions>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUShaderSourceSPIRV>() == 32
        && core::mem::align_of::<WGPUShaderSourceSPIRV>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUShaderSourceWGSL>() == 32
        && core::mem::align_of::<WGPUShaderSourceWGSL>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedBufferMemoryBeginAccessDescriptor>() == 48
        && core::mem::align_of::<WGPUSharedBufferMemoryBeginAccessDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedBufferMemoryEndAccessState>() == 48
        && core::mem::align_of::<WGPUSharedBufferMemoryEndAccessState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedBufferMemoryFromWindowsHandleDescriptor>() == 32
        && core::mem::align_of::<WGPUSharedBufferMemoryFromWindowsHandleDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedBufferMemoryHostPointerDescriptor>() == 72
        && core::mem::align_of::<WGPUSharedBufferMemoryHostPointerDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedBufferMemoryProperties>() == 24
        && core::mem::align_of::<WGPUSharedBufferMemoryProperties>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceDXGISharedHandleDescriptor>() == 24
        && core::mem::align_of::<WGPUSharedFenceDXGISharedHandleDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceDXGISharedHandleExportInfo>() == 24
        && core::mem::align_of::<WGPUSharedFenceDXGISharedHandleExportInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceEGLSyncDescriptor>() == 24
        && core::mem::align_of::<WGPUSharedFenceEGLSyncDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceEGLSyncExportInfo>() == 24
        && core::mem::align_of::<WGPUSharedFenceEGLSyncExportInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceMTLSharedEventDescriptor>() == 24
        && core::mem::align_of::<WGPUSharedFenceMTLSharedEventDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceMTLSharedEventExportInfo>() == 24
        && core::mem::align_of::<WGPUSharedFenceMTLSharedEventExportInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceSyncFDDescriptor>() == 24
        && core::mem::align_of::<WGPUSharedFenceSyncFDDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceSyncFDExportInfo>() == 24
        && core::mem::align_of::<WGPUSharedFenceSyncFDExportInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceVkSemaphoreOpaqueFDDescriptor>() == 24
        && core::mem::align_of::<WGPUSharedFenceVkSemaphoreOpaqueFDDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceVkSemaphoreOpaqueFDExportInfo>() == 24
        && core::mem::align_of::<WGPUSharedFenceVkSemaphoreOpaqueFDExportInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceVkSemaphoreZirconHandleDescriptor>() == 24
        && core::mem::align_of::<WGPUSharedFenceVkSemaphoreZirconHandleDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceVkSemaphoreZirconHandleExportInfo>() == 24
        && core::mem::align_of::<WGPUSharedFenceVkSemaphoreZirconHandleExportInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryAHardwareBufferDescriptor>() == 24
        && core::mem::align_of::<WGPUSharedTextureMemoryAHardwareBufferDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryD3D11BeginState>() == 24
        && core::mem::align_of::<WGPUSharedTextureMemoryD3D11BeginState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryD3DSwapchainBeginState>() == 24
        && core::mem::align_of::<WGPUSharedTextureMemoryD3DSwapchainBeginState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryDmaBufPlane>() == 24
        && core::mem::align_of::<WGPUSharedTextureMemoryDmaBufPlane>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryDXGISharedHandleDescriptor>() == 32
        && core::mem::align_of::<WGPUSharedTextureMemoryDXGISharedHandleDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryEGLImageDescriptor>() == 24
        && core::mem::align_of::<WGPUSharedTextureMemoryEGLImageDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryIOSurfaceDescriptor>() == 32
        && core::mem::align_of::<WGPUSharedTextureMemoryIOSurfaceDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryOpaqueFDDescriptor>() == 48
        && core::mem::align_of::<WGPUSharedTextureMemoryOpaqueFDDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryVkDedicatedAllocationDescriptor>() == 24
        && core::mem::align_of::<WGPUSharedTextureMemoryVkDedicatedAllocationDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryVkImageLayoutBeginState>() == 24
        && core::mem::align_of::<WGPUSharedTextureMemoryVkImageLayoutBeginState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryVkImageLayoutEndState>() == 24
        && core::mem::align_of::<WGPUSharedTextureMemoryVkImageLayoutEndState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryZirconHandleDescriptor>() == 32
        && core::mem::align_of::<WGPUSharedTextureMemoryZirconHandleDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUStaticSamplerBindingLayout>() == 32
        && core::mem::align_of::<WGPUStaticSamplerBindingLayout>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUStencilFaceState>() == 16
        && core::mem::align_of::<WGPUStencilFaceState>() == 4
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUStorageTextureBindingLayout>() == 24
        && core::mem::align_of::<WGPUStorageTextureBindingLayout>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSubgroupMatrixConfig>() == 28
        && core::mem::align_of::<WGPUSubgroupMatrixConfig>() == 4
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSupportedFeatures>() == 16
        && core::mem::align_of::<WGPUSupportedFeatures>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSupportedInstanceFeatures>() == 16
        && core::mem::align_of::<WGPUSupportedInstanceFeatures>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSupportedWGSLLanguageFeatures>() == 16
        && core::mem::align_of::<WGPUSupportedWGSLLanguageFeatures>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceCapabilities>() == 64
        && core::mem::align_of::<WGPUSurfaceCapabilities>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceColorManagement>() == 24
        && core::mem::align_of::<WGPUSurfaceColorManagement>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceConfiguration>() == 64
        && core::mem::align_of::<WGPUSurfaceConfiguration>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceDescriptorFromWindowsCoreWindow>() == 24
        && core::mem::align_of::<WGPUSurfaceDescriptorFromWindowsCoreWindow>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceDescriptorFromWindowsUWPSwapChainPanel>() == 24
        && core::mem::align_of::<WGPUSurfaceDescriptorFromWindowsUWPSwapChainPanel>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceDescriptorFromWindowsWinUISwapChainPanel>() == 24
        && core::mem::align_of::<WGPUSurfaceDescriptorFromWindowsWinUISwapChainPanel>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceSourceAndroidNativeWindow>() == 24
        && core::mem::align_of::<WGPUSurfaceSourceAndroidNativeWindow>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceSourceMetalLayer>() == 24
        && core::mem::align_of::<WGPUSurfaceSourceMetalLayer>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceSourceWaylandSurface>() == 32
        && core::mem::align_of::<WGPUSurfaceSourceWaylandSurface>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceSourceWindowsHWND>() == 32
        && core::mem::align_of::<WGPUSurfaceSourceWindowsHWND>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceSourceXCBWindow>() == 32
        && core::mem::align_of::<WGPUSurfaceSourceXCBWindow>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceSourceXlibWindow>() == 32
        && core::mem::align_of::<WGPUSurfaceSourceXlibWindow>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceTexture>() == 24
        && core::mem::align_of::<WGPUSurfaceTexture>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUTexelBufferBindingEntry>() == 24
        && core::mem::align_of::<WGPUTexelBufferBindingEntry>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUTexelBufferBindingLayout>() == 24
        && core::mem::align_of::<WGPUTexelBufferBindingLayout>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUTexelBufferViewDescriptor>() == 48
        && core::mem::align_of::<WGPUTexelBufferViewDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUTexelCopyBufferLayout>() == 16
        && core::mem::align_of::<WGPUTexelCopyBufferLayout>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUTextureBindingLayout>() == 24
        && core::mem::align_of::<WGPUTextureBindingLayout>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUTextureBindingViewDimension>() == 24
        && core::mem::align_of::<WGPUTextureBindingViewDimension>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUTextureComponentSwizzle>() == 16
        && core::mem::align_of::<WGPUTextureComponentSwizzle>() == 4
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUUsageBindingResource>() == 24
        && core::mem::align_of::<WGPUUsageBindingResource>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUVertexAttribute>() == 32
        && core::mem::align_of::<WGPUVertexAttribute>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUYCbCrVkDescriptor>() == 72
        && core::mem::align_of::<WGPUYCbCrVkDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUAdapterPropertiesMemoryHeaps>() == 32
        && core::mem::align_of::<WGPUAdapterPropertiesMemoryHeaps>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUAdapterPropertiesSubgroupMatrixConfigs>() == 32
        && core::mem::align_of::<WGPUAdapterPropertiesSubgroupMatrixConfigs>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUAHardwareBufferProperties>() == 72
        && core::mem::align_of::<WGPUAHardwareBufferProperties>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUBindGroupEntry>() == 56
        && core::mem::align_of::<WGPUBindGroupEntry>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUBindGroupLayoutEntry>() == 120
        && core::mem::align_of::<WGPUBindGroupLayoutEntry>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUBlendState>() == 24 && core::mem::align_of::<WGPUBlendState>() == 4
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUBufferDescriptor>() == 48
        && core::mem::align_of::<WGPUBufferDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUCommandEncoderDescriptor>() == 24
        && core::mem::align_of::<WGPUCommandEncoderDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUCompilationMessage>() == 64
        && core::mem::align_of::<WGPUCompilationMessage>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUComputePassDescriptor>() == 32
        && core::mem::align_of::<WGPUComputePassDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUComputeState>() == 48
        && core::mem::align_of::<WGPUComputeState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnDrmFormatCapabilities>() == 32
        && core::mem::align_of::<WGPUDawnDrmFormatCapabilities>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDepthStencilState>() == 72
        && core::mem::align_of::<WGPUDepthStencilState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUExternalTextureDescriptor>() == 112
        && core::mem::align_of::<WGPUExternalTextureDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUFutureWaitInfo>() == 16
        && core::mem::align_of::<WGPUFutureWaitInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUImageCopyExternalTexture>() == 40
        && core::mem::align_of::<WGPUImageCopyExternalTexture>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUInstanceDescriptor>() == 32
        && core::mem::align_of::<WGPUInstanceDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () =
    assert!(core::mem::size_of::<WGPULimits>() == 152 && core::mem::align_of::<WGPULimits>() == 8);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUPipelineLayoutPixelLocalStorage>() == 40
        && core::mem::align_of::<WGPUPipelineLayoutPixelLocalStorage>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURenderBundleEncoderDescriptor>() == 56
        && core::mem::align_of::<WGPURenderBundleEncoderDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURenderPassColorAttachment>() == 72
        && core::mem::align_of::<WGPURenderPassColorAttachment>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURenderPassRenderAreaRect>() == 32
        && core::mem::align_of::<WGPURenderPassRenderAreaRect>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURenderPassStorageAttachment>() == 64
        && core::mem::align_of::<WGPURenderPassStorageAttachment>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURequestAdapterOptions>() == 32
        && core::mem::align_of::<WGPURequestAdapterOptions>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSamplerDescriptor>() == 64
        && core::mem::align_of::<WGPUSamplerDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUShaderModuleDescriptor>() == 24
        && core::mem::align_of::<WGPUShaderModuleDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedBufferMemoryDescriptor>() == 24
        && core::mem::align_of::<WGPUSharedBufferMemoryDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceDescriptor>() == 24
        && core::mem::align_of::<WGPUSharedFenceDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedFenceExportInfo>() == 16
        && core::mem::align_of::<WGPUSharedFenceExportInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryAHardwareBufferProperties>() == 88
        && core::mem::align_of::<WGPUSharedTextureMemoryAHardwareBufferProperties>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryBeginAccessDescriptor>() == 48
        && core::mem::align_of::<WGPUSharedTextureMemoryBeginAccessDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryDmaBufDescriptor>() == 56
        && core::mem::align_of::<WGPUSharedTextureMemoryDmaBufDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryMetalEndAccessState>() == 24
        && core::mem::align_of::<WGPUSharedTextureMemoryMetalEndAccessState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSurfaceDescriptor>() == 24
        && core::mem::align_of::<WGPUSurfaceDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUTexelCopyBufferInfo>() == 24
        && core::mem::align_of::<WGPUTexelCopyBufferInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUTexelCopyTextureInfo>() == 32
        && core::mem::align_of::<WGPUTexelCopyTextureInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUTextureComponentSwizzleDescriptor>() == 32
        && core::mem::align_of::<WGPUTextureComponentSwizzleDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUTextureDescriptor>() == 80
        && core::mem::align_of::<WGPUTextureDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUVertexBufferLayout>() == 40
        && core::mem::align_of::<WGPUVertexBufferLayout>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUAdapterInfo>() == 96 && core::mem::align_of::<WGPUAdapterInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUBindGroupDescriptor>() == 48
        && core::mem::align_of::<WGPUBindGroupDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUBindGroupLayoutDescriptor>() == 40
        && core::mem::align_of::<WGPUBindGroupLayoutDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUColorTargetState>() == 32
        && core::mem::align_of::<WGPUColorTargetState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUCompilationInfo>() == 24
        && core::mem::align_of::<WGPUCompilationInfo>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUComputePipelineDescriptor>() == 80
        && core::mem::align_of::<WGPUComputePipelineDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDawnFormatCapabilities>() == 8
        && core::mem::align_of::<WGPUDawnFormatCapabilities>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUDeviceDescriptor>() == 144
        && core::mem::align_of::<WGPUDeviceDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUPipelineLayoutDescriptor>() == 48
        && core::mem::align_of::<WGPUPipelineLayoutDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURenderPassPixelLocalStorage>() == 40
        && core::mem::align_of::<WGPURenderPassPixelLocalStorage>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryDescriptor>() == 24
        && core::mem::align_of::<WGPUSharedTextureMemoryDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryEndAccessState>() == 48
        && core::mem::align_of::<WGPUSharedTextureMemoryEndAccessState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUSharedTextureMemoryProperties>() == 32
        && core::mem::align_of::<WGPUSharedTextureMemoryProperties>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUTextureViewDescriptor>() == 64
        && core::mem::align_of::<WGPUTextureViewDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUVertexState>() == 64 && core::mem::align_of::<WGPUVertexState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPUFragmentState>() == 64
        && core::mem::align_of::<WGPUFragmentState>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURenderPassDescriptor>() == 64
        && core::mem::align_of::<WGPURenderPassDescriptor>() == 8
);
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::size_of::<WGPURenderPipelineDescriptor>() == 168
        && core::mem::align_of::<WGPURenderPipelineDescriptor>() == 8
);
