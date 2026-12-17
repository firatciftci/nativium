import type { Host } from "#host";
import "./early-globals.ts";
import "core-js/modules/es.array.from-async.js";
import { hasFamily } from "#native/linked";
import { installObjectURLs } from "./blob-url.ts";
import { defineCanvas } from "./canvas-globals.ts";
import { structuredClone } from "./clone.ts";
import { installConsole } from "./console.ts";
import { createCrypto, Crypto, subtlePart } from "./crypto.ts";
import { define, defineFrom } from "./define.ts";
import {
  QuotaExceededError,
  TaskController,
  TaskPriorityChangeEvent,
  TaskSignal,
} from "./events.ts";
import { createFetch, Headers, Request, Response } from "./fetch.ts";
import { FileReader } from "./file-reader.ts";
import { Blob, File, FormData } from "./form-data.ts";
import {
  DOMMatrix,
  DOMMatrixReadOnly,
  DOMPoint,
  DOMPointReadOnly,
  DOMQuad,
  DOMRect,
  DOMRectList,
  DOMRectReadOnly,
} from "./geometry.ts";
import { registerLazyHostType } from "./host-types.ts";
import { Lock, LockManager } from "./locks.ts";
import {
  CanvasCaptureMediaStreamTrack,
  MediaStream,
  MediaStreamTrack,
  MediaStreamTrackEvent,
} from "./mediastream.ts";
import { connectMessaging, messagingGlobals } from "./messaging.ts";
import { part } from "./parts.ts";
import { installPerformance } from "./performance.ts";
import { installScheduler, Scheduler } from "./scheduling.ts";
import {
  CompressionStream,
  DecompressionStream,
  TextDecoderStream,
  TextEncoderStream,
} from "./streams.ts";
import {
  TrustedHTML,
  TrustedScript,
  TrustedScriptURL,
  TrustedTypePolicy,
  TrustedTypePolicyFactory,
  trustedTypes,
} from "./trusted-types.ts";
import { URL, URLSearchParams } from "./url/url.ts";
import { WebSocket } from "./websocket.ts";
import {
  XMLHttpRequest,
  XMLHttpRequestEventTarget,
  XMLHttpRequestUpload,
} from "./xhr.ts";

export const native = (globalThis as typeof globalThis & { __nativium?: Host })
  .__nativium;

installConsole();
installPerformance();

const randomBytes = native?.randomBytes;
if (randomBytes != null) {
  define(
    "crypto",
    createCrypto((length) => randomBytes(length), native?.subtle),
  );
  define("Crypto", Crypto);
  defineFrom("subtle", ["SubtleCrypto", "CryptoKey"]);
  registerLazyHostType("CryptoKey", subtlePart);
}

define("URL", URL);
installObjectURLs(URL);
if (globalThis.URL !== URL) installObjectURLs(globalThis.URL);
define("URLSearchParams", URLSearchParams);
defineFrom("urlpattern", ["URLPattern"]);
registerLazyHostType("MediaSourceHandle", () => part("mse"));
for (const name of [
  "RTCDataChannel",
  "RTCEncodedAudioFrame",
  "RTCEncodedVideoFrame",
])
  registerLazyHostType(name, () => part("webrtc"));
define("structuredClone", structuredClone);
define("Headers", Headers);
define("Request", Request);
define("Response", Response);
defineFrom("streams", [
  "ReadableStream",
  "ReadableStreamDefaultReader",
  "ReadableStreamDefaultController",
  "ReadableStreamBYOBReader",
  "ReadableStreamBYOBRequest",
  "ReadableByteStreamController",
  "WritableStream",
  "WritableStreamDefaultWriter",
  "WritableStreamDefaultController",
  "TransformStream",
  "TransformStreamDefaultController",
  "ByteLengthQueuingStrategy",
  "CountQueuingStrategy",
]);
define("scheduler", installScheduler(native != null));
define("Lock", Lock);
define("QuotaExceededError", QuotaExceededError);
define("LockManager", LockManager);
define("TrustedHTML", TrustedHTML);
define("TrustedScript", TrustedScript);
define("TrustedScriptURL", TrustedScriptURL);
define("TrustedTypePolicy", TrustedTypePolicy);
define("TrustedTypePolicyFactory", TrustedTypePolicyFactory);
define("trustedTypes", trustedTypes);
define("Scheduler", Scheduler);
define("TaskController", TaskController);
define("TaskSignal", TaskSignal);
define("TaskPriorityChangeEvent", TaskPriorityChangeEvent);
define("TextDecoderStream", TextDecoderStream);
define("TextEncoderStream", TextEncoderStream);
if (native?.codec != null) {
  define("CompressionStream", CompressionStream);
  define("DecompressionStream", DecompressionStream);
}
define("Blob", Blob);
define("File", File);
define("FormData", FormData);
define("FileReader", FileReader);
defineCanvas();
define("DOMMatrix", DOMMatrix);
define("DOMMatrixReadOnly", DOMMatrixReadOnly);
define("DOMPoint", DOMPoint);
define("DOMPointReadOnly", DOMPointReadOnly);
define("DOMQuad", DOMQuad);
define("DOMRect", DOMRect);
define("DOMRectList", DOMRectList);
define("DOMRectReadOnly", DOMRectReadOnly);
if (hasFamily("gl"))
  defineFrom("webgl", [
    "WebGLRenderingContext",
    "WebGL2RenderingContext",
    "WebGLActiveInfo",
    "WebGLBuffer",
    "WebGLContextEvent",
    "WebGLFramebuffer",
    "WebGLObject",
    "WebGLProgram",
    "WebGLQuery",
    "WebGLRenderbuffer",
    "WebGLSampler",
    "WebGLShader",
    "WebGLShaderPrecisionFormat",
    "WebGLSync",
    "WebGLTexture",
    "WebGLTransformFeedback",
    "WebGLUniformLocation",
    "WebGLVertexArrayObject",
  ]);

