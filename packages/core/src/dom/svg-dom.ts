import {
  animated,
  document,
  flush,
  handlerDescriptors,
  interfaces,
  nativeHost,
  slots,
  SNElement,
  textQuery,
} from "#renderer";
import { DOMException } from "#web/events";
import { executing, setting } from "#web/idb-errors";
import type { Matrix, Mode, Owner } from "./svg-types.ts";
import { canDecode } from "./canvas.ts";
import { SVG_NAMESPACE } from "./interfaces.ts";
import { nodeList } from "./lists.ts";
import {
  angle,
  angleText,
  AngleValue,
  angleValueOf,
  aspect,
  aspectText,
  AspectValue,
  boundRect,
  createAngle,
  createLength,
  createNumber,
  environment,
  family,
  float,
  format,
  freeTransform,
  indexError,
  length,
  LENGTH_ITEM,
  lengthText,
  LengthValue,
  ListValue,
  makeList,
  matrix,
  matrixValues,
  multiply,
  NUMBER_ITEM,
  numbers,
  NumberValue,
  parseAngle,
  parseAspect,
  parseLengths,
  parseLengthValue,
  parseNumber,
  parsePoints,
  parseStrings,
  parseTransforms,
  point,
  POINT_ITEM,
  PointValue,
  rect,
  RectValue,
  required,
  serializeList,
  stringItem,
  SVGAngle,
  SVGAnimatedAngle,
  SVGAnimatedBoolean,
  SVGAnimatedEnumeration,
  SVGAnimatedInteger,
  SVGAnimatedLength,
  SVGAnimatedLengthList,
  SVGAnimatedNumber,
  SVGAnimatedNumberList,
  SVGAnimatedPreserveAspectRatio,
  SVGAnimatedRect,
  SVGAnimatedTransformList,
  SVGLength,
  SVGLengthList,
  SVGMatrix,
  SVGNumber,
  SVGNumberList,
  SVGPoint,
  SVGPointList,
  SVGPreserveAspectRatio,
  SVGRect,
  SVGStringList,
  SVGTransform,
  SVGTransformList,
  SVGUnitTypes,
  TOKEN,
  TRANSFORM_ITEM,
} from "./svg-types.ts";
import { DOMTokenList } from "./token-list.ts";

const OP = {
  transform: 0,
  length: 2,
  point: 3,
  fill: 4,
  stroke: 5,
  bounds: 6,
  viewport: 7,
  instance: 8,
  screen: 9,
};

const UNITS = "userSpaceOnUse,objectBoundingBox";
const CHANNELS = "R,G,B,A";
const BLEND =
  "normal,multiply,screen,darken,lighten,overlay,color-dodge,color-burn,hard-light,soft-light,difference,exclusion,hue,saturation,color,luminosity";
const PRIMITIVE = "x:L:0% y:L:0% width:L:100% height:L:100% result:S";
const BOX = "x:L y:L width:L height:L";
const VIEW = "viewBox:R preserveAspectRatio:P";
const TESTS = "requiredExtensions:SL systemLanguage:SL";
const KERNEL = "kernelUnitLengthX:X kernelUnitLengthY:X";

const MEMBERS: Record<string, string> = {
  SVGGraphicsElement: `transform:T ${TESTS}`,
  SVGGeometryElement: "pathLength:N",
  SVGCircleElement: "cx:L cy:L r:L",
  SVGEllipseElement: "cx:L cy:L rx:L ry:L",
  SVGLineElement: "x1:L y1:L x2:L y2:L",
  SVGRectElement: `${BOX} rx:L ry:L`,
  SVGPolygonElement: "points:PL",
  SVGPolylineElement: "points:PL",
  SVGSVGElement: `x:L y:L width:L:100% height:L:100% ${VIEW}`,
  SVGSymbolElement: VIEW,
  SVGViewElement: VIEW,
  SVGMarkerElement: `refX:L refY:L markerUnits:E:2:userSpaceOnUse,strokeWidth markerWidth:L:3 markerHeight:L:3 orientType:O orientAngle:A ${VIEW}`,
  SVGForeignObjectElement: BOX,
  SVGImageElement: `${BOX} preserveAspectRatio:P`,
  SVGUseElement: BOX,
  SVGPatternElement: `patternUnits:E:2:${UNITS} patternContentUnits:E:1:${UNITS} patternTransform:T ${BOX} ${VIEW} ${TESTS}`,
  SVGMaskElement: `maskUnits:E:2:${UNITS} maskContentUnits:E:1:${UNITS} x:L:-10% y:L:-10% width:L:120% height:L:120% ${TESTS}`,
  SVGClipPathElement: `clipPathUnits:E:1:${UNITS} transform:T`,
  SVGFilterElement: `filterUnits:E:2:${UNITS} primitiveUnits:E:1:${UNITS} x:L:-10% y:L:-10% width:L:120% height:L:120%`,
  SVGGradientElement: `gradientUnits:E:2:${UNITS} gradientTransform:T spreadMethod:E:1:pad,reflect,repeat`,
  SVGLinearGradientElement: "x1:L:0% y1:L:0% x2:L:100% y2:L:0%",
  SVGRadialGradientElement:
    "cx:L:50% cy:L:50% r:L:50% fx:L:50% fy:L:50% fr:L:0%",
  SVGStopElement: "offset:F",
  SVGTextContentElement:
    "textLength:L lengthAdjust:E:1:spacing,spacingAndGlyphs",
  SVGTextPositioningElement: "x:LL y:LL dx:LL dy:LL rotate:NL",
  SVGTextPathElement:
    "startOffset:L method:E:1:align,stretch spacing:E:2:auto,exact side:E:1:left,right",
  SVGAElement: "target:S",
  SVGAnimationElement: TESTS,
  SVGFEBlendElement: `in1:S in2:S mode:E:1:${BLEND} ${PRIMITIVE}`,
  SVGFEColorMatrixElement: `in1:S type:E:1:matrix,saturate,hueRotate,luminanceToAlpha values:NL ${PRIMITIVE}`,
  SVGFEComponentTransferElement: `in1:S ${PRIMITIVE}`,
  SVGFECompositeElement: `in1:S in2:S operator:E:1:over,in,out,atop,xor,arithmetic k1:N k2:N k3:N k4:N ${PRIMITIVE}`,
  SVGFEConvolveMatrixElement: `in1:S orderX:XI:3 orderY:XI:3 kernelMatrix:NL divisor:N:1 bias:N targetX:I targetY:I edgeMode:E:1:duplicate,wrap,none ${KERNEL} preserveAlpha:B ${PRIMITIVE}`,
  SVGFEDiffuseLightingElement: `in1:S surfaceScale:N:1 diffuseConstant:N:1 ${KERNEL} ${PRIMITIVE}`,
  SVGFEDisplacementMapElement: `in1:S in2:S scale:N xChannelSelector:E:4:${CHANNELS} yChannelSelector:E:4:${CHANNELS} ${PRIMITIVE}`,
  SVGFEDistantLightElement: "azimuth:N elevation:N",
  SVGFEDropShadowElement: `in1:S dx:N:2 dy:N:2 stdDeviationX:X:2 stdDeviationY:X:2 ${PRIMITIVE}`,
  SVGFEFloodElement: PRIMITIVE,
  SVGComponentTransferFunctionElement:
    "type:E:1:identity,table,discrete,linear,gamma tableValues:NL slope:N:1 intercept:N amplitude:N:1 exponent:N:1 offset:N",
  SVGFEGaussianBlurElement: `in1:S stdDeviationX:X stdDeviationY:X ${PRIMITIVE}`,
  SVGFEImageElement: `preserveAspectRatio:P ${PRIMITIVE}`,
  SVGFEMergeElement: PRIMITIVE,
  SVGFEMergeNodeElement: "in1:S",
  SVGFEMorphologyElement: `in1:S operator:E:1:erode,dilate radiusX:X radiusY:X ${PRIMITIVE}`,
  SVGFEOffsetElement: `in1:S dx:N dy:N ${PRIMITIVE}`,
  SVGFEPointLightElement: "x:N y:N z:N",
  SVGFESpecularLightingElement: `in1:S surfaceScale:N:1 specularConstant:N:1 specularExponent:N:1 ${KERNEL} ${PRIMITIVE}`,
  SVGFESpotLightElement:
    "x:N y:N z:N pointsAtX:N pointsAtY:N pointsAtZ:N specularExponent:N:1 limitingConeAngle:N",
  SVGFETileElement: `in1:S ${PRIMITIVE}`,
  SVGFETurbulenceElement: `baseFrequencyX:X baseFrequencyY:X numOctaves:I:1 seed:N stitchTiles:E:2:stitch,noStitch type:E:2:fractalNoise,turbulence ${PRIMITIVE}`,
};

