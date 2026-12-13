import {
  isAllowedPolicyName,
  isSinkAllowed,
  policyState,
  trustedTypeRequirements,
} from "./csp.ts";
import { idl, illegal, slotted } from "./idl.ts";

export type Kind = "TrustedHTML" | "TrustedScript" | "TrustedScriptURL";
type Method =
  | "createHTML"
  | "createParserOptions"
  | "createScript"
  | "createScriptURL";
type Callback = (...args: Array<unknown>) => unknown;
type Mapping = Record<
  string,
  { attributes: Record<string, Kind>; properties: Record<string, Kind> }
>;

const TOKEN = Symbol("TrustedTypes");
const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const XLINK_NAMESPACE = "http://www.w3.org/1999/xlink";
const METHODS: Array<Method> = [
  "createHTML",
  "createParserOptions",
  "createScript",
  "createScriptURL",
];
const EVENTS = new Set(
  `
abort abortpayment activate active addsourcebuffer addstream addtrack
advertisementreceived afterprint animationcancel animationend
animationiteration animationstart appinstalled audioend audioprocess
audiostart autofill auxclick backgroundfetchabort backgroundfetchclick
backgroundfetchfail backgroundfetchsuccess beforecopy beforecreatepolicy
beforecut beforefilter beforeinput beforeinstallprompt beforematch
beforepaste beforeprint beforetoggle beforeunload beforexrselect begin
beginevent bitrateinfochange blocked blur boundary bufferedamountlow cancel
canmakepayment canplay canplaythrough capturedmousechange
capturehandlechange change characterboundsupdate characteristicvaluechanged
chargingchange chargingtimechange checked click clipboardchange close
closing command complete compositionend compositionstart compositionupdate
configurationchange connect connecting connectionavailable
connectionstatechange contentdelete contentvisibilityautostatechange
contextlost contextmenu contextoverflow contextrestored controllerchange
cookiechange copy cuechange currententrychange currentscreenchange cut
dataavailable datachannel dblclick dequeue devicechange devicemotion
deviceorientation deviceorientationabsolute dischargingtimechange disconnect
dispose domactivate domcontentloaded domfocusin domfocusout downloadprogress
drag dragend dragenter dragleave dragover dragstart drop durationchange
elementgeometryupdate emptied encrypted end ended endevent enter
enterpictureinpicture error exit fetch finish focus focusin focusout
focusreset formdata frameratechange freeze fullscreenchange fullscreenerror
gamepadconnected gamepaddisconnected gamepadrawinputchanged
gatheringstatechange gattserverdisconnected geometrychange gestureflingstart
gesturelongpress gestureshowpress gesturetap gesturetapdown
gesturetapunconfirmed gotpointercapture hashchange hdrheadroomchange
icecandidate icecandidateerror iceconnectionstatechange
icegatheringstatechange inactive input inputreport inputsourceschange
install installresult interest interfacerequest invalid jobstatechange
keydown keyframerequest keypress keystatuseschange keyup languagechange
leavepictureinpicture levelchange load loadeddata loadedmetadata loadend
loading loadingdone loadingerror loadstart location loseinterest
lostpointercapture managedconfigurationchange mark message messageerror
midimessage mousedown mouseenter mouseleave mousemove mouseout mouseover
mouseup mousewheel move mute navigate navigateerror navigatesuccess
negotiationneeded nomatch notificationclick notificationclose offline online
open openerchange orientationchange overscrollcancel overscrollchanging
overscrollend overscrollstart pagehide pagereveal pageshow pageswap paint
paste pause payerdetailchange paymentmethodchange paymentrequest
periodicsync play playing pointercancel pointerdown pointerenter
pointerleave pointerlockchange pointerlockerror pointermove pointerout
pointerover pointerrawupdate pointerup popoverhide popovershow popstate
prerenderingchange prioritychange processorerror progress promptaction
promptdismiss push pushsubscriptionchange quotaoverflow ratechange reading
readingerror readystatechange redraw reflectionchange rejectionhandled
release remove removesourcebuffer removestream removetrack repeat
repeatevent reset resize resourcetimingbufferfull result resume
rtcsenderencodedsource rtctransform samplebufferfull screenschange scroll
scrollend scrollsnapchange scrollsnapchanging search securitypolicyviolation
seeked seeking select selectedcandidatepairchange selectend selectionchange
selectstart shippingaddresschange shippingoptionchange show
signalingstatechange sinkchange slotchange soundend soundstart sourceclose
sourceended sourceopen speechend speechstart squeeze squeezeend squeezestart
stalled start statechange stop storage stream submit success suspend sync
terminate textformatupdate textinput textupdate timeout timeupdate
timezonechange toggle tonechange toolactivated toolcancel toolchange
touchcancel touchend touchmove touchstart track transitioncancel
transitionend transitionrun transitionstart typechange uareplaceend
uareplacestart unbounded uncapturederror unhandledrejection unload unmute
update updateend updatefound updatestart upgradeneeded
validationstatuschange versionchange visibilitychange visibilitymaskchange
voiceschanged volumechange waiting waitingforkey webglcontextcreationerror
webglcontextlost webglcontextrestored webkitanimationend
webkitanimationiteration webkitanimationstart webkitbeforetextinserted
webkiteditablecontentchanged webkitfullscreenchange webkitfullscreenerror
webkitspeechchange webkittransitionend webkitvisibilitychange wheel
writablechange write writeend writestart zoomlevelchange
`
    .trim()
    .split(/\s+/u)
    .map((name) => `on${name}`),
);
const ELEMENTS: Mapping = {
  embed: {
    attributes: { src: "TrustedScriptURL" },
    properties: { src: "TrustedScriptURL" },
  },
  iframe: {
    attributes: { srcdoc: "TrustedHTML" },
    properties: { srcdoc: "TrustedHTML" },
  },
  object: {
    attributes: { codebase: "TrustedScriptURL", data: "TrustedScriptURL" },
    properties: { codeBase: "TrustedScriptURL", data: "TrustedScriptURL" },
  },
  script: {
    attributes: { src: "TrustedScriptURL" },
    properties: {
      innerText: "TrustedScript",
      src: "TrustedScriptURL",
      text: "TrustedScript",
      textContent: "TrustedScript",
    },
  },
};
const ANY_PROPERTIES: Record<string, Kind> = {
  innerHTML: "TrustedHTML",
  outerHTML: "TrustedHTML",
};
const kinds = new WeakMap<object, Kind>();
const values = new WeakMap<object, string>();
const policies = slotted<{
  name: string;
  callbacks: Partial<Record<Method, Callback>>;
}>();
const factories = slotted<object>();
const state: { default: TrustedTypePolicy | null; names: Set<string> } = {
  default: null,
  names: new Set(),
};
const CREATORS: Record<Kind, Method> = {
  TrustedHTML: "createHTML",
  TrustedScript: "createScript",
  TrustedScriptURL: "createScriptURL",
};

