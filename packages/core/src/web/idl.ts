export function illegal(): TypeError {
  return new TypeError("Illegal invocation");
}

export function slotted<T extends object>(): {
  slots: WeakMap<object, T>;
  slot: (self: object) => T;
} {
  const slots = new WeakMap<object, T>();
  return {
    slots,
    slot: (self) => {
      const found = slots.get(self);
      if (found == null) throw illegal();
      return found;
    },
  };
}

export function idl(
  type: { prototype: object; name: string },
  constants: Record<string, number> = {},
  name = type.name,
): void {
  const { prototype } = type;
  for (const [target, skipped] of [
    [prototype, ["constructor"]],
    [type, ["length", "name", "prototype"]],
  ] satisfies Array<[object, Array<string>]>)
    for (const key of Object.getOwnPropertyNames(target)) {
      if (skipped.includes(key)) continue;
      const descriptor = Object.getOwnPropertyDescriptor(target, key);
      if (descriptor?.configurable === true)
        Object.defineProperty(target, key, { ...descriptor, enumerable: true });
    }
  for (const [key, value] of Object.entries(constants))
    for (const target of [type, prototype])
      Object.defineProperty(target, key, {
        value,
        writable: false,
        enumerable: true,
        configurable: false,
      });
  Object.defineProperty(prototype, Symbol.toStringTag, {
    configurable: true,
    value: name,
  });
}

export function mixin(
  type: { prototype: object },
  ...sources: Array<{ prototype: object }>
): void {
  for (const source of sources)
    for (const key of Reflect.ownKeys(source.prototype)) {
      const descriptor = Object.getOwnPropertyDescriptor(source.prototype, key);
      if (
        key !== "constructor" &&
        descriptor != null &&
        !Object.hasOwn(type.prototype, key)
      )
        Object.defineProperty(type.prototype, key, descriptor);
    }
}

export function unsupportedIndex(
  name: string,
  key: string,
  isDelete = false,
): TypeError {
  return new TypeError(
    isDelete
      ? `Failed to delete an indexed property [${key}] from '${name}': Index property deleter is not supported.`
      : `Failed to set an indexed property [${key}] on '${name}': Indexed property setter is not supported.`,
  );
}

export function unsupportedName(
  name: string,
  key: string,
  isDelete = false,
): TypeError {
  return new TypeError(
    isDelete
      ? `Failed to delete a named property '${key}' from '${name}': Named property deleter is not supported.`
      : `Failed to set a named property '${key}' on '${name}': Named property setter is not supported.`,
  );
}

