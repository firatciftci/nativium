import { parse } from "parse5";
import {
  activeElement,
  buildInto,
  cachedList,
  createdIn,
  createInstruction,
  descendants,
  document,
  documentNodes,
  documentURL,
  hitElements,
  insertIntoDocument,
  isConnectedAnywhere,
  isTextControl,
  linked,
  nodeTree,
  ownerOf,
  pointArguments,
  reacting,
  registryOf,
  removeNode,
  replaceAll,
  retarget,
  rootOf,
  setDocumentMode,
  setOwner,
  slots,
  SNDocument,
  SNDocumentType,
  SNElement,
  SNShadowRoot,
  writeAttribute,
} from "#renderer";
import { DOMException, invokeOn } from "#web/events";
import { isPrerendering } from "#web/prerender";
import { trustedString } from "#web/trusted-types";
import type { HTMLCollection } from "./lists.ts";
import { wasDiscarded } from "./discarded.ts";
import { createCData, isSecondary } from "./documents.ts";
import { formatBlockValue, isCommandOn, styleValue } from "./formatting.ts";
import { SVG_NAMESPACE } from "./interfaces.ts";
import { elementCollection } from "./lists.ts";
import { getter, invalidCharacter, method, required } from "./node-members.ts";
import {
  exitPictureInPicture,
  isPictureInPictureEnabled,
  pictureInPictureElementFor,
} from "./picture-in-picture.ts";
import { installViewTransitions } from "./view-transitions.ts";
import { declarationOf } from "./xml-markup.ts";

const TOKEN = Symbol("DocumentMembers");
const ENCODING = ["UTF", "8"].join("-");
const FEATURES =
  "geolocation ch-ua-full-version-list cross-origin-isolated screen-wake-lock on-device-speech-recognition translator publickey-credentials-get ch-ua-arch bluetooth compute-pressure focus-without-user-activation ch-prefers-reduced-transparency deferred-fetch web-app-installation usb ch-save-data publickey-credentials-create deferred-fetch-minimal ch-downlink ch-ua-form-factors otp-credentials payment ch-ua ch-ua-model ch-ect autoplay camera language-detector private-state-token-issuance digital-credentials-get accelerometer ch-ua-platform-version idle-detection language-model speaker-selection ch-viewport-height captured-surface-control local-fonts ch-ua-platform midi ch-ua-full-version xr-spatial-tracking clipboard-read gamepad display-capture keyboard-map aria-notify local-network ch-ua-high-entropy-values ch-width ch-prefers-reduced-motion encrypted-media local-network-access gyroscope serial ch-rtt ch-ua-mobile window-management unload ch-dpr ch-prefers-color-scheme ch-ua-wow64 fullscreen identity-credentials-get private-state-token-redemption hid summarizer ch-ua-bitness digital-credentials-create storage-access sync-xhr ch-device-memory ch-viewport-width picture-in-picture loopback-network magnetometer clipboard-write media-playback-while-not-visible microphone".split(
    " ",
  );
const EVERYONE = new Set(
  "focus-without-user-activation ch-save-data deferred-fetch-minimal ch-ua private-state-token-issuance ch-ua-platform gamepad aria-notify ch-ua-high-entropy-values ch-ua-mobile private-state-token-redemption storage-access sync-xhr picture-in-picture media-playback-while-not-visible".split(
    " ",
  ),
);
const DENIED = new Set(["unload"]);
const COMMANDS = new Set(
  "backcolor bold copy createlink cut defaultparagraphseparator delete fontname fontsize forecolor formatblock forwarddelete hilitecolor indent inserthorizontalrule inserthtml insertimage insertlinebreak insertorderedlist insertparagraph inserttext insertunorderedlist italic justifycenter justifyfull justifyleft justifynone justifyright outdent pasteandmatchstyle print redo removeformat selectall strikethrough stylewithcss subscript superscript transpose underline undo unlink unselect usecss findstring".split(
    " ",
  ),
);
const ALWAYS_ENABLED = new Set([
  "defaultparagraphseparator",
  "print",
  "selectall",
  "stylewithcss",
  "usecss",
  "findstring",
]);
const TEXT_ENABLED = new Set([
  "delete",
  "forwarddelete",
  "inserthtml",
  "insertlinebreak",
  "insertparagraph",
  "inserttext",
  "unselect",
]);
const RICH_DISABLED = new Set([
  "copy",
  "cut",
  "insertlinebreak",
  "insertparagraph",
  "inserthorizontalrule",
  "insertorderedlist",
  "insertunorderedlist",
  "justifyfull",
  "justifynone",
  "justifyright",
  "pasteandmatchstyle",
  "redo",
  "subscript",
  "superscript",
  "transpose",
  "underline",
  "undo",
]);
const STYLE_COMMANDS = new Set([
  "bold",
  "italic",
  "strikethrough",
  "underline",
  "subscript",
  "superscript",
  "insertorderedlist",
  "insertunorderedlist",
]);
const JUSTIFY = new Set([
  "justifycenter",
  "justifyfull",
  "justifyleft",
  "justifynone",
  "justifyright",
]);

