import { constructElement, HTMLElement } from "./html-element.ts";
import { SVG_INTERFACES } from "./svg-interfaces.ts";

export const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
export const MATHML_NAMESPACE = "http://www.w3.org/1998/Math/MathML";

export interface Interface {
  new (...args: never): object;
  readonly prototype: object;
}

const HTML_INTERFACES: Record<string, string> = {
  HTMLAnchorElement: "a",
  HTMLAreaElement: "area",
  HTMLAudioElement: "audio",
  HTMLBaseElement: "base",
  HTMLBodyElement: "body",
  HTMLBRElement: "br",
  HTMLButtonElement: "button",
  HTMLCanvasElement: "canvas",
  HTMLDataElement: "data",
  HTMLDataListElement: "datalist",
  HTMLDetailsElement: "details",
  HTMLDialogElement: "dialog",
  HTMLDirectoryElement: "dir",
  HTMLDivElement: "div",
  HTMLDListElement: "dl",
  HTMLEmbedElement: "embed",
  HTMLFieldSetElement: "fieldset",
  HTMLFontElement: "font",
  HTMLFormElement: "form",
  HTMLFrameElement: "frame",
  HTMLFrameSetElement: "frameset",
  HTMLHeadElement: "head",
  HTMLHeadingElement: "h1 h2 h3 h4 h5 h6",
  HTMLHRElement: "hr",
  HTMLHtmlElement: "html",
  HTMLIFrameElement: "iframe",
  HTMLImageElement: "img",
  HTMLInputElement: "input",
  HTMLLabelElement: "label",
  HTMLLegendElement: "legend",
  HTMLLIElement: "li",
  HTMLLinkElement: "link",
  HTMLMapElement: "map",
  HTMLMarqueeElement: "marquee",
  HTMLMediaElement: "",
  HTMLMenuElement: "menu",
  HTMLMetaElement: "meta",
  HTMLMeterElement: "meter",
  HTMLModElement: "del ins",
  HTMLObjectElement: "object",
  HTMLOListElement: "ol",
  HTMLOptGroupElement: "optgroup",
  HTMLOptionElement: "option",
  HTMLOutputElement: "output",
  HTMLParagraphElement: "p",
  HTMLParamElement: "param",
  HTMLPictureElement: "picture",
  HTMLPreElement: "listing pre xmp",
  HTMLProgressElement: "progress",
  HTMLQuoteElement: "blockquote q",
  HTMLScriptElement: "script",
  HTMLSelectedContentElement: "selectedcontent",
  HTMLSelectElement: "select",
  HTMLSlotElement: "slot",
  HTMLSourceElement: "source",
  HTMLSpanElement: "span",
  HTMLStyleElement: "style",
  HTMLTableCaptionElement: "caption",
  HTMLTableCellElement: "td th",
  HTMLTableColElement: "col colgroup",
  HTMLTableElement: "table",
  HTMLTableRowElement: "tr",
  HTMLTableSectionElement: "tbody tfoot thead",
  HTMLTemplateElement: "template",
  HTMLTextAreaElement: "textarea",
  HTMLTimeElement: "time",
  HTMLTitleElement: "title",
  HTMLTrackElement: "track",
  HTMLUListElement: "ul",
  HTMLUnknownElement: "",
  HTMLVideoElement: "video",
};

const PLAIN_ELEMENTS = new Set(
  "abbr acronym address article aside b basefont bdi bdo big center cite code dd dfn dt em figcaption figure footer header hgroup i kbd main mark nav nobr noembed noframes noscript plaintext rb rp rt rtc ruby s samp search section small strike strong sub summary sup tt u var wbr".split(
    " ",
  ),
);

const FOCUSABLE = "autofocus blur dataset focus style tabIndex";
const LISTED =
  "checkValidity form name reportValidity setCustomValidity validationMessage validity willValidate";
const TEXT_FIELD =
  "autocomplete defaultValue disabled labels placeholder readOnly required select selectionDirection selectionEnd selectionStart setRangeText setSelectionRange type value";
const SUBMITTER =
  "disabled formAction formEnctype formMethod formNoValidate formTarget labels popoverTargetAction popoverTargetElement type value";
const HYPERLINK =
  "download hash host hostname href origin pathname port protocol referrerPolicy rel relList search target";

