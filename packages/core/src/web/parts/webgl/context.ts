import { sourcePixels } from "#web/image-source";
import type { GLNative } from "./native.ts";
import type { GLObject, ObjectKind } from "./objects.ts";
import { EXTENSIONS, SIGNATURES1, SIGNATURES2, WEBGL1, WEBGL2 } from "./idl.ts";
import {
  CLASSES,
  isPending,
  locations,
  makeObject,
  markPending,
  objects,
  TOKEN,
  WebGLActiveInfo,
  WebGLBuffer,
  WebGLFramebuffer,
  WebGLObject,
  WebGLProgram,
  WebGLQuery,
  WebGLRenderbuffer,
  WebGLSampler,
  WebGLShader,
  WebGLShaderPrecisionFormat,
  WebGLSync,
  WebGLTexture,
  WebGLTransformFeedback,
  WebGLUniformLocation,
  WebGLVertexArrayObject,
  WebGLVertexArrayObjectOES,
} from "./objects.ts";
import {
  bytesPerPixel,
  elementSize,
  flipRows,
  isViewMatching,
  packPixels,
  premultiply,
} from "./pixels.ts";

export type GLHost = GLNative & {
  create: (
    version: number,
    flags: number,
    width: number,
    height: number,
  ) => number;
  destroy: (ctx: number) => void;
  resize: (
    ctx: number,
    width: number,
    height: number,
    format: number,
  ) => number;
  resolve: (ctx: number) => number;
  clearDrawingBuffer: (ctx: number) => void;
  read: (
    ctx: number,
    out: ArrayBuffer,
    offset: number,
    length: number,
  ) => boolean;
  present?: (ctx: number, canvas: number) => boolean;
  getString: (
    ctx: number,
    name: number,
    index: number,
  ) => string | null | undefined;
  shaderSource: (ctx: number, shader: number, source: string) => void;
  getBufferSubData: (
    ctx: number,
    target: number,
    source: number,
    out: ArrayBuffer,
    offset: number,
    length: number,
  ) => boolean;
};

export type GLTarget = {
  canvas: object;
  width: () => number;
  height: () => number;
  fire: (type: "webglcontextlost" | "webglcontextrestored") => boolean;
  publish: (
    pixels: Uint8ClampedArray<ArrayBuffer>,
    width: number,
    height: number,
  ) => void;
  presented: (isDirect: boolean) => void;
  changed: () => void;
};

type Attributes = {
  alpha: boolean;
  depth: boolean;
  stencil: boolean;
  antialias: boolean;
  premultipliedAlpha: boolean;
  preserveDrawingBuffer: boolean;
  powerPreference: string;
  failIfMajorPerformanceCaveat: boolean;
  desynchronized: boolean;
  xrCompatible: boolean;
};

type Binding = object | null;

type State = {
  self: object;
  host: GLHost;
  version: 1 | 2;
  iface: string;
  ctx: number;
  target: GLTarget;
  attributes: Attributes;
  fbo: number;
  width: number;
  height: number;
  isLost: boolean;
  isRestorable: boolean;
  reportLost: boolean;
  errors: Array<number>;
  scratch: ArrayBuffer;
  array: Binding;
  framebuffer: Binding;
  readFramebuffer: Binding;
  renderbuffer: Binding;
  program: Binding;
  unit: number;
  textures: Array<Map<number, Binding>>;
  samplers: Array<Binding>;
  buffers: Map<number, Binding>;
  indexed: Map<number, Array<Binding>>;
  transformFeedback: Binding;
  vertexArray: Binding;
  elements: WeakMap<object, Binding>;
  defaultElements: Binding;
  queries: Map<number, Binding>;
  textureNames: Map<number, object>;
  flipY: boolean;
  premultiply: boolean;
  colorspace: number;
  depthTest: boolean;
  stencilTest: boolean;
  drawBuffer: number;
  format: number;
  readBuffer: number;
  extensions: Map<string, object>;
  supported: Array<string> | null;
  changed: boolean;
  isComposited: boolean;
  isStale: boolean;
  token: object;
  elementBinding: () => Binding;
  setElementBinding: (value: Binding) => void;
};

type Impl = (state: State, args: Array<unknown>) => unknown;

const states = new WeakMap<object, State>();
const hosts: { current: GLHost | null } = { current: null };

export function setHost(host: GLHost): void {
  hosts.current = host;
}

const C = {
  ...WEBGL1,
  ...WEBGL2,
  EXTENSIONS: 0x1f_03,
  INFO_LOG_LENGTH: 0x8b_84,
  NUM_COMPRESSED_TEXTURE_FORMATS: 0x86_a2,
  NUM_SAMPLE_COUNTS: 0x93_80,
};
const UNPACK_FLIP_Y_WEBGL = 0x92_40;
const UNPACK_PREMULTIPLY_ALPHA_WEBGL = 0x92_41;
const CONTEXT_LOST_WEBGL = 0x92_42;
const UNPACK_COLORSPACE_CONVERSION_WEBGL = 0x92_43;
const BROWSER_DEFAULT_WEBGL = 0x92_44;
const UNMASKED_VENDOR_WEBGL = 0x92_45;
const UNMASKED_RENDERER_WEBGL = 0x92_46;
const REQUESTABLE_EXTENSIONS = 0x93_a8;
const COMPLETION_STATUS = 0x91_b1;
const VERTEX_ARRAY_BINDING_OES = 0x85_b5;
const MAX_DRAW_BUFFERS = 0x88_24;
const MAX_COLOR_ATTACHMENTS = 0x8c_df;
const DRAW_BUFFER0 = 0x88_25;
const BACK = 0x04_05;
const NONE = 0;
const FLAG_ALPHA = 1;
const FLAG_DEPTH = 2;
const FLAG_STENCIL = 4;
const FLAG_ANTIALIAS = 8;
const FLAG_PRESERVE = 16;

function stateOf(self: unknown): State {
  const found =
    typeof self === "object" && self !== null ? states.get(self) : undefined;
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

function synthesize(s: State, error: number): void {
  if (!s.errors.includes(error)) s.errors.push(error);
}

function absorb(s: State): void {
  const error = s.host.getError(s.ctx);
  if (error !== C.NO_ERROR) synthesize(s, error);
}

function bytes(view: ArrayBufferView): [ArrayBuffer, number, number] {
  return [view.buffer as ArrayBuffer, view.byteOffset, view.byteLength];
}

function i32(s: State): Int32Array {
  return new Int32Array(s.scratch);
}

type Fill = (buffer: ArrayBuffer, offset: number, length: number) => void;

function scratchInt(s: State, call: Fill): number {
  const view = new Int32Array(s.scratch, 0, 1);
  view[0] = 0;
  call(s.scratch, 0, 4);
  return view[0];
}

function scratchFloat(s: State, call: Fill): number {
  const view = new Float32Array(s.scratch, 0, 1);
  view[0] = 0;
  call(s.scratch, 0, 4);
  return view[0];
}

const utf8 = new TextDecoder();

function decode(buffer: ArrayBuffer, offset: number, length: number): string {
  return utf8.decode(new Uint8Array(buffer, offset, length));
}

function nameOf(s: State, value: unknown, kind?: ObjectKind): number | null {
  if (value == null) return 0;
  if (typeof value !== "object") return null;
  const entry = objects.get(value);
  if (entry == null) return null;
  if (entry.owner !== s.token) {
    synthesize(s, C.INVALID_OPERATION);
    return null;
  }
  if (kind != null && entry.kind !== kind) {
    synthesize(s, C.INVALID_OPERATION);
    return null;
  }
  if (entry.isDeleted) {
    synthesize(s, C.INVALID_VALUE);
    return null;
  }
  return entry.name;
}

function entryOf(value: unknown): GLObject | undefined {
  return typeof value === "object" && value !== null
    ? objects.get(value)
    : undefined;
}

function checkBindable(s: State, value: unknown): GLObject | null | false {
  if (value == null) return null;
  const entry = entryOf(value);
  if (entry == null) return false;
  if (entry.owner !== s.token || entry.isDeleted) {
    synthesize(s, C.INVALID_OPERATION);
    return false;
  }
  return entry;
}

const DRAWS = new Set([
  "clear",
  "drawArrays",
  "drawElements",
  "drawArraysInstanced",
  "drawElementsInstanced",
  "drawRangeElements",
  "clearBufferfv",
  "clearBufferiv",
  "clearBufferuiv",
  "clearBufferfi",
  "blitFramebuffer",
]);

function drew(s: State): void {
  if (s.framebuffer != null) return;
  s.changed = true;
  s.isComposited = false;
  s.target.changed();
}

function locationOf(s: State, value: unknown): number | null {
  if (value == null || !(value instanceof WebGLUniformLocation)) return null;
  const found = locations.get(value);
  if (found == null) return null;
  const program = entryOf(found.program);
  if (program?.linkCount !== found.linkCount || found.program !== s.program) {
    synthesize(s, C.INVALID_OPERATION);
    return null;
  }
  return found.location;
}

function genName(
  s: State,
  gen: (
    ctx: number,
    n: number,
    buffer: ArrayBuffer,
    offset: number,
    length: number,
  ) => void,
): number {
  return scratchInt(s, (buffer, offset, length) => {
    gen(s.ctx, 1, buffer, offset, length);
  });
}

function deleteName(
  s: State,
  remove: (
    ctx: number,
    n: number,
    buffer: ArrayBuffer,
    offset: number,
    length: number,
  ) => void,
  name: number,
): void {
  const view = i32(s);
  view[0] = name;
  remove(s.ctx, 1, s.scratch, 0, 4);
}

const CREATORS: Record<
  string,
  [
    new (token?: symbol) => WebGLObject,
    ObjectKind,
    (s: State, args: Array<unknown>) => number,
  ]
> = {
  createBuffer: [WebGLBuffer, "buffer", (s) => genName(s, s.host.genBuffers)],
  createFramebuffer: [
    WebGLFramebuffer,
    "framebuffer",
    (s) => genName(s, s.host.genFramebuffers),
  ],
  createRenderbuffer: [
    WebGLRenderbuffer,
    "renderbuffer",
    (s) => genName(s, s.host.genRenderbuffers),
  ],
  createTexture: [
    WebGLTexture,
    "texture",
    (s) => genName(s, s.host.genTextures),
  ],
  createProgram: [WebGLProgram, "program", (s) => s.host.createProgram(s.ctx)],
  createShader: [
    WebGLShader,
    "shader",
    (s, args) => s.host.createShader(s.ctx, Number(args[0])),
  ],
  createQuery: [WebGLQuery, "query", (s) => genName(s, s.host.genQueries)],
  createSampler: [
    WebGLSampler,
    "sampler",
    (s) => genName(s, s.host.genSamplers),
  ],
  createTransformFeedback: [
    WebGLTransformFeedback,
    "transformFeedback",
    (s) => genName(s, s.host.genTransformFeedbacks),
  ],
  createVertexArray: [
    WebGLVertexArrayObject,
    "vertexArray",
    (s) => genName(s, s.host.genVertexArrays),
  ],
};

function create(
  s: State,
  method: string,
  args: Array<unknown>,
): WebGLObject | null {
  const creator = CREATORS[method];
  if (creator == null) return null;
  const [type, kind, make] = creator;
  const name = make(s, args);
  if (name === 0) return null;
  const made = makeObject(type, s.token, kind, name);
  const entry = objects.get(made);
  if (entry != null && kind === "shader") entry.shaderType = Number(args[0]);
  if (kind === "texture") s.textureNames.set(name, made);
  return made;
}

function unbindEverywhere(s: State, value: object): void {
  if (s.array === value) s.array = null;
  if (s.renderbuffer === value) s.renderbuffer = null;
  if (s.framebuffer === value) {
    s.framebuffer = null;
    s.host.bindFramebuffer(
      s.ctx,
      s.version === 2 ? C.DRAW_FRAMEBUFFER : C.FRAMEBUFFER,
      s.fbo,
    );
    applyTests(s);
  }
  if (s.readFramebuffer === value) {
    s.readFramebuffer = null;
    if (s.version === 2)
      s.host.bindFramebuffer(s.ctx, C.READ_FRAMEBUFFER, s.fbo);
  }
  if (s.transformFeedback === value) s.transformFeedback = null;
  if (s.vertexArray === value) {
    s.vertexArray = null;
    s.host.bindVertexArray(s.ctx, 0);
  }
  if (s.elementBinding() === value) s.setElementBinding(null);
  for (const units of s.textures)
    for (const [target, bound] of units)
      if (bound === value) units.set(target, null);
  for (const [index, bound] of s.samplers.entries())
    if (bound === value) s.samplers[index] = null;
  for (const [target, bound] of s.buffers)
    if (bound === value) s.buffers.set(target, null);
  for (const list of [
    ...s.indexed.values(),
    indexedList(s, C.TRANSFORM_FEEDBACK_BUFFER),
  ])
    for (const [index, bound] of list.entries())
      if (bound === value) list[index] = null;
  for (const [target, bound] of s.queries)
    if (bound === value) s.queries.set(target, null);
}

function remove(s: State, value: unknown, kind: ObjectKind): void {
  if (value == null) return;
  const entry = entryOf(value);
  if (entry == null || typeof value !== "object") return;
  if (entry.owner !== s.token) {
    synthesize(s, C.INVALID_OPERATION);
    return;
  }
  if (entry.kind !== kind || entry.isDeleted) return;
  if (
    kind === "transformFeedback" &&
    s.transformFeedback === value &&
    isTrue(s, C.TRANSFORM_FEEDBACK_ACTIVE)
  ) {
    synthesize(s, C.INVALID_OPERATION);
    return;
  }
  entry.isDeleted = true;
  const { host, ctx } = s;
  const { name } = entry;
  switch (kind) {
    case "buffer": {
      deleteName(s, host.deleteBuffers, name);
      break;
    }
    case "framebuffer": {
      deleteName(s, host.deleteFramebuffers, name);
      break;
    }
    case "renderbuffer": {
      deleteName(s, host.deleteRenderbuffers, name);
      break;
    }
    case "texture": {
      deleteName(s, host.deleteTextures, name);
      s.textureNames.delete(name);

      break;
    }
    case "query": {
      for (const [target, active] of s.queries)
        if (active === value) host.endQuery(ctx, target);
      deleteName(s, host.deleteQueries, name);
      break;
    }
    case "sampler": {
      deleteName(s, host.deleteSamplers, name);
      break;
    }
    case "transformFeedback": {
      deleteName(s, host.deleteTransformFeedbacks, name);
      break;
    }
    case "vertexArray": {
      deleteName(s, host.deleteVertexArrays, name);
      break;
    }
    case "program": {
      host.deleteProgram(ctx, name);
      break;
    }
    case "shader": {
      host.deleteShader(ctx, name);
      break;
    }
    case "sync": {
      host.deleteSync(ctx, name);
      break;
    }
    // No default
  }
  if (kind !== "program" && kind !== "shader") unbindEverywhere(s, value);
}

function isLive(s: State, value: unknown, kind: ObjectKind): boolean {
  const entry = entryOf(value);
  if (entry?.owner !== s.token || entry.kind !== kind || entry.isDeleted)
    return false;
  return isHostObject(s, kind, entry.name);
}

function isHostObject(s: State, kind: ObjectKind, name: number): boolean {
  const { host, ctx } = s;
  switch (kind) {
    case "buffer": {
      return host.isBuffer(ctx, name);
    }
    case "framebuffer": {
      return host.isFramebuffer(ctx, name);
    }
    case "renderbuffer": {
      return host.isRenderbuffer(ctx, name);
    }
    case "texture": {
      return host.isTexture(ctx, name);
    }
    case "program": {
      return host.isProgram(ctx, name);
    }
    case "shader": {
      return host.isShader(ctx, name);
    }
    case "query": {
      return host.isQuery(ctx, name);
    }
    case "sampler": {
      return host.isSampler(ctx, name);
    }
    case "sync": {
      return host.isSync(ctx, name);
    }
    case "transformFeedback": {
      return host.isTransformFeedback(ctx, name);
    }
    case "vertexArray": {
      return host.isVertexArray(ctx, name);
    }
  }
  return false;
}

function applyTests(s: State): void {
  const isDefault = s.framebuffer == null;
  const isDepth = s.depthTest && (!isDefault || s.attributes.depth);
  const isStencil = s.stencilTest && (!isDefault || s.attributes.stencil);
  if (isDepth) s.host.enable(s.ctx, C.DEPTH_TEST);
  else s.host.disable(s.ctx, C.DEPTH_TEST);
  if (isStencil) s.host.enable(s.ctx, C.STENCIL_TEST);
  else s.host.disable(s.ctx, C.STENCIL_TEST);
}

function withResolvedRead<T>(s: State, run: () => T): T {
  const isDefault =
    (s.version === 2 ? s.readFramebuffer : s.framebuffer) == null;
  if (!isDefault) return run();
  const resolved = s.host.resolve(s.ctx);
  if (resolved === s.fbo) return run();
  const target = s.version === 2 ? C.READ_FRAMEBUFFER : C.FRAMEBUFFER;
  s.host.bindFramebuffer(s.ctx, target, resolved);
  try {
    return run();
  } finally {
    s.host.bindFramebuffer(s.ctx, target, s.fbo);
  }
}

function isIterable(value: unknown): value is Iterable<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    Reflect.has(value, Symbol.iterator)
  );
}

function listOf(
  value: unknown,
  type: "f" | "i" | "u",
  method: string,
  s: State,
  index: number,
): ArrayBufferView | null {
  const List =
    type === "f" ? Float32Array : type === "i" ? Int32Array : Uint32Array;
  if (value instanceof List) return value;
  if (isIterable(value)) return new List(Array.from(value, Number));
  throw new TypeError(
    `Failed to execute '${method}' on '${s.iface}': parameter ${index + 1} is not of type '${type === "f" ? "Float32List" : type === "i" ? "Int32List" : "Uint32List"}'.`,
  );
}

function sliceList(
  s: State,
  view: ArrayBufferView,
  offset: unknown,
  length: unknown,
): ArrayBufferView | null {
  const size = elementSize(view);
  const total = view.byteLength / size;
  const start = offset === undefined ? 0 : Number(offset) >>> 0;
  const count =
    length === undefined || Number(length) === 0
      ? total - start
      : Number(length) >>> 0;
  if (start > total || start + count > total) {
    synthesize(s, C.INVALID_VALUE);
    return null;
  }
  return new Uint8Array(
    view.buffer,
    view.byteOffset + start * size,
    count * size,
  );
}

