import type { NativeConfig } from "./config.ts";

export type Family = {
  name: string;
  globals: Array<string>;
  elements: Array<string>;
  contexts?: Array<string>;
  members?: Array<string>;
  keys?: Array<string>;
  purposes: Array<{ permission: string; key: string; dev?: string }>;
  native: NativeConfig;
  units?: {
    ios?: string | Array<string>;
    android?: string | Array<string>;
    hasModules?: boolean;
  };
};

export const FAMILIES: Array<Family> = [
  {
    name: "geolocation",
    globals: [
      "navigator.geolocation",
      "HTMLGeolocationElement",
      "GeolocationPosition",
    ],
    elements: ["geolocation"],
    purposes: [
      { permission: "geolocation", key: "NSLocationWhenInUseUsageDescription" },
    ],
    units: { ios: "NativiumGeolocation", hasModules: true },
    native: {
      android: {
        manifest: {
          permissions: [
            "android.permission.ACCESS_COARSE_LOCATION",
            "android.permission.ACCESS_FINE_LOCATION",
          ],
        },
      },
    },
  },
  {
    name: "contacts",
    globals: ["navigator.contacts", "ContactsManager"],
    elements: [],
    purposes: [],
    units: { ios: "NativiumContacts", hasModules: true },
    native: {
      android: {
        manifest: {
          permissions: [
            { name: "android.permission.READ_CONTACTS", maxSdkVersion: 36 },
          ],
        },
      },
    },
  },
  {
    name: "media-capture",
    globals: ["navigator.mediaDevices.getUserMedia", "ImageCapture"],
    elements: ["usermedia"],
    purposes: [
      { permission: "camera", key: "NSCameraUsageDescription" },
      { permission: "microphone", key: "NSMicrophoneUsageDescription" },
    ],
    units: { ios: "NativiumCapture", hasModules: true },
    native: {
      android: {
        manifest: {
          permissions: [
            "android.permission.CAMERA",
            "android.permission.RECORD_AUDIO",
          ],
        },
      },
    },
  },
  {
    name: "speech-synthesis",
    globals: ["speechSynthesis", "SpeechSynthesisUtterance"],
    elements: [],
    purposes: [],
    native: {
      android: {
        manifest: {
          queries: [
            { intent: { actions: ["android.intent.action.TTS_SERVICE"] } },
          ],
        },
      },
    },
  },
  {
    name: "speech-recognition",
    globals: ["SpeechRecognition", "webkitSpeechRecognition"],
    elements: [],
    purposes: [
      { permission: "microphone", key: "NSMicrophoneUsageDescription" },
      {
        permission: "speech-recognition",
        key: "NSSpeechRecognitionUsageDescription",
      },
    ],
    units: { ios: "NativiumSpeech", hasModules: true },
    native: {
      android: {
        manifest: {
          permissions: ["android.permission.RECORD_AUDIO"],
          queries: [
            { intent: { actions: ["android.speech.RecognitionService"] } },
          ],
        },
      },
    },
  },
  {
    name: "notifications",
    globals: ["Notification", "TimestampTrigger"],
    elements: [],
    purposes: [],
    native: {
      android: {
        manifest: {
          permissions: [
            "android.permission.POST_NOTIFICATIONS",
            "android.permission.RECEIVE_BOOT_COMPLETED",
          ],
          receivers: [
            {
              name: "dev.nativium.NotificationRescheduleReceiver",
              exported: false,
              intentFilters: [
                {
                  actions: [
                    "android.intent.action.BOOT_COMPLETED",
                    "android.intent.action.MY_PACKAGE_REPLACED",
                  ],
                },
              ],
            },
          ],
        },
      },
    },
  },
  {
    name: "push",
    globals: ["PushManager"],
    members: ["pushManager"],
    elements: [],
    purposes: [],
    native: {
      ios: {
        entitlements: { "aps-environment": "development" },
        backgroundModes: ["remote-notification"],
        pushService: true,
      },
      android: {
        manifest: { permissions: ["android.permission.POST_NOTIFICATIONS"] },
      },
    },
    units: { ios: "NativiumSubtle", android: ["push", "subtle"] },
  },
  {
    name: "background-fetch",
    globals: ["BackgroundFetchManager", "BackgroundFetchRegistration"],
    members: ["backgroundFetch"],
    elements: [],
    purposes: [],
    native: {
      android: {
        manifest: {
          permissions: [
            "android.permission.POST_NOTIFICATIONS",
            "android.permission.FOREGROUND_SERVICE",
            "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
          ],
          services: [
            {
              name: "dev.nativium.BackgroundFetchService",
              exported: false,
              foregroundServiceType: "dataSync",
            },
          ],
        },
      },
    },
  },
  {
    name: "credentials",
    globals: [
      "navigator.credentials",
      "navigator.login",
      "PublicKeyCredential",
      "OTPCredential",
      "IdentityCredential",
      "IdentityProvider",
    ],
    elements: [],
    purposes: [],
    native: {},
    units: {
      ios: "NativiumCredentials",
      android: "credentials",
      hasModules: true,
    },
  },
  {
    name: "review",
    globals: ["appReview.request"],
    members: ["requestReview"],
    elements: [],
    purposes: [],
    native: {},
    units: { ios: "NativiumReview", android: "review", hasModules: true },
  },
  {
    name: "apple-sign-in",
    globals: ["appleSignIn.signIn"],
    elements: [],
    purposes: [],
    native: {
      ios: { entitlements: { "com.apple.developer.applesignin": ["Default"] } },
    },
    units: { ios: "NativiumAppleSignIn", hasModules: true },
  },
  {
    name: "digital-goods",
    globals: ["getDigitalGoodsService", "DigitalGoodsService"],
    elements: [],
    purposes: [],
    native: {},
    units: { ios: "NativiumPurchases", android: "billing", hasModules: true },
  },
  {
    name: "biometrics",
    globals: [],
    members: ["authenticationSupported"],
    keys: ["requireAuthentication"],
    elements: [],
    purposes: [{ permission: "biometrics", key: "NSFaceIDUsageDescription" }],
    native: {
      android: {
        manifest: { permissions: ["android.permission.USE_BIOMETRIC"] },
      },
    },
  },
  {
    name: "background-sync",
    globals: ["SyncManager", "PeriodicSyncManager"],
    members: ["sync", "periodicSync"],
    elements: [],
    purposes: [],
    native: {
      ios: {
        backgroundModes: ["fetch"],
        info: { BGTaskSchedulerPermittedIdentifiers: ["dev.nativium.sync"] },
      },
      android: {
        manifest: {
          permissions: ["android.permission.RECEIVE_BOOT_COMPLETED"],
        },
      },
    },
  },
  {
    name: "picture-in-picture",
    globals: [],
    members: ["requestPictureInPicture", "pictureInPictureEnabled"],
    elements: [],
    purposes: [],
    native: { ios: { backgroundModes: ["audio"] } },
  },
  {
    name: "media",
    globals: [
      "Audio",
      "MediaSource",
      "ManagedMediaSource",
      "SourceBuffer",
      "SourceBufferList",
      "MediaSourceHandle",
      "MediaCapabilities",
      "navigator.mediaCapabilities",
    ],
    elements: ["video", "audio"],
    purposes: [],
    native: {},
    units: { android: "decoders" },
  },
  {
    name: "canvas",
    globals: [
      "CanvasRenderingContext2D",
      "OffscreenCanvasRenderingContext2D",
      "ImageBitmapRenderingContext",
      "CanvasGradient",
      "CanvasPattern",
      "ImageData",
      "ImageBitmap",
      "OffscreenCanvas",
      "Path2D",
      "TextMetrics",
      "createImageBitmap",
    ],
    elements: ["canvas"],
    contexts: ["2d", "bitmaprenderer"],
    purposes: [],
    native: {},
    units: { ios: "NativiumWebP" },
  },
  {
    name: "indexeddb",
    globals: [
      "indexedDB",
      "IDBCursor",
      "IDBCursorWithValue",
      "IDBDatabase",
      "IDBFactory",
      "IDBIndex",
      "IDBKeyRange",
      "IDBObjectStore",
      "IDBOpenDBRequest",
      "IDBRecord",
      "IDBRequest",
      "IDBTransaction",
      "IDBVersionChangeEvent",
    ],
    elements: [],
    purposes: [],
    native: {},
  },
  {
    name: "web-crypto",
    globals: ["SubtleCrypto", "CryptoKey", "crypto.subtle"],
    members: ["subtle"],
    keys: ["subtle"],
    elements: [],
    purposes: [],
    native: {},
    units: { ios: "NativiumSubtle", android: "subtle" },
  },
  {
    name: "frames",
    globals: [
      "HTMLIFrameElement",
      "HTMLFrameElement",
      "HTMLObjectElement",
      "HTMLEmbedElement",
    ],
    members: ["contentWindow", "contentDocument"],
    elements: ["iframe", "frame", "object", "embed"],
    purposes: [],
    native: {},
  },
  {
    name: "eventsource",
    globals: ["EventSource"],
    elements: [],
    purposes: [],
    native: {},
  },
  {
    name: "xpath",
    globals: ["XPathEvaluator", "XPathExpression", "XPathResult"],
    members: ["evaluate", "createExpression", "createNSResolver"],
    elements: [],
    purposes: [],
    native: {},
  },
  {
    name: "gl",
    globals: ["WebGLRenderingContext", "WebGL2RenderingContext"],
    elements: [],
    contexts: ["webgl", "experimental-webgl", "webgl2"],
    purposes: [],
    native: {},
    units: { ios: ["NativiumGL", "NativiumWebP"], android: "gl" },
  },
  {
    name: "webgpu",
    globals: [
      "navigator.gpu",
      "GPUBufferUsage",
      "GPUColorWrite",
      "GPUMapMode",
      "GPUShaderStage",
      "GPUTextureUsage",
    ],
    elements: [],
    contexts: ["webgpu"],
    purposes: [],
    native: {},
    units: { ios: ["NativiumGPU", "NativiumWebP"], android: "gpu" },
  },
  {
    name: "webrtc",
    globals: [
      "RTCPeerConnection",
      "RTCSessionDescription",
      "RTCIceCandidate",
      "RTCDataChannel",
      "RTCRtpSender",
      "RTCRtpReceiver",
      "RTCRtpTransceiver",
      "RTCTrackEvent",
    ],
    elements: [],
    purposes: [],
    native: {
      android: {
        manifest: {
          permissions: [
            "android.permission.INTERNET",
            "android.permission.ACCESS_NETWORK_STATE",
            "android.permission.CHANGE_NETWORK_STATE",
          ],
        },
      },
    },
    units: {
      ios: ["NativiumWebRTC", "NativiumSubtle"],
      android: ["webrtc", "subtle"],
    },
  },
  {
    name: "local-network",
    globals: [],
    keys: ["targetAddressSpace"],
    elements: [],
    purposes: [
      {
        permission: "local-network",
        key: "NSLocalNetworkUsageDescription",
        dev: "Nativium connects to the dev server on your computer over your local network.",
      },
    ],
    native: {
      android: {
        manifest: { permissions: ["android.permission.ACCESS_LOCAL_NETWORK"] },
      },
    },
  },
  {
    name: "audio",
    globals: ["AudioContext", "OfflineAudioContext"],
    elements: [],
    purposes: [],
    native: {},
    units: { ios: "NativiumAudio", android: "audio" },
  },
  {
    name: "media-recorder",
    globals: ["MediaRecorder", "BlobEvent"],
    elements: [],
    purposes: [],
    native: {},
    units: { ios: "NativiumRecorder", android: "recorder" },
  },
  {
    name: "wasm",
    globals: ["WebAssembly"],
    elements: [],
    purposes: [],
    native: {},
    units: { ios: "NativiumWasm", android: "wasm" },
  },
];