const CONSTANTS: Record<string, Array<[string, string]>> = {
  SVGFEBlendElement: [
    [
      "SVG_FEBLEND_MODE_",
      "UNKNOWN NORMAL MULTIPLY SCREEN DARKEN LIGHTEN OVERLAY COLOR_DODGE COLOR_BURN HARD_LIGHT SOFT_LIGHT DIFFERENCE EXCLUSION HUE SATURATION COLOR LUMINOSITY",
    ],
  ],
  SVGFEColorMatrixElement: [
    [
      "SVG_FECOLORMATRIX_TYPE_",
      "UNKNOWN MATRIX SATURATE HUEROTATE LUMINANCETOALPHA",
    ],
  ],
  SVGFECompositeElement: [
    ["SVG_FECOMPOSITE_OPERATOR_", "UNKNOWN OVER IN OUT ATOP XOR ARITHMETIC"],
  ],
  SVGFEConvolveMatrixElement: [
    ["SVG_EDGEMODE_", "UNKNOWN DUPLICATE WRAP NONE"],
  ],
  SVGFEDisplacementMapElement: [["SVG_CHANNEL_", "UNKNOWN R G B A"]],
  SVGComponentTransferFunctionElement: [
    [
      "SVG_FECOMPONENTTRANSFER_TYPE_",
      "UNKNOWN IDENTITY TABLE DISCRETE LINEAR GAMMA",
    ],
  ],
  SVGFEMorphologyElement: [
    ["SVG_MORPHOLOGY_OPERATOR_", "UNKNOWN ERODE DILATE"],
  ],
  SVGFETurbulenceElement: [
    ["SVG_TURBULENCE_TYPE_", "UNKNOWN FRACTALNOISE TURBULENCE"],
    ["SVG_STITCHTYPE_", "UNKNOWN STITCH NOSTITCH"],
  ],
  SVGGradientElement: [["SVG_SPREADMETHOD_", "UNKNOWN PAD REFLECT REPEAT"]],
  SVGSVGElement: [["SVG_ZOOMANDPAN_", "UNKNOWN DISABLE MAGNIFY"]],
  SVGViewElement: [["SVG_ZOOMANDPAN_", "UNKNOWN DISABLE MAGNIFY"]],
  SVGTextContentElement: [
    ["LENGTHADJUST_", "UNKNOWN SPACING SPACINGANDGLYPHS"],
  ],
  SVGTextPathElement: [
    ["TEXTPATH_METHODTYPE_", "UNKNOWN ALIGN STRETCH"],
    ["TEXTPATH_SPACINGTYPE_", "UNKNOWN AUTO EXACT"],
    ["TEXTPATH_SIDETYPE_", "UNKNOWN LEFT RIGHT"],
  ],
  SVGMarkerElement: [
    ["SVG_MARKERUNITS_", "UNKNOWN USERSPACEONUSE STROKEWIDTH"],
    ["SVG_MARKER_ORIENT_", "UNKNOWN AUTO ANGLE"],
  ],
};

const PAIR = /^(stdDeviation|order|kernelUnitLength|baseFrequency|radius)[XY]$/;
const INTEGER = /^[\t\n\f\r ]*[+-]?\d+[\t\n\f\r ]*$/;
const FOCUS_GROUP = new Set([
  "wrap",
  "inline",
  "block",
  "nomemory",
  "toolbar",
  "tablist",
  "radiogroup",
  "listbox",
  "menu",
  "menubar",
  "none",
]);
const RENDERED = new Set([
  "a",
  "circle",
  "ellipse",
  "foreignObject",
  "g",
  "image",
  "line",
  "path",
  "polygon",
  "polyline",
  "rect",
  "svg",
  "switch",
  "text",
  "use",
]);
const SHAPES = new Set([
  "circle",
  "ellipse",
  "line",
  "path",
  "polygon",
  "polyline",
  "rect",
]);
const TEXT = new Set(["text", "tspan", "textPath"]);
const HIT_TARGETS = new Set([...SHAPES, ...TEXT, "image", "use"]);
const ENCLOSURE_TARGETS = new Set([...SHAPES, "text", "image", "use"]);
const VIEWPORTS = new Set(["svg", "symbol", "image", "foreignObject"]);
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

type Box = [number, number, number, number];

class Field implements Owner {
  #text: string | null | undefined = undefined;

  readonly element: SNElement;
  readonly attribute: string;
  readonly mode: Mode;
  readonly parse: (text: string | null) => void;
  readonly serialize: () => string | null;
  readonly isVolatile: boolean;

  constructor(
    element: SNElement,
    attribute: string,
    mode: Mode,
    parse: (text: string | null) => void,
    serialize: () => string | null,
    isVolatile = false,
  ) {
    this.element = element;
    this.attribute = attribute;
    this.mode = mode;
    this.parse = parse;
    this.serialize = serialize;
    this.isVolatile = isVolatile;
  }

  sync(): void {
    const text = this.element.getAttribute(this.attribute);
    if (text === this.#text && !(text == null && this.isVolatile)) return;
    this.#text = text;
    this.parse(text);
  }

  commit(): void {
    const text = this.serialize();
    this.#text = text;
    if (text == null) this.element.removeAttribute(this.attribute);
    else this.element.setAttribute(this.attribute, text);
  }
}

const caches = new WeakMap<object, Map<string, unknown>>();

function cached<T>(owner: object, key: string, make: () => T): T {
  let cache = caches.get(owner);
  if (cache == null) {
    cache = new Map();
    caches.set(owner, cache);
  }
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key) as T;
}

function svgElement(value: unknown): SNElement {
  if (!(value instanceof SNElement)) throw new TypeError("Illegal invocation");
  return value;
}

function modeOf(name: string): Mode {
  const lower = name.toLowerCase();
  if (/x\d?$|width$|startoffset|textlength/.test(lower)) return "x";
  if (/y\d?$|height$/.test(lower)) return "y";
  return "other";
}

function long(value: unknown): number {
  const unsigned = Number(value) >>> 0;
  return unsigned > 0x7f_ff_ff_ff ? unsigned - 0x1_00_00_00_00 : unsigned;
}

function pixels(value: string): number {
  const number = Number(value.endsWith("px") ? value.slice(0, -2) : value);
  return Number.isFinite(number) ? number : 0;
}

function attributeOf(name: string): string {
  if (name === "in1") return "in";
  if (name === "orientType" || name === "orientAngle") return "orient";
  return PAIR.exec(name)?.[1] ?? name;
}

function animatedOf(
  Type: new (...args: Array<unknown>) => object,
  base: () => unknown,
  anim: () => unknown,
  set: (value: unknown) => void = () => {},
): object {
  return new Type(TOKEN, { get: base, set, anim });
}

function lengthField(
  element: SNElement,
  name: string,
  fallback: string,
): { field: Field; value: LengthValue } {
  return cached(element, `field:${name}`, () => {
    const value = new LengthValue();
    const isComputed = name === "textLength";
    const field = new Field(
      element,
      name,
      modeOf(name),
      (text) => {
        const parsed =
          (text == null ? null : parseLengthValue(text)) ??
          parseLengthValue(fallback);
        value.unit = parsed?.unit ?? "";
        value.number = parsed?.number ?? 0;
        if (!(text == null && isComputed)) {
          return;
        }

        value.unit = "?";
        value.number = Math.fround(textLength(element));
      },
      () => lengthText(value),
      isComputed,
    );
    value.owner = field;
    return { field, value };
  });
}

function listField<T>(
  element: SNElement,
  name: string,
  parse: (text: string) => Array<T> | null,
  serialize: (list: ListValue<T>) => string | null,
): ListValue<T> {
  return cached(element, `field:${name}`, () => {
    const list = new ListValue<T>();
    const field = new Field(
      element,
      name,
      modeOf(name),
      (text) => {
        for (const item of list.items)
          if (typeof item === "object" && item != null && "owner" in item)
            (item as { owner: Owner | null }).owner = null;
        list.items = (text == null ? null : parse(text)) ?? [];
        for (const item of list.items)
          if (typeof item === "object" && item != null && "owner" in item)
            (item as { owner: Owner | null }).owner = list;
      },
      () => serialize(list),
    );
    list.owner = field;
    return list;
  });
}

function scalarField<T>(
  element: SNElement,
  attribute: string,
  initial: T,
  parse: (text: string | null) => T,
  serialize: (value: T) => string | null,
): { field: Field; get: () => T; set: (value: T) => void } {
  return cached(element, `field:${attribute}`, () => {
    let value = initial;
    const field = new Field(
      element,
      attribute,
      "other",
      (text) => {
        value = parse(text);
      },
      () => serialize(value),
    );
    return {
      field,
      get: () => {
        field.sync();
        return value;
      },
      set: (next: T) => {
        field.sync();
        value = next;
      },
    };
  });
}