function uniformVector(
  name: string,
  components: number,
  type: "f" | "i" | "u",
): Impl {
  return (s, args) => {
    const [location, data, offset, length] = args;
    const list = listOf(data, type, name, s, 1);
    if (list == null || location == null) return;
    const where = locationOf(s, location);
    if (where == null) return;
    const slice = sliceList(s, list, offset, length);
    if (slice == null) return;
    const count = slice.byteLength / 4;
    if (count === 0 || count % components !== 0) {
      synthesize(s, C.INVALID_VALUE);
      return;
    }
    const fn: unknown = Reflect.get(s.host, name);
    if (typeof fn === "function")
      Reflect.apply(fn, s.host, [
        s.ctx,
        where,
        count / components,
        ...bytes(slice),
      ]);
  };
}

function uniformMatrix(name: string, components: number): Impl {
  return (s, args) => {
    const [location, transpose, data, offset, length] = args;
    const list = listOf(data, "f", name, s, 2);
    if (list == null || location == null) return;
    const where = locationOf(s, location);
    if (where == null) return;
    if (transpose === true && s.version === 1) {
      synthesize(s, C.INVALID_VALUE);
      return;
    }
    const slice = sliceList(s, list, offset, length);
    if (slice == null) return;
    const count = slice.byteLength / 4;
    if (count === 0 || count % components !== 0) {
      synthesize(s, C.INVALID_VALUE);
      return;
    }
    const fn: unknown = Reflect.get(s.host, name);
    if (typeof fn === "function")
      Reflect.apply(fn, s.host, [
        s.ctx,
        where,
        count / components,
        Boolean(transpose),
        ...bytes(slice),
      ]);
  };
}

function vertexVector(
  name: string,
  components: number,
  type: "f" | "i" | "u",
): Impl {
  return (s, args) => {
    const [index, data] = args;
    const list = listOf(data, type, name, s, 1);
    if (list == null) return;
    if (list.byteLength < components * 4) {
      synthesize(s, C.INVALID_VALUE);
      return;
    }
    const fn: unknown = Reflect.get(s.host, name);
    if (typeof fn === "function")
      Reflect.apply(fn, s.host, [
        s.ctx,
        index,
        list.buffer,
        list.byteOffset,
        components * 4,
      ]);
    setAttribType(s, Number(index), type);
  };
}

function isBufferTarget(s: State, target: number): boolean {
  if (target === C.ARRAY_BUFFER || target === C.ELEMENT_ARRAY_BUFFER)
    return true;
  if (s.version === 1) return false;
  return [
    C.COPY_READ_BUFFER,
    C.COPY_WRITE_BUFFER,
    C.PIXEL_PACK_BUFFER,
    C.PIXEL_UNPACK_BUFFER,
    C.TRANSFORM_FEEDBACK_BUFFER,
    C.UNIFORM_BUFFER,
  ].includes(target);
}

function boundBuffer(s: State, target: number): Binding {
  if (target === C.ARRAY_BUFFER) return s.array;
  if (target === C.ELEMENT_ARRAY_BUFFER) return s.elementBinding();
  return s.buffers.get(target) ?? null;
}

function uploadSource(
  s: State,
  method: string,
  value: unknown,
  format: number,
  type: number,
  upload: (width: number, height: number, data: ArrayBufferView) => void,
): void {
  const source = sourcePixels(
    value,
    `Failed to execute '${method}' on '${s.iface}': `,
  );
  if (source == null) return;
  const { pixels, width, height } = source;
  if (s.premultiply) premultiply(pixels);
  let rgba = pixels;
  if (s.flipY && height > 0) {
    const flipped = flipRows(
      new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength),
      width * 4,
      width * 4,
      height,
    );
    rgba = new Uint8ClampedArray(
      flipped.buffer,
      flipped.byteOffset,
      flipped.byteLength,
    );
  }
  const packed = packPixels(rgba, width * height, format, type);
  if (packed == null) {
    synthesize(s, C.INVALID_OPERATION);
    return;
  }
  const saved = resetUnpack(s);
  try {
    upload(width, height, packed);
  } finally {
    restoreUnpack(s, saved);
  }
}

const UNPACK_PARAMS = [
  C.UNPACK_ALIGNMENT,
  C.UNPACK_ROW_LENGTH,
  C.UNPACK_IMAGE_HEIGHT,
  C.UNPACK_SKIP_PIXELS,
  C.UNPACK_SKIP_ROWS,
  C.UNPACK_SKIP_IMAGES,
];

function resetUnpack(s: State): Array<number> {
  const params = s.version === 2 ? UNPACK_PARAMS : [C.UNPACK_ALIGNMENT];
  const saved = params.map((pname) =>
    scratchInt(s, (buffer, offset, length) => {
      s.host.getIntegerv(s.ctx, pname, buffer, offset, length);
    }),
  );
  for (const pname of params)
    s.host.pixelStorei(s.ctx, pname, pname === C.UNPACK_ALIGNMENT ? 1 : 0);
  if (s.version === 2) s.host.bindBuffer(s.ctx, C.PIXEL_UNPACK_BUFFER, 0);
  return saved;
}

function restoreUnpack(s: State, saved: Array<number>): void {
  const params = s.version === 2 ? UNPACK_PARAMS : [C.UNPACK_ALIGNMENT];
  for (const [index, pname] of params.entries())
    s.host.pixelStorei(s.ctx, pname, saved[index] ?? 0);
  if (s.version === 2)
    s.host.bindBuffer(
      s.ctx,
      C.PIXEL_UNPACK_BUFFER,
      nameOf(s, s.buffers.get(C.PIXEL_UNPACK_BUFFER) ?? null) ?? 0,
    );
}

function flipView(
  s: State,
  view: ArrayBufferView,
  width: number,
  height: number,
  depth: number,
  format: number,
  type: number,
): ArrayBufferView {
  if (!s.flipY || height <= 1) return view;
  const alignment = scratchInt(s, (buffer, offset, length) => {
    s.host.getIntegerv(s.ctx, C.UNPACK_ALIGNMENT, buffer, offset, length);
  });
  const rowBytes = width * bytesPerPixel(format, type);
  const stride = Math.ceil(rowBytes / alignment) * alignment;
  const source = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  const out = new Uint8Array(source.length);
  out.set(source);
  const image = stride * height;
  for (let layer = 0; layer < Math.max(depth, 1); layer++) {
    const start = layer * image;
    if (start + image > source.length) break;
    out.set(
      flipRows(source.subarray(start, start + image), rowBytes, stride, height),
      start,
    );
  }
  return out;
}

function pixelsView(
  s: State,
  method: string,
  value: unknown,
  type: number,
  offset: unknown,
): ArrayBufferView | null | false {
  if (value == null) return null;
  if (!ArrayBuffer.isView(value))
    throw new TypeError(
      `Failed to execute '${method}' on '${s.iface}': parameter is not of type 'ArrayBufferView'.`,
    );
  if (!isViewMatching(value, type)) {
    synthesize(s, C.INVALID_OPERATION);
    return false;
  }
  const start = (Number(offset ?? 0) >>> 0) * elementSize(value);
  if (start > value.byteLength) {
    synthesize(
      s,
      method === "readPixels" ? C.INVALID_VALUE : C.INVALID_OPERATION,
    );
    return false;
  }
  return new Uint8Array(
    value.buffer,
    value.byteOffset + start,
    value.byteLength - start,
  );
}

function isTexImageSource(value: unknown): boolean {
  return (
    typeof value === "object" && value !== null && !ArrayBuffer.isView(value)
  );
}

const FLOAT_RGB = new WeakSet<State>();

function floatInternalFormat(s: State, internal: number, type: number): number {
  if (type !== C.FLOAT || !s.extensions.has("WEBGL_color_buffer_float"))
    return internal;
  if (internal === C.RGBA) return 0x88_14;
  if (internal === C.RGB && FLOAT_RGB.has(s)) return 0x88_15;
  return internal;
}

function texImage2D(s: State, args: Array<unknown>, isSub: boolean): void {
  const method = isSub ? "texSubImage2D" : "texImage2D";
  const n = (index: number): number => Number(args[index]);
  const target = n(0) >>> 0;
  const level = n(1) | 0;
  const call = (
    width: number,
    height: number,
    format: number,
    type: number,
    buffer: ArrayBuffer | null,
    offset: number,
    length: number,
  ): void => {
    if (isSub)
      s.host.texSubImage2D(
        s.ctx,
        target,
        level,
        n(2) | 0,
        n(3) | 0,
        width,
        height,
        format,
        type,
        buffer,
        offset,
        length,
      );
    else
      s.host.texImage2D(
        s.ctx,
        target,
        level,
        floatInternalFormat(s, n(2) | 0, type),
        width,
        height,
        n(5) | 0,
        format,
        type,
        buffer,
        offset,
        length,
      );
  };
  const isShortForm = isSub ? args.length === 7 : args.length === 6;
  if (isShortForm) {
    const format = n(isSub ? 4 : 3) >>> 0;
    const type = n(isSub ? 5 : 4) >>> 0;
    uploadSource(
      s,
      method,
      args[isSub ? 6 : 5],
      format,
      type,
      (width, height, data) => {
        call(width, height, format, type, ...bytes(data));
      },
    );
    return;
  }
  const width = n(isSub ? 4 : 3) | 0;
  const height = n(isSub ? 5 : 4) | 0;
  const format = n(6) >>> 0;
  const type = n(7) >>> 0;
  const source = args[8];
  if (typeof source === "number" && s.version === 2) {
    if (s.buffers.get(C.PIXEL_UNPACK_BUFFER) == null) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    call(width, height, format, type, null, source, 0);
    return;
  }
  if (s.version === 2 && s.buffers.get(C.PIXEL_UNPACK_BUFFER) != null) {
    synthesize(s, C.INVALID_OPERATION);
    return;
  }
  if (isTexImageSource(source)) {
    uploadSource(s, method, source, format, type, (_width, _height, data) => {
      call(width, height, format, type, ...bytes(data));
    });
    return;
  }
  const view = pixelsView(s, method, source, type, args[9]);
  if (view === false) return;
  if (view == null) {
    if (isSub) {
      throw new TypeError(
        `Failed to execute 'texSubImage2D' on '${s.iface}': parameter 9 is not of type 'ArrayBufferView'.`,
      );
    }
    call(width, height, format, type, null, 0, 0);
    return;
  }
  const flipped = flipView(s, view, width, height, 1, format, type);
  call(width, height, format, type, ...bytes(flipped));
}

function texImage3D(s: State, args: Array<unknown>, isSub: boolean): void {
  const method = isSub ? "texSubImage3D" : "texImage3D";
  const n = (index: number): number => Number(args[index]);
  const width = n(isSub ? 5 : 3) | 0;
  const height = n(isSub ? 6 : 4) | 0;
  const depth = n(isSub ? 7 : 5) | 0;
  const format = n(isSub ? 8 : 7) >>> 0;
  const type = n(isSub ? 9 : 8) >>> 0;
  const source = args[isSub ? 10 : 9];
  const call = (
    buffer: ArrayBuffer | null,
    offset: number,
    length: number,
  ): void => {
    if (isSub)
      s.host.texSubImage3D(
        s.ctx,
        n(0) >>> 0,
        n(1) | 0,
        n(2) | 0,
        n(3) | 0,
        n(4) | 0,
        width,
        height,
        depth,
        format,
        type,
        buffer,
        offset,
        length,
      );
    else
      s.host.texImage3D(
        s.ctx,
        n(0) >>> 0,
        n(1) | 0,
        n(2) | 0,
        width,
        height,
        depth,
        n(6) | 0,
        format,
        type,
        buffer,
        offset,
        length,
      );
  };
  if (typeof source === "number") {
    if (s.buffers.get(C.PIXEL_UNPACK_BUFFER) == null) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    call(null, source, 0);
    return;
  }
  if (s.buffers.get(C.PIXEL_UNPACK_BUFFER) != null) {
    synthesize(s, C.INVALID_OPERATION);
    return;
  }
  if (isTexImageSource(source)) {
    if (s.flipY || s.premultiply) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    uploadSource(s, method, source, format, type, (_w, _h, data) => {
      call(...bytes(data));
    });
    return;
  }
  const view = pixelsView(s, method, source, type, args[isSub ? 11 : 10]);
  if (view === false) return;
  if (view != null && (s.flipY || s.premultiply)) {
    synthesize(s, C.INVALID_OPERATION);
    return;
  }
  if (view == null) call(null, 0, 0);
  else call(...bytes(view));
}

function compressed(s: State, args: Array<unknown>, method: string): void {
  const counts: Record<string, number> = {
    compressedTexImage2D: 6,
    compressedTexSubImage2D: 7,
    compressedTexImage3D: 7,
    compressedTexSubImage3D: 9,
  };
  const head = counts[method] ?? 6;
  const scalars = args.slice(0, head).map((value) => Number(value) | 0);
  const data = args[head];
  const fn: unknown = Reflect.get(s.host, method);
  if (typeof fn !== "function") return;
  if (typeof data === "number") {
    const size = Number(args[head]) | 0;
    Reflect.apply(fn, s.host, [
      s.ctx,
      ...scalars,
      size,
      null,
      Number(args[head + 1] ?? 0),
      0,
    ]);
    return;
  }
  if (!ArrayBuffer.isView(data))
    throw new TypeError(
      `Failed to execute '${method}' on '${s.iface}': parameter ${head + 1} is not of type 'ArrayBufferView'.`,
    );
  const slice = sliceList(
    s,
    new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    args[head + 1],
    args[head + 2],
  );
  if (slice == null) return;
  Reflect.apply(fn, s.host, [
    s.ctx,
    ...scalars,
    slice.byteLength,
    ...bytes(slice),
  ]);
}

function readPixels(s: State, args: Array<unknown>): void {
  const n = (index: number): number => Number(args[index]);
  const [x, y, width, height] = [n(0) | 0, n(1) | 0, n(2) | 0, n(3) | 0];
  const format = n(4) >>> 0;
  const type = n(5) >>> 0;
  const destination = args[6];
  if (typeof destination === "number" && s.version === 2) {
    if (s.buffers.get(C.PIXEL_PACK_BUFFER) == null) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    if (destination < 0) {
      synthesize(s, C.INVALID_VALUE);
      return;
    }
    withResolvedRead(s, () => {
      s.host.readPixels(
        s.ctx,
        x,
        y,
        width,
        height,
        format,
        type,
        null,
        destination,
        0,
      );
    });
    return;
  }
  if (destination == null) {
    synthesize(s, C.INVALID_VALUE);
    return;
  }
  if (!ArrayBuffer.isView(destination))
    throw new TypeError(
      `Failed to execute 'readPixels' on '${s.iface}': parameter 7 is not of type 'ArrayBufferView'.`,
    );
  if (s.version === 2 && s.buffers.get(C.PIXEL_PACK_BUFFER) != null) {
    synthesize(s, C.INVALID_OPERATION);
    return;
  }
  const view = pixelsView(s, "readPixels", destination, type, args[7]);
  if (view === false || view == null) return;
  withResolvedRead(s, () => {
    s.host.readPixels(s.ctx, x, y, width, height, format, type, ...bytes(view));
  });
}

function isRawBuffer(value: unknown): value is ArrayBufferLike {
  return (
    value instanceof ArrayBuffer ||
    (typeof SharedArrayBuffer === "function" &&
      value instanceof SharedArrayBuffer)
  );
}

function bufferData(s: State, args: Array<unknown>, isSub: boolean): void {
  const target = Number(args[0]) >>> 0;
  const second = args[1];
  if (isSub) {
    const offset = Math.trunc(Number(second));
    const data = args[2];
    if (data == null)
      throw new TypeError(
        `Failed to execute 'bufferSubData' on '${s.iface}': parameter 3 is not of type 'ArrayBuffer'.`,
      );
    const view = ArrayBuffer.isView(data)
      ? data
      : isRawBuffer(data)
        ? new Uint8Array(data)
        : null;
    if (view == null)
      throw new TypeError(
        `Failed to execute 'bufferSubData' on '${s.iface}': parameter 3 is not of type 'ArrayBuffer'.`,
      );
    const slice = args.length > 3 ? sliceList(s, view, args[3], args[4]) : view;
    if (slice == null) return;
    if (offset < 0) {
      synthesize(s, C.INVALID_VALUE);
      return;
    }
    s.host.bufferSubData(
      s.ctx,
      target,
      offset,
      slice.byteLength,
      ...bytes(slice),
    );
    return;
  }
  const usage = Number(args[2]) >>> 0;
  if (typeof second === "number") {
    const size = Math.trunc(second);
    if (size < 0) {
      synthesize(s, C.INVALID_VALUE);
      return;
    }
    s.host.bufferData(s.ctx, target, size, null, 0, 0, usage);
    return;
  }
  if (second == null) {
    synthesize(s, C.INVALID_VALUE);
    return;
  }
  const view = ArrayBuffer.isView(second)
    ? second
    : isRawBuffer(second)
      ? new Uint8Array(second)
      : null;
  if (view == null) {
    const size = Math.trunc(Number(second));
    s.host.bufferData(
      s.ctx,
      target,
      Number.isFinite(size) ? size : 0,
      null,
      0,
      0,
      usage,
    );
    return;
  }
  const slice = args.length > 3 ? sliceList(s, view, args[3], args[4]) : view;
  if (slice == null) return;
  s.host.bufferData(s.ctx, target, slice.byteLength, ...bytes(slice), usage);
}