const CONSTRUCTIBLE = new Map(
  `
ClipboardItem:1 AbortController:0 AnalyserNode:1 Animation:0
AnimationEvent:1 AnimationPlaybackEvent:1 Audio:0 AudioBuffer:1
AudioBufferSourceNode:1 AudioContext:0 AudioData:1 AudioProcessingEvent:2
AudioWorkletNode:2 BeforeInstallPromptEvent:1 BiquadFilterNode:1 Blob:0
BlobEvent:2 BroadcastChannel:1 ByteLengthQueuingStrategy:1 CSSKeywordValue:1
CSSMathClamp:3 CSSMathInvert:1 CSSMathMax:0 CSSMathMin:0 CSSMathNegate:1
CSSMathProduct:0 CSSMathSum:0 CSSMatrixComponent:1 CSSPerspective:1
CSSPositionValue:2 CSSRotate:1 CSSScale:2 CSSSkew:2 CSSSkewX:1 CSSSkewY:1
CSSStyleSheet:0 CSSTransformValue:1 CSSTranslate:2 CSSUnitValue:2
CSSUnparsedValue:1 CSSVariableReferenceValue:1 CanvasPaintEvent:1
ChannelMergerNode:1 ChannelSplitterNode:1 CharacterBoundsUpdateEvent:1
ClipboardEvent:1 CloseEvent:1 CloseWatcher:0 CommandEvent:1 Comment:0
CompositionEvent:1 CompressionStream:1 ConstantSourceNode:1
ContentVisibilityAutoStateChangeEvent:1 ConvolverNode:1
CountQueuingStrategy:1 CustomElementRegistry:0 CustomEvent:1 DOMError:1
DOMException:0 DOMMatrix:0 DOMMatrixReadOnly:0 DOMParser:0 DOMPoint:0
DOMPointReadOnly:0 DOMQuad:0 DOMRect:0 DOMRectReadOnly:0 DataTransfer:0
DecompressionStream:1 DelayNode:1 Document:0 DocumentFragment:0
DocumentPictureInPictureEvent:2 DocumentTimeline:0 DragEvent:1
DynamicsCompressorNode:1 EditContext:0 ElementGeometryUpdateEvent:1
EncodedAudioChunk:1 EncodedVideoChunk:1 ErrorEvent:1 Event:1 EventSource:1
EventTarget:0 File:2 FileReader:0 FileReaderSync:0 FocusEvent:1 FontFace:2
FontFaceSetLoadEvent:1 FormData:0 FormDataEvent:2 GainNode:1 GamepadEvent:1
HTMLAnchorElement:0 HTMLAreaElement:0 HTMLAudioElement:0 HTMLBRElement:0
HTMLBaseElement:0 HTMLBodyElement:0 HTMLButtonElement:0 HTMLCanvasElement:0
HTMLDListElement:0 HTMLDataElement:0 HTMLDataListElement:0
HTMLDetailsElement:0 HTMLDialogElement:0 HTMLDirectoryElement:0
HTMLDivElement:0 HTMLElement:0 HTMLEmbedElement:0 HTMLFencedFrameElement:0
HTMLFieldSetElement:0 HTMLFontElement:0 HTMLFormElement:0 HTMLFrameElement:0
HTMLFrameSetElement:0 HTMLGeolocationElement:0 HTMLHRElement:0
HTMLHeadElement:0 HTMLHeadingElement:0 HTMLHtmlElement:0 HTMLIFrameElement:0
HTMLImageElement:0 HTMLInputElement:0 HTMLInstallElement:0 HTMLLIElement:0
HTMLLabelElement:0 HTMLLegendElement:0 HTMLLinkElement:0 HTMLMapElement:0
HTMLMarqueeElement:0 HTMLMenuElement:0 HTMLMetaElement:0 HTMLMeterElement:0
HTMLModElement:0 HTMLOListElement:0 HTMLObjectElement:0
HTMLOptGroupElement:0 HTMLOptionElement:0 HTMLOutputElement:0
HTMLParagraphElement:0 HTMLParamElement:0 HTMLPictureElement:0
HTMLPreElement:0 HTMLProgressElement:0 HTMLQuoteElement:0
HTMLScriptElement:0 HTMLSelectElement:0 HTMLSelectedContentElement:0
HTMLSlotElement:0 HTMLSourceElement:0 HTMLSpanElement:0 HTMLStyleElement:0
HTMLTableCaptionElement:0 HTMLTableCellElement:0 HTMLTableColElement:0
HTMLTableElement:0 HTMLTableRowElement:0 HTMLTableSectionElement:0
HTMLTemplateElement:0 HTMLTextAreaElement:0 HTMLTimeElement:0
HTMLTitleElement:0 HTMLTrackElement:0 HTMLUListElement:0 HTMLVideoElement:0
HashChangeEvent:1 Headers:0 Highlight:0 IDBVersionChangeEvent:1
IIRFilterNode:2 Image:0 ImageData:2 InputDeviceCapabilities:0 InputEvent:1
InstallResultEvent:1 InterestEvent:1 IntersectionObserver:1 KeyboardEvent:1
KeyframeEffect:1 MediaElementAudioSourceNode:2 MediaEncryptedEvent:1
MediaMetadata:0 MediaQueryListEvent:1 MediaRecorder:1 MediaSource:0
MediaStream:0 MediaStreamAudioDestinationNode:1 MediaStreamAudioSourceNode:2
MediaStreamEvent:1 MediaStreamTrackEvent:2 MediaStreamTrackGenerator:1
MediaStreamTrackProcessor:1 MessageChannel:0 MessageEvent:1 MouseEvent:1
MutationObserver:1 NavigateEvent:2 NavigationCurrentEntryChangeEvent:2
Notification:1 Observable:1 OfflineAudioCompletionEvent:2
OfflineAudioContext:1 OffscreenCanvas:2 Option:0 Origin:0 OscillatorNode:1
OverconstrainedError:1 PageRevealEvent:1 PageSwapEvent:1
PageTransitionEvent:1 PannerNode:1 Path2D:0 PerformanceMark:1
PerformanceObserver:1 PeriodicWave:1 PictureInPictureEvent:2 PointerEvent:1
PopStateEvent:1 Profiler:1 ProgressEvent:1 PromiseRejectionEvent:2
QuotaExceededError:0 RTCDTMFToneChangeEvent:1 RTCDataChannelEvent:2
RTCEncodedAudioFrame:1 RTCEncodedVideoFrame:1 RTCError:1 RTCErrorEvent:2
RTCIceCandidate:0 RTCPeerConnection:0 RTCPeerConnectionIceErrorEvent:2
RTCPeerConnectionIceEvent:1 RTCRtpScriptTransform:1 RTCSessionDescription:0
RTCTrackEvent:2 Range:0 ReadableStream:0 ReadableStreamBYOBReader:1
ReadableStreamDefaultReader:1 ReportingObserver:1 Request:1 ResizeObserver:1
Response:0 Sanitizer:0 ScrollTimeline:0 SecurityPolicyViolationEvent:1
SharedWorker:1 SpeechGrammar:0 SpeechGrammarList:0 SpeechRecognition:0
SpeechRecognitionErrorEvent:1 SpeechRecognitionEvent:1
SpeechRecognitionPhrase:1
SpeechSynthesisErrorEvent:2 SpeechSynthesisEvent:2
SpeechSynthesisUtterance:0 StaticRange:1 StereoPannerNode:1 StorageEvent:1
SubmitEvent:1 TaskController:0 TaskPriorityChangeEvent:2 Text:0
TextDecoder:0 TextDecoderStream:0 TextEncoder:0 TextEncoderStream:0
TextFormat:0 TextFormatUpdateEvent:1 TextUpdateEvent:1 TimelineTrigger:0 TimestampTrigger:1
ToggleEvent:1 Touch:1 TouchEvent:1 TrackEvent:1 TransformStream:0
TransitionEvent:1 UIEvent:1 URL:1 URLPattern:0 URLSearchParams:0 VTTCue:3
VideoColorSpace:0 VideoFrame:1 ViewTimeline:1
VirtualKeyboardGeometryChangeEvent:1 WaveShaperNode:1 WebGLContextEvent:1
WebKitCSSMatrix:0 WebKitMutationObserver:1 WebSocket:1 WebSocketError:0
WebSocketStream:1 WheelEvent:1 WindowControlsOverlayGeometryChangeEvent:2
Worker:1 WritableStream:0 WritableStreamDefaultWriter:1 XMLHttpRequest:0
XMLSerializer:0 XPathEvaluator:0
`
    .trim()
    .split(/\s+/)
    .map((entry) => {
      const [name = "", length = "0"] = entry.split(":", 2);
      return [name, Number(length)] as const;
    }),
);

