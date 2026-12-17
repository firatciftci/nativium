import { registerHostType } from "./host-types.ts";
import { idl, slotted } from "./idl.ts";

type Matrix = Array<number>;

type Vector = [number, number, number, number];

type Transform = { m: Matrix; full: boolean };

export type TransformOperation =
  | { kind: "translate"; x: number; y: number; z: number }
  | { kind: "scale"; x: number; y: number; z: number }
  | { kind: "rotate"; x: number; y: number; z: number; angle: number }
  | { kind: "skew"; x: number; y: number }
  | { kind: "perspective"; depth: number | null }
  | { kind: "matrix"; values: Array<number> };

export type TransformList =
  | "syntax"
  | "relative"
  | { operations: Array<TransformOperation>; isFlat: boolean };

const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const FLOAT_MAX = 3.4028234663852886e38;
const LENGTH_MAX = 33_554_428;
const OCTANTS: Array<[number, number]> = [
  [0, 1],
  [Math.SQRT1_2, Math.SQRT1_2],
  [1, 0],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [0, -1],
  [-Math.SQRT1_2, -Math.SQRT1_2],
  [-1, 0],
  [-Math.SQRT1_2, Math.SQRT1_2],
];
const float = Math.fround;

function at(m: Matrix, index: number): number {
  return m[index]!;
}

function isNormalFloat(value: number): boolean {
  const single = Math.abs(float(value));
  return single >= 2 ** -126 && single <= FLOAT_MAX;
}

function radians(degrees: number): number {
  return degrees * (Math.PI / 180);
}

function sinCos(degrees: number): [number, number] {
  if (!(degrees > -90_000_000 && degrees < 90_000_000)) {
    const angle = radians(degrees % 360);
    return [Math.sin(angle), Math.cos(angle)];
  }
  const octants = degrees / 45;
  let octant = Math.trunc(octants);
  if (octant === octants) return OCTANTS[octant & 7] ?? [0, 1];
  if (degrees < 0) octant--;
  let reduced = degrees - octant * 45;
  if ((octant & 1) !== 0) reduced = 45 - reduced;
  const angle = radians(reduced);
  let [s, c] = [Math.sin(angle), Math.cos(angle)];
  if (((octant + 1) & 2) !== 0) [s, c] = [c, s];
  if ((octant & 4) !== 0) s = -s;
  if (((octant + 2) & 4) !== 0) c = -c;
  return [s, c];
}

function isPlanar(m: Matrix): boolean {
  return (
    [2, 3, 6, 7, 8, 9, 11, 14].every((index) => at(m, index) === 0) &&
    at(m, 10) === 1 &&
    at(m, 15) === 1
  );
}

function affine(m: Matrix): [number, number, number, number, number, number] {
  return [at(m, 0), at(m, 1), at(m, 4), at(m, 5), at(m, 12), at(m, 13)];
}

function hasPerspective(m: Matrix): boolean {
  return at(m, 3) !== 0 || at(m, 7) !== 0 || at(m, 11) !== 0 || at(m, 15) !== 1;
}

function concat(x: Matrix, y: Matrix): Matrix {
  if (isPlanar(x) && isPlanar(y)) {
    const [a, b, c, d, e, f] = affine(x);
    const [ya, yb, yc, yd, ye, yf] = affine(y);
    return [
      a * ya + c * yb,
      b * ya + d * yb,
      0,
      0,
      a * yc + c * yd,
      b * yc + d * yd,
      0,
      0,
      0,
      0,
      1,
      0,
      a * ye + c * yf + e,
      b * ye + d * yf + f,
      0,
      1,
    ];
  }
  const out: Matrix = [];
  for (let column = 0; column < 4; column++)
    for (let row = 0; row < 4; row++)
      out.push(
        at(x, row) * at(y, column * 4) +
          at(x, 4 + row) * at(y, column * 4 + 1) +
          at(x, 8 + row) * at(y, column * 4 + 2) +
          at(x, 12 + row) * at(y, column * 4 + 3),
      );
  return out;
}

function vector(make: (index: 0 | 1 | 2 | 3) => number): Vector {
  return [make(0), make(1), make(2), make(3)];
}

function times(a: Vector, b: Vector): Vector {
  return vector((index) => a[index] * b[index]);
}

function plus(a: Vector, b: Vector): Vector {
  return vector((index) => a[index] + b[index]);
}

function minus(a: Vector, b: Vector): Vector {
  return vector((index) => a[index] - b[index]);
}

function pairs([a, b, c, d]: Vector): Vector {
  return [b, a, d, c];
}

function halves([a, b, c, d]: Vector): Vector {
  return [c, d, a, b];
}

function inverse4(m: Matrix): Matrix | null {
  const column = (index: number): Vector =>
    vector((row) => at(m, index * 4 + row));
  let [c0, c1, c2, c3] = [column(0), column(1), column(2), column(3)];
  const r0: Vector = [c0[0], c1[0], c2[0], c3[0]];
  const r1: Vector = [c2[1], c3[1], c0[1], c1[1]];
  let r2: Vector = [c0[2], c1[2], c2[2], c3[2]];
  const r3: Vector = [c2[3], c3[3], c0[3], c1[3]];

  let t = pairs(times(r2, r3));
  c0 = times(r1, t);
  c1 = times(r0, t);
  t = halves(t);
  c0 = minus(times(r1, t), c0);
  c1 = halves(minus(times(r0, t), c1));
  t = pairs(times(r1, r2));
  c0 = plus(c0, times(r3, t));
  c3 = times(r0, t);
  t = halves(t);
  c0 = minus(c0, times(r3, t));
  c3 = halves(minus(times(r0, t), c3));
  t = pairs(times(halves(r1), r3));
  r2 = halves(r2);
  c0 = plus(c0, times(r2, t));
  c2 = times(r0, t);
  t = halves(t);
  c0 = minus(c0, times(r2, t));
  const products = times(r0, c0);
  const det = products[0] + products[1] + products[2] + products[3];
  if (!isNormalFloat(det)) return null;
  c2 = halves(minus(times(r0, t), c2));
  t = pairs(times(r0, r1));
  c2 = plus(times(r3, t), c2);
  c3 = minus(times(r2, t), c3);
  t = halves(t);
  c2 = minus(times(r3, t), c2);
  c3 = minus(c3, times(r2, t));
  t = pairs(times(r0, r3));
  c1 = minus(c1, times(r2, t));
  c2 = plus(times(r1, t), c2);
  t = halves(t);
  c1 = plus(times(r2, t), c1);
  c2 = minus(c2, times(r1, t));
  t = pairs(times(r0, r2));
  c1 = plus(times(r3, t), c1);
  c3 = minus(c3, times(r1, t));
  t = halves(t);
  c1 = minus(c1, times(r3, t));
  c3 = plus(times(r1, t), c3);
  const scale = 1 / det;
  return [c0, c1, c2, c3].flatMap((part) => part.map((value) => value * scale));
}