const BOOLEANS = new Set([
  C.BLEND,
  C.CULL_FACE,
  C.DEPTH_WRITEMASK,
  C.DITHER,
  C.POLYGON_OFFSET_FILL,
  C.SAMPLE_ALPHA_TO_COVERAGE,
  C.SAMPLE_COVERAGE,
  C.SAMPLE_COVERAGE_INVERT,
  C.SCISSOR_TEST,
]);
const BOOLEANS2 = new Set([
  C.RASTERIZER_DISCARD,
  C.TRANSFORM_FEEDBACK_ACTIVE,
  C.TRANSFORM_FEEDBACK_PAUSED,
]);
const FLOATS = new Set([
  C.DEPTH_CLEAR_VALUE,
  C.LINE_WIDTH,
  C.POLYGON_OFFSET_FACTOR,
  C.POLYGON_OFFSET_UNITS,
  C.SAMPLE_COVERAGE_VALUE,
]);
const FLOAT_ARRAYS = new Map<number, number>([
  [C.ALIASED_LINE_WIDTH_RANGE, 2],
  [C.ALIASED_POINT_SIZE_RANGE, 2],
  [C.DEPTH_RANGE, 2],
  [C.BLEND_COLOR, 4],
  [C.COLOR_CLEAR_VALUE, 4],
]);
const INT_ARRAYS = new Map<number, number>([
  [C.MAX_VIEWPORT_DIMS, 2],
  [C.SCISSOR_BOX, 4],
  [C.VIEWPORT, 4],
]);
const INTEGERS = new Set([
  C.ACTIVE_TEXTURE,
  C.ALPHA_BITS,
  C.BLEND_DST_ALPHA,
  C.BLEND_DST_RGB,
  C.BLEND_EQUATION_ALPHA,
  C.BLEND_EQUATION_RGB,
  C.BLEND_SRC_ALPHA,
  C.BLEND_SRC_RGB,
  C.BLUE_BITS,
  C.CULL_FACE_MODE,
  C.DEPTH_BITS,
  C.DEPTH_FUNC,
  C.FRONT_FACE,
  C.GENERATE_MIPMAP_HINT,
  C.GREEN_BITS,
  C.IMPLEMENTATION_COLOR_READ_FORMAT,
  C.IMPLEMENTATION_COLOR_READ_TYPE,
  C.MAX_COMBINED_TEXTURE_IMAGE_UNITS,
  C.MAX_CUBE_MAP_TEXTURE_SIZE,
  C.MAX_FRAGMENT_UNIFORM_VECTORS,
  C.MAX_RENDERBUFFER_SIZE,
  C.MAX_TEXTURE_IMAGE_UNITS,
  C.MAX_TEXTURE_SIZE,
  C.MAX_VARYING_VECTORS,
  C.MAX_VERTEX_ATTRIBS,
  C.MAX_VERTEX_TEXTURE_IMAGE_UNITS,
  C.MAX_VERTEX_UNIFORM_VECTORS,
  C.PACK_ALIGNMENT,
  C.RED_BITS,
  C.SAMPLE_BUFFERS,
  C.SAMPLES,
  C.STENCIL_BACK_FAIL,
  C.STENCIL_BACK_FUNC,
  C.STENCIL_BACK_PASS_DEPTH_FAIL,
  C.STENCIL_BACK_PASS_DEPTH_PASS,
  C.STENCIL_BACK_REF,
  C.STENCIL_BACK_VALUE_MASK,
  C.STENCIL_BACK_WRITEMASK,
  C.STENCIL_BITS,
  C.STENCIL_CLEAR_VALUE,
  C.STENCIL_FAIL,
  C.STENCIL_FUNC,
  C.STENCIL_PASS_DEPTH_FAIL,
  C.STENCIL_PASS_DEPTH_PASS,
  C.STENCIL_REF,
  C.STENCIL_VALUE_MASK,
  C.STENCIL_WRITEMASK,
  C.SUBPIXEL_BITS,
  C.UNPACK_ALIGNMENT,
]);
const INTEGERS2 = new Set([
  C.FRAGMENT_SHADER_DERIVATIVE_HINT,
  C.MAX_3D_TEXTURE_SIZE,
  C.MAX_ARRAY_TEXTURE_LAYERS,
  C.MAX_COLOR_ATTACHMENTS,
  C.MAX_COMBINED_UNIFORM_BLOCKS,
  C.MAX_DRAW_BUFFERS,
  C.MAX_ELEMENTS_INDICES,
  C.MAX_ELEMENTS_VERTICES,
  C.MAX_FRAGMENT_INPUT_COMPONENTS,
  C.MAX_FRAGMENT_UNIFORM_BLOCKS,
  C.MAX_FRAGMENT_UNIFORM_COMPONENTS,
  C.MAX_PROGRAM_TEXEL_OFFSET,
  C.MAX_SAMPLES,
  C.MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS,
  C.MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS,
  C.MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS,
  C.MAX_UNIFORM_BUFFER_BINDINGS,
  C.MAX_VARYING_COMPONENTS,
  C.MAX_VERTEX_OUTPUT_COMPONENTS,
  C.MAX_VERTEX_UNIFORM_BLOCKS,
  C.MAX_VERTEX_UNIFORM_COMPONENTS,
  C.MIN_PROGRAM_TEXEL_OFFSET,
  C.PACK_ROW_LENGTH,
  C.PACK_SKIP_PIXELS,
  C.PACK_SKIP_ROWS,
  C.UNIFORM_BUFFER_OFFSET_ALIGNMENT,
  C.UNPACK_IMAGE_HEIGHT,
  C.UNPACK_ROW_LENGTH,
  C.UNPACK_SKIP_IMAGES,
  C.UNPACK_SKIP_PIXELS,
  C.UNPACK_SKIP_ROWS,
]);
const INT64S2 = new Set([
  C.MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS,
  C.MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS,
  C.MAX_ELEMENT_INDEX,
  C.MAX_SERVER_WAIT_TIMEOUT,
  C.MAX_UNIFORM_BLOCK_SIZE,
]);
const EXTENSION_PARAMS: Record<number, [string, "i" | "f" | "b"]> = {
  0x84_ff: ["EXT_texture_filter_anisotropic", "f"],
  0x8b_8b: ["OES_standard_derivatives", "i"],
  0x88_24: ["WEBGL_draw_buffers", "i"],
  0x8c_df: ["WEBGL_draw_buffers", "i"],
  0x93_5c: ["EXT_clip_control", "i"],
  0x93_5d: ["EXT_clip_control", "i"],
  0x86_4f: ["EXT_depth_clamp", "b"],
  0x8e_1b: ["EXT_polygon_offset_clamp", "f"],
  0x0b_40: ["WEBGL_polygon_mode", "i"],
  0x2a_02: ["WEBGL_polygon_mode", "b"],
  0x82_f9: ["WEBGL_clip_cull_distance", "i"],
  0x82_fa: ["WEBGL_clip_cull_distance", "i"],
  0x82_fb: ["WEBGL_clip_cull_distance", "i"],
  0x8e_4f: ["WEBGL_provoking_vertex", "i"],
  0x88_fc: ["WEBGL_blend_func_extended", "i"],
};

function getInteger(s: State, pname: number): number {
  return scratchInt(s, (buffer, offset, length) => {
    s.host.getIntegerv(s.ctx, pname, buffer, offset, length);
  });
}

function getParameter(s: State, pname: number): unknown {
  const { host, ctx } = s;
  const isDefault = s.framebuffer == null;
  switch (pname) {
    case C.VENDOR: {
      return "WebKit";
    }
    case C.RENDERER: {
      return "WebKit WebGL";
    }
    case C.VERSION: {
      const version = s.version === 2 ? "WebGL 2.0" : "WebGL 1.0";
      if (isSafari()) return version;
      return s.version === 2
        ? `${version} (OpenGL ES 3.0 Chromium)`
        : `${version} (OpenGL ES 2.0 Chromium)`;
    }
    case C.SHADING_LANGUAGE_VERSION: {
      const version =
        s.version === 2 ? "WebGL GLSL ES 3.00" : "WebGL GLSL ES 1.0";
      if (isSafari()) return version;
      return s.version === 2
        ? `${version} (OpenGL ES GLSL ES 3.0 Chromium)`
        : `${version} (OpenGL ES GLSL ES 1.0 Chromium)`;
    }
    case UNPACK_FLIP_Y_WEBGL: {
      return s.flipY;
    }
    case C.MAX_CLIENT_WAIT_TIMEOUT_WEBGL: {
      if (s.version === 2) return 0;
      break;
    }
    case UNPACK_PREMULTIPLY_ALPHA_WEBGL: {
      return s.premultiply;
    }
    case UNPACK_COLORSPACE_CONVERSION_WEBGL: {
      return s.colorspace;
    }
    case C.ARRAY_BUFFER_BINDING: {
      return s.array;
    }
    case C.ELEMENT_ARRAY_BUFFER_BINDING: {
      return s.elementBinding();
    }
    case C.CURRENT_PROGRAM: {
      return s.program;
    }
    case C.FRAMEBUFFER_BINDING: {
      return s.framebuffer;
    }
    case C.RENDERBUFFER_BINDING: {
      return s.renderbuffer;
    }
    case C.TEXTURE_BINDING_2D: {
      return s.textures[s.unit]?.get(C.TEXTURE_2D) ?? null;
    }
    case C.TEXTURE_BINDING_CUBE_MAP: {
      return s.textures[s.unit]?.get(C.TEXTURE_CUBE_MAP) ?? null;
    }
    case C.COLOR_WRITEMASK: {
      const view = new Uint8Array(s.scratch, 0, 4);
      host.getBooleanv(ctx, pname, s.scratch, 0, 4);
      return Array.from(view, Boolean);
    }
    case C.COMPRESSED_TEXTURE_FORMATS: {
      const count = getInteger(s, C.NUM_COMPRESSED_TEXTURE_FORMATS);
      const out = new Uint32Array(count);
      if (count > 0)
        host.getIntegerv(ctx, pname, out.buffer, 0, out.byteLength);
      return out;
    }
    case C.DEPTH_TEST: {
      return s.depthTest;
    }
    case C.STENCIL_TEST: {
      return s.stencilTest;
    }
    case C.ALPHA_BITS: {
      return isDefault && !s.attributes.alpha ? 0 : getInteger(s, pname);
    }
    case C.DEPTH_BITS: {
      return isDefault && !s.attributes.depth ? 0 : getInteger(s, pname);
    }
    case C.STENCIL_BITS: {
      return isDefault && !s.attributes.stencil ? 0 : getInteger(s, pname);
    }
    case UNMASKED_VENDOR_WEBGL:
    case UNMASKED_RENDERER_WEBGL: {
      if (!s.extensions.has("WEBGL_debug_renderer_info")) break;
      return (
        host.getString(
          ctx,
          pname === UNMASKED_VENDOR_WEBGL ? C.VENDOR : C.RENDERER,
          -1,
        ) ?? ""
      );
    }
    case VERTEX_ARRAY_BINDING_OES: {
      if (!s.extensions.has("OES_vertex_array_object")) break;
      return s.vertexArray;
    }
  }
  if (s.version === 2) {
    switch (pname) {
      case C.COPY_READ_BUFFER_BINDING: {
        return s.buffers.get(C.COPY_READ_BUFFER) ?? null;
      }
      case C.COPY_WRITE_BUFFER_BINDING: {
        return s.buffers.get(C.COPY_WRITE_BUFFER) ?? null;
      }
      case C.PIXEL_PACK_BUFFER_BINDING: {
        return s.buffers.get(C.PIXEL_PACK_BUFFER) ?? null;
      }
      case C.PIXEL_UNPACK_BUFFER_BINDING: {
        return s.buffers.get(C.PIXEL_UNPACK_BUFFER) ?? null;
      }
      case C.TRANSFORM_FEEDBACK_BUFFER_BINDING: {
        return s.buffers.get(C.TRANSFORM_FEEDBACK_BUFFER) ?? null;
      }
      case C.UNIFORM_BUFFER_BINDING: {
        return s.buffers.get(C.UNIFORM_BUFFER) ?? null;
      }
      case C.READ_FRAMEBUFFER_BINDING: {
        return s.readFramebuffer;
      }
      case C.SAMPLER_BINDING: {
        return s.samplers[s.unit] ?? null;
      }
      case C.TEXTURE_BINDING_2D_ARRAY: {
        return s.textures[s.unit]?.get(C.TEXTURE_2D_ARRAY) ?? null;
      }
      case C.TEXTURE_BINDING_3D: {
        return s.textures[s.unit]?.get(C.TEXTURE_3D) ?? null;
      }
      case C.TRANSFORM_FEEDBACK_BINDING: {
        return s.transformFeedback;
      }
      case C.VERTEX_ARRAY_BINDING: {
        return s.vertexArray;
      }
      case C.READ_BUFFER: {
        if (s.readFramebuffer == null) return s.readBuffer;
        return getInteger(s, pname);
      }
      case C.MAX_TEXTURE_LOD_BIAS: {
        return scratchFloat(s, (buffer, offset, length) => {
          host.getFloatv(ctx, pname, buffer, offset, length);
        });
      }
    }
    if (pname >= DRAW_BUFFER0 && pname < DRAW_BUFFER0 + 16) {
      if (pname - DRAW_BUFFER0 >= getInteger(s, MAX_DRAW_BUFFERS)) {
        synthesize(s, C.INVALID_ENUM);
        return null;
      }
      if (isDefault) return pname === DRAW_BUFFER0 ? s.drawBuffer : NONE;
      return getInteger(s, pname);
    }
    if (BOOLEANS2.has(pname))
      return pname === C.RASTERIZER_DISCARD
        ? host.isEnabled(ctx, pname)
        : isTrue(s, pname);
    if (INTEGERS2.has(pname)) return getInteger(s, pname);
    if (INT64S2.has(pname)) {
      const view = new BigInt64Array(s.scratch, 0, 1);
      host.getInteger64v(ctx, pname, s.scratch, 0, 8);
      return Number(view[0]);
    }
  }
  if (BOOLEANS.has(pname)) return isTrue(s, pname);
  if (FLOATS.has(pname))
    return scratchFloat(s, (buffer, offset, length) => {
      host.getFloatv(ctx, pname, buffer, offset, length);
    });
  const floats = FLOAT_ARRAYS.get(pname);
  if (floats != null) {
    const out = new Float32Array(floats);
    host.getFloatv(ctx, pname, out.buffer, 0, out.byteLength);
    return out;
  }
  const ints = INT_ARRAYS.get(pname);
  if (ints != null) {
    const out = new Int32Array(ints);
    host.getIntegerv(ctx, pname, out.buffer, 0, out.byteLength);
    return out;
  }
  if (INTEGERS.has(pname)) return getInteger(s, pname);
  const extension = EXTENSION_PARAMS[pname];
  if (extension != null && s.extensions.has(extension[0])) {
    if (pname === MAX_DRAW_BUFFERS || pname === MAX_COLOR_ATTACHMENTS)
      return getInteger(s, pname);
    if (extension[1] === "f")
      return scratchFloat(s, (buffer, offset, length) => {
        host.getFloatv(ctx, pname, buffer, offset, length);
      });
    if (extension[1] === "b") return isTrue(s, pname);
    return getInteger(s, pname);
  }
  if (
    s.version === 1 &&
    s.extensions.has("WEBGL_draw_buffers") &&
    pname >= DRAW_BUFFER0 &&
    pname < DRAW_BUFFER0 + 16
  ) {
    if (isDefault) return pname === DRAW_BUFFER0 ? s.drawBuffer : NONE;
    return getInteger(s, pname);
  }
  synthesize(s, C.INVALID_ENUM);
  return null;
}

function isTrue(s: State, pname: number): boolean {
  const view = new Uint8Array(s.scratch, 0, 4);
  view.fill(0);
  s.host.getBooleanv(s.ctx, pname, s.scratch, 0, 4);
  return view[0] !== 0;
}

function activeInfo(
  s: State,
  program: unknown,
  index: number,
  getter:
    | "getActiveAttrib"
    | "getActiveUniform"
    | "getTransformFeedbackVarying",
): WebGLActiveInfo | null {
  const name = nameOf(s, program, "program");
  if (name == null) return null;
  absorb(s);
  const header = new Int32Array(s.scratch, 0, 3);
  header.fill(0);
  const textLength = 1024;
  s.host[getter](
    s.ctx,
    name,
    index,
    textLength,
    s.scratch,
    0,
    4,
    s.scratch,
    4,
    4,
    s.scratch,
    8,
    4,
    s.scratch,
    16,
    textLength,
  );
  if (s.host.getError(s.ctx) !== C.NO_ERROR) {
    synthesize(s, C.INVALID_VALUE);
    return null;
  }
  const [length = 0, size = 0, type = 0] = header;
  return new WebGLActiveInfo(TOKEN, {
    size,
    type,
    name: decode(s.scratch, 16, length),
  });
}

function infoLog(
  s: State,
  kind: "program" | "shader",
  value: unknown,
): string | null {
  const name = nameOf(s, value, kind);
  if (name == null) return null;
  const lengthName = C.INFO_LOG_LENGTH;
  const size = scratchInt(s, (buffer, offset, length) => {
    if (kind === "program")
      s.host.getProgramiv(s.ctx, name, lengthName, buffer, offset, length);
    else s.host.getShaderiv(s.ctx, name, lengthName, buffer, offset, length);
  });
  if (size <= 1) return "";
  const out = new ArrayBuffer(size + 4);
  if (kind === "program")
    s.host.getProgramInfoLog(s.ctx, name, size, out, 0, 4, out, 4, size);
  else s.host.getShaderInfoLog(s.ctx, name, size, out, 0, 4, out, 4, size);
  const written = new Int32Array(out, 0, 1)[0] ?? 0;
  return decode(out, 4, written);
}

function getUniform(s: State, program: unknown, location: unknown): unknown {
  const name = nameOf(s, program, "program");
  if (name == null || !(location instanceof WebGLUniformLocation)) return null;
  const found = locations.get(location);
  const entry = entryOf(program);
  if (
    found == null ||
    entry?.linkCount !== found.linkCount ||
    found.program !== program
  ) {
    synthesize(s, C.INVALID_OPERATION);
    return null;
  }
  const count = scratchInt(s, (buffer, offset, length) => {
    s.host.getProgramiv(s.ctx, name, C.ACTIVE_UNIFORMS, buffer, offset, length);
  });
  for (let index = 0; index < count; index++) {
    const info = activeInfo(s, program, index, "getActiveUniform");
    if (info == null) continue;
    const base = info.name.replace(/\[0\]$/, "");
    for (let element = 0; element < info.size; element++) {
      const candidate =
        info.size > 1 || info.name.endsWith("]") ? `${base}[${element}]` : base;
      if (s.host.getUniformLocation(s.ctx, name, candidate) !== found.location)
        continue;
      return readUniform(s, name, found.location, info.type);
    }
  }
  synthesize(s, C.INVALID_OPERATION);
  return null;
}

const UNIFORM_TYPES: Record<number, [number, "f" | "i" | "u" | "b"]> = {
  [C.FLOAT]: [1, "f"],
  [C.FLOAT_VEC2]: [2, "f"],
  [C.FLOAT_VEC3]: [3, "f"],
  [C.FLOAT_VEC4]: [4, "f"],
  [C.INT]: [1, "i"],
  [C.INT_VEC2]: [2, "i"],
  [C.INT_VEC3]: [3, "i"],
  [C.INT_VEC4]: [4, "i"],
  [C.UNSIGNED_INT]: [1, "u"],
  [C.UNSIGNED_INT_VEC2]: [2, "u"],
  [C.UNSIGNED_INT_VEC3]: [3, "u"],
  [C.UNSIGNED_INT_VEC4]: [4, "u"],
  [C.BOOL]: [1, "b"],
  [C.BOOL_VEC2]: [2, "b"],
  [C.BOOL_VEC3]: [3, "b"],
  [C.BOOL_VEC4]: [4, "b"],
  [C.FLOAT_MAT2]: [4, "f"],
  [C.FLOAT_MAT3]: [9, "f"],
  [C.FLOAT_MAT4]: [16, "f"],
  [C.FLOAT_MAT2x3]: [6, "f"],
  [C.FLOAT_MAT2x4]: [8, "f"],
  [C.FLOAT_MAT3x2]: [6, "f"],
  [C.FLOAT_MAT3x4]: [12, "f"],
  [C.FLOAT_MAT4x2]: [8, "f"],
  [C.FLOAT_MAT4x3]: [12, "f"],
};

