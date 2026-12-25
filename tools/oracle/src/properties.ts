const RADII = [
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
];

export const PROPERTIES = [
  "display",
  "position",
  "box-sizing",
  "visibility",
  "opacity",
  "color",
  "background-color",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "flex-grow",
  "flex-shrink",
  "text-decoration-line",
  "text-decoration-style",
  "text-decoration-color",
  "color-scheme",
  "accent-color",
  "caret-color",
  "direction",
  "unicode-bidi",
  "-webkit-writing-mode",
  "-webkit-text-orientation",
  "vertical-align",
  "text-indent",
  "word-spacing",
  "text-overflow",
  "container-type",
  "container-name",
  "content-visibility",
  "grid-template-columns",
  "grid-template-rows",
  "grid-template-areas",
  "grid-auto-flow",
  "grid-auto-columns",
  "grid-auto-rows",
  "grid-row-start",
  "grid-row-end",
  "grid-column-start",
  "grid-column-end",
  "box-shadow",
  "background-image",
  "background-size",
  "background-position",
  "background-repeat",
  "background-clip",
  "background-origin",
  "background-attachment",
  "transform",
  "translate",
  "scale",
  "rotate",
  "transform-box",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "x",
  "y",
  "d",
  "clip",
  "scrollbar-width",
  "scroll-behavior",
  "border-image",
  "-webkit-border-image",
  "border-image-source",
  "border-image-slice",
  "border-image-width",
  "border-image-outset",
  "border-image-repeat",
  "clip-path",
  "clip-rule",
  "text-anchor",
  "dominant-baseline",
  "baseline-shift",
  "alignment-baseline",
  "transform-origin",
  "perspective",
  "perspective-origin",
  "outline-width",
  "outline-style",
  "outline-color",
  "outline-offset",
  "filter",
  "backdrop-filter",
  "mix-blend-mode",
  ...RADII,
  "pointer-events",
  "touch-action",
  "scroll-snap-type",
  "scroll-snap-align",
  "scroll-snap-stop",
  "scroll-padding-top",
  "scroll-padding-right",
  "scroll-padding-bottom",
  "scroll-padding-left",
  "scroll-margin-top",
  "scroll-margin-right",
  "scroll-margin-bottom",
  "scroll-margin-left",
  "z-index",
  "will-change",
  "overscroll-behavior-x",
  "overscroll-behavior-y",
  "isolation",
  "transform-style",
  "backface-visibility",
  "transition-property",
  "transition-duration",
  "transition-timing-function",
  "transition-delay",
  "transition-behavior",
  "animation-name",
  "animation-duration",
  "animation-timing-function",
  "animation-delay",
  "animation-iteration-count",
  "animation-direction",
  "animation-fill-mode",
  "animation-play-state",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "vector-effect",
  "stop-color",
  "stop-opacity",
  "content",
  "quotes",
  "counter-reset",
  "counter-increment",
  "counter-set",
  "list-style-type",
  "list-style-position",
  "list-style-image",
  "border-collapse",
  "border-spacing",
  "table-layout",
  "caption-side",
  "empty-cells",
  "width",
  "height",
  "min-width",
  "min-height",
  "max-width",
  "max-height",
  "inline-size",
  "block-size",
  "min-inline-size",
  "max-block-size",
  "flex-direction",
  "flex-wrap",
  "flex-basis",
  "justify-content",
  "align-content",
  "align-items",
  "justify-items",
  "align-self",
  "justify-self",
  "row-gap",
  "column-gap",
  "overflow-x",
  "overflow-y",
  "overflow-clip-margin",
  "aspect-ratio",
  "text-align",
  "white-space",
  "white-space-collapse",
  "text-wrap-mode",
  "text-wrap-style",
  "line-break",
  "-webkit-line-break",
  "hyphens",
  "hyphenate-character",
  "hyphenate-limit-chars",
  "text-align-last",
  "text-justify",
  "letter-spacing",
  "text-transform",
  "overflow-wrap",
  "word-break",
  "font-variant-numeric",
  "font-kerning",
  "font-variant-ligatures",
  "font-variant-caps",
  "font-variant-east-asian",
  "font-variant-position",
  "font-variant-alternates",
  "font-variant-emoji",
  "font-variant",
  "font-synthesis-weight",
  "font-synthesis-style",
  "font-synthesis-small-caps",
  "font-synthesis",
  "font-language-override",
  "font-size-adjust",
  "text-autospace",
  "font-feature-settings",
  "font-variation-settings",
  "font-stretch",
  "font-optical-sizing",
  "-webkit-line-clamp",
  "-webkit-box-orient",
  "-webkit-box-flex",
  "-webkit-box-ordinal-group",
  "-webkit-box-pack",
  "-webkit-box-align",
  "-webkit-box-direction",
  "object-fit",
  "image-orientation",
  "object-position",
  "inset-inline-start",
  "margin-block-end",
  "padding-inline-start",
  "border-inline-end-width",
  "margin",
  "padding",
  "inset",
  "border",
  "border-top",
  "border-block",
  "border-inline-start",
  "border-width",
  "border-style",
  "border-color",
  "outline",
  "gap",
  "overflow",
  "overscroll-behavior",
  "place-items",
  "place-content",
  "place-self",
  "flex",
  "flex-flow",
  "text-decoration",
  "container",
  "transition",
  "animation",
  "background",
  "margin-block",
  "padding-inline",
  "inset-block",
  "float",
  "text-shadow",
  "text-decoration-thickness",
  "mask-image",
  "mask-mode",
  "mask-position",
  "mask-size",
  "mask-repeat",
  "mask-origin",
  "mask-clip",
  "mask-composite",
  "backdrop-filter",
  "order",
  ...["top", "right", "bottom", "left"].flatMap((side) => [
    side,
    `margin-${side}`,
    `padding-${side}`,
    `border-${side}-width`,
    `border-${side}-style`,
    `border-${side}-color`,
  ]),
];