function inverse2(m: Matrix): Matrix | null {
  const [a, b, c, d, e, f] = affine(m);
  const det = a * d - b * c;
  if (!isNormalFloat(det)) return null;
  const scale = 1 / det;
  return [
    d * scale,
    -b * scale,
    0,
    0,
    -c * scale,
    a * scale,
    0,
    0,
    0,
    0,
    1,
    0,
    (c * f - d * e) * scale,
    (b * e - a * f) * scale,
    0,
    1,
  ];
}

function full(t: Transform): Matrix {
  t.full = true;
  return t.m;
}

function axisOf(t: Transform): [number, number, number, number] {
  return [at(t.m, 0), at(t.m, 5), at(t.m, 12), at(t.m, 13)];
}

function preTranslate(m: Matrix, x: number, y: number, z: number): void {
  for (let row = 0; row < 4; row++)
    m[12 + row] =
      at(m, row) * x +
      at(m, 4 + row) * y +
      at(m, 8 + row) * z +
      at(m, 12 + row);
}

function translate2(t: Transform, x: number, y: number): void {
  const { m } = t;
  if (t.full) {
    for (let row = 0; row < 4; row++)
      m[12 + row] = at(m, row) * x + at(m, 4 + row) * y + at(m, 12 + row);
    return;
  }
  m[12] = float(at(m, 12) + float(at(m, 0) * x));
  m[13] = float(at(m, 13) + float(at(m, 5) * y));
}

function translate3(t: Transform, x: number, y: number, z: number): void {
  if (z === 0) translate2(t, x, y);
  else preTranslate(full(t), x, y, z);
}

function scale2(t: Transform, x: number, y: number): void {
  const { m } = t;
  if (t.full) {
    for (let row = 0; row < 4; row++) {
      m[row] = at(m, row) * x;
      m[4 + row] = at(m, 4 + row) * y;
    }
    return;
  }
  m[0] = float(at(m, 0) * x);
  m[5] = float(at(m, 5) * y);
}

function scale3(t: Transform, x: number, y: number, z: number): void {
  if (z === 1) {
    scale2(t, x, y);
    return;
  }
  const m = full(t);
  for (let row = 0; row < 4; row++) {
    m[row] = at(m, row) * x;
    m[4 + row] = at(m, 4 + row) * y;
    m[8 + row] = at(m, 8 + row) * z;
  }
}

function postScale(t: Transform, x: number, y: number): void {
  const { m } = t;
  if (!t.full) {
    m[0] = float(at(m, 0) * x);
    m[5] = float(at(m, 5) * y);
    m[12] = float(at(m, 12) * x);
    m[13] = float(at(m, 13) * y);
    return;
  }
  for (let column = 0; column < 4; column++) {
    m[column * 4] = at(m, column * 4) * x;
    m[column * 4 + 1] = at(m, column * 4 + 1) * y;
  }
}

function postTranslate(t: Transform, x: number, y: number): void {
  const { m } = t;
  if (!t.full) {
    m[12] = float(at(m, 12) + x);
    m[13] = float(at(m, 13) + y);
    return;
  }
  if (!hasPerspective(m)) {
    m[12] = at(m, 12) + x;
    m[13] = at(m, 13) + y;
    return;
  }
  for (let column = 0; column < 4; column++) {
    const w = at(m, column * 4 + 3);
    if (x !== 0) m[column * 4] = at(m, column * 4) + w * x;
    if (y !== 0) m[column * 4 + 1] = at(m, column * 4 + 1) + w * y;
  }
}

function rotateColumns(
  m: Matrix,
  first: number,
  second: number,
  sin: number,
  cos: number,
): void {
  for (let row = 0; row < 4; row++) {
    const a = at(m, first * 4 + row);
    const b = at(m, second * 4 + row);
    m[first * 4 + row] = a * cos + b * sin;
    m[second * 4 + row] = b * cos - a * sin;
  }
}

function rotateAbout(
  t: Transform,
  axisX: number,
  axisY: number,
  axisZ: number,
  degrees: number,
): void {
  const [s, c] = sinCos(degrees);
  if (s === 0 && c === 1) return;
  let [x, y, z] = [axisX, axisY, axisZ];
  const length = x * x + y * y + z * z;
  if (length === 0) return;
  if (length !== 1) {
    const scale = 1 / Math.sqrt(length);
    x *= scale;
    y *= scale;
    z *= scale;
  }
  const m = full(t);
  if (z === 1) rotateColumns(m, 0, 1, s, c);
  else if (y === 1) rotateColumns(m, 2, 0, s, c);
  else if (x === 1) rotateColumns(m, 1, 2, s, c);
  else {
    const C = 1 - c;
    const [xs, ys, zs] = [x * s, y * s, z * s];
    const [xC, yC, zC] = [x * C, y * C, z * C];
    const [xyC, yzC, zxC] = [x * yC, y * zC, z * xC];
    t.m = concat(m, [
      x * xC + c,
      xyC + zs,
      zxC - ys,
      0,
      xyC - zs,
      y * yC + c,
      yzC + xs,
      0,
      zxC + ys,
      yzC - xs,
      z * zC + c,
      0,
      0,
      0,
      0,
      1,
    ]);
  }
}

function isZeroish(value: number): boolean {
  return value === 0 || Number.isNaN(value);
}

function skew(t: Transform, degreesX: number, degreesY: number): void {
  if (isZeroish(degreesX) && isZeroish(degreesY)) return;
  const m = full(t);
  const tanX = Math.tan(radians(degreesX));
  const tanY = Math.tan(radians(degreesY));
  for (let row = 0; row < 4; row++) {
    const a = at(m, row);
    const b = at(m, 4 + row);
    m[row] = a + b * tanY;
    m[4 + row] = b + a * tanX;
  }
}