type DocumentState = {
  modified: Date;
  xmlVersion: string | null;
  buffer: string | null;
};

const states = new WeakMap<SNDocument, DocumentState>();

function stateOf(owner: SNDocument): DocumentState {
  let found = states.get(owner);
  if (found == null) {
    found = {
      modified: new Date(),
      xmlVersion: slots(owner).contentType === "text/html" ? null : "1.0",
      buffer: null,
    };
    states.set(owner, found);
  }
  return found;
}

function registry(): unknown {
  return Reflect.get(globalThis, "customElements");
}

function trustedMarkup(args: Array<unknown>, method: string): string {
  const joined = args.map(String).join("");
  return trustedString(
    "TrustedHTML",
    args.length === 1 ? args[0] : joined,
    joined,
    `Document ${method}`,
    failure(method),
  );
}

function failure(method: string): string {
  return `Failed to execute '${method}' on 'Document': `;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function formatModified(date: Date): string {
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

class FragmentDirective {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw new TypeError("Illegal constructor");
  }
}

type Allowlist = (feature: string) => Array<string> | null;

const allowlists = new WeakMap<PermissionsPolicy, Allowlist>();

function allowlistOf(
  policy: PermissionsPolicy,
  feature: string,
): Array<string> | null {
  const resolve = allowlists.get(policy);
  if (resolve == null) throw new TypeError("Illegal invocation");
  return FEATURES.includes(feature) && !DENIED.has(feature)
    ? resolve(feature)
    : null;
}

export class PermissionsPolicy {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw new TypeError("Illegal constructor");
  }

  allowsFeature(...args: [feature: string, origin?: string]): boolean {
    required(args.length, 1, "allowsFeature", "PermissionsPolicy");
    const [feature, origin] = args;
    const list = allowlistOf(this, feature);
    if (list == null) return false;
    if (origin === undefined) return true;
    try {
      const parsed = new URL(origin).origin;
      return list.includes("*") || list.includes(parsed);
    } catch {
      return false;
    }
  }

  features(): Array<string> {
    allowlistOf(this, "");
    return [...FEATURES];
  }

  allowedFeatures(): Array<string> {
    return FEATURES.filter((feature) => allowlistOf(this, feature) != null);
  }

  getAllowlistForFeature(...args: [feature: string]): Array<string> {
    required(args.length, 1, "getAllowlistForFeature", "PermissionsPolicy");
    return allowlistOf(this, args[0]) ?? [];
  }
}

function ownOrigin(): string {
  try {
    return new URL(documentURL(document)).origin;
  } catch {
    return "null";
  }
}

function documentAllowlist(feature: string): Array<string> {
  return [EVERYONE.has(feature) ? "*" : ownOrigin()];
}

function frameOrigin(frame: SNElement): string {
  const source = frame.getAttribute("src") ?? "";
  try {
    const { origin, protocol } = new URL(source, document.baseURI);
    return source === "" || protocol === "about:" ? ownOrigin() : origin;
  } catch {
    return ownOrigin();
  }
}

function declaredAllowlist(
  frame: SNElement,
  feature: string,
): Array<string> | null {
  const directives = (frame.getAttribute("allow") ?? "").split(";");
  for (const directive of directives) {
    const [name, ...tokens] = directive.trim().split(/[\t\n\f\r ]+/);
    if (name === feature) return tokens;
  }
  return null;
}

