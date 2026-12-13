import { once } from "#once";
export type Property = {
  name: string;
  custom: boolean;
  shorthand: boolean;
  flags: string;
  keywords: Set<string>;
};

const PROPERTIES = `
-epub-caption-side>caption-side -epub-text-combine>-webkit-text-combine
-epub-text-emphasis>text-emphasis
-epub-text-emphasis-color>text-emphasis-color
-epub-text-emphasis-style>text-emphasis-style
-epub-text-orientation>-webkit-text-orientation
-epub-text-transform>text-transform -epub-word-break>word-break
-epub-writing-mode>-webkit-writing-mode -webkit-align-content>
-webkit-align-items> -webkit-align-self> -webkit-animation>
-webkit-animation-delay> -webkit-animation-direction>
-webkit-animation-duration> -webkit-animation-fill-mode>
-webkit-animation-iteration-count> -webkit-animation-name>
-webkit-animation-play-state> -webkit-animation-timing-function>
-webkit-app-region> -webkit-appearance> -webkit-backface-visibility>
-webkit-background-clip> -webkit-background-origin> -webkit-background-size>
-webkit-border-after>border-block-end
-webkit-border-after-color>border-block-end-color
-webkit-border-after-style>border-block-end-style
-webkit-border-after-width>border-block-end-width
-webkit-border-before>border-block-start
-webkit-border-before-color>border-block-start-color
-webkit-border-before-style>border-block-start-style
-webkit-border-before-width>border-block-start-width
-webkit-border-bottom-left-radius> -webkit-border-bottom-right-radius>
-webkit-border-end>border-inline-end
-webkit-border-end-color>border-inline-end-color
-webkit-border-end-style>border-inline-end-style
-webkit-border-end-width>border-inline-end-width
-webkit-border-horizontal-spacing:l -webkit-border-image:npu
-webkit-border-radius> -webkit-border-start>border-inline-start
-webkit-border-start-color>border-inline-start-color
-webkit-border-start-style>border-inline-start-style
-webkit-border-start-width>border-inline-start-width
-webkit-border-top-left-radius> -webkit-border-top-right-radius>
-webkit-border-vertical-spacing:l -webkit-box-align
-webkit-box-decoration-break -webkit-box-direction -webkit-box-flex:n
-webkit-box-ordinal-group:n -webkit-box-orient -webkit-box-pack
-webkit-box-reflect -webkit-box-shadow> -webkit-box-sizing>
-webkit-clip-path> -webkit-column-break-after>break-after
-webkit-column-break-before>break-before
-webkit-column-break-inside>break-inside -webkit-column-count>
-webkit-column-gap> -webkit-column-rule> -webkit-column-rule-color>
-webkit-column-rule-style> -webkit-column-rule-width> -webkit-column-span>
-webkit-column-width> -webkit-columns> -webkit-filter> -webkit-flex>
-webkit-flex-basis> -webkit-flex-direction> -webkit-flex-flow>
-webkit-flex-grow> -webkit-flex-shrink> -webkit-flex-wrap>
-webkit-font-feature-settings> -webkit-font-smoothing
-webkit-hyphenate-character> -webkit-justify-content> -webkit-line-break
-webkit-line-clamp:n -webkit-locale:q -webkit-logical-height>block-size
-webkit-logical-width>inline-size -webkit-margin-after>margin-block-end
-webkit-margin-before>margin-block-start -webkit-margin-end>margin-inline-end
-webkit-margin-start>margin-inline-start -webkit-mask>
-webkit-mask-box-image:s -webkit-mask-box-image-outset:lnm
-webkit-mask-box-image-repeat -webkit-mask-box-image-slice:np
-webkit-mask-box-image-source:u -webkit-mask-box-image-width:lnpm
-webkit-mask-clip> -webkit-mask-composite> -webkit-mask-image>
-webkit-mask-origin> -webkit-mask-position> -webkit-mask-position-x:lp
-webkit-mask-position-y:lp -webkit-mask-repeat> -webkit-mask-size>
-webkit-max-logical-height>max-block-size
-webkit-max-logical-width>max-inline-size
-webkit-min-logical-height>min-block-size
-webkit-min-logical-width>min-inline-size -webkit-opacity> -webkit-order>
-webkit-padding-after>padding-block-end
-webkit-padding-before>padding-block-start
-webkit-padding-end>padding-inline-end
-webkit-padding-start>padding-inline-start -webkit-perspective>
-webkit-perspective-origin> -webkit-perspective-origin-x:lp
-webkit-perspective-origin-y:lp -webkit-print-color-adjust>
-webkit-rtl-ordering -webkit-ruby-position -webkit-shape-image-threshold>
-webkit-shape-margin> -webkit-shape-outside> -webkit-tap-highlight-color:c
-webkit-text-combine -webkit-text-decorations-in-effect
-webkit-text-emphasis> -webkit-text-emphasis-color>
-webkit-text-emphasis-position> -webkit-text-emphasis-style>
-webkit-text-fill-color:c -webkit-text-orientation -webkit-text-security
-webkit-text-size-adjust> -webkit-text-stroke:s -webkit-text-stroke-color:c
-webkit-text-stroke-width:l -webkit-transform> -webkit-transform-origin>
-webkit-transform-origin-x:lp -webkit-transform-origin-y:lp
-webkit-transform-origin-z:l -webkit-transform-style> -webkit-transition>
-webkit-transition-delay> -webkit-transition-duration>
-webkit-transition-property> -webkit-transition-timing-function>
-webkit-user-drag -webkit-user-modify -webkit-user-select>
-webkit-writing-mode accent-color:c=0 additive-symbols> align-content
align-items align-self alignment-baseline=1 all anchor-name=2 anchor-scope=3
animation:s animation-composition:,=4 animation-delay:T,
animation-direction:,=5 animation-duration:T, animation-fill-mode:,=6
animation-iteration-count:N,+=7 animation-name:,q=8 animation-play-state:,=9
animation-range:s animation-range-end:,lp animation-range-start:,lp
animation-timeline:,=a animation-timing-function:,=b animation-trigger:,
app-region appearance ascent-override> aspect-ratio:n backdrop-filter:u=2
backface-visibility=c background:s background-attachment:,=d
background-blend-mode:,=e background-clip:,=f background-color:c=g
background-image:I,=2 background-origin:,=h background-position:s
background-position-x:lp background-position-y:lp background-repeat
background-size:LP,+m=i base-palette> baseline-shift:LPn=j baseline-source=k
block-size:LP+=l border:s border-block:s border-block-color:s
border-block-end:s border-block-end-color=g border-block-end-style=m
border-block-end-width:L+=n border-block-start:s border-block-start-color=g
border-block-start-style=m border-block-start-width:L+=n border-block-style:s
border-block-width:s border-bottom:s border-bottom-color:c=g
border-bottom-left-radius:LPm border-bottom-right-radius:LPm
border-bottom-style=m border-bottom-width:L+=n border-collapse=o
border-color:s border-end-end-radius:LPm border-end-start-radius:LPm
border-image:s border-image-outset:LN+m border-image-repeat=p
border-image-slice:PN+ border-image-source:I=2 border-image-width:LPN+m=l
border-inline:s border-inline-color:s border-inline-end:s
border-inline-end-color=g border-inline-end-style=m
border-inline-end-width:L+=n border-inline-start:s
border-inline-start-color=g border-inline-start-style=m
border-inline-start-width:L+=n border-inline-style:s border-inline-width:s
border-left:s border-left-color:c=g border-left-style=m
border-left-width:L+=n border-radius:s border-right:s border-right-color:c=g
border-right-style=m border-right-width:L+=n border-shape=2 border-spacing:s
border-start-end-radius:LPm border-start-start-radius:LPm border-style:s
border-top:s border-top-color:c=g border-top-left-radius:LPm
border-top-right-radius:LPm border-top-style=m border-top-width:L+=n
border-width:s bottom:LP=l box-decoration-break box-shadow:m=2 box-sizing=q
break-after=r break-before=r break-inside=s buffered-rendering caption-side=t
caret-animation=u caret-color:c=0 caret-shape=v clear=w clip=l clip-path:u=x
clip-rule=y color:c=g color-interpolation=z color-interpolation-filters=z
color-rendering=l color-scheme:wm column-count:N+i1=l column-fill=10
column-gap:LP+=11 column-height:L+=l column-rule:s column-rule-break=12
column-rule-color:c=g column-rule-style=m column-rule-width:L+=n
column-span=3 column-width:L+=l column-wrap=13 columns:s contain=14
contain-intrinsic-block-size:L=2 contain-intrinsic-height:l
contain-intrinsic-inline-size:L=2 contain-intrinsic-size:s
contain-intrinsic-width:l container:s container-name:m=8 container-type=15
content:,qu content-visibility=16 corner-block-end-shape:s
corner-block-start-shape:s corner-bottom-left-shape corner-bottom-right-shape
corner-bottom-shape:s corner-end-end-shape corner-end-start-shape
corner-inline-end-shape:s corner-inline-start-shape:s corner-left-shape:s
corner-right-shape:s corner-shape:s corner-start-end-shape
corner-start-start-shape corner-top-left-shape corner-top-right-shape
corner-top-shape:s counter-increment:wm=2 counter-reset:wm=2 counter-set:wm=2
cursor=17 cx:LPn cy:LPn d=2 descent-override> direction=18 display=19
dominant-baseline=1a dynamic-range-limit=1b empty-cells=1c fallback>
field-sizing=1d fill:cu fill-opacity:PN fill-rule=y filter:u=2 flex:s
flex-basis:LP+=1e flex-direction=1f flex-flow:s flex-grow:N+
flex-line-count:N flex-shrink:N+ flex-wrap=1g float=1h flood-color:c=g
flood-opacity:PN font:s font-display> font-family:wmq
font-feature-settings=11 font-kerning=1i font-language-override:q=11
font-optical-sizing=a font-palette=1j font-size:LP+=1k font-size-adjust:N+=1l
font-stretch:P+=1m font-style=1n font-synthesis:s font-synthesis-small-caps=a
font-synthesis-style=a font-synthesis-weight=a font-variant:s
font-variant-alternates=11 font-variant-caps=1o font-variant-east-asian=1p
font-variant-emoji=1q font-variant-ligatures=1r font-variant-numeric=1s
font-variant-position=1t font-variation-settings=11 font-weight:N+1k=1u
forced-color-adjust=1v frame-sizing=1w gap:s grid:s grid-area:s
grid-auto-columns:LPF,+m=1x grid-auto-flow=1y grid-auto-rows:LPF,+m=1x
grid-column:s grid-column-end:n=l grid-column-gap>column-gap
grid-column-start:n=l grid-gap>gap grid-row:s grid-row-end:n=l
grid-row-gap>row-gap grid-row-start:n=l grid-template:s
grid-template-areas:q=2 grid-template-columns:lpfm=2
grid-template-rows:lpfm=2 height:LP+=1z hyphenate-character:q
hyphenate-limit-chars:n hyphens=20 image-orientation image-rendering=21
inherits> initial-letter:n initial-value> inline-size:LP+=l inset:s
inset-block:s inset-block-end:LP inset-block-start:LP inset-inline:s
inset-inline-end:LP inset-inline-start:LP interactivity=22 interest-delay:s
interest-delay-end:t interest-delay-start:t interpolate-size=23 isolation=24
justify-content justify-items justify-self left:LP=l letter-spacing:LP=11
lighting-color:c=g line-break=25 line-gap-override> line-height:LPN+=11
list-style:s list-style-image:I=2 list-style-position=26 list-style-type:wq
margin:s margin-block:s margin-block-end:LP margin-block-start:LP
margin-bottom:LP=l margin-inline:s margin-inline-end:LP
margin-inline-start:LP margin-left:LP=l margin-right:LP=l margin-top:LP=l
margin-trim marker:s marker-end:u=2 marker-mid:u=2 marker-start:u=2 mask:s
mask-clip mask-composite mask-image:u mask-mode mask-origin mask-position:s
mask-repeat mask-size:lpm mask-type=27 math-depth:Ni math-shift=28
math-style=28 max-block-size:LP+=2 max-height:LP+=2 max-inline-size:LP+=2
max-width:LP+=2 min-block-size:LP+ min-height:LP+ min-inline-size:LP+
min-width:LP+ mix-blend-mode=29 navigation> negative> object-fit=2a
object-position:O object-view-box=2 offset:s offset-anchor:O=l
offset-distance:LP offset-path:u=2 offset-position:O=2b offset-rotate:A=2c
opacity:PN order:Ni orphans:N+i1 outline:s outline-color:c=g outline-offset:L
outline-style=2d outline-width:L+=n overflow:s overflow-anchor=2e
overflow-block overflow-clip-margin:,l overflow-inline overflow-wrap=2f
overflow-x=2g overflow-y=2g overlay=a override-colors> overscroll-behavior:s
overscroll-behavior-block overscroll-behavior-inline overscroll-behavior-x=2h
overscroll-behavior-y=2h pad> padding:s padding-block:s padding-block-end:LP+
padding-block-start:LP+ padding-bottom:LP+ padding-inline:s
padding-inline-end:LP+ padding-inline-start:LP+ padding-left:LP+
padding-right:LP+ padding-top:LP+ page=8 page-break-after:s
page-break-before:s page-break-inside:s
page-orientation paint-order=2i perspective:L+=2 perspective-origin:O
place-content:s place-items:s place-self:s pointer-events=2j position=2k
position-anchor=1i position-area=2 position-try:s position-try-fallbacks=2
position-try-order=2l position-visibility=2m prefix> print-color-adjust
quotes=a r:LP+n range> reading-flow=2n reading-order:Ni resize=2o right:LP=l
rotate:a row-gap:LP+=11 row-rule:s row-rule-break=12 row-rule-color=g
row-rule-style=m row-rule-width:L=n ruby-align ruby-overhang ruby-position
rule:s rule-break:s rule-color:s rule-style:s rule-width:s rx:LP+n=l
ry:LP+n=l scale:np scroll-axis-lock=a scroll-behavior=2p
scroll-initial-target scroll-margin:s scroll-margin-block:s
scroll-margin-block-end:L scroll-margin-block-start:L scroll-margin-bottom:L
scroll-margin-inline:s scroll-margin-inline-end:L
scroll-margin-inline-start:L scroll-margin-left:L scroll-margin-right:L
scroll-margin-top:L scroll-marker-group=2q scroll-padding:s
scroll-padding-block:s scroll-padding-block-end:LP+=l
scroll-padding-block-start:LP+=l scroll-padding-bottom:LP+=l
scroll-padding-inline:s scroll-padding-inline-end:LP+=l
scroll-padding-inline-start:LP+=l scroll-padding-left:LP+=l
scroll-padding-right:LP+=l scroll-padding-top:LP+=l scroll-snap-align=2r
scroll-snap-stop=2s scroll-snap-type=2t scroll-target-group=a
scroll-timeline:s scroll-timeline-axis:, scroll-timeline-name:,
scrollbar-color scrollbar-gutter=2u scrollbar-width=2v
shape-image-threshold:Np shape-margin:LP+ shape-outside:I=2 shape-rendering=l
size:lm size-adjust> speak speak-as> src> stop-color:c=g stop-opacity:PN
stroke:cu stroke-dasharray:lnpm=2 stroke-dashoffset:LPn stroke-linecap=2w
stroke-linejoin=2x stroke-miterlimit:N+ stroke-opacity:PN stroke-width:LP+n
suffix> symbols> syntax> system> tab-size:LN+i table-layout=2y text-align=2z
text-align-last=30 text-anchor=31 text-autospace=11 text-box:s text-box-edge
text-box-trim=32 text-combine-upright=3 text-decoration:s
text-decoration-color:c=g text-decoration-inset:LPm=l text-decoration-line=33
text-decoration-skip-ink=34 text-decoration-style=35
text-decoration-thickness:LP=36 text-emphasis:s text-emphasis-color:c=g
text-emphasis-position text-emphasis-style:q text-fit text-indent:LP
text-justify=37 text-orientation=38 text-overflow:q=39 text-rendering=l
text-shadow:m=2 text-size-adjust:P=a text-spacing-trim=3a text-transform=3b
text-underline-offset:LP=l text-underline-position=3c text-wrap:s
text-wrap-mode=3d text-wrap-style=3e timeline-scope:, timeline-trigger:s
timeline-trigger-activation-range:s timeline-trigger-activation-range-end:,lp
timeline-trigger-activation-range-start:,lp timeline-trigger-active-range:s
timeline-trigger-active-range-end:,lp timeline-trigger-active-range-start:,lp
timeline-trigger-name:, timeline-trigger-source:,=a top:LP=l touch-action=3f
transform:X=2 transform-box=3g transform-origin:lpm transform-style=3h
transition:s transition-behavior:,=3i transition-delay:T,
transition-duration:T, transition-property=2 transition-timing-function:,=b
translate:lpm trigger-scope=3 types> unicode-bidi=3j unicode-range>
user-select=3k vector-effect=3l vertical-align:LP=3m view-timeline:s
view-timeline-axis:, view-timeline-inset:,lpm view-timeline-name:,
view-transition-class:wm=2 view-transition-group=3n view-transition-name=a
view-transition-scope=3 visibility=3o white-space:s white-space-collapse=3p
widows:N+i1 width:LP+=1z will-change:w=l window-drag word-break=3q
word-spacing:LP=11 word-wrap>overflow-wrap writing-mode=3r x:LPn y:LPn
z-index:Ni=l zoom:np
column-rule-inset column-rule-inset-cap column-rule-inset-cap-end
column-rule-inset-cap-start column-rule-inset-end column-rule-inset-junction
column-rule-inset-junction-end column-rule-inset-junction-start
column-rule-inset-start column-rule-visibility-items page-margin-safety result
row-rule-inset row-rule-inset-cap row-rule-inset-cap-end row-rule-inset-cap-start
row-rule-inset-end row-rule-inset-junction row-rule-inset-junction-end
row-rule-inset-junction-start row-rule-inset-start row-rule-visibility-items
rule-inset rule-inset-cap rule-inset-end rule-inset-junction rule-inset-start
rule-overlap rule-visibility-items
`;

