import type { TransformList, TransformOperation } from "#web/geometry";
import { once } from "#once";
import { interfaces, SNElement } from "#renderer";
import { DOMMatrix, installMatrixStrings } from "#web/geometry";
import type { Property } from "./css-properties.ts";
import type { CSSStyleDeclaration } from "./style.ts";
import type { CSSTransformComponent, Token } from "./typed-om.ts";
import { keywordSets, resolve } from "./css-properties.ts";
import { setTyped, sourceValue } from "./style.ts";
import {
  baseOf,
  categoryOf,
  CLOSE,
  CSSImageValue,
  CSSKeywordValue,
  CSSMathNegate,
  CSSMathSum,
  CSSMatrixComponent,
  CSSNumericValue,
  cssomText,
  CSSPerspective,
  CSSPositionValue,
  CSSRotate,
  CSSScale,
  CSSSkew,
  CSSSkewX,
  CSSSkewY,
  CSSStyleValue,
  CSSTransformValue,
  CSSTranslate,
  CSSUnitValue,
  CSSUnparsedValue,
  CSSVariableReferenceValue,
  imageValue,
  isLengthOrPercent,
  knownKeywords,
  missing,
  ownerOf,
  parseMath,
  significant,
  splitArgs,
  tokenize,
  typedOmGlobals,
  unsupported,
  webIdl,
} from "./typed-om.ts";

const WIDE = new Set(["inherit", "initial", "unset", "revert", "revert-layer"]);

const LETTERS: Record<string, string> = {
  length: "L",
  percent: "P",
  number: "N",
  angle: "A",
  time: "T",
  flex: "F",
  resolution: "D",
};

const MATH_FUNCTIONS = new Set(["calc", "-webkit-calc", "min", "max", "clamp"]);

const known = once(
  () =>
    new Set([
      ...WIDE,
      ...keywordSets()
        .flatMap((set) => [...set])
        .filter((word) => word !== "*"),
    ]),
);

knownKeywords.has = (keyword) => known().has(keyword);

function hasFlag(property: Property, flag: string): boolean {
  return property.flags.includes(flag);
}

function isAnyKeyword(property: Property): boolean {
  return property.keywords.has("*");
}

function quoted(text: string): string {
  return `"${text.replaceAll(/["\\]/g, String.raw`\$&`)}"`;
}

function tokenText(token: Token): string {
  switch (token.type) {
    case "space": {
      return " ";
    }
    case "comma": {
      return ",";
    }
    case "number": {
      return token.raw;
    }
    case "hash": {
      return `#${token.value}`;
    }
    case "string": {
      return quoted(token.value);
    }
    case "url": {
      return `url(${token.value})`;
    }
    case "function": {
      return `${token.name}(${serialize(token.args)})`;
    }
    case "block": {
      return `${token.open}${serialize(token.args)}${CLOSE[token.open] ?? ""}`;
    }
    default: {
      return token.value;
    }
  }
}

function serialize(tokens: Array<Token>): string {
  return tokens.map((token) => tokenText(token)).join("");
}

function trim(tokens: Array<Token>): Array<Token> {
  let start = 0;
  let end = tokens.length;
  while (start < end && tokens[start]?.type === "space") start += 1;
  while (end > start && tokens[end - 1]?.type === "space") end -= 1;
  return tokens.slice(start, end);
}

function isVariable(token: Token): boolean {
  return token.type === "function" && token.name.toLowerCase() === "var";
}

function hasVariable(tokens: Array<Token>): boolean {
  return tokens.some(
    (token) =>
      isVariable(token) ||
      ((token.type === "function" || token.type === "block") &&
        hasVariable(token.args)),
  );
}

function reference(token: Token): CSSVariableReferenceValue | null {
  if (token.type !== "function") return null;
  const comma = token.args.findIndex((item) => item.type === "comma");
  const head = comma === -1 ? token.args : token.args.slice(0, comma);
  const [name, extra] = significant(head);
  if (extra != null || name?.type !== "ident" || !name.value.startsWith("--"))
    return null;
  const rest = comma === -1 ? [] : token.args.slice(comma + 1);
  return new CSSVariableReferenceValue(
    name.value,
    rest.length === 0 ? undefined : unparsed(rest),
  );
}