function frameAllowlist(
  frame: SNElement,
  feature: string,
): Array<string> | null {
  const origin = frameOrigin(frame);
  const declared = declaredAllowlist(frame, feature);
  if (declared == null) {
    if (EVERYONE.has(feature)) return ["*"];
    return origin === ownOrigin() ? [origin] : null;
  }
  if (declared.includes("'none'")) return null;
  const isAllowed =
    declared.length === 0 ||
    declared.some(
      (token) =>
        token === "*" ||
        token === "'src'" ||
        (token === "'self'" && origin === ownOrigin()) ||
        token === origin,
    );
  return isAllowed ? [origin] : null;
}

const directives = new WeakMap<SNDocument, FragmentDirective>();
const policies = new WeakMap<object, PermissionsPolicy>();

export function policyOf(owner: object): PermissionsPolicy {
  let found = policies.get(owner);
  if (found == null) {
    found = new PermissionsPolicy(TOKEN);
    allowlists.set(
      found,
      owner instanceof SNElement
        ? (feature) => frameAllowlist(owner, feature)
        : documentAllowlist,
    );
    policies.set(owner, found);
  }
  return found;
}

function isEditable(element: SNElement | null): boolean {
  for (
    let current: SNElement | null = element;
    current != null;
    current = nodeTree.element(current)
  ) {
    const value = slots(current).attributes.get("contenteditable");
    if (value == null) continue;
    const normalized = value.toLowerCase();
    if (normalized === "false") return false;
    if (["", "true", "plaintext-only"].includes(normalized)) return true;
  }
  return false;
}

export function isContentEditable(element: SNElement): boolean {
  return (
    isEditable(element) ||
    (isConnectedAnywhere(element) &&
      Reflect.get(nodeTree.owner(element) ?? document, "designMode") === "on")
  );
}

function editingHost(): SNElement | null {
  const active = activeElement();
  if (isTextControl(active) || isEditable(active)) return active;
  return null;
}

function hasRange(): boolean {
  return !document.getSelection().isCollapsed;
}

function isCommandEnabled(command: string): boolean {
  if (!COMMANDS.has(command)) return false;
  if (ALWAYS_ENABLED.has(command)) return true;
  const host = editingHost();
  if (host == null) return false;
  if (command === "copy" || command === "cut") return hasRange();
  if (isTextControl(host)) return TEXT_ENABLED.has(command);
  return !RICH_DISABLED.has(command);
}

function commandValue(command: string): string {
  if (!COMMANDS.has(command)) return "";
  if (command === "defaultparagraphseparator") return "div";
  const host = editingHost();
  if (STYLE_COMMANDS.has(command))
    return String(host != null && isCommandActive(command));
  if (host == null) return "";
  if (command === "formatblock")
    return isTextControl(host) ? "" : formatBlockValue(asElement(host));
  if (JUSTIFY.has(command)) return "left";
  return styleValue(command, asElement(host));
}

function asElement(host: SNElement): Element {
  const value: unknown = host;
  return value as Element;
}

function isCommandActive(command: string): boolean {
  const host = editingHost();
  if (host == null) return false;
  if (command === "justifyleft") return true;
  if (isTextControl(host)) return false;
  return isCommandOn(command, asElement(host));
}

function elementsFromPoint(
  scope: SNDocument | SNShadowRoot,
  args: Array<unknown>,
  owner: string,
): Array<SNElement> {
  const [x, y] = pointArguments(args, "elementsFromPoint", owner);
  if (isSecondary(scope)) return [];
  const found: Array<SNElement> = [];
  for (const element of hitElements(x, y)) {
    const target = retarget(element, scope);
    if (target instanceof SNElement && !found.includes(target))
      found.push(target);
  }
  return found;
}

function openDocument(owner: SNDocument): void {
  const state = stateOf(owner);
  state.buffer = "";
  if (owner === document) {
    const html = document.documentElement;
    for (const child of documentNodes(owner))
      if (child !== html) child.remove();
    for (const name of html.getAttributeNames())
      writeAttribute(html, name, null);
    replaceAll(html, []);
    return;
  }
  for (const child of documentNodes(owner)) child.remove();
}

function write(owner: SNDocument, method: string, text: string): void {
  if (slots(owner).contentType !== "text/html")
    throw new DOMException(
      `${failure(method)}Only HTML documents support write().`,
      "InvalidStateError",
    );
  const state = stateOf(owner);
  if (state.buffer == null) openDocument(owner);
  state.buffer = `${state.buffer ?? ""}${text}`;
  renderDocument(owner, state.buffer);
}