function illegalConstructor(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function dataOf(self: object, kind: Kind): string {
  if (kinds.get(self) !== kind) throw illegal();
  return values.get(self) ?? "";
}

function arity(
  method: string,
  type: string,
  count: number,
  needed: number,
): void {
  if (count < needed)
    throw new TypeError(
      `Failed to execute '${method}' on '${type}': ${needed} argument${needed === 1 ? "" : "s"} required, but only ${count} present.`,
    );
}

function isHTMLNamespace(namespace: unknown): boolean {
  return namespace == null || namespace === "" || namespace === HTML_NAMESPACE;
}

function lower(value: unknown): string {
  return String(value).replaceAll(/[A-Z]/gu, (letter) => letter.toLowerCase());
}

export class TrustedHTML {
  constructor(token?: symbol, data = "") {
    if (token !== TOKEN) throw illegalConstructor("TrustedHTML");
    kinds.set(this, "TrustedHTML");
    values.set(this, data);
  }

  toString(): string {
    return dataOf(this, "TrustedHTML");
  }

  toJSON(): string {
    return dataOf(this, "TrustedHTML");
  }
}
idl(TrustedHTML);

export class TrustedScript {
  constructor(token?: symbol, data = "") {
    if (token !== TOKEN) throw illegalConstructor("TrustedScript");
    kinds.set(this, "TrustedScript");
    values.set(this, data);
  }

  toString(): string {
    return dataOf(this, "TrustedScript");
  }

  toJSON(): string {
    return dataOf(this, "TrustedScript");
  }
}
idl(TrustedScript);

export class TrustedScriptURL {
  constructor(token?: symbol, data = "") {
    if (token !== TOKEN) throw illegalConstructor("TrustedScriptURL");
    kinds.set(this, "TrustedScriptURL");
    values.set(this, data);
  }

  toString(): string {
    return dataOf(this, "TrustedScriptURL");
  }

  toJSON(): string {
    return dataOf(this, "TrustedScriptURL");
  }
}
idl(TrustedScriptURL);

export class TrustedHTMLParserOptions {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw illegalConstructor("TrustedHTMLParserOptions");
  }
}
idl(TrustedHTMLParserOptions);