const ILLEGAL = new Set(
  `
AbortSignal AbstractRange AnimationEffect AnimationTimeline AnimationTrigger
Attr AudioDestinationNode AudioListener AudioNode AudioParam AudioParamMap
AudioScheduledSourceNode AudioSinkInfo BackgroundFetchManager
BackgroundFetchRecord BackgroundFetchRegistration BarProp BaseAudioContext
BeforeUnloadEvent BluetoothUUID BrowserCaptureMediaStreamTrack CDATASection
CSPViolationReportBody Clipboard CSSAnimation CSSConditionRule CSSContainerRule
CSSCounterStyleRule CSSFontFaceRule CSSFontFeatureValuesRule
CSSFontPaletteValuesRule CSSFunctionDeclarations CSSFunctionDescriptors
CSSFunctionRule CSSGroupingRule CSSImageValue CSSImportRule CSSKeyframeRule
CSSKeyframesRule CSSLayerBlockRule CSSLayerStatementRule CSSMarginRule
CSSMathValue CSSMediaRule CSSNamespaceRule CSSNestedDeclarations
CSSNumericArray CSSNumericValue CSSPageRule CSSPositionTryDescriptors
CSSPositionTryRule CSSPropertyRule CSSPseudoElement CSSRule CSSRuleList
CSSScopeRule CSSStartingStyleRule CSSStyleDeclaration CSSStyleRule
CSSStyleValue CSSSupportsRule CSSTransformComponent CSSTransition
CSSViewTransitionRule CanvasCaptureMediaStreamTrack CanvasGradient
CanvasPattern CanvasRenderingContext2D CaretPosition ChapterInformation
CharacterData CrashReportContext CropTarget Crypto CryptoKey CustomStateSet
DOMImplementation DOMRectList DOMStringList DOMStringMap DOMTokenList
DataTransferItem DataTransferItemList DelegatedInkTrailPresenter
DocumentType Element ElementImage ElementInternals EventCounts External
FeaturePolicy Fence FencedFrameConfig FileList FontFaceSet FragmentDirective
FileSystemDirectoryHandle FileSystemFileHandle FileSystemHandle
FileSystemSyncAccessHandle FileSystemWritableFileStream
Gamepad GamepadButton GamepadHapticActuator Geolocation
GeolocationCoordinates GeolocationPosition GeolocationPositionError
HTMLAllCollection HTMLCameraElement HTMLCollection HTMLDocument
HTMLFormControlsCollection HTMLMediaElement HTMLMicrophoneElement
HTMLOptionsCollection HTMLUnknownElement HTMLUserMediaElement
HighlightRegistry History IDBCursor IDBCursorWithValue IDBDatabase
IDBFactory IDBIndex IDBKeyRange IDBObjectStore IDBOpenDBRequest IDBRecord
IDBRequest IDBTransaction IdleDeadline ImageBitmap
ImageBitmapRenderingContext Ink InputDeviceInfo IntegrityViolationReportBody
InteractionContentfulPaint IntersectionObserverEntry LargestContentfulPaint
LaunchParams LaunchQueue LayoutShift LayoutShiftAttribution Location
MathMLElement MediaCapabilities MediaError MediaList MediaQueryList
MediaSession MediaSourceHandle MediaStreamTrack MediaStreamTrackAudioStats
MediaStreamTrackVideoStats MessagePort MimeType MimeTypeArray MutationRecord
NamedNodeMap Navigation NavigationActivation NavigationDestination
NavigationPreloadManager
NavigationHistoryEntry NavigationPrecommitController NavigationTransition
Navigator NavigatorUAData NetworkInformation Node NodeIterator NodeList
NodeRange NotRestoredReasonDetails NotRestoredReasons
OffscreenCanvasRenderingContext2D OpaqueRange Performance
PerformanceElementTiming PerformanceEntry PerformanceEventTiming
PerformanceLongAnimationFrameTiming PerformanceLongTaskTiming
PerformanceMeasure PerformanceNavigation PerformanceNavigationTiming
PerformanceObserverEntryList PerformancePaintTiming
PerformanceResourceTiming PerformanceScriptTiming PerformanceServerTiming
PerformanceSoftNavigation PerformanceTiming PerformanceTimingConfidence
PeriodicSyncManager PermissionStatus Permissions PermissionsPolicy
PictureInPictureWindow Plugin PluginArray ProcessingInstruction PushManager
PushSubscription PushSubscriptionOptions RTCCertificate RTCDTMFSender
RTCDataChannel RTCDtlsTransport RTCIceTransport RTCRtpReceiver
RTCRtpScriptTransformer RTCRtpSender RTCRtpTransceiver RTCSctpTransport
RTCStatsReport RTCTransformEvent RadioNodeList
ReadableByteStreamController ReadableStreamBYOBRequest
ReadableStreamDefaultController RemotePlayback ReportBody
ResizeObserverEntry ResizeObserverSize RestrictionTarget SVGAElement
SVGAngle SVGAnimateElement SVGAnimateMotionElement
SVGAnimateTransformElement SVGAnimatedAngle SVGAnimatedBoolean
SVGAnimatedEnumeration SVGAnimatedInteger SVGAnimatedLength
SVGAnimatedLengthList SVGAnimatedNumber SVGAnimatedNumberList
SVGAnimatedPreserveAspectRatio SVGAnimatedRect SVGAnimatedString
SVGAnimatedTransformList SVGAnimationElement SVGCircleElement
SVGClipPathElement SVGComponentTransferFunctionElement SVGDefsElement
SVGDescElement SVGElement SVGEllipseElement SVGFEBlendElement
SVGFEColorMatrixElement SVGFEComponentTransferElement SVGFECompositeElement
SVGFEConvolveMatrixElement SVGFEDiffuseLightingElement
SVGFEDisplacementMapElement SVGFEDistantLightElement SVGFEDropShadowElement
SVGFEFloodElement SVGFEFuncAElement SVGFEFuncBElement SVGFEFuncGElement
SVGFEFuncRElement SVGFEGaussianBlurElement SVGFEImageElement
SVGFEMergeElement SVGFEMergeNodeElement SVGFEMorphologyElement
SVGFEOffsetElement SVGFEPointLightElement SVGFESpecularLightingElement
SVGFESpotLightElement SVGFETileElement SVGFETurbulenceElement
SVGFilterElement SVGForeignObjectElement SVGGElement SVGGeometryElement
SVGGradientElement SVGGraphicsElement SVGImageElement SVGLength
SVGLengthList SVGLineElement SVGLinearGradientElement SVGMPathElement
SVGMarkerElement SVGMaskElement SVGMatrix SVGMetadataElement SVGNumber
SVGNumberList SVGPathElement SVGPatternElement SVGPoint SVGPointList
SVGPolygonElement SVGPolylineElement SVGPreserveAspectRatio
SVGRadialGradientElement SVGRect SVGRectElement SVGSVGElement
SVGScriptElement SVGSetElement SVGStopElement SVGStringList SVGStyleElement
SVGSwitchElement SVGSymbolElement SVGTSpanElement SVGTextContentElement
SVGTextElement SVGTextPathElement SVGTextPositioningElement SVGTitleElement
SVGTransform SVGTransformList SVGUnitTypes SVGUseElement SVGViewElement
Scheduler Scheduling Screen ScreenOrientation ScriptProcessorNode Selection
ServiceWorker ServiceWorkerContainer ServiceWorkerRegistration
ShadowRoot SnapEvent SourceBuffer SourceBufferList SpeechSynthesis
SpeechSynthesisVoice Storage StorageManager StylePropertyMap
StylePropertyMapReadOnly StyleSheet StyleSheetList Subscriber SubtleCrypto
SyncManager TaskAttributionTiming TaskSignal TextEvent TextMetrics TextTrack
TextTrackCue TextTrackCueList TextTrackList TimeRanges TimelineTriggerRange
TimelineTriggerRangeList TouchList TransformStreamDefaultController
TreeWalker TrustedHTML TrustedHTMLParserOptions TrustedScript
TrustedScriptURL TrustedTypePolicy TrustedTypePolicyFactory UserActivation
ValidityState VideoPlaybackQuality ViewTransition ViewTransitionTypeSet
Viewport VirtualKeyboard VisibilityStateEntry VisualViewport WebGL2RenderingContext
WebGLActiveInfo WebGLBuffer WebGLFramebuffer WebGLObject WebGLProgram
WebGLQuery WebGLRenderbuffer WebGLRenderingContext WebGLSampler WebGLShader
WebGLShaderPrecisionFormat WebGLSync WebGLTexture WebGLTransformFeedback
WebGLUniformLocation WebGLVertexArrayObject Window WindowControlsOverlay
WritableStreamDefaultController XMLDocument XMLHttpRequestEventTarget
XMLHttpRequestUpload XPathExpression XPathResult
`
    .trim()
    .split(/\s+/),
);