export function renderDocument(
  owner: SNDocument,
  markup: string,
  { isDeclarative = false, isScriptable = false } = {},
): void {
  const parsed = parse(markup);
  if (owner === document) {
    const html = document.documentElement;
    const root = parsed.childNodes.find((node) => node.nodeName === "html");
    replaceAll(html, []);
    if (root != null && "childNodes" in root) {
      if ("attrs" in root)
        for (const { name, value } of root.attrs)
          writeAttribute(html, name, value);
      buildInto(html, root.childNodes, {
        isDeclarative: false,
        isScriptable: false,
      });
    }
    return;
  }
  for (const child of documentNodes(owner)) child.remove();
  setDocumentMode(owner, parsed.mode);
  const holder = owner.createDocumentFragment();
  createdIn(owner, () =>
    reacting(() =>
      buildInto(holder, parsed.childNodes, { isDeclarative, isScriptable }),
    ),
  );
  const doctype = parsed.childNodes.find(
    (node) => node.nodeName === "#documentType",
  );
  if (doctype != null && "name" in doctype)
    insertIntoDocument(
      owner,
      [linked(new SNDocumentType(doctype.name, "", ""))],
      null,
      "",
    );
  for (const child of holder.childNodes) {
    removeNode(linked(child));
    insertIntoDocument(owner, [child], null, "");
  }
}

function tagNameNS(
  root: SNElement | null,
  owner: object,
  namespace: unknown,
  localName: unknown,
  isRootIncluded: boolean,
): HTMLCollection {
  const key = `tagNS:${String(namespace)}:${String(localName)}`;
  return cachedList(owner, key, () =>
    elementCollection(() => {
      if (root == null) return [];
      const candidates = isRootIncluded
        ? [root, ...descendants(root)]
        : [...descendants(root)];
      return candidates.filter((element) =>
        isNamespaceMatch(element, namespace, localName),
      );
    }, true),
  );
}

async function rejection(name: string, message: string): Promise<never> {
  throw new DOMException(message, name);
}

