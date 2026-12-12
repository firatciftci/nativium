import { LIMITS } from "./idl.ts";

const MIB = 1_048_576;
const GIB = 1_073_741_824;

const GROUPS: Array<Array<[string, ...Array<number>]>> = [
  [["maxComputeWorkgroupStorageSize", 16_384, 16_384, 32_768, 49_152, 65_536]],
  [
    ["maxComputeInvocationsPerWorkgroup", 128, 256, 1024],
    ["maxComputeWorkgroupSizeX", 128, 256, 1024],
    ["maxComputeWorkgroupSizeY", 128, 256, 1024],
    ["maxComputeWorkgroupSizeZ", 64, 64, 64],
    ["maxComputeWorkgroupsPerDimension", 65_535, 65_535, 65_535],
  ],
  [
    [
      "maxStorageBufferBindingSize",
      128 * MIB,
      128 * MIB,
      256 * MIB,
      512 * MIB,
      GIB,
      2 * GIB - 4,
      4 * GIB - 4,
    ],
  ],
  [["maxBufferSize", 256 * MIB, 256 * MIB, GIB, 2 * GIB, 4 * GIB - 4]],
  [
    ["maxDynamicUniformBuffersPerPipelineLayout", 8, 8, 10, 10],
    ["maxDynamicStorageBuffersPerPipelineLayout", 4, 4, 8, 8],
    ["maxSampledTexturesPerShaderStage", 16, 16, 16, 48],
    ["maxSamplersPerShaderStage", 16, 16, 16, 16],
    ["maxStorageTexturesPerShaderStage", 4, 4, 8, 8],
    ["maxStorageTexturesInFragmentStage", 4, 4, 8, 8],
    ["maxStorageTexturesInVertexStage", 0, 4, 8, 8],
    ["maxUniformBuffersPerShaderStage", 12, 12, 12, 12],
  ],
  [
    ["maxStorageBuffersPerShaderStage", 8, 8, 10, 16],
    ["maxStorageBuffersInFragmentStage", 4, 8, 10, 16],
    ["maxStorageBuffersInVertexStage", 0, 8, 10, 16],
  ],
  [["maxColorAttachmentBytesPerSample", 32, 32, 64, 128]],
  [["maxInterStageShaderVariables", 15, 16, 28]],
  [
    ["maxTextureDimension1D", 4096, 8192, 16_384],
    ["maxTextureDimension2D", 4096, 8192, 16_384],
    ["maxTextureDimension3D", 2048, 2048, 2048],
    ["maxTextureArrayLayers", 256, 256, 2048],
  ],
  [["maxImmediateSize", 64, 64]],
  [
    ["maxBindGroups", 4, 4, 4],
    ["maxBindGroupsPlusVertexBuffers", 24, 24, 24],
    ["maxBindingsPerBindGroup", 1000, 1000, 1000],
    ["maxUniformBufferBindingSize", 16_384, 65_536, 65_536],
    ["minUniformBufferOffsetAlignment", 256, 256, 256],
    ["minStorageBufferOffsetAlignment", 256, 256, 256],
    ["maxVertexBuffers", 8, 8, 8],
    ["maxVertexAttributes", 16, 16, 30],
    ["maxVertexBufferArrayStride", 2048, 2048, 2048],
    ["maxColorAttachments", 4, 8, 8],
  ],
];

function isBetter(name: string, tier: number, value: number): boolean {
  return name.startsWith("min") ? tier < value : tier > value;
}

function slot(name: string): number {
  return LIMITS.indexOf(name);
}

export function applyTiers(values: Array<number>): Array<number> {
  const result = [...values];
  for (const group of GROUPS) {
    const count = (group[0]?.length ?? 1) - 1;
    for (let tier = count; tier > 0; tier--) {
      const isFitting = group.every(
        ([name, ...tiers]) =>
          !isBetter(name, tiers[tier - 1] ?? 0, result[slot(name)] ?? 0),
      );
      if (!isFitting) continue;
      for (const [name, ...tiers] of group)
        result[slot(name)] = tiers[tier - 1] ?? 0;
      break;
    }
  }
  const buffer = result[slot("maxBufferSize")] ?? 0;
  for (const name of [
    "maxStorageBufferBindingSize",
    "maxUniformBufferBindingSize",
  ])
    result[slot(name)] = Math.min(result[slot(name)] ?? 0, buffer);
  return result;
}