function preConcat(t: Transform, other: Transform): void {
  if (!other.full) {
    const [x, y, tx, ty] = axisOf(other);
    translate2(t, tx, ty);
    scale2(t, x, y);
    return;
  }
  if (!t.full) {
    const [x, y, tx, ty] = axisOf(t);
    t.m = [...other.m];
    t.full = true;
    postScale(t, x, y);
    postTranslate(t, tx, ty);
    return;
  }
  t.m = concat(t.m, other.m);
}

function postConcat(t: Transform, other: Transform): void {
  if (!other.full) {
    const [x, y, tx, ty] = axisOf(other);
    postScale(t, x, y);
    postTranslate(t, tx, ty);
    return;
  }
  if (!t.full) {
    const [x, y, tx, ty] = axisOf(t);
    t.m = [...other.m];
    t.full = true;
    translate2(t, tx, ty);
    scale2(t, x, y);
    return;
  }
  t.m = concat(other.m, t.m);
}

function inverted(t: Transform): Matrix | null {
  const { m } = t;
  if (t.full) return isPlanar(m) ? inverse2(m) : inverse4(m);
  const [x, y, tx, ty] = axisOf(t);
  if (!isNormalFloat(float(x * y))) return null;
  const sx = float(1 / x);
  const sy = float(1 / y);
  return expand([sx, 0, 0, sy, float(tx * -sx), float(ty * -sy)]);
}

function length(value: number): number {
  return float(Math.min(LENGTH_MAX, Math.max(-LENGTH_MAX, value)));
}

function factor(value: number): number {
  return float(Math.min(FLOAT_MAX, Math.max(-FLOAT_MAX, value)));
}

function applyOperation(t: Transform, operation: TransformOperation): void {
  switch (operation.kind) {
    case "translate": {
      translate3(
        t,
        length(operation.x),
        length(operation.y),
        length(operation.z),
      );
      break;
    }
    case "scale": {
      scale3(t, factor(operation.x), factor(operation.y), factor(operation.z));
      break;
    }
    case "rotate": {
      rotateAbout(t, operation.x, operation.y, operation.z, operation.angle);
      break;
    }
    case "skew": {
      skew(t, operation.x, operation.y);
      break;
    }
    case "perspective": {
      if (operation.depth == null) break;
      const m = full(t);
      const depth = Math.max(1, length(operation.depth));
      for (let row = 0; row < 4; row++)
        m[8 + row] = at(m, 8 + row) + at(m, 12 + row) * (-1 / depth);
      break;
    }
    case "matrix": {
      preConcat(t, { m: expand(operation.values), full: true });
      break;
    }
  }
}

function expand(values: Array<number>): Matrix {
  const list = [...values];
  if (list.length === 16) return list;
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = list;
  return [a, b, 0, 0, c, d, 0, 0, 0, 0, 1, 0, e, f, 0, 1];
}

const points = slotted<{ x: number; y: number; z: number; w: number }>();

export class DOMPointReadOnly {
  static fromPoint(init: {
    x?: number;
    y?: number;
    z?: number;
    w?: number;
  }): DOMPointReadOnly {
    return new this(init.x, init.y, init.z, init.w);
  }

  constructor(x = 0, y = 0, z = 0, w = 1) {
    points.slots.set(this, {
      x: Number(x),
      y: Number(y),
      z: Number(z),
      w: Number(w),
    });
  }

  get x(): number {
    return points.slot(this).x;
  }

  get y(): number {
    return points.slot(this).y;
  }

  get z(): number {
    return points.slot(this).z;
  }

  get w(): number {
    return points.slot(this).w;
  }

  matrixTransform(other: unknown = {}): DOMPoint {
    const state = readInit(
      other,
      "Failed to execute 'matrixTransform' on 'DOMPointReadOnly': ",
    );
    return mapPoint(state, points.slot(this));
  }

  toJSON(): Record<string, number> {
    const { x, y, z, w } = points.slot(this);
    return { x, y, z, w };
  }
}

export class DOMPoint extends DOMPointReadOnly {
  override get x(): number {
    return points.slot(this).x;
  }

  override set x(value: unknown) {
    points.slot(this).x = Number(value);
  }

  override get y(): number {
    return points.slot(this).y;
  }

  override set y(value: unknown) {
    points.slot(this).y = Number(value);
  }

  override get z(): number {
    return points.slot(this).z;
  }

  override set z(value: unknown) {
    points.slot(this).z = Number(value);
  }

  override get w(): number {
    return points.slot(this).w;
  }

  override set w(value: unknown) {
    points.slot(this).w = Number(value);
  }
}

idl(DOMPointReadOnly);
idl(DOMPoint);

for (const Point of [DOMPoint, DOMPointReadOnly])
  registerHostType({
    name: Point.name,
    matches: (value) => value instanceof Point,
    clone: (value) => {
      const { x, y, z, w } = points.slot(value);
      return [x, y, z, w];
    },
    create: ([x = 0, y = 0, z = 0, w = 1]) => new Point(x, y, z, w),
  });

export type DOMRectInit = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
};

type RectValues = [number, number, number, number];

const rects = new WeakMap<DOMRectReadOnly, RectValues>();
const listToken = Symbol("DOMRectList");

function valuesOf(rect: DOMRectReadOnly): RectValues {
  const values = rects.get(rect);
  if (values == null) throw new TypeError("Illegal invocation");
  return values;
}

export class DOMRectReadOnly {
  static fromRect(other: DOMRectInit = {}): DOMRectReadOnly {
    return new this(other.x, other.y, other.width, other.height);
  }

  constructor(
    x: unknown = 0,
    y: unknown = 0,
    width: unknown = 0,
    height: unknown = 0,
  ) {
    rects.set(this, [Number(x), Number(y), Number(width), Number(height)]);
  }

  get x(): number {
    return valuesOf(this)[0];
  }

  get y(): number {
    return valuesOf(this)[1];
  }

  get width(): number {
    return valuesOf(this)[2];
  }

  get height(): number {
    return valuesOf(this)[3];
  }

  get top(): number {
    const [, y, , height] = valuesOf(this);
    return Math.min(y, y + height);
  }

  get right(): number {
    const [x, , width] = valuesOf(this);
    return Math.max(x, x + width);
  }