function documentDescriptors(): PropertyDescriptorMap {
  return {
    characterSet: getter(() => ENCODING),
    charset: getter(() => ENCODING),
    inputEncoding: getter(() => ENCODING),
    lastModified: getter((self: SNDocument) =>
      formatModified(stateOf(self).modified),
    ),
    xmlEncoding: getter(
      (self: SNDocument) => declarationOf(self)?.encoding ?? null,
    ),
    xmlVersion: {
      configurable: true,
      enumerable: true,
      get(this: SNDocument): string | null {
        return stateOf(this).xmlVersion;
      },
      set(this: SNDocument, value: unknown): void {
        const version = value == null ? "" : String(value);
        if (version !== "1.0")
          throw new DOMException(
            `Failed to set the 'xmlVersion' property on 'Document': This document does not support the XML version '${version}'.`,
            "NotSupportedError",
          );
        stateOf(this).xmlVersion = version;
      },
    },
    rootElement: getter((self: SNDocument) => {
      const root = self.documentElement;
      return slots(root).namespaceURI === SVG_NAMESPACE &&
        slots(root).tag === "svg"
        ? root
        : null;
    }),
    wasDiscarded: getter(
      (self: SNDocument) => self === document && wasDiscarded(),
    ),
    prerendering: getter(() => isPrerendering()),
    customElementRegistry: getter((self: SNDocument) =>
      isSecondary(self) ? null : registry(),
    ),
    fragmentDirective: getter((self: SNDocument) => {
      let found = directives.get(self);
      if (found == null) {
        found = new FragmentDirective(TOKEN);
        directives.set(self, found);
      }
      return found;
    }),
    featurePolicy: getter((self: SNDocument) => policyOf(self)),
    pointerLockElement: getter(() => null),
    exitPointerLock: method("Document", "exitPointerLock", 0, () => {}),
    pictureInPictureElement: getter((self: SNDocument) =>
      pictureInPictureElementFor(self),
    ),
    pictureInPictureEnabled: getter(
      (self: SNDocument) => !isSecondary(self) && isPictureInPictureEnabled(),
    ),
    exitPictureInPicture: method(
      "Document",
      "exitPictureInPicture",
      0,
      async (self: SNDocument) => exitPictureInPicture(self),
    ),
    hasStorageAccess: method(
      "Document",
      "hasStorageAccess",
      0,
      async (self: SNDocument) =>
        isSecondary(self)
          ? rejection(
              "InvalidStateError",
              "hasStorageAccess: Cannot be used unless the document is fully active.",
            )
          : Promise.resolve(false),
    ),
    hasUnpartitionedCookieAccess: method(
      "Document",
      "hasUnpartitionedCookieAccess",
      0,
      async () => false,
    ),
    requestStorageAccess: method(
      "Document",
      "requestStorageAccess",
      0,
      async () =>
        rejection("NotAllowedError", "requestStorageAccess not allowed"),
    ),
    captureEvents: method("Document", "captureEvents", 0, () => {}),
    releaseEvents: method("Document", "releaseEvents", 0, () => {}),
    clear: method("Document", "clear", 0, () => {}),
    ariaNotify: method("Document", "ariaNotify", 1, () => {}),
    queryCommandSupported: method(
      "Document",
      "queryCommandSupported",
      1,
      (self: SNDocument, [command]) =>
        !isSecondary(self) && COMMANDS.has(String(command).toLowerCase()),
    ),
    queryCommandEnabled: method(
      "Document",
      "queryCommandEnabled",
      1,
      (self: SNDocument, [command]) =>
        !isSecondary(self) && isCommandEnabled(String(command).toLowerCase()),
    ),
    queryCommandState: method(
      "Document",
      "queryCommandState",
      1,
      (self: SNDocument, [command]) =>
        !isSecondary(self) && isCommandActive(String(command).toLowerCase()),
    ),
    queryCommandIndeterm: method(
      "Document",
      "queryCommandIndeterm",
      1,
      () => false,
    ),
    queryCommandValue: method(
      "Document",
      "queryCommandValue",
      1,
      (self: SNDocument, [command]) =>
        isSecondary(self) ? "" : commandValue(String(command).toLowerCase()),
    ),
    webkitHidden: getter((self: SNDocument) => self.hidden),
    webkitVisibilityState: getter((self: SNDocument) => self.visibilityState),
    webkitIsFullScreen: getter(
      (self: SNDocument) => fullscreenOf(self) != null,
    ),
    webkitCurrentFullScreenElement: getter(fullscreenOf),
    webkitFullscreenElement: getter(fullscreenOf),
    webkitFullscreenEnabled: getter((self: SNDocument) =>
      Reflect.get(self, "fullscreenEnabled"),
    ),
    webkitCancelFullScreen: method(
      "Document",
      "webkitCancelFullScreen",
      0,
      exitQuietly,
    ),
    webkitExitFullscreen: method(
      "Document",
      "webkitExitFullscreen",
      0,
      exitQuietly,
    ),
    elementsFromPoint: method(
      "Document",
      "elementsFromPoint",
      2,
      (self: SNDocument, args) => elementsFromPoint(self, args, "Document"),
    ),
    getElementsByTagNameNS: method(
      "Document",
      "getElementsByTagNameNS",
      2,
      (self: SNDocument, [namespace, local]) =>
        tagNameNS(self.documentElement, self, namespace, local, true),
    ),
    open: {
      configurable: true,
      enumerable: true,
      writable: true,
      value: function open(this: SNDocument, ...args: Array<unknown>): unknown {
        if (args.length >= 3) {
          const view = Reflect.get(this, "defaultView") as Pick<
            Window,
            "open"
          > | null;
          if (view == null)
            throw new DOMException(
              `${failure("open")}The document has no window associated.`,
              "InvalidAccessError",
            );
          return Reflect.apply(view.open, view, args);
        }
        if (slots(this).contentType !== "text/html")
          throw new DOMException(
            `${failure("open")}Only HTML documents support open().`,
            "InvalidStateError",
          );
        openDocument(this);
        return this;
      },
    },
    close: method("Document", "close", 0, (self: SNDocument) => {
      if (slots(self).contentType !== "text/html")
        throw new DOMException(
          `${failure("close")}Only HTML documents support close().`,
          "InvalidStateError",
        );
      stateOf(self).buffer = null;
    }),
    write: method("Document", "write", 0, (self: SNDocument, args) => {
      write(self, "write", trustedMarkup(args, "write"));
    }),
    writeln: method("Document", "writeln", 0, (self: SNDocument, args) => {
      write(self, "writeln", `${trustedMarkup(args, "writeln")}\n`);
    }),
    createCDATASection: method(
      "Document",
      "createCDATASection",
      1,
      (self: SNDocument, [data]) => {
        if (slots(self).contentType === "text/html")
          throw new DOMException(
            `${failure("createCDATASection")}This operation is not supported for HTML documents.`,
            "NotSupportedError",
          );
        const text = String(data);
        if (text.includes("]]>"))
          throw new DOMException(
            `${failure("createCDATASection")}String cannot contain ']]>' since that is the end delimiter of a CData section.`,
            "InvalidCharacterError",
          );
        return createCData(self, text);
      },
    ),
    createProcessingInstruction: method(
      "Document",
      "createProcessingInstruction",
      2,
      (self: SNDocument, [target, data]) => {
        const name = String(target);
        if (name === "" || invalidCharacter(name, true) != null)
          throw new DOMException(
            `${failure("createProcessingInstruction")}The target provided ('${name}') is not a valid name.`,
            "InvalidCharacterError",
          );
        const text = String(data);
        if (text.includes("?>"))
          throw new DOMException(
            `${failure("createProcessingInstruction")}The data provided ('${text}') contains '?>'.`,
            "InvalidCharacterError",
          );
        const created = createInstruction(name, text);
        setOwner(created, self);
        return created;
      },
    ),
  };
}