function writable(
  type: string,
  convert: (value: unknown, context: string) => number | boolean,
): (value: unknown) => number | boolean {
  return (value) => convert(value, setting("baseVal", type));
}

function numberDescriptor(
  name: string,
  fallback: number,
  isPercent: boolean,
): (element: SNElement) => object {
  return (element) => {
    const state = scalarField(
      element,
      name,
      fallback,
      (text) => {
        if (text == null) return fallback;
        const trimmed = text.trim();
        const isPercentage = isPercent && trimmed.endsWith("%");
        const parsed = parseNumber(
          isPercentage ? trimmed.slice(0, -1) : trimmed,
        );
        return parsed == null
          ? fallback
          : Math.fround(isPercentage ? parsed / 100 : parsed);
      },
      (value) => format(value),
    );
    const convert = writable("SVGAnimatedNumber", float);
    return animatedOf(SVGAnimatedNumber, state.get, state.get, (value) => {
      const next = convert(value) as number;
      state.set(next);
      state.field.commit();
    });
  };
}

function integerDescriptor(
  name: string,
  fallback: number,
): (element: SNElement) => object {
  return (element) => {
    const state = scalarField(
      element,
      name,
      fallback,
      (text) => (text != null && INTEGER.test(text) ? long(text) : fallback),
      String,
    );
    return animatedOf(SVGAnimatedInteger, state.get, state.get, (value) => {
      state.set(long(value));
      state.field.commit();
    });
  };
}

function booleanDescriptor(name: string): (element: SNElement) => object {
  return (element) => {
    const state = scalarField(
      element,
      name,
      false,
      (text) => text === "true",
      String,
    );
    return animatedOf(SVGAnimatedBoolean, state.get, state.get, (value) => {
      state.set(Boolean(value));
      state.field.commit();
    });
  };
}

function enumeration(value: unknown, max: number): number {
  const context = setting("baseVal", "SVGAnimatedEnumeration");
  const number = Number(value) & 0xff_ff;
  if (number === 0)
    throw new TypeError(
      `${context}The enumeration value provided is 0, which is not settable.`,
    );
  if (number > max)
    throw new TypeError(
      `${context}The enumeration value provided (${number}) is larger than the largest allowed value (${max}).`,
    );
  return number;
}

function enumDescriptor(
  name: string,
  fallback: number,
  keywords: Array<string>,
): (element: SNElement) => object {
  return (element) => {
    const state = scalarField(
      element,
      name,
      fallback,
      (text) => {
        const index = text == null ? -1 : keywords.indexOf(text);
        return index === -1 ? fallback : index + 1;
      },
      (value) => keywords[value - 1] ?? null,
    );
    return animatedOf(SVGAnimatedEnumeration, state.get, state.get, (value) => {
      state.set(enumeration(value, keywords.length));
      state.field.commit();
    });
  };
}

function pairDescriptor(
  name: string,
  index: number,
  fallback: number,
  isInteger: boolean,
): (element: SNElement) => object {
  const attribute = attributeOf(name);
  return (element) => {
    const state = pairState(element, attribute, fallback, isInteger);
    const get = (): number => state.get()[index] ?? fallback;
    const type = isInteger ? SVGAnimatedInteger : SVGAnimatedNumber;
    const convert = isInteger
      ? (value: unknown) => long(value)
      : (value: unknown) =>
          float(value, setting("baseVal", "SVGAnimatedNumber"));
    return animatedOf(type, get, get, (value) => {
      const next = convert(value);
      const pair: [number, number] = [...state.get()];
      pair[index] = next;
      state.set(pair);
      state.field.commit();
    });
  };
}

function pairState(
  element: SNElement,
  attribute: string,
  fallback: number,
  isInteger: boolean,
): ReturnType<typeof scalarField<[number, number]>> {
  return scalarField<[number, number]>(
    element,
    attribute,
    [fallback, fallback],
    (text) => {
      const values = text == null ? null : numbers(text);
      if (
        values == null ||
        values.length === 0 ||
        values.length > 2 ||
        (isInteger &&
          values.some((value) => !(Number.isSafeInteger(value) && value > 0)))
      )
        return [fallback, fallback];
      const [first = 0, second = first] = values.map((value) =>
        isInteger ? value : Math.fround(value),
      );
      return [first, second];
    },
    (value) =>
      value.map((part) => (isInteger ? String(part) : format(part))).join(" "),
  );
}

type Orient = { type: number; angle: AngleValue };

function orientTo(orient: Orient, type: number): void {
  orient.type = type;
  if (type === 2) return;
  orient.angle.unit = 1;
  orient.angle.number = 0;
}

function orientState(element: SNElement): { field: Field; orient: Orient } {
  return cached(element, "field:orient", () => {
    const orient: Orient = { type: 2, angle: new AngleValue() };
    const field = new Field(
      element,
      "orient",
      "other",
      (text) => {
        const parsed = text == null ? null : parseAngle(text);
        orient.angle.unit = parsed?.unit ?? 1;
        orient.angle.number = parsed?.number ?? 0;
        orient.type =
          text === "auto" ? 1 : text === "auto-start-reverse" ? 0 : 2;
      },
      () =>
        orient.type === 1
          ? "auto"
          : orient.type === 0
            ? "auto-start-reverse"
            : angleText(orient.angle),
    );
    orient.angle.owner = {
      element,
      mode: "other",
      sync: () => field.sync(),
      commit: () => {
        orient.type = 2;
        field.commit();
      },
    };
    return { field, orient };
  });
}

function lengthDescriptor(
  name: string,
  fallback: string,
): (element: SNElement) => object {
  return (element) => {
    const { value } = lengthField(element, name, fallback);
    const base = length(value, false);
    const anim = length(value, true);
    return animatedOf(
      SVGAnimatedLength,
      () => base,
      () => anim,
    );
  };
}

function listDescriptor<T>(
  name: string,
  animatedType: new (...args: Array<unknown>) => object,
  listType: { prototype: object },
  kind: Parameters<typeof makeList<T>>[1],
  parse: (text: string) => Array<T> | null,
): (element: SNElement) => object {
  return (element) => {
    const list = listField(element, name, parse, (value) =>
      serializeList(kind, value),
    );
    const base = makeList(listType, kind, list, false);
    const anim = makeList(listType, kind, list, true);
    return animatedOf(
      animatedType,
      () => base,
      () => anim,
    );
  };
}

function rectDescriptor(name: string): (element: SNElement) => object {
  return (element) => {
    const value = cached(element, `field:${name}`, () => {
      const box = new RectValue();
      box.owner = new Field(
        element,
        name,
        "other",
        (text) => {
          const parsed = text == null ? null : numbers(text);
          const [x = 0, y = 0, width = 0, height = 0] =
            parsed?.length === 4 ? parsed.map((part) => Math.fround(part)) : [];
          Object.assign(box, { x, y, width, height });
        },
        () =>
          [box.x, box.y, box.width, box.height]
            .map((part) => format(part))
            .join(" "),
      );
      return box;
    });
    const base = boundRect(value, false);
    const anim = boundRect(value, true);
    return animatedOf(
      SVGAnimatedRect,
      () => base,
      () => anim,
    );
  };
}

function aspectDescriptor(name: string): (element: SNElement) => object {
  return (element) => {
    const value = cached(element, `field:${name}`, () => {
      const ratio = new AspectValue();
      ratio.owner = new Field(
        element,
        name,
        "other",
        (text) => {
          const parsed =
            (text == null ? null : parseAspect(text)) ?? new AspectValue();
          ratio.align = parsed.align;
          ratio.meetOrSlice = parsed.meetOrSlice;
        },
        () => aspectText(ratio),
      );
      return ratio;
    });
    const base = aspect(value, false);
    const anim = aspect(value, true);
    return animatedOf(
      SVGAnimatedPreserveAspectRatio,
      () => base,
      () => anim,
    );
  };
}

function stringListOf(element: SNElement, name: string): object {
  const separator = name === "systemLanguage" ? "," : " ";
  const kind = stringItem(separator);
  const list = listField(
    element,
    name,
    (text) => parseStrings(text, separator),
    (value) => serializeList(kind, value),
  );
  return makeList(SVGStringList, kind, list, false);
}

function pointsOf(element: SNElement, isReadOnly: boolean): object {
  const list = listField(element, "points", parsePoints, (value) =>
    serializeList(POINT_ITEM, value),
  );
  return makeList(SVGPointList, POINT_ITEM, list, isReadOnly);
}

function writablePoints(element: SNElement): object {
  return pointsOf(element, false);
}

type Maker = (
  name: string,
  fallback: string,
  keywords: string,
) => (element: SNElement) => object;

function numberItems(text: string): Array<NumberValue> | null {
  return (
    numbers(text)?.map((number) =>
      Object.assign(new NumberValue(), { number: Math.fround(number) }),
    ) ?? null
  );
}

