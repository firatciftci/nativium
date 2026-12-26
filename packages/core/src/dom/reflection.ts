import type { SNNode } from "#renderer";
import {
  baseOf,
  computedOf,
  createText,
  document,
  formOwner,
  handlerDescriptors,
  interfaces,
  isConnectedAnywhere,
  nodeTree,
  ownerOf,
  setScriptText,
  slots,
  SNDocument,
  SNElement,
  SNText,
  textOf,
  textWithBreaks,
  writeAttribute,
} from "#renderer";
import { DOMException, invokeOn } from "#web/events";
import { declarationOf } from "./xml-markup.ts";

type Kind = "string" | "nullable" | "url" | "boolean";

interface Numeric {
  type: "long" | "limited" | "unsigned" | "positive" | "fallback" | "clamped";
  fallback: number;
  min?: number;
  max?: number;
  message?: (value: number) => string;
}

interface Enumerated {
  keywords: string;
  missing: string | null;
  invalid: string;
  empty?: string;
  isNullable?: boolean;
  isCustom?: boolean;
}

const RENAMED: Record<string, string> = {
  ch: "char",
  chOff: "charoff",
  acceptCharset: "accept-charset",
  httpEquiv: "http-equiv",
  defaultSelected: "selected",
};

const CELL = "align ch chOff vAlign";

const SIMPLE: Record<string, Record<Kind, string>> = {
  Element: { string: "elementTiming", nullable: "", url: "", boolean: "" },
  HTMLElement: { string: "accessKey", nullable: "", url: "", boolean: "" },
  HTMLAnchorElement: {
    string: "charset coords hreflang ping rev shape",
    nullable: "",
    url: "",
    boolean: "",
  },
  HTMLAreaElement: {
    string: "coords ping shape",
    nullable: "",
    url: "",
    boolean: "noHref",
  },
  HTMLBodyElement: {
    string: "background",
    nullable: "aLink bgColor link text vLink",
    url: "",
    boolean: "",
  },
  HTMLBRElement: { string: "clear", nullable: "", url: "", boolean: "" },
  HTMLDirectoryElement: {
    string: "",
    nullable: "",
    url: "",
    boolean: "compact",
  },
  HTMLDivElement: { string: "align", nullable: "", url: "", boolean: "" },
  HTMLDListElement: { string: "", nullable: "", url: "", boolean: "compact" },
  HTMLEmbedElement: {
    string: "align height name type width",
    nullable: "",
    url: "src",
    boolean: "",
  },
  HTMLFontElement: {
    string: "face size",
    nullable: "color",
    url: "",
    boolean: "",
  },
  HTMLFormElement: {
    string: "acceptCharset",
    nullable: "",
    url: "",
    boolean: "",
  },
  HTMLFrameElement: {
    string: "frameBorder name scrolling",
    nullable: "marginHeight marginWidth",
    url: "longDesc src",
    boolean: "noResize",
  },
  HTMLFrameSetElement: {
    string: "cols rows",
    nullable: "",
    url: "",
    boolean: "",
  },
  HTMLHeadingElement: { string: "align", nullable: "", url: "", boolean: "" },
  HTMLHRElement: {
    string: "align color size width",
    nullable: "",
    url: "",
    boolean: "noShade",
  },
  HTMLHtmlElement: { string: "version", nullable: "", url: "", boolean: "" },
  HTMLIFrameElement: {
    string: "align csp frameBorder height scrolling width",
    nullable: "marginHeight marginWidth",
    url: "longDesc",
    boolean: "allowPaymentRequest credentialless",
  },
  HTMLImageElement: {
    string: "align sizes srcset useMap",
    nullable: "border",
    url: "longDesc lowsrc",
    boolean: "isMap",
  },
  HTMLInputElement: {
    string: "align dirName useMap",
    nullable: "",
    url: "",
    boolean: "incremental webkitdirectory",
  },
  HTMLLegendElement: { string: "align", nullable: "", url: "", boolean: "" },
  HTMLLinkElement: {
    string: "charset hreflang imageSizes imageSrcset integrity rev",
    nullable: "",
    url: "",
    boolean: "",
  },
  HTMLMarqueeElement: {
    string: "behavior bgColor direction height width",
    nullable: "",
    url: "",
    boolean: "trueSpeed",
  },
  HTMLMenuElement: { string: "", nullable: "", url: "", boolean: "compact" },
  HTMLMetaElement: {
    string: "content httpEquiv scheme",
    nullable: "",
    url: "",
    boolean: "",
  },
  HTMLModElement: {
    string: "dateTime",
    nullable: "",
    url: "cite",
    boolean: "",
  },
  HTMLObjectElement: {
    string: "align archive code codeType height name standby type useMap width",
    nullable: "border",
    url: "codeBase data",
    boolean: "declare",
  },
  HTMLOListElement: {
    string: "",
    nullable: "",
    url: "",
    boolean: "compact reversed",
  },
  HTMLOptionElement: {
    string: "",
    nullable: "",
    url: "",
    boolean: "defaultSelected",
  },
  HTMLParagraphElement: { string: "align", nullable: "", url: "", boolean: "" },
  HTMLParamElement: { string: "valueType", nullable: "", url: "", boolean: "" },
  HTMLQuoteElement: { string: "", nullable: "", url: "cite", boolean: "" },
  HTMLScriptElement: {
    string: "charset event integrity",
    nullable: "",
    url: "",
    boolean: "defer noModule",
  },
  HTMLSourceElement: {
    string: "sizes srcset",
    nullable: "",
    url: "",
    boolean: "",
  },
  HTMLTableCaptionElement: {
    string: "align",
    nullable: "",
    url: "",
    boolean: "",
  },
  HTMLTableCellElement: {
    string: `${CELL} abbr axis headers height width`,
    nullable: "bgColor",
    url: "",
    boolean: "noWrap",
  },
  HTMLTableColElement: {
    string: `${CELL} width`,
    nullable: "",
    url: "",
    boolean: "",
  },
  HTMLTableElement: {
    string: "align border frame rules summary width",
    nullable: "bgColor cellPadding cellSpacing",
    url: "",
    boolean: "",
  },
  HTMLTableRowElement: {
    string: CELL,
    nullable: "bgColor",
    url: "",
    boolean: "",
  },
  HTMLTableSectionElement: { string: CELL, nullable: "", url: "", boolean: "" },
  HTMLTemplateElement: {
    string: "shadowRootCustomElementRegistry",
    nullable: "",
    url: "",
    boolean:
      "shadowRootClonable shadowRootDelegatesFocus shadowRootSerializable",
  },
  HTMLTextAreaElement: {
    string: "dirName wrap",
    nullable: "",
    url: "",
    boolean: "",
  },
  HTMLTimeElement: { string: "dateTime", nullable: "", url: "", boolean: "" },
  HTMLUListElement: { string: "", nullable: "", url: "", boolean: "compact" },
  HTMLMediaElement: {
    string: "",
    nullable: "",
    url: "",
    boolean: "disableRemotePlayback",
  },
  HTMLTrackElement: {
    string: "srclang",
    nullable: "",
    url: "",
    boolean: "default",
  },
  HTMLVideoElement: {
    string: "",
    nullable: "",
    url: "",
    boolean: "disablePictureInPicture",
  },
};