async function exitSilently(self: SNDocument): Promise<void> {
  const exit = Reflect.get(self, "exitFullscreen") as () => Promise<void>;
  try {
    await Reflect.apply(exit, self, []);
  } catch {}
}

function exitQuietly(self: SNDocument): void {
  if (Reflect.get(self, "fullscreenElement") != null) void exitSilently(self);
}

function fullscreenOf(self: SNDocument): unknown {
  return Reflect.get(self, "fullscreenElement");
}

function isNamespaceMatch(
  element: SNElement,
  namespace: unknown,
  local: unknown,
): boolean {
  const wanted =
    namespace == null || namespace === "" ? null : String(namespace);
  return (
    (wanted === "*" || slots(element).namespaceURI === wanted) &&
    (local === "*" || slots(element).tag === String(local))
  );
}

function shadowDescriptors(): PropertyDescriptorMap {
  return {
    elementsFromPoint: method(
      "ShadowRoot",
      "elementsFromPoint",
      2,
      (self: SNShadowRoot, args) => elementsFromPoint(self, args, "ShadowRoot"),
    ),
    fullscreenElement: {
      configurable: true,
      enumerable: true,
      get(this: SNShadowRoot): unknown {
        const element = Reflect.get(
          document,
          "fullscreenElement",
        ) as SNElement | null;
        if (element == null) return null;
        const target = retarget(element, this);
        return target instanceof SNElement && rootOf(target) === this
          ? target
          : null;
      },
      set(): void {},
    },
    getAnimations: method(
      "ShadowRoot",
      "getAnimations",
      0,
      (self: SNShadowRoot) =>
        (
          document.getAnimations() as Array<{
            effect: { target: SNElement | null } | null;
          }>
        ).filter((animation) => {
          const target = animation.effect?.target;
          return target != null && invokeOn(target, "getRootNode") === self;
        }),
    ),
    getSelection: method(
      "ShadowRoot",
      "getSelection",
      0,
      (self: SNShadowRoot) => ownerOf(self).getSelection(),
    ),
    pictureInPictureElement: getter((self: SNShadowRoot) =>
      pictureInPictureElementFor(self),
    ),
    pointerLockElement: getter(() => null),
    customElementRegistry: getter((self: SNShadowRoot) => registryOf(self)),
  };
}

function elementDescriptors(): PropertyDescriptorMap {
  return {
    getElementsByTagNameNS: method(
      "Element",
      "getElementsByTagNameNS",
      2,
      (self: SNElement, [namespace, local]) =>
        tagNameNS(self, self, namespace, local, false),
    ),
  };
}

export function installDocumentMembers(): void {
  Object.defineProperties(SNDocument.prototype, documentDescriptors());
  Object.defineProperties(SNShadowRoot.prototype, shadowDescriptors());
  Object.defineProperties(SNElement.prototype, elementDescriptors());
  for (const type of [FragmentDirective, PermissionsPolicy]) {
    for (const name of Object.getOwnPropertyNames(type.prototype))
      if (name !== "constructor")
        Object.defineProperty(type.prototype, name, { enumerable: true });
    Object.defineProperty(type.prototype, Symbol.toStringTag, {
      configurable: true,
      value: type.name,
    });
  }
  installViewTransitions();
}

export const documentGlobals = { FragmentDirective };