function unparsed(tokens: Array<Token>): CSSUnparsedValue {
  const members: Array<string | CSSVariableReferenceValue> = [];
  const push = (text: string): void => {
    const last = members.at(-1);
    if (typeof last === "string") members[members.length - 1] = last + text;
    else members.push(text);
  };
  const walk = (list: Array<Token>): void => {
    for (const token of list) {
      const variable = isVariable(token) ? reference(token) : null;
      if (variable != null) members.push(variable);
      else if (token.type === "function" || token.type === "block") {
        push(token.type === "function" ? `${token.name}(` : token.open);
        walk(token.args);
        push(token.type === "function" ? ")" : (CLOSE[token.open] ?? ""));
      } else push(tokenText(token));
    }
  };
  walk(tokens);
  return new CSSUnparsedValue(members);
}

function isInRange(property: Property, value: number, unit: string): boolean {
  if (value < 0 && hasFlag(property, "+")) return false;
  if (unit !== "number") return true;
  if (Math.trunc(value) !== value && hasFlag(property, "i")) return false;
  if (value < 1 && hasFlag(property, "1")) return false;
  return !(value > 1000 && hasFlag(property, "k"));
}

function isFraction(property: Property, unit: string): boolean {
  return (
    unit === "percent" &&
    hasFlag(property, "N") &&
    hasFlag(property, "P") &&
    !hasFlag(property, "L")
  );
}

function numberValue(
  property: Property,
  token: Extract<Token, { type: "number" }>,
): CSSStyleValue | null {
  const { value, unit } = token;
  const category = categoryOf(unit);
  const letter = category == null ? null : LETTERS[category];
  if (letter == null) return null;
  const isZeroLength =
    value === 0 && unit === "number" && !hasFlag(property, "N");
  if (isZeroLength && hasFlag(property, "L")) return new CSSUnitValue(0, "px");
  if (isZeroLength && hasFlag(property, "l"))
    return unsupported(token.raw, property.name);
  if (isFraction(property, unit))
    return isInRange(property, value, "number")
      ? new CSSUnitValue(value / 100, "number")
      : null;
  if (hasFlag(property, letter))
    return isInRange(property, value, unit)
      ? new CSSUnitValue(value, unit)
      : null;
  return hasFlag(property, letter.toLowerCase())
    ? unsupported(token.raw, property.name)
    : null;
}

function numericValue(
  property: Property,
  value: CSSNumericValue,
): CSSStyleValue | null {
  const base = baseOf(value);
  const letter = base == null ? null : LETTERS[base];
  if (letter != null && hasFlag(property, letter)) return value;
  if (base == null && isLengthOrPercent(value))
    return hasFlag(property, "L") && hasFlag(property, "P") ? value : null;
  return letter != null && hasFlag(property, letter.toLowerCase())
    ? unsupported(cssomText(value), property.name)
    : null;
}

function urlOf(token: Token): string | null {
  if (token.type === "url") return token.value;
  if (token.type !== "function" || token.name.toLowerCase() !== "url")
    return null;
  const [text, extra] = significant(token.args);
  return extra == null && text?.type === "string" ? text.value : null;
}

function urlValue(property: Property, url: string): CSSStyleValue | null {
  const text = `url(${quoted(url)})`;
  if (hasFlag(property, "I")) return imageValue(text);
  return hasFlag(property, "u") ? unsupported(text, property.name) : null;
}

function identValue(property: Property, ident: string): CSSStyleValue | null {
  const lower = ident.toLowerCase();
  if (isAnyKeyword(property)) return new CSSKeywordValue(ident);
  if (property.keywords.has(lower)) return new CSSKeywordValue(lower);
  return hasFlag(property, "w") || hasFlag(property, "c")
    ? unsupported(ident, property.name)
    : null;
}

function functionValue(property: Property, token: Token): CSSStyleValue | null {
  if (token.type !== "function") return null;
  if (MATH_FUNCTIONS.has(token.name.toLowerCase())) {
    const value = parseMath(token);
    return value == null ? null : numericValue(property, value);
  }
  return hasFlag(property, "X")
    ? null
    : unsupported(tokenText(token), property.name);
}

function single(property: Property, token: Token): CSSStyleValue | null {
  const url = urlOf(token);
  if (url != null) return urlValue(property, url);
  if (token.type === "number") return numberValue(property, token);
  if (token.type === "ident") return identValue(property, token.value);
  if (token.type === "function") return functionValue(property, token);
  const flag = { string: "q", hash: "c" }[token.type as string];
  return flag != null && hasFlag(property, flag)
    ? unsupported(tokenText(token), property.name)
    : null;
}

function numeric(token: Token | undefined): CSSNumericValue | null {
  if (token?.type === "number")
    return categoryOf(token.unit) == null
      ? null
      : new CSSUnitValue(token.value, token.unit);
  return token == null ? null : parseMath(token);
}