const TYPES = { TrustedHTML, TrustedScript, TrustedScriptURL };

function run(
  policy: TrustedTypePolicy,
  method: Method,
  args: Array<unknown>,
): unknown {
  const { name, callbacks } = policies.slot(policy);
  const callback = callbacks[method];
  if (callback == null)
    throw new TypeError(
      `Failed to execute '${method}' on 'TrustedTypePolicy': Policy ${name}'s TrustedTypePolicyOptions did not specify a '${method}' member.`,
    );
  return Reflect.apply(callback, undefined, args);
}

function trusted(kind: Kind, result: unknown): object {
  return new TYPES[kind](TOKEN, result == null ? "" : String(result));
}

export class TrustedTypePolicy {
  constructor(
    token?: symbol,
    name = "",
    callbacks: Partial<Record<Method, Callback>> = {},
  ) {
    if (token !== TOKEN) throw illegalConstructor("TrustedTypePolicy");
    policies.slots.set(this, { name, callbacks });
  }

  get name(): string {
    return policies.slot(this).name;
  }

  createHTML(input: unknown, ...args: Array<unknown>): TrustedHTML {
    policies.slot(this);
    arity("createHTML", "TrustedTypePolicy", arguments.length, 1);
    return trusted(
      "TrustedHTML",
      run(this, "createHTML", [String(input), ...args]),
    ) as TrustedHTML;
  }

  createScript(input: unknown, ...args: Array<unknown>): TrustedScript {
    policies.slot(this);
    arity("createScript", "TrustedTypePolicy", arguments.length, 1);
    return trusted(
      "TrustedScript",
      run(this, "createScript", [String(input), ...args]),
    ) as TrustedScript;
  }

  createScriptURL(input: unknown, ...args: Array<unknown>): TrustedScriptURL {
    policies.slot(this);
    arity("createScriptURL", "TrustedTypePolicy", arguments.length, 1);
    return trusted(
      "TrustedScriptURL",
      run(this, "createScriptURL", [String(input), ...args]),
    ) as TrustedScriptURL;
  }

  createParserOptions(...args: Array<unknown>): TrustedHTMLParserOptions {
    run(this, "createParserOptions", args);
    return new TrustedHTMLParserOptions(TOKEN);
  }
}
idl(TrustedTypePolicy);

function readCallbacks(options: unknown): Partial<Record<Method, Callback>> {
  const callbacks: Partial<Record<Method, Callback>> = {};
  if (options == null) return callbacks;
  for (const method of METHODS) {
    const value: unknown = Reflect.get(new Object(options), method);
    if (value === undefined) continue;
    if (typeof value !== "function")
      throw new TypeError(
        `Failed to execute 'createPolicy' on 'TrustedTypePolicyFactory': Failed to read the '${method}' property from 'TrustedTypePolicyOptions': The given value is not a function.`,
      );
    callbacks[method] = value as Callback;
  }
  return callbacks;
}

function checkDefault(name: string): void {
  if (name === "default" && state.default != null)
    throw new TypeError(
      "Failed to execute 'createPolicy' on 'TrustedTypePolicyFactory': Policy with name \"default\" already exists.",
    );
}

const empty = {
  html: new TrustedHTML(TOKEN),
  script: new TrustedScript(TOKEN),
};