const UNSIGNED: Numeric = { type: "unsigned", fallback: 0 };
const LIMITED: Numeric = { type: "limited", fallback: -1 };

const NUMERIC: Record<string, Record<string, Numeric>> = {
  HTMLImageElement: { hspace: UNSIGNED, vspace: UNSIGNED },
  HTMLInputElement: {
    maxLength: LIMITED,
    minLength: LIMITED,
    size: {
      type: "positive",
      fallback: 20,
      message: (value) =>
        `The value provided is ${value}, which is an invalid size.`,
    },
  },
  HTMLLIElement: { value: { type: "long", fallback: 0 } },
  HTMLMarqueeElement: {
    hspace: UNSIGNED,
    vspace: UNSIGNED,
    scrollAmount: { type: "unsigned", fallback: 6 },
    scrollDelay: { type: "unsigned", fallback: 85 },
  },
  HTMLObjectElement: { hspace: UNSIGNED, vspace: UNSIGNED },
  HTMLOListElement: { start: { type: "long", fallback: 1 } },
  HTMLPreElement: { width: { type: "long", fallback: 0 } },
  HTMLSelectElement: { size: UNSIGNED },
  HTMLSourceElement: { height: UNSIGNED, width: UNSIGNED },
  HTMLTableCellElement: {
    colSpan: { type: "clamped", fallback: 1, min: 1, max: 1000 },
    rowSpan: { type: "clamped", fallback: 1, min: 0, max: 65_534 },
  },
  HTMLTableColElement: {
    span: { type: "clamped", fallback: 1, min: 1, max: 1000 },
  },
  HTMLVideoElement: { height: UNSIGNED, width: UNSIGNED },
  HTMLTextAreaElement: {
    maxLength: LIMITED,
    minLength: LIMITED,
    cols: { type: "fallback", fallback: 20 },
    rows: { type: "fallback", fallback: 2 },
  },
};