function zero(
  value: CSSNumericValue | null,
  unit: string,
): CSSNumericValue | null {
  return value instanceof CSSUnitValue &&
    value.unit === "number" &&
    value.value === 0
    ? new CSSUnitValue(0, unit)
    : value;
}

function factor(value: CSSNumericValue | null): CSSNumericValue | null {
  return value instanceof CSSUnitValue && value.unit === "percent"
    ? new CSSUnitValue(value.value / 100, "number")
    : value;
}

function matrixArgs(values: Array<CSSNumericValue | null>): Array<number> {
  return values.map((value) => {
    if (!(value instanceof CSSUnitValue) || value.unit !== "number")
      throw new TypeError("Invalid matrix");
    return value.value;
  });
}

function component(token: Token): CSSTransformComponent | null {
  if (token.type !== "function") return null;
  const args = splitArgs(token.args).map((arg) => {
    const [only, extra] = significant(arg);
    return extra == null ? only : undefined;
  });
  const count = args.length;
  const raw = args.map((arg) => numeric(arg));
  const px = (index: number): CSSNumericValue | null =>
    zero(raw[index] ?? null, "px");
  const deg = (index: number): CSSNumericValue | null =>
    zero(raw[index] ?? null, "deg");
  const num = (index: number): CSSNumericValue | null =>
    factor(raw[index] ?? null);
  const none = new CSSUnitValue(0, "px");
  const one = new CSSUnitValue(1, "number");
  const nothing = new CSSUnitValue(0, "number");
  const build: Record<string, [Array<number>, () => CSSTransformComponent]> = {
    translate: [
      [1, 2],
      () => new CSSTranslate(px(0), count === 2 ? px(1) : none),
    ],
    translatex: [[1], () => new CSSTranslate(px(0), none)],
    translatey: [[1], () => new CSSTranslate(none, px(0))],
    translatez: [[1], () => new CSSTranslate(none, none, px(0))],
    translate3d: [[3], () => new CSSTranslate(px(0), px(1), px(2))],
    rotate: [[1], () => new CSSRotate(deg(0))],
    rotatex: [[1], () => new CSSRotate(one, nothing, nothing, deg(0))],
    rotatey: [[1], () => new CSSRotate(nothing, one, nothing, deg(0))],
    rotatez: [[1], () => new CSSRotate(nothing, nothing, one, deg(0))],
    rotate3d: [[4], () => new CSSRotate(num(0), num(1), num(2), deg(3))],
    scale: [[1, 2], () => new CSSScale(num(0), num(count === 2 ? 1 : 0))],
    scalex: [[1], () => new CSSScale(num(0), one)],
    scaley: [[1], () => new CSSScale(one, num(0))],
    scalez: [[1], () => new CSSScale(one, one, num(0))],
    scale3d: [[3], () => new CSSScale(num(0), num(1), num(2))],
    skew: [
      [1, 2],
      () =>
        new CSSSkew(deg(0), count === 2 ? deg(1) : new CSSUnitValue(0, "deg")),
    ],
    skewx: [[1], () => new CSSSkewX(deg(0))],
    skewy: [[1], () => new CSSSkewY(deg(0))],
    perspective: [
      [1],
      () => {
        const [arg] = args;
        return new CSSPerspective(
          arg?.type === "ident" ? new CSSKeywordValue(arg.value) : px(0),
        );
      },
    ],
    matrix: [[6], () => new CSSMatrixComponent(new DOMMatrix(matrixArgs(raw)))],
    matrix3d: [
      [16],
      () => new CSSMatrixComponent(new DOMMatrix(matrixArgs(raw))),
    ],
  };
  const entry = build[token.name.toLowerCase()];
  if (entry == null || args.includes(undefined) || !entry[0].includes(count))
    return null;
  try {
    return entry[1]();
  } catch {
    return null;
  }
}

function transformValue(tokens: Array<Token>): CSSTransformValue | null {
  const list: Array<CSSTransformComponent> = [];
  for (const token of tokens) {
    const item = component(token);
    if (item == null) return null;
    list.push(item);
  }
  return list.length === 0 ? null : new CSSTransformValue(list);
}

const ABSOLUTE: Record<string, number> = {
  px: 1,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  in: 96,
  pt: 96 / 72,
  pc: 16,
};
const DEGREES: Record<string, number> = {
  deg: 1,
  grad: 0.9,
  rad: 180 / Math.PI,
  turn: 360,
};
const THREE_D = new Set([
  "translate3d",
  "translatez",
  "scale3d",
  "scalez",
  "rotate3d",
  "rotatex",
  "rotatey",
  "perspective",
  "matrix3d",
]);

