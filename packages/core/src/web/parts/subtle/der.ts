export const OID = {
  rsa: "2a864886f70d010101",
  ec: "2a8648ce3d0201",
  ed25519: "2b6570",
  x25519: "2b656e",
  mlKem768: "608648016503040402",
  mlKem1024: "608648016503040403",
  mlDsa44: "608648016503040311",
  mlDsa65: "608648016503040312",
  mlDsa87: "608648016503040313",
};

export type Curve = {
  name: string;
  oid: string;
  size: number;
  p: bigint;
  b: bigint;
  n: bigint;
  x: bigint;
  y: bigint;
};

function curve(
  name: string,
  oid: string,
  size: number,
  values: Array<string>,
): Curve {
  const [p = 0n, b = 0n, n = 0n, x = 0n, y = 0n] = values.map((hex) =>
    BigInt(`0x${hex}`),
  );
  return { name, oid, size, p, b, n, x, y };
}

export const CURVES = [
  curve("P-224", "2b81040021", 28, [
    "ffffffffffffffffffffffffffffffff000000000000000000000001",
    "b4050a850c04b3abf54132565044b0b7d7bfd8ba270b39432355ffb4",
    "ffffffffffffffffffffffffffff16a2e0b8f03e13dd29455c5c2a3d",
    "b70e0cbd6bb4bf7f321390b94a03c1d356c21122343280d6115c1d21",
    "bd376388b5f723fb4c22dfe6cd4375a05a07476444d5819985007e34",
  ]),
  curve("P-256", "2a8648ce3d030107", 32, [
    "ffffffff00000001000000000000000000000000ffffffffffffffffffffffff",
    "5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b",
    "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551",
    "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296",
    "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5",
  ]),
  curve("P-384", "2b81040022", 48, [
    "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffff",
    "b3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef",
    "ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973",
    "aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7",
    "3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f",
  ]),
  curve("P-521", "2b81040023", 66, [
    "01ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
    "0051953eb9618e1c9a1f929a21a0b68540eea2da725b99b315f3b8b489918ef109e156193951ec7e937b1652c0bd3bb1bf073573df883d2c34f1ef451fd46b503f00",
    "01fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffa51868783bf2f966b7fcc0148f709a5d03bb5c9b8899c47aebb6fb71e91386409",
    "00c6858e06b70404e9cd9e3ecb662395b4429c648139053fb521f828af606b4d3dbaa14b5e77efe75928fe1dc127a2ffa8de3348b3c1856a429bf97e7e31c2e5bd66",
    "011839296a789a3bc0045c8a5fb42c7d1bd998f54449579b446817afbd17273e662c97ee72995ef42640c550b9013fad0761353c7086a272c24088be94769fd16650",
  ]),
];

function hex(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += byte.toString(16).padStart(2, "0");
  return text;
}