const FETCH_PRIORITY: Enumerated = {
  keywords: "high low auto",
  missing: "auto",
  invalid: "auto",
};

const REFERRER_POLICY: Enumerated = {
  keywords:
    "no-referrer no-referrer-when-downgrade same-origin origin strict-origin origin-when-cross-origin strict-origin-when-cross-origin unsafe-url",
  missing: "",
  invalid: "",
};

const CROSS_ORIGIN: Enumerated = {
  keywords: "anonymous use-credentials",
  missing: null,
  invalid: "anonymous",
  isNullable: true,
};

const ENUMERATED: Record<string, Record<string, Enumerated>> = {
  HTMLElement: {
    enterKeyHint: {
      keywords: "enter done go next previous search send",
      missing: "",
      invalid: "",
    },
    dir: { keywords: "ltr rtl auto", missing: "", invalid: "" },
    virtualKeyboardPolicy: {
      keywords: "auto manual",
      missing: "",
      invalid: "",
    },
    inputMode: {
      keywords: "none text tel url email numeric decimal search",
      missing: "",
      invalid: "",
    },
  },
  HTMLAnchorElement: { referrerPolicy: REFERRER_POLICY },
  HTMLAreaElement: { referrerPolicy: REFERRER_POLICY },
  HTMLFormElement: {
    autocomplete: { keywords: "on off", missing: "on", invalid: "on" },
  },
  HTMLIFrameElement: {
    loading: { keywords: "lazy eager", missing: "auto", invalid: "auto" },
    referrerPolicy: REFERRER_POLICY,
  },
  HTMLButtonElement: {
    command: {
      keywords:
        "show-modal close request-close show-popover hide-popover toggle-popover",
      missing: "",
      invalid: "",
      isCustom: true,
    },
  },
  HTMLImageElement: {
    decoding: { keywords: "sync async auto", missing: "auto", invalid: "auto" },
    fetchPriority: FETCH_PRIORITY,
    loading: { keywords: "lazy eager", missing: "auto", invalid: "auto" },
    crossOrigin: CROSS_ORIGIN,
    referrerPolicy: REFERRER_POLICY,
  },
  HTMLLinkElement: {
    as: {
      keywords: "fetch font image script style track",
      missing: "",
      invalid: "",
    },
    fetchPriority: FETCH_PRIORITY,
    crossOrigin: CROSS_ORIGIN,
    referrerPolicy: REFERRER_POLICY,
  },
  HTMLScriptElement: {
    fetchPriority: FETCH_PRIORITY,
    crossOrigin: CROSS_ORIGIN,
    referrerPolicy: { ...REFERRER_POLICY, isNullable: true },
  },
  HTMLMediaElement: {
    loading: { keywords: "lazy eager", missing: "eager", invalid: "eager" },
    crossOrigin: CROSS_ORIGIN,
    preload: {
      keywords: "none metadata auto",
      missing: "metadata",
      invalid: "metadata",
      empty: "auto",
    },
  },
  HTMLTrackElement: {
    kind: {
      keywords: "subtitles captions descriptions chapters metadata",
      missing: "subtitles",
      invalid: "metadata",
    },
  },
  HTMLCanvasElement: {
    content: { keywords: "fallback", missing: "fallback", invalid: "fallback" },
  },
  HTMLTableCellElement: {
    scope: { keywords: "row col rowgroup colgroup", missing: "", invalid: "" },
  },
  SVGAElement: { referrerPolicy: REFERRER_POLICY },
  HTMLTemplateElement: {
    shadowRootMode: { keywords: "open closed", missing: "", invalid: "" },
    shadowRootSlotAssignment: {
      keywords: "named manual",
      missing: "named",
      invalid: "named",
    },
  },
};

const MAX_LONG = 2_147_483_647;

function flag(value: unknown, on: string, off: string | null): string | null {
  const isOn = Boolean(value);
  return isOn ? on : off;
}

function attributeOf(property: string): string {
  return RENAMED[property] ?? property.toLowerCase();
}

function read(element: SNElement, attribute: string): string | null {
  return slots(element).attributes.get(attribute) ?? null;
}

function resolved(value: string, element: SNElement): string {
  try {
    return new URL(value, baseOf(element)).href;
  } catch {
    return value;
  }
}

function accessor(
  get: (element: SNElement) => unknown,
  set: (element: SNElement, value: unknown) => void,
): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: true,
    get(this: SNElement): unknown {
      return get(this);
    },
    set(this: SNElement, value: unknown) {
      set(this, value);
    },
  };
}