const MEMBERS: Record<string, string> = {
  Element: "className",
  HTMLElement: `${FOCUSABLE} attachInternals click dir hidden hidePopover inert innerText inputMode lang offsetHeight offsetLeft offsetParent offsetTop offsetWidth popover showPopover title togglePopover`,
  SVGElement: `${FOCUSABLE} className`,
  MathMLElement: FOCUSABLE,
  HTMLAnchorElement: `${HYPERLINK} name text type`,
  HTMLAreaElement: `${HYPERLINK} alt`,
  HTMLBaseElement: "href target",
  HTMLButtonElement: `${LISTED} ${SUBMITTER}`,
  HTMLCanvasElement:
    "captureStream getContext height toBlob toDataURL transferControlToOffscreen width",
  HTMLDataElement: "value",
  HTMLDataListElement: "options",
  HTMLDetailsElement: "name open",
  HTMLDialogElement:
    "close closedBy open requestClose returnValue show showModal",
  HTMLFieldSetElement: `${LISTED} disabled elements type`,
  HTMLFormElement:
    "action autocomplete checkValidity elements enctype length method name noValidate rel relList reportValidity requestSubmit reset submit target",
  HTMLIFrameElement:
    "allow allowFullscreen contentDocument contentWindow loading name referrerPolicy sandbox src srcdoc",
  HTMLImageElement:
    "alt complete currentSrc name naturalHeight naturalWidth referrerPolicy src",
  HTMLInputElement: `${LISTED} ${TEXT_FIELD} ${SUBMITTER} accept alt checked defaultChecked files indeterminate list max min multiple pattern showPicker src step stepDown stepUp valueAsDate valueAsNumber`,
  HTMLLabelElement: "control form htmlFor",
  HTMLLegendElement: "form",
  HTMLLIElement: "type value",
  HTMLLinkElement:
    "disabled href media referrerPolicy rel relList sheet target type",
  HTMLMapElement: "name",
  HTMLObjectElement:
    "checkValidity form reportValidity setCustomValidity validationMessage validity willValidate",
  HTMLMediaElement:
    "addTextTrack autoplay buffered canPlayType controls crossOrigin currentSrc currentTime defaultMuted defaultPlaybackRate duration ended error load loop muted networkState pause paused play playbackRate played preload readyState seekable seeking src srcObject textTracks volume",
  HTMLMetaElement: "media name",
  HTMLMeterElement: "labels max min value",
  HTMLOListElement: "type",
  HTMLOptGroupElement: "disabled label",
  HTMLOptionElement: "disabled form label selected text value",
  HTMLOutputElement: `${LISTED} defaultValue htmlFor labels type value`,
  HTMLParamElement: "name type value",
  HTMLProgressElement: "labels max value",
  HTMLScriptElement: "htmlFor referrerPolicy src type",
  HTMLSelectElement: `${LISTED} autocomplete disabled labels length multiple options required selectedIndex selectedOptions type value`,
  HTMLSlotElement: "assign assignedElements assignedNodes name",
  HTMLSourceElement: "media src type",
  HTMLStyleElement: "disabled media sheet type",
  HTMLTemplateElement: "content",
  HTMLTextAreaElement: `${LISTED} ${TEXT_FIELD} textLength`,
  HTMLTrackElement: "label src",
  HTMLUListElement: "type",
  HTMLVideoElement:
    "cancelVideoFrameCallback getVideoPlaybackQuality playsInline poster requestPictureInPicture requestVideoFrameCallback videoHeight videoWidth webkitDecodedFrameCount webkitDroppedFrameCount",
  SVGAElement: "download href referrerPolicy rel relList type",
  SVGFEImageElement: "href",
  SVGFilterElement: "href",
  SVGGradientElement: "href",
  SVGImageElement: "href",
  SVGMPathElement: "href",
  SVGPatternElement: "href",
  SVGScriptElement: "href type",
  SVGStyleElement: "disabled media sheet title type",
  SVGSVGElement: "getElementById",
  SVGTextPathElement: "href",
  SVGUseElement: "href",
};

export const ELEMENT_EVENTS =
  "beforecopy beforecut beforepaste fullscreenchange fullscreenerror search webkitfullscreenchange webkitfullscreenerror";