type Want = "L" | "P" | "A" | "N" | "S";

const FACTORS: Record<Want, Record<string, number>> = {
  L: ABSOLUTE,
  P: ABSOLUTE,
  A: DEGREES,
  N: { number: 1 },
  S: { number: 1 },
};
type Quantity = number | "syntax" | "relative";

function resolved(value: CSSNumericValue, unit: string): number | null {
  try {
    return value.to(unit).value;
  } catch {
    return null;
  }
}

function mathQuantity(token: Token, want: Want): Quantity {
  const value = parseMath(token);
  if (value == null) return "syntax";
  const base = baseOf(value);
  if (want === "A")
    return base === "angle" ? (resolved(value, "deg") ?? "syntax") : "syntax";
  if (want === "N" || want === "S")
    return base === "number"
      ? (resolved(value, "number") ?? "syntax")
      : "syntax";
  const isLength =
    base === "length" ||
    (want === "P" &&
      (base === "percent" || (base == null && isLengthOrPercent(value))));
  return isLength ? (resolved(value, "px") ?? "relative") : "syntax";
}

function quantity(token: Token | undefined, want: Want): Quantity {
  if (token == null) return "syntax";
  if (token.type === "function") return mathQuantity(token, want);
  if (token.type !== "number") return "syntax";
  const { value, unit } = token;
  if (want === "S" && unit === "percent") return value / 100;
  const factor = FACTORS[want][unit];
  if (factor != null) return value * factor;
  if (unit === "number" && value === 0) return 0;
  if (want !== "L" && want !== "P") return "syntax";
  if (unit === "percent") return want === "P" ? "relative" : "syntax";
  return categoryOf(unit) === "length" ? "relative" : "syntax";
}

const SHAPES: Record<string, Array<string>> = {
  translate: ["P", "PP"],
  translatex: ["P"],
  translatey: ["P"],
  translatez: ["L"],
  translate3d: ["PPL"],
  scale: ["S", "SS"],
  scalex: ["S"],
  scaley: ["S"],
  scalez: ["S"],
  scale3d: ["SSS"],
  rotate: ["A"],
  rotatex: ["A"],
  rotatey: ["A"],
  rotatez: ["A"],
  rotate3d: ["NNNA"],
  skew: ["A", "AA"],
  skewx: ["A"],
  skewy: ["A"],
  perspective: ["L"],
  matrix: ["NNNNNN"],
  matrix3d: ["N".repeat(16)],
};

function transformOperation(
  name: string,
  args: Array<Token | undefined>,
): TransformOperation | "syntax" | "relative" {
  const shape = SHAPES[name]?.find((wants) => wants.length === args.length);
  if (shape == null) return "syntax";
  const [only] = args;
  if (name === "perspective" && only?.type === "ident")
    return only.value.toLowerCase() === "none"
      ? { kind: "perspective", depth: null }
      : "syntax";
  const values = [...shape].map((want, index) =>
    quantity(args[index], want as Want),
  );
  const numbers = values.filter((value) => typeof value === "number");
  if (numbers.length === values.length)
    return operationOf(name, numbers, args.length);
  return values.includes("syntax") ? "syntax" : "relative";
}

function operationOf(
  name: string,
  values: Array<number>,
  count: number,
): TransformOperation | "syntax" {
  const [a = 0, b = 0, c = 0, d = 0] = values;
  switch (name) {
    case "translate":
    case "translate3d": {
      return { kind: "translate", x: a, y: b, z: c };
    }
    case "translatex": {
      return { kind: "translate", x: a, y: 0, z: 0 };
    }
    case "translatey": {
      return { kind: "translate", x: 0, y: a, z: 0 };
    }
    case "translatez": {
      return { kind: "translate", x: 0, y: 0, z: a };
    }
    case "scale": {
      return { kind: "scale", x: a, y: count === 2 ? b : a, z: 1 };
    }
    case "scalex": {
      return { kind: "scale", x: a, y: 1, z: 1 };
    }
    case "scaley": {
      return { kind: "scale", x: 1, y: a, z: 1 };
    }
    case "scalez": {
      return { kind: "scale", x: 1, y: 1, z: a };
    }
    case "scale3d": {
      return { kind: "scale", x: a, y: b, z: c };
    }
    case "rotate":
    case "rotatez": {
      return { kind: "rotate", x: 0, y: 0, z: 1, angle: a };
    }
    case "rotatex": {
      return { kind: "rotate", x: 1, y: 0, z: 0, angle: a };
    }
    case "rotatey": {
      return { kind: "rotate", x: 0, y: 1, z: 0, angle: a };
    }
    case "rotate3d": {
      return { kind: "rotate", x: a, y: b, z: c, angle: d };
    }
    case "skew": {
      return { kind: "skew", x: a, y: b };
    }
    case "skewx": {
      return { kind: "skew", x: a, y: 0 };
    }
    case "skewy": {
      return { kind: "skew", x: 0, y: a };
    }
    case "perspective": {
      return a < 0 ? "syntax" : { kind: "perspective", depth: a };
    }
    default: {
      return { kind: "matrix", values };
    }
  }
}