const KEYWORDS = `
auto currentcolor|
auto baseline alphabetic ideographic middle central mathematical text-before-edge text-after-edge hanging|
none|none all|add replace accumulate|
normal reverse alternate alternate-reverse|none both forwards backwards|
infinite|*|running paused|none auto|
ease ease-in ease-out ease-in-out linear jump-start jump-end jump-none jump-both step-start step-end|
visible hidden|fixed scroll local|
normal multiply screen overlay darken lighten color-dodge color-burn hard-light soft-light difference exclusion hue saturation color luminosity|
text border-box content-box padding-box border-area|currentcolor|
border-box content-box padding-box|auto contain cover|baseline sub super|
auto first last|auto|
none hidden solid double dotted dashed groove ridge inset outset|
thin medium thick|separate collapse|repeat space round stretch|
border-box content-box|
auto right left avoid avoid-page page recto verso avoid-column column|
auto avoid avoid-page avoid-column|top bottom|auto manual|
auto block bar underscore|none both right left inline-start inline-end|
none border-box content-box margin-box padding-box fill-box stroke-box view-box|
nonzero evenodd|auto srgb|auto balance|normal|none normal|auto wrap nowrap|
none content strict size inline-size layout style paint|
normal size inline-size scroll-state|auto visible hidden|
none auto text default move copy context-menu help pointer progress wait cell crosshair vertical-text alias no-drop not-allowed e-resize n-resize ne-resize nw-resize s-resize se-resize sw-resize w-resize ew-resize ns-resize nesw-resize nwse-resize col-resize row-resize all-scroll zoom-in zoom-out grab grabbing|
ltr rtl|
none inline block math ruby contents flow flow-root table flex grid table-row-group table-header-group table-footer-group table-row table-cell table-column-group table-column table-caption ruby-text inline-block inline-table inline-flex inline-grid list-item -webkit-box -webkit-inline-box|
auto alphabetic ideographic middle central mathematical text-before-edge text-after-edge hanging|
no-limit standard constrained|show hide|content fixed|
auto content min-content max-content fit-content|
column row row-reverse column-reverse|wrap balance nowrap wrap-reverse|
none right left inline-start inline-end|none auto normal|normal light dark|
xx-small x-small small medium large x-large xx-large xxx-large larger smaller -webkit-xxx-large|
none ex-height cap-height ch-width ic-width ic-height from-font|
normal ultra-condensed extra-condensed condensed semi-condensed semi-expanded expanded extra-expanded ultra-expanded|
normal italic oblique|
normal small-caps all-small-caps petite-caps all-petite-caps unicase titling-caps|
normal ruby full-width jis78 jis83 jis90 jis04 simplified traditional proportional-width|
text normal emoji unicode|
none normal common-ligatures no-common-ligatures contextual no-contextual discretionary-ligatures no-discretionary-ligatures historical-ligatures no-historical-ligatures|
normal ordinal slashed-zero lining-nums oldstyle-nums diagonal-fractions stacked-fractions proportional-nums tabular-nums|
normal sub super|normal bolder lighter bold|none auto preserve-parent-color|
auto content-width content-height content-block-size content-inline-size|
auto min-content max-content|column row|
auto min-content max-content fit-content|none auto manual|
auto crisp-edges pixelated -webkit-optimize-contrast|auto inert|
numeric-only allow-keywords|auto isolate|auto normal strict loose anywhere|
inside outside|luminance alpha|normal compact|
normal plus-lighter multiply screen overlay darken lighten color-dodge color-burn hard-light soft-light difference exclusion hue saturation color luminosity|
none fill contain cover scale-down|auto normal|auto reverse|
none auto hidden solid double dotted dashed groove ridge inset outset|
none auto visible|normal anywhere break-word|
auto visible hidden clip scroll overlay|none auto contain|
fill stroke normal markers|none auto fill stroke all visible painted|
fixed static relative absolute sticky|
normal most-width most-height most-block-size most-inline-size|
always anchors-visible no-overflow|
normal source-order flex-visual flex-flow grid-rows grid-columns grid-order|
none auto both inline block horizontal vertical|auto smooth|none after before|
none start end center|normal always|
none proximity mandatory both inline block x y|auto stable both-edges|
none auto thin|round butt square|round miter bevel|auto fixed|
start end right left center justify -webkit-center -webkit-left -webkit-right|
auto start end right left center justify|start end middle|
none trim-start trim-end trim-both|
none blink underline overline line-through spelling-error grammar-error|
none auto all|solid double dotted dashed wavy|auto from-font|
none auto inter-character inter-word|mixed upright sideways|clip ellipsis|
normal trim-start space-all space-first|
none capitalize uppercase lowercase full-width full-size-kana math-auto|
auto right left from-font under|wrap nowrap|auto balance stable pretty|
none auto pan-x pan-left pan-right pan-y pan-up pan-down pinch-zoom manipulation|
border-box content-box fill-box stroke-box view-box|flat preserve-3d|
normal allow-discrete|
normal isolate embed bidi-override isolate-override plaintext|
none auto text all|none non-scaling-stroke|
baseline middle sub super text-bottom text-top|normal contain nearest|
visible hidden collapse|collapse preserve preserve-breaks break-spaces|
normal break-word break-all keep-all auto-phrase|
horizontal-tb vertical-rl vertical-lr sideways-rl sideways-lr
`;