export const GLOBAL_EVENTS =
  "abort animationcancel animationend animationiteration animationstart auxclick beforeinput beforematch beforetoggle beforexrselect blur cancel canplay canplaythrough change click close command contentvisibilityautostatechange contextlost contextmenu contextrestored copy cuechange cut dblclick drag dragend dragenter dragleave dragover dragstart drop durationchange emptied ended error focus formdata gotpointercapture input installresult invalid keydown keypress keyup load loadeddata loadedmetadata loadstart lostpointercapture mousedown mouseenter mouseleave mousemove mouseout mouseover mouseup mousewheel paste pause play playing pointercancel pointerdown pointerenter pointerleave pointermove pointerout pointerover pointerup progress ratechange reset resize scroll scrollend scrollsnapchange scrollsnapchanging securitypolicyviolation seeked seeking select selectionchange selectstart slotchange stalled submit suspend timeupdate toggle touchcancel touchend touchmove touchstart transitioncancel transitionend transitionrun transitionstart volumechange waiting webkitanimationend webkitanimationiteration webkitanimationstart webkittransitionend wheel";

const PLACEMENT = new Map<string, Array<string>>();
for (const [name, members] of Object.entries(MEMBERS)) {
  const unique = new Set(members.split(" "));
  for (const member of unique)
    PLACEMENT.set(member, [...(PLACEMENT.get(member) ?? []), name]);
}

export function isPlaced(member: string): boolean {
  return PLACEMENT.has(member);
}

export function defineInterface(
  name: string,
  parent: Interface,
  existing?: unknown,
): Interface {
  const type = Object.defineProperty(
    existing ??
      function (): object {
        return constructElement(new.target, name);
      },
    "name",
    { value: name },
  ) as Interface;
  const { prototype } = type;
  Object.setPrototypeOf(prototype, parent.prototype);
  Object.setPrototypeOf(type, parent);
  Object.defineProperty(type, "prototype", { writable: false });
  Object.defineProperty(prototype, Symbol.toStringTag, {
    configurable: true,
    value: name,
  });
  return type;
}

export class Interfaces {
  private readonly html = new Map<string, Interface>();
  private readonly svg = new Map<string, Interface>();
  private readonly element: Interface;
  readonly byName = new Map<string, Interface>();

  constructor(element: Interface) {
    this.element = element;
    this.byName.set("Element", element);
    const htmlElement = defineInterface("HTMLElement", element, HTMLElement);
    this.byName.set("HTMLElement", htmlElement);
    this.byName.set(
      "HTMLMediaElement",
      defineInterface("HTMLMediaElement", htmlElement),
    );
    for (const [name, tags] of Object.entries(HTML_INTERFACES)) {
      const parent =
        name === "HTMLAudioElement" || name === "HTMLVideoElement"
          ? this.named("HTMLMediaElement")
          : htmlElement;
      const type = this.byName.get(name) ?? defineInterface(name, parent);
      this.byName.set(name, type);
      for (const tag of tags.split(" "))
        if (tag !== "") this.html.set(tag, type);
    }
    for (const tag of PLAIN_ELEMENTS) this.html.set(tag, htmlElement);
    this.byName.set("MathMLElement", defineInterface("MathMLElement", element));
    const svgElement = defineInterface("SVGElement", element);
    this.byName.set("SVGElement", svgElement);
    for (const [tag, chain] of Object.entries(SVG_INTERFACES)) {
      let parent = svgElement;
      for (const name of chain.split(" ").toReversed()) {
        parent = this.byName.get(name) ?? defineInterface(name, parent);
        this.byName.set(name, parent);
      }
      this.svg.set(tag, parent);
    }
  }

  register(name: string, tag: string): Interface {
    const type =
      this.byName.get(name) ?? defineInterface(name, this.named("HTMLElement"));
    this.byName.set(name, type);
    this.html.set(tag, type);
    return type;
  }

  named(name: string): Interface {
    const found = this.byName.get(name);
    if (found == null) throw new Error(`unknown interface ${name}`);
    return found;
  }

  of(tag: string, namespace: string | null): Interface {
    if (namespace === HTML_NAMESPACE)
      return (
        this.html.get(tag) ??
        this.named(tag.includes("-") ? "HTMLElement" : "HTMLUnknownElement")
      );
    if (namespace === SVG_NAMESPACE)
      return this.svg.get(tag) ?? this.named("SVGElement");
    if (namespace === MATHML_NAMESPACE) return this.named("MathMLElement");
    return this.element;
  }

  isBuiltin(prototype: unknown): boolean {
    for (const type of this.byName.values())
      if (type.prototype === prototype) return true;
    return false;
  }

  define(descriptors: PropertyDescriptorMap): void {
    for (const [member, descriptor] of Object.entries(descriptors)) {
      const names = PLACEMENT.get(member);
      if (names == null) throw new Error(`no interface for ${member}`);
      for (const name of names)
        Object.defineProperty(this.named(name).prototype, member, {
          ...descriptor,
          enumerable: true,
        });
    }
  }
}