function transformList(text: string): TransformList {
  const list = significant(tokenize(text) ?? []);
  const [first] = list;
  if (first == null) return "syntax";
  if (list.length === 1 && first.type === "ident")
    return first.value.toLowerCase() === "none"
      ? { operations: [], isFlat: true }
      : "syntax";
  const operations: Array<TransformOperation> = [];
  let isRelative = false;
  for (const token of list) {
    if (token.type !== "function") return "syntax";
    const name = token.name.toLowerCase();
    const args = splitArgs(token.args).map((arg) => {
      const [only, extra] = significant(arg);
      return extra == null ? only : undefined;
    });
    const operation = transformOperation(name, args);
    if (operation === "syntax") return "syntax";
    if (operation === "relative") isRelative = true;
    else operations.push(operation);
  }
  if (isRelative) return "relative";
  return {
    operations,
    isFlat: list.every(
      (token) =>
        token.type === "function" && !THREE_D.has(token.name.toLowerCase()),
    ),
  };
}

const EDGES: Record<string, [string, number]> = {
  left: ["x", 0],
  right: ["x", 100],
  top: ["y", 0],
  bottom: ["y", 100],
  center: ["center", 50],
};

type Edge = { axis: string; percent: number; offset: CSSNumericValue | null };

const CENTER: Edge = { axis: "center", percent: 50, offset: null };

function offset(token: Token | undefined): CSSNumericValue | null {
  const value = zero(numeric(token), "px");
  return value != null && isLengthOrPercent(value) ? value : null;
}

function edgeValue(edge: Edge): CSSNumericValue {
  const { offset: length, percent } = edge;
  if (length == null) return new CSSUnitValue(percent, "percent");
  if (percent === 0) return length;
  return new CSSMathSum(
    new CSSUnitValue(100, "percent"),
    length instanceof CSSUnitValue
      ? new CSSUnitValue(-length.value, length.unit)
      : new CSSMathNegate(length),
  );
}

function readEdges(tokens: Array<Token>): Array<Edge> | null {
  const edges: Array<Edge> = [];
  for (const token of tokens) {
    const word =
      token.type === "ident" ? EDGES[token.value.toLowerCase()] : undefined;
    const length = word == null ? offset(token) : null;
    const last = edges.at(-1);
    if (word != null)
      edges.push({ axis: word[0], percent: word[1], offset: null });
    else if (length == null) return null;
    else if (
      tokens.length > 2 &&
      last?.offset === null &&
      last.axis !== "center"
    )
      last.offset = length;
    else edges.push({ axis: "value", percent: 0, offset: length });
  }
  return edges;
}

function positionValue(tokens: Array<Token>): CSSPositionValue | null {
  const [first, second, extra] = readEdges(tokens) ?? [];
  if (first == null || extra != null) return null;
  const pair =
    second == null
      ? first.axis === "y"
        ? [CENTER, first]
        : [first, CENTER]
      : [first, second];
  const [x, y] =
    pair[0]?.axis === "y" || pair[1]?.axis === "x" ? pair.toReversed() : pair;
  if (x == null || y == null || x.axis === "y" || y.axis === "x") return null;
  try {
    return new CSSPositionValue(edgeValue(x), edgeValue(y));
  } catch {
    return null;
  }
}

function parseItem(
  property: Property,
  tokens: Array<Token>,
): CSSStyleValue | null {
  const list = significant(tokens);
  const [first, second] = list;
  if (first == null) return null;
  if (
    hasFlag(property, "X") &&
    list.every((token) => token.type === "function")
  )
    return transformValue(list);
  const position = hasFlag(property, "O") ? positionValue(list) : null;
  if (position != null) return position;
  if (second == null) return single(property, first);
  const text = serialize(tokens);
  const isTyped = /[LPNATFDIXO]/.test(property.flags);
  if (!hasFlag(property, "m"))
    return isTyped ? null : unsupported(text, property.name);
  const isPair =
    isTyped && list.length === 2 && tokenText(first) === tokenText(second);
  return isPair ? single(property, first) : unsupported(text, property.name);
}