const KINDS: Record<string, Maker> = {
  L: (name, fallback) =>
    lengthDescriptor(name, fallback === "" ? "0" : fallback),
  N: (name, fallback) => numberDescriptor(name, Number(fallback), false),
  F: (name, fallback) => numberDescriptor(name, Number(fallback), true),
  I: (name, fallback) => integerDescriptor(name, Number(fallback)),
  B: (name) => booleanDescriptor(name),
  E: (name, fallback, keywords) =>
    enumDescriptor(name, Number(fallback), keywords.split(",")),
  X: (name, fallback) =>
    pairDescriptor(name, name.endsWith("Y") ? 1 : 0, Number(fallback), false),
  XI: (name, fallback) =>
    pairDescriptor(name, name.endsWith("Y") ? 1 : 0, Number(fallback), true),
  R: (name) => rectDescriptor(name),
  P: (name) => aspectDescriptor(name),
  LL: (name) =>
    listDescriptor(
      name,
      SVGAnimatedLengthList,
      SVGLengthList,
      LENGTH_ITEM,
      parseLengths,
    ),
  NL: (name) =>
    listDescriptor(
      name,
      SVGAnimatedNumberList,
      SVGNumberList,
      NUMBER_ITEM,
      numberItems,
    ),
  T: (name) =>
    listDescriptor(
      name,
      SVGAnimatedTransformList,
      SVGTransformList,
      TRANSFORM_ITEM,
      parseTransforms,
    ),
  S: (name) => (element) => animated(element, attributeOf(name)),
  O: () => orientTypeOf,
  A: () => orientAngleOf,
  SL: (name) => (element) => stringListOf(element, name),
  PL: () => writablePoints,
};

function memberDescriptors(spec: string): PropertyDescriptorMap {
  const descriptors: PropertyDescriptorMap = {};
  for (const entry of spec.split(" ")) {
    const [name = "", kind = "", fallback = "", keywords = ""] = entry.split(
      ":",
      4,
    );
    const make = KINDS[kind];
    if (make == null) throw new Error(`unknown SVG member kind ${entry}`);
    const build = make(name, fallback, keywords);
    descriptors[name] = getter((element) =>
      cached(element, `member:${name}`, () => build(element)),
    );
    if (kind === "PL")
      descriptors.animatedPoints = getter((element) =>
        cached(element, "animatedPoints", () => pointsOf(element, true)),
      );
  }
  return descriptors;
}

function getter(read: (element: SNElement) => unknown): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: true,
    get(this: unknown) {
      return read(svgElement(this));
    },
  };
}

function orientTypeOf(element: SNElement): object {
  const get = (): number => {
    const { field, orient } = orientState(element);
    field.sync();
    return orient.type;
  };
  return animatedOf(SVGAnimatedEnumeration, get, get, (value) => {
    const next = enumeration(value, 2);
    const { field, orient } = orientState(element);
    field.sync();
    orientTo(orient, next);
    field.commit();
  });
}

function orientAngleOf(element: SNElement): object {
  const { orient } = orientState(element);
  const base = angle(orient.angle, false);
  const anim = angle(orient.angle, true);
  return animatedOf(
    SVGAnimatedAngle,
    () => base,
    () => anim,
  );
}

function query(
  element: SNElement,
  op: number,
  text: string | null = null,
  args: Array<number> = [],
): Array<number> | null {
  flush();
  return (
    nativeHost()?.svgQuery?.(slots(element).nodeId, op, text, args) ?? null
  );
}

function computed(element: SNElement, property: string): string {
  flush();
  return nativeHost()?.computed?.(slots(element).nodeId, property) ?? "";
}

function isSvg(element: unknown, tag?: string): element is SNElement {
  return (
    element instanceof SNElement &&
    element.namespaceURI === SVG_NAMESPACE &&
    (tag == null || element.localName === tag)
  );
}

function ancestors(element: SNElement): Array<SNElement> {
  const out: Array<SNElement> = [];
  for (
    let current = element.parentElement;
    current != null;
    current = current.parentElement
  )
    out.push(current);
  return out;
}

function nearestViewport(element: SNElement): SNElement | null {
  return (
    ancestors(element).find(
      (ancestor) => isSvg(ancestor) && VIEWPORTS.has(ancestor.localName),
    ) ?? null
  );
}

function isOutermost(element: SNElement): boolean {
  const parent = element.parentElement;
  return (
    parent == null || !isSvg(parent) || parent.localName === "foreignObject"
  );
}

function outermost(element: SNElement): SNElement | null {
  let found: SNElement | null = null;
  for (const node of [element, ...ancestors(element)]) {
    if (!isSvg(node)) break;
    if (node.localName === "svg") found = node;
  }
  return found;
}

function isRendered(element: SNElement): boolean {
  if (!element.isConnected) return false;
  const root = outermost(element);
  if (root == null) return false;
  for (const node of [element, ...ancestors(element)]) {
    if (computed(node, "display") === "none") return false;
    if (node === root) return true;
  }
  return false;
}

function fontSize(element: SNElement): number {
  return pixels(computed(element, "font-size"));
}

function percentBasis(element: SNElement, mode: Mode): number | null {
  const viewport =
    ancestors(element).find((ancestor) => isSvg(ancestor, "svg")) ??
    (isSvg(element, "svg") ? element : null);
  const size = viewport == null ? null : query(viewport, OP.viewport);
  if (size == null) return null;
  const [width = 0, height = 0] = size;
  if (mode === "x") return width / 100;
  if (mode === "y") return height / 100;
  return Math.sqrt((width * width + height * height) / 2) / 100;
}

function viewportBasis(unit: string): number | null {
  const small = Math.min(innerWidth, innerHeight);
  const large = Math.max(innerWidth, innerHeight);
  const sizes: Record<string, number> = {
    vw: innerWidth,
    vh: innerHeight,
    vi: innerWidth,
    vb: innerHeight,
    vmin: small,
    vmax: large,
  };
  const size = sizes[unit.replace(/^[sld](?=v)/, "")];
  return size == null ? null : size / 100;
}

environment.resolve = (element, unit, mode) => {
  if (!element.isConnected) return null;
  if (unit === "%") return percentBasis(element, mode);
  if (unit === "em") return fontSize(element);
  if (unit === "ex" || unit === "ch") return fontSize(element) / 2;
  if (unit === "rem") return fontSize(document.documentElement);
  return viewportBasis(unit);
};

function lengthOf(element: SNElement, name: string): number {
  const member: unknown = Reflect.get(element, name);
  if (!(member instanceof SVGAnimatedLength)) return 0;
  try {
    return (Reflect.get(member, "baseVal") as SVGLength).value;
  } catch {
    return 0;
  }
}

function radius(element: SNElement, name: string): number {
  const text = element.getAttribute(name);
  const value = lengthOf(element, name);
  return text == null || parseLengthValue(text) == null || value < 0
    ? -1
    : value;
}

function pathText(element: SNElement): string {
  const value = (name: string): number => lengthOf(element, name);
  const tag = element.localName;
  if (tag === "path") return element.getAttribute("d") ?? "";
  if (tag === "rect")
    return `#rect ${[value("x"), value("y"), value("width"), value("height"), radius(element, "rx"), radius(element, "ry")].join(" ")}`;
  if (tag === "circle")
    return `#ellipse ${value("cx")} ${value("cy")} ${value("r")} ${value("r")}`;
  if (tag === "ellipse") {
    const rx = radius(element, "rx");
    const ry = radius(element, "ry");
    return `#ellipse ${value("cx")} ${value("cy")} ${rx < 0 ? ry : rx} ${ry < 0 ? rx : ry}`;
  }
  if (tag === "line")
    return `M ${value("x1")} ${value("y1")} L ${value("x2")} ${value("y2")}`;
  const list = listField(element, "points", parsePoints, (points) =>
    serializeList(POINT_ITEM, points),
  );
  list.sync();
  if (list.items.length === 0) return "";
  const path = list.items
    .map((item, index) => `${index === 0 ? "M" : "L"} ${item.x} ${item.y}`)
    .join(" ");
  return tag === "polygon" ? `${path} Z` : path;
}

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function mapBox(m: Matrix, [x, y, width, height]: Box): Box {
  const corners = [
    apply(m, x, y),
    apply(m, x + width, y),
    apply(m, x, y + height),
    apply(m, x + width, y + height),
  ];
  const xs = corners.map(([cx]) => cx);
  const ys = corners.map(([, cy]) => cy);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return [left, top, Math.max(...xs) - left, Math.max(...ys) - top];
}

function union(a: Box | null, b: Box): Box {
  if (a == null) return b;
  const left = Math.min(a[0], b[0]);
  const top = Math.min(a[1], b[1]);
  return [
    left,
    top,
    Math.max(a[0] + a[2], b[0] + b[2]) - left,
    Math.max(a[1] + a[3], b[1] + b[3]) - top,
  ];
}