  get bottom(): number {
    const [, y, , height] = valuesOf(this);
    return Math.max(y, y + height);
  }

  get left(): number {
    const [x, , width] = valuesOf(this);
    return Math.min(x, x + width);
  }

  toJSON(): Record<string, number> {
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height,
      top: this.top,
      right: this.right,
      bottom: this.bottom,
      left: this.left,
    };
  }
}

export class DOMRect extends DOMRectReadOnly {
  static override fromRect(other: DOMRectInit = {}): DOMRect {
    return new this(other.x, other.y, other.width, other.height);
  }

  override get x(): number {
    return valuesOf(this)[0];
  }

  override set x(value: unknown) {
    valuesOf(this)[0] = Number(value);
  }

  override get y(): number {
    return valuesOf(this)[1];
  }

  override set y(value: unknown) {
    valuesOf(this)[1] = Number(value);
  }

  override get width(): number {
    return valuesOf(this)[2];
  }

  override set width(value: unknown) {
    valuesOf(this)[2] = Number(value);
  }

  override get height(): number {
    return valuesOf(this)[3];
  }

  override set height(value: unknown) {
    valuesOf(this)[3] = Number(value);
  }
}

export class DOMRectList {
  readonly [index: number]: DOMRect;

  readonly #rects: Array<DOMRect>;

  constructor(token?: symbol, list: Array<DOMRect> = []) {
    if (token !== listToken)
      throw new TypeError(
        "Failed to construct 'DOMRectList': Illegal constructor",
      );
    this.#rects = list;
    for (const [index, rect] of list.entries())
      Object.defineProperty(this, index, {
        value: rect,
        enumerable: true,
        configurable: true,
      });
  }

  get length(): number {
    return this.#rects.length;
  }

  item(...args: Array<unknown>): DOMRect | null {
    if (args.length === 0)
      throw new TypeError(
        "Failed to execute 'item' on 'DOMRectList': 1 argument required, but only 0 present.",
      );
    return this.#rects[Number(args[0]) >>> 0] ?? null;
  }

  [Symbol.iterator](): IterableIterator<DOMRect> {
    return this.#rects.values();
  }
}

idl(DOMRectReadOnly);
idl(DOMRect);
idl(DOMRectList);

export function rectList(list: Array<DOMRect>): DOMRectList {
  return new DOMRectList(listToken, list);
}

for (const Rect of [DOMRect, DOMRectReadOnly])
  registerHostType({
    name: Rect.name,
    matches: (value) => value instanceof Rect,
    clone: (value) => [...valuesOf(value as DOMRectReadOnly)],
    create: ([x = 0, y = 0, width = 0, height = 0]) =>
      new Rect(x, y, width, height),
  });

type Quad = [DOMPoint, DOMPoint, DOMPoint, DOMPoint];

const quads = slotted<{ points: Quad }>();

function dictionary(
  value: unknown,
  type: string,
  context: string,
): Record<string, unknown> {
  if (value == null) return {};
  if (typeof value !== "object" && typeof value !== "function")
    throw new TypeError(
      `${context}The provided value is not of type '${type}'.`,
    );
  return value as Record<string, unknown>;
}

function member(
  init: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const value = init[key];
  return value === undefined ? fallback : Number(value);
}

function pointFrom(value: unknown, context: string): DOMPoint {
  const init = dictionary(value, "DOMPointInit", context);
  const w = member(init, "w", 1);
  const x = member(init, "x", 0);
  const y = member(init, "y", 0);
  const z = member(init, "z", 0);
  return new DOMPoint(x, y, z, w);
}

export class DOMQuad {
  static fromRect(...args: [other?: unknown]): DOMQuad {
    const init = dictionary(
      args[0],
      "DOMRectInit",
      "Failed to execute 'fromRect' on 'DOMQuad': ",
    );
    const height = member(init, "height", 0);
    const width = member(init, "width", 0);
    const x = member(init, "x", 0);
    const y = member(init, "y", 0);
    return new DOMQuad(
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
    );
  }

  static fromQuad(...args: [other?: unknown]): DOMQuad {
    const context = "Failed to execute 'fromQuad' on 'DOMQuad': ";
    const init = dictionary(args[0], "DOMQuadInit", context);
    const points = ["p1", "p2", "p3", "p4"].map((key) =>
      pointFrom(
        init[key],
        `${context}Failed to read the '${key}' property from 'DOMQuadInit': `,
      ),
    );
    return new DOMQuad(...points);
  }

  constructor(...args: Array<unknown>) {
    const context = "Failed to construct 'DOMQuad': ";
    const [p1, p2, p3, p4] = [0, 1, 2, 3].map((index) =>
      pointFrom(args[index], context),
    ) as Quad;
    quads.slots.set(this, { points: [p1, p2, p3, p4] });
  }

  get p1(): DOMPoint {
    return quads.slot(this).points[0];
  }

  get p2(): DOMPoint {
    return quads.slot(this).points[1];
  }

  get p3(): DOMPoint {
    return quads.slot(this).points[2];
  }

  get p4(): DOMPoint {
    return quads.slot(this).points[3];
  }

  getBounds(): DOMRect {
    const { points } = quads.slot(this);
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    return new DOMRect(
      left,
      top,
      Math.max(...xs) - left,
      Math.max(...ys) - top,
    );
  }

  toJSON(): Record<string, DOMPoint> {
    const [p1, p2, p3, p4] = quads.slot(this).points;
    return { p1, p2, p3, p4 };
  }
}

idl(DOMQuad);

registerHostType({
  name: "DOMQuad",
  matches: (value) => value instanceof DOMQuad,
  clone: (value) =>
    quads
      .slot(value)
      .points.flatMap((point) => [point.x, point.y, point.z, point.w]),
  create: (values) =>
    new DOMQuad(
      ...[0, 4, 8, 12].map((start) => {
        const [x, y, z, w] = values.slice(start, start + 4);
        return { x, y, z, w };
      }),
    ),
});

type MatrixState = { t: Transform; isFlat: boolean };