function parseValues(
  property: Property,
  text: string,
): Array<CSSStyleValue> | null {
  const tokens = tokenize(text);
  const trimmed = tokens == null ? [] : trim(tokens);
  if (trimmed.length === 0) return null;
  if (property.custom) return [unparsed(trimmed)];
  if (hasVariable(trimmed))
    return [
      property.shorthand
        ? unsupported(serialize(trimmed), property.name)
        : unparsed(trimmed),
    ];
  const [only, extra] = significant(trimmed);
  const word = only?.type === "ident" ? only.value.toLowerCase() : "";
  if (extra == null && WIDE.has(word)) return [new CSSKeywordValue(word)];
  if (property.shorthand)
    return [unsupported(serialize(trimmed), property.name)];
  const items = hasFlag(property, ",")
    ? splitArgs(trimmed).map((item) => trim(item))
    : [trimmed];
  const out: Array<CSSStyleValue> = [];
  for (const item of items) {
    const value = parseItem(property, item);
    if (value == null) return null;
    out.push(value);
  }
  return out;
}

function reify(property: Property, text: string): Array<CSSStyleValue> {
  return parseValues(property, text) ?? [unsupported(text, property.name)];
}

function isSole(value: CSSStyleValue): boolean {
  return (
    value instanceof CSSUnparsedValue ||
    (value instanceof CSSKeywordValue && WIDE.has(value.value.toLowerCase()))
  );
}

function keywordText(
  property: Property,
  value: CSSKeywordValue,
): string | null {
  const lower = value.value.toLowerCase();
  if (WIDE.has(lower)) return lower;
  if (property.custom || property.shorthand) return null;
  if (isAnyKeyword(property)) return value.toString();
  return property.keywords.has(lower) ? lower : null;
}

function numericText(
  property: Property,
  value: CSSNumericValue,
): string | null {
  const base =
    value instanceof CSSUnitValue ? categoryOf(value.unit) : baseOf(value);
  const letter = base == null ? null : LETTERS[base];
  if (letter == null || !hasFlag(property, letter)) return null;
  if (!(value instanceof CSSUnitValue)) return cssomText(value);
  const text = value.toString();
  return isInRange(property, value.value, value.unit) ? text : `calc(${text})`;
}

const VALUE_FLAGS: Array<
  [abstract new (...args: Array<never>) => object, string]
> = [
  [CSSImageValue, "I"],
  [CSSTransformValue, "X"],
  [CSSPositionValue, "O"],
];

function typedText(property: Property, value: CSSStyleValue): string | null {
  if (value instanceof CSSUnparsedValue) return value.toString();
  if (value instanceof CSSKeywordValue) return keywordText(property, value);
  const owner = ownerOf(value);
  if (owner != null) return owner === property.name ? value.toString() : null;
  if (property.custom || property.shorthand) return null;
  if (value instanceof CSSNumericValue) return numericText(property, value);
  const flag = VALUE_FLAGS.find(([type]) => value instanceof type)?.[1];
  return flag != null && hasFlag(property, flag) ? value.toString() : null;
}

function itemsFor(
  property: Property,
  values: Array<unknown>,
): Array<CSSStyleValue> | null {
  const out: Array<CSSStyleValue> = [];
  for (const value of values) {
    if (value instanceof CSSStyleValue) {
      out.push(value);
      continue;
    }
    if (typeof value !== "string" && property.custom) return null;
    const parsed = parseValues(property, String(value));
    if (parsed == null) return null;
    out.push(...parsed);
  }
  const isList = hasFlag(property, ",") && out.every((item) => !isSole(item));
  return isList || out.length <= 1 ? out : null;
}

function textsFor(
  property: Property,
  items: Array<CSSStyleValue>,
): string | null {
  const texts: Array<string> = [];
  for (const item of items) {
    const text = typedText(property, item);
    if (text == null) return null;
    texts.push(text);
  }
  return texts.length === 0 ? null : texts.join(", ");
}

function textFor(property: Property, values: Array<unknown>): string | null {
  const [only, extra] = values;
  if (typeof only === "string" && extra === undefined && property.custom)
    return only.trim() === "" ? null : only.trim();
  const items = itemsFor(property, values);
  return items == null ? null : textsFor(property, items);
}

const TOKEN = Symbol("style-map");
const styles = new WeakMap<object, CSSStyleDeclaration>();
const maps = new WeakMap<object, StylePropertyMap>();