type Interface = ((...args: Array<unknown>) => unknown) & {
  prototype: unknown;
};

const exposed = new WeakMap<object, Interface>();
const interfaceNames = new WeakMap<object, string>();
const orphans = new Set<Interface>();

export function newOperatorError(name: string): TypeError {
  return new TypeError(
    `Failed to construct '${name}': Please use the 'new' operator, this DOM object constructor cannot be called as a function.`,
  );
}

function expose(
  raw: Interface,
  name: string,
  candidates: Map<object, string>,
): Interface {
  const known = exposed.get(raw);
  if (known != null) return known;
  const isConstructible = CONSTRUCTIBLE.has(name);
  const type = function (...args: Array<unknown>): unknown {
    const target: unknown = new.target;
    if (target === undefined)
      throw isConstructible
        ? newOperatorError(name)
        : new TypeError("Illegal constructor");
    if (!isConstructible)
      throw new TypeError(`Failed to construct '${name}': Illegal constructor`);
    return Reflect.construct(
      raw,
      args,
      target === type ? raw : (target as Interface),
    ) as unknown;
  } as Interface;
  exposed.set(raw, type);
  interfaceNames.set(type, name);
  for (const key of Reflect.ownKeys(raw)) {
    if (key === "arguments" || key === "caller") continue;
    const descriptor = Object.getOwnPropertyDescriptor(raw, key);
    if (descriptor != null) Object.defineProperty(type, key, descriptor);
  }
  Object.defineProperties(type, {
    length: { value: CONSTRUCTIBLE.get(name) ?? 0 },
    name: { value: name },
  });
  const parent = Reflect.getPrototypeOf(raw);
  if (parent != null) {
    const parentName = candidates.get(parent);
    const exposedParent =
      parentName == null
        ? exposed.get(parent)
        : expose(parent as Interface, parentName, candidates);
    Object.setPrototypeOf(type, exposedParent ?? parent);
    if (exposedParent == null && parent !== Function.prototype)
      orphans.add(type);
  }
  const { prototype } = raw;
  const descriptor =
    prototype == null || typeof prototype !== "object"
      ? undefined
      : Object.getOwnPropertyDescriptor(prototype, "constructor");
  if (descriptor?.value === raw && descriptor.configurable === true)
    Object.defineProperty(prototype, "constructor", {
      ...descriptor,
      value: type,
    });
  restoreTag(raw, name);
  return type;
}