const SHORT: Array<[string, string, number, number]> = [
  ["a", "m11", 0, 1],
  ["b", "m12", 1, 0],
  ["c", "m21", 4, 0],
  ["d", "m22", 5, 1],
  ["e", "m41", 12, 0],
  ["f", "m42", 13, 0],
];
const DEEP: Array<[string, number, number]> = [
  ["m13", 2, 0],
  ["m14", 3, 0],
  ["m23", 6, 0],
  ["m24", 7, 0],
  ["m31", 8, 0],
  ["m32", 9, 0],
  ["m33", 10, 1],
  ["m34", 11, 0],
  ["m43", 14, 0],
  ["m44", 15, 1],
];
const KEYS = [
  "m11",
  "m12",
  "m13",
  "m14",
  "m21",
  "m22",
  "m23",
  "m24",
  "m31",
  "m32",
  "m33",
  "m34",
  "m41",
  "m42",
  "m43",
  "m44",
];
const SIZE_ERROR =
  "The sequence must contain 6 elements for a 2D matrix or 16 elements for a 3D matrix.";

const matrices = slotted<MatrixState>();

const strings: { parse: ((text: string) => TransformList) | null } = {
  parse: null,
};

function identity(): MatrixState {
  return { t: { m: [...IDENTITY], full: false }, isFlat: true };
}

function copyOf(state: MatrixState): MatrixState {
  return { t: { m: [...state.t.m], full: state.t.full }, isFlat: state.isFlat };
}

function fromValues(values: Array<number>, context: string): MatrixState {
  if (values.length !== 6 && values.length !== 16)
    throw new TypeError(`${context}${SIZE_ERROR}`);
  return { t: { m: expand(values), full: true }, isFlat: values.length === 6 };
}

function isSameValueZero(a: number, b: number): boolean {
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}

function readMember(source: object | null, key: string): number | undefined {
  const member: unknown = source == null ? undefined : Reflect.get(source, key);
  return member === undefined ? undefined : Number(member);
}

function readInit(value: unknown, context: string): MatrixState {
  if (value != null && typeof value !== "object" && typeof value !== "function")
    throw new TypeError(
      `${context}The provided value is not of type 'DOMMatrixInit'.`,
    );
  const source = value ?? null;
  const shorts = SHORT.map(([name]) => readMember(source, name));
  const longs = SHORT.map(([, name]) => readMember(source, name));
  const flag: unknown =
    source == null ? undefined : Reflect.get(source, "is2D");
  const deep = DEEP.map(([name]) => readMember(source, name));
  const m = [...IDENTITY];
  for (const [index, entry] of SHORT.entries()) {
    const first = shorts[index];
    const second = longs[index];
    if (first != null && second != null && !isSameValueZero(first, second))
      throw new TypeError(
        `${context}Property mismatch on matrix initialization.`,
      );
    m[entry[2]] = second ?? first ?? entry[3];
  }
  let isThreeD = false;
  for (const [index, [, slot, fallback]] of DEEP.entries()) {
    const member = deep[index];
    if (member == null) continue;
    m[slot] = member;
    isThreeD ||= member !== fallback;
  }
  const isFlat = flag === undefined ? !isThreeD : Boolean(flag);
  if (isFlat && isThreeD)
    throw new TypeError(
      `${context}The is2D member is set to true but the input matrix is a 3d matrix.`,
    );
  return { t: { m: isFlat ? expand(affine(m)) : m, full: true }, isFlat };
}

function fromText(text: string, context: string): MatrixState {
  if (strings.parse == null)
    throw new TypeError(
      `${context}DOMMatrix can't be constructed with strings on workers.`,
    );
  const state = identity();
  if (text === "") return state;
  const list = strings.parse(text);
  if (list === "syntax")
    throw new DOMException(
      `${context}Failed to parse '${text}'.`,
      "SyntaxError",
    );
  if (list === "relative")
    throw new DOMException(
      `${context}Values must be resolvable at parse time`,
      "SyntaxError",
    );
  for (const operation of list.operations) applyOperation(state.t, operation);
  state.isFlat = list.isFlat;
  return state;
}

function fromArgument(init: unknown, context: string): MatrixState {
  if (init === undefined) return identity();
  if (
    typeof init === "function" ||
    (typeof init === "object" && init !== null)
  ) {
    const iterator: unknown = Reflect.get(init, Symbol.iterator);
    if (iterator != null)
      return fromValues([...(init as Iterable<unknown>)].map(Number), context);
  }
  return fromText(String(init), context);
}

function stateOf(matrix: object): MatrixState {
  return matrices.slot(matrix);
}

function translateState(
  state: MatrixState,
  x: number,
  y: number,
  z: number,
): void {
  if (x === 0 && y === 0 && z === 0) return;
  if (z !== 0) state.isFlat = false;
  if (state.isFlat) translate2(state.t, float(x), float(y));
  else translate3(state.t, float(x), float(y), float(z));
}

function scaleState(
  state: MatrixState,
  x: number,
  maybeY: number | undefined,
  z: number,
  originX: number,
  originY: number,
  originZ: number,
): void {
  const y = maybeY ?? x;
  const hasOrigin = originX !== 0 || originY !== 0 || originZ !== 0;
  if (hasOrigin) translateState(state, originX, originY, originZ);
  if (z !== 1 || originZ !== 0) state.isFlat = false;
  if (x !== 1 || y !== 1 || z !== 1)
    scale3(state.t, float(x), float(y), float(z));
  if (hasOrigin) translateState(state, -originX, -originY, -originZ);
}

function rotateState(
  state: MatrixState,
  first: number,
  second: number | undefined,
  third: number | undefined,
): void {
  const isZ = second === undefined && third === undefined;
  const x = isZ ? 0 : first;
  const y = second ?? 0;
  const z = isZ ? first : (third ?? 0);
  if (z !== 0) rotateAbout(state.t, 0, 0, 1, z);
  if (y !== 0) rotateAbout(state.t, 0, 1, 0, y);
  if (x !== 0) rotateAbout(state.t, 1, 0, 0, x);
  if (x !== 0 || y !== 0) state.isFlat = false;
}

function rotateVectorState(state: MatrixState, x: number, y: number): void {
  rotateAbout(state.t, 0, 0, 1, (Math.atan2(y, x) * 180) / Math.PI);
}

function rotateAxisState(
  state: MatrixState,
  x: number,
  y: number,
  z: number,
  angle: number,
): void {
  rotateAbout(state.t, x, y, z, angle);
  if (x !== 0 || y !== 0) state.isFlat = false;
}