function simple(kind: Kind, attribute: string): PropertyDescriptor {
  if (kind === "boolean")
    return accessor(
      (element) => read(element, attribute) != null,
      (element, value) =>
        writeAttribute(element, attribute, flag(value, "", null)),
    );
  return accessor(
    (element) => {
      const value = read(element, attribute);
      if (value == null) return "";
      return kind === "url" ? resolved(value, element) : value;
    },
    (element, value) =>
      writeAttribute(
        element,
        attribute,
        kind === "nullable" && value === null ? "" : String(value),
      ),
  );
}

function parseInteger(text: string): number | null {
  const match = /^[\t\n\f\r ]*([+-]?)(\d+)/.exec(text);
  if (match == null) return null;
  const value = Number(match[2]);
  return match[1] === "-" ? -value : value;
}

function toInt32(value: unknown): number {
  return Int32Array.of(Number(value))[0] ?? 0;
}

function toUint32(value: unknown): number {
  return Uint32Array.of(Number(value))[0] ?? 0;
}

function lengthProblem(
  element: SNElement,
  property: string,
  value: number,
): string | null {
  if (value < 0) return `The value provided (${value}) is not positive or 0.`;
  const isMaximum = property === "maxLength";
  const other: unknown = Reflect.get(
    element,
    isMaximum ? "minLength" : "maxLength",
  );
  if (typeof other !== "number" || other < 0) return null;
  if (isMaximum && value < other)
    return `The maxLength provided (${value}) is less than the minimum bound (${other}).`;
  if (!isMaximum && value > other)
    return `The minLength provided (${value}) is greater than the maximum bound (${other}).`;
  return null;
}

function checkLength(
  element: SNElement,
  owner: string,
  property: string,
  value: number,
): void {
  const problem = lengthProblem(element, property, value);
  if (problem != null)
    throw new DOMException(
      `Failed to set the '${property}' property on '${owner}': ${problem}`,
      "IndexSizeError",
    );
}

function reflectedNumber(spec: Numeric, value: number): number {
  const { type, fallback } = spec;
  if (type === "long")
    return value >= -MAX_LONG - 1 && value <= MAX_LONG ? value : fallback;
  if (type === "clamped")
    return value < 0
      ? fallback
      : Math.min(Math.max(value, spec.min ?? 0), spec.max ?? MAX_LONG);
  const lowest = type === "unsigned" || type === "limited" ? 0 : 1;
  return value >= lowest && value <= MAX_LONG ? value : fallback;
}

function numeric(
  spec: Numeric,
  attribute: string,
  owner: string,
  property: string,
): PropertyDescriptor {
  const { type, fallback } = spec;
  return accessor(
    (element) => {
      const text = read(element, attribute);
      const value = text == null ? null : parseInteger(text);
      return value == null ? fallback : reflectedNumber(spec, value);
    },
    (element, raw) => {
      if (type === "long" || type === "limited") {
        const value = toInt32(raw);
        if (type === "limited") checkLength(element, owner, property, value);
        writeAttribute(element, attribute, String(value));
        return;
      }
      const value = toUint32(raw);
      if (type === "positive" && value === 0)
        throw new DOMException(
          `Failed to set the '${property}' property on '${owner}': ${spec.message?.(value) ?? `The value provided (${value}) is 0.`}`,
          "IndexSizeError",
        );
      const isInvalid =
        value > MAX_LONG || (type === "fallback" && value === 0);
      writeAttribute(element, attribute, String(isInvalid ? fallback : value));
    },
  );
}

function enumerated(spec: Enumerated, attribute: string): PropertyDescriptor {
  const keywords = new Set(spec.keywords.split(" "));
  return accessor(
    (element) => {
      const value = read(element, attribute);
      if (value == null) return spec.missing;
      if (value === "" && spec.empty != null) return spec.empty;
      if (spec.isCustom === true && value.startsWith("--")) return value;
      const lowered = asciiLower(value);
      return keywords.has(lowered) ? lowered : spec.invalid;
    },
    (element, value) =>
      writeAttribute(
        element,
        attribute,
        value == null && spec.isNullable === true ? null : String(value),
      ),
  );
}

function isEnabledUpward(
  element: SNElement,
  attribute: string,
  decide: (value: string) => boolean | null,
): boolean {
  for (
    let current: SNElement | null = element;
    current != null;
    current = nodeTree.element(current)
  ) {
    const value = read(current, attribute);
    const decided = value == null ? null : decide(value.toLowerCase());
    if (decided != null) return decided;
  }
  return true;
}

const FORM_ASSOCIATED = new Set([
  "button",
  "fieldset",
  "input",
  "object",
  "output",
  "select",
  "textarea",
]);