function readUniform(
  s: State,
  program: number,
  location: number,
  type: number,
): unknown {
  const [count, kind] = UNIFORM_TYPES[type] ?? [1, "i"];
  if (kind === "f") {
    const out = new Float32Array(count);
    s.host.getUniformfv(
      s.ctx,
      program,
      location,
      out.buffer,
      0,
      out.byteLength,
    );
    return count === 1 ? out[0] : out;
  }
  if (kind === "u") {
    const out = new Uint32Array(count);
    s.host.getUniformuiv(
      s.ctx,
      program,
      location,
      out.buffer,
      0,
      out.byteLength,
    );
    return count === 1 ? out[0] : out;
  }
  const out = new Int32Array(count);
  s.host.getUniformiv(s.ctx, program, location, out.buffer, 0, out.byteLength);
  if (kind === "b")
    return count === 1 ? out[0] !== 0 : Array.from(out, (value) => value !== 0);
  return count === 1 ? out[0] : out;
}

const attribBuffers = new WeakMap<object, Map<string, Binding>>();
const attribTypes = new WeakMap<object, Map<number, "f" | "i" | "u">>();
const attribNormalized = new WeakMap<object, Map<string, boolean>>();

function attribKey(s: State, index: number): string {
  const vao = s.vertexArray != null ? (entryOf(s.vertexArray)?.name ?? 0) : 0;
  return `${vao}:${index}`;
}