function localTransform(element: SNElement): Matrix {
  const result = query(element, OP.transform, String(slots(element).nodeId));
  return result == null ? IDENTITY : (result.slice(0, 6) as Matrix);
}

type Frame = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

type Char = {
  frame: Frame | null;
  start: [number, number];
  end: [number, number];
  rotation: number;
  box: Box;
};

function onFrame(frame: Frame, u: number, v: number): [number, number] {
  const [a, b, c, d, e, f] = frame;
  return [a * u + c * v + e, b * u + d * v + f];
}

function charOf(frame: Frame | null): Char {
  if (frame == null)
    return {
      frame,
      start: [0, 0],
      end: [0, 0],
      rotation: 0,
      box: [0, 0, 0, 0],
    };
  const [u0 = 0, u1 = 0, v0 = 0, v1 = 0, rotation = 0] = frame.slice(6);
  const xs: Array<number> = [];
  const ys: Array<number> = [];
  for (const u of [u0, u1])
    for (const v of [v0, v1]) {
      const [x, y] = onFrame(frame, u, v);
      xs.push(x);
      ys.push(y);
    }
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return {
    frame,
    start: onFrame(frame, u0, 0),
    end: onFrame(frame, u1, 0),
    rotation,
    box: [left, top, Math.max(...xs) - left, Math.max(...ys) - top],
  };
}

const charCache = {
  generation: -1,
  lists: new WeakMap<SNElement, Array<Char>>(),
};

function chars(element: SNElement): Array<Char> {
  if (!isRendered(element)) return [];
  const generation = textQuery<number>({ op: "svgGeneration" }) ?? -1;
  if (generation !== charCache.generation) {
    charCache.generation = generation;
    charCache.lists = new WeakMap();
  }
  const cached = charCache.lists.get(element);
  if (cached != null) return cached;
  const frames = textQuery<Array<Frame | null>>({
    op: "svgChars",
    node: slots(element).nodeId,
  });
  const list = (frames ?? []).map((frame) => charOf(frame));
  charCache.lists.set(element, list);
  return list;
}

const EPSILON = 1e-3;

function charAtPoint(list: Array<Char>, x: number, y: number): number {
  for (const [index, { frame }] of list.entries()) {
    if (frame == null) continue;
    const [a, b, c, d, e, f, u0, u1, v0, v1] = frame;
    const det = a * d - b * c;
    if (det === 0) continue;
    const u = (d * (x - e) - c * (y - f)) / det;
    const v = (a * (y - f) - b * (x - e)) / det;
    if (
      u >= u0 - EPSILON &&
      u <= u1 + EPSILON &&
      v >= v0 - EPSILON &&
      v <= v1 + EPSILON
    )
      return u >= u1 - EPSILON ? index + 1 : index;
  }
  return -1;
}

function objectBox(element: SNElement): Box | null {
  const tag = element.localName;
  if (SHAPES.has(tag))
    return (query(element, OP.bounds, pathText(element))?.slice(0, 4) ?? [
      0, 0, 0, 0,
    ]) as Box;
  if (tag === "image" || tag === "foreignObject")
    return [
      lengthOf(element, "x"),
      lengthOf(element, "y"),
      lengthOf(element, "width"),
      lengthOf(element, "height"),
    ];
  if (TEXT.has(tag)) {
    let box: Box | null = null;
    for (const char of chars(element)) box = union(box, char.box);
    return box ?? [0, 0, 0, 0];
  }
  if (tag === "use") return useBox(element);
  return childrenBox(element);
}

function childrenBox(element: SNElement): Box | null {
  let box: Box | null = null;
  for (const child of element.children) {
    if (
      !isSvg(child) ||
      !RENDERED.has(child.localName) ||
      computed(child, "display") === "none"
    )
      continue;
    const inner = validBox(child);
    if (inner != null) box = union(box, mapBox(localTransform(child), inner));
  }
  return box;
}

function validBox(element: SNElement): Box | null {
  const tag = element.localName;
  if (SHAPES.has(tag) && !["rect", "circle", "ellipse"].includes(tag)) {
    const result = query(element, OP.bounds, pathText(element));
    return result == null || result[4] === 1
      ? null
      : (result.slice(0, 4) as Box);
  }
  if (TEXT.has(tag) && chars(element).length === 0) return null;
  const box = objectBox(element);
  if (box == null) return null;
  const isEmpty = box[2] <= 0 || box[3] <= 0;
  return isEmpty &&
    (tag === "image" || tag === "foreignObject" || SHAPES.has(tag))
    ? null
    : box;
}

const instancing = new Set<SNElement>();

function useBox(element: SNElement): Box | null {
  const href =
    element.getAttribute("href") ?? element.getAttribute("xlink:href");
  if (href?.startsWith("#") !== true || !element.isConnected) return null;
  const root = element.getRootNode() as {
    getElementById?: (id: string) => unknown;
  };
  const target = root.getElementById?.(href.slice(1));
  if (
    !isSvg(target) ||
    instancing.has(target) ||
    computed(target, "display") === "none"
  )
    return null;
  instancing.add(target);
  try {
    let inner: Box | null;
    if (target.localName === "symbol" || target.localName === "svg") {
      const side = (name: string): number =>
        element.hasAttribute(name) ? lengthOf(element, name) : -1;
      const view = query(target, OP.instance, String(slots(element).nodeId), [
        side("width"),
        side("height"),
      ]);
      const content = childrenBox(target);
      inner =
        view == null || content == null
          ? null
          : mapBox(view as Matrix, content);
    } else {
      const content = RENDERED.has(target.localName) ? validBox(target) : null;
      inner = content == null ? null : mapBox(localTransform(target), content);
    }
    if (inner == null) return null;
    const [x, y, width, height] = inner;
    return [
      x + lengthOf(element, "x"),
      y + lengthOf(element, "y"),
      width,
      height,
    ];
  } finally {
    instancing.delete(target);
  }
}

function ctm(element: SNElement, from: SNElement | null): Matrix {
  if (!element.isConnected) return IDENTITY;
  const result = query(
    element,
    OP.transform,
    from == null ? null : String(slots(from).nodeId),
  );
  return result == null ? IDENTITY : (result.slice(0, 6) as Matrix);
}

type Clock = { begin: number; paused: number | null };

function clockOf(element: SNElement): Clock {
  return cached(element, "clock", () => ({
    begin: performance.now(),
    paused: null,
  }));
}

function seek(svg: SNElement, seconds: number): void {
  if (!isOutermost(svg)) return;
  const clock = clockOf(svg);
  if (clock.paused == null) clock.begin = performance.now() - seconds * 1000;
  else clock.paused = seconds;
}

function elapsed(svg: SNElement | null): number {
  if (svg == null || !svg.isConnected || !isOutermost(svg)) return 0;
  const clock = clockOf(svg);
  return clock.paused ?? Math.fround((performance.now() - clock.begin) / 1000);
}

const CLOCK =
  /^(?:(?:(\d+):)?(\d{2}):(\d{2}(?:\.\d+)?)|(\d+(?:\.\d+)?)(h|min|s|ms)?)$/;
const SCALE: Record<string, number> = { h: 3600, min: 60, s: 1, ms: 0.001 };

function clockValue(text: string): number | null {
  const match = CLOCK.exec(text.trim());
  if (match == null) return null;
  const [, hours, minutes, seconds, count, unit = "s"] = match;
  if (count != null) return Number(count) * (SCALE[unit] ?? 1);
  return Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(seconds);
}

function offsetValue(text: string): number | null {
  const trimmed = text.trim();
  const sign = trimmed.startsWith("-") ? -1 : 1;
  const value = clockValue(trimmed.replace(/^[+-]/, ""));
  return value == null ? null : sign * value;
}

function pointInit(value: unknown, context: string): [number, number] {
  if (value != null && typeof value !== "object" && typeof value !== "function")
    throw new TypeError(
      `${context}The provided value is not of type 'DOMPointInit'.`,
    );
  const source = (value ?? {}) as { x?: unknown; y?: unknown };
  return [Number(source.x ?? 0), Number(source.y ?? 0)];
}

function charBound(context: string, charnum: unknown, count: number): number {
  const index = Number(charnum) >>> 0;
  if (index >= count) throw indexError(context, index, count, "charnum");
  return index;
}

function advance({ start, end }: Char): number {
  return Math.hypot(end[0] - start[0], end[1] - start[1]);
}

function totalAdvance(list: Array<Char>): number {
  let total = 0;
  for (const char of list) total += advance(char);
  return total;
}

function textLength(element: SNElement): number {
  return totalAdvance(chars(element));
}

function rectArgument(
  value: unknown,
  context: string,
  position: number,
): RectValue {
  if (!(value instanceof SVGRect))
    throw new TypeError(
      `${context}parameter ${position} is not of type 'SVGRect'.`,
    );
  return {
    x: value.x,
    y: value.y,
    width: value.width,
    height: value.height,
    owner: null,
  };
}