if (hasFamily("webgpu"))
  defineFrom("webgpu", [
    "GPU",
    "GPUAdapter",
    "GPUAdapterInfo",
    "GPUBindGroup",
    "GPUBindGroupLayout",
    "GPUBuffer",
    "GPUBufferUsage",
    "GPUCanvasContext",
    "GPUColorWrite",
    "GPUCommandBuffer",
    "GPUCommandEncoder",
    "GPUCompilationInfo",
    "GPUCompilationMessage",
    "GPUComputePassEncoder",
    "GPUComputePipeline",
    "GPUDevice",
    "GPUDeviceLostInfo",
    "GPUError",
    "GPUExternalTexture",
    "GPUInternalError",
    "GPUMapMode",
    "GPUOutOfMemoryError",
    "GPUPipelineError",
    "GPUPipelineLayout",
    "GPUQuerySet",
    "GPUQueue",
    "GPURenderBundle",
    "GPURenderBundleEncoder",
    "GPURenderPassEncoder",
    "GPURenderPipeline",
    "GPUSampler",
    "GPUShaderModule",
    "GPUShaderStage",
    "GPUSupportedFeatures",
    "GPUSupportedLimits",
    "GPUTexture",
    "GPUTextureUsage",
    "GPUTextureView",
    "GPUUncapturedErrorEvent",
    "GPUValidationError",
    "WGSLLanguageFeatures",
  ]);

if (native?.tracks != null) {
  define("CanvasCaptureMediaStreamTrack", CanvasCaptureMediaStreamTrack);
  define("MediaStream", MediaStream);
  define("MediaStreamTrack", MediaStreamTrack);
  define("MediaStreamTrackEvent", MediaStreamTrackEvent);
  defineFrom("capture", [
    "InputDeviceInfo",
    "MediaDeviceInfo",
    "MediaDevices",
    "OverconstrainedError",
  ]);
}

if (
  native?.tracks != null &&
  native.recorder != null &&
  hasFamily("media-recorder")
)
  defineFrom("recorder", ["BlobEvent", "MediaRecorder"]);

if (native?.audio != null && hasFamily("audio"))
  defineFrom("webaudio", [
    "AnalyserNode",
    "AudioBuffer",
    "AudioBufferSourceNode",
    "AudioContext",
    "AudioDestinationNode",
    "AudioListener",
    "AudioNode",
    "AudioParam",
    "AudioParamMap",
    "AudioPlaybackStats",
    "AudioProcessingEvent",
    "AudioScheduledSourceNode",
    "AudioSinkInfo",
    "AudioWorklet",
    "AudioWorkletNode",
    "BaseAudioContext",
    "BiquadFilterNode",
    "ChannelMergerNode",
    "ChannelSplitterNode",
    "ConstantSourceNode",
    "ConvolverNode",
    "DelayNode",
    "DynamicsCompressorNode",
    "GainNode",
    "IIRFilterNode",
    "MediaElementAudioSourceNode",
    "MediaStreamAudioDestinationNode",
    "MediaStreamAudioSourceNode",
    "OfflineAudioCompletionEvent",
    "OfflineAudioContext",
    "OscillatorNode",
    "PannerNode",
    "PeriodicWave",
    "ScriptProcessorNode",
    "StereoPannerNode",
    "WaveShaperNode",
    "Worklet",
  ]);

if (native?.webrtc != null && native.worker == null && hasFamily("webrtc"))
  defineFrom("webrtc", [
    "RTCCertificate",
    "RTCDTMFSender",
    "RTCDTMFToneChangeEvent",
    "RTCDataChannel",
    "RTCDataChannelEvent",
    "RTCDtlsTransport",
    "RTCEncodedAudioFrame",
    "RTCEncodedVideoFrame",
    "RTCError",
    "RTCErrorEvent",
    "RTCIceCandidate",
    "RTCIceTransport",
    "RTCPeerConnection",
    "RTCPeerConnectionIceErrorEvent",
    "RTCPeerConnectionIceEvent",
    "RTCRtpReceiver",
    "RTCRtpScriptTransform",
    "RTCRtpSender",
    "RTCRtpTransceiver",
    "RTCSctpTransport",
    "RTCSessionDescription",
    "RTCStatsReport",
    "RTCTrackEvent",
  ]);

if (native?.request != null) {
  define("fetch", createFetch(native));
  defineFrom("eventsource", ["EventSource"]);
  define("XMLHttpRequestEventTarget", XMLHttpRequestEventTarget);
  define("XMLHttpRequestUpload", XMLHttpRequestUpload);
  define("XMLHttpRequest", XMLHttpRequest);
}
if (
  native?.nativeModule != null ||
  native?.natives != null ||
  native?.worker != null
)
  define("WebSocket", WebSocket);

if (native?.portChannel != null) {
  connectMessaging(native);
  for (const [name, value] of Object.entries(messagingGlobals))
    define(name, value);
}