function styleOf(map: unknown): CSSStyleDeclaration {
  const style = typeof map === "object" && map != null ? styles.get(map) : null;
  if (style == null) throw new TypeError("Illegal invocation");
  return style;
}

function named(
  context: string,
  name: unknown,
  word = "propertyName",
): Property {
  const property = resolve(String(name));
  if (property == null)
    throw new TypeError(
      `Failed to ${context}: Invalid ${word}: ${String(name)}`,
    );
  return property;
}

function entriesOf(
  style: CSSStyleDeclaration,
): Array<[string, Array<CSSStyleValue>]> {
  const out = new Map<string, Array<CSSStyleValue>>();
  for (const name of style) {
    const property = resolve(name);
    if (property != null && !out.has(property.name))
      out.set(property.name, reify(property, sourceValue(style, name)));
  }
  return [...out];
}

function readOnly(method: string): string {
  return `execute '${method}' on 'StylePropertyMapReadOnly'`;
}

function current(
  style: CSSStyleDeclaration,
  property: Property,
): Array<CSSStyleValue> {
  const text = sourceValue(style, property.name);
  return text === "" ? [] : reify(property, text);
}

function lookup(
  map: unknown,
  method: string,
  args: Array<unknown>,
): Array<CSSStyleValue> {
  const style = styleOf(map);
  const context = readOnly(method);
  if (args.length === 0) throw missing(context, 1, 0);
  return current(style, named(context, args[0]));
}

const iterators = new WeakMap<
  object,
  { items: Array<unknown>; index: number }
>();

const ITERATOR_PROTOTYPE = Object.create(
  Reflect.getPrototypeOf(Reflect.getPrototypeOf([][Symbol.iterator]()) ?? {}),
  {
    next: {
      configurable: true,
      enumerable: true,
      writable: true,
      value: function next(this: unknown): { done: boolean; value: unknown } {
        const state =
          typeof this === "object" && this != null ? iterators.get(this) : null;
        if (state == null) throw new TypeError("Illegal invocation");
        if (state.index >= state.items.length)
          return { done: true, value: undefined };
        const value = state.items[state.index];
        state.index += 1;
        return { done: false, value };
      },
    },
    [Symbol.toStringTag]: {
      configurable: true,
      value: "StylePropertyMapReadOnly Iterator",
    },
  },
) as object;

function iterator(items: Array<unknown>): object {
  const result = Object.create(ITERATOR_PROTOTYPE) as object;
  iterators.set(result, { items, index: 0 });
  return result;
}

class StylePropertyMapReadOnly {
  constructor(...args: Array<unknown>) {
    const [token, element, style] = args;
    if (token !== TOKEN || !(element instanceof Object))
      throw new TypeError(
        `Failed to construct '${new.target.name}': Illegal constructor`,
      );
    styles.set(
      this,
      (style ?? Reflect.get(element, "style")) as CSSStyleDeclaration,
    );
  }

  get size(): number {
    return entriesOf(styleOf(this)).length;
  }

  get(...args: Array<unknown>): CSSStyleValue | undefined {
    return lookup(this, "get", args)[0];
  }

  getAll(...args: Array<unknown>): Array<CSSStyleValue> {
    return lookup(this, "getAll", args);
  }

  has(...args: Array<unknown>): boolean {
    return lookup(this, "has", args).length > 0;
  }

  entries(): object {
    return iterator(entriesOf(styleOf(this)));
  }

  keys(): object {
    return iterator(entriesOf(styleOf(this)).map(([name]) => name));
  }

  values(): object {
    return iterator(entriesOf(styleOf(this)).map(([, values]) => values));
  }

  forEach(...args: Array<unknown>): void {
    const style = styleOf(this);
    const context = readOnly("forEach");
    if (args.length === 0) throw missing(context, 1, 0);
    const [callback, thisArg] = args;
    if (typeof callback !== "function")
      throw new TypeError(
        `Failed to ${context}: parameter 1 is not of type 'Function'.`,
      );
    for (const [name, values] of entriesOf(style))
      Reflect.apply(callback, thisArg, [values, name, this]);
  }
}

function writing(method: string): string {
  return `execute '${method}' on 'StylePropertyMap'`;
}

function failure(context: string, message: string): TypeError {
  return new TypeError(`Failed to ${context}: ${message}`);
}

function appendable(
  context: string,
  property: Property,
  existing: Array<CSSStyleValue>,
): void {
  const [head] = existing;
  if (property.custom)
    throw failure(context, "Appending to custom properties is not supported");
  if (property.shorthand || !hasFlag(property, ","))
    throw failure(context, "Property does not support multiple values");
  if (head instanceof CSSUnparsedValue)
    throw failure(
      context,
      "Cannot append to a list containing a variable reference",
    );
  if (head != null && isSole(head))
    throw failure(context, "Cannot append to something that is not a list");
}