function isPainted(element: SNElement, property: string): boolean {
  const value = computed(element, property).trim();
  return value !== "" && value !== "none";
}

function hitBox(element: SNElement): Box | null {
  const tag = element.localName;
  if (computed(element, "pointer-events") === "none") return null;
  if (
    computed(element, "visibility") !== "visible" &&
    computed(element, "visibility") !== ""
  )
    return null;
  const box = objectBox(element);
  if (box == null) return null;
  if (!SHAPES.has(tag)) return box;
  const isArea = tag !== "line" && box[2] > 0 && box[3] > 0;
  let hit: Box | null = isArea && isPainted(element, "fill") ? box : null;
  if (isPainted(element, "stroke")) {
    const half = pixels(computed(element, "stroke-width")) / 2;
    if (half > 0)
      hit = union(hit, [
        box[0] - half,
        box[1] - half,
        box[2] + 2 * half,
        box[3] + 2 * half,
      ]);
  }
  return hit;
}

function doesIntersect(query: RectValue, box: Box): boolean {
  if (query.width <= 0 || query.height <= 0)
    return (
      query.x >= box[0] &&
      query.x < box[0] + box[2] &&
      query.y >= box[1] &&
      query.y < box[1] + box[3]
    );
  return (
    query.x < box[0] + box[2] &&
    box[0] < query.x + query.width &&
    query.y < box[1] + box[3] &&
    box[1] < query.y + query.height
  );
}

function doesEnclose(query: RectValue, box: Box): boolean {
  return (
    box[0] >= query.x &&
    box[1] >= query.y &&
    box[0] + box[2] <= query.x + query.width &&
    box[1] + box[3] <= query.y + query.height
  );
}

function subtreeRoot(svg: SNElement, reference: unknown): SNElement | null {
  if (reference == null) return svg;
  if (!(reference instanceof SNElement)) return null;
  if (svg.contains(reference)) return reference;
  if (reference.contains(svg)) return svg;
  return null;
}

function graphicsDescendants(root: SNElement): Array<SNElement> {
  return [...root.querySelectorAll("*")].filter(
    (element): element is SNElement =>
      isSvg(element) &&
      element instanceof interfaces.named("SVGGraphicsElement"),
  );
}

function intersectionList(
  svg: SNElement,
  rect: RectValue,
  root: SNElement | null,
  isInclusive = false,
): Array<SNElement> {
  if (root == null || !isRendered(svg)) return [];
  const candidates = graphicsDescendants(root);
  if (isInclusive) candidates.unshift(root);
  return candidates.filter((element) => {
    const tag = element.localName;
    if (!HIT_TARGETS.has(tag) || !isRendered(element)) return false;
    const box = hitBox(element);
    return box != null && doesIntersect(rect, mapBox(ctm(element, svg), box));
  });
}

function isEnclosed(
  svg: SNElement,
  element: SNElement,
  rect: RectValue,
): boolean {
  const tag = element.localName;
  if (
    !ENCLOSURE_TARGETS.has(tag) ||
    !isRendered(element) ||
    computed(element, "pointer-events") === "none"
  )
    return false;
  let box = objectBox(element);
  if (box == null) return false;
  if (SHAPES.has(tag) && isPainted(element, "stroke")) {
    const half = pixels(computed(element, "stroke-width")) / 2;
    box = [box[0] - half, box[1] - half, box[2] + 2 * half, box[3] + 2 * half];
  }
  return doesEnclose(rect, mapBox(ctm(element, svg), box));
}

function doesIntersectAll(
  svg: SNElement,
  element: SNElement,
  area: RectValue,
): boolean {
  const hits = new Set(
    intersectionList(svg, area, subtreeRoot(svg, element), true),
  );
  let matched = 0;
  for (const candidate of [element, ...graphicsDescendants(element)]) {
    if (isSvg(candidate, "g") || isSvg(candidate, "svg")) continue;
    if (!hits.has(candidate)) return false;
    matched += 1;
  }
  return matched > 0;
}

const nonces = new WeakMap<SNElement, { text: string | null; value: string }>();

function nonceState(element: SNElement): {
  text: string | null;
  value: string;
} {
  const text = element.getAttribute("nonce");
  let state = nonces.get(element);
  if (state?.text !== text) {
    state = { text, value: text ?? "" };
    nonces.set(element, state);
  }
  return state;
}

export function nonceOf(element: SNElement): string {
  return nonceState(element).value;
}

export function setNonce(element: SNElement, value: string): void {
  nonceState(element).value = value;
}

const SHARED: PropertyDescriptorMap = {
  nonce: {
    configurable: true,
    enumerable: true,
    get(this: unknown) {
      return nonceState(svgElement(this)).value;
    },
    set(this: unknown, value: unknown) {
      nonceState(svgElement(this)).value = String(value);
    },
  },
  focusGroup: {
    configurable: true,
    enumerable: true,
    get(this: unknown) {
      const element = svgElement(this);
      return cached(
        element,
        "focusGroup",
        () => new DOMTokenList(element, "focusgroup", FOCUS_GROUP),
      );
    },
    set(this: unknown, value: unknown) {
      svgElement(this).setAttribute("focusgroup", String(value));
    },
  },
  focusGroupStart: {
    configurable: true,
    enumerable: true,
    get(this: unknown) {
      return svgElement(this).hasAttribute("focusgroupstart");
    },
    set(this: unknown, value: unknown) {
      svgElement(this).toggleAttribute("focusgroupstart", Boolean(value));
    },
  },
};

function method(
  name: string,
  run: (element: SNElement, args: Array<unknown>) => unknown,
): PropertyDescriptor {
  const value = {
    [name](this: unknown, ...args: Array<unknown>): unknown {
      return run(svgElement(this), args);
    },
  }[name];
  return { configurable: true, enumerable: true, writable: true, value };
}

function arity(
  descriptor: PropertyDescriptor,
  count: number,
): PropertyDescriptor {
  Object.defineProperty(descriptor.value, "length", { value: count });
  return descriptor;
}

function reflect(
  attribute: string,
  read: (text: string | null) => unknown,
  write: (element: SNElement, value: unknown) => void,
): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: true,
    get(this: unknown) {
      return read(svgElement(this).getAttribute(attribute));
    },
    set(this: unknown, value: unknown) {
      write(svgElement(this), value);
    },
  };
}

function stringReflect(attribute: string): PropertyDescriptor {
  return reflect(
    attribute,
    (text) => text ?? "",
    (element, value) => element.setAttribute(attribute, String(value)),
  );
}

function context(member: string, owner: string): string {
  return executing(member, owner);
}

const GRAPHICS: PropertyDescriptorMap = {
  getBBox: method("getBBox", (element) => {
    if (!isRendered(element)) return rect(0, 0, 0, 0);
    const [x, y, width, height] = objectBox(element) ?? [0, 0, 0, 0];
    return rect(x, y, width, height);
  }),
  getCTM: method("getCTM", (element) => {
    const viewport = nearestViewport(element);
    return matrix(
      ctm(
        element,
        viewport != null && isSvg(viewport, "svg") ? viewport : null,
      ),
    );
  }),
  getScreenCTM: method("getScreenCTM", (element) => {
    const root = outermost(element);
    if (root == null || !element.isConnected) return matrix(IDENTITY);
    const result = query(element, OP.transform);
    const page = query(root, OP.screen);
    if (result == null || page == null) return matrix(IDENTITY);
    const [ox = 0, oy = 0] = result.slice(6);
    const scale = currentScale(root);
    const [tx, ty] = translateOf(root);
    return matrix(
      multiply(
        multiply(page as Matrix, [scale, 0, 0, scale, ox + tx, oy + ty]),
        result.slice(0, 6) as Matrix,
      ),
    );
  }),
  nearestViewportElement: getter((element) => nearestViewport(element)),
  farthestViewportElement: getter(
    (element) =>
      ancestors(element).findLast(
        (ancestor) => isSvg(ancestor) && VIEWPORTS.has(ancestor.localName),
      ) ?? null,
  ),
};

function currentScale(svg: SNElement): number {
  return cached(svg, "zoom", () => ({ scale: 1 })).scale;
}

function translateValue(svg: SNElement): PointValue {
  return cached(svg, "translate", () => new PointValue());
}

function translateOf(svg: SNElement): [number, number] {
  const value = translateValue(svg);
  return [value.x, value.y];
}