function getVertexAttrib(s: State, index: number, pname: number): unknown {
  const { host, ctx } = s;
  absorb(s);
  if (pname === C.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING) {
    const name = scratchInt(s, (buffer, offset, length) => {
      host.getVertexAttribiv(ctx, index, pname, buffer, offset, length);
    });
    if (host.getError(ctx) !== C.NO_ERROR) {
      synthesize(s, C.INVALID_VALUE);
      return null;
    }
    return name === 0
      ? null
      : (attribBuffers.get(s.self)?.get(attribKey(s, index)) ?? null);
  }
  if (pname === C.CURRENT_VERTEX_ATTRIB) {
    const out = new Float32Array(4);
    host.getVertexAttribfv(ctx, index, pname, out.buffer, 0, 16);
    if (s.version === 2) {
      const type = attribTypes.get(s.self)?.get(index) ?? "f";
      if (type === "i") {
        const ints = new Int32Array(4);
        host.getVertexAttribIiv(ctx, index, pname, ints.buffer, 0, 16);
        return ints;
      }
      if (type === "u") {
        const uints = new Uint32Array(4);
        host.getVertexAttribIuiv(ctx, index, pname, uints.buffer, 0, 16);
        return uints;
      }
    }
    return out;
  }
  const value = scratchInt(s, (buffer, offset, length) => {
    host.getVertexAttribiv(ctx, index, pname, buffer, offset, length);
  });
  if (pname === C.VERTEX_ATTRIB_ARRAY_NORMALIZED) {
    const error = host.getError(ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    return attribNormalized.get(s.self)?.get(attribKey(s, index)) ?? false;
  }
  if (
    [
      C.VERTEX_ATTRIB_ARRAY_ENABLED,
      C.VERTEX_ATTRIB_ARRAY_NORMALIZED,
      C.VERTEX_ATTRIB_ARRAY_INTEGER,
    ].includes(pname)
  )
    return value !== 0;
  if (
    pname === 0x88_fe &&
    !s.extensions.has("ANGLE_instanced_arrays") &&
    s.version === 1
  ) {
    synthesize(s, C.INVALID_ENUM);
    return null;
  }
  return value;
}

function setAttribType(s: State, index: number, type: "f" | "i" | "u"): void {
  const map = attribTypes.get(s.self) ?? new Map<number, "f" | "i" | "u">();
  attribTypes.set(s.self, map);
  map.set(index, type);
}

function isFramebufferTarget(s: State, target: number): boolean {
  if (target === C.FRAMEBUFFER) return true;
  return (
    s.version === 2 &&
    (target === C.READ_FRAMEBUFFER || target === C.DRAW_FRAMEBUFFER)
  );
}

function isStorageFormat(s: State, format: number): boolean {
  if (format === C.RGBA8) return true;
  if (format === C.SRGB8_ALPHA8)
    return s.version === 2 || s.extensions.has("EXT_sRGB");
  if (format !== C.RGBA16F) return false;
  return s.extensions.has(
    s.version === 2 ? "EXT_color_buffer_float" : "EXT_color_buffer_half_float",
  );
}

const feedbackBindings = new WeakMap<object, Array<Binding>>();

function indexedList(s: State, target: number): Array<Binding> {
  if (target === C.TRANSFORM_FEEDBACK_BUFFER) {
    const key = s.transformFeedback ?? s.self;
    const list = feedbackBindings.get(key) ?? [];
    feedbackBindings.set(key, list);
    return list;
  }
  const list = s.indexed.get(target) ?? [];
  s.indexed.set(target, list);
  return list;
}

function bindIndexed(
  s: State,
  target: unknown,
  index: unknown,
  buffer: unknown,
  bind: (name: number) => void,
): void {
  absorb(s);
  const entry = checkBindable(s, buffer);
  if (entry === false) return;
  const t = Number(target);
  const isActive =
    t === C.TRANSFORM_FEEDBACK_BUFFER && isTrue(s, C.TRANSFORM_FEEDBACK_ACTIVE);
  if (isActive || entry?.target === C.ELEMENT_ARRAY_BUFFER) {
    synthesize(s, C.INVALID_OPERATION);
    return;
  }
  bind(entry?.name ?? 0);
  const error = s.host.getError(s.ctx);
  if (error !== C.NO_ERROR) {
    synthesize(s, error);
    return;
  }
  if (entry?.target === 0) entry.target = C.ARRAY_BUFFER;
  const value = buffer ?? null;
  s.buffers.set(t, value);
  indexedList(s, t)[Number(index)] = value;
}

function attachmentType(s: State, target: number, attachment: number): number {
  return scratchInt(s, (buffer, offset, length) => {
    s.host.getFramebufferAttachmentParameteriv(
      s.ctx,
      target,
      attachment,
      C.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE,
      buffer,
      offset,
      length,
    );
  });
}

function isColorAttachmentBeyond(s: State, attachment: number): boolean {
  const index = attachment - C.COLOR_ATTACHMENT0;
  if (index < 1 || index >= 32) return false;
  if (s.version === 1 && !s.extensions.has("WEBGL_draw_buffers")) return true;
  return index >= getInteger(s, C.MAX_COLOR_ATTACHMENTS);
}

function boundFramebuffer(s: State, target: number): Binding {
  return target === C.READ_FRAMEBUFFER ? s.readFramebuffer : s.framebuffer;
}

const WEBGL1_RENDERBUFFER_FORMATS = new Set([
  C.RGBA4,
  C.RGB565,
  C.RGB5_A1,
  C.DEPTH_COMPONENT16,
  C.STENCIL_INDEX8,
  C.DEPTH_STENCIL,
]);

function textureTarget(s: State, target: number): number | null {
  if (target === C.TEXTURE_2D || target === C.TEXTURE_CUBE_MAP) return target;
  if (
    s.version === 2 &&
    (target === C.TEXTURE_3D || target === C.TEXTURE_2D_ARRAY)
  )
    return target;
  return null;
}

const framebufferAttachments = new WeakMap<object, Map<number, Binding>>();

const IMPL: Record<string, Impl> = {
  getContextAttributes: (s) => (s.isLost ? null : { ...s.attributes }),
  isContextLost: (s) => s.isLost,
  getError: (s) => {
    if (s.reportLost) {
      s.reportLost = false;
      return CONTEXT_LOST_WEBGL;
    }
    if (s.isLost) return C.NO_ERROR;
    const first = s.errors.shift();
    if (first != null) return first;
    return s.host.getError(s.ctx);
  },
  clearDepth: (s, [depth]) => {
    s.host.clearDepthf(s.ctx, Number(depth));
  },
  depthRange: (s, [near, far]) => {
    if (Number(near) > Number(far)) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    s.host.depthRangef(s.ctx, Number(near), Number(far));
  },
  getSupportedExtensions: (s) =>
    s.isLost ? null : [...supportedExtensions(s)],
  getExtension: (s, [name]) =>
    s.isLost ? null : getExtension(s, String(name)),
  drawingBufferStorage: (s, [format, width, height]) => {
    if (!s.attributes.alpha) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    const f = Number(format);
    if (!isStorageFormat(s, f)) {
      synthesize(s, C.INVALID_ENUM);
      return;
    }
    const max = getInteger(s, C.MAX_RENDERBUFFER_SIZE);
    const w = Number(width);
    const h = Number(height);
    if (w < 0 || h < 0 || w > max || h > max) {
      synthesize(s, C.INVALID_VALUE);
      return;
    }
    s.format = f;
    resizeDrawingBuffer(s, w, h);
  },
  makeXRCompatible: async () => {},
  activeTexture: (s, [texture]) => {
    s.host.activeTexture(s.ctx, Number(texture));
    const unit = Number(texture) - C.TEXTURE0;
    if (unit >= 0 && unit < s.textures.length) s.unit = unit;
  },
  bindBuffer: (s, [target, buffer]) => {
    const t = Number(target);
    const entry = checkBindable(s, buffer);
    if (entry === false) return;
    if (!isBufferTarget(s, t)) {
      synthesize(s, C.INVALID_ENUM);
      return;
    }
    if (entry != null) {
      const isElement = t === C.ELEMENT_ARRAY_BUFFER;
      const isCopy = t === C.COPY_READ_BUFFER || t === C.COPY_WRITE_BUFFER;
      if (
        !isCopy &&
        entry.target !== 0 &&
        (entry.target === C.ELEMENT_ARRAY_BUFFER) !== isElement
      ) {
        synthesize(s, C.INVALID_OPERATION);
        return;
      }
      if (entry.target === 0)
        entry.target = isElement ? C.ELEMENT_ARRAY_BUFFER : C.ARRAY_BUFFER;
    }
    s.host.bindBuffer(s.ctx, t, entry?.name ?? 0);
    const value = buffer ?? null;
    if (t === C.ARRAY_BUFFER) s.array = value;
    else if (t === C.ELEMENT_ARRAY_BUFFER) s.setElementBinding(value);
    else s.buffers.set(t, value);
  },
  bindBufferBase: (s, [target, index, buffer]) => {
    bindIndexed(s, target, index, buffer, (name) => {
      s.host.bindBufferBase(s.ctx, Number(target), Number(index), name);
    });
  },
  bindBufferRange: (s, [target, index, buffer, offset, size]) => {
    bindIndexed(s, target, index, buffer, (name) => {
      s.host.bindBufferRange(
        s.ctx,
        Number(target),
        Number(index),
        name,
        Number(offset),
        Number(size),
      );
    });
  },
  bindFramebuffer: (s, [target, framebuffer]) => {
    const t = Number(target);
    const entry = checkBindable(s, framebuffer);
    if (entry === false) return;
    if (!isFramebufferTarget(s, t)) {
      synthesize(s, C.INVALID_ENUM);
      return;
    }
    if (entry != null) entry.target = C.FRAMEBUFFER;
    s.host.bindFramebuffer(s.ctx, t, entry?.name ?? s.fbo);
    const value = framebuffer ?? null;
    if (t === C.FRAMEBUFFER || t === C.DRAW_FRAMEBUFFER) s.framebuffer = value;
    if (t === C.FRAMEBUFFER || t === C.READ_FRAMEBUFFER)
      s.readFramebuffer = value;
    applyTests(s);
  },
  bindRenderbuffer: (s, [target, renderbuffer]) => {
    const entry = checkBindable(s, renderbuffer);
    if (entry === false) return;
    if (Number(target) !== C.RENDERBUFFER) {
      synthesize(s, C.INVALID_ENUM);
      return;
    }
    if (entry != null) entry.target = C.RENDERBUFFER;
    s.host.bindRenderbuffer(s.ctx, C.RENDERBUFFER, entry?.name ?? 0);
    s.renderbuffer = renderbuffer ?? null;
  },
  bindTexture: (s, [target, texture]) => {
    const t = textureTarget(s, Number(target));
    const entry = checkBindable(s, texture);
    if (entry === false) return;
    if (t == null) {
      synthesize(s, C.INVALID_ENUM);
      return;
    }
    if (entry != null && entry.target !== 0 && entry.target !== t) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    if (entry != null) entry.target = t;
    s.host.bindTexture(s.ctx, t, entry?.name ?? 0);
    s.textures[s.unit]?.set(t, texture ?? null);
  },
  bindSampler: (s, [unit, sampler]) => {
    const entry = checkBindable(s, sampler);
    if (entry === false) return;
    s.host.bindSampler(s.ctx, Number(unit), entry?.name ?? 0);
    if (Number(unit) < s.samplers.length)
      s.samplers[Number(unit)] = sampler ?? null;
  },
  bindTransformFeedback: (s, [target, feedback]) => {
    absorb(s);
    const entry = checkBindable(s, feedback);
    if (entry === false) return;
    if (entry != null) entry.target = C.TRANSFORM_FEEDBACK;
    s.host.bindTransformFeedback(s.ctx, Number(target), entry?.name ?? 0);
    if (s.host.getError(s.ctx) === C.NO_ERROR)
      s.transformFeedback = feedback ?? null;
    else synthesize(s, C.INVALID_OPERATION);
  },
  bindVertexArray: (s, [array]) => bindVertexArray(s, array),
  useProgram: (s, [program]) => {
    absorb(s);
    const entry = checkBindable(s, program);
    if (entry === false) return;
    s.host.useProgram(s.ctx, entry?.name ?? 0);
    if (s.host.getError(s.ctx) !== C.NO_ERROR) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    s.program = program ?? null;
  },
  attachShader: (s, [program, shader]) => {
    const p = nameOf(s, program, "program");
    const sh = nameOf(s, shader, "shader");
    if (p == null || sh == null) return;
    const entry = entryOf(program);
    const before = s.host.getError(s.ctx);
    if (before !== C.NO_ERROR) s.errors.push(before);
    s.host.attachShader(s.ctx, p, sh);
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return;
    }
    if (entry != null && shader != null) entry.shaders.push(shader);
  },
  detachShader: (s, [program, shader]) => {
    const p = nameOf(s, program, "program");
    const sh = nameOf(s, shader, "shader");
    if (p == null || sh == null) return;
    s.host.detachShader(s.ctx, p, sh);
    const entry = entryOf(program);
    if (entry != null)
      entry.shaders = entry.shaders.filter((item) => item !== shader);
  },
  getAttachedShaders: (s, [program]) => {
    if (nameOf(s, program, "program") == null) return null;
    return [...(entryOf(program)?.shaders ?? [])];
  },
  linkProgram: (s, [program]) => {
    const name = nameOf(s, program, "program");
    if (name == null) return;
    s.host.linkProgram(s.ctx, name);
    const entry = entryOf(program);
    if (entry != null) entry.linkCount += 1;
  },
  shaderSource: (s, [shader, source]) => {
    const name = nameOf(s, shader, "shader");
    if (name == null) return;
    const text = String(source);
    s.host.shaderSource(s.ctx, name, text);
    const entry = entryOf(shader);
    if (entry != null) entry.source = text;
  },
  getShaderSource: (s, [shader]) => {
    if (nameOf(s, shader, "shader") == null) return null;
    return entryOf(shader)?.source ?? "";
  },
  getShaderInfoLog: (s, [shader]) => infoLog(s, "shader", shader),
  getProgramInfoLog: (s, [program]) => infoLog(s, "program", program),
  getShaderParameter: (s, [shader, pname]) => {
    const name = nameOf(s, shader, "shader");
    if (name == null) return null;
    const p = Number(pname);
    if (p === C.DELETE_STATUS) return entryOf(shader)?.isDeleted ?? false;
    const flags = [C.COMPILE_STATUS];
    if (s.extensions.has("KHR_parallel_shader_compile"))
      flags.push(COMPLETION_STATUS);
    if (p !== C.SHADER_TYPE && !flags.includes(p)) {
      synthesize(s, C.INVALID_ENUM);
      return null;
    }
    const value = scratchInt(s, (buffer, offset, length) => {
      s.host.getShaderiv(s.ctx, name, p, buffer, offset, length);
    });
    return flags.includes(p) ? value !== 0 : value;
  },
  getProgramParameter: (s, [program, pname]) => {
    const name = nameOf(s, program, "program");
    if (name == null) return null;
    const p = Number(pname);
    if (p === C.DELETE_STATUS) return entryOf(program)?.isDeleted ?? false;
    const allowed = [
      C.LINK_STATUS,
      C.VALIDATE_STATUS,
      C.ATTACHED_SHADERS,
      C.ACTIVE_ATTRIBUTES,
      C.ACTIVE_UNIFORMS,
    ];
    if (s.version === 2)
      allowed.push(
        C.TRANSFORM_FEEDBACK_BUFFER_MODE,
        C.TRANSFORM_FEEDBACK_VARYINGS,
        C.ACTIVE_UNIFORM_BLOCKS,
      );
    if (s.extensions.has("KHR_parallel_shader_compile"))
      allowed.push(COMPLETION_STATUS);
    if (!allowed.includes(p)) {
      synthesize(s, C.INVALID_ENUM);
      return null;
    }
    const value = scratchInt(s, (buffer, offset, length) => {
      s.host.getProgramiv(s.ctx, name, p, buffer, offset, length);
    });
    return [C.LINK_STATUS, C.VALIDATE_STATUS, COMPLETION_STATUS].includes(p)
      ? value !== 0
      : value;
  },
  getShaderPrecisionFormat: (s, [shaderType, precisionType]) => {
    absorb(s);
    const out = new Int32Array(s.scratch, 0, 3);
    out.fill(0);
    s.host.getShaderPrecisionFormat(
      s.ctx,
      Number(shaderType),
      Number(precisionType),
      s.scratch,
      0,
      8,
      s.scratch,
      8,
      4,
    );
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    const [rangeMin = 0, rangeMax = 0, precision = 0] = out;
    return new WebGLShaderPrecisionFormat(TOKEN, {
      rangeMin,
      rangeMax,
      precision,
    });
  },
  getActiveAttrib: (s, [program, index]) =>
    activeInfo(s, program, Number(index), "getActiveAttrib"),
  getActiveUniform: (s, [program, index]) =>
    activeInfo(s, program, Number(index), "getActiveUniform"),
  getTransformFeedbackVarying: (s, [program, index]) =>
    activeInfo(s, program, Number(index), "getTransformFeedbackVarying"),
  getUniformLocation: (s, [program, name]) => {
    const p = nameOf(s, program, "program");
    if (p == null) return null;
    const entry = entryOf(program);
    const location = s.host.getUniformLocation(s.ctx, p, String(name));
    if (entry == null || location < 0) return null;
    const made = new WebGLUniformLocation(TOKEN);
    locations.set(made, {
      program: program as object,
      location,
      linkCount: entry.linkCount,
    });
    return made;
  },
  getUniform: (s, [program, location]) => getUniform(s, program, location),
  getVertexAttrib: (s, [index, pname]) =>
    getVertexAttrib(s, Number(index), Number(pname)),
  getVertexAttribOffset: (s, [index, pname]) => {
    const view = new BigUint64Array(s.scratch, 0, 1);
    view[0] = 0n;
    s.host.getVertexAttribPointerv(
      s.ctx,
      Number(index),
      Number(pname),
      s.scratch,
      0,
      8,
    );
    return Number(view[0]);
  },
  vertexAttribPointer: (s, [index, size, type, normalized, stride, offset]) => {
    const where = Math.trunc(Number(offset));
    if (where !== 0 && s.array == null) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    s.host.vertexAttribPointer(
      s.ctx,
      Number(index),
      Number(size),
      Number(type),
      Boolean(normalized),
      Number(stride),
      null,
      where,
      0,
    );
    recordAttribBuffer(s, Number(index), Boolean(normalized));
  },
  vertexAttribIPointer: (s, [index, size, type, stride, offset]) => {
    if (Math.trunc(Number(offset)) !== 0 && s.array == null) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    s.host.vertexAttribIPointer(
      s.ctx,
      Number(index),
      Number(size),
      Number(type),
      Number(stride),
      null,
      Math.trunc(Number(offset)),
      0,
    );
    recordAttribBuffer(s, Number(index), false);
  },
  vertexAttrib1fv: vertexVector("vertexAttrib1fv", 1, "f"),
  vertexAttrib2fv: vertexVector("vertexAttrib2fv", 2, "f"),
  vertexAttrib3fv: vertexVector("vertexAttrib3fv", 3, "f"),
  vertexAttrib4fv: vertexVector("vertexAttrib4fv", 4, "f"),
  vertexAttribI4iv: vertexVector("vertexAttribI4iv", 4, "i"),
  vertexAttribI4uiv: vertexVector("vertexAttribI4uiv", 4, "u"),
  vertexAttribI4i: (s, [index, ...values]) => {
    s.host.vertexAttribI4i(
      s.ctx,
      Number(index),
      ...(values.map(Number) as [number, number, number, number]),
    );
    setAttribType(s, Number(index), "i");
  },
  vertexAttribI4ui: (s, [index, ...values]) => {
    s.host.vertexAttribI4ui(
      s.ctx,
      Number(index),
      ...(values.map(Number) as [number, number, number, number]),
    );
    setAttribType(s, Number(index), "u");
  },
  drawElements: (s, [mode, count, type, offset]) => {
    s.host.drawElements(
      s.ctx,
      Number(mode),
      Number(count),
      Number(type),
      null,
      Math.trunc(Number(offset)),
      0,
    );
    drew(s);
  },
  drawElementsInstanced: (s, [mode, count, type, offset, instances]) => {
    s.host.drawElementsInstanced(
      s.ctx,
      Number(mode),
      Number(count),
      Number(type),
      null,
      Math.trunc(Number(offset)),
      0,
      Number(instances),
    );
    drew(s);
  },
  drawRangeElements: (s, [mode, start, end, count, type, offset]) => {
    s.host.drawRangeElements(
      s.ctx,
      Number(mode),
      Number(start),
      Number(end),
      Number(count),
      Number(type),
      null,
      Math.trunc(Number(offset)),
      0,
    );
    drew(s);
  },
  enable: (s, [cap]) => setCapability(s, Number(cap), true),
  disable: (s, [cap]) => setCapability(s, Number(cap), false),
  isEnabled: (s, [cap]) => {
    const c = Number(cap);
    if (c === C.DEPTH_TEST) return s.depthTest;
    if (c === C.STENCIL_TEST) return s.stencilTest;
    return s.host.isEnabled(s.ctx, c);
  },
  pixelStorei: (s, [pname, param]) => {
    const p = Number(pname);
    switch (p) {
      case UNPACK_FLIP_Y_WEBGL: {
        s.flipY = Boolean(param);
        break;
      }
      case UNPACK_PREMULTIPLY_ALPHA_WEBGL: {
        s.premultiply = Boolean(param);
        break;
      }
      case UNPACK_COLORSPACE_CONVERSION_WEBGL: {
        if (param !== BROWSER_DEFAULT_WEBGL && param !== NONE)
          synthesize(s, C.INVALID_VALUE);
        else s.colorspace = Number(param);

        break;
      }
      default: {
        s.host.pixelStorei(s.ctx, p, Number(param));
      }
    }
  },
  bufferData: (s, args) => {
    bufferData(s, args, false);
  },
  bufferSubData: (s, args) => {
    bufferData(s, args, true);
  },
  getBufferSubData: (s, [target, offset, destination, dstOffset, length]) => {
    absorb(s);
    if (!ArrayBuffer.isView(destination))
      throw new TypeError(
        `Failed to execute 'getBufferSubData' on '${s.iface}': parameter 3 is not of type 'ArrayBufferView'.`,
      );
    const slice = sliceList(s, destination, dstOffset, length);
    if (slice == null) return;
    if (Math.trunc(Number(offset)) < 0) {
      synthesize(s, C.INVALID_VALUE);
      return;
    }
    const out = new Uint8Array(slice.byteLength);
    if (
      !s.host.getBufferSubData(
        s.ctx,
        Number(target),
        Math.trunc(Number(offset)),
        out.buffer,
        0,
        out.byteLength,
      )
    ) {
      const error = s.host.getError(s.ctx);
      synthesize(s, error === C.NO_ERROR ? C.INVALID_VALUE : error);
      return;
    }
    new Uint8Array(slice.buffer, slice.byteOffset, slice.byteLength).set(out);
  },
  getBufferParameter: (s, [target, pname]) => {
    const t = Number(target);
    if (!isBufferTarget(s, t)) {
      synthesize(s, C.INVALID_ENUM);
      return null;
    }
    const p = Number(pname);
    if (p !== C.BUFFER_SIZE && p !== C.BUFFER_USAGE) {
      synthesize(s, C.INVALID_ENUM);
      return null;
    }
    if (boundBuffer(s, t) == null) {
      synthesize(s, C.INVALID_OPERATION);
      return null;
    }
    if (p === C.BUFFER_SIZE && s.version === 2) {
      const view = new BigInt64Array(s.scratch, 0, 1);
      s.host.getBufferParameteri64v(s.ctx, t, p, s.scratch, 0, 8);
      return Number(view[0]);
    }
    return scratchInt(s, (buffer, offset, length) => {
      s.host.getBufferParameteriv(s.ctx, t, p, buffer, offset, length);
    });
  },
  getRenderbufferParameter: (s, [target, pname]) => {
    absorb(s);
    if (Number(target) !== C.RENDERBUFFER) {
      synthesize(s, C.INVALID_ENUM);
      return null;
    }
    if (s.renderbuffer == null) {
      synthesize(s, C.INVALID_OPERATION);
      return null;
    }
    const value = scratchInt(s, (buffer, offset, length) => {
      s.host.getRenderbufferParameteriv(
        s.ctx,
        C.RENDERBUFFER,
        Number(pname),
        buffer,
        offset,
        length,
      );
    });
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    return value;
  },
  renderbufferStorage: (s, [target, internalformat, width, height]) => {
    if (
      s.version === 1 &&
      !WEBGL1_RENDERBUFFER_FORMATS.has(Number(internalformat)) &&
      !isExtensionFormat(s, Number(internalformat))
    ) {
      synthesize(s, C.INVALID_ENUM);
      return;
    }
    const format = Number(internalformat);
    s.host.renderbufferStorage(
      s.ctx,
      Number(target),
      s.version === 2 && format === C.DEPTH_STENCIL
        ? C.DEPTH24_STENCIL8
        : format,
      Number(width),
      Number(height),
    );
  },
  renderbufferStorageMultisample: (
    s,
    [target, samples, internalformat, width, height],
  ) => {
    const format = Number(internalformat);
    const count = Number(samples);
    if (format === C.DEPTH_STENCIL && count > 0) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    s.host.renderbufferStorageMultisample(
      s.ctx,
      Number(target),
      count,
      format === C.DEPTH_STENCIL ? C.DEPTH24_STENCIL8 : format,
      Number(width),
      Number(height),
    );
  },
  getTexParameter: (s, [target, pname]) => {
    absorb(s);
    const t = textureTarget(s, Number(target));
    if (t == null) {
      synthesize(s, C.INVALID_ENUM);
      return null;
    }
    const p = Number(pname);
    const isFloat = [0x84_fe, C.TEXTURE_MIN_LOD, C.TEXTURE_MAX_LOD].includes(p);
    if (isFloat) {
      const value = scratchFloat(s, (buffer, offset, length) => {
        s.host.getTexParameterfv(s.ctx, t, p, buffer, offset, length);
      });
      const error = s.host.getError(s.ctx);
      if (error !== C.NO_ERROR) {
        synthesize(s, error);
        return null;
      }
      return value;
    }
    const value = scratchInt(s, (buffer, offset, length) => {
      s.host.getTexParameteriv(s.ctx, t, p, buffer, offset, length);
    });
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    return p === C.TEXTURE_IMMUTABLE_FORMAT ? value !== 0 : value;
  },
  getFramebufferAttachmentParameter: (s, [target, attachment, pname]) => {
    absorb(s);
    const t = Number(target);
    if (!isFramebufferTarget(s, t)) {
      synthesize(s, C.INVALID_ENUM);
      return null;
    }
    const bound = boundFramebuffer(s, t);
    const p = Number(pname);
    let a = Number(attachment);
    if (bound == null) {
      if (s.version === 1) {
        synthesize(s, C.INVALID_OPERATION);
        return null;
      }
      const map: Record<number, number> = {
        [BACK]: C.COLOR_ATTACHMENT0,
        [C.DEPTH]: C.DEPTH_ATTACHMENT,
        [C.STENCIL]: C.STENCIL_ATTACHMENT,
      };
      const mapped = map[a];
      if (mapped == null) {
        synthesize(s, C.INVALID_ENUM);
        return null;
      }
      const isPresent =
        a === BACK ||
        (a === C.DEPTH ? s.attributes.depth : s.attributes.stencil);
      if (p === C.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE)
        return isPresent ? C.FRAMEBUFFER_DEFAULT : NONE;
      if (!isPresent) {
        synthesize(s, C.INVALID_OPERATION);
        return null;
      }
      if (
        a === BACK &&
        p === C.FRAMEBUFFER_ATTACHMENT_ALPHA_SIZE &&
        !s.attributes.alpha
      )
        return 0;
      a = mapped;
    }
    if (bound != null && s.version === 2 && a === C.DEPTH_STENCIL_ATTACHMENT) {
      const map = framebufferAttachments.get(bound);
      if (
        (map?.get(C.DEPTH_ATTACHMENT) ?? null) !==
        (map?.get(C.STENCIL_ATTACHMENT) ?? null)
      ) {
        synthesize(s, C.INVALID_OPERATION);
        return null;
      }
      a = C.DEPTH_ATTACHMENT;
    }
    if (bound != null && isColorAttachmentBeyond(s, a)) {
      synthesize(s, C.INVALID_ENUM);
      return null;
    }
    if (
      bound != null &&
      s.version === 2 &&
      p !== C.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE &&
      p !== C.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME &&
      attachmentType(s, t, a) === NONE
    ) {
      synthesize(s, C.INVALID_OPERATION);
      return null;
    }
    if (p === C.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME) {
      const kind = scratchInt(s, (buffer, offset, length) => {
        s.host.getFramebufferAttachmentParameteriv(
          s.ctx,
          t,
          a,
          C.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE,
          buffer,
          offset,
          length,
        );
      });
      const error = s.host.getError(s.ctx);
      if (error !== C.NO_ERROR) {
        synthesize(s, error);
        return null;
      }
      if (kind === NONE) {
        if (s.version === 1) synthesize(s, C.INVALID_ENUM);
        return null;
      }
      return (
        framebufferAttachments
          .get(bound ?? s.self)
          ?.get(a === C.DEPTH_STENCIL_ATTACHMENT ? C.DEPTH_ATTACHMENT : a) ??
        null
      );
    }
    const value = scratchInt(s, (buffer, offset, length) => {
      s.host.getFramebufferAttachmentParameteriv(
        s.ctx,
        t,
        a,
        p,
        buffer,
        offset,
        length,
      );
    });
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    return value;
  },
  framebufferRenderbuffer: (
    s,
    [target, attachment, renderbufferTarget, renderbuffer],
  ) => {
    const t = Number(target);
    const name = nameOf(s, renderbuffer, "renderbuffer");
    if (name == null) return;
    if (!isFramebufferTarget(s, t)) {
      synthesize(s, C.INVALID_ENUM);
      return;
    }
    const bound = boundFramebuffer(s, t);
    if (bound == null) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    const a = Number(attachment);
    if (isColorAttachmentBeyond(s, a)) {
      synthesize(s, C.INVALID_ENUM);
      return;
    }
    if (a === C.DEPTH_STENCIL_ATTACHMENT && s.version === 2) {
      s.host.framebufferRenderbuffer(
        s.ctx,
        t,
        C.DEPTH_ATTACHMENT,
        Number(renderbufferTarget),
        name,
      );
      s.host.framebufferRenderbuffer(
        s.ctx,
        t,
        C.STENCIL_ATTACHMENT,
        Number(renderbufferTarget),
        name,
      );
    } else
      s.host.framebufferRenderbuffer(
        s.ctx,
        t,
        a,
        Number(renderbufferTarget),
        name,
      );
    recordAttachment(bound, a, renderbuffer);
  },
  framebufferTexture2D: (
    s,
    [target, attachment, textarget, texture, level],
  ) => {
    const t = Number(target);
    const name = nameOf(s, texture, "texture");
    if (name == null) return;
    if (!isFramebufferTarget(s, t)) {
      synthesize(s, C.INVALID_ENUM);
      return;
    }
    const bound = boundFramebuffer(s, t);
    if (bound == null) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    const a = Number(attachment);
    if (isColorAttachmentBeyond(s, a)) {
      synthesize(s, C.INVALID_ENUM);
      return;
    }
    if (a === C.DEPTH_STENCIL_ATTACHMENT && s.version === 2) {
      s.host.framebufferTexture2D(
        s.ctx,
        t,
        C.DEPTH_ATTACHMENT,
        Number(textarget),
        name,
        Number(level),
      );
      s.host.framebufferTexture2D(
        s.ctx,
        t,
        C.STENCIL_ATTACHMENT,
        Number(textarget),
        name,
        Number(level),
      );
    } else
      s.host.framebufferTexture2D(
        s.ctx,
        t,
        a,
        Number(textarget),
        name,
        Number(level),
      );
    recordAttachment(bound, a, texture);
  },
  framebufferTextureLayer: (s, [target, attachment, texture, level, layer]) => {
    const t = Number(target);
    const name = nameOf(s, texture, "texture");
    if (name == null) return;
    const bound = boundFramebuffer(s, t);
    if (bound == null) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    if (isColorAttachmentBeyond(s, Number(attachment))) {
      synthesize(s, C.INVALID_ENUM);
      return;
    }
    s.host.framebufferTextureLayer(
      s.ctx,
      t,
      Number(attachment),
      name,
      Number(level),
      Number(layer),
    );
    recordAttachment(bound, Number(attachment), texture);
  },
  texImage2D: (s, args) => {
    texImage2D(s, args, false);
  },
  texSubImage2D: (s, args) => {
    texImage2D(s, args, true);
  },
  texImage3D: (s, args) => {
    texImage3D(s, args, false);
  },
  texSubImage3D: (s, args) => {
    texImage3D(s, args, true);
  },
  compressedTexImage2D: (s, args) => {
    compressed(s, args, "compressedTexImage2D");
  },
  compressedTexSubImage2D: (s, args) => {
    compressed(s, args, "compressedTexSubImage2D");
  },
  compressedTexImage3D: (s, args) => {
    compressed(s, args, "compressedTexImage3D");
  },
  compressedTexSubImage3D: (s, args) => {
    compressed(s, args, "compressedTexSubImage3D");
  },
  readPixels: (s, args) => {
    readPixels(s, args);
  },
  copyTexImage2D: (s, args) => {
    withResolvedRead(s, () => passThrough(s, "copyTexImage2D", args));
  },
  copyTexSubImage2D: (s, args) => {
    withResolvedRead(s, () => passThrough(s, "copyTexSubImage2D", args));
  },
  copyTexSubImage3D: (s, args) => {
    withResolvedRead(s, () => passThrough(s, "copyTexSubImage3D", args));
  },
  blitFramebuffer: (s, args) => {
    withResolvedRead(s, () => passThrough(s, "blitFramebuffer", args));
  },
  drawBuffers: (s, [buffers]) => {
    const list = listOf(buffers, "u", "drawBuffers", s, 0);
    if (list == null) return;
    drawBuffers(s, [...(list as Uint32Array)], false);
  },
  readBuffer: (s, [mode]) => {
    const m = Number(mode);
    if (s.readFramebuffer == null) {
      if (m !== BACK && m !== NONE) {
        synthesize(s, C.INVALID_OPERATION);
        return;
      }
      s.readBuffer = m;
      s.host.readBuffer(s.ctx, m === BACK ? C.COLOR_ATTACHMENT0 : NONE);
      return;
    }
    if (m === BACK) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    s.host.readBuffer(s.ctx, m);
  },
  invalidateFramebuffer: (s, [target, attachments]) => {
    const list = defaultAttachments(s, Number(target), attachments);
    if (list == null) return;
    s.host.invalidateFramebuffer(
      s.ctx,
      Number(target),
      list.length,
      ...bytes(list),
    );
  },
  invalidateSubFramebuffer: (s, [target, attachments, x, y, width, height]) => {
    const list = defaultAttachments(s, Number(target), attachments);
    if (list == null) return;
    s.host.invalidateSubFramebuffer(
      s.ctx,
      Number(target),
      list.length,
      ...bytes(list),
      Number(x),
      Number(y),
      Number(width),
      Number(height),
    );
  },
  clearBufferfv: clearBuffer("clearBufferfv", "f"),
  clearBufferiv: clearBuffer("clearBufferiv", "i"),
  clearBufferuiv: clearBuffer("clearBufferuiv", "u"),
  uniform1fv: uniformVector("uniform1fv", 1, "f"),
  uniform2fv: uniformVector("uniform2fv", 2, "f"),
  uniform3fv: uniformVector("uniform3fv", 3, "f"),
  uniform4fv: uniformVector("uniform4fv", 4, "f"),
  uniform1iv: uniformVector("uniform1iv", 1, "i"),
  uniform2iv: uniformVector("uniform2iv", 2, "i"),
  uniform3iv: uniformVector("uniform3iv", 3, "i"),
  uniform4iv: uniformVector("uniform4iv", 4, "i"),
  uniform1uiv: uniformVector("uniform1uiv", 1, "u"),
  uniform2uiv: uniformVector("uniform2uiv", 2, "u"),
  uniform3uiv: uniformVector("uniform3uiv", 3, "u"),
  uniform4uiv: uniformVector("uniform4uiv", 4, "u"),
  uniformMatrix2fv: uniformMatrix("uniformMatrix2fv", 4),
  uniformMatrix3fv: uniformMatrix("uniformMatrix3fv", 9),
  uniformMatrix4fv: uniformMatrix("uniformMatrix4fv", 16),
  uniformMatrix2x3fv: uniformMatrix("uniformMatrix2x3fv", 6),
  uniformMatrix2x4fv: uniformMatrix("uniformMatrix2x4fv", 8),
  uniformMatrix3x2fv: uniformMatrix("uniformMatrix3x2fv", 6),
  uniformMatrix3x4fv: uniformMatrix("uniformMatrix3x4fv", 12),
  uniformMatrix4x2fv: uniformMatrix("uniformMatrix4x2fv", 8),
  uniformMatrix4x3fv: uniformMatrix("uniformMatrix4x3fv", 12),
  getIndexedParameter: (s, [target, index]) => {
    const t = Number(target);
    const i = Number(index);
    if (
      t === C.TRANSFORM_FEEDBACK_BUFFER_BINDING ||
      t === C.UNIFORM_BUFFER_BINDING
    ) {
      const list = indexedList(
        s,
        t === C.UNIFORM_BUFFER_BINDING
          ? C.UNIFORM_BUFFER
          : C.TRANSFORM_FEEDBACK_BUFFER,
      );
      return list[i] ?? null;
    }
    if (
      [
        C.TRANSFORM_FEEDBACK_BUFFER_SIZE,
        C.TRANSFORM_FEEDBACK_BUFFER_START,
        C.UNIFORM_BUFFER_SIZE,
        C.UNIFORM_BUFFER_START,
      ].includes(t)
    ) {
      const view = new BigInt64Array(s.scratch, 0, 1);
      view[0] = 0n;
      s.host.getInteger64i_v(s.ctx, t, i, s.scratch, 0, 8);
      return Number(view[0]);
    }
    synthesize(s, C.INVALID_ENUM);
    return null;
  },
  getInternalformatParameter: (s, [target, internalformat, pname]) => {
    absorb(s);
    const count = scratchInt(s, (buffer, offset, length) => {
      s.host.getInternalformativ(
        s.ctx,
        Number(target),
        Number(internalformat),
        C.NUM_SAMPLE_COUNTS,
        1,
        buffer,
        offset,
        length,
      );
    });
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    const out = new Int32Array(count);
    if (count > 0)
      s.host.getInternalformativ(
        s.ctx,
        Number(target),
        Number(internalformat),
        Number(pname),
        count,
        out.buffer,
        0,
        out.byteLength,
      );
    return out;
  },
  createQuery: (s) => create(s, "createQuery", []),
  beginQuery: (s, [target, query]) => {
    absorb(s);
    if (entryOf(query)?.isDeleted === true) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    const name = nameOf(s, query, "query");
    if (name == null) return;
    s.host.beginQuery(s.ctx, Number(target), name);
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return;
    }
    const entry = entryOf(query);
    if (entry != null) entry.target = Number(target);
    s.queries.set(Number(target), query as object);
  },
  endQuery: (s, [target]) => {
    s.host.endQuery(s.ctx, Number(target));
    const active = s.queries.get(Number(target));
    if (active != null) markPending(active);
    s.queries.set(Number(target), null);
  },
  getQuery: (s, [target, pname]) => {
    if (Number(pname) !== C.CURRENT_QUERY) {
      synthesize(s, C.INVALID_ENUM);
      return null;
    }
    const t =
      Number(target) === C.ANY_SAMPLES_PASSED_CONSERVATIVE
        ? C.ANY_SAMPLES_PASSED_CONSERVATIVE
        : Number(target);
    return s.queries.get(t) ?? null;
  },
  getQueryParameter: (s, [query, pname]) => {
    absorb(s);
    const name = nameOf(s, query, "query");
    if (name == null) return null;
    const p = Number(pname);
    if (
      isPending(query as object) &&
      (p === C.QUERY_RESULT_AVAILABLE || p === C.QUERY_RESULT)
    )
      return p === C.QUERY_RESULT_AVAILABLE ? false : 0;
    const value = scratchInt(s, (buffer, offset, length) => {
      s.host.getQueryObjectuiv(s.ctx, name, p, buffer, offset, length);
    });
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    return p === C.QUERY_RESULT_AVAILABLE ? value !== 0 : value >>> 0;
  },
  getSamplerParameter: (s, [sampler, pname]) => {
    absorb(s);
    const name = nameOf(s, sampler, "sampler");
    if (name == null) return null;
    const p = Number(pname);
    if ([C.TEXTURE_MIN_LOD, C.TEXTURE_MAX_LOD, 0x84_fe].includes(p))
      return scratchFloat(s, (buffer, offset, length) => {
        s.host.getSamplerParameterfv(s.ctx, name, p, buffer, offset, length);
      });
    const value = scratchInt(s, (buffer, offset, length) => {
      s.host.getSamplerParameteriv(s.ctx, name, p, buffer, offset, length);
    });
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    return value;
  },
  fenceSync: (s, [condition, flags]) => {
    const id = s.host.fenceSync(s.ctx, Number(condition), Number(flags));
    if (id === 0) return null;
    const made = makeObject(WebGLSync, s.token, "sync", id);
    markPending(made);
    return made;
  },
  clientWaitSync: (s, [sync, flags, timeout]) => {
    const name = nameOf(s, sync, "sync");
    if (name == null) return C.WAIT_FAILED;
    if (Number(timeout) > 0) {
      synthesize(s, C.INVALID_OPERATION);
      return C.WAIT_FAILED;
    }
    if (isPending(sync as object)) return C.TIMEOUT_EXPIRED;
    return s.host.clientWaitSync(
      s.ctx,
      name,
      Number(flags),
      Math.min(Number(timeout), 0),
    );
  },
  waitSync: (s, [sync, flags, timeout]) => {
    const name = nameOf(s, sync, "sync");
    if (name == null) return;
    s.host.waitSync(
      s.ctx,
      name,
      Number(flags),
      Number(timeout) === -1 ? 2 ** 64 : Number(timeout),
    );
  },
  getSyncParameter: (s, [sync, pname]) => {
    absorb(s);
    const name = nameOf(s, sync, "sync");
    if (name == null) return null;
    if (isPending(sync as object) && Number(pname) === C.SYNC_STATUS)
      return C.UNSIGNALED;
    const out = new Int32Array(s.scratch, 0, 2);
    out.fill(0);
    s.host.getSynciv(
      s.ctx,
      name,
      Number(pname),
      1,
      s.scratch,
      4,
      4,
      s.scratch,
      0,
      4,
    );
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    return out[0];
  },
  transformFeedbackVaryings: (s, [program, varyings, mode]) => {
    const name = nameOf(s, program, "program");
    if (name == null) return;
    const list = isIterable(varyings) ? Array.from(varyings, String) : [];
    s.host.transformFeedbackVaryings(
      s.ctx,
      name,
      list.length,
      list.join("\0"),
      Number(mode),
    );
  },
  getUniformIndices: (s, [program, names]) => {
    const name = nameOf(s, program, "program");
    if (name == null) return null;
    const list = isIterable(names) ? Array.from(names, String) : [];
    const out = new Uint32Array(list.length);
    s.host.getUniformIndices(
      s.ctx,
      name,
      list.length,
      list.join("\0"),
      out.buffer,
      0,
      out.byteLength,
    );
    return [...out];
  },
  getActiveUniforms: (s, [program, indices, pname]) => {
    absorb(s);
    const name = nameOf(s, program, "program");
    if (name == null) return null;
    const list = listOf(indices, "u", "getActiveUniforms", s, 1);
    if (list == null) return null;
    const count = list.byteLength / 4;
    const out = new Int32Array(count);
    s.host.getActiveUniformsiv(
      s.ctx,
      name,
      count,
      ...bytes(list),
      Number(pname),
      out.buffer,
      0,
      out.byteLength,
    );
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    if (Number(pname) === C.UNIFORM_IS_ROW_MAJOR)
      return Array.from(out, (value) => value !== 0);
    if (Number(pname) === C.UNIFORM_TYPE)
      return Array.from(out, (value) => value >>> 0);
    return [...out];
  },
  getActiveUniformBlockParameter: (s, [program, index, pname]) => {
    absorb(s);
    const name = nameOf(s, program, "program");
    if (name == null) return null;
    const p = Number(pname);
    if (p === C.UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES) {
      const count = scratchInt(s, (buffer, offset, length) => {
        s.host.getActiveUniformBlockiv(
          s.ctx,
          name,
          Number(index),
          C.UNIFORM_BLOCK_ACTIVE_UNIFORMS,
          buffer,
          offset,
          length,
        );
      });
      const out = new Uint32Array(count);
      s.host.getActiveUniformBlockiv(
        s.ctx,
        name,
        Number(index),
        p,
        out.buffer,
        0,
        out.byteLength,
      );
      return out;
    }
    const value = scratchInt(s, (buffer, offset, length) => {
      s.host.getActiveUniformBlockiv(
        s.ctx,
        name,
        Number(index),
        p,
        buffer,
        offset,
        length,
      );
    });
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    if (
      p === C.UNIFORM_BLOCK_REFERENCED_BY_VERTEX_SHADER ||
      p === C.UNIFORM_BLOCK_REFERENCED_BY_FRAGMENT_SHADER
    )
      return value !== 0;
    return value >>> 0;
  },
  getActiveUniformBlockName: (s, [program, index]) => {
    absorb(s);
    const name = nameOf(s, program, "program");
    if (name == null) return null;
    const size = 1024;
    const header = new Int32Array(s.scratch, 0, 1);
    header[0] = 0;
    s.host.getActiveUniformBlockName(
      s.ctx,
      name,
      Number(index),
      size,
      s.scratch,
      0,
      4,
      s.scratch,
      4,
      size,
    );
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    return decode(s.scratch, 4, header[0]);
  },
};