function fromForm(element: SNElement, attribute: string): string | null {
  const own = read(element, attribute);
  if (own != null || !FORM_ASSOCIATED.has(slots(element).tag)) return own;
  const form = formOwner(element);
  return form == null ? null : read(form, attribute);
}

function merge(into: SNNode | null, from: SNNode | null): void {
  if (!(into instanceof SNText) || !(from instanceof SNText)) return;
  into.data += from.data;
  from.remove();
}

const CONTENT_EDITABLE = new Set(["true", "false", "plaintext-only"]);

const htmlMembers: PropertyDescriptorMap = {
  autocapitalize: accessor(
    (element) => {
      const value = fromForm(element, "autocapitalize");
      if (value == null) return "";
      const lowered = value.toLowerCase();
      if (lowered === "none" || lowered === "off") return "none";
      if (lowered === "words" || lowered === "characters") return lowered;
      return lowered === "" ? "" : "sentences";
    },
    (element, value) =>
      writeAttribute(element, "autocapitalize", String(value)),
  ),
  autocorrect: accessor(
    (element) => fromForm(element, "autocorrect")?.toLowerCase() !== "off",
    (element, value) =>
      writeAttribute(element, "autocorrect", flag(value, "on", "off")),
  ),
  contentEditable: accessor(
    (element) => {
      const value = read(element, "contenteditable")?.toLowerCase();
      if (value == null) return "inherit";
      if (value === "") return "true";
      return CONTENT_EDITABLE.has(value) ? value : "inherit";
    },
    (element, raw) => {
      const value = String(raw);
      const lowered = value.toLowerCase();
      if (lowered === "inherit") {
        writeAttribute(element, "contenteditable", null);
        return;
      }
      if (!CONTENT_EDITABLE.has(lowered))
        throw new DOMException(
          `Failed to set the 'contentEditable' property on 'HTMLElement': The value provided ('${value}') is not one of 'true', 'false', 'plaintext-only', or 'inherit'.`,
          "SyntaxError",
        );
      writeAttribute(element, "contenteditable", lowered);
    },
  ),
  draggable: accessor(
    (element) => {
      const value = read(element, "draggable")?.toLowerCase();
      if (value === "true") return true;
      if (value === "false") return false;
      const { tag } = slots(element);
      return tag === "img" || (tag === "a" && read(element, "href") != null);
    },
    (element, value) =>
      writeAttribute(element, "draggable", flag(value, "true", "false")),
  ),
  spellcheck: accessor(
    (element) =>
      isEnabledUpward(element, "spellcheck", (value) => {
        if (value === "false") return false;
        return value === "true" || value === "" ? true : null;
      }),
    (element, value) =>
      writeAttribute(element, "spellcheck", flag(value, "true", "false")),
  ),
  translate: accessor(
    (element) =>
      isEnabledUpward(element, "translate", (value) => {
        if (value === "no") return false;
        return value === "yes" || value === "" ? true : null;
      }),
    (element, value) =>
      writeAttribute(element, "translate", flag(value, "yes", "no")),
  ),
  writingSuggestions: accessor(
    (element) =>
      String(
        isEnabledUpward(element, "writingsuggestions", (value) => {
          if (value === "false") return false;
          return value === "true" || value === "" ? true : null;
        }),
      ),
    (element, value) =>
      writeAttribute(element, "writingsuggestions", String(value)),
  ),
  outerText: accessor(
    (element) => element.innerText,
    (element, value) => {
      const parent = nodeTree.parent(element);
      if (parent == null)
        throw new DOMException(
          "Failed to set the 'outerText' property on 'HTMLElement': The element has no parent.",
          "NoModificationAllowedError",
        );
      const nodes = textWithBreaks(String(value));
      if (nodes.length === 0) nodes.push(createText(""));
      element.replaceWith(...nodes);
      const [first] = nodes;
      const last = nodes.at(-1);
      if (last != null) merge(last, last.nextSibling);
      if (first != null) merge(first.previousSibling, first);
    },
  ),
};

function childText(element: SNElement): string {
  let text = "";
  for (const child of nodeTree.children(element))
    if (child instanceof SNText) text += child.data;
  return text;
}

function replaceText(element: SNElement, value: unknown): void {
  element.textContent = String(value);
}

function pixels(text: string): number {
  return Number(text.replace(/px$/, "")) || 0;
}

function renderedSize(
  element: SNElement,
  axis: "width" | "height",
): number | null {
  if (!isConnectedAnywhere(element)) return null;
  const rects = invokeOn(element, "getClientRects") as DOMRectList;
  if (rects.length === 0) return null;
  const sides = axis === "width" ? ["left", "right"] : ["top", "bottom"];
  let size = element.getBoundingClientRect()[axis];
  for (const side of sides)
    size -=
      pixels(computedOf(element, `padding-${side}`)) +
      pixels(computedOf(element, `border-${side}-width`));
  return Math.max(0, Math.round(size));
}