function invertState(state: MatrixState): void {
  const inverse = inverted(state.t);
  if (inverse == null) {
    state.t = { m: IDENTITY.map(() => NaN), full: true };
    state.isFlat = false;
  } else state.t = { m: inverse, full: state.t.full };
}

function multiplyState(
  state: MatrixState,
  other: MatrixState,
  isPre: boolean,
): void {
  if (!other.isFlat) state.isFlat = false;
  if (isPre) postConcat(state.t, other.t);
  else preConcat(state.t, other.t);
}

function setEntry(matrix: object, index: number, value: unknown): void {
  const state = stateOf(matrix);
  const number = Number(value);
  full(state.t)[index] = number;
  const fallback = DEEP.find(([, slot]) => slot === index)?.[2];
  if (fallback != null && number !== fallback) state.isFlat = false;
}

function mapPoint(
  state: MatrixState,
  point: { x: number; y: number; z: number; w: number },
): DOMPoint {
  const { m } = state.t;
  const { x, y, z, w } = point;
  if (z === 0 && w === 1 && state.isFlat)
    return new DOMPoint(
      x * at(m, 0) + y * at(m, 4) + at(m, 12),
      x * at(m, 1) + y * at(m, 5) + at(m, 13),
      0,
      1,
    );
  return new DOMPoint(
    ...vector(
      (row) =>
        x * at(m, row) +
        y * at(m, 4 + row) +
        z * at(m, 8 + row) +
        w * at(m, 12 + row),
    ),
  );
}

function readPoint(value: unknown): {
  x: number;
  y: number;
  z: number;
  w: number;
} {
  const read = (key: string, fallback: number): number => {
    const member: unknown = value == null ? undefined : Reflect.get(value, key);
    return member === undefined ? fallback : Number(member);
  };
  const w = read("w", 1);
  const x = read("x", 0);
  const y = read("y", 0);
  const z = read("z", 0);
  return { x, y, z, w };
}

function fromArray(
  args: Array<unknown>,
  type: string,
  context: string,
): MatrixState {
  const [array] = args;
  if (args.length === 0)
    throw new TypeError(`${context}1 argument required, but only 0 present.`);
  if (
    !ArrayBuffer.isView(array) ||
    Reflect.get(array, Symbol.toStringTag) !== type
  )
    throw new TypeError(`${context}parameter 1 is not of type '${type}'.`);
  return fromValues([...(array as Float64Array)], context);
}

function readOnly(state: MatrixState): DOMMatrixReadOnly {
  const matrix = new DOMMatrixReadOnly();
  matrices.slots.set(matrix, state);
  return matrix;
}

function writable(state: MatrixState): DOMMatrix {
  const matrix = new DOMMatrix();
  matrices.slots.set(matrix, state);
  return matrix;
}

function result(
  state: MatrixState,
  change: (copy: MatrixState) => void,
): DOMMatrix {
  const copy = copyOf(state);
  change(copy);
  return writable(copy);
}

function context(method: string, type: string): string {
  return `Failed to execute '${method}' on '${type}': `;
}

export class DOMMatrixReadOnly {
  static fromMatrix(other: unknown = {}): DOMMatrixReadOnly {
    return readOnly(
      readInit(other, context("fromMatrix", "DOMMatrixReadOnly")),
    );
  }

  static fromFloat32Array(...args: Array<unknown>): DOMMatrixReadOnly {
    const where = context("fromFloat32Array", "DOMMatrixReadOnly");
    return readOnly(fromArray(args, "Float32Array", where));
  }

  static fromFloat64Array(...args: Array<unknown>): DOMMatrixReadOnly {
    const where = context("fromFloat64Array", "DOMMatrixReadOnly");
    return readOnly(fromArray(args, "Float64Array", where));
  }

  constructor(...args: Array<unknown>) {
    const name = this instanceof DOMMatrix ? "DOMMatrix" : "DOMMatrixReadOnly";
    matrices.slots.set(
      this,
      fromArgument(args[0], `Failed to construct '${name}': `),
    );
  }

  get a(): number {
    return at(stateOf(this).t.m, 0);
  }

  get b(): number {
    return at(stateOf(this).t.m, 1);
  }

  get c(): number {
    return at(stateOf(this).t.m, 4);
  }

  get d(): number {
    return at(stateOf(this).t.m, 5);
  }

  get e(): number {
    return at(stateOf(this).t.m, 12);
  }

  get f(): number {
    return at(stateOf(this).t.m, 13);
  }

  get m11(): number {
    return at(stateOf(this).t.m, 0);
  }

  get m12(): number {
    return at(stateOf(this).t.m, 1);
  }

  get m13(): number {
    return at(stateOf(this).t.m, 2);
  }

  get m14(): number {
    return at(stateOf(this).t.m, 3);
  }

  get m21(): number {
    return at(stateOf(this).t.m, 4);
  }

  get m22(): number {
    return at(stateOf(this).t.m, 5);
  }

  get m23(): number {
    return at(stateOf(this).t.m, 6);
  }

  get m24(): number {
    return at(stateOf(this).t.m, 7);
  }

  get m31(): number {
    return at(stateOf(this).t.m, 8);
  }

  get m32(): number {
    return at(stateOf(this).t.m, 9);
  }

  get m33(): number {
    return at(stateOf(this).t.m, 10);
  }

  get m34(): number {
    return at(stateOf(this).t.m, 11);
  }

  get m41(): number {
    return at(stateOf(this).t.m, 12);
  }

  get m42(): number {
    return at(stateOf(this).t.m, 13);
  }

  get m43(): number {
    return at(stateOf(this).t.m, 14);
  }

  get m44(): number {
    return at(stateOf(this).t.m, 15);
  }

  get is2D(): boolean {
    return stateOf(this).isFlat;
  }

  get isIdentity(): boolean {
    const { m } = stateOf(this).t;
    return IDENTITY.every((value, index) => at(m, index) === value);
  }

  translate(tx = 0, ty = 0, tz = 0): DOMMatrix {
    const [x, y, z] = [Number(tx), Number(ty), Number(tz)];
    return result(stateOf(this), (state) => {
      translateState(state, x, y, z);
    });
  }

  scale(
    scaleX = 1,
    scaleY?: unknown,
    scaleZ = 1,
    originX = 0,
    originY = 0,
    originZ = 0,
  ): DOMMatrix {
    const values = [scaleX, scaleZ, originX, originY, originZ].map(Number);
    const y = scaleY === undefined ? undefined : Number(scaleY);
    return result(stateOf(this), (state) => {
      const [x = 1, z = 1, ox = 0, oy = 0, oz = 0] = values;
      scaleState(state, x, y, z, ox, oy, oz);
    });
  }