function clearBuffer(name: string, type: "f" | "i" | "u"): Impl {
  return (s, [buffer, drawbuffer, values, offset]) => {
    const list = listOf(values, type, name, s, 2);
    if (list == null) return;
    const slice = sliceList(s, list, offset, 0);
    if (slice == null) return;
    const needed = Number(buffer) === C.COLOR ? 16 : 4;
    if (slice.byteLength < needed) {
      synthesize(s, C.INVALID_VALUE);
      return;
    }
    const fn: unknown = Reflect.get(s.host, name);
    if (typeof fn === "function")
      Reflect.apply(fn, s.host, [
        s.ctx,
        Number(buffer),
        Number(drawbuffer),
        slice.buffer,
        slice.byteOffset,
        needed,
      ]);
    drew(s);
  };
}

function recordAttachment(
  framebuffer: object,
  attachment: number,
  value: unknown,
): void {
  const map =
    framebufferAttachments.get(framebuffer) ?? new Map<number, Binding>();
  framebufferAttachments.set(framebuffer, map);
  const stored = value ?? null;
  if (attachment === C.DEPTH_STENCIL_ATTACHMENT) {
    map.set(C.DEPTH_ATTACHMENT, stored);
    map.set(C.STENCIL_ATTACHMENT, stored);
  } else map.set(attachment, stored);
}

function recordAttribBuffer(
  s: State,
  index: number,
  isNormalized: boolean,
): void {
  const map = attribBuffers.get(s.self) ?? new Map<string, Binding>();
  attribBuffers.set(s.self, map);
  map.set(attribKey(s, index), s.array);
  const flags = attribNormalized.get(s.self) ?? new Map<string, boolean>();
  attribNormalized.set(s.self, flags);
  flags.set(attribKey(s, index), isNormalized);
}

function defaultAttachments(
  s: State,
  target: number,
  attachments: unknown,
): Uint32Array | null {
  const list = listOf(
    attachments,
    "u",
    "invalidateFramebuffer",
    s,
    1,
  ) as Uint32Array | null;
  if (list == null) return null;
  if (boundFramebuffer(s, target) != null) return list;
  const map: Record<number, number> = {
    [C.COLOR]: C.COLOR_ATTACHMENT0,
    [C.DEPTH]: C.DEPTH_ATTACHMENT,
    [C.STENCIL]: C.STENCIL_ATTACHMENT,
  };
  const out = new Uint32Array(list.length);
  for (const [index, value] of list.entries()) {
    const mapped = map[value];
    if (mapped == null) {
      synthesize(s, C.INVALID_ENUM);
      return null;
    }
    out[index] = mapped;
  }
  return out;
}

function drawBuffers(
  s: State,
  list: Array<number>,
  isExtension: boolean,
): void {
  if (s.framebuffer == null) {
    if (list.length !== 1 || (list[0] !== BACK && list[0] !== NONE)) {
      synthesize(s, C.INVALID_OPERATION);
      return;
    }
    s.drawBuffer = list[0];
    const value = new Uint32Array([
      list[0] === BACK ? C.COLOR_ATTACHMENT0 : NONE,
    ]);
    if (isExtension) s.host.drawBuffersEXT(s.ctx, 1, ...bytes(value));
    else s.host.drawBuffers(s.ctx, 1, ...bytes(value));
    return;
  }
  const value = new Uint32Array(list);
  if (isExtension) s.host.drawBuffersEXT(s.ctx, value.length, ...bytes(value));
  else s.host.drawBuffers(s.ctx, value.length, ...bytes(value));
}

function setCapability(s: State, cap: number, isOn: boolean): void {
  if (cap === C.DEPTH_TEST || cap === C.STENCIL_TEST) {
    const before = s.host.getError(s.ctx);
    if (before !== C.NO_ERROR) s.errors.push(before);
    if (cap === C.DEPTH_TEST) s.depthTest = isOn;
    else s.stencilTest = isOn;
    applyTests(s);
    return;
  }
  if (isOn) s.host.enable(s.ctx, cap);
  else s.host.disable(s.ctx, cap);
}

function bindVertexArray(s: State, array: unknown): void {
  const entry = checkBindable(s, array);
  if (entry === false) return;
  if (entry != null) entry.target = 1;
  s.host.bindVertexArray(s.ctx, entry?.name ?? 0);
  s.vertexArray = array ?? null;
}

const EXTENSION_ORDER: Array<[string, Array<string>, 1 | 2 | 3]> = [
  ["ANGLE_instanced_arrays", ["GL_ANGLE_instanced_arrays"], 1],
  ["EXT_blend_minmax", ["GL_EXT_blend_minmax"], 1],
  ["EXT_clip_control", ["GL_EXT_clip_control"], 3],
  ["EXT_color_buffer_float", ["GL_EXT_color_buffer_float"], 2],
  ["EXT_color_buffer_half_float", ["GL_EXT_color_buffer_half_float"], 3],
  ["EXT_conservative_depth", ["GL_EXT_conservative_depth"], 2],
  ["EXT_depth_clamp", ["GL_EXT_depth_clamp"], 3],
  ["EXT_float_blend", ["GL_EXT_float_blend"], 3],
  ["EXT_frag_depth", ["GL_EXT_frag_depth"], 1],
  ["EXT_polygon_offset_clamp", ["GL_EXT_polygon_offset_clamp"], 3],
  ["EXT_render_snorm", ["GL_EXT_render_snorm"], 2],
  ["EXT_shader_texture_lod", ["GL_EXT_shader_texture_lod"], 1],
  ["EXT_texture_compression_bptc", ["GL_EXT_texture_compression_bptc"], 3],
  ["EXT_texture_compression_rgtc", ["GL_EXT_texture_compression_rgtc"], 3],
  ["EXT_texture_filter_anisotropic", ["GL_EXT_texture_filter_anisotropic"], 3],
  [
    "EXT_texture_mirror_clamp_to_edge",
    ["GL_EXT_texture_mirror_clamp_to_edge"],
    3,
  ],
  ["EXT_texture_norm16", ["GL_EXT_texture_norm16"], 2],
  ["EXT_sRGB", ["GL_EXT_sRGB"], 1],
  ["KHR_parallel_shader_compile", ["GL_KHR_parallel_shader_compile"], 3],
  [
    "NV_shader_noperspective_interpolation",
    ["GL_NV_shader_noperspective_interpolation"],
    2,
  ],
  ["OES_draw_buffers_indexed", ["GL_OES_draw_buffers_indexed"], 2],
  ["OES_element_index_uint", ["GL_OES_element_index_uint"], 1],
  ["OES_fbo_render_mipmap", ["GL_OES_fbo_render_mipmap"], 1],
  ["OES_sample_variables", ["GL_OES_sample_variables"], 2],
  [
    "OES_shader_multisample_interpolation",
    ["GL_OES_shader_multisample_interpolation"],
    2,
  ],
  ["OES_standard_derivatives", ["GL_OES_standard_derivatives"], 1],
  ["OES_texture_float", ["GL_OES_texture_float"], 1],
  ["OES_texture_float_linear", ["GL_OES_texture_float_linear"], 3],
  ["OES_texture_half_float", ["GL_OES_texture_half_float"], 1],
  ["OES_texture_half_float_linear", ["GL_OES_texture_half_float_linear"], 1],
  ["OES_vertex_array_object", ["GL_OES_vertex_array_object"], 1],
  ["OVR_multiview2", ["GL_OVR_multiview2"], 2],
  ["WEBGL_blend_func_extended", ["GL_EXT_blend_func_extended"], 3],
  ["WEBGL_clip_cull_distance", ["GL_ANGLE_clip_cull_distance"], 2],
  ["WEBGL_color_buffer_float", ["GL_CHROMIUM_color_buffer_float_rgba"], 1],
  ["WEBGL_compressed_texture_astc", ["GL_KHR_texture_compression_astc_ldr"], 3],
  ["WEBGL_compressed_texture_etc", ["GL_ANGLE_compressed_texture_etc"], 3],
  ["WEBGL_compressed_texture_etc1", ["GL_OES_compressed_ETC1_RGB8_texture"], 3],
  ["WEBGL_compressed_texture_pvrtc", ["GL_IMG_texture_compression_pvrtc"], 3],
  [
    "WEBGL_compressed_texture_s3tc",
    [
      "GL_EXT_texture_compression_dxt1",
      "GL_ANGLE_texture_compression_dxt3",
      "GL_ANGLE_texture_compression_dxt5",
    ],
    3,
  ],
  [
    "WEBGL_compressed_texture_s3tc_srgb",
    ["GL_EXT_texture_compression_s3tc_srgb"],
    3,
  ],
  ["WEBGL_debug_renderer_info", [], 3],
  ["WEBGL_debug_shaders", ["GL_ANGLE_translated_shader_source"], 3],
  ["WEBGL_depth_texture", ["GL_ANGLE_depth_texture"], 1],
  ["WEBGL_draw_buffers", ["GL_EXT_draw_buffers"], 1],
  ["WEBGL_lose_context", [], 3],
  ["WEBGL_multi_draw", ["GL_ANGLE_multi_draw"], 3],
  ["WEBGL_polygon_mode", ["GL_ANGLE_polygon_mode"], 3],
  ["WEBGL_provoking_vertex", ["GL_ANGLE_provoking_vertex"], 2],
  [
    "WEBGL_shader_pixel_local_storage",
    ["GL_ANGLE_shader_pixel_local_storage"],
    2,
  ],
  ["WEBGL_stencil_texturing", ["GL_ANGLE_stencil_texturing"], 2],
];