function imageDimension(axis: "width" | "height"): PropertyDescriptor {
  return accessor(
    (element) => {
      if (
        slots(element).tag === "input" &&
        read(element, "type")?.toLowerCase() !== "image"
      )
        return 0;
      const rendered = renderedSize(element, axis);
      if (rendered != null) return rendered;
      const value = parseInteger(read(element, axis) ?? "");
      if (value != null && value >= 0 && value <= 0xff_ff_ff_ff) return value;
      return Number(
        (Reflect.get(
          element,
          axis === "width" ? "naturalWidth" : "naturalHeight",
        ) as number | undefined) ?? 0,
      );
    },
    (element, raw) => {
      const value = toUint32(raw);
      writeAttribute(element, axis, String(value > MAX_LONG ? 0 : value));
    },
  );
}

const pitches = new WeakMap<SNElement, boolean>();

const unforcedScripts = new WeakSet<SNElement>();

export function parserCreated(element: SNElement): void {
  unforcedScripts.add(element);
}

function marqueeLoop(): PropertyDescriptor {
  return accessor(
    (element) => {
      const value = parseInteger(read(element, "loop") ?? "");
      return value != null && value <= MAX_LONG && (value === -1 || value > 0)
        ? value
        : -1;
    },
    (element, raw) => {
      const value = toInt32(raw);
      if (value !== -1 && value <= 0)
        throw new DOMException(
          `Failed to set the 'loop' property on 'HTMLMarqueeElement': The provided value (${value}) is neither positive nor -1.`,
          "IndexSizeError",
        );
      writeAttribute(element, "loop", String(value));
    },
  );
}

function urlCredential(part: "username" | "password"): PropertyDescriptor {
  return accessor(
    (element) => {
      const href = read(element, "href");
      if (href == null) return "";
      try {
        return new URL(href, baseOf(element))[part];
      } catch {
        return "";
      }
    },
    (element, value) => {
      const href = read(element, "href");
      if (href == null) return;
      let url: URL;
      try {
        url = new URL(href, baseOf(element));
      } catch {
        return;
      }
      if (url.host === "" || url.protocol === "file:") return;
      url[part] = String(value);
      writeAttribute(element, "href", url.href);
    },
  );
}