  scaleNonUniform(scaleX = 1, scaleY = 1): DOMMatrix {
    const [x, y] = [Number(scaleX), Number(scaleY)];
    return result(stateOf(this), (state) => {
      scaleState(state, x, y, 1, 0, 0, 0);
    });
  }

  scale3d(scale = 1, originX = 0, originY = 0, originZ = 0): DOMMatrix {
    const [s = 1, ox = 0, oy = 0, oz = 0] = [
      scale,
      originX,
      originY,
      originZ,
    ].map(Number);
    return result(stateOf(this), (state) => {
      scaleState(state, s, s, s, ox, oy, oz);
    });
  }

  rotate(rotX = 0, rotY?: unknown, rotZ?: unknown): DOMMatrix {
    const x = Number(rotX);
    const y = rotY === undefined ? undefined : Number(rotY);
    const z = rotZ === undefined ? undefined : Number(rotZ);
    return result(stateOf(this), (state) => {
      rotateState(state, x, y, z);
    });
  }

  rotateFromVector(x = 0, y = 0): DOMMatrix {
    const [vx, vy] = [Number(x), Number(y)];
    return result(stateOf(this), (state) => {
      rotateVectorState(state, vx, vy);
    });
  }

  rotateAxisAngle(x = 0, y = 0, z = 0, angle = 0): DOMMatrix {
    const [ax = 0, ay = 0, az = 0, degrees = 0] = [x, y, z, angle].map(Number);
    return result(stateOf(this), (state) => {
      rotateAxisState(state, ax, ay, az, degrees);
    });
  }

  skewX(sx = 0): DOMMatrix {
    const angle = Number(sx);
    return result(stateOf(this), (state) => {
      skew(state.t, angle, 0);
    });
  }

  skewY(sy = 0): DOMMatrix {
    const angle = Number(sy);
    return result(stateOf(this), (state) => {
      skew(state.t, 0, angle);
    });
  }

  multiply(other: unknown = {}): DOMMatrix {
    const state = stateOf(this);
    const right = readInit(other, context("multiply", "DOMMatrixReadOnly"));
    return result(state, (copy) => {
      multiplyState(copy, right, false);
    });
  }

  flipX(): DOMMatrix {
    return flipped(this, 0);
  }

  flipY(): DOMMatrix {
    return flipped(this, 4);
  }

  inverse(): DOMMatrix {
    return result(stateOf(this), invertState);
  }

  transformPoint(point: unknown = {}): DOMPoint {
    return mapPoint(stateOf(this), readPoint(point));
  }

  toFloat32Array(): Float32Array {
    return Float32Array.from(stateOf(this).t.m);
  }

  toFloat64Array(): Float64Array {
    return Float64Array.from(stateOf(this).t.m);
  }

  toJSON(): Record<string, number | boolean> {
    const { m } = stateOf(this).t;
    const out: Record<string, number | boolean> = {};
    for (const [name, , slot] of SHORT) out[name] = at(m, slot);
    for (const [index, key] of KEYS.entries()) out[key] = at(m, index);
    out.is2D = this.is2D;
    out.isIdentity = this.isIdentity;
    return out;
  }
}

function flipped(matrix: DOMMatrixReadOnly, start: number): DOMMatrix {
  const state = copyOf(stateOf(matrix));
  const m = full(state.t);
  for (let index = start; index < start + 4; index++) m[index] = -at(m, index);
  return writable(state);
}

export class DOMMatrix extends DOMMatrixReadOnly {
  static override fromMatrix(other: unknown = {}): DOMMatrix {
    return writable(readInit(other, context("fromMatrix", "DOMMatrix")));
  }

  static override fromFloat32Array(...args: Array<unknown>): DOMMatrix {
    const where = context("fromFloat32Array", "DOMMatrix");
    return writable(fromArray(args, "Float32Array", where));
  }

  static override fromFloat64Array(...args: Array<unknown>): DOMMatrix {
    const where = context("fromFloat64Array", "DOMMatrix");
    return writable(fromArray(args, "Float64Array", where));
  }

  override get a(): number {
    return at(stateOf(this).t.m, 0);
  }

  override set a(value: unknown) {
    setEntry(this, 0, value);
  }

  override get b(): number {
    return at(stateOf(this).t.m, 1);
  }

  override set b(value: unknown) {
    setEntry(this, 1, value);
  }

  override get c(): number {
    return at(stateOf(this).t.m, 4);
  }

  override set c(value: unknown) {
    setEntry(this, 4, value);
  }

  override get d(): number {
    return at(stateOf(this).t.m, 5);
  }

  override set d(value: unknown) {
    setEntry(this, 5, value);
  }

  override get e(): number {
    return at(stateOf(this).t.m, 12);
  }

  override set e(value: unknown) {
    setEntry(this, 12, value);
  }

  override get f(): number {
    return at(stateOf(this).t.m, 13);
  }

  override set f(value: unknown) {
    setEntry(this, 13, value);
  }

  override get m11(): number {
    return at(stateOf(this).t.m, 0);
  }

  override set m11(value: unknown) {
    setEntry(this, 0, value);
  }

  override get m12(): number {
    return at(stateOf(this).t.m, 1);
  }

  override set m12(value: unknown) {
    setEntry(this, 1, value);
  }

  override get m13(): number {
    return at(stateOf(this).t.m, 2);
  }

  override set m13(value: unknown) {
    setEntry(this, 2, value);
  }

  override get m14(): number {
    return at(stateOf(this).t.m, 3);
  }

  override set m14(value: unknown) {
    setEntry(this, 3, value);
  }

  override get m21(): number {
    return at(stateOf(this).t.m, 4);
  }

  override set m21(value: unknown) {
    setEntry(this, 4, value);
  }

  override get m22(): number {
    return at(stateOf(this).t.m, 5);
  }

  override set m22(value: unknown) {
    setEntry(this, 5, value);
  }

  override get m23(): number {
    return at(stateOf(this).t.m, 6);
  }

  override set m23(value: unknown) {
    setEntry(this, 6, value);
  }

  override get m24(): number {
    return at(stateOf(this).t.m, 7);
  }