export class TrustedTypePolicyFactory {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw illegalConstructor("TrustedTypePolicyFactory");
    factories.slots.set(this, {});
  }

  get emptyHTML(): TrustedHTML {
    factories.slot(this);
    return empty.html;
  }

  get emptyScript(): TrustedScript {
    factories.slot(this);
    return empty.script;
  }

  get defaultPolicy(): TrustedTypePolicy | null {
    factories.slot(this);
    return state.default;
  }

  createPolicy(name: unknown, ...rest: Array<unknown>): TrustedTypePolicy {
    factories.slot(this);
    arity("createPolicy", "TrustedTypePolicyFactory", arguments.length, 1);
    const [options] = rest;
    const policyName = String(name);
    const policy = new TrustedTypePolicy(
      TOKEN,
      policyName,
      readCallbacks(options),
    );
    if (!isAllowedPolicyName(policyState.current(), policyName, state.names))
      throw new TypeError(
        `Failed to execute 'createPolicy' on 'TrustedTypePolicyFactory': Policy "${policyName}" disallowed.`,
      );
    checkDefault(policyName);
    state.names.add(policyName);
    if (policyName === "default") state.default = policy;
    return policy;
  }

  isHTML(value: unknown): boolean {
    factories.slot(this);
    arity("isHTML", "TrustedTypePolicyFactory", arguments.length, 1);
    return (
      typeof value === "object" &&
      value != null &&
      kinds.get(value) === "TrustedHTML"
    );
  }

  isScript(value: unknown): boolean {
    factories.slot(this);
    arity("isScript", "TrustedTypePolicyFactory", arguments.length, 1);
    return (
      typeof value === "object" &&
      value != null &&
      kinds.get(value) === "TrustedScript"
    );
  }

  isScriptURL(value: unknown): boolean {
    factories.slot(this);
    arity("isScriptURL", "TrustedTypePolicyFactory", arguments.length, 1);
    return (
      typeof value === "object" &&
      value != null &&
      kinds.get(value) === "TrustedScriptURL"
    );
  }

  getAttributeType(
    tagName: unknown,
    attribute: unknown,
    elementNs: unknown = "",
    attrNs: unknown = "",
  ): Kind | null {
    factories.slot(this);
    arity("getAttributeType", "TrustedTypePolicyFactory", arguments.length, 2);
    const tag = lower(tagName);
    const name = lower(attribute);
    const hasNoNamespace = attrNs == null || attrNs === "";
    if (hasNoNamespace && EVENTS.has(name)) return "TrustedScript";
    if (isHTMLNamespace(elementNs))
      return hasNoNamespace ? (ELEMENTS[tag]?.attributes[name] ?? null) : null;
    const isScriptHref =
      elementNs === SVG_NAMESPACE &&
      tag === "script" &&
      name === "href" &&
      (hasNoNamespace || attrNs === XLINK_NAMESPACE);
    return isScriptHref ? "TrustedScriptURL" : null;
  }

  getPropertyType(
    tagName: unknown,
    property: unknown,
    elementNs: unknown = "",
  ): Kind | null {
    factories.slot(this);
    arity("getPropertyType", "TrustedTypePolicyFactory", arguments.length, 2);
    const tag = lower(tagName);
    const name = String(property);
    const shared = ANY_PROPERTIES[name];
    if (shared != null) return shared;
    if (isHTMLNamespace(elementNs))
      return ELEMENTS[tag]?.properties[name] ?? null;
    return elementNs === SVG_NAMESPACE && tag === "script" && name === "href"
      ? "TrustedScriptURL"
      : null;
  }

  getTypeMapping(namespace: unknown = ""): Mapping | null {
    factories.slot(this);
    if (!isHTMLNamespace(namespace)) return null;
    const { script, ...rest } = ELEMENTS;
    const events: Record<string, Kind> = {};
    for (const name of EVENTS) events[name] = "TrustedScript";
    return structuredClone({
      ...rest,
      script: {
        attributes: { ...script?.attributes, href: "TrustedScriptURL" },
        properties: { ...script?.properties, href: "TrustedScriptURL" },
      },
      "*": { attributes: events, properties: ANY_PROPERTIES },
    });
  }
}
idl(TrustedTypePolicyFactory);

export const trustedTypes = new TrustedTypePolicyFactory(TOKEN);

export function trustedValueOf(value: unknown, kind: Kind): string | null {
  return typeof value === "object" && value != null && kinds.get(value) === kind
    ? (values.get(value) ?? "")
    : null;
}

export function isTrustedTypeRequired(): boolean {
  return trustedTypeRequirements(policyState.current()).length > 0;
}

export function trustedString(
  kind: Kind,
  value: unknown,
  text: string,
  sink: string,
  prefix: string,
): string {
  const trusted = trustedValueOf(value, kind);
  if (trusted != null) return trusted;
  const list = policyState.current();
  const required = trustedTypeRequirements(list);
  if (list == null || required.length === 0) return text;
  const policy = state.default;
  const method = CREATORS[kind];
  if (policy != null && policies.slot(policy).callbacks[method] != null) {
    const result = run(policy, method, [text, kind, sink]);
    if (result != null) return String(result);
  }
  if (!isSinkAllowed(list, required, sink, text, kind))
    throw new TypeError(
      `${prefix}This document requires '${kind}' assignment.`,
    );
  return text;
}