function asciiLower(value: string): string {
  return value.replaceAll(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

const AUTOFILL_FIELDS = new Map<string, number>([
  ["off", 1],
  ["on", 1],
  ..."name honorific-prefix given-name additional-name family-name honorific-suffix nickname organization-title username new-password current-password one-time-code organization street-address address-line1 address-line2 address-line3 address-level4 address-level3 address-level2 address-level1 country country-name postal-code cc-name cc-given-name cc-additional-name cc-family-name cc-number cc-exp cc-exp-month cc-exp-year cc-csc cc-type transaction-currency transaction-amount language bday bday-day bday-month bday-year sex url photo"
    .split(" ")
    .map((field): [string, number] => [field, 3]),
  ..."tel tel-country-code tel-national tel-area-code tel-local tel-local-prefix tel-local-suffix tel-extension email impp"
    .split(" ")
    .map((field): [string, number] => [field, 4]),
  ["webauthn", 5],
]);
const CONTACT_KINDS = new Set(["home", "work", "mobile", "fax", "pager"]);

function autofillPrefix(
  rest: Array<string>,
  isContact: boolean,
): Array<string> | null {
  const prefix: Array<string> = [];
  let at = rest.length - 1;
  if (isContact && CONTACT_KINDS.has(rest[at] ?? ""))
    prefix.unshift(rest[at--] ?? "");
  if (rest[at] === "shipping" || rest[at] === "billing")
    prefix.unshift(rest[at--] ?? "");
  if (at > 0) return null;
  const section = rest[at];
  if (section == null) return prefix;
  return section.startsWith("section-") ? [section, ...prefix] : null;
}

function autofillValue(element: SNElement): string {
  const value = read(element, "autocomplete");
  const tokens = [
    ...new Set(
      asciiLower(value ?? "")
        .split(/[\t\n\f\r ]+/)
        .filter((token) => token !== ""),
    ),
  ];
  const field = tokens.at(-1);
  const limit = field == null ? undefined : AUTOFILL_FIELDS.get(field);
  if (field == null || limit == null || tokens.length > limit) return "";
  if (limit === 1)
    return asciiLower(read(element, "type") ?? "") === "hidden" ? "" : field;
  let names = [field];
  let rest = tokens.slice(0, -1);
  let kind = limit;
  if (limit === 5) {
    const named = rest.at(-1);
    if (named == null) return field;
    kind = AUTOFILL_FIELDS.get(named) ?? 0;
    if ((kind !== 3 && kind !== 4) || rest.length > kind) return "";
    names = [named, field];
    rest = rest.slice(0, -1);
  }
  const prefix = autofillPrefix(rest, kind === 4);
  return prefix == null ? "" : [...prefix, ...names].join(" ");
}

const AUTOFILL = accessor(autofillValue, (element, value) =>
  writeAttribute(element, "autocomplete", String(value)),
);

const SPECIAL: Record<string, PropertyDescriptorMap> = {
  HTMLAnchorElement: {
    username: urlCredential("username"),
    password: urlCredential("password"),
    text: accessor((element) => textOf(element), replaceText),
  },
  HTMLAreaElement: {
    username: urlCredential("username"),
    password: urlCredential("password"),
  },
  HTMLFormElement: {
    encoding: accessor(
      (element) => Reflect.get(element, "enctype"),
      (element, value) => writeAttribute(element, "enctype", String(value)),
    ),
  },
  HTMLImageElement: {
    width: imageDimension("width"),
    height: imageDimension("height"),
  },
  HTMLInputElement: {
    width: imageDimension("width"),
    height: imageDimension("height"),
    autocomplete: AUTOFILL,
  },
  HTMLSelectElement: { autocomplete: AUTOFILL },
  HTMLTextAreaElement: { autocomplete: AUTOFILL },
  HTMLMarqueeElement: { loop: marqueeLoop() },
  HTMLMediaElement: {
    preservesPitch: accessor(
      (element) => pitches.get(element) ?? true,
      (element, value) => pitches.set(element, Boolean(value)),
    ),
  },
  HTMLScriptElement: {
    async: accessor(
      (element) =>
        read(element, "async") != null || !unforcedScripts.has(element),
      (element, value) => {
        unforcedScripts.add(element);
        writeAttribute(element, "async", flag(value, "", null));
      },
    ),
    text: accessor(childText, (element, value) => {
      setScriptText(element, "text", value, String(value));
    }),
    innerText: accessor(
      (element) =>
        Reflect.get(
          interfaces.named("HTMLElement").prototype,
          "innerText",
          element,
        ),
      (element, value) =>
        Reflect.set(
          interfaces.named("HTMLElement").prototype,
          "innerText",
          value,
          element,
        ),
    ),
    textContent: accessor(
      (element) => Reflect.get(SNElement.prototype, "textContent", element),
      (element, value) =>
        Reflect.set(SNElement.prototype, "textContent", value, element),
    ),
  },
  HTMLTemplateElement: { htmlFor: simple("string", "for") },
  HTMLTitleElement: { text: accessor(childText, replaceText) },
};

export const WINDOW_HANDLERS =
  "afterprint beforeprint beforeunload blur error focus hashchange languagechange load message messageerror offline online orientationchange pagehide pageshow popstate rejectionhandled resize scroll storage unhandledrejection";

function windowHandlers(): PropertyDescriptorMap {
  const descriptors: PropertyDescriptorMap = {
    ...handlerDescriptors("gamepadconnected gamepaddisconnected"),
    onunload: accessor(
      () => null,
      () => {},
    ),
  };
  for (const event of WINDOW_HANDLERS.split(" ")) {
    const name = `on${event}`;
    descriptors[name] = accessor(
      (element) =>
        ownerOf(element) === document
          ? ((Reflect.get(globalThis, name) as unknown) ?? null)
          : null,
      (element, value) => {
        if (ownerOf(element) !== document) return;
        Reflect.set(
          globalThis,
          name,
          typeof value === "function" ||
            (typeof value === "object" && value != null)
            ? value
            : null,
        );
      },
    );
  }
  return descriptors;
}

const designModes = new WeakMap<object, boolean>();
const standalone = new WeakMap<object, boolean>();

function bodyColor(attribute: string): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: true,
    get(this: SNDocument): string {
      return this.body == null ? "" : (read(this.body, attribute) ?? "");
    },
    set(this: SNDocument, value: unknown) {
      const text = value === null ? "" : String(value);
      if (this.body != null) writeAttribute(this.body, attribute, text);
    },
  };
}

function hostOf(self: SNDocument): string {
  try {
    return new URL(self.URL).hostname;
  } catch {
    return "";
  }
}

const DIRECTIONS = new Set(["ltr", "rtl", "auto"]);