  override set m24(value: unknown) {
    setEntry(this, 7, value);
  }

  override get m31(): number {
    return at(stateOf(this).t.m, 8);
  }

  override set m31(value: unknown) {
    setEntry(this, 8, value);
  }

  override get m32(): number {
    return at(stateOf(this).t.m, 9);
  }

  override set m32(value: unknown) {
    setEntry(this, 9, value);
  }

  override get m33(): number {
    return at(stateOf(this).t.m, 10);
  }

  override set m33(value: unknown) {
    setEntry(this, 10, value);
  }

  override get m34(): number {
    return at(stateOf(this).t.m, 11);
  }

  override set m34(value: unknown) {
    setEntry(this, 11, value);
  }

  override get m41(): number {
    return at(stateOf(this).t.m, 12);
  }

  override set m41(value: unknown) {
    setEntry(this, 12, value);
  }

  override get m42(): number {
    return at(stateOf(this).t.m, 13);
  }

  override set m42(value: unknown) {
    setEntry(this, 13, value);
  }

  override get m43(): number {
    return at(stateOf(this).t.m, 14);
  }

  override set m43(value: unknown) {
    setEntry(this, 14, value);
  }

  override get m44(): number {
    return at(stateOf(this).t.m, 15);
  }

  override set m44(value: unknown) {
    setEntry(this, 15, value);
  }

  multiplySelf(other: unknown = {}): this {
    const right = readInit(other, context("multiplySelf", "DOMMatrix"));
    multiplyState(stateOf(this), right, false);
    return this;
  }

  preMultiplySelf(other: unknown = {}): this {
    const left = readInit(other, context("preMultiplySelf", "DOMMatrix"));
    multiplyState(stateOf(this), left, true);
    return this;
  }

  translateSelf(tx = 0, ty = 0, tz = 0): this {
    translateState(stateOf(this), Number(tx), Number(ty), Number(tz));
    return this;
  }

  scaleSelf(
    scaleX = 1,
    scaleY?: unknown,
    scaleZ = 1,
    originX = 0,
    originY = 0,
    originZ = 0,
  ): this {
    const [x = 1, z = 1, ox = 0, oy = 0, oz = 0] = [
      scaleX,
      scaleZ,
      originX,
      originY,
      originZ,
    ].map(Number);
    const y = scaleY === undefined ? undefined : Number(scaleY);
    scaleState(stateOf(this), x, y, z, ox, oy, oz);
    return this;
  }

  scale3dSelf(scale = 1, originX = 0, originY = 0, originZ = 0): this {
    const [s = 1, ox = 0, oy = 0, oz = 0] = [
      scale,
      originX,
      originY,
      originZ,
    ].map(Number);
    scaleState(stateOf(this), s, s, s, ox, oy, oz);
    return this;
  }

  rotateSelf(rotX = 0, rotY?: unknown, rotZ?: unknown): this {
    rotateState(
      stateOf(this),
      Number(rotX),
      rotY === undefined ? undefined : Number(rotY),
      rotZ === undefined ? undefined : Number(rotZ),
    );
    return this;
  }

  rotateFromVectorSelf(x = 0, y = 0): this {
    rotateVectorState(stateOf(this), Number(x), Number(y));
    return this;
  }

  rotateAxisAngleSelf(x = 0, y = 0, z = 0, angle = 0): this {
    const [ax = 0, ay = 0, az = 0, degrees = 0] = [x, y, z, angle].map(Number);
    rotateAxisState(stateOf(this), ax, ay, az, degrees);
    return this;
  }

  skewXSelf(sx = 0): this {
    skew(stateOf(this).t, Number(sx), 0);
    return this;
  }

  skewYSelf(sy = 0): this {
    skew(stateOf(this).t, 0, Number(sy));
    return this;
  }

  invertSelf(): this {
    invertState(stateOf(this));
    return this;
  }
}

idl(DOMMatrixReadOnly);
idl(DOMMatrix);

for (const Type of [DOMMatrix, DOMMatrixReadOnly])
  registerHostType({
    name: Type.name,
    matches: (value) => value instanceof Type,
    clone: (value) => {
      const { t, isFlat } = stateOf(value);
      return isFlat ? affine(t.m) : [...t.m];
    },
    create: (values) => new Type(values),
  });

export function setMatrix2D(matrix: DOMMatrixReadOnly, is2D: boolean): void {
  stateOf(matrix).isFlat = is2D;
}

function serialize(this: object): string {
  const { t, isFlat } = stateOf(this);
  if (t.m.some((value) => !Number.isFinite(value)))
    throw new DOMException(
      `${context("toString", "DOMMatrixReadOnly")}DOMMatrix cannot be serialized with NaN or Infinity values.`,
      "InvalidStateError",
    );
  return isFlat
    ? `matrix(${affine(t.m).join(", ")})`
    : `matrix3d(${t.m.join(", ")})`;
}

function setMatrixValue(this: object, ...args: Array<unknown>): object {
  const where = context("setMatrixValue", "DOMMatrix");
  if (args.length === 0)
    throw new TypeError(`${where}1 argument required, but only 0 present.`);
  Object.assign(stateOf(this), fromText(String(args[0]), where));
  return this;
}

export function installMatrixStrings(
  parse: (text: string) => TransformList,
): void {
  strings.parse = parse;
  Object.defineProperty(setMatrixValue, "length", { value: 1 });
  Object.defineProperty(serialize, "name", { value: "toString" });
  for (const [target, name, value] of [
    [DOMMatrixReadOnly.prototype, "toString", serialize],
    [DOMMatrix.prototype, "setMatrixValue", setMatrixValue],
  ] as const)
    Object.defineProperty(target, name, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
}

export function matrixInit(value: unknown): Array<number> {
  if (value instanceof DOMMatrixReadOnly) return affine(stateOf(value).t.m);
  const init = (value ?? {}) as Partial<Record<string, number>>;
  for (const [short, long] of SHORT) {
    const first = init[short];
    const second = init[long];
    if (first != null && second != null && !isSameValueZero(first, second))
      throw new TypeError(
        `Failed to execute 'setTransform' on 'CanvasRenderingContext2D': The '${short}' property should equal the '${long}' property.`,
      );
  }
  return SHORT.map((entry) => init[entry[0]] ?? init[entry[1]] ?? entry[3]);
}