const GEOMETRY: PropertyDescriptorMap = {
  getTotalLength: method(
    "getTotalLength",
    (element) => query(element, OP.length, pathText(element))?.[0] ?? 0,
  ),
  getPointAtLength: arity(
    method("getPointAtLength", (element, args) => {
      const where = context("getPointAtLength", "SVGGeometryElement");
      required(where, 1, args.length);
      const distance = float(args[0], where);
      const found = query(element, OP.point, pathText(element), [distance]);
      if (found == null)
        throw new DOMException(
          `${where}The element's path is empty.`,
          "InvalidStateError",
        );
      const [x = 0, y = 0] = found;
      return point(x, y);
    }),
    1,
  ),
  isPointInFill: method("isPointInFill", (element, args) => {
    const [x, y] = pointInit(
      args[0],
      context("isPointInFill", "SVGGeometryElement"),
    );
    if (!isRendered(element)) return false;
    return query(element, OP.fill, pathText(element), [x, y])?.[0] === 1;
  }),
  isPointInStroke: method("isPointInStroke", (element, args) => {
    const [x, y] = pointInit(
      args[0],
      context("isPointInStroke", "SVGGeometryElement"),
    );
    if (!isRendered(element)) return false;
    return query(element, OP.stroke, pathText(element), [x, y])?.[0] === 1;
  }),
};

function charMethod(
  name: string,
  count: number,
  run: (chars: Array<Char>, args: Array<unknown>, where: string) => unknown,
): PropertyDescriptor {
  return arity(
    method(name, (element, args) => {
      const where = context(name, "SVGTextContentElement");
      required(where, count, args.length);
      return run(chars(element), args, where);
    }),
    count,
  );
}

const TEXT_CONTENT: PropertyDescriptorMap = {
  getNumberOfChars: charMethod("getNumberOfChars", 0, (list) => list.length),
  getComputedTextLength: charMethod("getComputedTextLength", 0, (list) =>
    Math.fround(totalAdvance(list)),
  ),
  getSubStringLength: charMethod(
    "getSubStringLength",
    2,
    (list, [charnum, nchars], where) => {
      const start = charBound(where, charnum, list.length);
      const end = Math.min(list.length, start + (Number(nchars) >>> 0));
      return Math.fround(totalAdvance(list.slice(start, end)));
    },
  ),
  getStartPositionOfChar: charMethod(
    "getStartPositionOfChar",
    1,
    (list, [charnum], where) => {
      const [x, y] = list[charBound(where, charnum, list.length)]?.start ?? [
        0, 0,
      ];
      return point(x, y);
    },
  ),
  getEndPositionOfChar: charMethod(
    "getEndPositionOfChar",
    1,
    (list, [charnum], where) => {
      const [x, y] = list[charBound(where, charnum, list.length)]?.end ?? [
        0, 0,
      ];
      return point(x, y);
    },
  ),
  getExtentOfChar: charMethod(
    "getExtentOfChar",
    1,
    (list, [charnum], where) => {
      const [x, y, width, height] = list[charBound(where, charnum, list.length)]
        ?.box ?? [0, 0, 0, 0];
      return rect(x, y, width, height);
    },
  ),
  getRotationOfChar: charMethod(
    "getRotationOfChar",
    1,
    (list, [charnum], where) =>
      Math.fround(list[charBound(where, charnum, list.length)]?.rotation ?? 0),
  ),
  getCharNumAtPosition: charMethod(
    "getCharNumAtPosition",
    0,
    (list, [init], where) => {
      const [x, y] = pointInit(init, where);
      return charAtPoint(list, x, y);
    },
  ),
  selectSubString: charMethod(
    "selectSubString",
    2,
    (list, [charnum], where) => {
      charBound(where, charnum, list.length);
    },
  ),
};

function svgOnly(
  name: string,
  count: number,
  run: (svg: SNElement, args: Array<unknown>, where: string) => unknown,
): PropertyDescriptor {
  return arity(
    method(name, (element, args) => {
      const where = context(name, "SVGSVGElement");
      required(where, count, args.length);
      return run(element, args, where);
    }),
    count,
  );
}

function zoomAndPanValue(text: string | null): number {
  if (text == null || text === "magnify") return 2;
  return text === "disable" ? 1 : 0;
}

function zoomAndPanState(element: SNElement): { value: number } {
  const entry = cached(element, "zoomAndPan", () => ({
    text: undefined as string | null | undefined,
    value: 2,
  }));
  const text = element.getAttribute("zoomAndPan");
  if (entry.text !== text) {
    entry.text = text;
    entry.value = zoomAndPanValue(text);
  }
  return entry;
}

function zoomAndPan(): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: true,
    get(this: unknown) {
      return zoomAndPanState(svgElement(this)).value;
    },
    set(this: unknown, value: unknown) {
      const number = Number(value) & 0xff_ff;
      zoomAndPanState(svgElement(this)).value =
        number === 1 || number === 2 ? number : 0;
    },
  };
}

const SVG_SVG: PropertyDescriptorMap = {
  createSVGNumber: svgOnly("createSVGNumber", 0, () => createNumber()),
  createSVGLength: svgOnly("createSVGLength", 0, () => createLength()),
  createSVGAngle: svgOnly("createSVGAngle", 0, () => createAngle()),
  createSVGPoint: svgOnly("createSVGPoint", 0, () => point(0, 0)),
  createSVGMatrix: svgOnly("createSVGMatrix", 0, () => matrix(IDENTITY)),
  createSVGRect: svgOnly("createSVGRect", 0, () => rect(0, 0, 0, 0)),
  createSVGTransform: svgOnly("createSVGTransform", 0, () => freeTransform()),
  createSVGTransformFromMatrix: svgOnly(
    "createSVGTransformFromMatrix",
    1,
    (_, [value], where) =>
      freeTransform([...matrixValues(value, where)] as Matrix),
  ),
  suspendRedraw: svgOnly("suspendRedraw", 1, () => 1),
  unsuspendRedraw: svgOnly("unsuspendRedraw", 1, () => {}),
  unsuspendRedrawAll: svgOnly("unsuspendRedrawAll", 0, () => {}),
  forceRedraw: svgOnly("forceRedraw", 0, () => {}),
  deselectAll: svgOnly("deselectAll", 0, () => {
    getSelection()?.removeAllRanges();
  }),
  pauseAnimations: svgOnly("pauseAnimations", 0, (svg) => {
    if (!isOutermost(svg)) return;
    const clock = clockOf(svg);
    clock.paused ??= elapsed(svg);
  }),
  unpauseAnimations: svgOnly("unpauseAnimations", 0, (svg) => {
    if (!isOutermost(svg)) return;
    const clock = clockOf(svg);
    if (clock.paused == null) return;
    clock.begin = performance.now() - clock.paused * 1000;
    clock.paused = null;
  }),
  animationsPaused: svgOnly(
    "animationsPaused",
    0,
    (svg) => isOutermost(svg) && clockOf(svg).paused != null,
  ),
  getCurrentTime: svgOnly("getCurrentTime", 0, (svg) => elapsed(svg)),
  setCurrentTime: svgOnly("setCurrentTime", 1, (svg, [seconds], where) => {
    seek(svg, Math.max(0, float(seconds, where)));
  }),
  getIntersectionList: svgOnly(
    "getIntersectionList",
    2,
    (svg, [box, reference], where) =>
      nodeList(
        intersectionList(
          svg,
          rectArgument(box, where, 1),
          subtreeRoot(svg, reference),
        ),
      ),
  ),
  getEnclosureList: svgOnly(
    "getEnclosureList",
    2,
    (svg, [box, reference], where) => {
      const area = rectArgument(box, where, 1);
      const root = subtreeRoot(svg, reference);
      return nodeList(
        root == null
          ? []
          : graphicsDescendants(root).filter((element) =>
              isEnclosed(svg, element, area),
            ),
      );
    },
  ),
  checkIntersection: svgOnly(
    "checkIntersection",
    2,
    (svg, [element, box], where) => {
      if (!isSvg(element))
        throw new TypeError(`${where}parameter 1 is not of type 'SVGElement'.`);
      const area = rectArgument(box, where, 2);
      return (
        element instanceof interfaces.named("SVGGraphicsElement") &&
        doesIntersectAll(svg, element, area)
      );
    },
  ),
  checkEnclosure: svgOnly("checkEnclosure", 2, (svg, [element, box], where) => {
    if (!isSvg(element))
      throw new TypeError(`${where}parameter 1 is not of type 'SVGElement'.`);
    return isEnclosed(svg, element, rectArgument(box, where, 2));
  }),
  currentScale: {
    configurable: true,
    enumerable: true,
    get(this: unknown) {
      const svg = svgElement(this);
      return isOutermost(svg) ? currentScale(svg) : 1;
    },
    set(this: unknown, value: unknown) {
      const svg = svgElement(this);
      const next = float(value, setting("currentScale", "SVGSVGElement"));
      if (isOutermost(svg))
        cached(svg, "zoom", () => ({ scale: 1 })).scale = next;
    },
  },
  currentTranslate: getter((svg) =>
    cached(
      svg,
      "currentTranslate",
      () => new SVGPoint(TOKEN, translateValue(svg)),
    ),
  ),
  zoomAndPan: zoomAndPan(),
};