const documentMembers: PropertyDescriptorMap = {
  alinkColor: bodyColor("alink"),
  bgColor: bodyColor("bgcolor"),
  fgColor: bodyColor("text"),
  linkColor: bodyColor("link"),
  vlinkColor: bodyColor("vlink"),
  designMode: {
    configurable: true,
    enumerable: true,
    get(this: SNDocument): string {
      return designModes.get(this) === true ? "on" : "off";
    },
    set(this: SNDocument, value: unknown) {
      const mode = String(value).toLowerCase();
      if (mode === "on" || mode === "off") designModes.set(this, mode === "on");
    },
  },
  dir: {
    configurable: true,
    enumerable: true,
    get(this: SNDocument): string {
      const value = read(this.documentElement, "dir")?.toLowerCase();
      return value != null && DIRECTIONS.has(value) ? value : "";
    },
    set(this: SNDocument, value: unknown) {
      writeAttribute(this.documentElement, "dir", String(value));
    },
  },
  domain: {
    configurable: true,
    enumerable: true,
    get(this: SNDocument): string {
      return hostOf(this);
    },
    set(this: SNDocument, raw: unknown) {
      const value = String(raw);
      if (!value.includes("."))
        throw new DOMException(
          `Failed to set the 'domain' property on 'Document': '${value}' is a top-level domain.`,
          "SecurityError",
        );
      const host = hostOf(this);
      if (host === value || host.endsWith(`.${value}`)) return;
      throw new DOMException(
        `Failed to set the 'domain' property on 'Document': '${value}' is not a suffix of '${host}'.`,
        "SecurityError",
      );
    },
  },
  fullscreen: {
    configurable: true,
    enumerable: true,
    get(this: SNDocument): boolean {
      return Reflect.get(this, "fullscreenElement") != null;
    },
  },
  xmlStandalone: {
    configurable: true,
    enumerable: true,
    get(this: SNDocument): boolean {
      return standalone.get(this) ?? declarationOf(this)?.standalone ?? false;
    },
    set(this: SNDocument, value: unknown) {
      const declaration = declarationOf(this);
      if (declaration == null) standalone.set(this, Boolean(value));
      else declaration.standalone = Boolean(value);
    },
  },
};

function described<T>(
  table: Record<string, Record<string, T>>,
  make: (
    spec: T,
    attribute: string,
    owner: string,
    property: string,
  ) => PropertyDescriptor,
): Array<[string, PropertyDescriptorMap]> {
  return Object.entries(table).map(([owner, members]) => [
    owner,
    Object.fromEntries(
      Object.entries(members).map(([property, spec]) => [
        property,
        make(spec, attributeOf(property), owner, property),
      ]),
    ),
  ]);
}

function simpleMembers(kinds: Record<Kind, string>): Record<string, Kind> {
  const members: Record<string, Kind> = {};
  for (const [kind, names] of Object.entries(kinds) as Array<[Kind, string]>)
    for (const name of names.split(" ")) if (name !== "") members[name] = kind;
  return members;
}

export function installReflection(): void {
  const simpleTable = Object.fromEntries(
    Object.entries(SIMPLE).map(([owner, kinds]) => [
      owner,
      simpleMembers(kinds),
    ]),
  );
  const tables: Array<[string, PropertyDescriptorMap]> = [
    ...described(simpleTable, (kind, attribute) => simple(kind, attribute)),
    ...described(NUMERIC, numeric),
    ...described(ENUMERATED, (spec, attribute) => enumerated(spec, attribute)),
    ["HTMLElement", htmlMembers],
    ["HTMLBodyElement", windowHandlers()],
    ["HTMLFrameSetElement", windowHandlers()],
    ...Object.entries(SPECIAL),
  ];
  for (const [owner, descriptors] of tables)
    Object.defineProperties(
      owner === "Element"
        ? SNElement.prototype
        : interfaces.named(owner).prototype,
      descriptors,
    );
  Object.defineProperties(SNDocument.prototype, documentMembers);
  for (const [owner, events] of [
    ["HTMLMediaElement", "encrypted waitingforkey"],
    ["HTMLVideoElement", "enterpictureinpicture leavepictureinpicture"],
    ["HTMLCanvasElement", "elementgeometryupdate paint"],
  ] as const)
    Object.defineProperties(
      interfaces.named(owner).prototype,
      handlerDescriptors(events),
    );
  const track = interfaces.named("HTMLTrackElement");
  for (const [index, name] of ["NONE", "LOADING", "LOADED", "ERROR"].entries())
    for (const target of [track, track.prototype])
      Object.defineProperty(target, name, { enumerable: true, value: index });
}