function restoreTag(raw: Interface, name: string): void {
  const { prototype } = raw;
  if (
    raw.name !== name &&
    Object.getOwnPropertyDescriptor(prototype, Symbol.toStringTag)?.value ===
      raw.name
  )
    Object.defineProperty(prototype, Symbol.toStringTag, {
      configurable: true,
      value: name,
    });
}

export function looksNative(value: object, name: string): void {
  interfaceNames.set(value, name);
}

export function replaceable(
  target: object,
  name: string,
  read: () => unknown,
): PropertyDescriptor {
  const accessors = {
    get [name](): unknown {
      return read();
    },
    set [name](value: unknown) {
      Object.defineProperty(target, name, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    },
  };
  return {
    ...Object.getOwnPropertyDescriptor(accessors, name),
    enumerable: true,
    configurable: true,
  };
}

const sourceTexts = new WeakMap<object, string>();

export function withSourceText(value: object, text: string): void {
  sourceTexts.set(value, text);
}

export function installToString(scope: object = globalThis): void {
  const prototype = (Reflect.get(scope, "Function") as FunctionConstructor)
    .prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "toString");
  const native: unknown = descriptor?.value;
  if (typeof native !== "function" || interfaceNames.has(native)) return;
  const toString = function toString(this: unknown): string {
    if (typeof this !== "function")
      return String(Reflect.apply(native, this, []));
    const name = interfaceNames.get(this);
    if (name != null) return `function ${name}() { [native code] }`;
    return sourceTexts.get(this) ?? String(Reflect.apply(native, this, []));
  };
  interfaceNames.set(toString, "toString");
  Object.setPrototypeOf(toString, prototype);
  Reflect.defineProperty(prototype, "toString", {
    ...descriptor,
    value: toString,
  });
}

export function exposeInterfaces(scope: object = globalThis): void {
  installToString();
  const candidates = new Map<object, string>();
  for (const name of [...CONSTRUCTIBLE.keys(), ...ILLEGAL]) {
    const value: unknown = Object.getOwnPropertyDescriptor(scope, name)?.value;
    if (
      typeof value === "function" &&
      !interfaceNames.has(value) &&
      Object.hasOwn(value, "prototype") &&
      !Function.prototype.toString.call(value).includes("[native code]")
    )
      candidates.set(value, name);
  }
  for (const [raw, name] of candidates)
    Object.defineProperty(scope, name, {
      ...Object.getOwnPropertyDescriptor(scope, name),
      value: expose(raw as Interface, name, candidates),
    });
  for (const type of orphans) {
    const parent = Reflect.getPrototypeOf(type);
    const exposedParent = parent == null ? undefined : exposed.get(parent);
    if (exposedParent == null) continue;
    Object.setPrototypeOf(type, exposedParent);
    orphans.delete(type);
  }
}