export function concat(...parts: Array<Uint8Array>): Uint8Array {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function toBigInt(bytes: Uint8Array): bigint {
  return bytes.length === 0 ? 0n : BigInt(`0x${hex(bytes)}`);
}

export function fromBigInt(value: bigint, size?: number): Uint8Array {
  let text = value === 0n && size == null ? "" : value.toString(16);
  if (text.length % 2 === 1) text = `0${text}`;
  const length = size ?? text.length / 2;
  const out = new Uint8Array(length);
  const offset = length - text.length / 2;
  for (let index = 0; index < text.length / 2; index++)
    out[offset + index] = Number.parseInt(
      text.slice(index * 2, index * 2 + 2),
      16,
    );
  return out;
}

class Reader {
  private position = 0;
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  get isDone(): boolean {
    return this.position === this.bytes.length;
  }

  get rest(): Uint8Array {
    return this.bytes.subarray(this.position);
  }

  peek(): number | undefined {
    return this.bytes[this.position];
  }

  element(tag: number): Uint8Array | null {
    const { bytes } = this;
    let at = this.position;
    if (bytes[at] !== tag) return null;
    const first = bytes[at + 1];
    if (first == null) return null;
    at += 2;
    let length = first;
    if (first >= 0x80) {
      const count = first & 0x7f;
      if (count === 0 || count > 4 || bytes[at] === 0) return null;
      length = 0;
      for (let index = 0; index < count; index++) {
        const byte = bytes[at + index];
        if (byte == null) return null;
        length = length * 256 + byte;
      }
      at += count;
      if (length < 0x80) return null;
    }
    if (at + length > bytes.length) return null;
    this.position = at + length;
    return bytes.subarray(at, at + length);
  }

  integer(): bigint | null {
    const contents = this.element(0x02);
    if (contents == null || contents.length === 0) return null;
    const [first = 0, second = 0] = contents;
    if (first >= 0x80 || (first === 0 && contents.length > 1 && second < 0x80))
      return null;
    return toBigInt(contents);
  }

  small(): number | null {
    const value = this.integer();
    return value == null || value >= 2n ** 64n ? null : Number(value);
  }
}

function length(size: number): Uint8Array {
  if (size < 0x80) return Uint8Array.of(size);
  const bytes = fromBigInt(BigInt(size));
  return concat(Uint8Array.of(0x80 | bytes.length), bytes);
}

function der(tag: number, ...parts: Array<Uint8Array>): Uint8Array {
  const body = concat(...parts);
  return concat(Uint8Array.of(tag), length(body.length), body);
}

function integer(value: bigint): Uint8Array {
  const bytes = fromBigInt(value);
  const [first = 0x80] = bytes;
  return der(0x02, first >= 0x80 ? concat(Uint8Array.of(0), bytes) : bytes);
}

function oid(value: string): Uint8Array {
  return der(0x06, fromBigInt(BigInt(`0x${value}`), value.length / 2));
}

type KeyInfo = { oid: string; params: Uint8Array; key: Uint8Array };

export function parseSpki(bytes: Uint8Array): KeyInfo | null {
  const outer = new Reader(bytes);
  const spki = outer.element(0x30);
  if (spki == null || !outer.isDone) return null;
  const reader = new Reader(spki);
  const algorithm = reader.element(0x30);
  const key = reader.element(0x03);
  if (algorithm == null || key == null || !reader.isDone) return null;
  const inner = new Reader(algorithm);
  const id = inner.element(0x06);
  if (id == null || key[0] !== 0) return null;
  return { oid: hex(id), params: inner.rest, key: key.subarray(1) };
}

export function parsePkcs8(bytes: Uint8Array): KeyInfo | null {
  const outer = new Reader(bytes);
  const pkcs8 = outer.element(0x30);
  if (pkcs8 == null || !outer.isDone) return null;
  const reader = new Reader(pkcs8);
  if (reader.small() !== 0) return null;
  const algorithm = reader.element(0x30);
  const key = reader.element(0x04);
  if (algorithm == null || key == null) return null;
  const inner = new Reader(algorithm);
  const id = inner.element(0x06);
  if (id == null) return null;
  return { oid: hex(id), params: inner.rest, key };
}

function spki(id: string, params: Uint8Array, key: Uint8Array): Uint8Array {
  return der(
    0x30,
    der(0x30, oid(id), params),
    der(0x03, Uint8Array.of(0), key),
  );
}

function pkcs8(id: string, params: Uint8Array, key: Uint8Array): Uint8Array {
  return der(0x30, integer(0n), der(0x30, oid(id), params), der(0x04, key));
}

const NULL = Uint8Array.of(0x05, 0x00);

export type Rsa = {
  n: bigint;
  e: bigint;
  d?: bigint | undefined;
  p?: bigint | undefined;
  q?: bigint | undefined;
  dp?: bigint | undefined;
  dq?: bigint | undefined;
  qi?: bigint | undefined;
};

function bits(value: bigint): number {
  return value === 0n ? 0 : value.toString(2).length;
}

export function modulusBits(rsa: Rsa): number {
  return bits(rsa.n);
}

function isInverse(a: bigint, inverse: bigint, modulus: bigint): boolean {
  return inverse < modulus && (a * inverse) % modulus === 1n;
}

export function isValidRsa(rsa: Rsa): boolean {
  const { n, e, d, p, q, dp, dq, qi } = rsa;
  const size = bits(n);
  const exponent = bits(e);
  if (
    size > 16_384 ||
    size < 512 ||
    n % 2n === 0n ||
    exponent < 2 ||
    exponent > 33 ||
    e % 2n === 0n
  )
    return false;
  if (d != null && d >= n) return false;
  if (d == null || p == null || q == null) return true;
  if (p >= n || q >= n || p * q !== n) return false;
  const pm1 = p - 1n;
  const qm1 = q - 1n;
  if ((d * e) % pm1 !== 1n || (d * e) % qm1 !== 1n) return false;
  if (dp == null || dq == null || qi == null) return true;
  return isInverse(e, dp, pm1) && isInverse(e, dq, qm1) && isInverse(q, qi, p);
}

export function parseRsaPublic(bytes: Uint8Array): Rsa | null {
  const outer = new Reader(bytes);
  const body = outer.element(0x30);
  if (body == null || !outer.isDone) return null;
  const reader = new Reader(body);
  const n = reader.integer();
  const e = reader.integer();
  if (n == null || e == null || !reader.isDone) return null;
  const rsa = { n, e };
  return isValidRsa(rsa) ? rsa : null;
}

export function parseRsaPrivate(bytes: Uint8Array): Rsa | null {
  const outer = new Reader(bytes);
  const body = outer.element(0x30);
  if (body == null || !outer.isDone) return null;
  const reader = new Reader(body);
  if (reader.small() !== 0) return null;
  const values: Array<bigint> = [];
  for (let index = 0; index < 8; index++) {
    const value = reader.integer();
    if (value == null) return null;
    values.push(value);
  }
  if (!reader.isDone) return null;
  const [n = 0n, e = 0n, d, p, q, dp, dq, qi] = values;
  const rsa = { n, e, d, p, q, dp, dq, qi };
  return isValidRsa(rsa) ? rsa : null;
}

export function hasRsaParams(params: Uint8Array): boolean {
  return params.length === 2 && params[0] === 0x05 && params[1] === 0x00;
}

export function rsaSpki(rsa: Rsa): Uint8Array {
  return spki(OID.rsa, NULL, der(0x30, integer(rsa.n), integer(rsa.e)));
}

export function rsaPkcs8(rsa: Rsa): Uint8Array {
  const { n, e, d = 0n, p = 0n, q = 0n, dp = 0n, dq = 0n, qi = 0n } = rsa;
  const fields = [0n, n, e, d, p, q, dp, dq, qi].map((value) => integer(value));
  return pkcs8(OID.rsa, NULL, der(0x30, ...fields));
}

function mod(value: bigint, modulus: bigint): bigint {
  const rest = value % modulus;
  return rest < 0n ? rest + modulus : rest;
}

function power(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  let square = mod(base, modulus);
  let rest = exponent;
  while (rest > 0n) {
    if (rest & 1n) result = (result * square) % modulus;
    square = (square * square) % modulus;
    rest >>= 1n;
  }
  return result;
}

function inverse(value: bigint, modulus: bigint): bigint {
  let [a, b, x, y] = [mod(value, modulus), modulus, 1n, 0n];
  while (b !== 0n) {
    const quotient = a / b;
    [a, b] = [b, a - quotient * b];
    [x, y] = [y, x - quotient * y];
  }
  return mod(x, modulus);
}

function squareRoot(value: bigint, p: bigint): bigint | null {
  if (value === 0n) return 0n;
  if (power(value, (p - 1n) / 2n, p) !== 1n) return null;
  if (p % 4n === 3n) return power(value, (p + 1n) / 4n, p);
  let q = p - 1n;
  let s = 0n;
  while (q % 2n === 0n) {
    q /= 2n;
    s += 1n;
  }
  let z = 2n;
  while (power(z, (p - 1n) / 2n, p) !== p - 1n) z += 1n;
  let [m, c, t, r] = [
    s,
    power(z, q, p),
    power(value, q, p),
    power(value, (q + 1n) / 2n, p),
  ];
  while (t !== 1n) {
    let i = 0n;
    let probe = t;
    while (probe !== 1n) {
      probe = (probe * probe) % p;
      i += 1n;
    }
    const b = power(c, 2n ** (m - i - 1n), p);
    [m, c, t, r] = [i, (b * b) % p, (t * b * b) % p, (r * b) % p];
  }
  return r;
}

export type Point = { x: bigint; y: bigint };

export function isOnCurve(curve: Curve, point: Point): boolean {
  const { p, b } = curve;
  const { x, y } = point;
  if (x >= p || y >= p) return false;
  return mod(y * y - (x * x * x - 3n * x + b), p) === 0n;
}

export function decodePoint(curve: Curve, bytes: Uint8Array): Point | null {
  const [form] = bytes;
  const size = curve.size;
  if (form === 0x04) {
    if (bytes.length !== 1 + 2 * size) return null;
    const point = {
      x: toBigInt(bytes.subarray(1, 1 + size)),
      y: toBigInt(bytes.subarray(1 + size)),
    };
    return isOnCurve(curve, point) ? point : null;
  }
  if ((form !== 0x02 && form !== 0x03) || bytes.length !== 1 + size)
    return null;
  const x = toBigInt(bytes.subarray(1));
  const { p, b } = curve;
  if (x >= p) return null;
  const root = squareRoot(mod(x * x * x - 3n * x + b, p), p);
  if (root == null) return null;
  const y = (root & 1n) === BigInt(form & 1) ? root : mod(-root, p);
  return { x, y };
}

export function encodePoint(curve: Curve, point: Point): Uint8Array {
  return concat(
    Uint8Array.of(0x04),
    fromBigInt(point.x, curve.size),
    fromBigInt(point.y, curve.size),
  );
}

type Jacobian = [bigint, bigint, bigint];

function double(curve: Curve, [x, y, z]: Jacobian): Jacobian {
  const { p } = curve;
  if (z === 0n || y === 0n) return [1n, 1n, 0n];
  const delta = (z * z) % p;
  const gamma = (y * y) % p;
  const beta = (x * gamma) % p;
  const alpha = mod(3n * (x - delta) * (x + delta), p);
  const x3 = mod(alpha * alpha - 8n * beta, p);
  const z3 = mod((y + z) * (y + z) - gamma - delta, p);
  const y3 = mod(alpha * (4n * beta - x3) - 8n * gamma * gamma, p);
  return [x3, y3, z3];
}

function add(curve: Curve, a: Jacobian, b: Jacobian): Jacobian {
  const { p } = curve;
  const [x1, y1, z1] = a;
  const [x2, y2, z2] = b;
  if (z1 === 0n) return b;
  if (z2 === 0n) return a;
  const z1z1 = (z1 * z1) % p;
  const z2z2 = (z2 * z2) % p;
  const u1 = (x1 * z2z2) % p;
  const u2 = (x2 * z1z1) % p;
  const s1 = (y1 * z2 * z2z2) % p;
  const s2 = (y2 * z1 * z1z1) % p;
  if (u1 === u2) return s1 === s2 ? double(curve, a) : [1n, 1n, 0n];
  const h = mod(u2 - u1, p);
  const r = mod(s2 - s1, p);
  const h2 = (h * h) % p;
  const h3 = (h * h2) % p;
  const u1h2 = (u1 * h2) % p;
  const x3 = mod(r * r - h3 - 2n * u1h2, p);
  const y3 = mod(r * (u1h2 - x3) - s1 * h3, p);
  return [x3, y3, (h * z1 * z2) % p];
}

export function multiplyBase(curve: Curve, scalar: bigint): Point | null {
  let result: Jacobian = [1n, 1n, 0n];
  const base: Jacobian = [curve.x, curve.y, 1n];
  for (const bit of scalar.toString(2)) {
    result = double(curve, result);
    if (bit === "1") result = add(curve, result, base);
  }
  const [x, y, z] = result;
  if (z === 0n) return null;
  const { p } = curve;
  const zi = inverse(z, p);
  const zi2 = (zi * zi) % p;
  return { x: (x * zi2) % p, y: (y * zi2 * zi) % p };
}

export type Ec = { curve: Curve; d?: bigint | undefined; point: Point };

function curveOf(params: Uint8Array): Curve | null {
  const reader = new Reader(params);
  const id = reader.element(0x06);
  if (id == null || !reader.isDone) return null;
  const name = hex(id);
  return CURVES.find((each) => each.oid === name) ?? null;
}

export function parseEcSpki(info: KeyInfo): Ec | null {
  const curve = curveOf(info.params);
  if (curve == null) return null;
  const point = decodePoint(curve, info.key);
  return point == null ? null : { curve, point };
}

function embeddedPoint(curve: Curve, reader: Reader): Point | null {
  const wrapper = reader.element(0xa1);
  if (wrapper == null) return null;
  const inner = new Reader(wrapper);
  const bitString = inner.element(0x03);
  if (bitString?.[0] !== 0 || !inner.isDone) return null;
  return decodePoint(curve, bitString.subarray(1));
}

export function parseEcPkcs8(info: KeyInfo): Ec | null {
  const curve = curveOf(info.params);
  if (curve == null) return null;
  const outer = new Reader(info.key);
  const body = outer.element(0x30);
  if (body == null || !outer.isDone) return null;
  const reader = new Reader(body);
  if (reader.small() !== 1) return null;
  const secret = reader.element(0x04);
  if (secret == null) return null;
  if (reader.peek() === 0xa0) {
    const params = reader.element(0xa0);
    if (params == null || curveOf(params) !== curve) return null;
  }
  const d = toBigInt(secret);
  if (d === 0n || d >= curve.n) return null;
  const derived = multiplyBase(curve, d);
  if (derived == null) return null;
  const point = reader.peek() === 0xa1 ? embeddedPoint(curve, reader) : derived;
  if (!reader.isDone || point?.x !== derived.x || point.y !== derived.y)
    return null;
  return { curve, d, point };
}

export function ecSpki(ec: Ec): Uint8Array {
  return spki(OID.ec, oid(ec.curve.oid), encodePoint(ec.curve, ec.point));
}

export function ecPkcs8(ec: Ec): Uint8Array {
  const { curve, d = 0n, point } = ec;
  const body = der(
    0x30,
    integer(1n),
    der(0x04, fromBigInt(d, curve.size)),
    der(0xa1, der(0x03, Uint8Array.of(0), encodePoint(curve, point))),
  );
  return pkcs8(OID.ec, oid(curve.oid), body);
}

export function parseOkpPkcs8(info: KeyInfo): Uint8Array | null {
  if (info.params.length > 0) return null;
  const reader = new Reader(info.key);
  const seed = reader.element(0x04);
  return seed == null || !reader.isDone || seed.length !== 32 ? null : seed;
}

export function okpPkcs8(id: string, seed: Uint8Array): Uint8Array {
  return pkcs8(id, new Uint8Array(0), der(0x04, seed));
}

export function okpSpki(id: string, key: Uint8Array): Uint8Array {
  return spki(id, new Uint8Array(0), key);
}

export function parseSeedPkcs8(info: KeyInfo, size: number): Uint8Array | null {
  if (info.params.length > 0) return null;
  const reader = new Reader(info.key);
  const seed = reader.element(0x80);
  return seed == null || !reader.isDone || seed.length !== size ? null : seed;
}

export function parseSizedSpki(info: KeyInfo, size: number): Uint8Array | null {
  return info.params.length > 0 || info.key.length !== size ? null : info.key;
}

export function seedPkcs8(id: string, seed: Uint8Array): Uint8Array {
  return pkcs8(id, new Uint8Array(0), der(0x80, seed));
}