const EXTENSION_FORMATS: Record<string, Array<number>> = {
  EXT_sRGB: [0x8c_43],
  EXT_color_buffer_half_float: [0x88_1a, 0x88_1b],
  WEBGL_color_buffer_float: [0x88_14],
};

function isExtensionFormat(s: State, format: number): boolean {
  for (const [name, formats] of Object.entries(EXTENSION_FORMATS))
    if (s.extensions.has(name) && formats.includes(format)) return true;
  return false;
}

function requestable(s: State): Set<string> {
  const names = new Set<string>();
  for (const index of [REQUESTABLE_EXTENSIONS, C.EXTENSIONS]) {
    const list = (s.host.getString(s.ctx, index, -1) ?? "").split(" ");
    for (const name of list) if (name !== "") names.add(name);
  }
  return names;
}

const SAFARI_ABSENT = new Set(["WEBGL_shader_pixel_local_storage"]);
const SAFARI_ONLY = new Set([
  "EXT_render_snorm",
  "EXT_texture_norm16",
  "KHR_parallel_shader_compile",
  "WEBGL_blend_func_extended",
  "WEBGL_provoking_vertex",
]);

function isSafari(): boolean {
  const host = Reflect.get(globalThis, "__nativium") as
    | { platform?: string }
    | undefined;
  return host?.platform === "ios";
}

function supportedExtensions(s: State): Array<string> {
  if (s.supported != null) return s.supported;
  const available = requestable(s);
  const bit = s.version === 2 ? 2 : 1;
  const absent = isSafari() ? SAFARI_ABSENT : SAFARI_ONLY;
  s.supported = EXTENSION_ORDER.filter(
    ([name, gl, versions]) =>
      (versions & bit) !== 0 &&
      !absent.has(name) &&
      gl.every((item) => available.has(item)),
  ).map(([name]) => name);
  return s.supported;
}

function getExtension(s: State, requested: string): object | null {
  const name = supportedExtensions(s).find(
    (item) => item.toLowerCase() === requested.toLowerCase(),
  );
  if (name == null) return null;
  const existing = s.extensions.get(name);
  if (existing != null) return existing;
  const required = EXTENSION_ORDER.find(([item]) => item === name)?.[1] ?? [];
  for (const gl of required) s.host.requestExtensionANGLE(s.ctx, gl);
  if (name === "WEBGL_depth_texture")
    s.host.requestExtensionANGLE(s.ctx, "GL_OES_packed_depth_stencil");
  else if (
    name === "WEBGL_color_buffer_float" ||
    name === "EXT_color_buffer_float"
  )
    s.host.requestExtensionANGLE(s.ctx, "GL_EXT_float_blend");
  if (
    name === "WEBGL_color_buffer_float" &&
    requestable(s).has("GL_CHROMIUM_color_buffer_float_rgb")
  ) {
    s.host.requestExtensionANGLE(s.ctx, "GL_CHROMIUM_color_buffer_float_rgb");
    FLOAT_RGB.add(s);
  }
  s.host.getError(s.ctx);
  const made = makeExtension(s, name);
  s.extensions.set(name, made);
  return made;
}

function clearValue(type: "f" | "i" | "u", method: string): Impl {
  return (s, [plane, value, offset]) => {
    const list = listOf(value, type, method, s, 1);
    if (list == null) return;
    const start = offset === undefined ? 0 : Number(offset);
    const total = list.byteLength / 4;
    if (start + 4 > total) {
      synthesize(s, C.INVALID_VALUE);
      return;
    }
    const slice = new Uint8Array(list.buffer, list.byteOffset + start * 4, 16);
    const call =
      type === "f"
        ? s.host.framebufferPixelLocalClearValuefvANGLE
        : type === "i"
          ? s.host.framebufferPixelLocalClearValueivANGLE
          : s.host.framebufferPixelLocalClearValueuivANGLE;
    call.call(s.host, s.ctx, Number(plane) | 0, ...bytes(slice));
  };
}

function enumList(value: unknown): Uint32Array {
  const values: Array<number> = Array.from(
    value as Iterable<unknown>,
    (item) => Number(item) >>> 0,
  );
  return new Uint32Array(values);
}

const PLS_CLEAR = new Map<number, "f" | "i" | "u">([
  [0x96_ec, "f"],
  [0x96_ed, "i"],
  [0x96_ee, "u"],
]);

const EXTENSION_IMPL: Record<string, Impl> = {
  framebufferTextureMultiviewOVR: (
    s,
    [target, attachment, texture, level, base, views],
  ) => {
    const name = nameOf(s, texture, "texture");
    if (name == null) return;
    s.host.framebufferTextureMultiviewOVR(
      s.ctx,
      Number(target),
      Number(attachment),
      name,
      Number(level) | 0,
      Number(base) | 0,
      Number(views) | 0,
    );
  },
  isCoherent: (s) =>
    (s.host.getString(s.ctx, C.EXTENSIONS, -1) ?? "").includes(
      "GL_ANGLE_shader_pixel_local_storage_coherent",
    ),
  framebufferTexturePixelLocalStorageWEBGL: (
    s,
    [plane, texture, level, layer, usage],
  ) => {
    const name = nameOf(s, texture, "texture");
    if (name == null) return;
    s.host.framebufferTexturePixelLocalStorageANGLE(
      s.ctx,
      Number(plane) | 0,
      name,
      Number(level) | 0,
      Number(layer) | 0,
      Number(usage) >>> 0,
    );
  },
  framebufferPixelLocalClearValuefvWEBGL: clearValue(
    "f",
    "framebufferPixelLocalClearValuefvWEBGL",
  ),
  framebufferPixelLocalClearValueivWEBGL: clearValue(
    "i",
    "framebufferPixelLocalClearValueivWEBGL",
  ),
  framebufferPixelLocalClearValueuivWEBGL: clearValue(
    "u",
    "framebufferPixelLocalClearValueuivWEBGL",
  ),
  beginPixelLocalStorageWEBGL: (s, [loadops]) => {
    const list = enumList(loadops);
    s.host.beginPixelLocalStorageANGLE(s.ctx, list.length, ...bytes(list));
  },
  endPixelLocalStorageWEBGL: (s, [storeops]) => {
    const list = enumList(storeops);
    s.host.endPixelLocalStorageANGLE(s.ctx, list.length, ...bytes(list));
  },
  pixelLocalStorageBarrierWEBGL: (s) => {
    s.host.pixelLocalStorageBarrierANGLE(s.ctx);
  },
  getFramebufferPixelLocalStorageParameterWEBGL: (s, [plane, pname]) => {
    absorb(s);
    const p = Number(pname);
    const index = Number(plane) | 0;
    const kind = PLS_CLEAR.get(p);
    const out = new ArrayBuffer(16);
    if (kind === "f")
      s.host.getFramebufferPixelLocalStorageParameterfvANGLE(
        s.ctx,
        index,
        p,
        out,
        0,
        16,
      );
    else
      s.host.getFramebufferPixelLocalStorageParameterivANGLE(
        s.ctx,
        index,
        p,
        out,
        0,
        16,
      );
    const error = s.host.getError(s.ctx);
    if (error !== C.NO_ERROR) {
      synthesize(s, error);
      return null;
    }
    if (kind === "f") return new Float32Array(out);
    if (kind === "i") return new Int32Array(out);
    if (kind === "u") return new Uint32Array(out);
    const value = new Int32Array(out)[0] ?? 0;
    if (p === 0x96_e8) return s.textureNames.get(value) ?? null;
    return value;
  },
  drawArraysInstancedANGLE: (s, [mode, first, count, primcount]) => {
    s.host.drawArraysInstancedANGLE(
      s.ctx,
      Number(mode),
      Number(first),
      Number(count),
      Number(primcount),
    );
    drew(s);
  },
  drawElementsInstancedANGLE: (s, [mode, count, type, offset, primcount]) => {
    s.host.drawElementsInstancedANGLE(
      s.ctx,
      Number(mode),
      Number(count),
      Number(type),
      null,
      Math.trunc(Number(offset)),
      0,
      Number(primcount),
    );
    drew(s);
  },
  vertexAttribDivisorANGLE: (s, [index, divisor]) => {
    s.host.vertexAttribDivisorANGLE(s.ctx, Number(index), Number(divisor));
  },
  createVertexArrayOES: (s) => {
    const name = genName(s, s.host.genVertexArraysOES);
    return name === 0
      ? null
      : makeObject(WebGLVertexArrayObjectOES, s.token, "vertexArray", name);
  },
  deleteVertexArrayOES: (s, [array]) => {
    remove(s, array, "vertexArray");
  },
  isVertexArrayOES: (s, [array]) => isLive(s, array, "vertexArray"),
  bindVertexArrayOES: (s, [array]) => {
    bindVertexArray(s, array);
  },
  drawBuffersWEBGL: (s, [buffers]) => {
    const list = listOf(buffers, "u", "drawBuffersWEBGL", s, 0);
    if (list != null) drawBuffers(s, [...(list as Uint32Array)], true);
  },
  loseContext: (s) => {
    loseContext(s, true);
  },
  restoreContext: (s) => {
    restoreContext(s);
  },
  getTranslatedShaderSource: (s, [shader]) => {
    const name = nameOf(s, shader, "shader");
    if (name == null) return "";
    const size = 65_536;
    const out = new ArrayBuffer(size + 4);
    s.host.getTranslatedShaderSourceANGLE(
      s.ctx,
      name,
      size,
      out,
      0,
      4,
      out,
      4,
      size,
    );
    return decode(out, 4, new Int32Array(out, 0, 1)[0] ?? 0);
  },
  clipControlEXT: (s, [origin, depth]) => {
    s.host.clipControlEXT(s.ctx, Number(origin), Number(depth));
  },
  polygonOffsetClampEXT: (s, [factor, units, clamp]) => {
    s.host.polygonOffsetClampEXT(
      s.ctx,
      Number(factor),
      Number(units),
      Number(clamp),
    );
  },
  polygonModeWEBGL: (s, [face, mode]) => {
    s.host.polygonModeANGLE(s.ctx, Number(face), Number(mode));
  },
  provokingVertexWEBGL: (s, [mode]) => {
    s.host.provokingVertexANGLE(s.ctx, Number(mode));
  },
  enableiOES: (s, [target, index]) => {
    s.host.enableiOES(s.ctx, Number(target), Number(index));
  },
  disableiOES: (s, [target, index]) => {
    s.host.disableiOES(s.ctx, Number(target), Number(index));
  },
  blendEquationiOES: (s, [buffer, mode]) => {
    s.host.blendEquationiOES(s.ctx, Number(buffer), Number(mode));
  },
  blendEquationSeparateiOES: (s, [buffer, rgb, alpha]) => {
    s.host.blendEquationSeparateiOES(
      s.ctx,
      Number(buffer),
      Number(rgb),
      Number(alpha),
    );
  },
  blendFunciOES: (s, [buffer, source, destination]) => {
    s.host.blendFunciOES(
      s.ctx,
      Number(buffer),
      Number(source),
      Number(destination),
    );
  },
  blendFuncSeparateiOES: (s, [buffer, a, b, c, d]) => {
    s.host.blendFuncSeparateiOES(
      s.ctx,
      Number(buffer),
      Number(a),
      Number(b),
      Number(c),
      Number(d),
    );
  },
  colorMaskiOES: (s, [buffer, r, g, b, a]) => {
    s.host.colorMaskiOES(
      s.ctx,
      Number(buffer),
      Boolean(r),
      Boolean(g),
      Boolean(b),
      Boolean(a),
    );
  },
  multiDrawArraysWEBGL: (
    s,
    [mode, firsts, firstsOffset, counts, countsOffset, drawcount],
  ) => {
    const n = Number(drawcount) | 0;
    const f = sliceList(
      s,
      listOf(firsts, "i", "multiDrawArraysWEBGL", s, 1) ?? new Int32Array(),
      firstsOffset,
      n,
    );
    const c = sliceList(
      s,
      listOf(counts, "i", "multiDrawArraysWEBGL", s, 3) ?? new Int32Array(),
      countsOffset,
      n,
    );
    if (f == null || c == null) return;
    s.host.multiDrawArraysANGLE(
      s.ctx,
      Number(mode),
      ...bytes(f),
      ...bytes(c),
      n,
    );
    drew(s);
  },
  multiDrawElementsWEBGL: (
    s,
    [mode, counts, countsOffset, type, offsets, offsetsOffset, drawcount],
  ) => {
    const n = Number(drawcount) | 0;
    const c = sliceList(
      s,
      listOf(counts, "i", "multiDrawElementsWEBGL", s, 1) ?? new Int32Array(),
      countsOffset,
      n,
    );
    const o = sliceList(
      s,
      listOf(offsets, "i", "multiDrawElementsWEBGL", s, 4) ?? new Int32Array(),
      offsetsOffset,
      n,
    );
    if (c == null || o == null) return;
    const pointers = new BigUint64Array(n);
    const values = new Int32Array(o.buffer, o.byteOffset, n);
    for (const [index, value] of values.entries())
      pointers[index] = BigInt(Math.max(value, 0));
    s.host.multiDrawElementsANGLE(
      s.ctx,
      Number(mode),
      ...bytes(c),
      Number(type),
      ...bytes(pointers),
      n,
    );
    drew(s);
  },
  multiDrawArraysInstancedWEBGL: (
    s,
    [
      mode,
      firsts,
      firstsOffset,
      counts,
      countsOffset,
      instances,
      instancesOffset,
      drawcount,
    ],
  ) => {
    const n = Number(drawcount) | 0;
    const f = sliceList(
      s,
      listOf(firsts, "i", "multiDrawArraysInstancedWEBGL", s, 1) ??
        new Int32Array(),
      firstsOffset,
      n,
    );
    const c = sliceList(
      s,
      listOf(counts, "i", "multiDrawArraysInstancedWEBGL", s, 3) ??
        new Int32Array(),
      countsOffset,
      n,
    );
    const i = sliceList(
      s,
      listOf(instances, "i", "multiDrawArraysInstancedWEBGL", s, 5) ??
        new Int32Array(),
      instancesOffset,
      n,
    );
    if (f == null || c == null || i == null) return;
    s.host.multiDrawArraysInstancedANGLE(
      s.ctx,
      Number(mode),
      ...bytes(f),
      ...bytes(c),
      ...bytes(i),
      n,
    );
    drew(s);
  },
  multiDrawElementsInstancedWEBGL: (
    s,
    [
      mode,
      counts,
      countsOffset,
      type,
      offsets,
      offsetsOffset,
      instances,
      instancesOffset,
      drawcount,
    ],
  ) => {
    const n = Number(drawcount) | 0;
    const c = sliceList(
      s,
      listOf(counts, "i", "multiDrawElementsInstancedWEBGL", s, 1) ??
        new Int32Array(),
      countsOffset,
      n,
    );
    const o = sliceList(
      s,
      listOf(offsets, "i", "multiDrawElementsInstancedWEBGL", s, 4) ??
        new Int32Array(),
      offsetsOffset,
      n,
    );
    const i = sliceList(
      s,
      listOf(instances, "i", "multiDrawElementsInstancedWEBGL", s, 6) ??
        new Int32Array(),
      instancesOffset,
      n,
    );
    if (c == null || o == null || i == null) return;
    const pointers = new BigUint64Array(n);
    const values = new Int32Array(o.buffer, o.byteOffset, n);
    for (const [index, value] of values.entries())
      pointers[index] = BigInt(Math.max(value, 0));
    s.host.multiDrawElementsInstancedANGLE(
      s.ctx,
      Number(mode),
      ...bytes(c),
      Number(type),
      ...bytes(pointers),
      ...bytes(i),
      n,
    );
    drew(s);
  },
};

const extensionPrototypes = new Map<string, object>();
const extensionOwners = new WeakMap<object, State>();

const TAG_WORDS: Record<string, string> = {
  astc: "ASTC",
  bptc: "BPTC",
  etc: "ETC",
  etc1: "ETC1",
  lod: "LOD",
  rgtc: "RGTC",
  s3tc: "S3TC",
  minmax: "MinMax",
  srgb: "sRGB",
  webgl: "WebGL",
};