const ANIMATION: PropertyDescriptorMap = {
  targetElement: getter((element) => {
    const href =
      element.getAttribute("href") ?? element.getAttribute("xlink:href");
    if (href == null) {
      const parent = element.parentElement;
      return isSvg(parent) ? parent : null;
    }
    if (!href.startsWith("#") || !element.isConnected) return null;
    const root = element.getRootNode() as {
      getElementById?: (id: string) => unknown;
    };
    const target = root.getElementById?.(href.slice(1));
    return isSvg(target) ? target : null;
  }),
  getStartTime: method("getStartTime", (element) => {
    const where = context("getStartTime", "SVGAnimationElement");
    const begin = element.getAttribute("begin");
    const offsets =
      begin == null
        ? [0]
        : begin
            .split(";")
            .map((part) => offsetValue(part))
            .filter((value): value is number => value != null);
    if (
      !element.isConnected ||
      element.closest("svg") == null ||
      offsets.length === 0
    )
      throw new DOMException(
        `${where}No current interval.`,
        "InvalidStateError",
      );
    return Math.fround(Math.min(...offsets));
  }),
  getSimpleDuration: method("getSimpleDuration", (element) => {
    const where = context("getSimpleDuration", "SVGAnimationElement");
    const value = clockValue(element.getAttribute("dur") ?? "");
    if (value == null || value <= 0)
      throw new DOMException(
        `${where}No simple duration defined.`,
        "NotSupportedError",
      );
    return Math.fround(value);
  }),
  getCurrentTime: method("getCurrentTime", (element) =>
    elapsed(outermost(element.parentElement ?? element)),
  ),
  beginElement: method("beginElement", () => {}),
  endElement: method("endElement", () => {}),
  beginElementAt: arity(
    method("beginElementAt", (_, args) => {
      const where = context("beginElementAt", "SVGAnimationElement");
      required(where, 1, args.length);
      float(args[0], where);
    }),
    1,
  ),
  endElementAt: arity(
    method("endElementAt", (_, args) => {
      const where = context("endElementAt", "SVGAnimationElement");
      required(where, 1, args.length);
      float(args[0], where);
    }),
    1,
  ),
  ...handlerDescriptors("begin end repeat"),
};

function stdDeviation(owner: string): PropertyDescriptor {
  return arity(
    method("setStdDeviation", (element, args) => {
      const where = context("setStdDeviation", owner);
      required(where, 2, args.length);
      const x = float(args[0], where);
      const y = float(args[1], where);
      pairState(
        element,
        "stdDeviation",
        owner === "SVGFEDropShadowElement" ? 2 : 0,
        false,
      ).set([x, y]);
    }),
    2,
  );
}

const CROSS_ORIGIN = new Set(["anonymous", "use-credentials"]);

const EXTRA: Record<string, PropertyDescriptorMap> = {
  SVGGraphicsElement: GRAPHICS,
  SVGGeometryElement: GEOMETRY,
  SVGTextContentElement: TEXT_CONTENT,
  SVGSVGElement: SVG_SVG,
  SVGViewElement: { zoomAndPan: zoomAndPan() },
  SVGAnimationElement: ANIMATION,
  SVGElement: {
    ownerSVGElement: getter((element) => {
      for (const ancestor of ancestors(element)) {
        if (isSvg(ancestor, "svg")) return ancestor;
        if (isSvg(ancestor, "foreignObject")) return null;
      }
      return null;
    }),
    viewportElement: getter(
      (element) =>
        ancestors(element).find(
          (ancestor) =>
            isSvg(ancestor) &&
            ["svg", "image", "symbol"].includes(ancestor.localName),
        ) ?? null,
    ),
  },
  SVGFEGaussianBlurElement: {
    setStdDeviation: stdDeviation("SVGFEGaussianBlurElement"),
  },
  SVGFEDropShadowElement: {
    setStdDeviation: stdDeviation("SVGFEDropShadowElement"),
  },
  SVGMarkerElement: {
    setOrientToAuto: method("setOrientToAuto", (element) => {
      const { field, orient } = orientState(element);
      field.sync();
      orientTo(orient, 1);
      field.commit();
    }),
    setOrientToAngle: arity(
      method("setOrientToAngle", (element, args) => {
        const where = context("setOrientToAngle", "SVGMarkerElement");
        required(where, 1, args.length);
        const value = angleValueOf(args[0]);
        if (value == null)
          throw new TypeError(`${where}parameter 1 is not of type 'SVGAngle'.`);
        value.owner?.sync();
        const { field, orient } = orientState(element);
        field.sync();
        orient.type = 2;
        orient.angle.unit = value.unit;
        orient.angle.number = value.number;
        field.commit();
      }),
      1,
    ),
  },
  SVGImageElement: {
    crossOrigin: reflect(
      "crossorigin",
      (text) => {
        if (text == null) return null;
        const lower = text.toLowerCase();
        return CROSS_ORIGIN.has(lower) ? lower : "anonymous";
      },
      (element, value) => {
        if (value == null) element.removeAttribute("crossorigin");
        else element.setAttribute("crossorigin", String(value));
      },
    ),
    decoding: reflect(
      "decoding",
      (text) => {
        const lower = text?.toLowerCase() ?? "";
        return lower === "sync" || lower === "async" ? lower : "auto";
      },
      (element, value) => element.setAttribute("decoding", String(value)),
    ),
    decode: method("decode", async (element) => {
      const href = animated(element, "href").baseVal;
      const failure = new DOMException(
        "The source image cannot be decoded.",
        "EncodingError",
      );
      if (href === "") throw failure;
      const source = new URL(href, document.baseURI).href;
      if (!(await canDecode(source))) throw failure;
    }),
  },
  SVGAElement: {
    hreflang: stringReflect("hreflang"),
    ping: stringReflect("ping"),
    interestForElement: {
      configurable: true,
      enumerable: true,
      get(this: unknown) {
        const element = svgElement(this);
        const explicit = cached(element, "interestFor", () => ({
          target: null as SNElement | null,
        }));
        if (!element.hasAttribute("interestfor")) return null;
        if (explicit.target?.getRootNode() === element.getRootNode())
          return explicit.target;
        const id = element.getAttribute("interestfor") ?? "";
        const root = element.getRootNode() as {
          getElementById?: (id: string) => unknown;
        };
        const found = id === "" ? null : root.getElementById?.(id);
        return found instanceof SNElement ? found : null;
      },
      set(this: unknown, value: unknown) {
        const element = svgElement(this);
        const explicit = cached(element, "interestFor", () => ({
          target: null as SNElement | null,
        }));
        if (value == null) {
          explicit.target = null;
          element.removeAttribute("interestfor");
          return;
        }
        if (!(value instanceof SNElement))
          throw new TypeError(
            `${setting("interestForElement", "SVGAElement")}Failed to convert value to 'Element'.`,
          );
        explicit.target = value;
        element.setAttribute("interestfor", "");
      },
    },
  },
  SVGScriptElement: {
    async: reflect(
      "async",
      (text) => text != null,
      (element, value) => element.toggleAttribute("async", Boolean(value)),
    ),
  },
};

export function installSvg(): Record<string, unknown> {
  for (const [name, spec] of Object.entries(MEMBERS))
    Object.defineProperties(
      interfaces.named(name).prototype,
      memberDescriptors(spec),
    );
  for (const [name, descriptors] of Object.entries(EXTRA))
    Object.defineProperties(interfaces.named(name).prototype, descriptors);
  for (const name of ["HTMLElement", "SVGElement", "MathMLElement"])
    Object.defineProperties(interfaces.named(name).prototype, SHARED);
  for (const [name, groups] of Object.entries(CONSTANTS)) {
    const type = interfaces.named(name);
    for (const [prefix, names] of groups) {
      const entries = Object.entries(family(prefix, names));
      for (const target of [type, type.prototype])
        for (const [key, value] of entries)
          Object.defineProperty(target, key, { value, enumerable: true });
    }
  }
  return {
    SVGAngle,
    SVGAnimatedAngle,
    SVGAnimatedBoolean,
    SVGAnimatedEnumeration,
    SVGAnimatedInteger,
    SVGAnimatedLength,
    SVGAnimatedLengthList,
    SVGAnimatedNumber,
    SVGAnimatedNumberList,
    SVGAnimatedPreserveAspectRatio,
    SVGAnimatedRect,
    SVGAnimatedTransformList,
    SVGLength,
    SVGLengthList,
    SVGMatrix,
    SVGNumber,
    SVGNumberList,
    SVGPoint,
    SVGPointList,
    SVGPreserveAspectRatio,
    SVGRect,
    SVGStringList,
    SVGTransform,
    SVGTransformList,
    SVGUnitTypes,
  };
}