class StylePropertyMap extends StylePropertyMapReadOnly {
  set(...args: Array<unknown>): void {
    const style = styleOf(this);
    const context = writing("set");
    if (args.length === 0) throw missing(context, 1, 0);
    const property = named(context, args[0]);
    const text = textFor(property, args.slice(1));
    if (text == null) throw failure(context, "Invalid type for property");
    setTyped(style, property.name, text);
  }

  append(...args: Array<unknown>): void {
    const style = styleOf(this);
    const context = writing("append");
    if (args.length === 0) throw missing(context, 1, 0);
    const property = named(context, args[0]);
    const values = args.slice(1);
    if (values.length === 0) return;
    const existing = current(style, property);
    appendable(context, property, existing);
    const items = itemsFor(property, values);
    const text =
      items == null || items.some((item) => isSole(item))
        ? null
        : textsFor(property, [...existing, ...items]);
    if (text == null) throw failure(context, "Invalid type for property");
    setTyped(style, property.name, text);
  }

  delete(...args: Array<unknown>): void {
    const style = styleOf(this);
    const context = writing("delete");
    if (args.length === 0) throw missing(context, 1, 0);
    style.removeProperty(named(context, args[0], "property name").name);
  }

  clear(): void {
    const style = styleOf(this);
    if (style.length > 0) style.cssText = "";
  }
}

webIdl(StylePropertyMapReadOnly, "StylePropertyMapReadOnly", 0, {
  get: 1,
  getAll: 1,
  has: 1,
  forEach: 1,
});
webIdl(StylePropertyMap, "StylePropertyMap", 0, {
  append: 1,
  delete: 1,
  set: 1,
});
Object.defineProperty(StylePropertyMapReadOnly.prototype, Symbol.iterator, {
  configurable: true,
  writable: true,
  value: Reflect.get(StylePropertyMapReadOnly.prototype, "entries"),
});

function parseWith(method: string, args: Array<unknown>): unknown {
  const context = `execute '${method}' on 'CSSStyleValue'`;
  if (args.length < 2) throw missing(context, 2, args.length);
  const [name, text] = args.map(String);
  const property = resolve(name ?? "");
  if (property == null) throw failure(context, "Invalid property name");
  const values = parseValues(property, text ?? "");
  if (values == null)
    throw failure(
      context,
      `The value provided ('${text}') could not be parsed as a '${name}'.`,
    );
  return method === "parse" ? values[0] : values;
}

const PARSERS = {
  parse(...args: Array<unknown>): unknown {
    return parseWith("parse", args);
  },
  parseAll(...args: Array<unknown>): unknown {
    return parseWith("parseAll", args);
  },
};

for (const [method, run] of Object.entries(PARSERS))
  Object.defineProperty(CSSStyleValue, method, {
    configurable: true,
    enumerable: true,
    writable: true,
    value: Object.defineProperty(run, "length", { value: 2 }),
  });

const computedMaps = new WeakMap<object, StylePropertyMapReadOnly>();

export function installStyleMaps(
  computed: (element: SNElement) => CSSStyleDeclaration,
): Record<string, unknown> {
  Object.defineProperty(SNElement.prototype, "computedStyleMap", {
    configurable: true,
    enumerable: true,
    writable: true,
    value: function computedStyleMap(this: unknown): StylePropertyMapReadOnly {
      if (!(this instanceof SNElement))
        throw new TypeError("Illegal invocation");
      let map = computedMaps.get(this);
      if (map == null) {
        map = new StylePropertyMapReadOnly(TOKEN, this, computed(this));
        computedMaps.set(this, map);
      }
      return map;
    },
  });
  for (const name of ["HTMLElement", "SVGElement", "MathMLElement"]) {
    const type = interfaces.named(name);
    const getter = function (this: unknown): StylePropertyMap {
      if (!(this instanceof type)) throw new TypeError("Illegal invocation");
      let map = maps.get(this);
      if (map == null) {
        map = new StylePropertyMap(TOKEN, this);
        maps.set(this, map);
      }
      return map;
    };
    Object.defineProperty(getter, "name", { value: "get attributeStyleMap" });
    Object.defineProperty(type.prototype, "attributeStyleMap", {
      configurable: true,
      enumerable: true,
      get: getter,
    });
  }
  installMatrixStrings(transformList);
  return { StylePropertyMapReadOnly, StylePropertyMap, ...typedOmGlobals };
}