export const keywordSets = once(() =>
  KEYWORDS.replaceAll("\n", "")
    .split("|")
    .map((set) => new Set(set.trim().split(" "))),
);

const catalog = once(
  () =>
    new Map(
      PROPERTIES.trim()
        .split(/\s+/)
        .map((entry) => catalogEntry(entry)),
    ),
);

function catalogEntry(entry: string): [string, Property | string] {
  const alias = /^([^>]+)>(.*)$/.exec(entry);
  if (alias != null) {
    const [, name = "", target = ""] = alias;
    return [name, target === "" ? name.replace(/^-webkit-/, "") : target];
  }
  const [, name = "", flags = "", index] =
    /^([^:=]+)(?::([^=]*))?(?:=(\w+))?$/.exec(entry) ?? [];
  const keywords =
    index == null ? null : keywordSets()[Number.parseInt(index, 36)];
  return [
    name,
    {
      name,
      custom: false,
      shorthand: flags === "s",
      flags,
      keywords: keywords ?? new Set(),
    },
  ];
}

export function resolve(name: string): Property | null {
  if (name.startsWith("--"))
    return name.length > 2
      ? { name, custom: true, shorthand: false, flags: "", keywords: new Set() }
      : null;
  const properties = catalog();
  let key = name.toLowerCase();
  let found = properties.get(key);
  while (typeof found === "string" && found !== key) {
    key = found;
    found = properties.get(found);
  }
  return typeof found === "object" ? found : null;
}

function camelCase(name: string): string {
  return name
    .replace(/^-/, "")
    .replaceAll(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

export const propertyNames = once((): ReadonlyArray<string> =>
  [...catalog().keys()]
    .map((name) => camelCase(name))
    .toSorted((left, right) => (left < right ? -1 : Number(left > right))),
);

const named = once(() => new Set(propertyNames()));

export function isPropertyName(name: string): boolean {
  const properties = catalog();
  return (
    properties.has(name) || (named().has(name) && properties.has(dashed(name)))
  );
}

export function dashed(name: string): string {
  if (name === "cssFloat") return "float";
  if (name.startsWith("--")) return name;
  const text = name.replaceAll(
    /[A-Z]/g,
    (letter) => `-${letter.toLowerCase()}`,
  );
  return /^(?:webkit|moz|ms)-/.test(text) ? `-${text}` : text;
}