export const SKIPPED: Record<string, ReadonlyArray<string>> = {};

export const PLATFORM_SHAPED: Record<string, string> = {
  'input:is([type="date" i], [type="datetime-local" i], [type="month" i], [type="time" i], [type="week" i])':
    "phones show a chooser instead of desktop Chromium's segmented fields, so the platform captures check these inputs, and index.html sizes them with Chrome on Android's rules",
};

export const SHAPES = [
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
];

export type Geometry = {
  bbox: [number, number, number, number];
  ctm: [number, number, number, number, number, number];
};

export type Measured = {
  tag: string;
  rect: [number, number, number, number];
  rects: Array<[number, number, number, number]>;
  text: Array<[number, number, number, number]>;
  styles: Record<string, string>;
  hit: number;
  inSvg: boolean;
  geometry: Geometry | "raster" | null;
};

export const PSEUDOS = [
  "marker",
  "before",
  "after",
  "backdrop",
  "scroll-marker-group",
  "scroll-button(block-start)",
  "scroll-button(inline-start)",
  "scroll-button(inline-end)",
  "scroll-button(block-end)",
  "scroll-marker",
] as const;

export const PSEUDO_PROPERTIES = [
  "display",
  "content",
  "color",
  "background-color",
  "font-size",
  "font-weight",
  "line-height",
  "margin-left",
  "margin-right",
  "unicode-bidi",
];

export const TOLERANCE = 1 / 64 + 1e-4;
export const GEOMETRY_TOLERANCE = 1e-3;
export const TEXT_GEOMETRY_TOLERANCE = 0.5;
const COLOR_TOLERANCE = 5e-4;

const COLOR_FUNCTION = /\b(?:color|lab|lch|oklab|oklch)\([^)]*\)/g;
const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g;

function numbersOf(text: string): Array<number> {
  return Array.from(text.matchAll(NUMBER), (match) => Number(match[0]));
}

function isSameColor(want: string, got: string): boolean {
  if (want.replaceAll(NUMBER, "0") !== got.replaceAll(NUMBER, "0"))
    return false;
  const actual = numbersOf(got);
  return numbersOf(want).every((value, index) => {
    const other = actual[index] ?? NaN;
    return (
      Math.abs(value - other) <= COLOR_TOLERANCE * Math.max(1, Math.abs(value))
    );
  });
}

export function isNearStyle(
  want: string | undefined,
  got: string | undefined,
  tolerance: number,
): boolean {
  if (
    got == null ||
    want?.replaceAll(NUMBER, "0") !== got.replaceAll(NUMBER, "0")
  )
    return want === got;
  const actual = numbersOf(got);
  return numbersOf(want).every(
    (value, index) => Math.abs(value - (actual[index] ?? NaN)) <= tolerance,
  );
}

export const TEXT_DERIVED = ["perspective-origin"];

export function isSameStyle(
  want: string | undefined,
  got: string | undefined,
): boolean {
  if (want === got) return true;
  if (
    got == null ||
    want?.replaceAll(COLOR_FUNCTION, "()") !==
      got.replaceAll(COLOR_FUNCTION, "()")
  )
    return false;
  const actual = Array.from(got.matchAll(COLOR_FUNCTION), (match) => match[0]);
  return Array.from(want.matchAll(COLOR_FUNCTION), (match) => match[0]).every(
    (color, index) => isSameColor(color, actual[index] ?? ""),
  );
}

export const SEEK_FIXTURES = [
  "Seek",
  "Interpolation",
  "FontAxes",
  "MotionPathSeek",
];
export const SCROLL_FIXTURES = ["Timelines", "TimelineScope"];
export const SCROLL_OFFSETS = [0, 60, 150, 320, 2000];
export const PAINT_FIXTURES = [
  "Stacking",
  "StackingClips",
  "Perspective",
  "Preserve3d",
  "ContainmentPaint",
  "TopLayer",
  "TopLayerChanges",
  "TopLayerClosed",
  "ScrollMarkers",
  "CollapsedColumns",
  "ClipProxies",
  "IntersectingPlanes",
  "SvgForeignOrder",
  "SvgEmptyViewport",
  "SvgPointerEvents",
  "SvgTextHits",
  "SvgTextOrientation",
  "SvgTextBaseline",
  "SvgForeignClip",
  "SvgForeignMask",
  "SvgForeignFilter",
  "SvgForeignResource",
  "ClipPathHtml",
  "ClipRect",
  "MaskHtml",
  "FilterHtml",
  "MulticolHits",
  "MulticolPaint",
  "ScrollLayers",
  "CornerShapeHits",
];
export const SVG_PIXEL_DIFFERENCES: Record<string, Array<number>> = {
  Svg: [1, 2.625],
  CornerShapeDashes: [1, 2.625, 3],
};
export const HIT_STEP = 5;
export const HIT_AREA = { width: 390, height: 480 };
export const SEEK_TIMES = [0, 150, 400, 650, 990];
export const SEEK_PROPERTIES = [
  "transform",
  "translate",
  "scale",
  "rotate",
  "opacity",
  "color",
  "background-color",
  "width",
  "box-shadow",
  "filter",
  "background-image",
  "background-position",
  "background-size",
  "z-index",
  "--size",
  "--tint",
  "--count",
  "--plain",
  "font-variation-settings",
  "font-stretch",
  "baseline-shift",
  "offset-path",
  "offset-distance",
  "offset-position",
  "offset-anchor",
  "offset-rotate",
];