function extensionTag(name: string): string {
  const [vendor = "", ...words] = name.split("_");
  let tag = TAG_WORDS[vendor.toLowerCase()] ?? vendor;
  for (const word of words) {
    const lower = word.toLowerCase();
    tag +=
      TAG_WORDS[lower] ?? `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
  }
  return tag;
}

function extensionPrototype(name: string): object {
  const existing = extensionPrototypes.get(name);
  if (existing != null) return existing;
  const prototype: Record<string | symbol, unknown> = {};
  const constants = EXTENSIONS[name]?.constants ?? {};
  const methods = EXTENSIONS[name]?.methods ?? [];
  for (const [key, value] of Object.entries(constants))
    Object.defineProperty(prototype, key, { value, enumerable: true });
  Object.defineProperty(prototype, Symbol.toStringTag, {
    value: extensionTag(name),
    configurable: true,
  });
  for (const method of methods) {
    const impl = EXTENSION_IMPL[method];
    Object.defineProperty(prototype, method, {
      value(this: unknown, ...args: Array<unknown>): unknown {
        const owner = extensionOwners.get(this as object);
        if (owner == null) throw new TypeError("Illegal invocation");
        if (method !== "restoreContext" && owner.isLost)
          return method.startsWith("is")
            ? false
            : method.startsWith("create")
              ? null
              : undefined;
        if (impl == null) return undefined;
        return impl(owner, args);
      },
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  extensionPrototypes.set(name, prototype);
  return prototype;
}

function makeExtension(s: State, name: string): object {
  const made: object = Object.create(extensionPrototype(name)) as object;
  extensionOwners.set(made, s);
  return made;
}

const LOST_OWNER = {};

function lostDefault(name: string): unknown {
  if (name === "isContextLost") return true;
  const creator = CREATORS[name];
  if (creator != null) return makeObject(creator[0], LOST_OWNER, creator[1], 0);
  if (name === "checkFramebufferStatus") return C.FRAMEBUFFER_UNSUPPORTED;
  return failedDefault(name);
}

function failedDefault(name: string): unknown {
  if (name === "getAttribLocation" || name === "getFragDataLocation") return -1;
  if (name === "getUniformBlockIndex") return C.INVALID_INDEX;
  if (name === "clientWaitSync") return C.WAIT_FAILED;
  if (name.startsWith("is")) return false;
  if (
    name === "fenceSync" ||
    name.startsWith("get") ||
    name.startsWith("create")
  )
    return null;
  return undefined;
}

function convert(
  s: State,
  method: string,
  code: string,
  value: unknown,
  index: number,
): unknown {
  const kind = code[0] ?? "*";
  const isOptional = code.endsWith("?");
  if (isOptional && value === undefined) return undefined;
  if (kind === "u") return Number(value) >>> 0;
  if (kind === "i") return Number(value) | 0;
  if (kind === "l") {
    const number = Number(value);
    return Number.isFinite(number) ? Math.trunc(number) : 0;
  }
  if (kind === "f") return Math.fround(Number(value));
  if (kind === "b") return Boolean(value);
  if (kind === "s") {
    if (typeof value === "symbol")
      throw new TypeError("Cannot convert a Symbol value to a string");
    return String(value);
  }
  if (kind === "o" || kind === "O") {
    if (value == null && kind === "o") return null;
    const type = code.slice(1);
    const target =
      type === "WebGLUniformLocation" ? WebGLUniformLocation : CLASSES[type];
    const isMatch =
      target != null &&
      value instanceof target &&
      (type === "WebGLUniformLocation" || entryOf(value) != null);
    if (!isMatch)
      throw new TypeError(
        `Failed to execute '${method}' on '${s.iface}': parameter ${index + 1} is not of type '${type}'.`,
      );
    return value;
  }
  return value;
}

const NAMED = new Map([
  ["bindAttribLocation", 2],
  ["getAttribLocation", 1],
  ["getFragDataLocation", 1],
  ["getUniformBlockIndex", 1],
  ["getUniformLocation", 1],
]);

function attachMethods(
  prototype: object,
  iface: string,
  signatures: Record<string, [number, string | null]>,
): void {
  for (const [name, [required, codes]] of Object.entries(signatures)) {
    const parsed = codes == null || codes === "" ? null : codes.split(",");
    const run = function (this: unknown, ...args: Array<unknown>): unknown {
      if (args.length < required)
        throw new TypeError(
          `Failed to execute '${name}' on '${iface}': ${required} argument${required === 1 ? "" : "s"} required, but only ${args.length} present.`,
        );
      const s = stateOf(this);
      const converted =
        parsed == null
          ? args
          : args.map((value, index) =>
              convert(s, name, parsed[index] ?? "*", value, index),
            );
      if (
        s.isLost &&
        !["getError", "isContextLost", "getExtension"].includes(name)
      )
        return lostDefault(name);
      if (parsed?.[0] === "oWebGLUniformLocation" && converted[0] == null)
        return undefined;
      const limit = NAMED.get(name);
      if (
        limit != null &&
        String(converted[limit]).length > (s.version === 2 ? 1024 : 256)
      ) {
        synthesize(s, C.INVALID_VALUE);
        return failedDefault(name);
      }
      const impl = IMPL[name];
      if (impl != null) return impl(s, converted);
      return passThrough(s, name, converted);
    };
    Object.defineProperty(run, "name", { value: name });
    Object.defineProperty(prototype, name, {
      value: run,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
}

function passThrough(s: State, name: string, args: Array<unknown>): unknown {
  const mapped: Array<unknown> = [s.ctx];
  for (const value of args) {
    if (value instanceof WebGLUniformLocation) {
      const location = locationOf(s, value);
      if (location == null) return failedDefault(name);
      mapped.push(location);
    } else if (value instanceof WebGLObject) {
      const found = nameOf(s, value);
      if (found == null) return failedDefault(name);
      mapped.push(found);
    } else if (value === null) mapped.push(0);
    else mapped.push(value);
  }
  const fn: unknown = Reflect.get(s.host, name);
  if (typeof fn !== "function") return undefined;
  const result: unknown = Reflect.apply(fn, s.host, mapped);
  if (DRAWS.has(name)) drew(s);
  return result;
}

function loseContext(s: State, isManual: boolean): void {
  if (s.isLost) {
    if (isManual) synthesize(s, C.INVALID_OPERATION);
    return;
  }
  s.isLost = true;
  s.reportLost = true;
  s.isRestorable = false;
  s.host.destroy(s.ctx);
  s.ctx = 0;
  setTimeout(() => {
    s.isRestorable = s.target.fire("webglcontextlost");
  }, 0);
}

function restoreContext(s: State): void {
  if (!s.isLost) {
    synthesize(s, C.INVALID_OPERATION);
    return;
  }
  if (!s.isRestorable) return;
  setTimeout(() => {
    if (!s.isLost) return;
    const ctx = s.host.create(s.version, flagsOf(s.attributes), 1, 1);
    if (ctx === 0) return;
    Object.assign(
      s,
      freshState(s.self, s.host, s.version, ctx, s.target, s.attributes),
    );
    initialize(s);
    s.target.fire("webglcontextrestored");
  }, 0);
}

function flagsOf(attributes: Attributes): number {
  let flags = 0;
  if (attributes.alpha) flags |= FLAG_ALPHA;
  if (attributes.depth) flags |= FLAG_DEPTH;
  if (attributes.stencil) flags |= FLAG_STENCIL;
  if (attributes.antialias) flags |= FLAG_ANTIALIAS;
  if (attributes.preserveDrawingBuffer) flags |= FLAG_PRESERVE;
  return flags;
}

function freshState(
  self: object,
  host: GLHost,
  version: 1 | 2,
  ctx: number,
  target: GLTarget,
  attributes: Attributes,
): State {
  const elementBindings = new WeakMap<object, Binding>();
  const state: State = {
    self,
    host,
    version,
    iface: version === 2 ? "WebGL2RenderingContext" : "WebGLRenderingContext",
    ctx,
    target,
    attributes,
    fbo: 0,
    width: 0,
    height: 0,
    isLost: false,
    isRestorable: false,
    reportLost: false,
    errors: [],
    scratch: new ArrayBuffer(4096),
    array: null,
    framebuffer: null,
    readFramebuffer: null,
    renderbuffer: null,
    program: null,
    unit: 0,
    textures: [],
    samplers: [],
    buffers: new Map(),
    indexed: new Map(),
    transformFeedback: null,
    vertexArray: null,
    elements: elementBindings,
    defaultElements: null,
    queries: new Map(),
    textureNames: new Map(),
    flipY: false,
    premultiply: false,
    colorspace: BROWSER_DEFAULT_WEBGL,
    depthTest: false,
    stencilTest: false,
    drawBuffer: BACK,
    format: 0,
    readBuffer: BACK,
    extensions: new Map(),
    supported: null,
    changed: false,
    isComposited: false,
    isStale: false,
    token: {},
    elementBinding() {
      return state.vertexArray == null
        ? state.defaultElements
        : (elementBindings.get(state.vertexArray) ?? null);
    },
    setElementBinding(value: Binding) {
      if (state.vertexArray == null) state.defaultElements = value;
      else elementBindings.set(state.vertexArray, value);
    },
  };
  return state;
}

function resizeDrawingBuffer(s: State, width: number, height: number): void {
  if (s.isLost) return;
  absorb(s);
  const dims = getParameter(s, C.MAX_VIEWPORT_DIMS);
  const [maxWidth = 0, maxHeight = 0] = dims instanceof Int32Array ? dims : [];
  const max = Math.min(
    getInteger(s, C.MAX_RENDERBUFFER_SIZE),
    getInteger(s, C.MAX_TEXTURE_SIZE),
  );
  const w = Math.min(Math.max(width | 0, 1), max, maxWidth);
  const h = Math.min(Math.max(height | 0, 1), max, maxHeight);
  s.fbo = s.host.resize(s.ctx, w, h, s.format);
  for (let i = 0; i < 8; i++) if (s.host.getError(s.ctx) === C.NO_ERROR) break;
  s.width = w;
  s.height = h;
  if (s.framebuffer == null)
    s.host.bindFramebuffer(
      s.ctx,
      s.version === 2 ? C.DRAW_FRAMEBUFFER : C.FRAMEBUFFER,
      s.fbo,
    );
  if (s.version === 2 && s.readFramebuffer == null)
    s.host.bindFramebuffer(s.ctx, C.READ_FRAMEBUFFER, s.fbo);
  s.changed = true;
  s.target.changed();
}

export class WebGLRenderingContextBase {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw new TypeError("Illegal constructor");
  }

  get canvas(): object {
    return stateOf(this).target.canvas;
  }

  get drawingBufferWidth(): number {
    const s = stateOf(this);
    return s.isLost ? 0 : s.width;
  }

  get drawingBufferHeight(): number {
    const s = stateOf(this);
    return s.isLost ? 0 : s.height;
  }

  get drawingBufferFormat(): number {
    const s = stateOf(this);
    if (s.format !== 0) return s.format;
    return s.attributes.alpha ? C.RGBA8 : C.RGB8;
  }

  get drawingBufferColorSpace(): string {
    return "srgb";
  }

  set drawingBufferColorSpace(_value: string) {}

  get unpackColorSpace(): string {
    return "srgb";
  }

  set unpackColorSpace(_value: string) {}
}

export class WebGLRenderingContext extends WebGLRenderingContextBase {}
export class WebGL2RenderingContext extends WebGLRenderingContextBase {}

const BASE_MEMBERS = Object.entries(
  Object.getOwnPropertyDescriptors(WebGLRenderingContextBase.prototype),
);

for (const type of [WebGLRenderingContext, WebGL2RenderingContext]) {
  for (const [key, descriptor] of BASE_MEMBERS)
    if (key !== "constructor")
      Object.defineProperty(type.prototype, key, descriptor);
  Object.setPrototypeOf(type.prototype, Object.prototype);
  Object.defineProperty(type.prototype, Symbol.toStringTag, {
    value: type.name,
    configurable: true,
  });
}

for (const [name, factory] of Object.entries(CREATORS)) {
  IMPL[name] ??= (s, args) => {
    const kind = factory[1];
    if (kind === "shader") {
      const type = Number(args[0]);
      if (type !== C.VERTEX_SHADER && type !== C.FRAGMENT_SHADER) {
        synthesize(s, C.INVALID_ENUM);
        return null;
      }
    }
    return create(s, name, args);
  };
}

for (const [name, kind] of [
  ["deleteBuffer", "buffer"],
  ["deleteFramebuffer", "framebuffer"],
  ["deleteProgram", "program"],
  ["deleteRenderbuffer", "renderbuffer"],
  ["deleteShader", "shader"],
  ["deleteTexture", "texture"],
  ["deleteQuery", "query"],
  ["deleteSampler", "sampler"],
  ["deleteSync", "sync"],
  ["deleteTransformFeedback", "transformFeedback"],
  ["deleteVertexArray", "vertexArray"],
] as const)
  IMPL[name] = (s, [value]) => {
    remove(s, value, kind);
  };

for (const [name, kind] of [
  ["isBuffer", "buffer"],
  ["isFramebuffer", "framebuffer"],
  ["isProgram", "program"],
  ["isRenderbuffer", "renderbuffer"],
  ["isShader", "shader"],
  ["isTexture", "texture"],
  ["isQuery", "query"],
  ["isSampler", "sampler"],
  ["isSync", "sync"],
  ["isTransformFeedback", "transformFeedback"],
  ["isVertexArray", "vertexArray"],
] as const)
  IMPL[name] = (s, [value]) => isLive(s, value, kind);

IMPL.getParameter = (s, [pname]) => getParameter(s, Number(pname));

for (const name of [
  "vertexAttrib1f",
  "vertexAttrib2f",
  "vertexAttrib3f",
  "vertexAttrib4f",
])
  IMPL[name] = (s, args) => {
    passThrough(s, name, args);
    setAttribType(s, Number(args[0]), "f");
  };

IMPL.checkFramebufferStatus = (s, [target]) => {
  const t = Number(target);
  if (!isFramebufferTarget(s, t)) {
    synthesize(s, C.INVALID_ENUM);
    return 0;
  }
  return s.host.checkFramebufferStatus(s.ctx, t);
};

attachMethods(
  WebGLRenderingContext.prototype,
  "WebGLRenderingContext",
  SIGNATURES1,
);
attachMethods(WebGL2RenderingContext.prototype, "WebGL2RenderingContext", {
  ...SIGNATURES1,
  ...SIGNATURES2,
});

for (const [type, constants] of [
  [WebGLRenderingContext, WEBGL1],
  [WebGL2RenderingContext, { ...WEBGL1, ...WEBGL2 }],
] as const)
  for (const target of [type, type.prototype])
    for (const [key, value] of Object.entries(constants))
      Object.defineProperty(target, key, { value, enumerable: true });

export type ContextOptions = Record<string, unknown>;

function attributesOf(options: unknown): Attributes {
  const isObject = typeof options === "object" && options !== null;
  const isSet = (key: string, isDefault: boolean): boolean => {
    const value: unknown = isObject ? Reflect.get(options, key) : undefined;
    return value === undefined ? isDefault : Boolean(value);
  };
  const preference: unknown = isObject
    ? Reflect.get(options, "powerPreference")
    : undefined;
  return {
    alpha: isSet("alpha", true),
    antialias: isSet("antialias", true),
    depth: isSet("depth", true),
    desynchronized: isSet("desynchronized", false),
    failIfMajorPerformanceCaveat: isSet("failIfMajorPerformanceCaveat", false),
    powerPreference:
      preference === "low-power" || preference === "high-performance"
        ? preference
        : "default",
    premultipliedAlpha: isSet("premultipliedAlpha", true),
    preserveDrawingBuffer: isSet("preserveDrawingBuffer", false),
    stencil: isSet("stencil", false),
    xrCompatible: isSet("xrCompatible", false),
  };
}

function initialize(s: State): void {
  const units = getInteger(s, C.MAX_COMBINED_TEXTURE_IMAGE_UNITS);
  s.textures = Array.from({ length: units }, () => new Map<number, Binding>());
  s.samplers = s.textures.map((): Binding => null);
  resizeDrawingBuffer(s, s.target.width(), s.target.height());
  s.host.viewport(s.ctx, 0, 0, s.width, s.height);
  s.host.scissor(s.ctx, 0, 0, s.width, s.height);
}

export function createContext(
  version: 1 | 2,
  target: GLTarget,
  options: unknown,
): WebGLRenderingContextBase | null {
  const host = hosts.current;
  if (host == null) return null;
  const attributes = attributesOf(options);
  const ctx = host.create(version, flagsOf(attributes), 1, 1);
  if (ctx === 0) return null;
  const made =
    version === 2
      ? new WebGL2RenderingContext(TOKEN)
      : new WebGLRenderingContext(TOKEN);
  const s = freshState(made, host, version, ctx, target, attributes);
  states.set(made, s);
  initialize(s);
  return made;
}

export function resizeContext(
  context: object,
  width: number,
  height: number,
): void {
  const s = states.get(context);
  if (s == null || s.isLost) return;
  if (width === s.width && height === s.height) return;
  resizeDrawingBuffer(s, width, height);
}

export function snapshot(
  context: object,
): {
  pixels: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
} | null {
  const s = states.get(context);
  if (s == null || s.isLost) return null;
  const pixels = new Uint8ClampedArray(s.width * s.height * 4);
  if (!s.host.read(s.ctx, pixels.buffer, 0, pixels.byteLength)) return null;
  const rowBytes = s.width * 4;
  const flipped = flipRows(
    new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength),
    rowBytes,
    rowBytes,
    s.height,
  );
  const out = new Uint8ClampedArray(
    flipped.buffer,
    flipped.byteOffset,
    flipped.byteLength,
  );
  if (!s.attributes.alpha)
    for (let index = 3; index < out.length; index += 4) out[index] = 255;
  else if (s.attributes.premultipliedAlpha)
    for (let index = 0; index < out.length; index += 4) {
      const alpha = out[index + 3] ?? 0;
      if (alpha === 0 || alpha === 255) continue;
      for (let channel = 0; channel < 3; channel++)
        out[index + channel] = Math.min(
          255,
          Math.round(((out[index + channel] ?? 0) * 255) / alpha),
        );
    }
  return { pixels: out, width: s.width, height: s.height };
}

export function present(context: object, canvas = 0): void {
  const s = states.get(context);
  if (s == null || s.isLost || !s.changed) return;
  s.changed = false;
  s.isComposited = true;
  const { alpha, premultipliedAlpha } = s.attributes;
  if (
    canvas !== 0 &&
    (!alpha || premultipliedAlpha) &&
    s.host.present?.(s.ctx, canvas) === true
  ) {
    s.isStale = true;
    s.target.presented(true);
    return;
  }
  s.isStale = false;
  s.target.presented(false);
  const shot = snapshot(context);
  if (shot != null) s.target.publish(shot.pixels, shot.width, shot.height);
  if (!s.attributes.preserveDrawingBuffer) s.host.clearDrawingBuffer(s.ctx);
}

export function publishIfChanged(context: object): void {
  const s = states.get(context);
  if (s == null || s.isLost || !(s.changed || s.isStale)) return;
  const shot = snapshot(context);
  s.isStale = false;
  if (shot != null) s.target.publish(shot.pixels, shot.width, shot.height);
}

export function isWebGLContext(value: unknown): boolean {
  return typeof value === "object" && value !== null && states.has(value);
}
