import "./web/ui-events.ts";
import type { DefaultTreeAdapterMap, html as parse5 } from "parse5";
import { defaultTreeAdapter, parseFragment } from "parse5";
import { isDevelopment } from "#dev/state";
import type { NamedNodeMap } from "./dom/attributes.ts";
import type { FontFaceSet } from "./dom/fonts.ts";
import type {
  HTMLCollection,
  HTMLFormControlsCollection,
  NodeList,
} from "./dom/lists.ts";
import type { CaretPosition, TreeNode } from "./dom/selection.ts";
import type { DOMStringMap } from "./dom/string-map.ts";
import type { CSSStyleDeclaration } from "./dom/style.ts";
import type { Host } from "./host.ts";
import type { MenuEntry } from "./native-types.ts";
import type { Validity } from "./validity.ts";
import type { EventInit } from "./web/events.ts";
import type { FieldBox } from "./web/forms.native.ts";
import type { DOMRectList } from "./web/geometry.ts";
import type { Parent } from "./web/load.ts";
import type { Fetcher } from "./web/page.ts";
import type { ResourceRecord } from "./web/performance.ts";
import { connection, nativeHost } from "./connection.ts";
import { hostDateLocale } from "./date-locale.ts";
import { Attr, attributeHooks, AttributeMap } from "./dom/attributes.ts";
import {
  installDocumentMembers,
  isContentEditable,
} from "./dom/document-members.ts";
import { cloneDocument, installDocuments } from "./dom/documents.ts";
import { installElementMembers } from "./dom/element-members.ts";
import { shadowModeError } from "./dom/html-element.ts";
import { installHTMLInsertion } from "./dom/html-insertion.ts";
import { installHTMLMembers } from "./dom/html-members.ts";
import {
  defineInterface,
  ELEMENT_EVENTS,
  GLOBAL_EVENTS,
  HTML_NAMESPACE,
  Interfaces,
  isPlaced,
  MATHML_NAMESPACE,
  SVG_NAMESPACE,
} from "./dom/interfaces.ts";
import { installLegacyObjects } from "./dom/legacy-objects.ts";
import {
  controlsCollection,
  elementCollection,
  nodeList,
  optionsCollection,
  treeChanged,
  treeHooks,
} from "./dom/lists.ts";
import { documentLocation } from "./dom/location-holder.ts";
import {
  keepObserving,
  queueAttribute,
  queueCharacterData,
  queueChildList,
} from "./dom/mutation.ts";
import {
  cloneAttribute,
  installNodeMembers,
  invalidCharacter,
  qualifyName,
} from "./dom/node-members.ts";
import { installObservable } from "./dom/observable.ts";
import { installReflection, parserCreated } from "./dom/reflection.ts";
import { hasFlag, sandboxOf } from "./dom/sandbox.ts";
import {
  attachRangeDocument,
  caretPosition,
  controlSelection,
  didSelectFocusedControl,
  directionOf,
  isControlSelected,
  isSelectionPlaced,
  leaveControl,
  moveCaretToEnd,
  onControlSelection,
  onRangeGeometry,
  queueSelectionChange,
  Range,
  rangesInserted,
  rangesRemoving,
  rangesReplaced,
  reportedDirection,
  selectControl,
  Selection,
  selectionHooks,
} from "./dom/selection.ts";
import { SMIL_TAGS } from "./dom/smil-timing.ts";
import { createStringMap } from "./dom/string-map.ts";
import { inlineStyle } from "./dom/style.ts";
import { installTextSelection } from "./dom/text-selection.ts";
import {
  DOMTokenList,
  HYPERLINK_RELATIONS,
  LINK_RELATIONS,
  syncIndices,
} from "./dom/token-list.ts";
import { ValidityState } from "./dom/validity-state.ts";
import { watchWindowListeners, windowTarget } from "./dom/window-target.ts";
import { xmlMarkup } from "./dom/xml-markup.ts";
import { parseXMLFragment } from "./dom/xml.ts";
import { installXPath } from "./dom/xpath.ts";
import { menuItems, raiseView, trackView } from "./native-bridge.ts";
import { mountView } from "./native/view.ts";
import { profile } from "./profile.ts";
import {
  chooserLabel,
  dateTemporal,
  isTemporal,
  serializeTemporal,
} from "./temporal.ts";
import {
  applyStep,
  parseNumber,
  rangeState,
  sanitizeValue,
  stepRange,
  validate,
  valueAsNumber,
} from "./validity.ts";
import {
  ClipboardEvent,
  DataTransfer,
  pastedData,
  pastedEntries,
  textEntries,
  writeClipboard,
} from "./web/clipboard.ts";
import { cookiesChanged } from "./web/cookie-store.ts";
import { internalFetch } from "./web/csp.ts";
import Device from "./web/device.native.ts";
import Editor from "./web/editor.native.ts";
import {
  accelerator,
  BeforeUnloadEvent,
  CompositionEvent,
  consumeActivation,
  ContentVisibilityAutoStateChangeEvent,
  createSnapEvent,
  CustomEvent,
  dispatch,
  DOMException,
  Event,
  EVENT_PARENT,
  eventSlot,
  EventTarget,
  FocusEvent,
  FormDataEvent,
  handlerAccessor,
  HashChangeEvent,
  InputEvent,
  int32,
  invokeOn,
  isHandlerProperty,
  KeyboardEvent,
  legacyEvent,
  LISTENER_CHANGED,
  MessageEvent,
  MouseEvent,
  operations,
  PointerEvent,
  releaseListening,
  report,
  resetActivation,
  scroll,
  setShadows,
  SubmitEvent,
  TextEvent,
  ToggleEvent,
  Touch,
  TouchEvent,
  trust,
  UIEvent,
  userActivation,
} from "./web/events.ts";
import Files from "./web/files.native.ts";
import { File, FileList, FormData } from "./web/form-data.ts";
import { FORM_DATA, FORM_ENTRIES } from "./web/form-symbols.ts";
import Forms from "./web/forms.native.ts";
import { DOMRect, rectList } from "./web/geometry.ts";
import { canSendForm, post } from "./web/load.ts";
import { explainLocalFailure } from "./web/local-network.ts";
import MenuView from "./web/menu.native.ts";
import { logError } from "./web/messaging.ts";
import { isLocalURL } from "./web/page.ts";
import { finishImage, startImage } from "./web/performance.ts";
import { imageLoaded, userScrolled } from "./web/rendering.ts";
import Storage from "./web/storage.native.ts";
import System from "./web/system.native.ts";
import { trustedString } from "./web/trusted-types.ts";

const LEGACY_EVENTS = new Map<string, object | string>([
  ["beforeunloadevent", BeforeUnloadEvent],
  ["compositionevent", CompositionEvent],
  ["customevent", CustomEvent],
  ["devicemotionevent", "DeviceMotionEvent"],
  ["deviceorientationevent", "DeviceOrientationEvent"],
  ["dragevent", "DragEvent"],
  ["event", Event],
  ["events", Event],
  ["focusevent", FocusEvent],
  ["hashchangeevent", HashChangeEvent],
  ["htmlevents", Event],
  ["keyboardevent", KeyboardEvent],
  ["keyboardevents", KeyboardEvent],
  ["messageevent", MessageEvent],
  ["mouseevent", MouseEvent],
  ["mouseevents", MouseEvent],
  ["storageevent", "StorageEvent"],
  ["svgevents", Event],
  ["textevent", TextEvent],
  ["touchevent", TouchEvent],
  ["transitionevent", "TransitionEvent"],
  ["uievent", UIEvent],
  ["uievents", UIEvent],
]);

export type Backend = {
  apply: (words: Uint32Array, strings: Array<string>) => boolean | void;
  text?: (request: string) => string;
};

const OP = {
  createElement: 1,
  createText: 2,
  createComment: 3,
  createFragment: 4,
  insert: 5,
  remove: 6,
  setText: 7,
  setAttribute: 8,
  removeAttribute: 9,
  setState: 10,
  addSheet: 11,
  removeSheet: 12,
  destroy: 13,
  setNaturalSize: 14,
  setBaseURL: 15,
  setTitle: 16,
  setLabel: 17,
  addScopedSheet: 18,
  attachShadow: 19,
  assignSlot: 20,
  setCustomStates: 21,
  setDefaultAria: 22,
  setTopLayer: 23,
  createElementNS: 24,
  setIntrinsicSize: 25,
  attachFrame: 26,
  setAriaElements: 27,
  setOrientation: 28,
  reconcile: 29,
} as const;
const OP_NAMES = new Map<number, string>(
  Object.entries(OP).map(([name, code]) => [code, name]),
);

type Rejection = {
  code: number;
  args: Array<number>;
  at: number;
  reason: string;
};

export const rejections = {
  report: (message: string): void => {
    if (isDevelopment()) report(new Error(message));
    else console.warn(message);
  },
};

const NONE = 0xff_ff_ff_ff;
const SIDES = ["top", "right", "bottom", "left"] as const;
const CONTEXT_MENU_STATE = 512;
const UNDEFINED_STATE = 1024;
const MODAL_STATE = 2048;
const POPOVER_OPEN_STATE = 4096;
const INDETERMINATE_STATE = 8192;
const REPORTED_INVALID = 16_384;
const SELECTED_STATE = 32_768;
const EXPANDED_STATE = 65_536;
const DOCUMENT_ROOT_STATE = 131_072;
const GRANTED_STATE = 262_144;
const QUIRKS_STATE = 524_288;
const LIMITED_QUIRKS_STATE = 1_048_576;
const FULLSCREEN_STATE = 2_097_152;
const CLICK_LISTENER_STATE = 134_217_728;
const FORM_ASSOCIATED_STATE = 536_870_912;
const HTML_ID = 0;
const MOUSE_BUTTON_EVENTS = new Set([
  "click",
  "mousedown",
  "mouseup",
  "DOMActivate",
]);
const rootClicks = { document: 0, window: new Set<string>() };

export type DocumentMode = "no-quirks" | "quirks" | "limited-quirks";
const documentModes = new WeakMap<SNDocument, DocumentMode>();
const readyStates = new WeakMap<SNDocument, DocumentReadyState>();
const MODE_STATES: Record<DocumentMode, number> = {
  "no-quirks": 0,
  quirks: QUIRKS_STATE,
  "limited-quirks": LIMITED_QUIRKS_STATE,
};

export function documentMode(owner: SNDocument): DocumentMode {
  return documentModes.get(owner) ?? "no-quirks";
}

export function setReadyState(
  owner: SNDocument,
  state: DocumentReadyState,
): void {
  readyStates.set(owner, state);
}

export function setDocumentMode(owner: SNDocument, mode: DocumentMode): void {
  documentModes.set(owner, mode);
  for (const child of documentNodes(owner))
    if (child instanceof SNElement) setDocumentRoot(child, true);
}

export type Flushed = { words: number; strings: number; milliseconds: number };
type FlushListener = (
  flushed: Flushed,
  words: Uint32Array,
  strings: ReadonlyArray<string>,
) => void;
export type DOMRectLike = {
  x: number;
  y: number;
  width: number;
  height: number;
  top: number;
  left: number;
  right: number;
  bottom: number;
};
export type SNParent = SNElement | SNFragment;
export type SNChild = SNElement | SNText | SNComment;
export type SNDocumentChild = SNChild | SNDocumentType;
export type Change =
  | {
      kind: "tree";
      node: SNChild;
      parent: SNParent;
      next: SNChild | null;
      isInsert: boolean;
    }
  | {
      kind: "text";
      node: SNCharacterData;
      offset: number;
      removed: string;
      added: string;
    }
  | {
      kind: "attribute";
      element: SNElement;
      name: string;
      old: string | null;
      value: string | null;
    };

export const journal: { log: Array<Change> | null } = { log: null };

const layoutListeners = new Set<() => void>();

const VALIDATED_TAGS = new Set([
  "input",
  "select",
  "textarea",
  "button",
  "fieldset",
  "form",
]);
export class ElementSet {
  private readonly refs = new Map<number, WeakRef<SNElement>>();

  get size(): number {
    return this.refs.size;
  }

  add(element: SNElement): void {
    this.refs.set(slots(element).nodeId, new WeakRef(element));
  }

  delete(element: SNElement): void {
    this.refs.delete(slots(element).nodeId);
  }

  has(element: SNElement): boolean {
    return this.get(slots(element).nodeId) === element;
  }

  get(id: number): SNElement | undefined {
    const element = this.refs.get(id)?.deref();
    if (element == null) this.refs.delete(id);
    return element;
  }

  *[Symbol.iterator](): Generator<SNElement> {
    for (const id of this.refs.keys()) {
      const element = this.get(id);
      if (element != null) yield element;
    }
  }
}

const validated = new ElementSet();
const sheetElements = new ElementSet();
const validation = { isStale: false };

const watched = new Map<string, ElementSet>();

const flushStarting = new Set<() => void>();
const connected = new Set<() => void>();
const flushEnding = new Set<() => void>();
const shadows = { count: 0 };

export type CustomHooks = {
  isActive: () => boolean;
  isDefined: (element: SNElement) => boolean;
  created: (element: SNElement, isSynchronous: boolean) => void;
  connected: (element: SNElement) => void;
  disconnected: (element: SNElement) => void;
  moved: (element: SNElement) => void;
  adopted: (element: SNElement, from: SNDocument, to: SNDocument) => void;
  attributeChanged: (
    element: SNElement,
    name: string,
    previous: string | null,
    value: string | null,
  ) => void;
  enter: () => void;
  leave: () => void;
  formReset: (element: SNElement) => void;
  global: () => object | null;
  isRegistry: (value: unknown) => boolean;
};

export type FormAssociation = {
  value: unknown;
  state: unknown;
  validity: Validity;
};

const custom: { hooks: CustomHooks | null } = { hooks: null };

export function setCustomHooks(hooks: CustomHooks): void {
  custom.hooks = hooks;
}

export type DialogHooks = {
  isBlocked: (element: SNElement) => boolean;
  didInvoke: (button: SNElement) => boolean;
  didRequestClose: () => boolean;
  canRequestClose: () => boolean;
  pointerDown: (target: SNElement, point: Point) => void;
  pointerUp: (target: SNElement, point: Point) => void;
  submitDialog: (form: SNElement, submitter: SNElement | null) => void;
  inserted: () => void;
  removed: (node: SNChild) => void;
  attributeChanged: (
    element: SNElement,
    name: string,
    old: string | null,
    value: string | null,
  ) => void;
  retarget: (target: SNElement) => SNElement;
};

const dialogs: { hooks: DialogHooks | null; layer: Array<SNElement> } = {
  hooks: null,
  layer: [],
};

export function setDialogHooks(hooks: DialogHooks): void {
  dialogs.hooks = hooks;
}

export type InPlaceLoad = { done: Promise<void> };

export type LinkNavigation = {
  source: SNElement;
  formData: FormData | null;
  form: Parent | null;
  isUser: boolean;
  downloadRequest: string | null;
  instead:
    | ((leave: (href: string, body?: BodyInit) => void) => InPlaceLoad | null)
    | null;
};

export const navigationHooks: {
  navigate: ((href: string, navigation: LinkNavigation) => void) | null;
  focusChanged: (() => void) | null;
  open: ((href: string, target: string, source: SNElement) => void) | null;
  leave: ((href: string, source: SNElement) => void) | null;
} = { navigate: null, focusChanged: null, open: null, leave: null };

export const capabilityHooks: {
  activate: ((element: SNElement, event: MouseEvent) => void) | null;
  attributeChanged:
    | ((element: SNElement, name: string, value: string | null) => void)
    | null;
} = { activate: null, attributeChanged: null };

export function didRequestClose(): boolean {
  return dialogs.hooks?.didRequestClose() ?? false;
}

export function canRequestClose(): boolean {
  return dialogs.hooks?.canRequestClose() ?? false;
}

export const frameHooks = {
  inserted: (): void => {},
  removed: (_node: SNNode): void => {},
};

const scriptTexts = new WeakMap<SNElement, string>();

function isHTMLScript(node: unknown): node is SNElement {
  return (
    node instanceof SNElement &&
    slots(node).tag === "script" &&
    slots(node).namespaceURI === HTML_NAMESPACE
  );
}

export function trustedScriptText(element: SNElement): string | undefined {
  return scriptTexts.get(element);
}

export function setScriptText(
  element: SNElement,
  property: string,
  value: unknown,
  text: string,
): void {
  const prefix = setting(property, "HTMLScriptElement");
  const checked = trustedString(
    "TrustedScript",
    value,
    text,
    `HTMLScriptElement ${property}`,
    prefix,
  );
  scriptTexts.set(element, checked);
  during(prefix, () => {
    replaceAll(element, checked === "" ? [] : [createText(checked)]);
  });
}

export function trustedAttribute(
  element: SNElement,
  name: string,
  value: unknown,
  prefix: string,
): string {
  const text = String(value);
  if (name.startsWith("on") && isHandlerProperty(element, name))
    return trustedString(
      "TrustedScript",
      value,
      text,
      `Element ${name}`,
      prefix,
    );
  if (name === "src" && isHTMLScript(element))
    return trustedString(
      "TrustedScriptURL",
      value,
      text,
      "HTMLScriptElement src",
      prefix,
    );
  if (
    name === "srcdoc" &&
    slots(element).tag === "iframe" &&
    slots(element).namespaceURI === HTML_NAMESPACE
  )
    return trustedString(
      "TrustedHTML",
      value,
      text,
      "HTMLIFrameElement srcdoc",
      prefix,
    );
  return text;
}

export const policyHooks = {
  inserted: (): void => {},
  parsedMeta: (_meta: SNElement): void => {},
  allowsStyle: (_element: SNElement, _text: string): boolean => true,
  allowsURL: (_element: SNElement, _directive: string, _url: string): boolean =>
    true,
  parentOf: (_element: SNElement): Parent | null => null,
};

const styleWrites = { isCSSOM: false };
const blockedStyles = new WeakSet<SNElement>();

export function writeStyleFromCSSOM(element: SNElement, text: string): void {
  styleWrites.isCSSOM = true;
  try {
    element.setAttribute("style", text);
  } finally {
    styleWrites.isCSSOM = false;
  }
}

function appliedStyleText(element: SNElement, text: string): string {
  if (styleWrites.isCSSOM || policyHooks.allowsStyle(element, text)) {
    blockedStyles.delete(element);
    return text;
  }
  blockedStyles.add(element);
  return "";
}

export function appliedStyle(element: SNElement): string {
  return blockedStyles.has(element)
    ? ""
    : (slots(element).attributes.get("style") ?? "");
}

const parserInserted = new WeakSet<SNElement>();

export function isParserInserted(element: SNElement): boolean {
  return parserInserted.has(element);
}

export const scriptHooks = {
  inserted: (): void => {},
  cloned: (_from: SNElement, _to: SNElement): void => {},
};

const insertion = { depth: 0, context: "" };

export function scriptContext(): string {
  return insertion.context;
}

operations.during = during;

export function during<T>(context: string, run: () => T): T {
  if (context !== "" && insertion.context !== "") return run();
  const previous = insertion.context;
  insertion.context = context;
  try {
    return run();
  } finally {
    insertion.context = previous;
  }
}

export function inserting<T>(run: () => T): T {
  return reacting(() => {
    insertion.depth += 1;
    try {
      return run();
    } finally {
      insertion.depth -= 1;
      if (insertion.depth === 0) {
        policyHooks.inserted();
        frameHooks.inserted();
        dialogs.hooks?.inserted();
        scriptHooks.inserted();
      }
    }
  });
}

export function reacting<T>(run: () => T): T {
  const { hooks } = custom;
  if (hooks == null) return run();
  hooks.enter();
  try {
    return run();
  } finally {
    hooks.leave();
  }
}
const sheetOwners = { changed: (_owner: SNElement): void => {} };
const handlerAttributes = {
  changed: (
    _element: SNElement,
    _name: string,
    _text: string | null,
  ): void => {},
};

export function watchHandlerAttributes(
  changed: (element: SNElement, name: string, text: string | null) => void,
): void {
  handlerAttributes.changed = changed;
}

export function beforeFlush(listener: () => void): void {
  flushStarting.add(listener);
}

export function afterFlush(listener: () => void): void {
  flushEnding.add(listener);
}

export function watchSheetOwners(changed: (owner: SNElement) => void): void {
  sheetOwners.changed = changed;
}

class Bridge {
  private words: Array<number> = [];
  private strings: Array<string> = [];
  private backend: Backend | null = null;
  private isScheduled = false;
  private isUnsettled = false;
  private base: string | null = null;
  private isBaseSynced = false;
  private title: string | null = null;
  private topLayer: string | null = null;
  private readonly kept = new Map<
    number,
    Map<number, Array<number | string>>
  >();
  private restated: { leaves: Set<number>; upTo: number } | null = null;
  private nextId = 2;
  private nextSheet = 1;
  private readonly sheets = new Map<
    number,
    { css: string; scope: number | undefined }
  >();
  private readonly elements = new ElementSet();
  readonly flushListeners = new Set<FlushListener>();

  private emitSheet(id: number, css: string, scope: number | undefined): void {
    if (scope == null) this.emit(OP.addSheet, id, this.string(css));
    else this.emit(OP.addScopedSheet, id, this.string(css), scope);
  }

  private emitKept(
    code: number,
    id: number,
    args: Array<number | string>,
  ): void {
    this.emit(
      code,
      id,
      ...args.map((arg) => (typeof arg === "string" ? this.string(arg) : arg)),
    );
  }

  private take(): [words: Uint32Array, strings: Array<string>] {
    const words = new Uint32Array(this.words.length);
    words.set(this.words);
    const { strings } = this;
    this.words = [];
    this.strings = [];
    return [words, strings];
  }

  private recover(backend: Backend): void {
    const rejected = rejectedBy(backend);
    const failure = this.rebuild(backend);
    const message = rejectionText(rejected, failure);
    queueMicrotask(() => {
      rejections.report(message);
    });
  }

  private rebuild(backend: Backend): string | null {
    const { isScheduled } = this;
    this.isScheduled = true;
    let failure: string | null = null;
    try {
      const leaves = this.restate();
      const upTo = this.nextId;
      const isApplied = backend.apply(...this.take()) !== false;
      this.restated = { leaves, upTo };
      if (isApplied) return null;
      failure = describeRejections(rejectedBy(backend));
    } catch (error) {
      failure = String(error);
    } finally {
      this.isScheduled = isScheduled;
    }
    this.take();
    backend.apply(new Uint32Array(0), []);
    return failure;
  }

  private restate(): Set<number> {
    this.emit(OP.reconcile);
    if (this.base != null) this.emit(OP.setBaseURL, this.string(this.base));
    if (this.title != null) this.emit(OP.setTitle, this.string(this.title));
    const leaves = restateNodes(this.elements);
    for (const [id, ops] of this.kept)
      if (this.elements.get(id) != null)
        for (const [key, args] of ops) this.emitKept(Math.abs(key), id, args);
    for (const [id, { css, scope }] of this.sheets)
      this.emitSheet(id, css, scope);
    if (this.topLayer != null)
      this.emit(OP.setTopLayer, this.string(this.topLayer));
    return leaves;
  }

  isGone(id: number): boolean {
    const { restated } = this;
    return restated != null && id < restated.upTo && !restated.leaves.has(id);
  }

  didRestore(id: number): void {
    this.restated?.leaves.add(id);
  }

  id(): number {
    return this.nextId++;
  }

  get upcoming(): number {
    return this.nextId;
  }

  string(value: string): number {
    this.strings.push(value);
    return this.strings.length - 1;
  }

  emit(...op: Array<number>): void {
    for (const word of op) this.words.push(word);
    this.schedule();
  }

  keep(code: number, id: number, ...args: Array<number | string>): void {
    const ops = this.kept.get(id) ?? new Map<number, Array<number | string>>();
    this.kept.set(id, ops);
    if (code === OP.setNaturalSize) {
      ops.delete(OP.setOrientation);
      ops.delete(OP.setIntrinsicSize);
    }
    ops.set(code === OP.setAriaElements && args[0] === 1 ? -code : code, args);
    this.emitKept(code, id, args);
  }

  setTopLayer(entries: string): void {
    this.topLayer = entries;
    this.emit(OP.setTopLayer, this.string(entries));
  }

  plant(words: Array<number>): void {
    this.emit(...words);
  }

  unsettle(): void {
    this.isUnsettled = true;
    this.schedule();
  }

  schedule(): void {
    if (this.isScheduled) return;
    this.isScheduled = true;
    queueMicrotask(() => {
      this.flush(true);
    });
  }

  connect(backend: Backend): void {
    this.backend = backend;
    this.words = [];
    this.strings = [];
    this.base = null;
    this.isBaseSynced = false;
    this.title = null;
    this.topLayer = null;
    this.restated = null;
    this.syncBase();
    for (const [id, { css, scope }] of this.sheets)
      this.emitSheet(id, css, scope);
    this.flush();
  }

  syncBase(): void {
    if (this.isBaseSynced) return;
    this.isBaseSynced = true;
    const base = roots().document.baseURI;
    if (base === this.base) return;
    this.base = base;
    this.emit(OP.setBaseURL, this.string(base));
  }

  register(element: SNElement): SNElement {
    this.elements.add(element);
    return element;
  }

  element(id: number): SNElement | undefined {
    return this.elements.get(id);
  }

  collected(id: number): void {
    this.kept.delete(id);
    this.restated?.leaves.delete(id);
    this.emit(OP.destroy, id);
  }

  addSheet(css: string, scope: number | undefined): number {
    const id = this.nextSheet++;
    this.sheets.set(id, { css, scope });
    this.syncBase();
    this.emitSheet(id, css, scope);
    return id;
  }

  styles(): ReadonlyMap<number, { css: string; scope: number | undefined }> {
    return this.sheets;
  }

  removeSheet(id: number): void {
    if (!this.sheets.delete(id)) return;
    this.emit(OP.removeSheet, id);
  }

  flush(isScheduled = false, isQuery = false): void {
    syncValidity();
    for (const listener of flushStarting) listener();
    this.isScheduled = false;
    this.isBaseSynced = false;
    const { title } = roots().document;
    if (title !== this.title) {
      this.title = title;
      this.words.push(OP.setTitle, this.string(title));
    }
    if (this.backend == null) return;
    if (this.words.length > 0) {
      const [words, strings] = this.take();
      const start = performance.now();
      if (this.backend.apply(words, strings) === false)
        this.recover(this.backend);
      const flushed = {
        words: words.length,
        strings: strings.length,
        milliseconds: performance.now() - start,
      };
      for (const listener of this.flushListeners)
        listener(flushed, words, strings);
      for (const listener of layoutListeners) listener();
      this.isUnsettled = true;
    }
    if (!isQuery && this.isUnsettled) {
      this.isUnsettled = false;
      resnap(isScheduled, settle(isScheduled));
    }
    for (const listener of flushEnding) listener();
  }
}

export function onLayout(listener: () => void): () => void {
  layoutListeners.add(listener);
  return () => layoutListeners.delete(listener);
}

function rejectedBy(backend: Backend): Array<Rejection> {
  const text = backend.text?.('{"op":"rejected"}');
  return text == null ? [] : (JSON.parse(text) as Array<Rejection>);
}

function describeRejections(rejected: Array<Rejection>): string {
  const lines = rejected.slice(0, 5).map(({ code, args, at, reason }) => {
    const [id] = args;
    const tag = id == null ? undefined : slots(elementById(id))?.tag;
    const name = OP_NAMES.get(code) ?? `op ${code}`;
    return `${name}(${args.join(", ")})${tag == null ? "" : ` on <${tag}>`} at word ${at}: ${reason}`;
  });
  if (rejected.length > 5) lines.push(`and ${rejected.length - 5} more`);
  return lines.join("; ");
}

function rejectionText(
  rejected: Array<Rejection>,
  failure: string | null,
): string {
  const outcome =
    failure == null
      ? "The screen was rebuilt from the document"
      : `The screen may not match the document, because rebuilding it failed: ${failure}`;
  return `Nativium's engine rejected ${rejected.length} of the document's changes: ${describeRejections(rejected)}. ${outcome}.`;
}

const bridge = new Bridge();

export function plantOps(...words: Array<number>): void {
  bridge.plant(words);
}
const lifetimes = new FinalizationRegistry<number>((id) => {
  bridge.collected(id);
});

export function connect(backend: Host): void {
  if (connection.host === backend) return;
  connection.host = backend;
  const left = [...nodesOf(roots().html)].filter(
    (child) => child !== roots().head && child !== roots().body,
  );
  const isBodyGone = slots(roots().body).parent == null;
  for (const parent of [roots().head, roots().html])
    for (const child of nodesOf(parent)) {
      detach(child);
      styleChanged(child);
    }
  linkRoots();
  bridge.connect(backend);
  for (const child of left) bridge.emit(OP.remove, slots(child).nodeId);
  if (isBodyGone)
    bridge.emit(
      OP.insert,
      slots(roots().html).nodeId,
      slots(roots().body).nodeId,
      NONE,
    );
  bridge.emit(
    OP.createElement,
    slots(roots().head).nodeId,
    bridge.string("head"),
  );
  bridge.emit(
    OP.insert,
    slots(roots().html).nodeId,
    slots(roots().head).nodeId,
    slots(roots().body).nodeId,
  );
  for (const module of [Device, Editor, Files, Forms, Storage, System])
    void module.supported;
  for (const listener of connected) listener();
}

export function afterConnect(listener: () => void): void {
  connected.add(listener);
}

export function nextNodeId(): number {
  return bridge.upcoming;
}

export function elementById(id: number): SNElement | undefined {
  return bridge.element(id);
}

export function flush(): void {
  bridge.flush();
}

export function scheduleFlush(): void {
  bridge.schedule();
}

export function setNaturalSize(
  id: number,
  width: number,
  height: number,
): void {
  bridge.keep(OP.setNaturalSize, id, Math.ceil(width), Math.ceil(height));
}

export function onFlush(listener: FlushListener): () => void {
  bridge.flushListeners.add(listener);
  return () => bridge.flushListeners.delete(listener);
}

export function addStyle(css: string, scope?: number): number {
  return bridge.addSheet(css, scope);
}

export function styles(): ReadonlyMap<
  number,
  { css: string; scope: number | undefined }
> {
  return bridge.styles();
}

export function removeStyle(id: number): void {
  bridge.removeSheet(id);
}

function listenerState(element: SNElement): number {
  const state = slots(element);
  const listeners = state.contextMenuListeners;
  const isClicked =
    state.clickListeners > 0 ||
    (state.nodeId === HTML_ID &&
      (rootClicks.document > 0 || rootClicks.window.size > 0));
  return (
    (listeners != null && listeners[0].size + listeners[1].size > 0
      ? CONTEXT_MENU_STATE
      : 0) | (isClicked ? CLICK_LISTENER_STATE : 0)
  );
}

function changeRootClicks(change: () => void): void {
  const { html: root } = roots();
  const before = listenerState(root);
  change();
  if (before !== listenerState(root)) emitState(root);
}

for (const type of MOUSE_BUTTON_EVENTS)
  watchWindowListeners(type, (isListening) => {
    changeRootClicks(() => {
      if (isListening) rootClicks.window.add(type);
      else rootClicks.window.delete(type);
    });
  });

function emitState(element: SNElement): void {
  bridge.emit(
    OP.setState,
    slots(element).nodeId,
    slots(element).focusState |
      slots(element).validityState |
      listenerState(element) |
      slots(element).definedState |
      slots(element).layerState |
      slots(element).selectedState |
      slots(element).expandedState |
      slots(element).rootState |
      slots(element).grantedState |
      slots(element).autofillState |
      (slots(element).association == null ? 0 : FORM_ASSOCIATED_STATE),
  );
}

export function setGranted(element: SNElement, isGranted: boolean): void {
  const state = isGranted ? GRANTED_STATE : 0;
  if (slots(element).grantedState === state) return;
  slots(element).grantedState = state;
  emitState(element);
}

export function setDefined(element: SNElement, isDefined: boolean): void {
  const state = isDefined ? 0 : UNDEFINED_STATE;
  if (slots(element).definedState === state) return;
  slots(element).definedState = state;
  emitState(element);
}

export function associate(element: SNElement): void {
  if (slots(element).association == null) {
    slots(element).association = {
      value: null,
      state: null,
      validity: { flags: new Set(), message: "" },
    };
    emitState(element);
  }
  validated.add(element);
  markValidity();
}

export function revalidate(): void {
  markValidity();
}

export function setDefaultAria(
  element: SNElement,
  defaults: Map<string, string>,
): void {
  const lines = [...defaults].map(
    ([name, value]) => `${name}=${value.replaceAll("\n", " ")}`,
  );
  bridge.keep(OP.setDefaultAria, slots(element).nodeId, lines.join("\n"));
}

export function setAriaElements(
  element: SNElement,
  isDefault: boolean,
  lists: Map<string, Iterable<SNElement>>,
): void {
  const lines: Array<string> = [];
  for (const [name, targets] of lists) {
    const ids: Array<number> = Array.from(
      targets,
      (target) => slots(target).nodeId,
    );
    lines.push(`${name}=${ids.join(" ")}`);
  }
  bridge.keep(
    OP.setAriaElements,
    slots(element).nodeId,
    isDefault ? 1 : 0,
    lines.join("\n"),
  );
}

export function setCustomStates(
  element: SNElement,
  states: Iterable<string>,
): void {
  bridge.keep(OP.setCustomStates, slots(element).nodeId, [...states].join(" "));
}

function setFocusState(element: SNElement, flags: number): void {
  slots(element).focusState = flags;
  emitState(element);
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const COMMENT_NODE = 8;
const DOCUMENT_NODE = 9;
const DOCUMENT_FRAGMENT_NODE = 11;

export type NodeLike = SNChild | string;

export function* nodesOf(node: SNNode): Generator<SNChild> {
  let child = slots(node).first;
  while (child != null) {
    const { next } = slots(child);
    yield child;
    child = next;
  }
}

function elementChildren(node: SNNode): Array<SNElement> {
  return [...nodesOf(node)].filter(
    (child): child is SNElement => child instanceof SNElement,
  );
}

export function textWithBreaks(text: string): Array<SNChild> {
  const nodes: Array<SNChild> = [];
  for (const [index, line] of text.split(/\r\n|\r|\n/).entries()) {
    if (index > 0) nodes.push(createElement("br"));
    if (line !== "") nodes.push(createText(line));
  }
  return nodes;
}

export function textOf(node: SNNode): string {
  if (node instanceof SNText) return node.data;
  if (node instanceof SNComment) return "";
  let text = "";
  for (const child of nodesOf(node))
    if (!(child instanceof SNComment)) text += textOf(child);
  return text;
}

function toNode(item: unknown): SNChild | SNFragment {
  return item instanceof SNNode || item instanceof SNDocument
    ? linked(item)
    : createText(String(item));
}

function emptyIfNull(value: unknown): string {
  return value === null ? "" : String(value);
}

export function convertNodes(
  items: Array<NodeLike>,
  context: string,
): Array<SNChild | SNFragment> | null {
  const nodes = items.map((item) => toNode(item));
  if (nodes.length < 2) return nodes;
  during(context, () => {
    for (const node of nodes)
      if (!(node instanceof SNFragment) && slots(node).parent != null)
        removeNode(node);
  });
  return nodes.some((node) => isPlacedChild(node)) ? null : nodes;
}

function viableSibling(
  node: SNNode,
  nodes: Array<NodeLike>,
  direction: "prev" | "next",
): SNChild | null {
  let current = slots(node)[direction];
  while (current != null && nodes.includes(current))
    current = slots(current)[direction];
  return current;
}

function insertAt(
  parent: SNParent | SNDocument,
  items: Array<SNChild | SNFragment>,
  anchor: SNChild | null,
  context: string,
): void {
  if (parent instanceof SNDocument) {
    insertIntoDocument(parent, items, anchor, context);
    return;
  }
  assertListInsertable(parent, items, context);
  during(context, () => insertNodes(parent, items, anchor));
}

function interfaceOf(node: SNNode | SNDocument): string {
  if (node instanceof SNElement) return "Element";
  if (node instanceof SNFragment) return "DocumentFragment";
  if (node instanceof SNDocument) return "Document";
  if (node instanceof SNDocumentType) return "DocumentType";
  return "CharacterData";
}

function isRootedIn(node: SNNode, owner: SNDocument): boolean {
  let root = rootOf(node);
  while (root instanceof SNShadowRoot) root = rootOf(root.host);
  return root === owner;
}

function containsParent(context: string): DOMException {
  return new DOMException(
    `${context}The new child element contains the parent.`,
    "HierarchyRequestError",
  );
}

function notReference(context: string): DOMException {
  return new DOMException(
    `${context}The node before which the new node is to be inserted is not a child of this node.`,
    "NotFoundError",
  );
}

export function assertInsertable(
  parent: SNParent,
  items: Array<SNChild | SNFragment>,
  context: string,
  assertReference?: () => void,
): void {
  for (const item of items)
    if (
      item instanceof SNDocument
        ? isRootedIn(parent, item)
        : isShadowIncluding(item, parent)
    )
      throw containsParent(context);
  assertReference?.();
  for (const item of items)
    if (!(
      item instanceof SNElement ||
      item instanceof SNCharacterData ||
      item instanceof SNFragment
    ))
      throw new DOMException(
        `${context}Nodes of type '${nodeNameOf(item)}' may not be inserted inside nodes of type '${nodeNameOf(parent)}'.`,
        "HierarchyRequestError",
      );
}

function assertListInsertable(
  parent: SNParent,
  items: Array<SNChild | SNFragment>,
  context: string,
): void {
  assertInsertable(
    parent,
    items.some((item) => item instanceof SNFragment)
      ? items.flatMap((item) =>
          item instanceof SNFragment ? [...nodesOf(item)] : [item],
        )
      : items,
    context,
  );
}

export function insertChecked(
  parent: SNParent,
  items: Array<SNChild | SNFragment>,
  anchor: SNChild | null,
  context: string,
): void {
  assertInsertable(parent, items, context);
  during(context, () => insertNodes(parent, items, anchor));
}

function elementInterface(element: SNElement): string {
  if (slots(element).namespaceURI === SVG_NAMESPACE) return "SVGElement";
  return slots(element).namespaceURI === MATHML_NAMESPACE
    ? "MathMLElement"
    : "HTMLElement";
}

function setting(property: string, owner: string): string {
  return `Failed to set the '${property}' property on '${owner}': `;
}

export function executing(method: string, owner: string): string {
  return `Failed to execute '${method}' on '${owner}': `;
}

export function linked(node: object): SNChild {
  return node as SNChild;
}

function asChild(node: SNNode): SNChild {
  if (
    node instanceof SNElement ||
    node instanceof SNText ||
    node instanceof SNComment
  )
    return node;
  throw new TypeError("a document fragment cannot be a child node");
}

function asParent(node: unknown, method: string): SNParent {
  if (node instanceof SNElement || node instanceof SNFragment) return node;
  throw new DOMException(
    `Failed to execute '${method}' on 'Node': This node type does not support this method.`,
    "HierarchyRequestError",
  );
}

type NodeKind =
  | "element"
  | "text"
  | "comment"
  | "fragment"
  | "doctype"
  | "attribute"
  | "instruction"
  | "cdata";

class NodeSlots {
  parent: SNParent | null = null;
  next: SNChild | null = null;
  prev: SNChild | null = null;
  assignedTo: SNElement | null = null;
  manualSlot: SNElement | null = null;
  first: SNChild | null = null;
  last: SNChild | null = null;
  readonly nodeId: number;
  kind: NodeKind;

  constructor(nodeId: number, kind: NodeKind) {
    this.nodeId = nodeId;
    this.kind = kind;
  }
}

const ORIGIN: Readonly<Point> = Object.freeze({ x: 0, y: 0 });
const NO_CHILDREN: ReadonlyArray<SNChild> = Object.freeze([]);

class ElementSlots extends NodeSlots {
  styleDeclaration: CSSStyleDeclaration | null = null;
  tokenList: DOMTokenList | null = null;
  relations: DOMTokenList | null = null;
  datasetProxy: DOMStringMap | null = null;
  validityObject: ValidityState | null = null;
  contextMenuListeners: readonly [Set<object>, Set<object>] | null = null;
  clickListeners = 0;
  templateFragment: SNFragment | null = null;
  fileList: FileList | null = null;
  readonly tag: string;
  readonly namespaceURI: string | null;
  readonly attributes: AttributeMap;
  scrollPosition: Readonly<Point> = ORIGIN;
  imageWidth = 0;
  imageHeight = 0;
  isImageComplete = true;
  sourceURL = "";
  focusState = 0;
  definedState = 0;
  layerState = 0;
  grantedState = 0;
  autofillState = 0;
  customName: string | null = null;
  registry: object | null | undefined = undefined;
  association: FormAssociation | null = null;
  validityState = 0;
  customValidity = "";
  isValueDirty = false;
  isUserEdited = false;
  hasUserValidity = false;
  dirtyValue = "";
  isCheckedDirty = false;
  checkedness = false;
  isIndeterminate = false;
  selectedCoordinate: Readonly<Point> = ORIGIN;
  selectedState = 0;
  expandedState = 0;
  rootState = 0;
  isSelectednessDirty = false;
  forTokens: DOMTokenList | null = null;
  prefix: string | null = null;
  shadow: SNShadowRoot | null = null;
  slotNodes: ReadonlyArray<SNChild> = NO_CHILDREN;
  manualNodes: ReadonlyArray<SNChild> = NO_CHILDREN;

  constructor(
    owner: SNElement,
    nodeId: number,
    tag: string,
    namespace: string | null,
  ) {
    super(nodeId, "element");
    this.tag = tag;
    this.namespaceURI = namespace;
    this.attributes = new AttributeMap(owner);
  }
}

class CharacterSlots extends NodeSlots {
  characters: string;
  readonly target: string;

  constructor(
    nodeId: number,
    kind: "text" | "comment" | "instruction",
    data: string,
    target = "",
  ) {
    super(nodeId, kind);
    this.characters = data;
    this.target = target;
  }
}

class DoctypeSlots extends NodeSlots {
  readonly name: string;
  readonly publicId: string;
  readonly systemId: string;

  constructor(name: string, publicId: string, systemId: string) {
    super(-1, "doctype");
    this.name = name;
    this.publicId = publicId;
    this.systemId = systemId;
  }
}

class ShadowSlots extends NodeSlots {
  readonly host: SNElement;
  readonly mode: "open" | "closed";
  readonly delegatesFocus: boolean;
  readonly slotAssignment: "named" | "manual";
  readonly clonable: boolean;
  readonly serializable: boolean;
  registry: object | null | undefined = undefined;
  slots = new Set<SNElement>();

  constructor(nodeId: number, host: SNElement, init: ShadowRootInit) {
    super(nodeId, "fragment");
    this.host = host;
    this.mode = init.mode;
    this.delegatesFocus = init.delegatesFocus === true;
    this.slotAssignment = init.slotAssignment === "manual" ? "manual" : "named";
    this.clonable = init.clonable === true;
    this.serializable = init.serializable === true;
  }
}

class DocumentSlots {
  readonly kind = "document";
  contentType = "text/html";
  first: SNChild | null = null;
  last: SNChild | null = null;
  titleText = "";
  visibilityState: "visible" | "hidden" = "visible";
}

const states = new WeakMap<object, NodeSlots | DocumentSlots>();

type SlotsOf<T> = T extends null | undefined
  ? undefined
  : T extends SNElement
    ? ElementSlots
    : T extends SNShadowRoot
      ? ShadowSlots
      : T extends SNCharacterData
        ? CharacterSlots
        : T extends SNDocumentType
          ? DoctypeSlots
          : T extends SNDocument
            ? DocumentSlots
            : NodeSlots;

export function slots<T extends SNNode | SNDocument | null | undefined>(
  node: T,
): SlotsOf<T> {
  return states.get(node as object) as SlotsOf<T>;
}

const NODE_TYPES: Record<NodeKind | "document", number> = {
  element: 1,
  attribute: 2,
  text: 3,
  cdata: 4,
  instruction: 7,
  comment: 8,
  document: 9,
  doctype: 10,
  fragment: 11,
};

function tagNameOf(element: SNElement): string {
  const { tag, prefix, namespaceURI } = slots(element);
  const name = prefix == null ? tag : `${prefix}:${tag}`;
  return namespaceURI === HTML_NAMESPACE &&
    slots(ownerOf(element)).contentType === "text/html"
    ? name.toUpperCase()
    : name;
}

function nodeNameOf(node: SNNode): string {
  switch (kindOf(node)) {
    case "element": {
      return tagNameOf(node as SNElement);
    }
    case "attribute": {
      return String(Reflect.get(node, "name"));
    }
    case "text": {
      return "#text";
    }
    case "cdata": {
      return "#cdata-section";
    }
    case "comment": {
      return "#comment";
    }
    case "instruction": {
      return slots(node as SNCharacterData).target;
    }
    case "doctype": {
      return slots(node as SNDocumentType).name;
    }
    case "document": {
      return "#document";
    }
    default: {
      return "#document-fragment";
    }
  }
}

export function kindOf(node: object): NodeKind | "document" {
  const state = states.get(node);
  if (state == null) throw new TypeError("Illegal invocation");
  return state.kind;
}

const documentParents = new WeakMap<object, SNDocument>();
const frameRoots = new WeakMap<SNDocument, number>();
const frameHosts = new WeakMap<SNDocument, SNElement>();
const hostedFrames = new WeakMap<SNElement, SNDocument>();
const frameWindows = new WeakMap<SNDocument, EventTarget>();

export function setFrameWindow(owner: SNDocument, target: EventTarget): void {
  frameWindows.set(owner, target);
}

export function frameHostOf(owner: SNDocument): SNElement | undefined {
  return frameHosts.get(owner);
}

export function frameRootOf(owner: SNDocument): number | undefined {
  return frameRoots.get(owner);
}

function closeFrame(owner: SNDocument): void {
  frameHosts.delete(owner);
  releaseListening(owner);
  for (const child of documentNodes(owner))
    if (child instanceof SNElement) bridge.emit(OP.remove, slots(child).nodeId);
}

export function attachFrame(host: SNElement, owner: SNDocument | null): void {
  const previous = hostedFrames.get(host);
  if (previous != null && previous !== owner) closeFrame(previous);
  if (owner == null) {
    hostedFrames.delete(host);
    bridge.emit(OP.attachFrame, slots(host).nodeId, NONE);
    return;
  }
  const root = frameRoots.get(owner) ?? bridge.id();
  frameRoots.set(owner, root);
  hostedFrames.set(host, owner);
  frameHosts.set(owner, host);
  emitFrame(host, owner);
  bridge.didRestore(root);
}

function emitFrame(host: SNElement, owner: SNDocument): void {
  const root = frameRoots.get(owner);
  if (root == null) return;
  bridge.emit(OP.attachFrame, slots(host).nodeId, root);
  for (const child of documentNodes(owner))
    if (child instanceof SNElement)
      bridge.emit(OP.insert, root, slots(child).nodeId, NONE);
}
const owners = new WeakMap<object, SNDocument>();
const foreign = { isPresent: false };
const creating: {
  owner: SNDocument | null;
  registry: object | null | undefined;
  fallback: object | null;
} = { owner: null, registry: undefined, fallback: null };
const inertDocuments = new WeakMap<SNDocument, SNDocument>();

export function isDocumentChild(node: SNNode): boolean {
  return documentParents.has(node);
}

export function parentOf(node: SNNode): SNParent | SNDocument | null {
  return slots(node).parent ?? documentParents.get(node) ?? null;
}

const removingHooks = new Set<(node: object, parent: object) => void>();

export function onRemoving(hook: (node: object, parent: object) => void): void {
  removingHooks.add(hook);
}

function removing(node: object, parent: object): void {
  rangesRemoving(node, parent);
  for (const hook of removingHooks) hook(node, parent);
}

export const nodeTree = {
  parent: (node: object): SNParent | SNDocument | null =>
    kindOf(node) === "document" ? null : parentOf(node as SNNode),
  first: (node: object): SNChild | null => states.get(node)?.first ?? null,
  last: (node: object): SNChild | null => states.get(node)?.last ?? null,
  next: (node: object): SNChild | null =>
    kindOf(node) === "document" ? null : slots(node as SNNode).next,
  previous: (node: object): SNChild | null =>
    kindOf(node) === "document" ? null : slots(node as SNNode).prev,
  element: (node: object): SNElement | null => {
    if (kindOf(node) === "document") return null;
    const { parent } = slots(node as SNNode);
    return parent instanceof SNElement ? parent : null;
  },
  owner: (node: object): SNDocument | null =>
    kindOf(node) === "document" ? null : ownerOf(node),
  children: (node: object): Array<SNChild> => [...nodesOf(node as SNNode)],
  type: (node: object): number => NODE_TYPES[kindOf(node)],
};

export function ownerOf(node: object): SNDocument {
  return owners.get(node) ?? roots().document;
}

export function adoptNode(node: SNNode, owner: SNDocument): void {
  if (ownerOf(node) === owner) return;
  const isMain = owner === roots().document;
  if (!isMain) foreign.isPresent = true;
  const visit = (current: SNNode): void => {
    if (isMain) owners.delete(current);
    else owners.set(current, owner);
    if (isMain && current instanceof SNElement && slots(current).tag === "img")
      trackImageLoad(current, slots(current).attributes.get("src") ?? "");
    for (const child of nodesOf(current)) visit(child);
    const content =
      current instanceof SNElement ? templateContent(current) : null;
    if (content != null) adoptNode(content, templateDocumentOf(owner));
    const shadow = current instanceof SNElement ? slots(current).shadow : null;
    if (shadow != null) visit(shadow);
  };
  visit(node);
}

function adoptInto(node: SNNode, owner: SNDocument): void {
  const from = ownerOf(node);
  adoptNode(node, owner);
  const hooks = custom.hooks?.isActive() === true ? custom.hooks : null;
  if (hooks == null || from === owner) return;
  if (node instanceof SNElement) hooks.adopted(node, from, owner);
  if (node instanceof SNElement || node instanceof SNFragment)
    for (const element of shadowIncluding(node))
      hooks.adopted(element, from, owner);
}

export function setOwner(node: object, owner: SNDocument): void {
  if (owner === roots().document) return;
  foreign.isPresent = true;
  owners.set(node, owner);
}

export const exotics: Partial<Record<string, (node: SNNode) => SNNode>> = {};

export abstract class SNNode extends EventTarget {
  constructor(
    create: (node: SNNode) => NodeSlots,
    exotic?: (node: SNNode) => SNNode,
  ) {
    if (typeof create !== "function")
      throw new TypeError("Illegal constructor");
    super();
    const self = exotic?.(this) ?? this;
    const state = create(self);
    states.set(self, state);
    if (state.nodeId >= 0) lifetimes.register(self, state.nodeId);
    return self;
  }

  get nodeType(): number {
    return nodeTree.type(this);
  }

  get nodeName(): string {
    return nodeNameOf(this);
  }

  get baseURI(): string {
    return documentBaseURI(this instanceof SNDocument ? this : ownerOf(this));
  }

  get parentNode(): SNParent | SNDocument | null {
    return nodeTree.parent(this);
  }

  get parentElement(): SNElement | null {
    return nodeTree.element(this);
  }

  get nextSibling(): SNChild | null {
    return nodeTree.next(this);
  }

  get previousSibling(): SNChild | null {
    return nodeTree.previous(this);
  }

  get ownerDocument(): SNDocument | null {
    const kind = kindOf(this);
    if (kind === "document") return null;
    const element: unknown =
      kind === "attribute" ? Reflect.get(this, "ownerElement") : null;
    return ownerOf(element ?? this);
  }

  get isConnected(): boolean {
    const kind = kindOf(this);
    if (kind === "document") return true;
    return kind !== "attribute" && isConnectedAnywhere(this);
  }

  get assignedSlot(): SNElement | null {
    settleSlots();
    const slot = slots(this).assignedTo;
    if (slot == null) return null;
    const root = rootOf(slot);
    return root instanceof SNShadowRoot && root.mode === "open" ? slot : null;
  }

  get textContent(): string | null {
    switch (kindOf(this)) {
      case "document":
      case "doctype": {
        return null;
      }
      case "attribute": {
        return String(Reflect.get(this, "value"));
      }
      case "comment":
      case "instruction": {
        return String(Reflect.get(this, "data"));
      }
      default: {
        return textOf(this);
      }
    }
  }

  set textContent(value: unknown) {
    const kind = kindOf(this);
    if (kind === "document" || kind === "doctype") return;
    const text = value == null ? "" : String(value);
    if (kind === "attribute") {
      Reflect.set(this, "value", text);
      return;
    }
    if (this instanceof SNCharacterData) {
      this.data = text;
      return;
    }
    if (isHTMLScript(this)) {
      setScriptText(this, "textContent", value, text);
      return;
    }
    const parent = asParent(this, "textContent");
    during(setting("textContent", "HTMLScriptElement"), () => {
      replaceAll(parent, text === "" ? [] : [createText(text)]);
    });
  }

  get nodeValue(): string | null {
    if (this instanceof SNCharacterData) return this.data;
    return kindOf(this) === "attribute"
      ? String(Reflect.get(this, "value"))
      : null;
  }

  set nodeValue(value: unknown) {
    const text = value == null ? "" : String(value);
    if (this instanceof SNCharacterData) this.data = text;
    else if (kindOf(this) === "attribute") Reflect.set(this, "value", text);
  }

  get firstChild(): SNChild | null {
    return nodeTree.first(this);
  }

  get lastChild(): SNChild | null {
    return nodeTree.last(this);
  }

  get childNodes(): NodeList {
    return cachedList(this, "childNodes", () =>
      nodeList(() => [...nodesOf(this)], true),
    );
  }

  hasChildNodes(): boolean {
    return nodeTree.first(this) != null;
  }

  getRootNode(options?: { composed?: boolean }): SNNode | SNDocument {
    if (kindOf(this) === "document") return this;
    let root = rootOf(this);
    while (options?.composed === true && root instanceof SNShadowRoot)
      root = rootOf(root.host);
    return root;
  }

  contains(other: SNNode | null): boolean {
    if (other == null) return false;
    if (kindOf(this) === "document")
      return other === this || rootOf(other) === this;
    let current: SNNode | null = other;
    while (current != null) {
      if (current === this) return true;
      current = slots(current).parent;
    }
    return false;
  }

  compareDocumentPosition(other: SNNode): number {
    return comparePosition(this, other);
  }

  isSameNode(other: SNNode | null): boolean {
    return other === this;
  }

  cloneNode(isDeep = false): SNChild | SNFragment | SNDocument {
    return this instanceof SNDocument
      ? cloneDocument(this, isDeep)
      : cloneOf(this, isDeep);
  }

  appendChild<T extends SNChild | SNFragment>(node: T): T {
    if (this instanceof SNDocument) {
      insertIntoDocument(this, [node], null, executing("appendChild", "Node"));
      return node;
    }
    const parent = asParent(this, "appendChild");
    insertChecked(parent, [node], null, executing("appendChild", "Node"));
    return node;
  }

  insertBefore<T extends SNChild | SNFragment>(
    node: T,
    reference: SNChild | null,
  ): T {
    if (this instanceof SNDocument) {
      if (reference != null && parentOf(reference) !== this)
        throw new DOMException(
          "Failed to execute 'insertBefore' on 'Node': The node before which the new node is to be inserted is not a child of this node.",
          "NotFoundError",
        );
      insertIntoDocument(
        this,
        [node],
        reference,
        executing("insertBefore", "Node"),
      );
      return node;
    }
    const parent = asParent(this, "insertBefore");
    const context =
      insertion.context === ""
        ? executing("insertBefore", "Node")
        : insertion.context;
    assertInsertable(parent, [node], context, () => {
      if (reference != null && slots(reference).parent !== parent)
        throw notReference(context);
    });
    during(context, () => insertNodes(parent, [node], reference));
    return node;
  }

  removeChild<T extends SNChild>(node: T): T {
    if (this instanceof SNDocument && parentOf(node) === this) {
      removeFromDocument(this, node, "removeChild");
      return node;
    }
    if (!(this instanceof SNElement || this instanceof SNFragment))
      throw new DOMException(
        "Failed to execute 'removeChild' on 'Node': This node type does not support this method.",
        "NotFoundError",
      );
    if (!Object.is(slots(node).parent, this))
      throw new DOMException(
        "Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node.",
        "NotFoundError",
      );
    during(executing("removeChild", "Node"), () => {
      removeNode(node);
    });
    return node;
  }

  replaceChild<T extends SNChild>(node: SNChild | SNFragment, old: T): T {
    if (this instanceof SNDocument) {
      if (parentOf(old) !== this)
        throw new DOMException(
          "Failed to execute 'replaceChild' on 'Node': The node to be replaced is not a child of this node.",
          "NotFoundError",
        );
      insertIntoDocument(
        this,
        [node],
        old,
        executing("replaceChild", "Node"),
        old,
      );
      return old;
    }
    const parent = asParent(this, "replaceChild");
    const context = executing("replaceChild", "Node");
    assertInsertable(parent, [node], context, () => {
      if (slots(old).parent !== parent)
        throw new DOMException(
          `${context}The node to be replaced is not a child of this node.`,
          "NotFoundError",
        );
    });
    during(context, () => {
      replaceNode(parent, [node], old);
    });
    return old;
  }

  remove(): void {
    if (slots(this).parent != null)
      during(executing("remove", interfaceOf(this)), () => {
        removeNode(asChild(this));
      });
    else {
      const owner = documentParents.get(this);
      if (owner != null) removeFromDocument(owner, this, "remove");
    }
  }

  before(...nodes: Array<NodeLike>): void {
    const parent = parentOf(this);
    if (parent == null) return;
    const context = executing("before", interfaceOf(this));
    const previous = viableSibling(this, nodes, "prev");
    const items = convertNodes(nodes, context);
    if (items == null) return;
    const anchor =
      previous == null
        ? (states.get(parent)?.first ?? null)
        : slots(previous).next;
    insertAt(parent, items, anchor, context);
  }

  after(...nodes: Array<NodeLike>): void {
    const parent = parentOf(this);
    if (parent == null) return;
    const context = executing("after", interfaceOf(this));
    const next = viableSibling(this, nodes, "next");
    const items = convertNodes(nodes, context);
    if (items != null) insertAt(parent, items, next, context);
  }

  replaceWith(...nodes: Array<NodeLike>): void {
    const parent = parentOf(this);
    if (parent == null) return;
    const context = executing("replaceWith", interfaceOf(this));
    const next = viableSibling(this, nodes, "next");
    const items = convertNodes(nodes, context);
    if (items == null) return;
    if (parent instanceof SNDocument) {
      insertIntoDocument(parent, items, this, context, linked(this));
      return;
    }
    if (slots(this).parent !== parent) {
      insertAt(parent, items, next, context);
      return;
    }
    assertListInsertable(parent, items, context);
    during(context, () => {
      replaceNode(parent, items, asChild(this));
    });
  }

  get children(): HTMLCollection {
    return cachedList(this, "children", () =>
      elementCollection(() => childElements(this), true),
    );
  }

  get nextElementSibling(): SNElement | null {
    let current = slots(this).next;
    while (current != null && !(current instanceof SNElement))
      current = slots(current).next;
    return current;
  }

  get previousElementSibling(): SNElement | null {
    let current = slots(this).prev;
    while (current != null && !(current instanceof SNElement))
      current = slots(current).prev;
    return current;
  }

  get firstElementChild(): SNElement | null {
    return elementChildren(this)[0] ?? null;
  }

  get lastElementChild(): SNElement | null {
    return elementChildren(this).at(-1) ?? null;
  }

  get childElementCount(): number {
    return elementChildren(this).length;
  }

  append(...nodes: Array<NodeLike>): void {
    const context = executing("append", interfaceOf(this));
    const items = convertNodes(nodes, context);
    if (items != null) insertAt(asParent(this, "append"), items, null, context);
  }

  prepend(...nodes: Array<NodeLike>): void {
    const context = executing("prepend", interfaceOf(this));
    const items = convertNodes(nodes, context);
    if (items == null) return;
    insertAt(asParent(this, "prepend"), items, slots(this).first, context);
  }

  replaceChildren(...nodes: Array<NodeLike>): void {
    const context = executing("replaceChildren", interfaceOf(this));
    const items = convertNodes(nodes, context);
    if (items == null) return;
    const parent = asParent(this, "replaceChildren");
    assertListInsertable(parent, items, context);
    during(context, () => {
      replaceAll(parent, items);
    });
  }

  querySelector(selector: string): SNElement | null {
    return (
      queryAll(asParent(this, "querySelector"), selector, "querySelector")[0] ??
      null
    );
  }

  querySelectorAll(selector: string): NodeList {
    return nodeList(
      queryAll(
        asParent(this, "querySelectorAll"),
        selector,
        "querySelectorAll",
      ),
    );
  }

  getElementsByTagName(name: string): HTMLCollection {
    const parent = asParent(this, "getElementsByTagName");
    return cachedList(this, `tag:${name}`, () =>
      elementCollection(() => elementsByTag(parent, name), true),
    );
  }

  getElementsByClassName(names: string): HTMLCollection {
    const parent = asParent(this, "getElementsByClassName");
    return cachedList(this, `class:${names}`, () =>
      elementCollection(() => elementsByClass(parent, names), true),
    );
  }

  override [EVENT_PARENT](_event: Event): EventTarget | null {
    if (shadows.count > 0) {
      settleSlots();
      if (slots(this).assignedTo != null) return slots(this).assignedTo;
    }
    return nodeTree.parent(this);
  }
}

export function elementsByTag(root: SNParent, name: string): Array<SNElement> {
  const tag = name.toLowerCase();
  return [...descendants(root)].filter(
    (element) => tag === "*" || slots(element).tag.toLowerCase() === tag,
  );
}

function elementsByClass(root: SNParent, names: string): Array<SNElement> {
  const wanted = names.split(/\s+/).filter((name) => name !== "");
  return [...descendants(root)].filter((element) =>
    wanted.every((name) => classesOf(element).includes(name)),
  );
}

function reflect(
  target: object,
  properties: Record<string, "string" | "boolean" | "url">,
): void {
  for (const [property, kind] of Object.entries(properties)) {
    const attribute = property.toLowerCase();
    Object.defineProperty(target, property, {
      configurable: true,
      get(this: SNElement) {
        const value = slots(this).attributes.get(attribute);
        if (kind === "boolean") return value != null;
        if (kind === "url") return value == null ? "" : resolveURL(value, this);
        return value ?? "";
      },
      set(this: SNElement, value: unknown) {
        const isSet = Boolean(value);
        if (kind === "boolean")
          writeAttribute(this, attribute, isSet ? "" : null);
        else writeAttribute(this, attribute, String(value));
      },
    });
  }
}

const HREF_TAGS = new Set(["a", "area", "base", "link"]);
const URI_REFERENCES = new Set([
  "a",
  "feImage",
  "filter",
  "image",
  "linearGradient",
  "mpath",
  "pattern",
  "radialGradient",
  "script",
  "textPath",
  "use",
]);
const animatedStrings = new WeakMap<
  SNElement,
  Map<string, SVGAnimatedString>
>();

const ANIMATED = Symbol("animated");

export class SVGAnimatedString {
  readonly #element: SNElement;
  readonly #name: string;

  constructor(token?: symbol, element?: SNElement, name?: string) {
    if (token !== ANIMATED || element == null || name == null)
      throw new TypeError(
        "Failed to construct 'SVGAnimatedString': Illegal constructor",
      );
    this.#element = element;
    this.#name = name;
  }

  get baseVal(): string {
    const { attributes } = slots(this.#element);
    if (this.#name !== "href") return attributes.get(this.#name) ?? "";
    return attributes.get("href") ?? attributes.get("xlink:href") ?? "";
  }

  set baseVal(value: string) {
    writeAttribute(this.#element, this.#name, value);
  }

  get animVal(): string {
    return this.baseVal;
  }

  get [Symbol.toStringTag](): string {
    return "SVGAnimatedString";
  }
}

export function animated(element: SNElement, name: string): SVGAnimatedString {
  const map =
    animatedStrings.get(element) ?? new Map<string, SVGAnimatedString>();
  animatedStrings.set(element, map);
  const found = map.get(name) ?? new SVGAnimatedString(ANIMATED, element, name);
  map.set(name, found);
  return found;
}

function urlPart(element: SNElement): URL | null {
  const href =
    slots(element).attributes.get("href") ??
    (slots(element).namespaceURI === SVG_NAMESPACE
      ? slots(element).attributes.get("xlink:href")
      : undefined);
  if (href == null) return null;
  try {
    return new URL(href, element.baseURI);
  } catch {
    return null;
  }
}

const SELECTABLE = new Set(["text", "search", "url", "tel", "password"]);

const CLICK_CONTROLS = new Set(["button", "input", "select", "textarea"]);

const TEXT_ENTRY_TYPES = new Set([...SELECTABLE, "email", "number"]);

const LIST_TYPES = new Set([
  "text",
  "search",
  "url",
  "tel",
  "email",
  "date",
  "month",
  "week",
  "time",
  "datetime-local",
  "number",
  "range",
  "color",
]);

const DATE_TYPES = new Set(["date", "month", "week", "time"]);

const NUMERIC_TYPES = new Set([
  ...DATE_TYPES,
  "datetime-local",
  "number",
  "range",
]);

const DEFAULT_VALUE_TYPES = new Set([
  "hidden",
  "submit",
  "image",
  "reset",
  "button",
  "checkbox",
  "radio",
  "file",
]);

const NOT_TEXT = new Set([
  "checkbox",
  "radio",
  "hidden",
  "button",
  "submit",
  "reset",
  "image",
  "file",
  "color",
  "range",
  "date",
  "datetime-local",
  "month",
  "time",
  "week",
]);

const INPUT_TYPES = new Set([
  ...NOT_TEXT,
  "date",
  "datetime-local",
  "email",
  "month",
  "number",
  "password",
  "search",
  "tel",
  "text",
  "time",
  "url",
  "week",
]);

const FORM_CONTROLS = new Set([
  "button",
  "input",
  "select",
  "textarea",
  "option",
  "optgroup",
  "fieldset",
]);

const suggesting = { id: 0 };

const focus: {
  element: SNElement | null;
  isEdited: boolean;
  isPointer: boolean;
  isRemoving: boolean;
  pseudo: number | null;
  start: SNElement | null;
} = {
  element: null,
  isEdited: false,
  isPointer: false,
  isRemoving: false,
  pseudo: null,
  start: null,
};

const BODY_ID = 1;

export type Animator = {
  animate: (element: SNElement, keyframes: unknown, options: unknown) => object;
  list: (scope: SNElement | null, isSubtree: boolean) => Array<object>;
  now: () => number;
};

const animation: { animator: Animator | null } = { animator: null };

export function setAnimator(animator: Animator): void {
  animation.animator = animator;
}

export function animator(): Animator {
  if (animation.animator == null)
    throw new DOMException(
      "Animations need the DOM to be installed.",
      "NotSupportedError",
    );
  return animation.animator;
}

function selectionOf(
  element: SNElement,
  action: string,
): { start: number; end: number; direction: string } {
  if (!isSelectable(element))
    throw new DOMException(
      `Failed to ${action} 'HTMLInputElement': The input element's type ('${element.type}') does not support selection.`,
      "InvalidStateError",
    );
  return { ...controlSelection(element) };
}

function setFiles(element: SNElement, list: FileList | null): void {
  const label = fileLabel(slots(element).fileList);
  slots(element).fileList = list;
  markValidity();
  const next = fileLabel(list);
  if (next !== label) bridge.keep(OP.setLabel, slots(element).nodeId, next);
}

function adjacentPlace(
  element: SNElement,
  position: string,
  method: string,
): { parent: SNParent; anchor: SNChild | null } | null {
  switch (position.toLowerCase()) {
    case "beforebegin": {
      const { parent } = slots(element);
      return parent == null ? null : { parent, anchor: element };
    }
    case "afterbegin": {
      return { parent: element, anchor: slots(element).first };
    }
    case "beforeend": {
      return { parent: element, anchor: null };
    }
    case "afterend": {
      const { parent, next } = slots(element);
      return parent == null ? null : { parent, anchor: next };
    }
    default: {
      throw new DOMException(
        `${executing(method, "Element")}The value provided ('${position}') is not one of 'beforeBegin', 'afterBegin', 'beforeEnd', or 'afterEnd'.`,
        "SyntaxError",
      );
    }
  }
}

export function templateContent(element: SNElement): SNFragment | undefined {
  const state = slots(element);
  if (state.tag !== "template") return undefined;
  if (state.templateFragment == null) {
    const fragment = createFragment();
    setOwner(fragment, templateDocumentOf(ownerOf(element)));
    state.templateFragment = fragment;
  }
  return state.templateFragment;
}

export function isTextControl(element: SNElement): boolean {
  return (
    slots(element).tag === "textarea" ||
    (slots(element).tag === "input" && !NOT_TEXT.has(element.type))
  );
}

function shownSelection(element: SNElement): {
  start: number;
  end: number;
  direction: string;
} {
  const state = controlSelection(element);
  if (
    focus.element !== element ||
    isControlSelected(documentSelection(ownerOf(element)), element)
  )
    return state;
  return { start: 0, end: 0, direction: "none" };
}

export function isSelectable(element: SNElement): boolean {
  return (
    slots(element).tag === "textarea" ||
    (slots(element).tag === "input" && SELECTABLE.has(element.type))
  );
}

export class SNElement extends SNNode {
  constructor(
    nodeId: number,
    tag: string,
    namespace: string | null = HTML_NAMESPACE,
  ) {
    super(
      (node) => new ElementSlots(node as SNElement, nodeId, tag, namespace),
      namespace === HTML_NAMESPACE ? exotics[tag] : undefined,
    );
  }

  get attributes(): NamedNodeMap {
    return slots(this).attributes.facadeMap;
  }

  get namespaceURI(): string | null {
    return slots(this).namespaceURI;
  }

  override [LISTENER_CHANGED](
    type: string,
    callback: object,
    isCapture: boolean,
    isAdded: boolean,
  ): void {
    const isClick = MOUSE_BUTTON_EVENTS.has(type);
    if (!isClick && type !== "contextmenu") return;
    const state = slots(this);
    const before = listenerState(this);
    if (isClick) state.clickListeners += isAdded ? 1 : -1;
    else if (isAdded)
      (state.contextMenuListeners ??= [new Set(), new Set()])[
        isCapture ? 1 : 0
      ].add(callback);
    else state.contextMenuListeners?.[isCapture ? 1 : 0].delete(callback);
    if (before !== listenerState(this)) emitState(this);
  }

  get tagName(): string {
    return tagNameOf(this);
  }

  get prefix(): string | null {
    return slots(this).prefix;
  }

  get localName(): string {
    return slots(this).tag;
  }

  get id(): string {
    return slots(this).attributes.get("id") ?? "";
  }

  set id(value: unknown) {
    writeAttribute(this, "id", String(value));
  }

  get className(): string | SVGAnimatedString {
    if (slots(this).namespaceURI === SVG_NAMESPACE)
      return animated(this, "class");
    return slots(this).attributes.get("class") ?? "";
  }

  set className(value: unknown) {
    if (slots(this).namespaceURI !== SVG_NAMESPACE)
      writeAttribute(this, "class", String(value));
  }

  get classList(): DOMTokenList {
    const state = slots(this);
    state.tokenList ??= tokenList(this, "class");
    return state.tokenList;
  }

  get relList(): DOMTokenList | undefined {
    const state = slots(this);
    if (state.relations != null) return state.relations;
    const supported =
      slots(this).tag === "link"
        ? LINK_RELATIONS
        : ["a", "area", "form"].includes(slots(this).tag)
          ? HYPERLINK_RELATIONS
          : null;
    if (supported == null) return undefined;
    state.relations = tokenList(this, "rel", supported);
    return state.relations;
  }

  get style(): CSSStyleDeclaration {
    const state = slots(this);
    state.styleDeclaration ??= inlineStyle(this);
    return state.styleDeclaration;
  }

  set style(value: unknown) {
    writeAttribute(this, "style", String(value));
  }

  get dataset(): DOMStringMap {
    const state = slots(this);
    state.datasetProxy ??= createStringMap(this);
    return state.datasetProxy;
  }

  get innerText(): string {
    return renderedText(this);
  }

  set innerText(value: unknown) {
    if (isHTMLScript(this)) {
      const text = trustedString(
        "TrustedScript",
        value,
        emptyIfNull(value),
        "HTMLScriptElement innerText",
        setting("innerText", "HTMLScriptElement"),
      );
      scriptTexts.set(this, text);
      during(setting("innerText", "HTMLScriptElement"), () => {
        replaceAll(this, textWithBreaks(text));
      });
      return;
    }
    during(setting("innerText", "HTMLScriptElement"), () => {
      replaceAll(this, textWithBreaks(emptyIfNull(value)));
    });
  }

  get content(): SNFragment | undefined {
    return templateContent(this);
  }

  get innerHTML(): string {
    return childrenHTML(templateContent(this) ?? this);
  }

  set innerHTML(value: unknown) {
    const context = setting("innerHTML", "Element");
    const markup = trustedString(
      "TrustedHTML",
      value,
      emptyIfNull(value),
      "Element innerHTML",
      context,
    );
    const fragment = markupFragment(this, this, markup, context);
    during(context, () => {
      replaceAll(templateContent(this) ?? this, [fragment]);
    });
  }

  getHTML(options?: HTMLOptions): string {
    return `${shadowHTML(this, options)}${childrenHTML(templateContent(this) ?? this, options)}`;
  }

  setHTMLUnsafe(value: unknown): void {
    replaceAll(templateContent(this) ?? this, [
      parseHTML(this, String(value), "body", true),
    ]);
  }

  get shadowRoot(): SNShadowRoot | null {
    return slots(this).shadow?.mode === "open" ? slots(this).shadow : null;
  }

  attachShadow(init: ShadowRootInit): SNShadowRoot {
    return attachShadow(
      this,
      init,
      registryOption(
        init.customElementRegistry,
        executing("attachShadow", "Element"),
        "ShadowRootInit",
      ),
    );
  }

  assignedNodes(options?: { flatten?: boolean }): Array<SNChild> {
    settleSlots();
    return options?.flatten === true
      ? flattened(this)
      : rootOf(this) instanceof SNShadowRoot
        ? [...slots(this).slotNodes]
        : [];
  }

  assignedElements(options?: { flatten?: boolean }): Array<SNElement> {
    return this.assignedNodes(options).filter(
      (node): node is SNElement => node instanceof SNElement,
    );
  }

  assign(...nodes: Array<SNChild>): void {
    for (const node of slots(this).manualNodes) slots(node).manualSlot = null;
    const unique = [...new Set(nodes)];
    for (const node of unique) {
      const previous = slots(node).manualSlot;
      if (previous != null && previous !== this)
        slots(previous).manualNodes = slots(previous).manualNodes.filter(
          (other) => other !== node,
        );
      slots(node).manualSlot = this;
    }
    slots(this).manualNodes = unique;
    const root = rootOf(this);
    if (root instanceof SNShadowRoot) markSlots(root);
    for (const node of unique) {
      const host = slots(node).parent;
      const shadow = host instanceof SNElement ? slots(host).shadow : null;
      if (shadow != null) markSlots(shadow);
    }
  }

  get outerHTML(): string {
    return serialize(this);
  }

  set outerHTML(value: unknown) {
    const failure = setting("outerHTML", "Element");
    const markup = trustedString(
      "TrustedHTML",
      value,
      emptyIfNull(value),
      "Element outerHTML",
      failure,
    );
    if (nodeTree.parent(this) instanceof SNDocument)
      throw new DOMException(
        `${failure}This element's parent is a Document, which may not be modified.`,
        "NoModificationAllowedError",
      );
    const { parent } = slots(this);
    if (parent == null) return;
    const fragment = markupFragment(
      this,
      parent instanceof SNElement ? parent : null,
      markup,
      failure,
    );
    during(failure, () => {
      replaceNode(parent, [fragment], this);
    });
  }

  insertAdjacentHTML(position: string, value: unknown): void {
    const markup = trustedString(
      "TrustedHTML",
      value,
      String(value),
      "Element insertAdjacentHTML",
      executing("insertAdjacentHTML", "Element"),
    );
    const place = adjacentPlace(this, position, "insertAdjacentHTML");
    if (place == null)
      throw new DOMException(
        `${executing("insertAdjacentHTML", "Element")}The element has no parent.`,
        "NoModificationAllowedError",
      );
    const { parent, anchor } = place;
    insertNode(
      parent,
      markupFragment(
        this,
        parent instanceof SNElement ? parent : null,
        markup,
        executing("insertAdjacentHTML", "Element"),
      ),
      anchor,
    );
  }

  insertAdjacentElement(position: string, element: unknown): SNElement | null {
    const context = executing("insertAdjacentElement", "Element");
    if (!(element instanceof SNElement))
      throw new TypeError(`${context}parameter 2 is not of type 'Element'.`);
    const place = adjacentPlace(this, position, "insertAdjacentElement");
    if (place == null) return null;
    insertChecked(place.parent, [element], place.anchor, context);
    return element;
  }

  insertAdjacentText(position: string, data: unknown): void {
    const place = adjacentPlace(this, position, "insertAdjacentText");
    if (place != null)
      during(executing("insertAdjacentText", "Element"), () => {
        insertNode(place.parent, createText(String(data)), place.anchor);
      });
  }

  getAttribute(name: string): string | null {
    return readAttribute(this, name);
  }

  setAttribute(name: string, value: unknown): void {
    const key = attributeName(this, name);
    writeAttribute(
      this,
      key,
      trustedAttribute(this, key, value, executing("setAttribute", "Element")),
    );
  }

  removeAttribute(name: string): void {
    writeAttribute(this, attributeName(this, name), null);
  }

  hasAttribute(name: string): boolean {
    return hasAttributeOn(this, name);
  }

  hasAttributes(): boolean {
    return slots(this).attributes.size > 0;
  }

  getAttributeNames(): Array<string> {
    return [...slots(this).attributes.keys()];
  }

  toggleAttribute(name: string, isForced?: boolean): boolean {
    const isHas = hasAttributeOn(this, name);
    if (isHas && isForced !== true) {
      invokeOn(this, "removeAttribute", name);
      return false;
    }
    if (!isHas && isForced !== false) invokeOn(this, "setAttribute", name, "");
    return true;
  }

  matches(selector: string): boolean {
    return doesMatch(this, selector, "matches");
  }

  closest(selector: string): SNElement | null {
    doesMatch(this, selector, "closest");
    return closest(this, (element) =>
      doesMatch(element, selector, "closest", "Element", this),
    );
  }

  get src(): string {
    return sourceOf(this);
  }

  get naturalWidth(): number {
    return slots(this).imageWidth;
  }

  get naturalHeight(): number {
    return slots(this).imageHeight;
  }

  get complete(): boolean {
    return slots(this).isImageComplete;
  }

  get currentSrc(): string {
    return slots(this).sourceURL;
  }

  set src(next: unknown) {
    writeAttribute(
      this,
      "src",
      trustedAttribute(this, "src", next, setting("src", "HTMLScriptElement")),
    );
  }

  get href(): string | SVGAnimatedString | undefined {
    if (slots(this).namespaceURI === SVG_NAMESPACE)
      return URI_REFERENCES.has(slots(this).tag)
        ? animated(this, "href")
        : undefined;
    if (
      slots(this).namespaceURI !== HTML_NAMESPACE ||
      !HREF_TAGS.has(slots(this).tag)
    )
      return undefined;
    return urlPart(this)?.href ?? slots(this).attributes.get("href") ?? "";
  }

  set href(value: unknown) {
    if (slots(this).namespaceURI !== SVG_NAMESPACE)
      writeAttribute(this, "href", String(value));
  }

  get origin(): string {
    return urlPart(this)?.origin ?? "";
  }

  get protocol(): string {
    return urlPart(this)?.protocol ?? ":";
  }

  get host(): string {
    return urlPart(this)?.host ?? "";
  }

  get hostname(): string {
    return urlPart(this)?.hostname ?? "";
  }

  get port(): string {
    return urlPart(this)?.port ?? "";
  }

  get pathname(): string {
    return urlPart(this)?.pathname ?? "";
  }

  get search(): string {
    return urlPart(this)?.search ?? "";
  }

  get hash(): string {
    return urlPart(this)?.hash ?? "";
  }

  get action(): string {
    const action = slots(this).attributes.get("action");
    return action == null || action === ""
      ? ownerOf(this).URL
      : resolveURL(action, this);
  }

  set action(value: unknown) {
    writeAttribute(this, "action", String(value));
  }

  get method(): string {
    return formMethod(slots(this).attributes.get("method") ?? "get");
  }

  set method(value: unknown) {
    writeAttribute(this, "method", String(value));
  }

  get enctype(): string {
    return formEnctype(slots(this).attributes.get("enctype") ?? "");
  }

  get formAction(): string {
    const action = slots(this).attributes.get("formaction");
    return action == null || action === ""
      ? ownerOf(this).URL
      : resolveURL(action, this);
  }

  set formAction(value: unknown) {
    writeAttribute(this, "formaction", String(value));
  }

  get formMethod(): string {
    const method = slots(this).attributes.get("formmethod");
    return method == null ? "" : formMethod(method);
  }

  get formEnctype(): string {
    const type = slots(this).attributes.get("formenctype");
    return type == null ? "" : formEnctype(type);
  }

  get elements(): HTMLFormControlsCollection | HTMLCollection {
    return cachedList(this, "elements", () =>
      slots(this).tag === "form"
        ? controlsCollection(() => listedControls(this))
        : elementCollection(() =>
            [...descendants(this)].filter(
              (element) => isListed(element) && !isImageButton(element),
            ),
          ),
    );
  }

  get length(): number {
    if (slots(this).tag === "select") return optionsOf(this).length;
    return listedControls(this).length;
  }

  set length(next: number) {
    if (slots(this).tag === "select") setOptionCount(this, next);
  }

  submit(): void {
    if (!canSubmit(this)) return;
    commitAutofill();
    formSubmitted(this, null);
  }

  requestSubmit(submitter: SNElement | null = null): void {
    checkSubmitter(
      this,
      submitter,
      "Failed to execute 'requestSubmit' on 'HTMLFormElement':",
    );
    during(executing("requestSubmit", "HTMLFormElement"), () => {
      submit(this, submitter);
    });
  }

  reset(): void {
    reset(this);
  }

  checkValidity(): boolean {
    return slots(this).tag === "form"
      ? invalidControls(this).length === 0
      : checkControl(this) === "valid";
  }

  reportValidity(): boolean {
    if (slots(this).tag === "form") return isValidAfterReport(this);
    const result = checkControl(this);
    if (result === "unhandled") reveal(this);
    return result === "valid";
  }

  setCustomValidity(message: unknown): void {
    slots(this).customValidity = String(message);
    markValidity();
  }

  get validity(): ValidityState {
    const state = slots(this);
    state.validityObject ??= new ValidityState(() => validityOf(this));
    return state.validityObject;
  }

  get validationMessage(): string {
    return willValidate(this) ? validityOf(this).message : "";
  }

  get willValidate(): boolean {
    return willValidate(this);
  }

  get htmlFor(): string | DOMTokenList {
    const state = slots(this);
    if (state.tag !== "output") return state.attributes.get("for") ?? "";
    state.forTokens ??= tokenList(this, "for");
    return state.forTokens;
  }

  set htmlFor(value: unknown) {
    writeAttribute(this, "for", String(value));
  }

  get list(): SNElement | null {
    const id = slots(this).attributes.get("list");
    if (id == null || !LIST_TYPES.has(this.type)) return null;
    const found = byId(id);
    return slots(found)?.tag === "datalist" ? found : null;
  }

  get control(): SNElement | null {
    return slots(this).tag === "label" ? labeledControl(this) : null;
  }

  get labels(): NodeList | null {
    if (slots(this).tag === "input" && this.type === "hidden") return null;
    return cachedList(this, "labels", () => nodeList(() => labelsOf(this)));
  }

  get type(): string {
    const type = slots(this).attributes.get("type") ?? "";
    switch (slots(this).tag) {
      case "input": {
        const lower = type.toLowerCase();
        return INPUT_TYPES.has(lower) ? lower : "text";
      }
      case "button": {
        const lower = type.toLowerCase();
        if (["reset", "button", "submit"].includes(lower)) return lower;
        const { attributes } = slots(this);
        return attributes.has("command") || attributes.has("commandfor")
          ? "button"
          : "submit";
      }
      case "select": {
        return slots(this).attributes.has("multiple")
          ? "select-multiple"
          : "select-one";
      }
      case "fieldset":
      case "output":
      case "textarea": {
        return slots(this).tag;
      }
      default: {
        return type;
      }
    }
  }

  set type(value: unknown) {
    writeAttribute(this, "type", String(value));
  }

  get value(): string {
    if (slots(this).tag === "select")
      return selectedOptionsOf(this)[0]?.value ?? "";
    if (slots(this).tag === "option" && !slots(this).attributes.has("value"))
      return this.text;
    if (slots(this).tag === "textarea")
      return rawValueOf(this).replaceAll(/\r\n?/g, "\n");
    if (slots(this).tag === "output") return textOf(this);
    const value = slots(this).attributes.get("value");
    if (slots(this).tag !== "input") return value ?? "";
    if (this.type === "file") {
      const first = slots(this).fileList?.[0];
      return first == null ? "" : `C:\\fakepath\\${first.name}`;
    }
    if (value == null && (this.type === "checkbox" || this.type === "radio"))
      return "on";
    return sanitizeValue(this.type, rawValueOf(this), slots(this).attributes);
  }

  set value(next: unknown) {
    const isNullEmpty =
      slots(this).tag === "input" || slots(this).tag === "textarea";
    const text = isNullEmpty ? emptyIfNull(next) : String(next);
    if (slots(this).tag === "select") {
      selectByValue(this, text);
      return;
    }
    if (slots(this).tag === "input" && this.type === "file") {
      if (text !== "")
        throw new DOMException(
          "Failed to set the 'value' property on 'HTMLInputElement': This input element accepts a filename, which may only be programmatically set to the empty string.",
          "InvalidStateError",
        );
      setFiles(this, null);
      return;
    }
    if (slots(this).tag === "output") {
      if (!slots(this).isValueDirty) slots(this).dirtyValue = textOf(this);
      slots(this).isValueDirty = true;
      this.textContent = text;
      return;
    }
    if (!hasLiveValue(this)) {
      writeAttribute(this, "value", text);
      return;
    }
    const previous = this.value;
    slots(this).isUserEdited = false;
    setLiveValue(
      this,
      slots(this).tag === "input"
        ? sanitizeValue(this.type, text, slots(this).attributes)
        : text,
    );
    if (isSelectable(this) && this.value !== previous) moveCaretToEnd(this);
  }

  get defaultValue(): string {
    if (slots(this).tag === "output" && slots(this).isValueDirty)
      return slots(this).dirtyValue;
    if (slots(this).tag === "textarea" || slots(this).tag === "output")
      return textOf(this);
    return slots(this).attributes.get("value") ?? "";
  }

  set defaultValue(next: unknown) {
    const text = String(next);
    if (slots(this).tag === "output" && slots(this).isValueDirty)
      slots(this).dirtyValue = text;
    else if (slots(this).tag === "textarea" || slots(this).tag === "output")
      this.textContent = text;
    else writeAttribute(this, "value", text);
  }

  get valueAsNumber(): number {
    return slots(this).tag === "input"
      ? valueAsNumber(this.type, this.value)
      : NaN;
  }

  set valueAsNumber(next: number) {
    const number = next;
    if (number === Infinity || number === -Infinity)
      throw new TypeError(
        "Failed to set the 'valueAsNumber' property on 'HTMLInputElement': The value provided is infinite.",
      );
    if (slots(this).tag !== "input" || !NUMERIC_TYPES.has(this.type))
      throw new DOMException(
        "Failed to set the 'valueAsNumber' property on 'HTMLInputElement': This input element does not support Number values.",
        "InvalidStateError",
      );
    this.value = numericText(this.type, number);
  }

  set valueAsDate(next: unknown) {
    const failure =
      "Failed to set the 'valueAsDate' property on 'HTMLInputElement':";
    if (typeof next !== "object")
      throw new TypeError(`${failure} Failed to convert value to 'object'.`);
    if (next != null && !(next instanceof Date))
      throw new TypeError(`${failure} The provided value is not a Date.`);
    if (slots(this).tag !== "input" || !DATE_TYPES.has(this.type))
      throw new DOMException(
        `${failure} This input element does not support Date values.`,
        "InvalidStateError",
      );
    const time = next == null ? null : dateTemporal(this.type, next.getTime());
    this.value = time == null ? "" : serializeTemporal(this.type, time);
  }

  showPicker(): void {
    const failure = "Failed to execute 'showPicker' on 'HTMLInputElement':";
    if (!isMutable(this))
      throw new DOMException(
        `${failure} HTMLInputElement::showPicker() cannot be used on immutable controls.`,
        "InvalidStateError",
      );
    if (!userActivation.isActive)
      throw new DOMException(
        `${failure} HTMLInputElement::showPicker() requires user activation.`,
        "NotAllowedError",
      );
    showNativePicker(this);
    consumeActivation();
  }

  stepUp(count = 1): void {
    stepInput(this, count, "stepUp");
  }

  stepDown(count = 1): void {
    stepInput(this, -count, "stepDown");
  }

  get valueAsDate(): Date | null {
    if (slots(this).tag !== "input" || !DATE_TYPES.has(this.type)) return null;
    const time = this.valueAsNumber;
    if (Number.isNaN(time)) return null;
    if (this.type !== "month") return new Date(time);
    const date = new Date(0);
    date.setUTCFullYear(
      1970 + Math.floor(time / 12),
      ((time % 12) + 12) % 12,
      1,
    );
    return date;
  }

  get options(): HTMLCollection {
    return cachedList(this, "options", () =>
      slots(this).tag === "select"
        ? optionsCollection(this, () => optionsOf(this))
        : elementCollection(() =>
            [...descendants(this)].filter(
              (element) => slots(element).tag === "option",
            ),
          ),
    );
  }

  get selectedOptions(): HTMLCollection {
    return cachedList(this, "selectedOptions", () =>
      elementCollection(() => selectedOptionsOf(this)),
    );
  }

  get selectedIndex(): number {
    if (slots(this).tag !== "select") return -1;
    const [selected] = selectedOptionsOf(this);
    return selected == null ? -1 : optionsOf(this).indexOf(selected);
  }

  set selectedIndex(index: number) {
    if (slots(this).tag !== "select") return;
    for (const [position, option] of optionsOf(this).entries()) {
      const isMatch = position === index;
      if (isMatch) slots(option).isSelectednessDirty = true;
      setSelectedness(option, isMatch);
    }
  }

  get selected(): boolean {
    return slots(this).selectedState !== 0;
  }

  set selected(next: unknown) {
    const isSelected = Boolean(next);
    const select = ownerSelect(this);
    const wasSelected = this.selected;
    slots(this).isSelectednessDirty = true;
    setSelectedness(this, isSelected);
    if (select == null || slots(select).attributes.has("multiple")) return;
    if (isSelected) deselectOthers(select, this);
    else if (wasSelected && displaySize(select) === 1) askForReset(select);
  }

  get text(): string {
    const text = textOf(this);
    return slots(this).tag === "option"
      ? text.replaceAll(/[\t\n\f\r ]+/g, " ").trim()
      : text;
  }

  set text(next: unknown) {
    this.textContent = String(next);
  }

  get label(): string {
    const label = slots(this).attributes.get("label");
    if (slots(this).tag === "option") return label ?? this.text;
    return label ?? "";
  }

  set label(next: unknown) {
    writeAttribute(this, "label", String(next));
  }

  get checked(): boolean {
    return slots(this).checkedness;
  }

  set checked(next: unknown) {
    slots(this).isCheckedDirty = true;
    setCheckedness(this, Boolean(next));
  }

  get defaultChecked(): boolean {
    return slots(this).attributes.has("checked");
  }

  get indeterminate(): boolean {
    return slots(this).isIndeterminate;
  }

  set indeterminate(next: unknown) {
    slots(this).isIndeterminate = Boolean(next);
    validation.isStale = true;
  }

  get textLength(): number {
    return this.value.length;
  }

  set defaultChecked(next: boolean) {
    writeAttribute(this, "checked", next ? "" : null);
  }

  get disabled(): boolean {
    return hasDisabledFlag(this);
  }

  set disabled(next: boolean) {
    writeAttribute(this, "disabled", next ? "" : null);
  }

  get form(): SNElement | null {
    return formOwner(this);
  }

  get files(): FileList | null {
    if (slots(this).tag !== "input" || this.type !== "file") return null;
    slots(this).fileList ??= new FileList();
    return slots(this).fileList;
  }

  set files(list: FileList | null) {
    if (
      slots(this).tag !== "input" ||
      this.type !== "file" ||
      !(list instanceof FileList)
    )
      return;
    setFiles(this, list);
  }

  get selectionStart(): number | null {
    return isSelectable(this) ? shownSelection(this).start : null;
  }

  set selectionStart(value: number | null) {
    const { end, direction } = selectionOf(
      this,
      "set the 'selectionStart' property on",
    );
    const start = Number(value) >>> 0;
    this.setSelectionRange(start, Math.max(start, end), direction);
  }

  get selectionEnd(): number | null {
    return isSelectable(this) ? shownSelection(this).end : null;
  }

  set selectionEnd(value: number | null) {
    const { start, direction } = selectionOf(
      this,
      "set the 'selectionEnd' property on",
    );
    this.setSelectionRange(start, Number(value) >>> 0, direction);
  }

  get selectionDirection(): string | null {
    if (!isSelectable(this)) return null;
    if (
      profile() === "ios" &&
      slots(this).tag === "input" &&
      !isSelectionPlaced(this)
    )
      return documentSelection(ownerOf(this)).direction;
    return reportedDirection(shownSelection(this).direction, this);
  }

  set selectionDirection(value: string | null) {
    const { start, end } = selectionOf(
      this,
      "set the 'selectionDirection' property on",
    );
    this.setSelectionRange(start, end, String(value));
  }

  setSelectionRange(start: number, end: number, direction = "none"): void {
    selectionOf(this, "execute 'setSelectionRange' on");
    selectControl(this, start >>> 0, end >>> 0, direction);
  }

  setRangeText(
    replacement: string,
    from?: number,
    to?: number,
    mode = "preserve",
  ): void {
    const current = selectionOf(this, "execute 'setRangeText' on");
    const start = from == null ? current.start : from >>> 0;
    const end = to == null ? current.end : to >>> 0;
    if (start > end)
      throw new DOMException(
        `Failed to execute 'setRangeText' on '${slots(this).tag === "textarea" ? "HTMLTextAreaElement" : "HTMLInputElement"}': The provided start value (${start}) is larger than the provided end value (${end}).`,
        "IndexSizeError",
      );
    const value = this.value;
    const head = Math.min(start, value.length);
    const tail = Math.min(end, value.length);
    const text = replacement;
    this.value = value.slice(0, head) + text + value.slice(tail);
    const delta = text.length - (tail - head);
    const newEnd = head + text.length;
    let [selectStart, selectEnd] = [current.start, current.end];
    switch (mode) {
      case "select": {
        [selectStart, selectEnd] = [head, newEnd];
        break;
      }
      case "start": {
        [selectStart, selectEnd] = [head, head];
        break;
      }
      case "end": {
        [selectStart, selectEnd] = [newEnd, newEnd];
        break;
      }
      default: {
        if (selectStart > tail) selectStart += delta;
        else if (selectStart > head) selectStart = head;
        if (selectEnd > tail) selectEnd += delta;
        else if (selectEnd > head) selectEnd = newEnd;
      }
    }
    selectControl(this, selectStart, selectEnd, current.direction, {
      isForced: true,
    });
  }

  select(): void {
    const wasFocused = focus.element === this;
    this.focus();
    if (!isSelectable(this)) return;
    const { start, end } = controlSelection(this);
    if (!wasFocused && start === 0 && end === this.value.length)
      queueSelectionChange(this);
    selectControl(this, 0, this.value.length, "none");
  }

  get tabIndex(): number {
    const raw = slots(this).attributes.get("tabindex")?.trim() ?? "";
    const value = raw === "" ? NaN : Number(raw);
    if (Number.isSafeInteger(value)) return value;
    return isFocusable(this) && !isEditingHost(this) ? 0 : -1;
  }

  set tabIndex(value: unknown) {
    writeAttribute(this, "tabindex", String(int32(value)));
  }

  get currentCSSZoom(): number {
    return cssZoom(this);
  }

  getBoundingClientRect(): DOMRect {
    bridge.flush();
    layoutRead();
    const [x = 0, y = 0, width = 0, height = 0] =
      nativeHost()?.rect?.(slots(this).nodeId) ?? [];
    const [left, top] = frameViewport(ownerOf(this));
    return new DOMRect(x - left, y - top, width, height);
  }

  getClientRects(): DOMRectList {
    if (!isConnectedAnywhere(this)) return rectList([]);
    const { nodeId } = slots(this);
    const [values = []] =
      textQuery<Array<Array<number>>>({
        op: "rects",
        boxes: true,
        parts: [[nodeId]],
      }) ?? [];
    const rects: Array<DOMRect> = [];
    const [left, top] = frameViewport(ownerOf(this));
    for (let index = 0; index + 3 < values.length; index += 4)
      rects.push(
        new DOMRect(
          (values[index] ?? 0) - left,
          (values[index + 1] ?? 0) - top,
          values[index + 2],
          values[index + 3],
        ),
      );
    if (rects.length > 0) return rectList(rects);
    const rect = nativeHost()?.rect?.(nodeId);
    return rectList(
      rect == null
        ? []
        : [invokeOn(this, "getBoundingClientRect") as DOMRectReadOnly],
    );
  }

  get offsetWidth(): number {
    return Math.round(offsetOf(this)?.[3] ?? 0);
  }

  get offsetHeight(): number {
    return Math.round(offsetOf(this)?.[4] ?? 0);
  }

  get offsetLeft(): number {
    return Math.round(offsetOf(this)?.[1] ?? 0);
  }

  get offsetTop(): number {
    return Math.round(offsetOf(this)?.[2] ?? 0);
  }

  get offsetParent(): SNElement | null {
    const id = offsetOf(this)?.[0] ?? -1;
    return id < 0 ? null : (elementById(id) ?? null);
  }

  get clientWidth(): number {
    return Math.round(clientSize(this)[0]);
  }

  get clientHeight(): number {
    return Math.round(clientSize(this)[1]);
  }

  get scrollWidth(): number {
    return Math.max(
      this.clientWidth,
      zoomedInt(scrollSize(this)[0] / cssZoom(this), this === roots().html),
    );
  }

  get scrollHeight(): number {
    return Math.max(
      this.clientHeight,
      zoomedInt(scrollSize(this)[1] / cssZoom(this), this === roots().html),
    );
  }

  get scrollTop(): number {
    return scrollPositionOf(this).y / cssZoom(this);
  }

  set scrollTop(y: number) {
    const scroller = scrolledBy(this);
    if (scroller == null) return;
    scrollWith(
      scroller,
      { x: slots(scroller).scrollPosition.x, y: y * cssZoom(this) },
      { kind: "end", x: false, y: true },
    );
  }

  get scrollLeft(): number {
    return scrollPositionOf(this).x / cssZoom(this);
  }

  set scrollLeft(x: number) {
    const scroller = scrolledBy(this);
    if (scroller == null) return;
    scrollWith(
      scroller,
      { x: x * cssZoom(this), y: slots(scroller).scrollPosition.y },
      { kind: "end", x: true, y: false },
    );
  }

  scrollTo(
    x: number | { left?: number; top?: number; behavior?: string } = {},
    y = 0,
  ): void {
    const scroller = scrolledBy(this);
    if (scroller == null) return;
    const zoom = cssZoom(this);
    if (typeof x === "number") {
      scrollWith(
        scroller,
        { x: x * zoom, y: y * zoom },
        { kind: "end", x: true, y: true },
      );
      return;
    }
    scrollWith(
      scroller,
      {
        x: x.left == null ? slots(scroller).scrollPosition.x : x.left * zoom,
        y: x.top == null ? slots(scroller).scrollPosition.y : x.top * zoom,
      },
      { kind: "end", x: x.left != null, y: x.top != null },
      x.behavior,
    );
  }

  scroll(
    x: number | { left?: number; top?: number; behavior?: string } = {},
    y = 0,
  ): void {
    this.scrollTo(x, y);
  }

  scrollBy(
    x: number | { left?: number; top?: number; behavior?: string } = {},
    y = 0,
  ): void {
    const delta = typeof x === "number" ? { left: x, top: y } : x;
    const scroller = scrolledBy(this);
    if (scroller == null) return;
    const zoom = cssZoom(this);
    const dx = (delta.left ?? 0) * zoom;
    const dy = (delta.top ?? 0) * zoom;
    const { x: left, y: top } = slots(scroller).scrollPosition;
    scrollWith(
      scroller,
      { x: left + dx, y: top + dy },
      { kind: "displacement", dx, dy },
      typeof x === "number" ? undefined : x.behavior,
    );
  }

  scrollIntoView(
    options:
      | boolean
      | {
          block?: ScrollAlignment;
          inline?: ScrollAlignment;
          behavior?: string;
        } = true,
  ): void {
    const {
      block = "start",
      inline = "nearest",
      behavior,
    } = typeof options === "boolean"
      ? { block: options ? "start" : "end" }
      : options;
    revealIn(this, block, inline, null, behavior);
  }

  focus({ preventScroll = false }: { preventScroll?: boolean } = {}): void {
    const isDelegating = slots(this).shadow?.delegatesFocus === true;
    if (
      isDelegating &&
      focus.element != null &&
      isShadowIncluding(this, focus.element)
    )
      return;
    const target = isDelegating ? focusDelegate(this) : this;
    if (target == null || focus.element === target) return;
    during(executing("focus", elementInterface(this)), () => {
      focusElement(target, false);
    });
    if (!preventScroll && focus.element === target) scrollToFocus(target);
  }

  blur(): void {
    if (focus.element === this)
      during(executing("blur", elementInterface(this)), () => {
        focusElement(null, false);
      });
  }

  click(): void {
    during(executing("click", "HTMLElement"), () => {
      click(this, false);
    });
  }

  animate(keyframes: unknown, options?: unknown): object {
    return animator().animate(this, keyframes, options);
  }

  getAnimations(options?: { subtree?: boolean }): Array<object> {
    return animator().list(this, options?.subtree === true);
  }
}

reflect(SNElement.prototype, {
  title: "string",
  slot: "string",
  lang: "string",
  dir: "string",
  name: "string",
  alt: "string",
  placeholder: "string",
  target: "string",
  formTarget: "string",
  rel: "string",
  download: "string",
  min: "string",
  max: "string",
  step: "string",
  pattern: "string",
  accept: "string",
  inert: "boolean",
  readOnly: "boolean",
  required: "boolean",
  multiple: "boolean",
  autofocus: "boolean",
  noValidate: "boolean",
  formNoValidate: "boolean",
  open: "boolean",
});

function hiddenAttribute(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "number")
    return value === 0 || Number.isNaN(value) ? null : "";
  if (typeof value === "boolean") return value ? "" : null;
  const text = String(value);
  if (text.toLowerCase() === "until-found") return "until-found";
  return text === "" ? null : "";
}

Object.defineProperty(SNElement.prototype, "hidden", {
  configurable: true,
  get(this: SNElement): boolean | string {
    const value = slots(this).attributes.get("hidden");
    if (value == null) return false;
    return value.toLowerCase() === "until-found" ? "until-found" : true;
  },
  set(this: SNElement, value: unknown) {
    writeAttribute(this, "hidden", hiddenAttribute(value));
  },
});

export const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

export function attributeName(element: SNElement, given: unknown): string {
  const name = String(given);
  if (slots(element).namespaceURI !== HTML_NAMESPACE) return name;
  const lowered = name.toLowerCase();
  if (lowered === name || !name.includes(":")) return lowered;
  const { attributes } = slots(element);
  const isPrefixed = (key: string): boolean =>
    key.includes(":") && attributes.namespaces.has(key);
  if (attributes.has(lowered) && !isPrefixed(lowered)) return lowered;
  return attributes.has(name) && isPrefixed(name) ? name : lowered;
}

export function readAttribute(element: SNElement, name: string): string | null {
  return slots(element).attributes.get(attributeName(element, name)) ?? null;
}

export function hasAttributeOn(element: SNElement, name: string): boolean {
  return slots(element).attributes.has(attributeName(element, name));
}

type HTMLOptions = {
  serializableShadowRoots?: boolean;
  shadowRoots?: Array<SNShadowRoot>;
};

function childrenHTML(node: SNParent, options?: HTMLOptions): string {
  return [...nodesOf(node)].map((child) => serialize(child, options)).join("");
}

function escapeText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("\u{A0}", "&nbsp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function shadowHTML(element: SNElement, options?: HTMLOptions): string {
  const root = slots(element).shadow;
  if (
    root == null ||
    options == null ||
    !(
      (options.serializableShadowRoots === true && root.serializable) ||
      options.shadowRoots?.includes(root) === true
    )
  )
    return "";
  const flags = [
    root.delegatesFocus ? ' shadowrootdelegatesfocus=""' : "",
    root.serializable ? ' shadowrootserializable=""' : "",
    root.clonable ? ' shadowrootclonable=""' : "",
  ].join("");
  return `<template shadowrootmode="${root.mode}"${flags}>${childrenHTML(root, options)}</template>`;
}

function openTag(element: SNElement): string {
  const attributes = [...slots(element).attributes.entries()]
    .map(
      ([name, value]) =>
        ` ${name}="${value.replaceAll("&", "&amp;").replaceAll("\u{A0}", "&nbsp;").replaceAll('"', "&quot;")}"`,
    )
    .join("");
  const is =
    slots(element).customName != null && !slots(element).attributes.has("is")
      ? ` is="${slots(element).customName}"`
      : "";
  return `<${serializedTag(element)}${is}${attributes}>`;
}

function serializedTag(element: SNElement): string {
  const { tag, prefix, namespaceURI } = slots(element);
  return prefix == null ||
    namespaceURI === HTML_NAMESPACE ||
    namespaceURI === SVG_NAMESPACE ||
    namespaceURI === MATHML_NAMESPACE
    ? tag
    : `${prefix}:${tag}`;
}

function serializeLeaf(node: SNNode): string | null {
  if (node instanceof SNText)
    return slots(node).kind === "cdata"
      ? `<![CDATA[${node.data}]]>`
      : escapeText(node.data);
  if (node instanceof SNComment) return `<!--${node.data}-->`;
  if (node instanceof SNProcessingInstruction)
    return `<?${node.target} ${node.data}?>`;
  return null;
}

function isXMLOwned(node: SNNode): boolean {
  return foreign.isPresent && slots(ownerOf(node)).contentType !== "text/html";
}

function serialize(node: SNChild, options?: HTMLOptions): string {
  if (isXMLOwned(node)) return xmlMarkup(node);
  const leaf = serializeLeaf(node);
  if (leaf != null || !(node instanceof SNElement)) return leaf ?? "";
  const open = openTag(node);
  if (VOID_TAGS.has(slots(node).tag)) return open;
  return `${open}${shadowHTML(node, options)}${childrenHTML(templateContent(node) ?? node, options)}</${serializedTag(node)}>`;
}

export class SNFragment extends SNNode {
  constructor(
    nodeId: number,
    create: (node: SNNode) => NodeSlots = () =>
      new NodeSlots(nodeId, "fragment"),
  ) {
    super(create);
  }

  getElementById(id: unknown): SNElement | null {
    return elementWithId(this, String(id));
  }
}

export function elementWithId(root: SNParent, id: string): SNElement | null {
  for (const element of descendants(root))
    if (slots(element).attributes.get("id") === id) return element;
  return null;
}

export function indicatedElement(
  root: SNParent,
  fragment: string,
): SNElement | null {
  const found = elementWithId(root, fragment);
  if (found != null) return found;
  for (const element of descendants(root))
    if (
      slots(element).tag === "a" &&
      slots(element).attributes.get("name") === fragment
    )
      return element;
  return null;
}

type ShadowRootInit = {
  mode: "open" | "closed";
  delegatesFocus?: boolean;
  slotAssignment?: "named" | "manual";
  clonable?: boolean;
  serializable?: boolean;
  customElementRegistry?: unknown;
};

export class SNShadowRoot extends SNFragment {
  constructor(nodeId: number, host: SNElement, init: ShadowRootInit) {
    super(nodeId, () => new ShadowSlots(nodeId, host, init));
  }

  get host(): SNElement {
    return slots(this).host;
  }

  get mode(): "open" | "closed" {
    return slots(this).mode;
  }

  get delegatesFocus(): boolean {
    return slots(this).delegatesFocus;
  }

  get slotAssignment(): "named" | "manual" {
    return slots(this).slotAssignment;
  }

  get clonable(): boolean {
    return slots(this).clonable;
  }

  get serializable(): boolean {
    return slots(this).serializable;
  }

  get innerHTML(): string {
    return childrenHTML(this);
  }

  set innerHTML(value: unknown) {
    const context = setting("innerHTML", "ShadowRoot");
    const markup = trustedString(
      "TrustedHTML",
      value,
      emptyIfNull(value),
      "ShadowRoot innerHTML",
      context,
    );
    replaceAll(this, [markupFragment(this, this.host, markup, context)]);
  }

  getHTML(options?: HTMLOptions): string {
    return childrenHTML(this, options);
  }

  setHTMLUnsafe(value: unknown): void {
    replaceAll(this, [parseHTML(this.host, String(value), "body", true, this)]);
  }

  get activeElement(): SNElement | null {
    if (focus.element == null) return null;
    const found = retarget(focus.element, this);
    return found instanceof SNElement && rootOf(found) === this ? found : null;
  }

  elementFromPoint(...args: Array<unknown>): SNElement | null {
    const hit = hitElement(
      ...pointArguments(args, "elementFromPoint", "ShadowRoot"),
    );
    if (hit == null) return null;
    const found = retarget(hit, this);
    return found instanceof SNElement && rootOf(found) === this ? found : null;
  }

  override [EVENT_PARENT](event: Event): EventTarget | null {
    const origin = eventSlot(event).dispatchTarget;
    return !event.composed &&
      origin instanceof SNNode &&
      rootOf(origin) === this
      ? null
      : this.host;
  }
}

const SHADOW_HOSTS = new Set([
  "article",
  "aside",
  "blockquote",
  "body",
  "div",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "main",
  "nav",
  "p",
  "section",
  "span",
]);

const RESERVED_NAMES = new Set([
  "annotation-xml",
  "color-profile",
  "font-face",
  "font-face-src",
  "font-face-uri",
  "font-face-format",
  "font-face-name",
  "missing-glyph",
]);

export function isCustomName(name: string): boolean {
  return (
    /^[a-z][\d._a-z\u{B7}\u{C0}-\u{EFFFF}-]*$/u.test(name) &&
    name.includes("-") &&
    !RESERVED_NAMES.has(name)
  );
}

function canHost(element: SNElement): boolean {
  return (
    slots(element).namespaceURI === HTML_NAMESPACE &&
    (SHADOW_HOSTS.has(slots(element).tag) || isCustomName(slots(element).tag))
  );
}

function attachShadow(
  host: SNElement,
  init: ShadowRootInit,
  registry: object | null | undefined,
): SNShadowRoot {
  const mode: unknown = init.mode;
  if (mode !== "open" && mode !== "closed") throw shadowModeError(mode);
  if (!canHost(host))
    throw new DOMException(
      "Failed to execute 'attachShadow' on 'Element': This element does not support attachShadow",
      "NotSupportedError",
    );
  if (slots(host).shadow != null)
    throw new DOMException(
      "Failed to execute 'attachShadow' on 'Element': Shadow root cannot be created on a host which already hosts a shadow tree.",
      "NotSupportedError",
    );
  const root = new SNShadowRoot(bridge.id(), host, init);
  slots(root).registry = registry;
  setOwner(root, ownerOf(host));
  slots(host).shadow = root;
  shadows.count += 1;
  bridge.emit(OP.attachShadow, slots(host).nodeId, slots(root).nodeId);
  markSlots(root);
  return root;
}

export function baseOf(node: SNNode): string {
  return documentBaseURI(ownerOf(node));
}

export function classesOf(element: SNElement): Array<string> {
  return (slots(element).attributes.get("class") ?? "")
    .split(/[\t\n\f\r ]+/)
    .filter((token) => token !== "");
}

export function firstElementOf(node: SNNode): SNElement | null {
  for (let at = nodeTree.first(node); at != null; at = nodeTree.next(at))
    if (at instanceof SNElement) return at;
  return null;
}

export function nextElementOf(node: SNNode): SNElement | null {
  for (let at = nodeTree.next(node); at != null; at = nodeTree.next(at))
    if (at instanceof SNElement) return at;
  return null;
}

export function rootOf(node: SNNode): SNNode | SNDocument {
  let current: SNNode = node;
  for (
    let parent = slots(current).parent;
    parent != null;
    parent = slots(parent).parent
  )
    current = parent;
  return documentParents.get(current) ?? current;
}

function ancestry(node: SNNode | SNDocument): Array<SNNode | SNDocument> {
  const chain: Array<SNNode | SNDocument> = [];
  for (
    let current: SNNode | SNDocument | null = node;
    current != null;
    current = current instanceof SNDocument ? null : parentOf(current)
  )
    chain.unshift(current);
  return chain;
}

function attributeOwner(node: SNNode | SNDocument): SNElement | null {
  return kindOf(node) === "attribute"
    ? (Reflect.get(node, "ownerElement") as SNElement | null)
    : null;
}

function attributeOrder(
  owner: SNElement,
  reference: SNNode | SNDocument,
  other: SNNode | SNDocument,
): number {
  for (const attribute of owner.attributes) {
    if ((attribute as object) === other) return 2 | 32;
    if ((attribute as object) === reference) return 4 | 32;
  }
  return 0;
}

function siblingOrder(
  chainA: Array<SNNode | SNDocument>,
  chainB: Array<SNNode | SNDocument>,
): number {
  let depth = 0;
  while (chainA[depth] === chainB[depth]) depth += 1;
  const parent = chainA[depth - 1];
  const childA = chainA[depth];
  const childB = chainB[depth];
  if (parent == null || childA == null || childB == null)
    return childA == null ? 2 : 4;
  for (const child of nodesOf(parent as SNNode)) {
    if (child === childA) return 2;
    if (child === childB) return 4;
  }
  return 1 | 32;
}

function comparePosition(
  reference: SNNode | SNDocument,
  other: SNNode | SNDocument,
): number {
  if (reference === other) return 0;
  const ownerA = attributeOwner(other);
  const ownerB = attributeOwner(reference);
  if (ownerA != null && ownerA === ownerB)
    return attributeOrder(ownerA, reference, other);
  const first = ownerA ?? other;
  const second = ownerB ?? reference;
  const chainA = ancestry(first);
  const chainB = ancestry(second);
  if (chainA[0] !== chainB[0])
    return 1 | 32 | (order(first) < order(second) ? 2 : 4);
  if (first === second) return ownerB == null ? 16 | 4 : 8 | 2;
  if (ownerA == null && chainB.includes(first)) return 8 | 2;
  if (ownerB == null && chainA.includes(second)) return 16 | 4;
  return siblingOrder(chainA, chainB);
}

const creation = new WeakMap<object, number>();

function order(node: SNNode | SNDocument): number {
  const found = creation.get(node);
  if (found != null) return found;
  const next = creation.get(creation) ?? 0;
  creation.set(creation, next + 1);
  creation.set(node, next);
  return next;
}

function composedParent(node: SNNode): SNNode | null {
  return node instanceof SNShadowRoot ? node.host : slots(node).parent;
}

export function isConnectedNode(node: SNNode): boolean {
  let current: SNNode | null = node;
  while (current != null) {
    if (current === roots().html) return true;
    const owner = documentParents.get(current);
    current =
      composedParent(current) ??
      (owner == null ? null : (frameHosts.get(owner) ?? null));
  }
  return false;
}

export function isConnectedAnywhere(node: SNNode): boolean {
  if (isConnectedNode(node) || rootOf(node) instanceof SNDocument) return true;
  if (!foreign.isPresent) return false;
  let top: SNNode = node;
  for (
    let parent = composedParent(top);
    parent != null;
    parent = composedParent(top)
  )
    top = parent;
  return rootOf(top) instanceof SNDocument;
}

export function isShadowIncluding(
  ancestor: SNNode | SNDocument,
  node: unknown,
): boolean {
  if (ancestor instanceof SNDocument)
    return (
      node === ancestor || (node instanceof SNNode && isConnectedNode(node))
    );
  let current: SNNode | null = node instanceof SNNode ? node : null;
  while (current != null) {
    if (current === ancestor) return true;
    current = composedParent(current);
  }
  return false;
}

export function retarget(
  target: EventTarget,
  against: EventTarget,
): EventTarget {
  let current = target;
  while (current instanceof SNNode) {
    const root = rootOf(current);
    if (root instanceof SNShadowRoot) {
      if (isShadowIncluding(root, against)) return current;
      current = root.host;
      continue;
    }
    const host = root instanceof SNDocument ? frameHosts.get(root) : null;
    if (host == null || documentOf(against) === root) return current;
    current = host;
  }
  return current;
}

function documentOf(target: EventTarget): EventTarget {
  let current = target;
  while (current instanceof SNNode) {
    const root = rootOf(current);
    current = root instanceof SNShadowRoot ? root.host : root;
    if (root === current) break;
  }
  return current;
}

function isHidden(target: EventTarget, from: EventTarget): boolean {
  if (!(target instanceof SNNode)) return false;
  const root = rootOf(target);
  if (!(root instanceof SNShadowRoot) || isShadowIncluding(root, from))
    return false;
  return root.mode === "closed" || isHidden(root.host, from);
}

setShadows({
  retarget,
  isHidden,
  isInScope: (target, parent) =>
    !(target instanceof SNNode) ||
    !(parent instanceof SNNode || parent instanceof SNDocument) ||
    isShadowIncluding(rootOf(target), parent),
});

function flatParent(node: SNNode): SNNode | null {
  if (shadows.count > 0) settleSlots();
  const assigned = slots(node).assignedTo;
  if (assigned != null) return assigned;
  const parent = composedParent(node);
  return !(node instanceof SNShadowRoot) &&
    parent instanceof SNElement &&
    slots(parent).shadow != null
    ? null
    : parent;
}

function isSlot(node: SNNode): node is SNElement {
  return (
    node instanceof SNElement &&
    slots(node).tag === "slot" &&
    slots(node).namespaceURI === HTML_NAMESPACE
  );
}

function flattened(slot: SNElement): Array<SNChild> {
  if (!(rootOf(slot) instanceof SNShadowRoot)) return [];
  const assigned =
    slots(slot).slotNodes.length > 0
      ? slots(slot).slotNodes
      : [...nodesOf(slot)].filter(
          (node) => node instanceof SNElement || node instanceof SNText,
        );
  const found: Array<SNChild> = [];
  for (const node of assigned) {
    if (isSlot(node) && rootOf(node) instanceof SNShadowRoot)
      found.push(...flattened(node));
    else found.push(node);
  }
  return found;
}

const slotting = {
  dirty: new Set<SNShadowRoot>(),
  left: new Set<SNElement>(),
  signals: new Set<SNElement>(),
  isScheduled: false,
};

function markSlots(root: SNShadowRoot): void {
  slotting.dirty.add(root);
  scheduleSlots();
}

function scheduleSlots(): void {
  if (slotting.isScheduled) return;
  slotting.isScheduled = true;
  queueMicrotask(() => {
    slotting.isScheduled = false;
    settleSlots();
    const signals = [...slotting.signals];
    slotting.signals.clear();
    for (const slot of signals) {
      const event = new Event("slotchange", { bubbles: true });
      trust(event);
      dispatch(slot, event);
    }
  });
}

function leaveSlot(node: SNChild): void {
  const slot = slots(node).assignedTo;
  if (slot != null) slotting.left.add(slot);
}

function slotTreeChanged(parent: SNParent): void {
  if (shadows.count === 0) return;
  const shadow = parent instanceof SNElement ? slots(parent).shadow : null;
  if (shadow != null) markSlots(shadow);
  const root = rootOf(parent);
  if (root instanceof SNShadowRoot) markSlots(root);
}

function slotName(node: SNChild): string | null {
  if (node instanceof SNText) return "";
  if (node instanceof SNElement)
    return slots(node).attributes.get("slot") ?? "";
  return null;
}

function slotAssignments(
  root: SNShadowRoot,
  found: Array<SNElement>,
): Map<SNElement, Array<SNChild>> {
  const slottables = [...nodesOf(root.host)].filter(
    (node) => slotName(node) != null,
  );
  const next = new Map<SNElement, Array<SNChild>>();
  const taken = new Set<string>();
  for (const slot of found) {
    if (root.slotAssignment === "manual") {
      next.set(
        slot,
        slots(slot).manualNodes.filter(
          (node) => slots(node).parent === root.host,
        ),
      );
      continue;
    }
    const name = slots(slot).attributes.get("name") ?? "";
    next.set(
      slot,
      taken.has(name)
        ? []
        : slottables.filter((node) => slotName(node) === name),
    );
    taken.add(name);
  }
  for (const slot of slots(root).slots) if (!next.has(slot)) next.set(slot, []);
  return next;
}

function emitAssigned(slot: SNElement): void {
  const { nodeId, slotNodes } = slots(slot);
  bridge.emit(OP.assignSlot, nodeId, NONE);
  for (const node of slotNodes)
    bridge.emit(OP.assignSlot, nodeId, slots(node).nodeId);
}

function assignSlots(root: SNShadowRoot): void {
  const found = [...descendants(root)].filter((element) => isSlot(element));
  const next = slotAssignments(root, found);
  slots(root).slots = new Set(found);
  for (const [slot, nodes] of next) {
    const before = slots(slot).slotNodes;
    if (
      !slotting.left.has(slot) &&
      before.length === nodes.length &&
      before.every((node, index) => node === nodes[index])
    )
      continue;
    for (const node of before)
      if (slots(node).assignedTo === slot) slots(node).assignedTo = null;
    for (const node of nodes) slots(node).assignedTo = slot;
    slots(slot).slotNodes = nodes;
    emitAssigned(slot);
    slotting.signals.add(slot);
    scheduleSlots();
  }
}

function settleSlots(): void {
  while (slotting.dirty.size > 0) {
    const roots = [...slotting.dirty];
    slotting.dirty.clear();
    for (const root of roots) assignSlots(root);
  }
  slotting.left.clear();
}

function focusDelegate(host: SNElement): SNElement | null {
  const root = slots(host).shadow;
  if (root?.delegatesFocus !== true) return null;
  let first: SNElement | null = null;
  for (const element of descendants(root)) {
    const target =
      slots(element).shadow?.delegatesFocus === true
        ? focusDelegate(element)
        : isFocusable(element)
          ? element
          : null;
    if (target == null) continue;
    if (slots(element).attributes.has("autofocus")) return target;
    first ??= target;
  }
  return first;
}

function hostFocus(element: SNElement, flags: number): void {
  for (const host of hostsOf(element)) setFocusState(host, flags);
}

function hostsOf(element: SNElement | null): Array<SNElement> {
  const hosts: Array<SNElement> = [];
  let root = element == null ? null : rootOf(element);
  while (root instanceof SNShadowRoot) {
    hosts.push(root.host);
    root = rootOf(root.host);
  }
  return hosts;
}

export function* shadowIncluding(root: SNParent): Generator<SNElement> {
  const shadow = root instanceof SNElement ? slots(root).shadow : null;
  if (shadow != null) yield* shadowIncluding(shadow);
  for (const child of nodesOf(root)) {
    if (!(child instanceof SNElement)) continue;
    yield child;
    yield* shadowIncluding(child);
  }
}

flushStarting.add(settleSlots);

export abstract class SNCharacterData extends SNNode {
  constructor(
    nodeId: number,
    kind: "text" | "comment" | "instruction",
    data: string,
    target = "",
  ) {
    super(() => new CharacterSlots(nodeId, kind, data, target));
  }

  get data(): string {
    return slots(this).characters;
  }

  set data(text: unknown) {
    replaceData(this, 0, slots(this).characters.length, emptyIfNull(text));
  }

  get length(): number {
    return slots(this).characters.length;
  }
}

export function replaceData(
  node: SNCharacterData,
  offset: number,
  count: number,
  data: string,
): void {
  const state = slots(node);
  const previous = state.characters;
  const end = Math.min(offset + count, previous.length);
  const next = previous.slice(0, offset) + data + previous.slice(end);
  queueCharacterData(node, previous);
  journal.log?.push({
    kind: "text",
    node,
    offset,
    removed: previous.slice(offset, end),
    added: data,
  });
  state.characters = next;
  rangesReplaced(node, offset, end - offset, data.length);
  if (next === previous || state.kind !== "text") return;
  bridge.emit(OP.setText, state.nodeId, bridge.string(next));
  const { parent } = state;
  if (parent instanceof SNElement && slots(parent).tag === "option")
    markValidity();
  sheetTextChanged(parent);
}

export class SNText extends SNCharacterData {
  constructor(data: unknown = "") {
    const text = String(data);
    super(bridge.id(), "text", text);
    bridge.emit(OP.createText, slots(this).nodeId, bridge.string(text));
  }
}

export class SNComment extends SNCharacterData {
  constructor(data: unknown = "") {
    super(bridge.id(), "comment", String(data));
    bridge.emit(OP.createComment, slots(this).nodeId);
  }
}

export class SNProcessingInstruction extends SNCharacterData {
  constructor(nodeId: number, target: string, data: string) {
    super(nodeId, "instruction", data, target);
  }

  get target(): string {
    return slots(this).target;
  }
}

export class SNDocumentType extends SNNode {
  constructor(name: string, publicId: string, systemId: string) {
    super(() => new DoctypeSlots(name, publicId, systemId));
  }

  get name(): string {
    return slots(this).name;
  }

  get publicId(): string {
    return slots(this).publicId;
  }

  get systemId(): string {
    return slots(this).systemId;
  }
}

for (const [type, name] of [
  [SNNode, "Node"],
  [SNElement, "Element"],
  [SNCharacterData, "CharacterData"],
  [SNText, "Text"],
  [SNComment, "Comment"],
  [SNProcessingInstruction, "ProcessingInstruction"],
  [SNDocumentType, "DocumentType"],
  [Attr, "Attr"],
  [SNFragment, "DocumentFragment"],
  [SNShadowRoot, "ShadowRoot"],
] as const) {
  Object.defineProperty(type, "name", { value: name });
  Object.defineProperty(type.prototype, Symbol.toStringTag, {
    configurable: true,
    value: name,
  });
}

function moveMembers(
  from: object,
  members: string,
  targets: Array<object>,
): void {
  for (const member of members.split(" ")) {
    const descriptor = Object.getOwnPropertyDescriptor(from, member);
    if (descriptor == null) throw new Error(`no member ${member}`);
    for (const target of targets)
      Object.defineProperty(target, member, descriptor);
    Reflect.deleteProperty(from, member);
  }
}

moveMembers(SNNode.prototype, "nextElementSibling previousElementSibling", [
  SNElement.prototype,
  SNCharacterData.prototype,
]);
moveMembers(SNNode.prototype, "after before remove replaceWith", [
  SNElement.prototype,
  SNCharacterData.prototype,
  SNDocumentType.prototype,
]);
moveMembers(SNNode.prototype, "assignedSlot", [
  SNElement.prototype,
  SNText.prototype,
]);
moveMembers(
  SNNode.prototype,
  "append childElementCount children firstElementChild lastElementChild prepend querySelector querySelectorAll replaceChildren",
  [SNElement.prototype, SNFragment.prototype],
);
moveMembers(SNNode.prototype, "getElementsByClassName getElementsByTagName", [
  SNElement.prototype,
]);

attributeHooks.created = (attribute) => {
  states.set(attribute, new NodeSlots(-1, "attribute"));
};
attributeHooks.write = (owner, name, value) => {
  writeAttribute(owner as SNElement, name, value);
};
Object.setPrototypeOf(Attr.prototype, SNNode.prototype);
Object.setPrototypeOf(Attr, SNNode);

export const interfaces = new Interfaces(SNElement);
const placed: PropertyDescriptorMap = {};
const elementMembers = Object.getOwnPropertyDescriptors(SNElement.prototype);
for (const [member, descriptor] of Object.entries(elementMembers)) {
  if (!isPlaced(member)) continue;
  placed[member] = descriptor;
  Reflect.deleteProperty(SNElement.prototype, member);
}
interfaces.define({
  ...placed,
  getElementById: {
    configurable: true,
    writable: true,
    value(this: SNElement, id: string): SNElement | null {
      return elementWithId(this, id);
    },
  },
});
function selectAdd(
  select: SNElement,
  element: unknown,
  before: unknown = null,
): void {
  const context = executing("add", "HTMLSelectElement");
  if (
    !(element instanceof SNElement) ||
    !["option", "optgroup"].includes(slots(element).tag)
  )
    throw new TypeError(
      `${context}The provided value is not of type '(HTMLOptGroupElement or HTMLOptionElement)'.`,
    );
  if (element.contains(select))
    throw new DOMException(
      `${context}The new child element contains the parent.`,
      "HierarchyRequestError",
    );
  const reference =
    typeof before === "number"
      ? (optionsOf(select)[before] ?? null)
      : before instanceof SNElement
        ? before
        : null;
  if (reference != null && !select.contains(reference))
    throw new DOMException(
      `${context}The node before which the new node is to be inserted is not a child of this node.`,
      "NotFoundError",
    );
  const parent = reference == null ? select : slots(reference).parent;
  if (parent != null) insertNode(parent, element, reference);
}

Object.defineProperties(interfaces.named("HTMLSelectElement").prototype, {
  add: {
    configurable: true,
    enumerable: true,
    writable: true,
    value(this: SNElement, element: unknown, before?: unknown): void {
      if (arguments.length === 0)
        throw new TypeError(
          `${executing("add", "HTMLSelectElement")}1 argument required, but only 0 present.`,
        );
      selectAdd(this, element, before);
    },
  },
  remove: {
    configurable: true,
    enumerable: true,
    writable: true,
    value(this: SNElement, index?: unknown): void {
      if (arguments.length === 0) {
        SNElement.prototype.remove.call(this);
        return;
      }
      optionsOf(this)[Number(index)]?.remove();
    },
  },
  item: {
    configurable: true,
    enumerable: true,
    writable: true,
    value(this: SNElement, index: unknown): SNElement | null {
      if (arguments.length === 0)
        throw new TypeError(
          `${executing("item", "HTMLSelectElement")}1 argument required, but only 0 present.`,
        );
      return optionsOf(this)[Number(index) >>> 0] ?? null;
    },
  },
  namedItem: {
    configurable: true,
    enumerable: true,
    writable: true,
    value(this: SNElement, name: unknown): SNElement | null {
      if (arguments.length === 0)
        throw new TypeError(
          `${executing("namedItem", "HTMLSelectElement")}1 argument required, but only 0 present.`,
        );
      return this.options.namedItem(String(name)) as SNElement | null;
    },
  },
});

Object.defineProperties(
  interfaces.named("HTMLMeterElement").prototype,
  gaugeMembers(true),
);
Object.defineProperties(
  interfaces.named("HTMLProgressElement").prototype,
  gaugeMembers(false),
);
Object.defineProperty(
  interfaces.named("HTMLFormElement").prototype,
  FORM_ENTRIES,
  {
    configurable: true,
    value(this: SNElement, submitter: SNElement | null) {
      checkSubmitter(this, submitter, "Failed to construct 'FormData':");
      return formEntries(this, submitter);
    },
  },
);
Object.defineProperty(
  interfaces.named("HTMLFormElement").prototype,
  FORM_DATA,
  {
    configurable: true,
    value(this: SNElement, formData: object) {
      fire(this, "formdata", { bubbles: true, formData });
    },
  },
);

const NODE_CONSTANTS = {
  ELEMENT_NODE,
  ATTRIBUTE_NODE: 2,
  TEXT_NODE,
  CDATA_SECTION_NODE: 4,
  ENTITY_REFERENCE_NODE: 5,
  ENTITY_NODE: 6,
  PROCESSING_INSTRUCTION_NODE: 7,
  COMMENT_NODE,
  DOCUMENT_NODE,
  DOCUMENT_TYPE_NODE: 10,
  DOCUMENT_FRAGMENT_NODE,
  NOTATION_NODE: 12,
  DOCUMENT_POSITION_DISCONNECTED: 1,
  DOCUMENT_POSITION_PRECEDING: 2,
  DOCUMENT_POSITION_FOLLOWING: 4,
  DOCUMENT_POSITION_CONTAINS: 8,
  DOCUMENT_POSITION_CONTAINED_BY: 16,
  DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC: 32,
};
for (const [name, value] of Object.entries(NODE_CONSTANTS))
  for (const target of [SNNode, SNNode.prototype])
    Object.defineProperty(target, name, { enumerable: true, value });

for (const prototype of [
  SNNode.prototype,
  SNElement.prototype,
  SNCharacterData.prototype,
  SNText.prototype,
  SNProcessingInstruction.prototype,
  SNDocumentType.prototype,
  Attr.prototype,
  SNFragment.prototype,
  SNShadowRoot.prototype,
]) {
  const own = Object.getOwnPropertyDescriptors(prototype);
  for (const [member, descriptor] of Object.entries(own))
    if (member !== "constructor" && descriptor.enumerable !== true)
      Object.defineProperty(prototype, member, { enumerable: true });
}

export function handlerDescriptors(
  events: string,
  owner = "",
): PropertyDescriptorMap {
  const descriptors: PropertyDescriptorMap = {};
  for (const event of events.split(" "))
    descriptors[`on${event}`] = handlerAccessor(
      `on${event}`,
      owner === ""
        ? ""
        : `Failed to read the 'on${event}' property from '${owner}': `,
    );
  return descriptors;
}

Object.defineProperties(
  SNElement.prototype,
  handlerDescriptors(ELEMENT_EVENTS),
);
Object.defineProperties(
  SNShadowRoot.prototype,
  handlerDescriptors("slotchange"),
);
for (const name of ["HTMLElement", "SVGElement", "MathMLElement"])
  Object.defineProperties(
    interfaces.named(name).prototype,
    handlerDescriptors(GLOBAL_EVENTS, name),
  );

export const smilPresence = { isPresent: false };

function newElement(
  nodeId: number,
  tag: string,
  namespace: string | null = HTML_NAMESPACE,
): SNElement {
  if (namespace === SVG_NAMESPACE && SMIL_TAGS.has(tag))
    smilPresence.isPresent = true;
  const element = Reflect.construct<[number, string, string | null], SNElement>(
    SNElement,
    [nodeId, tag, namespace],
    interfaces.of(tag, namespace),
  );
  if (tag === "style" || tag === "link") sheetElements.add(element);
  return element;
}

export const html = bridge.register(newElement(HTML_ID, "html"));
export const body = bridge.register(newElement(BODY_ID, "body"));
export const head = bridge.register(newElement(bridge.id(), "head"));
linkRoots();

function linkRoots(): void {
  slots(html).first = head;
  slots(html).last = body;
  slots(head).parent = html;
  slots(head).next = body;
  slots(body).parent = html;
  slots(body).prev = head;
}

export function rootElementOf(owner: SNDocument): SNElement | null {
  for (const child of documentNodes(owner))
    if (child instanceof SNElement) return child;
  return null;
}

export function headOf(owner: SNDocument): SNElement | null {
  return htmlChild(rootElementOf(owner), "head");
}

export function bodyOf(owner: SNDocument): SNElement | null {
  return htmlChild(rootElementOf(owner), "body", "frameset");
}

export function htmlChild(
  parent: SNElement | null,
  ...names: Array<string>
): SNElement | null {
  if (
    parent == null ||
    slots(parent).namespaceURI !== HTML_NAMESPACE ||
    slots(parent).tag !== "html"
  )
    return null;
  for (const child of nodesOf(parent))
    if (
      child instanceof SNElement &&
      slots(child).namespaceURI === HTML_NAMESPACE &&
      names.includes(slots(child).tag)
    )
      return child;
  return null;
}

export const selection = new Selection(() => roots().document);
const documentSelections = new WeakMap<SNDocument, Selection>();

export function documentSelection(owner: SNDocument): Selection {
  if (owner === roots().document) return selection;
  const found =
    documentSelections.get(owner) ??
    new Selection(() =>
      frameHostOf(owner)?.isConnected === true ? owner : null,
    );
  documentSelections.set(owner, found);
  return found;
}

function treeNode(node: object): TreeNode {
  return node as TreeNode;
}

function snNode(node: object): SNNode {
  return node as SNNode;
}

function nodeAt(id: number, parentId: number | null): SNNode | null {
  const element = id === slots(html).nodeId ? html : bridge.element(id);
  if (element != null) return element;
  const parent =
    parentId === slots(html).nodeId ? html : bridge.element(parentId ?? -1);
  if (parent == null) return null;
  for (const child of nodesOf(parent))
    if (slots(child).nodeId === id) return child;
  return null;
}

function cssZoom(element: SNElement): number {
  if (!isConnectedAnywhere(element)) return 1;
  return textQuery<number>({ op: "zoom", id: slots(element).nodeId }) ?? 1;
}

function offsetOf(
  element: SNElement,
):
  | [parent: number, left: number, top: number, width: number, height: number]
  | null {
  if (!isConnectedAnywhere(element)) return null;
  layoutRead();
  return textQuery({ op: "offset", id: slots(element).nodeId });
}

export function textQuery<Result>(
  request: Record<string, unknown>,
  isSettled = true,
): Result | null {
  bridge.flush(false, !isSettled);
  const result = nativeHost()?.text?.(JSON.stringify(request));
  return result == null ? null : (JSON.parse(result) as Result | null);
}

export function caretPoint(x: number, y: number): [TreeNode, number] | null {
  const found = textQuery<[number, number, number | null, number]>({
    op: "caret",
    x,
    y,
  });
  if (found == null) return null;
  const [id, offset, parentId, placement] = found;
  const node = nodeAt(id, parentId);
  if (node == null) return null;
  if (placement === 0 || !(node instanceof SNElement))
    return [treeNode(node), offset];
  if (placement === 2) return [treeNode(node), [...nodesOf(node)].length];
  const parent = slots(node).parent;
  return parent == null
    ? null
    : [treeNode(parent), [...nodesOf(parent)].indexOf(node)];
}

export function letterPoint(x: number, y: number): [SNText, number] | null {
  const found = textQuery<[number, number, number | null]>({
    op: "letter",
    x,
    y,
  });
  if (found == null) return null;
  const node = nodeAt(found[0], found[2]);
  return node instanceof SNText ? [node, found[1]] : null;
}

export function wordBreaks(text: string): Array<number> {
  return (
    nativeHost()?.wordBreaks?.(text) ??
    textQuery<Array<number>>({ op: "words", text }) ??
    []
  );
}

export type HighlightPiece = [
  x: number,
  y: number,
  width: number,
  height: number,
];

export function highlightPieces(
  parts: Array<Array<number>>,
): Array<Array<HighlightPiece>> {
  return textQuery<Array<Array<HighlightPiece>>>({ op: "pieces", parts }) ?? [];
}

export function paintSelection(
  parts: Array<Array<number>>,
  active: Record<"light" | "dark", [string | null, string]>,
  inactive: Record<"light" | "dark", [string, string]>,
): void {
  textQuery({ op: "selection", parts, active, inactive }, false);
}

export const textHooks: {
  tap: (x: number, y: number) => void;
  command: (command: string, value: string) => boolean;
  focused: (element: SNElement | null) => void;
  key: (key: string, isShift: boolean, isCommand: boolean) => boolean;
} = {
  tap: () => {},
  command: () => false,
  focused: () => {},
  key: () => false,
};

onRangeGeometry((parts, node) => {
  const [left, top] = frameViewport(ownerOf(node));
  const rects = textQuery<Array<Array<number>>>({ op: "rects", parts }) ?? [];
  if (left === 0 && top === 0) return rects;
  return rects.map((values) =>
    values.map((value, index) =>
      index % 4 === 0 ? value - left : index % 4 === 1 ? value - top : value,
    ),
  );
});

onControlSelection((control, { start, end, direction }) => {
  if (Forms.supported)
    Forms.select(slots(control as SNElement).nodeId, start, end, direction);
});

function fileLabel(list: FileList | null): string {
  if (list == null || list.length === 0) return "";
  return list.length === 1 ? (list[0]?.name ?? "") : `${list.length} files`;
}

function pickFiles(input: SNElement): void {
  if (!userActivation.isActive) {
    console.warn(
      "File chooser dialog can only be shown with a user activation.",
    );
    return;
  }
  if (!Files.supported) return;
  Files.pick(
    slots(input).nodeId,
    slots(input).attributes.get("accept") ?? "",
    slots(input).attributes.has("multiple"),
    slots(input).attributes.get("capture") ?? null,
  );
}

Files.on("picked", ({ node, files }) => {
  const input = bridge.element(node);
  if (input == null) return;
  if (files == null) {
    fire(input, "cancel", { bubbles: true });
    return;
  }
  const picked: Array<unknown> = files;
  input.files = new FileList(picked as Array<File>);
  fire(input, "input", { bubbles: true, composed: true });
  fire(input, "change", { bubbles: true });
});

Forms.on("selected", ({ node, anchor, focus }) => {
  hostSelected(node, anchor, focus);
});

export class SNDocument extends EventTarget {
  declare readonly fonts: FontFaceSet;
  declare readonly baseURI: string;
  declare readonly nodeType: number;
  declare readonly nodeName: string;
  declare readonly parentNode: null;
  declare readonly ownerDocument: null;
  declare readonly firstChild: SNDocumentChild | null;
  declare readonly lastChild: SNDocumentChild | null;
  declare readonly childNodes: NodeList;
  declare readonly isConnected: boolean;
  declare textContent: string | null;
  declare contains: (other: SNNode | null) => boolean;
  declare compareDocumentPosition: (other: SNNode | SNDocument) => number;

  constructor() {
    super();
    states.set(this, new DocumentSlots());
    documentLocation.hold(this, () => {
      const view: unknown =
        this === roots().document
          ? globalThis
          : Reflect.get(SNDocument.prototype, "defaultView", this);
      return typeof view === "object" && view != null
        ? (Reflect.get(view, "location") as object | null)
        : null;
    });
    Object.defineProperty(this, "location", documentLocation.descriptor);
  }

  get visibilityState(): "visible" | "hidden" {
    return slots(this).visibilityState;
  }

  get readyState(): string {
    return readyStates.get(this) ?? "complete";
  }

  get compatMode(): string {
    return "CSS1Compat";
  }

  get contentType(): string {
    return slots(this).contentType;
  }

  get documentElement(): SNElement {
    return html;
  }

  override [LISTENER_CHANGED](
    type: string,
    _callback: object,
    _isCapture: boolean,
    isAdded: boolean,
  ): void {
    if (this !== roots().document || !MOUSE_BUTTON_EVENTS.has(type)) return;
    changeRootClicks(() => {
      rootClicks.document += isAdded ? 1 : -1;
    });
  }

  get scrollingElement(): SNElement {
    return html;
  }

  getAnimations(): Array<object> {
    return animator().list(null, true);
  }

  get head(): SNElement | null {
    return headOf(this);
  }

  get body(): SNElement | null {
    return bodyOf(this);
  }

  set body(value: unknown) {
    const context = "Failed to set the 'body' property on 'Document': ";
    if (
      value != null &&
      !(
        value instanceof SNElement &&
        slots(value).namespaceURI === HTML_NAMESPACE
      )
    )
      throw new TypeError(
        `${context}Failed to convert value to 'HTMLElement'.`,
      );
    if (value == null)
      throw new DOMException(
        `${context}The 1st argument provided is either null, or an invalid HTMLElement object.`,
        "HierarchyRequestError",
      );
    if (slots(value).tag !== "body" && slots(value).tag !== "frameset")
      throw new DOMException(
        `${context}The new body element is of type '${value.tagName}'. It must be either a 'BODY' or 'FRAMESET' element.`,
        "HierarchyRequestError",
      );
    const old = bodyOf(this);
    if (old === value) return;
    if (old != null) {
      old.replaceWith(value);
      return;
    }
    const root = rootElementOf(this);
    if (root == null)
      throw new DOMException(
        `${context}No document element exists.`,
        "HierarchyRequestError",
      );
    root.append(value);
  }

  get firstElementChild(): SNElement {
    return html;
  }

  get lastElementChild(): SNElement {
    return html;
  }

  get childElementCount(): number {
    return 1;
  }

  get children(): HTMLCollection {
    return cachedList(this, "children", () => elementCollection([html]));
  }

  get defaultView(): typeof globalThis {
    return globalThis;
  }

  get URL(): string {
    return documentURL(this);
  }

  get documentURI(): string {
    return documentURL(this);
  }

  get referrer(): string {
    return "";
  }

  get hidden(): boolean {
    return slots(this).visibilityState === "hidden";
  }

  get activeElement(): SNElement | null {
    const found = focus.element == null ? null : retarget(focus.element, this);
    return found instanceof SNElement &&
      (this === roots().document || documentOf(found) === this)
      ? found
      : bodyOf(this);
  }

  get title(): string {
    const element = titleElement();
    return (element == null ? slots(this).titleText : textOf(element))
      .replaceAll(/\s+/g, " ")
      .trim();
  }

  set title(value: unknown) {
    slots(this).titleText = String(value);
    const element = titleElement();
    if (element != null) element.textContent = slots(this).titleText;
    scheduleFlush();
  }

  get cookie(): string {
    return nativeHost()?.cookie?.(documentURL(this)) ?? "";
  }

  set cookie(value: unknown) {
    nativeHost()?.setCookie?.(documentURL(this), String(value));
    cookiesChanged();
  }

  hasFocus(): boolean {
    return slots(this).visibilityState === "visible";
  }

  get doctype(): SNDocumentType | null {
    return doctypeOf(this);
  }

  append(...nodes: Array<NodeLike>): void {
    const context = executing("append", "Document");
    const items = convertNodes(nodes, context);
    if (items != null) insertIntoDocument(this, items, null, context);
  }

  prepend(...nodes: Array<NodeLike>): void {
    const context = executing("prepend", "Document");
    const items = convertNodes(nodes, context);
    if (items == null) return;
    insertIntoDocument(this, items, slots(this).first, context);
  }

  replaceChildren(...nodes: Array<NodeLike>): void {
    const context = executing("replaceChildren", "Document");
    const items = convertNodes(nodes, context);
    if (items == null) return;
    if (this !== roots().document) {
      checkDocumentInsert(this, items, null, null, context, true);
      reacting(() => {
        for (const child of documentNodes(this))
          removeFromDocument(this, child, "replaceChildren");
      });
      insertIntoDocument(this, items, null, context);
      return;
    }
    checkDocumentInsert(this, items, null, roots().html, context);
    throw new DOMException(
      `${context}The document element cannot be removed.`,
      "NotSupportedError",
    );
  }

  createElement(given: unknown, options?: unknown): SNElement {
    const name = String(given);
    const { customName, registry } = creationOptions(options, "createElement");
    if (name === "" || invalidCharacter(name, true) != null)
      throw new DOMException(
        `${executing("createElement", "Document")}The tag name provided ('${name}') is not a valid name.`,
        "InvalidCharacterError",
      );
    const { contentType } = slots(this);
    const isHTML = contentType === "text/html";
    return createdIn(this, () =>
      registeredIn(registry, () =>
        reacting(() =>
          createElement(
            isHTML ? name.toLowerCase() : name,
            true,
            customName,
            isHTML || contentType === "application/xhtml+xml"
              ? HTML_NAMESPACE
              : null,
          ),
        ),
      ),
    );
  }

  createElementNS(
    namespace: string | null,
    name: string,
    options?: unknown,
  ): SNElement {
    const { registry } = creationOptions(options, "createElementNS");
    const {
      namespace: resolved,
      prefix,
      localName,
    } = qualifyName(
      namespace,
      name,
      executing("createElementNS", "Document"),
      "element",
    );
    const element = createdIn(this, () =>
      registeredIn(registry, () =>
        reacting(() => createElement(localName, true, null, resolved)),
      ),
    );
    slots(element).prefix = prefix;
    return element;
  }

  createTextNode(data: unknown): SNText {
    const text = createText(String(data));
    setOwner(text, this);
    return text;
  }

  createComment(data: unknown): SNComment {
    const comment = createComment(String(data));
    setOwner(comment, this);
    return comment;
  }

  createRange(): Range {
    return new Range();
  }

  createDocumentFragment(): SNFragment {
    const fragment = createFragment();
    setOwner(fragment, this);
    return fragment;
  }

  adoptNode<T extends SNNode>(node: T): T {
    reacting(() => {
      if (slots(node).parent != null) removeNodeNow(asChild(node), true);
      else unlinkDocumentChild(node);
      adoptInto(node, this);
    });
    return node;
  }

  importNode<T extends SNNode>(
    node: T,
    options: unknown = false,
  ): SNChild | SNFragment {
    const imported: SNNode | SNDocument = node;
    if (imported instanceof SNDocument)
      throw new DOMException(
        `${executing("importNode", "Document")}The node provided is a document, which may not be imported.`,
        "NotSupportedError",
      );
    const isDictionary = typeof options === "object" && options != null;
    const fallback = isDictionary
      ? registryOption(
          Reflect.get(options, "customElementRegistry"),
          executing("importNode", "Document"),
          "ImportNodeOptions",
        )
      : undefined;
    const isDeep = isDictionary
      ? Reflect.get(options, "selfOnly") !== true
      : Boolean(options);
    const clone = cloneOf(node, isDeep, this, fallback ?? null);
    adoptNode(clone, this);
    return clone;
  }

  getElementById(id: unknown): SNElement | null {
    return byId(String(id));
  }

  querySelector(selector: string): SNElement | null {
    return documentQuery(selector, "querySelector")[0] ?? null;
  }

  querySelectorAll(selector: string): NodeList {
    return nodeList(documentQuery(selector, "querySelectorAll"));
  }

  getElementsByTagName(name: string): HTMLCollection {
    return cachedList(this, `tag:${name}`, () =>
      elementCollection(() => documentElementsByTag(name), true),
    );
  }

  getElementsByClassName(names: string): HTMLCollection {
    return cachedList(this, `class:${names}`, () =>
      elementCollection(() => elementsByClass(html, names), true),
    );
  }

  getElementsByName(name: string): NodeList {
    return cachedList(this, `name:${name}`, () =>
      nodeList(
        () =>
          [...descendants(html)].filter(
            (element) => slots(element).attributes.get("name") === name,
          ),
        true,
      ),
    );
  }

  elementFromPoint(...args: Array<unknown>): SNElement | null {
    const hit = hitElement(
      ...pointArguments(args, "elementFromPoint", "Document"),
    );
    if (hit == null) return null;
    const found = retarget(hit, this);
    return found instanceof SNElement ? found : null;
  }

  execCommand(command: string, ...rest: Array<unknown>): boolean {
    return textHooks.command(
      command.toLowerCase(),
      rest[1] === undefined ? "" : String(rest[1]),
    );
  }

  getSelection(): Selection {
    return documentSelection(this);
  }

  caretPositionFromPoint(x: number, y: number): CaretPosition | null {
    const point = caretPoint(x, y);
    return point == null ? null : caretPosition(point[0], point[1]);
  }

  caretRangeFromPoint(x: number, y: number): Range | null {
    const point = caretPoint(x, y);
    if (point == null) return null;
    const range = new Range();
    range.setStart(point[0], point[1]);
    return range;
  }

  createEvent(name: unknown): Event {
    if (arguments.length === 0)
      throw new TypeError(
        "Failed to execute 'createEvent' on 'Document': 1 argument required, but only 0 present.",
      );
    const text = String(name);
    const found = LEGACY_EVENTS.get(text.toLowerCase()) ?? "";
    const type: unknown =
      typeof found === "string" ? Reflect.get(globalThis, found) : found;
    if (typeof type !== "function")
      throw new DOMException(
        `Failed to execute 'createEvent' on 'Document': The provided event type ('${text}') is invalid.`,
        "NotSupportedError",
      );
    const event =
      legacyEvent(found) ?? (Reflect.construct(type, [""]) as Event);
    eventSlot(event).isInitialized = false;
    return event;
  }

  override [EVENT_PARENT](event: Event): EventTarget | null {
    if (event.type === "load") return null;
    return frameWindows.get(this) ?? windowTarget;
  }
}

export function hitElement(x: number, y: number): SNElement | null {
  bridge.flush();
  const id = nativeHost()?.hitTest?.(x, y);
  return id == null ? null : (bridge.element(id) ?? null);
}

export function pointArguments(
  args: Array<unknown>,
  name: string,
  owner: string,
): [number, number] {
  if (args.length < 2)
    throw new TypeError(
      `Failed to execute '${name}' on '${owner}': 2 arguments required, but only ${args.length} present.`,
    );
  const [x, y] = args.slice(0, 2).map(Number);
  if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y))
    throw new TypeError(
      `Failed to execute '${name}' on '${owner}': The provided double value is non-finite.`,
    );
  return [x, y];
}

export function hitElements(x: number, y: number): Array<SNElement> {
  const ids = askCore({ op: "hits", x, y });
  const found: Array<SNElement> = [];
  if (Array.isArray(ids))
    for (const id of ids) {
      const element = bridge.element(Number(id));
      if (element instanceof SNElement) found.push(element);
    }
  return found;
}

function baseURL(): string {
  return nativeHost()?.url ?? nativeHost()?.baseURL ?? "about:blank";
}

const bases = watchElements("base");

const addresses = new WeakMap<SNDocument, string>();

export function setDocumentURL(owner: SNDocument, url: string): void {
  addresses.set(owner, url);
}

export function documentURL(owner: SNDocument): string {
  if (owner !== roots().document) return addresses.get(owner) ?? "about:blank";
  const location: unknown = Reflect.get(globalThis, "location");
  return location == null ? baseURL() : String(location);
}

export function documentBaseURI(owner = roots().document): string {
  const host = frameHosts.get(owner);
  const own = documentURL(owner);
  const address =
    host != null && isLocalURL(own) ? documentBaseURI(ownerOf(host)) : own;
  let first: SNElement | null = null;
  for (const base of bases)
    if (
      slots(base).namespaceURI === HTML_NAMESPACE &&
      slots(base).attributes.has("href") &&
      base.getRootNode() === owner &&
      (first == null ||
        (first.compareDocumentPosition(base) &
          NODE_CONSTANTS.DOCUMENT_POSITION_PRECEDING) !==
          0)
    )
      first = base;
  if (first == null) return address;
  let href: string;
  try {
    href = new URL(slots(first).attributes.get("href") ?? "", address).href;
  } catch {
    return "about:blank";
  }
  return isAllowedBase(first, href) ? href : address;
}

const baseChecks = new WeakMap<
  SNElement,
  { href: string; isAllowed: boolean }
>();

function isAllowedBase(base: SNElement, href: string): boolean {
  const known = baseChecks.get(base);
  if (known?.href === href) return known.isAllowed;
  const isAllowed = policyHooks.allowsURL(base, "base-uri", href);
  baseChecks.set(base, { href, isAllowed });
  return isAllowed;
}

const frameSources = { requested: (_element: SNElement): void => {} };

const attributeWatchers = new Map<
  string,
  (element: SNElement, name: string) => void
>();

export function watchAttributes(
  tag: string,
  listener: (element: SNElement, name: string) => void,
): void {
  attributeWatchers.set(tag, listener);
}

export function watchFrameSources(
  listener: (element: SNElement) => void,
): void {
  frameSources.requested = listener;
}

export function watchElements(tag: string): ElementSet {
  const found = watched.get(tag) ?? new ElementSet();
  watched.set(tag, found);
  return found;
}

export function createdIn<T>(owner: SNDocument | null, run: () => T): T {
  const previous = creating.owner;
  creating.owner = owner;
  try {
    return run();
  } finally {
    creating.owner = previous;
  }
}

export function registeredIn<T>(
  registry: object | null | undefined,
  run: () => T,
): T {
  const previous = creating.registry;
  creating.registry = registry;
  try {
    return run();
  } finally {
    creating.registry = previous;
  }
}

export function registryOf(node: SNElement | SNShadowRoot): object | null {
  const { registry } = slots(node);
  if (registry !== undefined) return registry;
  return isMainDocumentNode(node) ? (custom.hooks?.global() ?? null) : null;
}

export function registryOption(
  value: unknown,
  failure: string,
  dictionary: string,
): object | null | undefined {
  if (value === null) return null;
  if (value === undefined || value === custom.hooks?.global()) return;
  if (typeof value === "object" && custom.hooks?.isRegistry(value) === true)
    return value;
  throw new TypeError(
    `${failure}Failed to read the 'customElementRegistry' property from '${dictionary}': Failed to convert value to 'CustomElementRegistry'.`,
  );
}

function creationOptions(
  options: unknown,
  method: string,
): { customName: string | null; registry: object | null | undefined } {
  if (typeof options !== "object" || options == null)
    return { customName: null, registry: undefined };
  const registry = registryOption(
    Reflect.get(options, "customElementRegistry"),
    executing(method, "Document"),
    "ElementCreationOptions",
  );
  const is: unknown = Reflect.get(options, "is");
  return { customName: is == null ? null : String(is), registry };
}

export function isMainDocumentNode(node: object): boolean {
  return ownerOf(node) === roots().document;
}

export function createElement(
  name: string,
  isSynchronous = true,
  customName: string | null = null,
  namespace: string | null = HTML_NAMESPACE,
): SNElement {
  const element = createBareElement(name, namespace);
  if (creating.owner != null) setOwner(element, creating.owner);
  slots(element).customName = customName;
  slots(element).registry = creating.registry;
  custom.hooks?.created(element, isSynchronous);
  return element;
}

function emitCreation(element: SNElement, name: string): void {
  const { nodeId, namespaceURI } = slots(element);
  if (namespaceURI === HTML_NAMESPACE)
    bridge.emit(OP.createElement, nodeId, bridge.string(name));
  else
    bridge.emit(
      OP.createElementNS,
      nodeId,
      bridge.string(name),
      bridge.string(namespaceURI ?? ""),
    );
}

export function createBareElement(
  name: string,
  namespace: string | null = HTML_NAMESPACE,
): SNElement {
  const element = bridge.register(newElement(bridge.id(), name, namespace));
  watched.get(name)?.add(element);
  emitCreation(element, name);
  if (VALIDATED_TAGS.has(name)) {
    validated.add(element);
    markValidity();
  }
  return element;
}

export function createText(data: string): SNText {
  return new SNText(data);
}

export function createComment(data: string): SNComment {
  return new SNComment(data);
}

export function createInstruction(
  target: string,
  data: string,
): SNProcessingInstruction {
  const instruction = new SNProcessingInstruction(bridge.id(), target, data);
  bridge.emit(OP.createComment, slots(instruction).nodeId);
  return instruction;
}

function markupFragment(
  node: SNNode,
  context: SNElement | null,
  markup: string,
  failure: string,
): SNFragment {
  if (!isXMLOwned(node))
    return parseHTML(
      context,
      markup,
      "body",
      false,
      node instanceof SNShadowRoot ? node : context,
    );
  const owner = ownerOf(node);
  return parseXMLFragment(
    context ??
      createdIn(owner, () =>
        reacting(() => createElement("body", true, null, HTML_NAMESPACE)),
      ),
    markup,
    failure,
  );
}

selectionHooks.fragment = (start, markup) => {
  const node = start as SNNode | SNDocument;
  const owner = node instanceof SNDocument ? node : ownerOf(node);
  const parent = node instanceof SNElement ? node : nodeTree.parent(node);
  const element = parent instanceof SNElement ? parent : null;
  const isHTMLRoot =
    slots(owner).contentType === "text/html" &&
    element != null &&
    slots(element).namespaceURI === HTML_NAMESPACE &&
    slots(element).tag === "html";
  const context =
    element == null || isHTMLRoot
      ? createdIn(owner, () =>
          reacting(() => createElement("body", true, null, HTML_NAMESPACE)),
        )
      : element;
  if (slots(owner).contentType === "text/html")
    return parseHTML(context, markup, "body", false, context, true);
  return parseXMLFragment(
    context,
    markup,
    executing("createContextualFragment", "Range"),
  );
};

type Build = { isDeclarative: boolean; isScriptable: boolean };

export function parseHTML(
  context: SNElement | null,
  markup: string,
  fallback = "body",
  isDeclarative = false,
  scope: SNElement | SNShadowRoot | null = context,
  isScriptable = false,
): SNFragment {
  const parsed = parseFragment(
    defaultTreeAdapter.createElement(
      slots(context)?.tag ?? fallback,
      (context == null
        ? HTML_NAMESPACE
        : (slots(context).namespaceURI ?? "")) as parse5.NS,
      [],
    ),
    markup,
    {},
  );
  const owner =
    context == null
      ? null
      : slots(context).tag === "template"
        ? templateDocumentOf(ownerOf(context))
        : ownerOf(context);
  return createdIn(owner, () =>
    registeredIn(scope == null ? undefined : slots(scope).registry, () =>
      reacting(() => {
        const fragment = createFragment();
        if (owner != null) setOwner(fragment, owner);
        buildInto(fragment, parsed.childNodes, { isDeclarative, isScriptable });
        return fragment;
      }),
    ),
  );
}

function declaredShadow(
  host: SNElement,
  node: DefaultTreeAdapterMap["childNode"],
): ShadowRootInit | null {
  if (
    slots(host).shadow != null ||
    !canHost(host) ||
    !defaultTreeAdapter.isElementNode(node) ||
    node.tagName !== "template"
  )
    return null;
  const isSet = (name: string): boolean =>
    node.attrs.some((attribute) => attribute.name === name);
  const mode = node.attrs
    .find((attribute) => attribute.name === "shadowrootmode")
    ?.value.toLowerCase();
  if (mode !== "open" && mode !== "closed") return null;
  return {
    mode,
    delegatesFocus: isSet("shadowrootdelegatesfocus"),
    clonable: isSet("shadowrootclonable"),
    serializable: isSet("shadowrootserializable"),
    ...(isSet("shadowrootcustomelementregistry") && {
      customElementRegistry: null,
    }),
  };
}

function parsedAttributes(
  element: SNElement,
  attributes: Array<DefaultTreeAdapterMap["element"]["attrs"][number]>,
): void {
  for (const { name, value, prefix, namespace } of attributes) {
    const qualified =
      prefix == null || prefix === "" ? name : `${prefix}:${name}`;
    if (namespace != null && namespace !== "")
      slots(element).attributes.setNamespace(qualified, namespace);
    writeAttribute(element, attributeName(element, qualified), value);
  }
}

function parsedTag(name: string, namespace: string): string {
  return namespace === SVG_NAMESPACE && name === "fedropshadow"
    ? "feDropShadow"
    : name;
}

function parsedScript(element: SNElement, { isScriptable }: Build): void {
  if (isScriptable) parserInserted.add(element);
  else parserCreated(element);
}

function fromParsed(
  node: DefaultTreeAdapterMap["childNode"],
  build: Build,
): SNChild | null {
  if (defaultTreeAdapter.isTextNode(node)) return createText(node.value);
  if (defaultTreeAdapter.isCommentNode(node)) return createComment(node.data);
  if (!defaultTreeAdapter.isElementNode(node)) return null;
  const customName =
    node.attrs.find((attribute) => attribute.name === "is")?.value ?? null;
  const namespace: string = node.namespaceURI;
  const element = createElement(
    parsedTag(node.tagName, namespace),
    false,
    customName,
    namespace === "" ? null : namespace,
  );
  if (!build.isScriptable) watched.get("script")?.delete(element);
  if (node.tagName === "script") parsedScript(element, build);
  parsedAttributes(element, node.attrs);
  const children =
    "content" in node ? node.content.childNodes : node.childNodes;
  for (const child of children) {
    const declared = build.isDeclarative
      ? declaredShadow(element, child)
      : null;
    if (declared != null && "content" in child)
      buildDeclared(element, declared, child.content.childNodes, build);
    else buildChild(element, child, build);
  }
  return element;
}

function buildDeclared(
  host: SNElement,
  declared: ShadowRootInit,
  nodes: Array<DefaultTreeAdapterMap["childNode"]>,
  build: Build,
): void {
  const registry = declared.customElementRegistry === null ? null : undefined;
  const root = attachShadow(host, declared, registry);
  registeredIn(registry, () => {
    buildInto(root, nodes, build);
  });
}

function buildChild(
  element: SNElement,
  child: DefaultTreeAdapterMap["childNode"],
  build: Build,
): void {
  const content = templateContent(element);
  if (content == null) buildInto(element, [child], build);
  else
    createdIn(ownerOf(content), () => {
      registeredIn(undefined, () => {
        buildInto(content, [child], build);
      });
    });
}

export function buildInto(
  parent: SNParent,
  nodes: Array<DefaultTreeAdapterMap["childNode"]>,
  build: Build,
): void {
  for (const node of nodes) {
    const built = fromParsed(node, build);
    if (built == null) continue;
    insertNode(parent, built, null);
    if (
      build.isScriptable &&
      node.nodeName === "meta" &&
      parent instanceof SNElement &&
      slots(parent).tag === "head"
    )
      policyHooks.parsedMeta(built as SNElement);
  }
}

export function createFragment(): SNFragment {
  const fragment = new SNFragment(bridge.id());
  bridge.emit(OP.createFragment, slots(fragment).nodeId);
  return fragment;
}

export function cloneOf(
  node: SNNode,
  isDeep: boolean,
  owner = ownerOf(node),
  fallback = creating.fallback,
): SNChild | SNFragment {
  const previous = creating.fallback;
  creating.fallback = fallback;
  let clone: SNChild | SNFragment;
  try {
    clone = createdIn(owner, () => reacting(() => cloneNow(node, isDeep)));
  } finally {
    creating.fallback = previous;
  }
  if (foreign.isPresent) adoptNode(clone, owner);
  return clone;
}

function cloneLeaf(node: SNNode): SNChild | null {
  if (node instanceof Attr) return linked(cloneAttribute(node));
  if (node instanceof SNDocumentType)
    return linked(new SNDocumentType(node.name, node.publicId, node.systemId));
  if (node instanceof SNProcessingInstruction)
    return createInstruction(node.target, node.data);
  if (node instanceof SNText) return createText(node.data);
  if (node instanceof SNComment) return createComment(node.data);
  return null;
}

function copyElement(node: SNElement): SNElement {
  const { registry } = slots(node);
  return registeredIn(registry === null ? creating.fallback : registry, () =>
    createElement(
      slots(node).tag,
      false,
      slots(node).customName,
      slots(node).namespaceURI,
    ),
  );
}

function cloneNow(node: SNNode, isDeep: boolean): SNChild | SNFragment {
  const leaf = cloneLeaf(node);
  if (leaf != null) return leaf;
  if (node instanceof SNElement) {
    const copy = copyElement(node);
    slots(copy).prefix = slots(node).prefix;
    for (const [name, namespace] of slots(node).attributes.namespaces)
      slots(copy).attributes.setNamespace(name, namespace);
    for (const [name, value] of slots(node).attributes.entries())
      writeAttribute(copy, name, value);
    copyControlState(node, copy);
    scriptHooks.cloned(node, copy);
    const { shadow } = slots(node);
    if (shadow?.clonable === true) {
      const root = attachShadow(copy, shadow, slots(shadow).registry);
      copyChildren(shadow, root);
    }
    if (!isDeep) return copy;
    copyChildren(node, copy);
    const content = templateContent(node);
    const target = templateContent(copy);
    if (content != null && target != null)
      createdIn(ownerOf(target), () => {
        copyChildren(content, target);
      });
    return copy;
  }
  const copy = createFragment();
  if (isDeep) copyChildren(node, copy);
  return copy;
}

function copyChildren(from: SNNode, to: SNElement | SNFragment): void {
  for (const child of nodesOf(from)) {
    const copy = cloneNow(child, true) as SNChild;
    attach(to, copy, null);
    optionsInserted(copy);
    bridge.emit(OP.insert, slots(to).nodeId, slots(copy).nodeId, NONE);
  }
}

Object.setPrototypeOf(SNDocument.prototype, SNNode.prototype);
Object.defineProperty(SNDocument, "name", { value: "Document" });
Object.defineProperty(SNDocument.prototype, Symbol.toStringTag, {
  configurable: true,
  value: "Document",
});
export const HTMLDocument = defineInterface("HTMLDocument", SNDocument);

export function templateDocumentOf(owner: SNDocument): SNDocument {
  const found = inertDocuments.get(owner);
  if (found != null) return found;
  const isHTML = slots(owner).contentType === "text/html";
  const created = Reflect.construct<[], SNDocument>(
    SNDocument,
    [],
    isHTML ? HTMLDocument : SNDocument,
  );
  slots(created).contentType = isHTML ? "text/html" : "application/xml";
  slots(created).visibilityState = "hidden";
  inertDocuments.set(owner, created);
  inertDocuments.set(created, created);
  return created;
}
Object.defineProperties(
  SNDocument.prototype,
  handlerDescriptors(
    `${GLOBAL_EVENTS} ${ELEMENT_EVENTS} freeze pointerlockchange pointerlockerror prerenderingchange readystatechange resume visibilitychange`,
  ),
);
export const document = Reflect.construct<[], SNDocument>(
  SNDocument,
  [],
  HTMLDocument,
);
attachRangeDocument(document);

for (const [prototype, names] of [
  [
    SNElement.prototype,
    "after append before prepend remove replaceChildren replaceWith slot",
  ],
  [SNDocument.prototype, "append fullscreen prepend replaceChildren"],
  [SNFragment.prototype, "append prepend replaceChildren"],
  [SNCharacterData.prototype, "after before remove replaceWith"],
  [SNDocumentType.prototype, "after before remove replaceWith"],
] as const) {
  const unscopables = Object.create(null) as Record<string, boolean>;
  for (const name of names.split(" ")) unscopables[name] = true;
  Object.defineProperty(prototype, Symbol.unscopables, {
    value: unscopables,
    configurable: true,
  });
}

const doctype = new SNDocumentType("html", "", "");
slots(document).first = linked(doctype);
slots(document).last = html;
slots(doctype).next = html;
slots(html).prev = linked(doctype);
documentParents.set(doctype, document);
documentParents.set(html, document);

export function* documentNodes(
  owner: SNDocument = document,
): Generator<SNDocumentChild> {
  let child: SNDocumentChild | null = slots(owner).first;
  while (child != null) {
    const next: SNDocumentChild | null = slots(child).next;
    yield child;
    child = next;
  }
}

export function doctypeOf(owner: SNDocument = document): SNDocumentType | null {
  for (const child of documentNodes(owner))
    if (child instanceof SNDocumentType) return child;
  return null;
}

function linkDocumentChild(
  owner: SNDocument,
  node: SNDocumentChild,
  anchor: SNDocumentChild | null,
): void {
  const state = slots(owner);
  documentParents.set(node, owner);
  const previous = anchor == null ? state.last : slots(anchor).prev;
  slots(node).prev = previous;
  slots(node).next = anchor as SNChild | null;
  if (previous == null) state.first = node as SNChild;
  else slots(previous).next = node as SNChild;
  if (anchor == null) state.last = node as SNChild;
  else slots(anchor).prev = node as SNChild;
  if (node instanceof SNElement && owner !== roots().document) {
    setDocumentRoot(node, true, owner);
    const root = frameRoots.get(owner);
    if (root != null && !bridge.isGone(root))
      bridge.emit(OP.insert, root, slots(node).nodeId, NONE);
  }
  treeChanged();
  for (const hook of treeHooks.attached) hook(node);
}

function setDocumentRoot(
  element: SNElement,
  isRoot: boolean,
  owner = ownerOf(element),
): void {
  const state = isRoot
    ? DOCUMENT_ROOT_STATE | MODE_STATES[documentMode(owner)]
    : 0;
  if (slots(element).rootState === state) return;
  slots(element).rootState = state;
  emitState(element);
}

function unlinkDocumentChild(node: SNNode): void {
  const owner = documentParents.get(node);
  if (owner == null) return;
  for (const hook of treeHooks.detaching) hook(node);
  documentParents.delete(node);
  const state = slots(owner);
  const { prev, next } = slots(node);
  if (prev == null) state.first = next;
  else slots(prev).next = next;
  if (next == null) state.last = prev;
  else slots(next).prev = prev;
  slots(node).prev = null;
  slots(node).next = null;
  if (node instanceof SNElement) {
    setDocumentRoot(node, false);
    if (frameRoots.has(owner)) bridge.emit(OP.remove, slots(node).nodeId);
  }
  treeChanged();
}

function documentInsertError(message: string, context: string): DOMException {
  return new DOMException(`${context}${message}`, "HierarchyRequestError");
}

type DocumentCensus = {
  doctypes: number;
  elements: number;
  isDoctypeAfter: boolean;
  isElementAfter: boolean;
};

function censusOf(
  owner: SNDocument,
  anchor: SNNode | null,
  old: SNNode | null,
  isEmptied: boolean,
): DocumentCensus {
  const census = {
    doctypes: 0,
    elements: 0,
    isDoctypeAfter: false,
    isElementAfter: false,
  };
  if (isEmptied) return census;
  let isPast = false;
  for (const child of documentNodes(owner)) {
    isPast ||= child === old || child === anchor;
    if (child === old) continue;
    if (child instanceof SNDocumentType) {
      census.doctypes += 1;
      census.isDoctypeAfter = isPast;
    } else if (child instanceof SNElement) {
      census.elements += 1;
      census.isElementAfter = isPast;
    }
  }
  return census;
}

const FORBIDDEN_IN_DOCUMENT = new Set([TEXT_NODE, 2, 4, 9]);

function checkAdded(
  node: SNNode,
  census: DocumentCensus,
  isFragment: boolean,
  context: string,
): void {
  if (FORBIDDEN_IN_DOCUMENT.has(node.nodeType))
    throw documentInsertError(
      `Nodes of type '${isFragment ? "#document-fragment" : nodeNameOf(node)}' may not be inserted inside nodes of type '#document'.`,
      context,
    );
  if (node instanceof SNDocumentType) {
    census.doctypes += 1;
    if (!isFragment && census.elements > 0 && !census.isElementAfter)
      throw documentInsertError(
        "Can't insert a doctype after the root element.",
        context,
      );
  }
  if (!(node instanceof SNElement)) return;
  census.elements += 1;
  if (census.isDoctypeAfter)
    throw documentInsertError(
      "Can't insert an element before a doctype.",
      context,
    );
}

export function checkDocumentInsert(
  owner: SNDocument,
  items: Array<SNNode>,
  anchor: SNNode | null,
  old: SNNode | null,
  context: string,
  isEmptied = false,
): void {
  const single = items.length === 1 ? items[0] : undefined;
  if (old != null && single?.nodeType === old.nodeType) return;
  const isFragment = single instanceof SNFragment;
  const census = censusOf(owner, anchor, old, isEmptied);
  const added = isFragment ? [...nodesOf(single)] : items;
  for (const node of added) checkAdded(node, census, isFragment, context);
  if (census.elements > 1 || census.doctypes > 1)
    throw documentInsertError(
      `Only one ${census.elements > 1 ? "element" : "doctype"} on document allowed.`,
      context,
    );
}

function documentItems(items: Array<SNNode>): Array<SNDocumentChild> {
  const nodes: Array<SNDocumentChild> = [];
  for (const item of items)
    if (item instanceof SNFragment) {
      const children = [...nodesOf(item)];
      for (const child of children) removeNode(child);
      nodes.push(...children);
    } else nodes.push(linked(item));
  return nodes;
}

function leaveAnyParent(node: SNDocumentChild): void {
  if (slots(node).parent == null) unlinkDocumentChild(node);
  else removeNode(linked(node));
}

function linkIntoDocument(
  owner: SNDocument,
  items: Array<SNNode>,
  anchor: SNNode | null,
  old: SNDocumentChild | null,
): void {
  const nodes = documentItems(items);
  let reference = anchor == null ? null : linked(anchor);
  while (reference != null && nodes.includes(reference))
    reference = slots(reference).next;
  const previous =
    reference == null ? slots(owner).last : slots(reference).prev;
  if (old != null && reference === old) reference = slots(old).next;
  for (const node of nodes) leaveAnyParent(node);
  if (old != null) leaveAnyParent(old);
  if (reference != null && documentParents.get(reference) !== owner)
    throw notReference(insertion.context);
  checkDocumentInsert(owner, nodes, reference, null, insertion.context);
  for (const node of nodes) {
    adoptInto(node, owner);
    linkDocumentChild(owner, node, reference);
    rangesInserted(node, owner);
    if (node instanceof SNElement) styleChanged(node);
  }
  queueChildList(
    owner,
    nodes,
    old == null ? [] : [old],
    previous === old ? null : previous,
    reference,
  );
}

export function insertIntoDocument(
  owner: SNDocument,
  items: Array<SNNode>,
  anchor: SNNode | null,
  context: string,
  old: SNDocumentChild | null = null,
): void {
  for (const item of items)
    if (item instanceof SNDocument || slots(item).kind === "attribute")
      throw documentInsertError(
        `Nodes of type '${item.nodeName}' may not be inserted inside nodes of type '#document'.`,
        context,
      );
  checkDocumentInsert(owner, items, anchor, old, context);
  if (old === roots().html)
    throw new DOMException(
      `${context}The document element cannot be replaced.`,
      "NotSupportedError",
    );
  during(context, () => {
    reacting(() => {
      linkIntoDocument(owner, items, anchor, old);
    });
  });
}

function removeFromDocument(
  owner: SNDocument,
  node: SNNode,
  method: string,
): void {
  if (node === roots().html)
    throw new DOMException(
      `${executing(method, "Node")}The document element cannot be removed.`,
      "NotSupportedError",
    );
  const { prev, next } = slots(node);
  removing(node, owner);
  unlinkDocumentChild(node);
  queueChildList(owner, [], [node], prev, next);
}

function roots(): {
  html: SNElement;
  body: SNElement;
  head: SNElement;
  document: SNDocument;
} {
  return { html, body, head, document };
}

function scrollerOf(element: SNElement): SNElement | null {
  if (hostedFrames.has(element)) return null;
  const owner = ownerOf(element);
  const host = frameHosts.get(owner);
  return host != null && element === viewportElement(owner) ? host : element;
}

function scrolledBy(element: SNElement): SNElement | null {
  const scroller = scrollerOf(element);
  if (scroller == null || isTextControl(scroller)) return scroller;
  const id = slots(scroller).nodeId;
  return textQuery({ op: "scrolls", id }) === false ? null : scroller;
}

function scrollPositionOf(element: SNElement): { x: number; y: number } {
  bridge.flush();
  const scroller = scrollerOf(element);
  return scroller == null ? { x: 0, y: 0 } : slots(scroller).scrollPosition;
}

function lengthOf(value: string, basis: number): number {
  const calc = /^calc\((-?[\d.]+)% ([+-]) ([\d.]+)px\)$/.exec(value);
  if (calc != null)
    return (
      (Number(calc[1]) / 100) * basis +
      (calc[2] === "-" ? -1 : 1) * Number(calc[3])
    );
  const number = Number(value.replace(/(?:px|%)$/, ""));
  if (Number.isNaN(number)) return 0;
  return value.endsWith("%") ? (number / 100) * basis : number;
}

type Landing = {
  id: number;
  x?: number;
  y?: number;
  block: number | null;
  inline: number | null;
  deferred?: boolean;
  removed?: boolean;
};

type Targets = Pick<Landing, "block" | "inline">;

type SnapRequest =
  | { kind: "end"; x: boolean; y: boolean }
  | { kind: "displacement" | "page"; dx: number; dy: number };

const snapEvents = new WeakMap<
  SNElement,
  { changing: string | null; change: string | null }
>();

const gestures = new WeakMap<SNElement, { x: number; y: number }>();

const frames: {
  index: number;
  lag: number;
  isInside: boolean;
  isRequested: boolean;
  isWatchingSkips: boolean;
  queue: Array<{ at: number; target: EventTarget; event: Event }>;
} = {
  index: 0,
  lag: 0,
  isInside: false,
  isRequested: false,
  isWatchingSkips: false,
  queue: [],
};

function requestFrame(): void {
  if (frames.isRequested || !("requestAnimationFrame" in globalThis)) return;
  frames.isRequested = true;
  requestAnimationFrame(() => {
    frames.isRequested = false;
    beginFrame();
  });
}

const fixup = { isPending: false, isPosted: false };

function canKeepFocus(element: SNElement): boolean {
  const isOpenDialog =
    slots(element).tag === "dialog" && slots(element).attributes.has("open");
  if (!(isOpenDialog || isFocusable(element)) || !isRendered(element))
    return false;
  for (
    let current: SNElement = element, parent = nodeTree.element(current);
    parent != null;
    current = parent, parent = nodeTree.element(parent)
  )
    if (
      slots(parent).tag === "details" &&
      !slots(parent).attributes.has("open") &&
      detailsOf(current) !== parent
    )
      return false;
  return (
    computedOf(element, "display") !== "contents" &&
    computedOf(element, "visibility") === "visible"
  );
}

function fixFocus(): void {
  fixup.isPending = false;
  const element = focus.element;
  if (element != null && !canKeepFocus(element)) focusElement(null, false);
}

function scheduleFocusFixup(): void {
  if (focus.element == null || fixup.isPending) return;
  fixup.isPending = true;
  requestFrame();
}

function layoutRead(): void {
  if (!fixup.isPending || fixup.isPosted) return;
  fixup.isPosted = true;
  setTimeout(() => {
    fixup.isPosted = false;
    if (fixup.isPending) fixFocus();
  }, 0);
}

const frameTasks: Array<() => void> = [];
const laterTasks: Array<() => void> = [];

export function beginFrame(): void {
  didBeginFrame();
}

export function didBeginFrame(): boolean {
  let hasRun = fixup.isPending;
  if (fixup.isPending) fixFocus();
  if (frames.isWatchingSkips) {
    const skips = askCore({ op: "skips" }) as Skips | null;
    if (skips != null) {
      hasRun ||= skips.changes.length > 0;
      dispatchSkips(skips);
    }
  }
  if (!frames.isInside) {
    frames.isInside = true;
    frames.index += 1;
    setTimeout(endFrame, 0);
  }
  const due = frames.queue.filter(({ at }) => at <= frames.index);
  frames.queue = frames.queue.filter(({ at }) => at > frames.index);
  for (const { target, event } of due) dispatch(target, event);
  const tasks = frameTasks.splice(0);
  for (const task of tasks) task();
  if (frames.queue.length > 0) requestFrame();
  return hasRun || due.length > 0 || tasks.length > 0;
}

export function inNextFrame(task: () => void): void {
  (frames.isInside ? laterTasks : frameTasks).push(task);
  requestFrame();
}

const frameEnd: Array<() => void> = [];

export function afterFrame(callback: () => void): void {
  frameEnd.push(callback);
  if (!frames.isInside) requestFrame();
}

export function endFrame(): void {
  frames.isInside = false;
  if (laterTasks.length > 0) {
    frameTasks.push(...laterTasks.splice(0));
    requestFrame();
  }
  for (const callback of frameEnd.splice(0)) callback();
}

function queueEvent(target: EventTarget, event: Event, at: number): void {
  const isQueued = frames.queue.some(
    (queued) =>
      queued.at === at &&
      queued.target === target &&
      queued.event.type === event.type,
  );
  if (isQueued) return;
  trust(event);
  frames.queue.push({ at, target, event });
  requestFrame();
}

function scrollTarget(scroller: SNElement): EventTarget {
  return scroller === roots().html
    ? roots().document
    : (hostedFrames.get(scroller) ?? scroller);
}

function queueScroll(
  scroller: SNElement,
  type: "scroll" | "scrollend",
  at: number,
): void {
  const target = scrollTarget(scroller);
  queueEvent(target, new Event(type, { bubbles: target !== scroller }), at);
}

export function pseudoNodeOf(element: SNElement, tag: string): number | null {
  const found = askCore({ op: "pseudo", id: slots(element).nodeId, tag });
  return typeof found === "number" ? found : null;
}

export function isContentSkipped(element: SNElement): boolean {
  return askCore({ op: "skipped", id: slots(element).nodeId }) === true;
}

export function viewportState(update?: {
  overlays: boolean;
  keyboard: Array<number>;
}): { fit: string; widget: string; keyboard: string } | null {
  return askCore({ op: "viewport", ...update }) as {
    fit: string;
    widget: string;
    keyboard: string;
  } | null;
}

function askCore(request: Record<string, unknown>): unknown {
  const host = nativeHost();
  if (host?.animations == null) return null;
  bridge.flush();
  return JSON.parse(host.animations(JSON.stringify(request))) as unknown;
}

function queueSnap(
  scroller: SNElement,
  type: "scrollsnapchanging" | "scrollsnapchange",
  landing: Targets,
  at: number,
): void {
  const element = (id: number | null): SNElement | null =>
    id == null ? null : (bridge.element(id) ?? null);
  const target = scrollTarget(scroller);
  const event = createSnapEvent(type, {
    bubbles: target !== scroller,
    snapTargetBlock: element(landing.block),
    snapTargetInline: element(landing.inline),
  });
  queueEvent(target, event, at);
}

function snapState(scroller: SNElement): {
  changing: string | null;
  change: string | null;
} {
  const state = snapEvents.get(scroller) ?? { changing: null, change: null };
  snapEvents.set(scroller, state);
  return state;
}

function snapChanging(scroller: SNElement, landing: Targets, at: number): void {
  const state = snapState(scroller);
  const key = `${landing.block} ${landing.inline}`;
  if (state.changing === key) return;
  state.changing = key;
  queueSnap(scroller, "scrollsnapchanging", landing, at);
}

function snapChange(scroller: SNElement, landing: Targets, at: number): void {
  snapChanging(scroller, landing, at);
  const state = snapState(scroller);
  const key = `${landing.block} ${landing.inline}`;
  if (state.change === key) return;
  state.change = key;
  queueSnap(scroller, "scrollsnapchange", landing, at);
}

function deviceScale(): number {
  return Number(Reflect.get(globalThis, "devicePixelRatio")) || 1;
}

function zoomedInt(value: number, isViewport: boolean): number {
  const scale = deviceScale();
  if (scale === 1) return Math.round(value);
  if (isViewport) return Math.trunc(Math.ceil(value * scale - 1e-3) / scale);
  const device = Math.round(value * scale);
  return Math.trunc((device + Math.sign(device)) / scale);
}

function floorDevicePixel(value: number): number {
  const scale = deviceScale();
  return Math.floor(value * scale + 1e-3) / scale;
}

function devicePixel(value: number): number {
  const scale = deviceScale();
  return Math.fround(Math.round(value * scale) / scale);
}

export function frameViewport(
  owner: SNDocument,
): [x: number, y: number, width: number, height: number] {
  const host = frameHosts.get(owner);
  if (host?.isConnected !== true) return [0, 0, 0, 0];
  bridge.flush();
  layoutRead();
  const [x = 0, y = 0, width = 0, height = 0] =
    nativeHost()?.rect?.(slots(host).nodeId) ?? [];
  const sides = (side: "top" | "right" | "bottom" | "left"): number => {
    const padding = Number(
      computedOf(host, `padding-${side}`).replace("px", ""),
    );
    return borderOf(host, side) + (Number.isNaN(padding) ? 0 : padding);
  };
  return [
    x + sides("left"),
    y + sides("top"),
    Math.max(0, width - sides("left") - sides("right")),
    Math.max(0, height - sides("top") - sides("bottom")),
  ];
}

export function viewportElement(owner: SNDocument): SNElement | null {
  return documentMode(owner) === "quirks" ? owner.body : owner.documentElement;
}

function scrollSize(element: SNElement): [number, number, number, number] {
  if (hostedFrames.has(element)) return [0, 0, 0, 0];
  const owner = ownerOf(element);
  const host = frameHosts.get(owner);
  if (host == null || element !== viewportElement(owner))
    return contentSize(element);
  const [width, height, x, y] = contentSize(host);
  const [clientWidth, clientHeight] = clientSize(host);
  const [innerWidth = 0, innerHeight = 0] = frameViewport(owner).slice(2);
  return [
    width - clientWidth + innerWidth,
    height - clientHeight + innerHeight,
    x,
    y,
  ];
}

function clientSize(element: SNElement): [width: number, height: number] {
  const viewport = nativeHost()?.viewport?.();
  if (viewport != null && element === roots().html) {
    const [width = 0, height = 0] = viewport;
    return [width, height];
  }
  const owner = ownerOf(element);
  if (frameHosts.has(owner) && element === viewportElement(owner)) {
    const [width = 0, height = 0] = frameViewport(owner).slice(2);
    return [width, height];
  }
  if (!isConnectedAnywhere(element)) return [0, 0];
  layoutRead();
  return (
    textQuery<[number, number]>({
      op: "client",
      id: slots(element).nodeId,
    }) ?? [0, 0]
  );
}

type Smooth = {
  from: { x: number; y: number };
  to: { x: number; y: number };
  start: number | null;
  duration: number;
  landing: Landing | null;
};

const smoothScrolls = new Map<SNElement, Smooth>();

const SMOOTH_CURVE = [0.42, 0, 0.58, 1] as const;
const SMOOTH_MAX_SECONDS = 0.7;

function isSmooth(scroller: SNElement, behavior: string | undefined): boolean {
  if (behavior === "smooth") return true;
  if (behavior === "instant") return false;
  return computedOf(scroller, "scroll-behavior") === "smooth";
}

function bezier(a: number, b: number, t: number): number {
  return 3 * a * (1 - t) * (1 - t) * t + 3 * b * (1 - t) * t * t + t * t * t;
}

function easeInOut(progress: number): number {
  const [x1, y1, x2, y2] = SMOOTH_CURVE;
  let low = 0;
  let high = 1;
  let t = progress;
  for (let step = 0; step < 32; step++) {
    const x = bezier(x1, x2, t);
    if (Math.abs(x - progress) < 1e-7) break;
    if (x < progress) low = t;
    else high = t;
    t = (low + high) / 2;
  }
  return bezier(y1, y2, t);
}

function smoothDuration(
  from: { x: number; y: number },
  to: { x: number; y: number },
): number {
  const delta =
    Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) * deviceScale();
  return Math.min(Math.sqrt(delta) / 60, SMOOTH_MAX_SECONDS) * 1000;
}

function moveScroller(
  scroller: SNElement,
  position: { x: number; y: number },
): void {
  slots(scroller).scrollPosition = position;
  nativeHost()?.scrollTo?.(slots(scroller).nodeId, position.x, position.y);
}

function stepSmoothScrolls(): void {
  const now = animation.animator?.now() ?? performance.now();
  for (const [scroller, smooth] of smoothScrolls) {
    smooth.start ??= now;
    const progress =
      smooth.duration <= 0
        ? 1
        : Math.min(1, (now - smooth.start) / smooth.duration);
    const eased = easeInOut(progress);
    const at = frames.index;
    const position =
      progress >= 1
        ? smooth.to
        : {
            x: devicePixel(
              smooth.from.x + (smooth.to.x - smooth.from.x) * eased,
            ),
            y: devicePixel(
              smooth.from.y + (smooth.to.y - smooth.from.y) * eased,
            ),
          };
    const { x, y } = slots(scroller).scrollPosition;
    if (position.x !== x || position.y !== y) {
      moveScroller(scroller, position);
      queueScroll(scroller, "scroll", at);
    }
    if (progress < 1) continue;
    smoothScrolls.delete(scroller);
    if (smooth.landing != null) {
      snapChanging(scroller, smooth.landing, at);
      snapChange(scroller, smooth.landing, at);
    }
    queueScroll(scroller, "scrollend", at);
  }
  if (smoothScrolls.size > 0) inNextFrame(stepSmoothScrolls);
}

function scrollWith(
  scroller: SNElement,
  target: { x: number; y: number },
  request: SnapRequest,
  behavior?: string,
): void {
  const from = request.kind === "end" ? target : slots(scroller).scrollPosition;
  const landing = askCore({
    op: "snap",
    id: slots(scroller).nodeId,
    left: from.x,
    top: from.y,
    ...request,
  }) as Landing | null;
  const end =
    landing?.x == null || landing.y == null
      ? target
      : { x: landing.x, y: landing.y };
  const [width, height, exactX, exactY] = contentSize(scroller);
  const [clientWidth, clientHeight] = clientSize(scroller);
  const [originX, originY] = [
    floorDevicePixel(exactX),
    floorDevicePixel(exactY),
  ];
  const position = {
    x: Math.fround(
      Math.max(
        0 - originX,
        Math.min(
          devicePixel(end.x),
          devicePixel(width) - devicePixel(clientWidth) - originX,
        ),
      ),
    ),
    y: Math.fround(
      Math.max(
        0 - originY,
        Math.min(
          devicePixel(end.y),
          devicePixel(height) - devicePixel(clientHeight) - originY,
        ),
      ),
    ),
  };
  const current = slots(scroller).scrollPosition;
  if (isSmooth(scroller, behavior)) {
    const running = smoothScrolls.get(scroller);
    if (running?.to.x === position.x && running.to.y === position.y) return;
    if (position.x === current.x && position.y === current.y) {
      smoothScrolls.delete(scroller);
      return;
    }
    if (smoothScrolls.size === 0) inNextFrame(stepSmoothScrolls);
    smoothScrolls.set(scroller, {
      from: current,
      to: position,
      start: null,
      duration: smoothDuration(current, position),
      landing,
    });
    return;
  }
  smoothScrolls.delete(scroller);
  const isMoving = position.x !== current.x || position.y !== current.y;
  if (!isMoving) return;
  moveScroller(scroller, position);
  const at = frames.index + 1 + frames.lag;
  if (landing != null) snapChanging(scroller, landing, at);
  queueScroll(scroller, "scroll", at);
  if (landing != null) snapChange(scroller, landing, at);
  queueScroll(scroller, "scrollend", at);
}

function didSnapTo(scroller: SNElement, landing: Landing): boolean {
  const { x, y } = slots(scroller).scrollPosition;
  const left = landing.x == null ? x : devicePixel(landing.x);
  const top = landing.y == null ? y : devicePixel(landing.y);
  if (left === x && top === y) return false;
  slots(scroller).scrollPosition = { x: left, y: top };
  nativeHost()?.scrollTo?.(slots(scroller).nodeId, left, top);
  return true;
}

function resnapScroller(
  scroller: SNElement,
  landing: Landing,
  at: number,
  scrollAt: number,
  anchoredAt?: number,
): void {
  if (landing.removed === true) {
    snapEvents.delete(scroller);
    queueSnap(scroller, "scrollsnapchange", landing, at);
    return;
  }
  if (!snapEvents.has(scroller))
    snapEvents.set(scroller, {
      changing: landing.x == null ? null : `${landing.block} ${landing.inline}`,
      change: null,
    });
  const isMoving = didSnapTo(scroller, landing) || anchoredAt != null;
  if (anchoredAt != null) {
    const target = scrollTarget(scroller);
    frames.queue = frames.queue.filter(
      (queued) =>
        queued.at !== anchoredAt ||
        queued.target !== target ||
        queued.event.type !== "scroll",
    );
  }
  if (landing.deferred === true) snapChange(scroller, landing, at);
  else snapChanging(scroller, landing, at);
  if (isMoving) queueScroll(scroller, "scroll", scrollAt);
  snapChange(scroller, landing, at);
  if (isMoving) queueScroll(scroller, "scrollend", scrollAt);
}

async function shapeAccess(url: string): Promise<void> {
  const allow = (isAllowed: boolean): void => {
    askCore({ op: "shapeAccess", url, allowed: isAllowed });
  };
  const { location } = globalThis as { location?: Location };
  let resolved: URL | null = null;
  try {
    resolved = new URL(url, roots().document.baseURI);
  } catch {}
  if (
    resolved == null ||
    location == null ||
    resolved.protocol === "data:" ||
    resolved.origin === location.origin
  ) {
    allow(true);
    return;
  }
  try {
    await internalFetch(resolved);
    allow(true);
  } catch {
    allow(false);
  }
}

function settle(isScheduled: boolean): Map<SNElement, number> {
  const settled = askCore({ op: "settled" }) as {
    anchored: Array<{ id: number; x: number; y: number }>;
    shapes: Array<string>;
    skips: Skips;
  } | null;
  if (settled == null) return new Map();
  for (const url of settled.shapes) void shapeAccess(url);
  const anchored = applyAnchoring(isScheduled, settled.anchored);
  dispatchSkips(settled.skips);
  return anchored;
}

type Skips = { watching: boolean; changes: Array<[number, boolean]> };

function dispatchSkips({ watching, changes }: Skips): void {
  frames.isWatchingSkips = watching;
  for (const [id, isSkipped] of changes) {
    const target = bridge.element(id);
    if (target == null || !isConnectedAnywhere(target)) continue;
    const event = new ContentVisibilityAutoStateChangeEvent(
      "contentvisibilityautostatechange",
      { bubbles: true, cancelable: true, skipped: isSkipped },
    );
    queueEvent(target, event, frames.index + 1);
  }
}

function applyAnchoring(
  isScheduled: boolean,
  adjusted: Array<{ id: number; x: number; y: number }>,
): Map<SNElement, number> {
  const anchored = new Map<SNElement, number>();
  if (adjusted.length === 0) return anchored;
  const at =
    isScheduled || frames.isInside
      ? frames.index + (isScheduled && !frames.isInside ? 2 : 1)
      : frames.index + 2;
  for (const { id, x, y } of adjusted) {
    const scroller = id === 0 ? html : bridge.element(id);
    if (scroller?.isConnected !== true) continue;
    slots(scroller).scrollPosition = { x, y };
    nativeHost()?.scrollTo?.(slots(scroller).nodeId, x, y);
    queueScroll(scroller, "scroll", at);
    anchored.set(scroller, at);
  }
  return anchored;
}

function resnap(isScheduled: boolean, anchored: Map<SNElement, number>): void {
  const landings = askCore({ op: "resnap" });
  if (!Array.isArray(landings)) return;
  const at = frames.index + (isScheduled && !frames.isInside ? 2 : 1);
  const deferredAt = isScheduled || frames.isInside ? at : frames.index + 2;
  for (const landing of landings as Array<Landing>) {
    const scroller = landing.id === 0 ? html : bridge.element(landing.id);
    if (scroller?.isConnected === true)
      resnapScroller(
        scroller,
        landing,
        at,
        landing.deferred === true ? deferredAt : at,
        anchored.get(scroller),
      );
  }
}

export function setFragmentTarget(target: SNElement | null): void {
  askCore({ op: "snapTarget", target: slots(target)?.nodeId ?? null });
  bridge.unsettle();
}

export function scrollToFragment(
  target: SNElement | null,
  isTop: boolean,
  scroller: SNElement | null = html,
): void {
  setFragmentTarget(target);
  frames.lag = frames.isInside ? 0 : 1;
  if (target != null) {
    target.scrollIntoView();
    askCore({ op: "scrollPinTarget", target: slots(target).nodeId });
  } else if (isTop) scroller?.scrollTo(0, 0);
  frames.lag = 0;
}

type ScrollAlignment = "start" | "center" | "end" | "nearest";

const SCROLLING = new Set(["auto", "scroll"]);

function rectFrom(
  left: number,
  top: number,
  right: number,
  bottom: number,
): DOMRectLike {
  return {
    x: left,
    y: top,
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

function scrollport(element: SNElement): DOMRectLike {
  const box = element.getBoundingClientRect();
  return rectFrom(
    box.left + borderOf(element, "left"),
    box.top + borderOf(element, "top"),
    box.right - borderOf(element, "right"),
    box.bottom - borderOf(element, "bottom"),
  );
}

function pageBody(): SNElement | null {
  const isGiven = ["overflow-x", "overflow-y"].every(
    (name) => computedOf(html, name) === "visible",
  );
  return isGiven ? bodyOf(document) : null;
}

export function scrollports(
  element: SNElement,
): Array<[SNElement, DOMRectLike]> {
  bridge.flush();
  const out: Array<[SNElement, DOMRectLike]> = [];
  const page = pageBody();
  let current = flatParentElement(element);
  while (current != null && current !== page && current !== html) {
    if (slots(current).attributes.has("data-nativium-surface")) return out;
    if (
      computedOf(current, "display") !== "contents" &&
      (SCROLLING.has(computedOf(current, "overflow-x")) ||
        SCROLLING.has(computedOf(current, "overflow-y")))
    )
      out.push([current, scrollport(current)]);
    if (dialogs.layer.includes(current)) return out;
    current = flatParentElement(current);
  }
  const [width = 0, height = 0] = nativeHost()?.viewport?.() ?? [];
  out.push([html, rectFrom(0, 0, width, height)]);
  return out;
}

function scrollTargeted(
  scroller: SNElement,
  target: SNElement,
  dx: number,
  dy: number,
  isFocus = false,
  behavior?: string,
): void {
  const { scrollLeft, scrollTop } = scroller;
  if (dx !== 0 || dy !== 0)
    scroller.scrollTo({
      left: scrollLeft + dx,
      top: scrollTop + dy,
      ...(behavior != null && { behavior }),
    });
  if (
    isFocus ||
    scroller.scrollLeft !== scrollLeft ||
    scroller.scrollTop !== scrollTop
  )
    askCore({
      op: "scrollPinWithin",
      scroller: slots(scroller).nodeId,
      target: slots(target).nodeId,
    });
}

function revealIn(
  element: SNElement,
  block: ScrollAlignment,
  inline: ScrollAlignment,
  limit: SNElement | null,
  behavior?: string,
): void {
  const margin = SIDES.map((side) =>
    lengthOf(computedOf(element, `scroll-margin-${side}`), 0),
  );
  for (const [scroller, port] of scrollports(element)) {
    const box = element.getBoundingClientRect();
    const [dx, dy] = alignTo(scroller, port, box, margin, block, inline);
    scrollTargeted(scroller, element, dx, dy, false, behavior);
    if (scroller === limit) return;
  }
}

function alignTo(
  scroller: SNElement,
  port: DOMRectLike,
  box: DOMRectLike,
  margin: Array<number>,
  block: ScrollAlignment,
  inline: ScrollAlignment,
): [number, number] {
  const target = rectFrom(
    box.left - (margin[3] ?? 0),
    box.top - (margin[0] ?? 0),
    box.right + (margin[1] ?? 0),
    box.bottom + (margin[2] ?? 0),
  );
  const padding = SIDES.map((side, index) =>
    lengthOf(
      computedOf(scroller, `scroll-padding-${side}`),
      index % 2 === 0 ? port.height : port.width,
    ),
  );
  return [
    alignment(
      target.left,
      target.right,
      port.left + (padding[3] ?? 0),
      port.right - (padding[1] ?? 0),
      inline,
    ),
    alignment(
      target.top,
      target.bottom,
      port.top + (padding[0] ?? 0),
      port.bottom - (padding[2] ?? 0),
      block,
    ),
  ];
}

function revealColumn(owner: SNElement, column: ColumnTarget): void {
  const port = scrollport(owner);
  const [x = 0, y = 0, width = 0, height = 0] = column.rect;
  const [block, inline] = column.align;
  const [dx, dy] = alignTo(
    owner,
    port,
    rectFrom(x, y, x + width, y + height),
    column.margin,
    snapAlignment(block),
    snapAlignment(inline),
  );
  if (dx !== 0 || dy !== 0)
    owner.scrollTo(owner.scrollLeft + dx, owner.scrollTop + dy);
}

type ColumnTarget = {
  rect: Array<number>;
  margin: Array<number>;
  align: [string, string];
};

type ScrollPseudoHit =
  | {
      kind: "button";
      owner: number;
      node: number;
      side: number | null;
      disabled: boolean;
    }
  | {
      kind: "marker";
      owner: number;
      node: number;
      scroller: number;
      tabs: boolean;
      markers: Array<number>;
      selected: number | null;
      column: ColumnTarget | null;
    };

const PAGE_FRACTION = 0.875;
const SIDE_STEPS: Array<[number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

function scrollPseudoAt(point: Point): ScrollPseudoHit | null {
  return askCore({
    op: "scrollPseudo",
    x: point.x,
    y: point.y,
  }) as ScrollPseudoHit | null;
}

function scrollPseudoOf(node: number): ScrollPseudoHit | null {
  return askCore({ op: "scrollPseudo", node }) as ScrollPseudoHit | null;
}

function scrollPseudoHolder(hit: ScrollPseudoHit): SNElement | null {
  return elementById(hit.kind === "marker" ? hit.scroller : hit.owner) ?? null;
}

function setPseudoFocus(node: number | null): void {
  focus.pseudo = node;
  askCore({ op: "scrollFocus", node, bits: node == null ? 0 : focusBits() });
}

function focusScrollPseudo(
  holder: SNElement,
  node: number,
  isKeyboard: boolean,
): void {
  if (focus.element !== holder) focusElement(holder, false, isKeyboard, true);
  if (focus.element !== holder) return;
  if (isKeyboard) focus.isPointer = false;
  setFocusState(holder, 0);
  setPseudoFocus(node);
}

const ARROW_SIDES: Record<string, number> = {
  ArrowUp: 0,
  ArrowRight: 1,
  ArrowDown: 2,
  ArrowLeft: 3,
};

function isForwardSide(holder: SNElement, side: number): boolean {
  const mode = computedOf(holder, "writing-mode");
  const isRtl = computedOf(holder, "direction") === "rtl";
  if (mode === "horizontal-tb") {
    if (side === 0 || side === 2) return side === 2;
    return (side === 1) !== isRtl;
  }
  if (side === 1 || side === 3)
    return (side === 1) === (mode === "vertical-lr" || mode === "sideways-lr");
  return (side === 2) !== (isRtl !== (mode === "sideways-lr"));
}

function didScrollPseudoKey(key: string): boolean {
  const hit = focus.pseudo == null ? null : scrollPseudoOf(focus.pseudo);
  if (hit == null) return false;
  if (key === "Enter" || key === " ") {
    activateScrollPseudo(hit, true);
    return true;
  }
  const side = ARROW_SIDES[key];
  if (side == null || hit.kind !== "marker") return false;
  const holder = scrollPseudoHolder(hit);
  const { markers, selected } = hit;
  const at = selected == null ? -1 : markers.indexOf(selected);
  if (holder == null || at === -1) return true;
  const step = isForwardSide(holder, side) ? 1 : markers.length - 1;
  const next = markers[(at + step) % markers.length];
  const target = next == null ? null : scrollPseudoOf(next);
  if (target != null) activateScrollPseudo(target, true);
  return true;
}

function snapAlignment(value: string | undefined): ScrollAlignment {
  return value === "center" || value === "end" ? value : "start";
}

function activateScrollPseudo(hit: ScrollPseudoHit, isKeyboard: boolean): void {
  const owner = elementById(hit.owner);
  const holder = scrollPseudoHolder(hit);
  if (owner == null || holder == null) return;
  if (hit.kind === "button") {
    if (hit.disabled || hit.side == null) return;
    const [dx = 0, dy = 0] = SIDE_STEPS[hit.side] ?? [];
    const [width = 0, height = 0] = clientSize(owner);
    const step = (length: number): number =>
      Math.max(Math.trunc(length * PAGE_FRACTION), 1);
    const { x, y } = slots(owner).scrollPosition;
    scrollWith(
      owner,
      { x: x + dx * step(width), y: y + dy * step(height) },
      { kind: "page", dx, dy },
    );
    focusScrollPseudo(holder, hit.node, isKeyboard);
    return;
  }
  if (hit.column == null) {
    const [block, inline = block] = computedOf(
      owner,
      "scroll-snap-align",
    ).split(" ", 2);
    revealIn(
      owner,
      snapAlignment(block),
      snapAlignment(inline),
      elementById(hit.scroller) ?? null,
    );
  } else revealColumn(owner, hit.column);
  askCore({ op: "scrollPin", node: hit.node });
  if (hit.tabs) focusScrollPseudo(holder, hit.node, isKeyboard);
  else {
    focusElement(null, false);
    focus.start = hit.column == null ? owner : (firstElementOf(owner) ?? owner);
  }
}

function alignment(
  start: number,
  end: number,
  portStart: number,
  portEnd: number,
  align: ScrollAlignment,
): number {
  const alignStart = start - portStart;
  const alignEnd = end - portEnd;
  switch (align) {
    case "start": {
      return alignStart;
    }
    case "end": {
      return alignEnd;
    }
    case "center": {
      return (alignStart + alignEnd) / 2;
    }
    case "nearest": {
      if (start < portStart && end > portEnd) return 0;
      const isLarger = end - start > portEnd - portStart;
      if (start < portStart) return isLarger ? alignEnd : alignStart;
      if (end > portEnd) return isLarger ? alignStart : alignEnd;
      return 0;
    }
  }
}

function centerIfNeeded(
  start: number,
  end: number,
  portStart: number,
  portEnd: number,
): number {
  if (start >= portStart && end <= portEnd) return 0;
  if (end <= portStart || start >= portEnd)
    return alignment(start, end, portStart, portEnd, "center");
  return alignment(start, end, portStart, portEnd, "nearest");
}

function scrollToFocus(element: SNElement): void {
  let { left, top, right, bottom } = element.getBoundingClientRect();
  for (const [scroller, port] of scrollports(element)) {
    const { scrollLeft, scrollTop } = scroller;
    const dx = centerIfNeeded(left, right, port.left, port.right);
    const dy = centerIfNeeded(top, bottom, port.top, port.bottom);
    scrollTargeted(scroller, element, dx, dy, true);
    const movedX = scroller.scrollLeft - scrollLeft;
    const movedY = scroller.scrollTop - scrollTop;
    left = Math.max(left - movedX, port.left);
    right = Math.min(right - movedX, port.right);
    top = Math.max(top - movedY, port.top);
    bottom = Math.min(bottom - movedY, port.bottom);
  }
}

function contentSize(element: SNElement): [number, number, number, number] {
  bridge.flush();
  const [width = 0, height = 0, originX = 0, originY = 0] =
    nativeHost()?.scrollSize?.(slots(element).nodeId) ?? [];
  return [width, height, originX, originY];
}

function borderOf(
  element: SNElement,
  side: "top" | "right" | "bottom" | "left",
): number {
  const width = Number(
    computedOf(element, `border-${side}-width`).replace("px", ""),
  );
  return Number.isNaN(width) ? 0 : width;
}

export function computedOf(element: SNElement, property: string): string {
  return nativeHost()?.computed?.(slots(element).nodeId, property) ?? "";
}

const BLOCK_DISPLAYS = new Set([
  "block",
  "flex",
  "grid",
  "flow-root",
  "list-item",
  "table",
  "table-caption",
  "table-row",
]);

class TextBuilder {
  private breaks = 0;
  private space = false;
  private isLineStart = true;
  text = "";

  private flush(): void {
    if (this.text !== "" && this.breaks > 0) {
      this.text += "\n".repeat(this.breaks);
      this.isLineStart = true;
    } else if (this.space && !this.isLineStart) this.text += " ";
    this.breaks = 0;
    this.space = false;
  }

  continueLine(): void {
    this.isLineStart = false;
  }

  get hasPendingSpace(): boolean {
    return this.space && !this.isLineStart && this.breaks === 0;
  }

  lineBreaks(count: number): void {
    if (count === 0) return;
    this.breaks = Math.max(this.breaks, count);
    this.space = false;
  }

  preserved(text: string): void {
    this.flush();
    this.text += text;
    this.isLineStart = text.endsWith("\n");
  }

  collapsed(text: string): void {
    const words = text.replaceAll(/[\t\n\f\r ]+/g, " ").split(" ");
    for (const [index, word] of words.entries()) {
      if (index > 0) this.space = true;
      if (word === "") continue;
      this.flush();
      this.text += word;
      this.isLineStart = false;
    }
  }

  invisible(text: string): void {
    if (text.trim() === "") return;
    this.flush();
    this.isLineStart = false;
  }

  endLine(text: string): void {
    this.space = false;
    this.preserved(text);
  }
}

function transformed(data: string, transform: string): string {
  if (transform === "uppercase") return data.toUpperCase();
  if (transform === "lowercase") return data.toLowerCase();
  if (transform === "capitalize")
    return data.replaceAll(
      /(^|[^\p{L}\p{N}])(\p{L})/gu,
      (_, before: string, letter: string) => `${before}${letter.toUpperCase()}`,
    );
  return data;
}

const letterSplits = new Map<number, [number, string]>();

function collectTextNode(
  raw: string,
  out: TextBuilder,
  parent: SNElement,
  split?: [number, string] | null,
): void {
  const transform = computedOf(parent, "text-transform");
  const data =
    split == null || split[1] === "none" || split[1] === transform
      ? transformed(raw, transform)
      : transformed(raw.slice(0, split[0]), split[1]) +
        transformed(raw.slice(split[0]), transform);
  if (computedOf(parent, "visibility") !== "visible") {
    out.invisible(data);
    return;
  }
  const whitespace = computedOf(parent, "white-space");
  if (whitespace === "pre-line")
    for (const [index, line] of data.split("\n").entries()) {
      if (index > 0) out.endLine("\n");
      out.collapsed(line);
    }
  else if (whitespace === "break-spaces" || whitespace.startsWith("pre"))
    out.preserved(data);
  else out.collapsed(data);
}

function rangeSlice(node: SNText, range: Range): string | null {
  const parent = slots(node).parent;
  if (
    parent instanceof SNElement &&
    computedOf(parent, "user-select") === "none"
  )
    return null;
  const start = Object.is(range.startContainer, node) ? range.startOffset : 0;
  const end = Object.is(range.endContainer, node)
    ? range.endOffset
    : node.data.length;
  return node.data.slice(start, end);
}

function collectTextData(
  node: SNText,
  out: TextBuilder,
  parent: SNElement,
  range?: Range,
): void {
  const split = range == null ? letterSplits.get(slots(node).nodeId) : null;
  const data = range == null ? node.data : rangeSlice(node, range);
  if (data != null) collectTextNode(data, out, parent, split);
}

function collectText(
  node: SNNode,
  out: TextBuilder,
  parent: SNElement,
  range?: Range,
): void {
  if (range != null && !range.intersectsNode(treeNode(node))) return;
  if (node instanceof SNText) {
    collectTextData(node, out, parent, range);
    return;
  }
  if (!(node instanceof SNElement) || isOutOfContext(node)) return;
  const display = computedOf(node, "display");
  if (display === "none") return;
  if (slots(node).tag === "br") {
    if (computedOf(node, "visibility") === "visible") out.endLine("\n");
    return;
  }
  const breaks =
    slots(node).tag === "p" ? 2 : Number(BLOCK_DISPLAYS.has(display));
  out.lineBreaks(breaks);
  for (const child of nodesOf(node)) collectText(child, out, node, range);
  if (display === "table-cell" && nextElementOf(node) != null)
    out.endLine("\t");
  out.lineBreaks(breaks);
}

function isOutOfContext(element: SNElement): boolean {
  const { parent } = slots(element);
  const isSvgParent =
    parent instanceof SNElement &&
    slots(parent).namespaceURI === SVG_NAMESPACE &&
    slots(parent).tag !== "foreignObject";
  return slots(element).namespaceURI === SVG_NAMESPACE
    ? slots(element).tag !== "svg" && !isSvgParent
    : isSvgParent;
}

function isRendered(element: SNElement): boolean {
  if (!isConnectedAnywhere(element)) return false;
  bridge.flush();
  for (
    let current: SNElement | null = element;
    current != null;
    current = nodeTree.element(current)
  )
    if (computedOf(current, "display") === "none") return false;
  return true;
}

function rangeText(range: Range): string {
  const root = snNode(range.commonAncestorContainer);
  const parent = root instanceof SNElement ? root : slots(root).parent;
  if (!(parent instanceof SNElement) || !isRendered(parent))
    return range.toString();
  const out = new TextBuilder();
  const start = snNode(range.startContainer);
  if (
    start instanceof SNText &&
    start.data.slice(0, range.startOffset).trim() !== ""
  )
    out.continueLine();
  if (root instanceof SNElement)
    for (const child of nodesOf(root)) collectText(child, out, root, range);
  else collectText(root, out, parent, range);
  return out.hasPendingSpace && isLineContinued(range)
    ? `${out.text} `
    : out.text;
}

function isLineContinued(range: Range): boolean {
  let block = snNode(range.endContainer);
  while (
    !(block instanceof SNElement) ||
    !BLOCK_DISPLAYS.has(computedOf(block, "display"))
  ) {
    const { parent } = slots(block);
    if (parent == null) break;
    block = parent;
  }
  if (!(block instanceof SNElement)) return false;
  const rest = range.cloneRange();
  rest.collapse(false);
  const end = treeNode(block);
  rest.setEnd(end, [...nodesOf(block)].length);
  const out = new TextBuilder();
  out.text = "\0";
  for (const child of nodesOf(block)) collectText(child, out, block, rest);
  return /^\0 ?[^\n\t]/u.test(out.text);
}

selectionHooks.text = (range) => rangeText(range);
selectionHooks.profile = profile;
selectionHooks.nodeId = (node) =>
  node instanceof SNNode ? slots(node).nodeId : null;
selectionHooks.parent = nodeTree.parent;
selectionHooks.children = nodeTree.children;
selectionHooks.type = nodeTree.type;

function renderedText(element: SNElement): string {
  if (!isRendered(element)) return textOf(element);
  const out = new TextBuilder();
  const found = askCore({ op: "letters" });
  letterSplits.clear();
  if (Array.isArray(found))
    for (const [text, units, pseudo] of found as Array<
      [number, number, number]
    >)
      letterSplits.set(text, [
        units,
        nativeHost()?.computed?.(pseudo, "text-transform") ?? "none",
      ]);
  for (const child of nodesOf(element)) collectText(child, out, element);
  letterSplits.clear();
  return out.text;
}

export function* descendants(root: SNParent): Generator<SNElement> {
  const rest: Array<SNChild | null> = [];
  let child = slots(root).first;
  for (;;) {
    while (child == null) {
      if (rest.length === 0) return;
      child = rest.pop() ?? null;
    }
    const { next } = slots(child);
    if (child instanceof SNElement) {
      yield child;
      rest.push(next);
      child = slots(child).first;
    } else child = next;
  }
}

export function byId(id: string): SNElement | null {
  for (const element of descendants(html)) {
    if (slots(element).attributes.get("id") === id) return element;
  }
  return null;
}

function closest(
  element: SNElement,
  isMatch: (element: SNElement) => boolean,
): SNElement | null {
  let current: SNParent | null = element;
  while (current instanceof SNElement) {
    if (isMatch(current)) return current;
    current = slots(current).parent;
  }
  return null;
}

function isInside(ancestor: SNParent, node: SNChild | null): boolean {
  let current: SNParent | SNChild | null = node;
  while (current != null) {
    if (current === ancestor) return true;
    current = slots(current).parent;
  }
  return false;
}

export function writeAttribute(
  element: SNElement,
  name: string,
  text: string | null,
  isRecorded = true,
): void {
  const previous = slots(element).attributes.get(name) ?? null;
  writeRawAttribute(element, name, text, isRecorded);
  if (
    name === "open" &&
    slots(element).tag === "details" &&
    (previous == null) !== (text == null)
  )
    detailsToggled(element, text != null);
  if (previous !== text)
    dialogs.hooks?.attributeChanged(element, name, previous, text);
  const { hooks } = custom;
  if (hooks != null && (text != null || previous != null))
    reacting(() => {
      hooks.attributeChanged(
        element,
        name,
        previous,
        slots(element).attributes.get(name) ?? null,
      );
    });
}

function handlerAttributeChanged(
  element: SNElement,
  name: string,
  text: string | null,
): void {
  if (
    name.startsWith("on") &&
    (text != null || slots(element).attributes.has(name))
  )
    handlerAttributes.changed(element, name, text);
}

function announceAttribute(
  element: SNElement,
  name: string,
  old: string | null,
  text: string | null,
): void {
  if (old !== text)
    journal.log?.push({ kind: "attribute", element, name, old, value: text });
  handlerAttributeChanged(element, name, text);
  if (old !== text && slots(element).tag === "geolocation")
    capabilityHooks.attributeChanged?.(element, name, text);
}

function frameSourceWritten(
  element: SNElement,
  name: string,
  old: string | null,
  text: string | null,
): void {
  if (
    (old != null || text != null) &&
    (name === "srcdoc" ||
      (name === "src" && !slots(element).attributes.has("srcdoc")))
  )
    frameSources.requested(element);
}

function writeRawAttribute(
  element: SNElement,
  name: string,
  text: string | null,
  isRecorded: boolean,
): void {
  const old = slots(element).attributes.get(name) ?? null;
  if (isRecorded && (text != null || old != null))
    queueAttribute(element, name, old);
  announceAttribute(element, name, old, text);
  if (slots(element).tag === "iframe")
    frameSourceWritten(element, name, old, text);
  if (text == null) {
    if (!slots(element).attributes.has(name)) return;
    slots(element).attributes.delete(name);
    bridgeAttribute(element, name, null);
    if (
      name === "tabindex" &&
      focus.element === element &&
      !isFocusable(element)
    )
      focusElement(null, false);
    if (name === "style") styleChanged(element);
    slotAttributeChanged(element, name);
    attributeChanged(element, name, null);
    return;
  }
  if (slots(element).attributes.get(name) === text) return;
  const bridged = bridgedText(element, name, text);
  slots(element).attributes.set(name, text);
  slotAttributeChanged(element, name);
  attributeChanged(element, name, text);
  if (name === "src" && slots(element).tag === "img")
    imageSourceChanged(element, text);
  if (name === "style") bridge.syncBase();
  bridgeAttribute(element, name, bridged);
  hiddenSet(element, name);
}

const imageLoads = new WeakMap<SNElement, ResourceRecord>();
const blockedImages = new WeakSet<SNElement>();

export function isBlockedImage(element: SNElement): boolean {
  return blockedImages.has(element);
}

function bridgedText(element: SNElement, name: string, text: string): string {
  if (name === "style") return appliedStyleText(element, text);
  if (name !== "src" || slots(element).tag !== "img") return text;
  blockedImages.delete(element);
  if (
    text === "" ||
    policyHooks.allowsURL(element, "img-src", resolveURL(text, element))
  )
    return text;
  blockedImages.add(element);
  return "data:,";
}

function imageSourceChanged(element: SNElement, text: string): void {
  slots(element).isImageComplete = text === "";
  trackImageLoad(element, text);
}

function trackImageLoad(element: SNElement, text: string): void {
  const record =
    text === "" ||
    blockedImages.has(element) ||
    ownerOf(element) !== roots().document
      ? null
      : startImage(resolveURL(text, element));
  if (record == null) imageLoads.delete(element);
  else imageLoads.set(element, record);
}

function hiddenSet(element: SNElement, name: string): void {
  if (name === "hidden" && element === focus.element) fixFocus();
}

function bridgeAttribute(
  element: SNElement,
  name: string,
  text: string | null,
): void {
  if (!isLiveState(element, name)) emitAttribute(element, name, text);
}

function emitAttribute(
  element: SNElement,
  name: string,
  text: string | null,
): void {
  if (name === "value") markPicker(element);
  if (text == null)
    bridge.emit(OP.removeAttribute, slots(element).nodeId, bridge.string(name));
  else
    bridge.emit(
      OP.setAttribute,
      slots(element).nodeId,
      bridge.string(name),
      bridge.string(text),
    );
}

function restateAttribute(
  element: SNElement,
  name: string,
  text: string,
): void {
  bridge.emit(
    OP.setAttribute,
    slots(element).nodeId,
    bridge.string(name),
    bridge.string(text),
  );
}

function sentText(element: SNElement, name: string, text: string): string {
  if (name === "style") return appliedStyle(element);
  return name === "src" && blockedImages.has(element) ? "data:," : text;
}

function restateElement(element: SNElement): void {
  const state = slots(element);
  emitCreation(element, state.tag);
  for (const [name, text] of state.attributes.entries())
    if (!isLiveState(element, name))
      restateAttribute(element, name, sentText(element, name, text));
  const { isValueDirty, dirtyValue, attributes } = state;
  if (
    isValueDirty &&
    hasLiveValue(element) &&
    (dirtyValue !== "" || attributes.has("value"))
  )
    restateAttribute(element, "value", dirtyValue);
  if (state.tag === "input" && state.checkedness)
    restateAttribute(element, "checked", "");
  emitState(element);
}

function restateLeaf(leaf: SNCharacterData): void {
  const { nodeId, kind, characters } = slots(leaf);
  if (kind === "text" || kind === "cdata")
    bridge.emit(OP.createText, nodeId, bridge.string(characters));
  else bridge.emit(OP.createComment, nodeId);
}

function restateLeaves(parent: SNNode, leaves: Set<number>): void {
  for (const child of nodesOf(parent)) {
    if (child instanceof SNElement) continue;
    restateLeaf(child);
    leaves.add(slots(child).nodeId);
  }
}

function restoreGone(node: SNNode): void {
  const { nodeId } = slots(node);
  if (!bridge.isGone(nodeId)) return;
  if (node instanceof SNCharacterData) {
    bridge.didRestore(nodeId);
    restateLeaf(node);
  }
  if (!(node instanceof SNFragment) || node instanceof SNShadowRoot) return;
  bridge.didRestore(nodeId);
  bridge.emit(OP.createFragment, nodeId);
  for (const child of nodesOf(node)) restoreGone(child);
  restateChildren(node);
}

function restateChildren(parent: SNNode): void {
  let next = NONE;
  for (const child of [...nodesOf(parent)].toReversed()) {
    bridge.emit(OP.insert, slots(parent).nodeId, slots(child).nodeId, next);
    next = slots(child).nodeId;
  }
}

function fragmentsAround(element: SNElement): Array<SNFragment> {
  const { parent, templateFragment } = slots(element);
  const fragments: Array<SNFragment> = [];
  if (parent instanceof SNFragment && !(parent instanceof SNShadowRoot))
    fragments.push(parent);
  if (templateFragment != null) fragments.push(templateFragment);
  return fragments;
}

function restateNodes(elements: Iterable<SNElement>): Set<number> {
  const leaves = new Set<number>();
  const parents = new Set<SNNode>();
  const fragments = new Set<SNFragment>();
  const frames = new Map<SNElement, SNDocument>();
  for (const element of elements) {
    restateElement(element);
    parents.add(element);
    const { nodeId, shadow } = slots(element);
    if (shadow != null) {
      bridge.emit(OP.attachShadow, nodeId, slots(shadow).nodeId);
      parents.add(shadow);
    }
    for (const fragment of fragmentsAround(element)) fragments.add(fragment);
    const owner = hostedFrames.get(element);
    if (owner != null) frames.set(element, owner);
  }
  for (const fragment of fragments) {
    bridge.emit(OP.createFragment, slots(fragment).nodeId);
    leaves.add(slots(fragment).nodeId);
    parents.add(fragment);
  }
  for (const [host, owner] of frames) {
    emitFrame(host, owner);
    const root = frameRoots.get(owner);
    if (root != null) leaves.add(root);
  }
  for (const parent of parents) restateLeaves(parent, leaves);
  for (const parent of parents) {
    restateChildren(parent);
    if (isSlot(parent)) emitAssigned(parent);
  }
  return leaves;
}

function hasLiveValue(element: SNElement): boolean {
  return (
    slots(element).tag === "textarea" ||
    (slots(element).tag === "input" && !DEFAULT_VALUE_TYPES.has(element.type))
  );
}

function isLiveState(element: SNElement, name: string): boolean {
  if (name === "checked") return slots(element).tag === "input";
  if (name !== "value") return false;
  return (
    slots(element).tag === "textarea" ||
    (slots(element).isValueDirty && hasLiveValue(element))
  );
}

function rawValueOf(element: SNElement): string {
  if (slots(element).isValueDirty && hasLiveValue(element))
    return slots(element).dirtyValue;
  if (slots(element).tag === "textarea") return textOf(element);
  return slots(element).attributes.get("value") ?? "";
}

const AUTOFILL_STATE = 268_435_456;
const autofill: {
  isFilling: boolean;
  awaited: { form: SNElement; url: string } | null;
} = { isFilling: false, awaited: null };

function setLiveValue(element: SNElement, text: string): void {
  const previous = rawValueOf(element);
  if (previous !== text || autofill.isFilling)
    setAutofilled(element, autofill.isFilling);
  slots(element).isValueDirty = true;
  slots(element).dirtyValue = text;
  if (previous === text) return;
  emitAttribute(element, "value", text);
  markValidity();
}

function setCheckedness(element: SNElement, isChecked: boolean): void {
  if (slots(element).checkedness === isChecked) return;
  slots(element).checkedness = isChecked;
  emitAttribute(element, "checked", isChecked ? "" : null);
  if (isChecked && element.type === "radio")
    for (const other of radioGroup(element))
      if (other !== element) setCheckedness(other, false);
  markValidity();
}

function numericMember(
  name: string,
  read: (element: SNElement) => number,
  write = (element: SNElement, value: unknown): void => {
    writeNumber(element, name, value);
  },
): PropertyDescriptor {
  return {
    get(this: SNElement) {
      return read(this);
    },
    set(this: SNElement, value: unknown) {
      write(this, value);
    },
    configurable: true,
    enumerable: true,
  };
}

function gaugeMembers(isMeter: boolean): PropertyDescriptorMap {
  if (isMeter) {
    const meter = (
      key: keyof ReturnType<typeof meterRange>,
    ): PropertyDescriptor =>
      numericMember(key, (element) => meterRange(element)[key]);
    return {
      value: meter("value"),
      min: meter("min"),
      max: meter("max"),
      low: meter("low"),
      high: meter("high"),
      optimum: meter("optimum"),
    };
  }
  return {
    value: numericMember("value", (element) => {
      const value = parseNumber(slots(element).attributes.get("value")) ?? 0;
      return value < 0 ? 0 : Math.min(value, progressMax(element));
    }),
    max: numericMember("max", progressMax, (element, value) => {
      if (writeNumber(element, "max", value, false) > 0)
        writeAttribute(element, "max", String(Number(value)));
    }),
    position: {
      get(this: SNElement) {
        return slots(this).attributes.has("value")
          ? Number(Reflect.get(this, "value")) / progressMax(this)
          : -1;
      },
      configurable: true,
      enumerable: true,
    },
  };
}

function writeNumber(
  element: SNElement,
  name: string,
  value: unknown,
  isWritten = true,
): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(
      `Failed to set the '${name}' property on '${slots(element).tag === "meter" ? "HTMLMeterElement" : "HTMLProgressElement"}': The provided double value is non-finite.`,
    );
  if (isWritten) writeAttribute(element, name, String(number));
  return number;
}

function progressMax(progress: SNElement): number {
  const max = parseNumber(slots(progress).attributes.get("max")) ?? 1;
  return max > 0 ? max : 1;
}

function meterRange(meter: SNElement): {
  value: number;
  min: number;
  max: number;
  low: number;
  high: number;
  optimum: number;
} {
  const read = (name: string, fallback: number): number =>
    parseNumber(slots(meter).attributes.get(name)) ?? fallback;
  const min = read("min", 0);
  const max = Math.max(min, read("max", 1));
  const clamp = (value: number, floor = min): number =>
    Math.min(Math.max(value, floor), max);
  const low = clamp(read("low", min));
  return {
    value: clamp(read("value", 0)),
    min,
    max,
    low,
    high: clamp(read("high", max), low),
    optimum: clamp(read("optimum", (min + max) / 2)),
  };
}

function numericText(type: string, value: number): string {
  if (Number.isNaN(value)) return "";
  return type === "number" || type === "range"
    ? String(value)
    : serializeTemporal(type, value);
}

function stepInput(element: SNElement, count: number, method: string): void {
  const failure = `Failed to execute '${method}' on 'HTMLInputElement':`;
  const { type } = element;
  if (slots(element).tag !== "input" || !NUMERIC_TYPES.has(type))
    throw new DOMException(
      `${failure} This form element is not steppable.`,
      "InvalidStateError",
    );
  const range = stepRange(
    type,
    slots(element).attributes,
    slots(element).attributes.get("value") ?? null,
  );
  if (range.step == null)
    throw new DOMException(
      `${failure} This form element does not have an allowed value step.`,
      "InvalidStateError",
    );
  const steps = Math.trunc(count);
  const next = applyStep(
    element.valueAsNumber,
    Number.isNaN(steps) ? 0 : steps,
    range,
  );
  if (next != null) element.value = numericText(type, next);
}

function typeChanged(element: SNElement): void {
  if (hasLiveValue(element)) {
    setLiveValue(
      element,
      sanitizeValue(
        element.type,
        slots(element).dirtyValue,
        slots(element).attributes,
      ),
    );
    return;
  }
  const state = slots(element);
  const { dirtyValue } = state;
  state.isValueDirty = false;
  if (dirtyValue !== "") writeAttribute(element, "value", dirtyValue);
}

function copyControlState(from: SNElement, to: SNElement): void {
  if (slots(from).tag !== "input" && slots(from).tag !== "textarea") return;
  if (slots(from).isValueDirty && hasLiveValue(from))
    setLiveValue(to, slots(from).dirtyValue);
  slots(to).isCheckedDirty = slots(from).isCheckedDirty;
  if (slots(to).checkedness === slots(from).checkedness) {
    return;
  }

  slots(to).checkedness = slots(from).checkedness;
  emitAttribute(to, "checked", slots(from).checkedness ? "" : null);
}

function cleanControl(element: SNElement): void {
  const wasDirty = slots(element).isValueDirty && hasLiveValue(element);
  slots(element).isValueDirty = false;
  slots(element).isCheckedDirty = false;
  if (wasDirty)
    emitAttribute(
      element,
      "value",
      slots(element).tag === "textarea"
        ? textOf(element)
        : (slots(element).attributes.get("value") ?? null),
    );
  if (slots(element).tag === "input")
    setCheckedness(element, slots(element).attributes.has("checked"));
}

function slotAttributeChanged(element: SNElement, name: string): void {
  if (shadows.count === 0) return;
  const { parent } = slots(element);
  if (name === "slot" && parent instanceof SNElement) slotTreeChanged(parent);
  if (name !== "name" || !isSlot(element)) return;
  const root = rootOf(element);
  if (root instanceof SNShadowRoot) markSlots(root);
}

export function tokenList(
  element: SNElement,
  attribute: string,
  supported: ReadonlySet<string> | null = null,
): DOMTokenList {
  const list = new DOMTokenList(element, attribute, supported);
  slots(element).attributes.watch(attribute, () => {
    syncIndices(list);
  });
  return list;
}

const lists = new WeakMap<object, Map<string, object>>();

export function cachedList<T extends object>(
  owner: object,
  key: string,
  create: () => T,
): T {
  let found = lists.get(owner);
  if (found == null) {
    found = new Map();
    lists.set(owner, found);
  }
  const existing = found.get(key);
  if (existing != null) return existing as T;
  const created = create();
  found.set(key, created);
  return created;
}

export function childElements(node: SNNode): Array<SNElement> {
  const found: Array<SNElement> = [];
  for (const child of nodesOf(node))
    if (child instanceof SNElement) found.push(child);
  return found;
}

function documentElementsByTag(name: string): Array<SNElement> {
  const tag = name.toLowerCase();
  return tag === "html" || tag === "*"
    ? [html, ...elementsByTag(html, tag)]
    : elementsByTag(html, tag);
}

function labelsOf(control: SNElement): Array<SNElement> {
  return [...descendants(roots().html)].filter(
    (element) =>
      slots(element).tag === "label" && labeledControl(element) === control,
  );
}

function isEmptied(emptied: Set<SNParent>, parent: SNParent | null): boolean {
  return parent != null && emptied.has(parent);
}

function detach(node: SNChild): void {
  const state = slots(node);
  const { parent, prev, next } = state;
  if (parent == null) {
    if (node !== roots().html) unlinkDocumentChild(node);
    return;
  }
  for (const hook of treeHooks.detaching) hook(node);
  journal.log?.push({ kind: "tree", node, parent, next, isInsert: false });
  treeChanged();
  slotTreeChanged(parent);
  if (prev == null) slots(parent).first = next;
  else slots(prev).next = next;
  if (next == null) slots(parent).last = prev;
  else slots(next).prev = prev;
  state.parent = null;
  state.next = null;
  state.prev = null;
}

function attach(parent: SNParent, node: SNChild, anchor: SNChild | null): void {
  detach(node);
  treeChanged();
  const container = slots(parent);
  const state = slots(node);
  const prev = anchor == null ? container.last : slots(anchor).prev;
  state.parent = parent;
  state.prev = prev;
  state.next = anchor;
  if (prev == null) container.first = node;
  else slots(prev).next = node;
  if (anchor == null) container.last = node;
  else slots(anchor).prev = node;
  slotTreeChanged(parent);
  journal.log?.push({
    kind: "tree",
    node,
    parent,
    next: anchor,
    isInsert: true,
  });
  for (const hook of treeHooks.attached) hook(node);
}

export const moving = { isActive: false };

function customWalk(node: SNChild, visit: (element: SNElement) => void): void {
  if (!(node instanceof SNElement)) return;
  visit(node);
  for (const element of shadowIncluding(node)) visit(element);
}

function isFramed(parent: SNParent, node: SNChild): boolean {
  if (!foreign.isPresent) return false;
  for (
    let host = frameHosts.get(ownerOf(parent));
    host != null;
    host = frameHosts.get(ownerOf(host))
  )
    if (isShadowIncluding(node, host)) return true;
  return false;
}

function leaveParent(
  parent: SNParent,
  node: SNChild,
  anchor: SNChild | null,
): SNParent | null {
  let previous = slots(node).parent;
  const isScripted =
    previous != null && !moving.isActive && didLeaveFocus(node, previous);
  if (previous != null && isFramed(parent, node)) {
    removeNodeNow(node, true);
    previous = slots(node).parent;
  }
  const failure = isShadowIncluding(node, parent)
    ? containsParent(insertion.context)
    : anchor != null && slots(anchor).parent !== parent
      ? notReference(insertion.context)
      : null;
  if (failure != null) {
    if (isScripted && previous != null) removeNodeNow(node, true);
    throw failure;
  }
  return previous;
}

function placeNode(
  parent: SNParent,
  node: SNChild,
  anchor: SNChild | null,
  isMoveRecorded: boolean,
): void {
  const previous = leaveParent(parent, node, anchor);
  const hooks = custom.hooks?.isActive() === true ? custom.hooks : null;
  if (
    hooks != null &&
    previous != null &&
    !moving.isActive &&
    isConnectedAnywhere(node)
  )
    customWalk(node, hooks.disconnected);
  if (previous != null) {
    if (isMoveRecorded)
      queueChildList(previous, [], [node], slots(node).prev, slots(node).next);
    keepObserving(node, previous);
    leaveSlot(node);
    removing(node, previous);
  }
  if (foreign.isPresent) adoptInto(node, ownerOf(parent));
  restoreGone(parent);
  restoreGone(node);
  attach(parent, node, anchor);
  if (previous != null) {
    optionsRemoved(previous, node);
    if (!moving.isActive) dialogs.hooks?.removed(node);
  }
  optionsInserted(node);
  rangesInserted(node, parent);
  bridge.emit(
    OP.insert,
    slots(parent).nodeId,
    slots(node).nodeId,
    slots(anchor)?.nodeId ?? NONE,
  );
  markValidityAround(node, parent, previous);
  sheetTextChanged(previous);
  styleChanged(node);
  if (hooks != null && isConnectedAnywhere(node))
    customWalk(node, moving.isActive ? hooks.moved : hooks.connected);
}

export function insertNodes(
  parent: SNParent,
  items: Array<SNChild | SNFragment>,
  anchor: SNChild | null,
  isRecorded = true,
): Array<SNChild> {
  return inserting(() => insertNodesNow(parent, items, anchor, isRecorded));
}

function insertNodesNow(
  parent: SNParent,
  items: Array<SNChild | SNFragment>,
  anchor: SNChild | null,
  isRecorded: boolean,
): Array<SNChild> {
  const nodes: Array<SNChild> = [];
  const emptied = new Set<SNParent>();
  let reference = anchor;
  for (const item of items) {
    if (!(item instanceof SNFragment)) {
      nodes.push(item);
      continue;
    }
    const children = [...nodesOf(item)];
    queueChildList(item, [], children, null, null);
    emptied.add(item);
    nodes.push(...children);
  }
  if (reference != null && (items[0] === reference || emptied.has(parent)))
    while (reference != null && nodes.includes(reference))
      reference = slots(reference).next;
  for (const node of nodes)
    placeNode(parent, node, reference, !isEmptied(emptied, slots(node).parent));
  if (isRecorded)
    queueChildList(parent, nodes, [], slots(nodes[0])?.prev ?? null, reference);
  return nodes;
}

export function insertNode(
  parent: SNParent,
  node: SNChild | SNFragment,
  anchor: SNChild | null,
): void {
  insertNodes(parent, [node], anchor);
}

export function replaceAll(
  parent: SNParent,
  items: Array<SNChild | SNFragment>,
): void {
  inserting(() => {
    if (focus.element !== parent) didBlurInside(parent);
    const removed: Array<SNChild> = [];
    for (
      let child = slots(parent).first;
      child != null;
      child = slots(parent).first
    ) {
      removed.push(child);
      removeNode(child, false);
    }
    const added = insertNodes(parent, items, null, false);
    queueChildList(parent, added, removed, null, null);
  });
}

function isPlacedChild(node: SNChild | SNFragment): node is SNChild {
  return !(node instanceof SNFragment) && slots(node).parent != null;
}

function replaceNode(
  parent: SNParent,
  items: Array<SNChild | SNFragment>,
  old: SNChild,
): void {
  inserting(() => {
    const { prev } = slots(old);
    let anchor = slots(old).next;
    while (anchor != null && items.includes(anchor))
      anchor = slots(anchor).next;
    const isScripted =
      focus.element != null &&
      [old, ...items].some((node) => isShadowIncluding(node, focus.element));
    if (isScripted)
      for (const item of items) if (isPlacedChild(item)) removeNode(item);
    if (slots(old).parent != null)
      removeNode(old, slots(old).parent !== parent);
    if (isScripted && items.some((item) => isPlacedChild(item))) return;
    const added = insertNodes(parent, items, anchor, false);
    queueChildList(parent, added, [old], prev, anchor);
  });
}

export function removeNode(node: SNChild, isRecorded = true): void {
  reacting(() => {
    removeNodeNow(node, isRecorded);
  });
}

function didBlurInside(node: SNNode): boolean {
  if (focus.element == null || !isShadowIncluding(node, focus.element))
    return false;
  focus.isRemoving = true;
  try {
    focusElement(null, false);
  } finally {
    focus.isRemoving = false;
  }
  return true;
}

function didLeaveFocus(node: SNChild, parent: SNParent | null): boolean {
  if (!didBlurInside(node)) return false;
  if (slots(node).parent !== parent)
    throw new DOMException(
      `${insertion.context}The node to be removed is no longer a child of this node. Perhaps it was moved in a 'blur' event handler?`,
      "NotFoundError",
    );
  return true;
}

type Picker = { show: () => void; dismiss: () => void };

const pickers = new WeakMap<SNElement, Picker | null>();

const shownPicker: { input: SNElement | null; select: SNElement | null } = {
  input: null,
  select: null,
};

function closeRemovedPicker(node: SNChild): void {
  const { input, select } = shownPicker;
  if (input != null && isShadowIncluding(node, input)) {
    shownPicker.input = null;
    Forms.completePicker(null);
  }
  if (select == null || !isShadowIncluding(node, select)) return;
  shownPicker.select = null;
  pickers.get(select)?.dismiss();
  setExpanded(select, false);
}

function leaveFocused(element: SNElement): void {
  if (focus.isRemoving || (!isSelectable(element) && !isEditingHost(element)))
    return;
  leaveControl(documentSelection(ownerOf(element)), element);
}

function selectFocused(element: SNElement, isFromHost: boolean): void {
  const isIos = profile() === "ios";
  if (
    isIos &&
    !isFromHost &&
    slots(element).tag === "input" &&
    !isSelectionPlaced(element)
  ) {
    const { length } = element.value;
    selectControl(element, length, length, "forward", {
      isSelectFired: false,
      isEventFired: false,
    });
  }
  const isChanged = didSelectFocusedControl(
    documentSelection(ownerOf(element)),
    element,
  );
  if (isChanged && !isIos) queueSelectionChange(element);
}

function removeNodeNow(node: SNChild, isRecorded: boolean): void {
  didLeaveFocus(node, slots(node).parent);
  closeRemovedPicker(node);
  const { parent } = slots(node);
  if (parent != null) {
    if (isRecorded)
      queueChildList(parent, [], [node], slots(node).prev, slots(node).next);
    keepObserving(node, parent);
    leaveSlot(node);
    removing(node, parent);
  }
  const hooks = custom.hooks?.isActive() === true ? custom.hooks : null;
  const wasConnected = hooks != null && isConnectedAnywhere(node);
  detach(node);
  if (parent != null) optionsRemoved(parent, node);
  restoreGone(node);
  bridge.emit(OP.remove, slots(node).nodeId);
  markValidityAround(node, parent);
  sheetTextChanged(parent);
  styleChanged(node);
  if (hooks != null && wasConnected) customWalk(node, hooks.disconnected);
  frameHooks.removed(node);
  dialogs.hooks?.removed(node);
}

const SHEET_ATTRIBUTES = new Set(["media", "title", "type", "rel", "href"]);

function isSheetOwner(node: SNNode): node is SNElement {
  return (
    node instanceof SNElement &&
    (slots(node).tag === "style" || slots(node).tag === "link")
  );
}

function sheetTextChanged(parent: SNParent | null): void {
  if (parent instanceof SNElement && slots(parent).tag === "style")
    sheetOwners.changed(parent);
}

function sheetOwnersIn(node: SNElement): Array<SNElement> {
  const found: Array<SNElement> = [];
  if (sheetElements.size <= 16)
    for (const element of sheetElements)
      if (element !== node && isShadowIncluding(node, element))
        found.push(element);
  if (sheetElements.size <= 16 && found.length < 2) return found;
  const elements =
    shadows.count === 0 ? descendants(node) : shadowIncluding(node);
  return [...elements].filter(isSheetOwner);
}

function styleChanged(node: SNNode): void {
  scheduleFocusFixup();
  if (node instanceof SNElement && slots(node).tag !== "style") {
    if (slots(node).tag === "link") sheetOwners.changed(node);
    for (const element of sheetOwnersIn(node)) sheetOwners.changed(element);
    return;
  }
  let current: SNNode | null = node;
  while (
    current != null &&
    !(current instanceof SNElement && slots(current).tag === "style")
  )
    current = slots(current).parent;
  if (current instanceof SNElement) sheetOwners.changed(current);
}

export function formOwner(element: SNElement): SNElement | null {
  const owner = slots(element).attributes.get("form");
  if (owner != null) {
    const found = byId(owner);
    return slots(found)?.tag === "form" ? found : null;
  }
  return closest(element, (ancestor) => slots(ancestor).tag === "form");
}

function associatedEntries(
  control: SNElement,
  value: unknown,
): Array<[string, string | File]> {
  if (value instanceof FormData)
    return [...value.entries()].map(([name, entry]) => [name, entry]);
  const name = slots(control).attributes.get("name") ?? "";
  if (name === "" || (typeof value !== "string" && !(value instanceof File)))
    return [];
  return [[name, value]];
}

const LISTED_TAGS = new Set([
  "button",
  "fieldset",
  "input",
  "object",
  "output",
  "select",
  "textarea",
]);

const SUBMITTABLE_TAGS = new Set(["button", "input", "select", "textarea"]);

function isListed(element: SNElement): boolean {
  return (
    slots(element).association != null || LISTED_TAGS.has(slots(element).tag)
  );
}

function isImageButton(element: SNElement): boolean {
  return slots(element).tag === "input" && element.type === "image";
}

export function listedControls(form: SNElement): Array<SNElement> {
  return formControls(form).filter((element) => !isImageButton(element));
}

function formControls(form: SNElement): Array<SNElement> {
  const root = rootOf(form);
  const scope =
    root instanceof SNElement || root instanceof SNFragment
      ? root
      : root instanceof SNDocument
        ? root.documentElement
        : html;
  return [...descendants(scope)].filter(
    (element) => formOwner(element) === form && isListed(element),
  );
}

function imageEntries(
  control: SNElement,
  name: string,
): Array<[string, string]> {
  const prefix = name === "" ? "" : `${name}.`;
  const { x, y } = slots(control).selectedCoordinate;
  return [
    [`${prefix}x`, String(x)],
    [`${prefix}y`, String(y)],
  ];
}

function controlEntries(
  control: SNElement,
  name: string,
  submitter: SNElement | null,
): Array<[string, string | File]> {
  if (isImageButton(control))
    return control === submitter ? imageEntries(control, name) : [];
  if (
    slots(control).tag === "button" ||
    ["submit", "reset", "button"].includes(control.type)
  )
    return control === submitter && !["reset", "button"].includes(control.type)
      ? [[name, control.value]]
      : [];
  if (slots(control).tag === "select")
    return selectedOptionsOf(control)
      .filter((option) => !isDisabledControl(option))
      .map((option) => [name, option.value]);
  if (slots(control).tag === "textarea")
    return [[name, control.value.replaceAll(/\r\n?/g, "\n")]];
  switch (control.type) {
    case "checkbox":
    case "radio": {
      return control.checked
        ? [[name, slots(control).attributes.get("value") ?? "on"]]
        : [];
    }
    case "file": {
      const files = [...(control.files ?? [])];
      return files.length === 0
        ? [[name, new File([], "", { type: "application/octet-stream" })]]
        : files.map((file) => [name, file]);
    }
    default: {
      return [[name, control.value]];
    }
  }
}

function formEntries(
  form: SNElement,
  submitter: SNElement | null,
): Array<[string, string | File]> {
  const entries: Array<[string, string | File]> = [];
  for (const control of formControls(form)) {
    const { association } = slots(control);
    if (association != null) {
      if (!isDisabledControl(control))
        entries.push(...associatedEntries(control, association.value));
      continue;
    }
    const name = slots(control).attributes.get("name") ?? "";
    if (
      (name === "" && !isImageButton(control)) ||
      !SUBMITTABLE_TAGS.has(slots(control).tag) ||
      isDisabledControl(control) ||
      closest(control, (element) => slots(element).tag === "datalist") != null
    )
      continue;
    entries.push(...controlEntries(control, name, submitter));
  }
  return entries;
}

function formMethod(value: string): string {
  const method = value.toLowerCase();
  return method === "post" || method === "dialog" ? method : "get";
}

function formEnctype(value: string): string {
  const type = value.toLowerCase();
  return type === "multipart/form-data" || type === "text/plain"
    ? type
    : "application/x-www-form-urlencoded";
}

function builtin<T>(target: object, key: string): T {
  return Reflect.get(Object.getPrototypeOf(target) as object, key, target) as T;
}

function formTarget(
  form: SNElement,
  submitter: SNElement | null,
): { action: string; method: string } {
  const action = slots(submitter)?.attributes.get("formaction");
  const method = slots(submitter)?.attributes.get("formmethod")?.toLowerCase();
  return {
    action:
      action == null
        ? builtin<string>(form, "action")
        : resolveURL(action, form),
    method:
      method != null && ["post", "get", "dialog"].includes(method)
        ? method
        : builtin<string>(form, "method"),
  };
}

export type FormPost = {
  form: SNElement;
  action: URL;
  enctype: string;
  body: BodyInit;
  send: (fetcher?: Fetcher) => ReturnType<typeof post>;
};

const formPosts: { submit: ((post: FormPost) => InPlaceLoad | null) | null } = {
  submit: null,
};

export function handleFormPosts(
  submit: (post: FormPost) => InPlaceLoad | null,
): void {
  formPosts.submit = submit;
}

function isSubmitButton(element: SNElement): boolean {
  return (
    (slots(element).tag === "button" && element.type === "submit") ||
    (slots(element).tag === "input" &&
      (element.type === "submit" || element.type === "image"))
  );
}

function checkSubmitter(
  form: SNElement,
  submitter: SNElement | null,
  failure: string,
): void {
  if (submitter == null) return;
  if (!(submitter instanceof SNElement) || !isSubmitButton(submitter))
    throw new TypeError(
      `${failure} The specified element is not a submit button.`,
    );
  if (submitter.form !== form)
    throw new DOMException(
      `${failure} The specified element is not owned by this form element.`,
      "NotFoundError",
    );
}

function formSubmitted(form: SNElement, submitter: SNElement | null): void {
  const { action, method } = formTarget(form, submitter);
  if (method === "dialog") {
    dialogs.hooks?.submitDialog(form, submitter);
    return;
  }
  const data = new FormData(form, submitter ?? undefined);
  const params = new URLSearchParams(
    [...data].map(([name, value]) => [
      name,
      typeof value === "string" ? value : value.name,
    ]),
  );
  const url = new URL(action);
  if (method === "get") url.search = params.toString();
  const parent = policyHooks.parentOf(form);
  if (!canSendForm(parent, url)) return;
  if (method === "get") {
    submitNavigation(submitter ?? form, url.href, null, parent, null);
    return;
  }
  if (method !== "post") return;
  const override = slots(submitter)?.attributes.get("formenctype");
  const enctype =
    override == null ? builtin<string>(form, "enctype") : formEnctype(override);
  const body = (enctype === "multipart/form-data" ? data : params) as BodyInit;
  submitNavigation(submitter ?? form, action, data, parent, (leave) => {
    const send: FormPost["send"] = async (fetcher) =>
      post(url, body, parent, fetcher);
    const handled = formPosts.submit?.({
      form,
      action: url,
      enctype,
      body,
      send,
    });
    if (handled != null) return handled;
    if (ownerOf(form) === document) void postForm(form, send, leave);
    else leave(action, body);
    return null;
  });
}

async function postForm(
  form: SNElement,
  send: FormPost["send"],
  leave: (href: string) => void,
): Promise<void> {
  const sent = await send();
  if (sent == null) return;
  const { url, response } = sent;
  if (response != null) leave(url.href);
  else navigationHooks.leave?.(url.href, form);
}

function submitNavigation(
  source: SNElement,
  href: string,
  formData: FormData | null,
  form: Parent | null,
  instead: LinkNavigation["instead"],
): void {
  const isUser = userActivation.isActive;
  setTimeout(() => {
    navigationHooks.navigate?.(href, {
      source,
      formData,
      form,
      isUser,
      downloadRequest: null,
      instead,
    });
  }, 0);
}

function downloadName(requested: string, response: Response, url: URL): string {
  const disposition = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(
    response.headers.get("content-disposition") ?? "",
  )?.[1];
  const segment =
    url.protocol === "data:" ? "" : (url.pathname.split("/").pop() ?? "");
  for (const candidate of [requested, disposition ?? "", segment]) {
    let name = candidate;
    try {
      name = decodeURIComponent(candidate);
    } catch {}
    name = name.replaceAll(/[/\\:]/g, "_").trim();
    if (name !== "" && name !== "." && name !== "..") return name;
  }
  return "download";
}

function download(anchor: SNElement, url: URL): void {
  const requested = slots(anchor).attributes.get("download") ?? "";
  void internalFetch(url.href)
    .then(async (response) => {
      if (!response.ok) return;
      const blob = await response.blob();
      if (Files.supported)
        Files.save(
          new globalThis.File(
            [new Uint8Array(await blob.arrayBuffer())],
            downloadName(requested, response, url),
            { type: blob.type },
          ),
        );
    })
    .catch(() => {});
}

function followLink(anchor: SNElement, isUser: boolean): void {
  const href =
    slots(anchor).namespaceURI === SVG_NAMESPACE
      ? (urlPart(anchor)?.href ?? "")
      : String(anchor.href);
  if (href === "") return;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return;
  }
  const target = slots(anchor).attributes.get("target") ?? "";
  const here = new URL(documentURL(document));
  const isDownload =
    hasAttributeOn(anchor, "download") &&
    (url.protocol === "blob:" ||
      url.protocol === "data:" ||
      url.origin === here.origin);
  if (isDownload && !hasFlag(sandboxOf(ownerOf(anchor)), "allow-downloads")) {
    logError(
      "Download is disallowed. The frame initiating or instantiating the download is sandboxed, but the flag 'allow-downloads' is not set. See https://www.chromestatus.com/feature/5706745674465280 for more details.",
    );
    return;
  }
  if (!isDownload && target !== "" && target !== "_self") {
    navigationHooks.open?.(url.href, target, anchor);
    return;
  }
  navigationHooks.navigate?.(url.href, {
    source: anchor,
    formData: null,
    form: null,
    isUser,
    downloadRequest: isDownload
      ? (slots(anchor).attributes.get("download") ?? "")
      : null,
    instead: isDownload
      ? () => {
          download(anchor, url);
          return null;
        }
      : url.origin === here.origin
        ? null
        : () => {
            navigationHooks.leave?.(url.href, anchor);
            return null;
          },
  });
}

export function* nodesInOrder(root: SNParent): Generator<SNNode> {
  yield root;
  for (const child of nodesOf(root)) {
    if (child instanceof SNElement) yield* nodesInOrder(child);
    else yield child;
  }
}

export function titleElement(): SNElement | undefined {
  const parent = headOf(document);
  if (parent == null) return undefined;
  for (const node of nodesInOrder(parent)) {
    if (
      node instanceof SNElement &&
      slots(node).tag === "title" &&
      slots(node).namespaceURI === HTML_NAMESPACE
    )
      return node;
  }
  return undefined;
}

function invalidSelector(
  method: string,
  owner: string,
  selector: string,
): DOMException {
  return new DOMException(
    `Failed to execute '${method}' on '${owner}': '${selector}' is not a valid selector.`,
    "SyntaxError",
  );
}

export function queryAll(
  scope: SNParent,
  selector: string,
  method: string,
  owner = scope instanceof SNElement ? "Element" : "DocumentFragment",
): Array<SNElement> {
  const host = nativeHost();
  if (host?.query == null) throw new Error("querying needs a connected host");
  bridge.flush(false, true);
  const ids = host.query(slots(scope).nodeId, selector);
  if (ids == null) throw invalidSelector(method, owner, selector);
  const found: Array<SNElement> = [];
  for (const id of ids) {
    const element = id === slots(html).nodeId ? html : bridge.element(id);
    if (element != null) found.push(element);
  }
  return found;
}

export function doesMatch(
  element: SNElement,
  selector: string,
  method: string,
  owner = "Element",
  scope = element,
): boolean {
  const host = nativeHost();
  if (host?.matches == null) throw new Error("matching needs a connected host");
  bridge.flush(false, true);
  const isMatch = host.matches(
    slots(element).nodeId,
    selector,
    slots(scope).nodeId,
  );
  if (isMatch == null) throw invalidSelector(method, owner, selector);
  return isMatch;
}

function documentQuery(selector: string, method: string): Array<SNElement> {
  const found = queryAll(html, selector, method, "Document");
  return doesMatch(html, selector, method, "Document")
    ? [html, ...found]
    : found;
}

const FOCUS = 4;
const FOCUS_VISIBLE = 8;
const VALID = 16;
const INVALID = 32;
const USER_VALIDITY = 64;
const IN_RANGE = 128;
const OUT_OF_RANGE = 256;
const UNVALIDATED_INPUTS = new Set(["hidden", "reset", "image", "button"]);
const TEXT_ENTRY = new Set([
  "text",
  "search",
  "url",
  "tel",
  "email",
  "password",
  "number",
  "date",
  "month",
  "week",
  "time",
  "datetime-local",
]);
const NEVER_MISSING = new Set([
  "range",
  "color",
  "hidden",
  "submit",
  "image",
  "reset",
  "button",
]);

function markValidity(): void {
  if (validated.size > 0) validation.isStale = true;
}

function markValidityAround(
  node: SNNode,
  ...parents: Array<SNNode | null>
): void {
  if (validated.size === 0 || validation.isStale) return;
  if (validated.size > 64) return markValidity();
  for (const element of validated)
    if (isInclusiveAncestor(node, element)) return markValidity();
  for (const parent of parents)
    for (let at = parent; at != null; at = slots(at).parent)
      if (
        at instanceof SNElement &&
        (slots(at).tag === "select" || slots(at).tag === "fieldset")
      )
        return markValidity();
}

const PICKER_ATTRIBUTES = new Set(["type", "value"]);
const stalePickers = new ElementSet();
const pickerLabels = new WeakMap<SNElement, string>();

function markPicker(element: SNElement): void {
  if (slots(element).tag === "input" && isTemporal(element.type))
    stalePickers.add(element);
}

flushStarting.add(() => {
  for (const element of stalePickers) {
    stalePickers.delete(element);
    if (slots(element).tag !== "input" || !isTemporal(element.type)) continue;
    const label = chooserLabel(
      element.type,
      element.value,
      profile(),
      hostDateLocale(nativeHost()),
    );
    if (pickerLabels.get(element) === label) continue;
    pickerLabels.set(element, label);
    bridge.keep(OP.setLabel, slots(element).nodeId, label);
  }
});

function isPickerType(type: string): boolean {
  return type === "color" || isTemporal(type);
}

const pickerTypes = new WeakMap<SNElement, string>();

function openPicker(input: SNElement): void {
  const attribute = (name: string): string =>
    slots(input).attributes.get(name) ?? "";
  const anchor = input.getBoundingClientRect();
  pickerTypes.set(input, input.type);
  if (!Forms.supported) return;
  shownPicker.input = input;
  Forms.openPicker(slots(input).nodeId, {
    type: input.type,
    value: input.value,
    min: attribute("min"),
    max: attribute("max"),
    step: attribute("step"),
    box: boxOf(anchor),
  });
}

Forms.on("chosen", ({ node, value }) => {
  const input = bridge.element(node);
  if (input == null) return;
  const type = pickerTypes.get(input);
  pickerTypes.delete(input);
  if (shownPicker.input === input) shownPicker.input = null;
  if (
    value == null ||
    value === input.value ||
    !input.isConnected ||
    input.type !== type ||
    !isMutable(input)
  )
    return;
  setControlValue(input, value);
});

function boxOf(rect: DOMRect): FieldBox {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

function showNativePicker(input: SNElement): void {
  if (input.type === "file") pickFiles(input);
  else if (
    isPickerType(input.type) &&
    isMutable(input) &&
    userActivation.isActive
  )
    openPicker(input);
}

function isMutable(element: SNElement): boolean {
  return !(
    isDisabledControl(element) ||
    ((slots(element).tag === "textarea" || TEXT_ENTRY.has(element.type)) &&
      slots(element).attributes.has("readonly"))
  );
}

function attributeChanged(
  element: SNElement,
  name: string,
  text: string | null,
): void {
  scheduleFocusFixup();
  if (isSheetOwner(element) && SHEET_ATTRIBUTES.has(name))
    sheetOwners.changed(element);
  if (
    name === "checked" &&
    slots(element).tag === "input" &&
    !slots(element).isCheckedDirty
  )
    setCheckedness(element, text != null);
  if (
    name === "type" &&
    slots(element).tag === "input" &&
    slots(element).isValueDirty
  )
    typeChanged(element);
  attributeWatchers.get(slots(element).tag)?.(element, name);
  optionAttributeChanged(element, name);
  if (PICKER_ATTRIBUTES.has(name)) markPicker(element);
  if (
    VALIDATED_TAGS.has(slots(element).tag) ||
    slots(element).tag === "option" ||
    slots(element).tag === "optgroup"
  )
    markValidity();
}

function hasDisabledFlag(element: SNElement): boolean {
  return (
    FORM_CONTROLS.has(slots(element).tag) &&
    slots(element).attributes.has("disabled")
  );
}

export function isDisabledControl(element: SNElement): boolean {
  if (slots(element).attributes.has("disabled")) return true;
  if (slots(element).tag === "option") {
    const parent = slots(element).parent;
    return (
      parent instanceof SNElement &&
      slots(parent).tag === "optgroup" &&
      slots(parent).attributes.has("disabled")
    );
  }
  let child: SNElement = element;
  for (
    let parent = slots(element).parent;
    parent instanceof SNElement;
    parent = slots(parent).parent
  ) {
    if (
      slots(parent).tag === "fieldset" &&
      slots(parent).attributes.has("disabled") &&
      childElements(parent).find(
        (candidate) => slots(candidate).tag === "legend",
      ) !== child
    )
      return true;
    child = parent;
  }
  return false;
}

function willValidate(element: SNElement): boolean {
  switch (slots(element).tag) {
    case "input": {
      if (
        UNVALIDATED_INPUTS.has(element.type) ||
        slots(element).attributes.has("readonly")
      )
        return false;
      break;
    }
    case "textarea": {
      if (slots(element).attributes.has("readonly")) return false;
      break;
    }
    case "select": {
      break;
    }
    case "button": {
      if (element.type !== "submit") return false;
      break;
    }
    default: {
      if (
        slots(element).association == null ||
        slots(element).attributes.has("readonly")
      )
        return false;
    }
  }
  return (
    !isDisabledControl(element) &&
    closest(element, (ancestor) => slots(ancestor).tag === "datalist") == null
  );
}

export function ownerSelect(option: SNElement): SNElement | null {
  for (
    let parent = slots(option).parent;
    parent instanceof SNElement;
    parent = slots(parent).parent
  ) {
    if (slots(parent).tag === "select") return parent;
    if (slots(parent).tag === "datalist" || slots(parent).tag === "option")
      return null;
  }
  return null;
}

export function optionsOf(select: SNElement): Array<SNElement> {
  const out: Array<SNElement> = [];
  const visit = (parent: SNElement): void => {
    for (const child of nodesOf(parent)) {
      if (!(child instanceof SNElement)) continue;
      if (slots(child).tag === "option") out.push(child);
      else if (slots(child).tag !== "select" && slots(child).tag !== "datalist")
        visit(child);
    }
  };
  if (slots(select).tag === "select") visit(select);
  return out;
}

function selectedOptionsOf(select: SNElement): Array<SNElement> {
  return optionsOf(select).filter((option) => option.selected);
}

function displaySize(select: SNElement): number {
  const size = Number(
    /^\s*\d+/.exec(slots(select).attributes.get("size") ?? "")?.[0] ?? 0,
  );
  if (size > 0) return size;
  return slots(select).attributes.has("multiple") ? 4 : 1;
}

function isMenuList(select: SNElement): boolean {
  return !slots(select).attributes.has("multiple") && displaySize(select) <= 1;
}

function setSelectedness(option: SNElement, isSelected: boolean): void {
  const state = isSelected ? SELECTED_STATE : 0;
  if (slots(option).selectedState === state) return;
  slots(option).selectedState = state;
  emitState(option);
  markValidity();
}

function deselectOthers(select: SNElement, kept: SNElement): void {
  for (const option of optionsOf(select))
    if (option !== kept) setSelectedness(option, false);
}

function askForReset(select: SNElement): void {
  if (slots(select).attributes.has("multiple")) return;
  const options = optionsOf(select);
  const selected = options.filter((option) => option.selected);
  const extra = selected.slice(0, -1);
  for (const option of extra) setSelectedness(option, false);
  if (selected.length > 0 || displaySize(select) !== 1) return;
  const first = options.find((option) => !isDisabledControl(option));
  if (first != null) setSelectedness(first, true);
}

function optionsInserted(node: SNChild): void {
  if (!(node instanceof SNElement)) return;
  const select = slots(node).tag === "select" ? null : ownerSelect(node);
  if (select == null) return;
  if (!slots(select).attributes.has("multiple")) {
    const inserted =
      slots(node).tag === "option"
        ? [node]
        : optionsOf(select).filter((option) =>
            isInclusiveAncestor(node, option),
          );
    const last = inserted.findLast((option) => option.selected);
    if (last != null) deselectOthers(select, last);
  }
  askForReset(select);
}

function isInclusiveAncestor(ancestor: SNNode, node: SNNode): boolean {
  for (
    let current: SNNode | null = node;
    current != null;
    current = slots(current).parent
  )
    if (current === ancestor) return true;
  return false;
}

function optionsRemoved(parent: SNParent, node: SNChild): void {
  if (!(node instanceof SNElement) || !(parent instanceof SNElement)) return;
  const select = slots(parent).tag === "select" ? parent : ownerSelect(parent);
  if (select != null && (slots(node).tag === "option" || hasOption(node)))
    askForReset(select);
}

function hasOption(element: SNElement): boolean {
  for (const child of nodesOf(element))
    if (
      child instanceof SNElement &&
      (slots(child).tag === "option" || hasOption(child))
    )
      return true;
  return false;
}

function optionAttributeChanged(element: SNElement, name: string): void {
  if (name === "selected" && slots(element).tag === "option") {
    if (slots(element).isSelectednessDirty) return;
    const isSelected = slots(element).attributes.has("selected");
    setSelectedness(element, isSelected);
    const select = ownerSelect(element);
    if (select == null) return;
    if (isSelected && !slots(select).attributes.has("multiple"))
      deselectOthers(select, element);
    askForReset(select);
  } else if (
    slots(element).tag === "select" &&
    (name === "multiple" || name === "size")
  )
    askForReset(element);
}

function resetSelect(select: SNElement): void {
  for (const option of optionsOf(select)) {
    slots(option).isSelectednessDirty = false;
    setSelectedness(option, slots(option).attributes.has("selected"));
  }
  askForReset(select);
}

export function setOptionAt(
  select: SNElement,
  index: number,
  option: unknown,
): void {
  if (
    option != null &&
    !(option instanceof SNElement && slots(option).tag === "option")
  )
    throw new TypeError(
      `Failed to set an indexed property [${index}] on 'HTMLOptionsCollection': parameter 2 is not of type 'HTMLOptionElement'.`,
    );
  const options = optionsOf(select);
  if (option == null) {
    options[index]?.remove();
    return;
  }
  for (let count = options.length; count < index; count++)
    insertNode(select, ownerOf(select).createElement("option"), null);
  const old = optionsOf(select)[index];
  if (old == null) {
    insertNode(select, option, null);
    return;
  }
  const parent = slots(old).parent;
  const anchor = slots(old).next;
  old.remove();
  if (parent != null) insertNode(parent, option, anchor);
}

export function setOptionCount(select: SNElement, next: number): void {
  const count = next >>> 0;
  const options = optionsOf(select);
  for (const option of options.slice(count)) option.remove();
  for (let index = options.length; index < count; index++)
    insertNode(select, ownerOf(select).createElement("option"), null);
}

function isPlaceholderSelected(select: SNElement): boolean {
  const [selected] = selectedOptionsOf(select);
  if (selected == null) return true;
  if (displaySize(select) > 1 || slots(select).attributes.has("multiple"))
    return false;
  const [first] = optionsOf(select);
  return (
    selected === first && slots(first).parent === select && first.value === ""
  );
}

function isMissing(element: SNElement): boolean {
  const isRequired = slots(element).attributes.has("required");
  if (
    (slots(element).tag === "textarea" ||
      (slots(element).tag === "input" && TEXT_ENTRY.has(element.type))) &&
    (isDisabledControl(element) || slots(element).attributes.has("readonly"))
  )
    return false;
  if (slots(element).tag === "select")
    return isRequired && isPlaceholderSelected(element);
  if (slots(element).tag === "textarea")
    return isRequired && element.value === "";
  if (slots(element).tag !== "input" || NEVER_MISSING.has(element.type))
    return false;
  switch (element.type) {
    case "radio": {
      const name = slots(element).attributes.get("name");
      if (name == null || name === "") return false;
      const group = radioGroup(element);
      return (
        group.some((radio) => slots(radio).attributes.has("required")) &&
        group.every((radio) => !radio.checked)
      );
    }
    case "checkbox": {
      return isRequired && !element.checked;
    }
    case "file": {
      return isRequired && (element.files?.length ?? 0) === 0;
    }
    default: {
      return isRequired && element.value === "";
    }
  }
}

function validityOf(element: SNElement): Validity {
  const { association } = slots(element);
  if (association != null) return association.validity;
  if (!["input", "select", "textarea", "button"].includes(slots(element).tag)) {
    const message = slots(element).customValidity;
    return {
      flags: new Set(message === "" ? [] : ["customError" as const]),
      message,
    };
  }
  return validate({
    type: element.type,
    tag: slots(element).tag,
    value: element.value,
    rawValue: rawValueOf(element),
    defaultValue: slots(element).attributes.get("value") ?? null,
    attributes: slots(element).attributes,
    isMissing: isMissing(element),
    isUserEdited: slots(element).isUserEdited,
    customMessage: slots(element).customValidity,
    profile: profile(),
  });
}

function controlState(element: SNElement): number {
  if (!willValidate(element)) return 0;
  const { flags } = validityOf(element);
  let state = flags.size === 0 ? VALID : INVALID;
  const isTextEntry =
    slots(element).tag === "textarea" || TEXT_ENTRY_TYPES.has(element.type);
  if (flags.size > (isTextEntry && flags.has("valueMissing") ? 1 : 0))
    state |= REPORTED_INVALID;
  if (slots(element).hasUserValidity) state |= USER_VALIDITY;
  if (slots(element).tag !== "input") return state;
  const range = rangeState(
    element.type,
    element.value,
    slots(element).attributes,
    slots(element).attributes.get("value") ?? null,
  );
  if (range === "in") state |= IN_RANGE;
  else if (range === "out") state |= OUT_OF_RANGE;
  return state;
}

function updateValidityState(element: SNElement, state: number): void {
  if (slots(element).validityState === state) return;
  slots(element).validityState = state;
  emitState(element);
}

function radioGroupKey(radio: SNElement): string {
  return `${slots(groupRoot(radio)).nodeId}:${slots(radio).attributes.get("name") ?? ""}`;
}

function isIndeterminate(
  element: SNElement,
  checkedGroups: Set<string>,
): boolean {
  if (slots(element).tag !== "input") return false;
  if (element.type === "checkbox") return slots(element).isIndeterminate;
  return (
    element.type === "radio" &&
    !slots(element).checkedness &&
    ((slots(element).attributes.get("name") ?? "") === "" ||
      !checkedGroups.has(radioGroupKey(element)))
  );
}

function syncValidity(): void {
  if (!validation.isStale) return;
  validation.isStale = false;
  const invalid: Array<SNElement> = [];
  const owners: Array<SNElement> = [];
  const checkedGroups = new Set<string>();
  for (const element of validated)
    if (slots(element).checkedness && element.type === "radio")
      checkedGroups.add(radioGroupKey(element));
  for (const element of validated) {
    if (slots(element).tag === "form" || slots(element).tag === "fieldset") {
      owners.push(element);
      continue;
    }
    const state =
      controlState(element) |
      (isIndeterminate(element, checkedGroups) ? INDETERMINATE_STATE : 0);
    if ((state & INVALID) !== 0) invalid.push(element);
    updateValidityState(element, state);
  }
  for (const owner of owners) {
    const isInvalid = invalid.some((control) =>
      slots(owner).tag === "form"
        ? formOwner(control) === owner
        : isInside(owner, control),
    );
    updateValidityState(owner, isInvalid ? INVALID : VALID);
  }
}

type Check = "valid" | "handled" | "unhandled";

function checkControl(element: SNElement): Check {
  if (!willValidate(element) || validityOf(element).flags.size === 0)
    return "valid";
  const event = fire(element, "invalid", { cancelable: true });
  return event.defaultPrevented ? "handled" : "unhandled";
}

function invalidControls(form: SNElement): Array<[SNElement, Check]> {
  const invalid: Array<[SNElement, Check]> = [];
  for (const control of formControls(form)) {
    const check = checkControl(control);
    if (check !== "valid") invalid.push([control, check]);
  }
  return invalid;
}

const bubble: { id: number | null; keyboard: number } = {
  id: null,
  keyboard: 0,
};

function hideBubble(): void {
  if (bubble.id == null) return;
  if (Forms.supported) Forms.hideBubble(bubble.id);
  bubble.id = null;
}

function showBubble(element: SNElement, isRevealed = true): void {
  const visible = (nativeHost()?.viewport?.()[1] ?? 0) - bubble.keyboard;
  const rect = element.getBoundingClientRect();
  if (isRevealed && (rect.top < 0 || rect.bottom > visible))
    element.scrollIntoView();
  bubble.id = slots(element).nodeId;
  const anchor = element.getBoundingClientRect();
  if (Forms.supported)
    Forms.showBubble(
      slots(element).nodeId,
      element.validationMessage,
      boxOf(anchor),
      visible,
    );
}

export function keyboardMoved(inset: number): void {
  bubble.keyboard = inset;
  moveBubble(true);
}

function moveBubble(isRevealed: boolean): void {
  const shown = bubble.id == null ? null : bridge.element(bubble.id);
  if (shown?.isConnected === true) showBubble(shown, isRevealed);
}

function reveal(element: SNElement): void {
  focusElement(element, false);
  if (!isConnectedAnywhere(element)) return;
  hideBubble();
  showBubble(element);
}

function isValidAfterReport(form: SNElement): boolean {
  const invalid = invalidControls(form);
  const first = invalid.find(([, check]) => check === "unhandled");
  if (first != null) reveal(first[0]);
  return invalid.length === 0;
}
const EDITABLE = new Set(["", "true", "plaintext-only"]);
const LABELABLE = new Set([
  "button",
  "input",
  "meter",
  "output",
  "progress",
  "select",
  "textarea",
]);

export function bodyOrRoot(): SNElement {
  return bodyOf(document) ?? html;
}

export function activeElement(): SNElement {
  return focus.element ?? bodyOrRoot();
}

function isFocusable(element: SNElement): boolean {
  if (
    hasDisabledFlag(element) ||
    isDisabledFormControl(element) ||
    !isConnectedNode(element) ||
    closest(element, (ancestor) => slots(ancestor).attributes.has("inert")) !=
      null ||
    dialogs.hooks?.isBlocked(element) === true
  )
    return false;
  if (slots(element).attributes.has("tabindex")) return true;
  switch (slots(element).tag) {
    case "input": {
      return element.type !== "hidden";
    }
    case "textarea":
    case "select":
    case "button":
    case "geolocation": {
      return true;
    }
    case "a": {
      return slots(element).attributes.has("href");
    }
    case "summary": {
      return detailsOf(element) != null;
    }
    case "details": {
      return childElements(element).every(
        (child) => slots(child).tag !== "summary",
      );
    }
    case "body": {
      return (
        isEditingHost(element) ||
        Reflect.get(ownerOf(element), "designMode") === "on"
      );
    }
    default: {
      return isEditingHost(element);
    }
  }
}

function isEditingHost(element: SNElement): boolean {
  const value = slots(element).attributes.get("contenteditable");
  if (value == null || !EDITABLE.has(value.toLowerCase())) return false;
  const parent = nodeTree.element(element);
  return parent == null || !isContentEditable(parent);
}

const detailsToggles = new Map<
  number,
  { oldState: string; newState: string }
>();

function detailsToggled(details: SNElement, isOpen: boolean): void {
  queueDetailsToggle(details, isOpen);
  const name = slots(details).attributes.get("name") ?? "";
  const root = rootOf(details);
  const scope = root === document ? html : root;
  if (
    isOpen &&
    name !== "" &&
    (scope instanceof SNElement || scope instanceof SNFragment)
  )
    for (const other of descendants(scope))
      if (
        other !== details &&
        slots(other).tag === "details" &&
        slots(other).attributes.get("name") === name
      )
        writeAttribute(other, "open", null);
}

function queueDetailsToggle(details: SNElement, isOpen: boolean): void {
  const newState = isOpen ? "open" : "closed";
  const pending = detailsToggles.get(slots(details).nodeId);
  if (pending != null) {
    pending.newState = newState;
    return;
  }
  detailsToggles.set(slots(details).nodeId, {
    oldState: isOpen ? "closed" : "open",
    newState,
  });
  setTimeout(() => {
    const state = detailsToggles.get(slots(details).nodeId);
    detailsToggles.delete(slots(details).nodeId);
    if (state == null) return;
    const event = new ToggleEvent("toggle", state);
    trust(event);
    dispatch(details, event);
  }, 0);
}

function detailsOf(summary: SNElement): SNElement | null {
  const details = slots(summary).parent;
  if (!(details instanceof SNElement) || slots(details).tag !== "details")
    return null;
  const first = childElements(details).find(
    (child) => slots(child).tag === "summary",
  );
  return first === summary ? details : null;
}

type FireInit = EventInit & {
  key?: string;
  code?: string;
  location?: number;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  modifierCapsLock?: boolean;
  modifierNumLock?: boolean;
  modifierScrollLock?: boolean;
  repeat?: boolean;
  keyCode?: number;
  charCode?: number;
  detail?: number;
  data?: string | null;
  inputType?: string;
  isComposing?: boolean;
  relatedTarget?: SNElement | null;
  submitter?: SNElement | null;
  formData?: object;
  pointerId?: number;
  pointerType?: string;
  buttons?: number;
  button?: number;
  clientX?: number;
  clientY?: number;
  screenX?: number;
  screenY?: number;
};

const EVENT_KINDS = new Map<string, string>([
  ["focus", "focus"],
  ["blur", "focus"],
  ["focusin", "focus"],
  ["focusout", "focus"],
  ["DOMFocusIn", "focus"],
  ["DOMFocusOut", "focus"],
  ["keydown", "key"],
  ["keyup", "key"],
  ["keypress", "key"],
  ["input", "input"],
  ["beforeinput", "input"],
  ["submit", "submit"],
  ["formdata", "formdata"],
  ["compositionstart", "composition"],
  ["compositionupdate", "composition"],
  ["compositionend", "composition"],
  ["click", "mouse"],
  ["dblclick", "mouse"],
  ["contextmenu", "mouse"],
]);

const UNCOMPOSED = new Set([
  "change",
  "submit",
  "reset",
  "select",
  "toggle",
  "load",
  "error",
]);

function createEvent(type: string, fired: FireInit): Event {
  const kind =
    EVENT_KINDS.get(type) ??
    (type.startsWith("pointer") ? "pointer" : undefined) ??
    (type.startsWith("mouse") ? "mouse" : "event");
  const init = {
    composed: kind !== "event" && kind !== "submit" && !UNCOMPOSED.has(type),
    ...fired,
  };
  switch (kind) {
    case "focus": {
      return new FocusEvent(type, { view: globalThis, ...init });
    }
    case "key": {
      return new KeyboardEvent(type, {
        ...init,
        code:
          init.code ?? (init.key === "Unidentified" ? "" : (init.key ?? "")),
      });
    }
    case "input": {
      return type === "input" && init.inputType == null
        ? new Event(type, init)
        : new InputEvent(type, init);
    }
    case "submit": {
      return new SubmitEvent(type, init);
    }
    case "composition": {
      return new CompositionEvent(type, { view: globalThis, ...init });
    }
    case "formdata": {
      return new FormDataEvent(type, {
        ...init,
        formData: init.formData ?? {},
      });
    }
    case "pointer": {
      const pointerInit = { ...init, pointerType: "touch", isPrimary: true };
      if (type !== "pointermove") return new PointerEvent(type, pointerInit);
      const coalesced = new PointerEvent(type, pointerInit);
      trust(coalesced);
      return new PointerEvent(type, {
        ...pointerInit,
        coalescedEvents: [coalesced],
      });
    }
    case "mouse": {
      return new MouseEvent(type, { ...init, detail: 1 });
    }
    default: {
      return new Event(type, init);
    }
  }
}

function fire(target: SNElement, type: string, init: FireInit = {}): Event {
  const event = createEvent(type, init);
  trust(event);
  dispatch(target, event);
  return event;
}

function fireChange(element: SNElement): void {
  slots(element).hasUserValidity = true;
  markValidity();
  fire(element, "change", { bubbles: true });
}

function commitChange(element: SNElement): void {
  if (!isTextControl(element) || !focus.isEdited) return;
  focus.isEdited = false;
  fireChange(element);
}

export function blurFocus(): void {
  focusElement(null, false);
}

export function focusTo(element: SNElement): void {
  focusElement(element, false, false, slots(element).tag === "dialog");
}

function* flatDescendants(root: SNElement): Generator<SNElement> {
  if (shadows.count > 0) settleSlots();
  const shadow = slots(root).shadow;
  const children =
    shadow == null
      ? isSlot(root) && rootOf(root) instanceof SNShadowRoot
        ? flattened(root)
        : nodesOf(root)
      : nodesOf(shadow);
  for (const child of children) {
    if (!(child instanceof SNElement)) continue;
    yield child;
    yield* flatDescendants(child);
  }
}

export function autofocusDelegate(root: SNElement): SNElement | null {
  for (const element of flatDescendants(root)) {
    if (!slots(element).attributes.has("autofocus")) continue;
    const target =
      slots(element).shadow?.delegatesFocus === true
        ? focusDelegate(element)
        : isFocusable(element)
          ? element
          : null;
    if (target != null) return target;
  }
  return null;
}

export function dialogFocusTarget(dialog: SNElement): SNElement | null {
  const delegate = autofocusDelegate(dialog);
  if (delegate != null) return delegate;
  for (const element of flatDescendants(dialog)) {
    const target =
      slots(element).shadow?.delegatesFocus === true
        ? focusDelegate(element)
        : isFocusable(element)
          ? element
          : null;
    if (target != null) return target;
  }
  return null;
}

export function setTopLayer(
  entries: Array<{
    element: SNElement;
    isModal: boolean;
    isPopover: boolean;
    isFullscreen: boolean;
    anchor: SNElement | null;
  }>,
): void {
  const next = entries.map(({ element }) => element);
  const changed = new Set([...dialogs.layer, ...next]);
  for (const element of changed) {
    const entry = entries.find((item) => item.element === element);
    const state =
      (entry?.isModal === true ? MODAL_STATE : 0) |
      (entry?.isPopover === true ? POPOVER_OPEN_STATE : 0) |
      (entry?.isFullscreen === true ? FULLSCREEN_STATE : 0);
    if (slots(element).layerState === state) continue;
    slots(element).layerState = state;
    emitState(element);
  }
  dialogs.layer = next;
  bridge.setTopLayer(
    entries
      .map(({ element, anchor }) =>
        anchor == null
          ? String(slots(element).nodeId)
          : `${slots(element).nodeId}:${slots(anchor).nodeId}`,
      )
      .join(" "),
  );
}

export function composedParentElement(node: SNNode): SNElement | null {
  let current = composedParent(node);
  while (current != null && !(current instanceof SNElement))
    current = composedParent(current);
  return current;
}

export function flatParentElement(node: SNNode): SNElement | null {
  let current = flatParent(node);
  while (current != null && !(current instanceof SNElement))
    current = flatParent(current);
  return current;
}

export function isFlatInclusiveAncestor(
  ancestor: SNElement,
  node: SNNode,
): boolean {
  if (shadows.count > 0) settleSlots();
  for (
    let current: SNNode | null = node;
    current != null;
    current = flatParent(current)
  )
    if (current === ancestor) return true;
  return false;
}

export function isComposedInclusiveAncestor(
  ancestor: SNElement | null,
  node: SNNode | null,
): boolean {
  return ancestor != null && node != null && isShadowIncluding(ancestor, node);
}

export function elementInScope(
  element: SNElement,
  id: string,
): SNElement | null {
  const root = rootOf(element);
  const scope = root instanceof SNDocument ? html : root;
  if (!(scope instanceof SNElement || scope instanceof SNFragment)) return null;
  if (scope instanceof SNElement && slots(scope).attributes.get("id") === id)
    return scope;
  for (const candidate of descendants(scope))
    if (slots(candidate).attributes.get("id") === id) return candidate;
  return null;
}

function focusBits(): number {
  return FOCUS | (focus.isPointer ? 0 : FOCUS_VISIBLE);
}

function didLeavePseudoFocus(
  next: SNElement | null,
  isKeyboard: boolean,
): boolean {
  if (focus.pseudo == null) return false;
  setPseudoFocus(null);
  if (next == null || next !== focus.element) return false;
  if (isKeyboard) focus.isPointer = false;
  setFocusState(next, focusBits());
  return true;
}

function focusHostField(element: SNElement): void {
  const host = nativeHost();
  const id = slots(element).nodeId;
  const selected = host?.focus?.(id);
  if (selected != null) host?.selected?.(id, ...selected);
}

function focusElement(
  next: SNElement | null,
  isFromHost: boolean,
  isKeyboard = false,
  isForced = false,
): void {
  if (next != null && !isForced && !canKeepFocus(next)) return;
  if (didLeavePseudoFocus(next, isKeyboard) || next === focus.element) return;
  navigationHooks.focusChanged?.();
  const previous = focus.element;
  const host = nativeHost();
  if (previous != null) {
    hideFieldPopups(previous);
    commitChange(previous);
    focus.element = null;
    setFocusState(previous, 0);
    hostFocus(previous, 0);
    leaveFocused(previous);
    if (
      !isFromHost &&
      isTextControl(previous) &&
      (next == null || !isTextControl(next))
    )
      host?.blur?.(slots(previous).nodeId);
    fire(previous, "blur", { relatedTarget: next });
    fire(previous, "focusout", { bubbles: true, relatedTarget: next });
    fire(previous, "DOMFocusOut", { bubbles: true, relatedTarget: next });
  }
  if (next == null || focus.element != null) {
    if (next == null) textHooks.focused(null);
    return;
  }
  focus.element = next;
  focus.start = null;
  if (isSelectable(next)) selectFocused(next, isFromHost);
  focus.isEdited = false;
  if (isKeyboard) focus.isPointer = false;
  hostFocus(next, FOCUS);
  setFocusState(
    next,
    FOCUS | (!focus.isPointer || isTextControl(next) ? FOCUS_VISIBLE : 0),
  );
  if (!isFromHost && isTextControl(next)) focusHostField(next);
  fire(next, "focus", { relatedTarget: previous });
  fire(next, "focusin", { bubbles: true, relatedTarget: previous });
  fire(next, "DOMFocusIn", { bubbles: true, relatedTarget: previous });
  suggest(next);
  textHooks.focused(next);
}

function isLabelable(element: SNElement): boolean {
  if (slots(element).tag === "input") return element.type !== "hidden";
  return (
    LABELABLE.has(slots(element).tag) || slots(element).association != null
  );
}

function labeledControl(label: SNElement): SNElement | null {
  const target = slots(label).attributes.get("for");
  if (target != null) {
    const found = byId(target);
    return found != null && isLabelable(found) ? found : null;
  }
  for (const element of descendants(label))
    if (isLabelable(element)) return element;
  return null;
}

function hasActivation(element: SNElement): boolean {
  switch (slots(element).tag) {
    case "input": {
      return (
        ["checkbox", "radio", "submit", "reset", "image", "file"].includes(
          element.type,
        ) || isPickerType(element.type)
      );
    }
    case "button":
    case "label":
    case "select": {
      return true;
    }
    case "a": {
      return slots(element).attributes.has("href");
    }
    case "summary": {
      return detailsOf(element) != null;
    }
    case "geolocation": {
      return capabilityHooks.activate != null;
    }
    default: {
      return false;
    }
  }
}

function groupRoot(radio: SNElement): SNNode {
  let current: SNNode = radio.form ?? radio;
  for (
    let parent = slots(current).parent;
    parent != null;
    parent = slots(parent).parent
  )
    current = parent;
  return radio.form ?? current;
}

function radioGroup(radio: SNElement): Array<SNElement> {
  const name = slots(radio).attributes.get("name");
  if (name == null || name === "") return [radio];
  const form = radio.form;
  const root = groupRoot(radio);
  if (!(root instanceof SNElement || root instanceof SNFragment))
    return [radio];
  return [...descendants(root)].filter(
    (element) =>
      slots(element).tag === "input" &&
      element.type === "radio" &&
      slots(element).attributes.get("name") === name &&
      element.form === form,
  );
}

function submitButtons(form: SNElement): Array<SNElement> {
  return [...descendants(html)].filter(
    (element) => isSubmitButton(element) && formOwner(element) === form,
  );
}

function canSubmit(form: SNElement): boolean {
  if (hasFlag(sandboxOf(ownerOf(form)), "allow-forms")) return true;
  logError(
    `Blocked form submission to '${formTarget(form, null).action}' because the form's frame is sandboxed and the 'allow-forms' permission is not set.`,
  );
  return false;
}

function submit(form: SNElement, submitter: SNElement | null): void {
  if (!canSubmit(form)) return;
  if (
    !slots(form).attributes.has("novalidate") &&
    slots(submitter)?.attributes.has("formnovalidate") !== true
  ) {
    for (const control of formControls(form))
      slots(control).hasUserValidity = true;
    markValidity();
    if (!isValidAfterReport(form)) return;
  }
  const event = fire(form, "submit", {
    bubbles: true,
    cancelable: true,
    composed: submitter != null,
    submitter,
  });
  if (event.defaultPrevented) {
    awaitSubmission(form);
    return;
  }
  commitAutofill();
  formSubmitted(form, submitter);
}

function commitAutofill(): void {
  autofill.awaited = null;
  nativeHost()?.commitAutofill?.();
}

function awaitSubmission(form: SNElement): void {
  if (nativeHost()?.commitAutofill == null) return;
  if (autofill.awaited == null)
    beforeFlush(function check() {
      const { awaited } = autofill;
      if (awaited == null) {
        flushStarting.delete(check);
        return;
      }
      if (
        isConnectedAnywhere(awaited.form) &&
        awaited.url === roots().document.URL
      )
        return;
      flushStarting.delete(check);
      commitAutofill();
    });
  autofill.awaited = { form, url: roots().document.URL };
}

function resetControl(element: SNElement): void {
  switch (slots(element).tag) {
    case "output": {
      const text = element.defaultValue;
      slots(element).isValueDirty = false;
      element.textContent = text;
      break;
    }
    case "input":
    case "textarea": {
      cleanControl(element);
      if (element.type === "file") element.value = "";
      break;
    }
    case "select": {
      resetSelect(element);
      break;
    }
  }
}

function reset(form: SNElement): void {
  if (fire(form, "reset", { bubbles: true, cancelable: true }).defaultPrevented)
    return;
  for (const element of descendants(html)) {
    if (formOwner(element) !== form) continue;
    if (slots(element).association != null) {
      custom.hooks?.formReset(element);
      continue;
    }
    resetControl(element);
    setAutofilled(element, false);
    slots(element).isUserEdited = false;
    slots(element).hasUserValidity = false;
  }
  markValidity();
}

type Toggle = { isChanged: boolean; restore: () => void };

function toggle(activator: SNElement | null): Toggle | null {
  if (activator == null || slots(activator).tag !== "input") return null;
  if (activator.type === "checkbox") {
    const wasChecked = slots(activator).checkedness;
    const wasIndeterminate = slots(activator).isIndeterminate;
    slots(activator).isIndeterminate = false;
    activator.checked = !wasChecked;
    return {
      isChanged: true,
      restore: () => {
        activator.checked = wasChecked;
        activator.indeterminate = wasIndeterminate;
      },
    };
  }
  if (activator.type !== "radio") return null;
  const group = radioGroup(activator);
  const previous = group.find((element) => element.checked) ?? null;
  for (const element of group) element.checked = element === activator;
  return {
    isChanged: previous !== activator,
    restore: () => {
      for (const element of group) element.checked = element === previous;
    },
  };
}

function activateAfterClick(
  activator: SNElement,
  target: SNElement,
  event: MouseEvent,
): void {
  if (slots(activator).tag === "a") {
    followLink(activator, event.isTrusted);
    return;
  }
  if (slots(activator).tag === "summary") {
    detailsOf(activator)?.toggleAttribute("open");
    return;
  }
  if (slots(activator).tag === "geolocation") {
    capabilityHooks.activate?.(activator, event);
    return;
  }
  if (slots(activator).tag === "label") {
    activateLabel(activator, target, event);
    return;
  }
  if (slots(activator).tag === "select") {
    activateSelect(activator, target, event);
    return;
  }
  if (
    slots(activator).tag === "input" &&
    (activator.type === "file" || isPickerType(activator.type))
  ) {
    showNativePicker(activator);
    return;
  }
  if (isImageButton(activator)) {
    const rect = event.isTrusted ? activator.getBoundingClientRect() : null;
    slots(activator).selectedCoordinate = {
      x: rect == null ? 0 : Math.max(0, Math.trunc(event.clientX - rect.left)),
      y: rect == null ? 0 : Math.max(0, Math.trunc(event.clientY - rect.top)),
    };
  }
  if (dialogs.hooks?.didInvoke(activator) !== true) activateForm(activator);
}

function activateLabel(
  label: SNElement,
  target: SNElement,
  event: MouseEvent,
): void {
  const control = labeledControl(label);
  if (control == null || isInside(control, target)) return;
  focusElement(control, false);
  click(control, event.isTrusted, {}, slots(control).tag !== "select");
}

function selectByValue(select: SNElement, value: string): void {
  let isFound = false;
  for (const option of optionsOf(select)) {
    const isMatch: boolean = !isFound && option.value === value;
    isFound ||= isMatch;
    if (isMatch) slots(option).isSelectednessDirty = true;
    setSelectedness(option, isMatch);
  }
}

function activateSelect(
  select: SNElement,
  target: SNElement,
  event: MouseEvent,
): void {
  if (!event.isTrusted) return;
  if (isMenuList(select)) openSelectPicker(select);
  else pickFromList(select, target);
}

function activateForm(activator: SNElement): void {
  const form = activator.form;
  if (form == null || isDisabledFormControl(activator)) return;
  if (activator.type === "submit" || activator.type === "image")
    submit(form, activator);
  else if (activator.type === "reset") reset(form);
}

function click(
  target: SNElement,
  isTrusted = true,
  at: FireInit = {},
  canActivate = true,
): Event | null {
  if (isDisabledFormControl(target)) return null;
  const activator = closest(target, hasActivation);
  const toggled = toggle(activator);
  const event = new PointerEvent("click", {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: globalThis,
    detail: isTrusted ? 1 : 0,
    pointerId: -1,
    pointerType: "",
    ...at,
  });
  trust(event, isTrusted);
  dispatch(target, event);
  if (event.defaultPrevented) {
    toggled?.restore();
    return event;
  }
  if (activator == null) return event;
  if (toggled?.isChanged === true) {
    fire(activator, "input", { bubbles: true });
    fireChange(activator);
  } else if (toggled == null && canActivate) {
    activateAfterClick(activator, target, event);
  }
  return event;
}

function isDisabledFormControl(element: SNElement): boolean {
  return (
    (CLICK_CONTROLS.has(slots(element).tag) ||
      slots(element).association != null) &&
    isDisabledControl(element)
  );
}

export type Point = { x: number; y: number };

const TOUCHES: Record<string, string> = {
  pointerdown: "touchstart",
  pointermove: "touchmove",
  pointerup: "touchend",
  pointercancel: "touchcancel",
};

const pointer: {
  target: SNElement | null;
  at: FireInit;
  isMouseSuppressed: boolean;
  isClickSuppressed: boolean;
} = {
  target: null,
  at: {},
  isMouseSuppressed: false,
  isClickSuppressed: false,
};

export function hasPointerCapture(
  element: SNElement,
  id: number,
  method: string,
): boolean {
  if (id !== 1)
    throw new DOMException(
      `Failed to execute '${method}' on 'Element': No active pointer with the given id is found.`,
      "NotFoundError",
    );
  return pointer.target === element;
}

export function capturePointer(element: SNElement | null): void {
  if (pointer.target == null || pointer.target === element) return;
  const previous = pointer.target;
  pointer.target = element;
  fire(previous, "lostpointercapture", { bubbles: true, pointerId: 1 });
  if (element != null)
    fire(element, "gotpointercapture", { bubbles: true, pointerId: 1 });
}

export function suppressClick(): void {
  pointer.isClickSuppressed = true;
}

function centerOf(target: SNElement): Point {
  const rect = target.getBoundingClientRect();
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

function rounded(at: FireInit): FireInit {
  return {
    clientX: Math.round(at.clientX ?? 0),
    clientY: Math.round(at.clientY ?? 0),
    screenX: Math.round(at.screenX ?? 0),
    screenY: Math.round(at.screenY ?? 0),
  };
}

function coordinates(point: Point): FireInit {
  return {
    clientX: point.x,
    clientY: point.y,
    screenX: point.x,
    screenY: point.y,
  };
}

function fireTouch(target: SNElement, type: string, point: Point): Event {
  const touch = new Touch({
    identifier: 1,
    target,
    ...coordinates(point),
    pageX: point.x + scroll("scrollX"),
    pageY: point.y + scroll("scrollY"),
    radiusX: 12,
    radiusY: 12,
    force: 1,
  });
  const isDown = type === "touchstart" || type === "touchmove";
  const event = new TouchEvent(type, {
    bubbles: true,
    cancelable: type !== "touchcancel",
    touches: isDown ? [touch] : [],
    targetTouches: isDown ? [touch] : [],
    changedTouches: [touch],
  });
  trust(event);
  dispatch(target, event);
  return event;
}

const RANGE_THUMB = 16;

const slide: {
  element: SNElement | null;
  origin: Point;
  isHorizontal: boolean | null;
  initial: string;
} = { element: null, origin: { x: 0, y: 0 }, isHorizontal: null, initial: "" };

function isRange(element: SNElement): boolean {
  return (
    slots(element).tag === "input" &&
    element.type === "range" &&
    !element.disabled
  );
}

function pixelsOf(element: SNElement, property: string): number {
  const value = Number(computedOf(element, property).replace("px", ""));
  return Number.isFinite(value) ? value : 0;
}

function setRangeFromPoint(element: SNElement, point: Point): void {
  const rect = element.getBoundingClientRect();
  const start = borderOf(element, "left") + pixelsOf(element, "padding-left");
  const end = borderOf(element, "right") + pixelsOf(element, "padding-right");
  const travel = rect.width - start - end - RANGE_THUMB;
  const position = Math.max(
    0,
    Math.min(travel, point.x - rect.x - start - RANGE_THUMB / 2),
  );
  const ratio = travel > 0 ? position / travel : 0;
  const isRtl = computedOf(element, "direction") === "rtl";
  const fraction = isRtl ? 1 - ratio : ratio;
  const { min, max } = stepRange("range", slots(element).attributes, null);
  const value = sanitizeValue(
    "range",
    String(min + fraction * (max - min)),
    slots(element).attributes,
  );
  if (value === element.value) return;
  element.value = value;
  slots(element).isUserEdited = true;
  fire(element, "input", { bubbles: true });
}

function slideRange(
  target: SNElement,
  type: string,
  point: Point,
  isPrevented: boolean,
): void {
  if (type === "pointerdown") {
    slide.element = !isPrevented && isRange(target) ? target : null;
    if (slide.element == null) return;
    slide.origin = point;
    slide.isHorizontal = null;
    slide.initial = target.value;
    setRangeFromPoint(target, point);
    return;
  }
  const { element } = slide;
  if (element == null) return;
  if (type === "pointermove") {
    slide.isHorizontal ??=
      Math.abs(point.x - slide.origin.x) >= Math.abs(point.y - slide.origin.y);
    if (!isPrevented && slide.isHorizontal) setRangeFromPoint(element, point);
    return;
  }
  slide.element = null;
  if (element.value !== slide.initial) fireChange(element);
}

function press(target: SNElement, type: string, point: Point): Event {
  if (type === "pointerdown") {
    pointer.target = target;
    pointer.isMouseSuppressed = false;
    pointer.isClickSuppressed = false;
  }
  const captured = pointer.target ?? target;
  pointer.at = coordinates(point);
  const isPressed = type === "pointerdown" || type === "pointermove";
  const event = fire(captured, type, {
    ...pointer.at,
    bubbles: true,
    cancelable: type !== "pointercancel",
    pointerId: 1,
    buttons: isPressed ? 1 : 0,
  });
  const touch = fireTouch(captured, TOUCHES[type] ?? "touchcancel", point);
  slideRange(captured, type, point, touch.defaultPrevented);
  if (type === "pointerdown") dialogs.hooks?.pointerDown(captured, point);
  else if (type === "pointerup") dialogs.hooks?.pointerUp(target, point);
  if (type === "pointerdown" && event.defaultPrevented)
    pointer.isMouseSuppressed = true;
  if (type !== "pointermove" && touch.defaultPrevented)
    pointer.isClickSuppressed = true;
  if (isPressed) return event;
  pointer.target = null;
  if (type === "pointercancel") {
    pointer.isMouseSuppressed = false;
    pointer.isClickSuppressed = false;
  }
  return event;
}

export function activate(
  hit: SNElement,
  type: string,
  point?: Point,
): Event | null {
  const target = dialogs.hooks?.retarget(hit) ?? hit;
  if (hasDisabledFlag(target)) return null;
  if (type.startsWith("pointer"))
    return press(target, type, point ?? centerOf(pointer.target ?? target));
  if (type !== "click")
    return fire(target, type, { bubbles: true, cancelable: true });
  const at = rounded(point == null ? pointer.at : coordinates(point));
  const { isMouseSuppressed, isClickSuppressed } = pointer;
  pointer.isMouseSuppressed = false;
  pointer.isClickSuppressed = false;
  if (isClickSuppressed) return null;
  const mousedown = isMouseSuppressed
    ? null
    : fire(target, "mousedown", {
        ...at,
        bubbles: true,
        cancelable: true,
        buttons: 1,
      });
  if (mousedown != null && !mousedown.defaultPrevented) {
    textHooks.tap(at.clientX ?? 0, at.clientY ?? 0);
    moveFocus(target);
  }
  if (!isMouseSuppressed)
    fire(target, "mouseup", { ...at, bubbles: true, cancelable: true });
  const scrollPseudo = point == null ? null : scrollPseudoAt(point);
  const event = click(target, true, {
    ...at,
    pointerId: 1,
    pointerType: "touch",
  });
  if (scrollPseudo != null && event?.defaultPrevented === false)
    activateScrollPseudo(scrollPseudo, false);
  return event;
}

function clickFocusTarget(target: SNElement): SNElement | null {
  let current: SNNode | null = target;
  while (current != null) {
    if (current instanceof SNElement) {
      if (slots(current).shadow?.delegatesFocus === true)
        return focus.element != null &&
          isShadowIncluding(current, focus.element)
          ? focus.element
          : focusDelegate(current);
      if (isFocusable(current)) return current;
    }
    current = flatParent(current);
  }
  return null;
}

function moveFocus(target: SNElement): void {
  focus.isPointer = true;
  const focusable = clickFocusTarget(target);
  const label = closest(target, (element) => slots(element).tag === "label");
  const isOwnLabel =
    focusable == null &&
    label != null &&
    focus.element != null &&
    labeledControl(label) === focus.element;
  if (!isOwnLabel && (focusable == null || !isInside(focusable, focus.element)))
    focusElement(focusable, false);
  if (focusable == null && !isOwnLabel) focus.start = target;
}

function implicitSubmit(input: SNElement): void {
  const form = input.form;
  if (form == null) return;
  const [button] = submitButtons(form);
  if (button != null) {
    click(button, true, { detail: 0 });
    return;
  }
  const fields = [...descendants(html)].filter(
    (element) =>
      element.form === form &&
      slots(element).tag === "input" &&
      TEXT_ENTRY.has(element.type),
  );
  if (fields.length <= 1) submit(form, null);
}

const pending: {
  edit: {
    id: number;
    inputType: string;
    data: string | null;
    isCanceled: boolean;
  } | null;
  undone: { id: number; caret: number } | null;
} = { edit: null, undone: null };

function didPaste(element: SNElement, value: string): boolean {
  pending.edit = null;
  const entries = pastedEntries(value);
  const target = focus.element ?? element;
  const paste = new ClipboardEvent("paste", {
    bubbles: true,
    cancelable: true,
    composed: true,
    clipboardData: pastedData(entries),
  });
  trust(paste);
  dispatch(target, paste);
  if (paste.defaultPrevented) return false;
  const plain = entries.find((entry) => entry.type === "text/plain");
  if (plain == null || !isTextControl(target)) return true;
  const text = new TextDecoder().decode(plain.data);
  const before = fire(target, "beforeinput", {
    bubbles: true,
    cancelable: true,
    inputType: "insertFromPaste",
    data: text,
  });
  if (before.defaultPrevented) return false;
  pending.edit = {
    id: slots(target).nodeId,
    inputType: "insertFromPaste",
    data: text,
    isCanceled: false,
  };
  return true;
}

function didChangeHistory(element: SNElement, value: string): boolean {
  pending.edit = null;
  const target = focus.element ?? element;
  const undone = pending.undone;
  pending.undone = null;
  if (value === "" && undone?.id === slots(target).nodeId)
    selectControl(target, undone.caret, undone.caret, "none", {
      isSelectFired: false,
      isForced: true,
    });
  if (value === "" || !isTextControl(target)) return true;
  const inputType = value === "redo" ? "historyRedo" : "historyUndo";
  const before = fire(target, "beforeinput", {
    bubbles: true,
    cancelable: true,
    inputType,
    data: null,
  });
  pending.edit = {
    id: slots(target).nodeId,
    inputType,
    data: null,
    isCanceled: before.defaultPrevented,
  };
  return !before.defaultPrevented;
}

function replaceControlText(
  element: SNElement,
  from: number,
  to: number,
  text: string,
): void {
  const value = element.value;
  if (hasLiveValue(element))
    setLiveValue(element, value.slice(0, from) + text + value.slice(to));
  else
    writeAttribute(
      element,
      "value",
      value.slice(0, from) + text + value.slice(to),
      false,
    );
  const caret = from + text.length;
  selectControl(element, caret, caret, "none", { isSelectFired: false });
  slots(element).isUserEdited = true;
  markValidity();
  if (element === focus.element) focus.isEdited = true;
}

function codePointBefore(text: string, index: number): number {
  return (text.codePointAt(index - 2) ?? 0) > 0xff_ff ? 2 : 1;
}

function codePointAfter(text: string, index: number): number {
  return (text.codePointAt(index) ?? 0) > 0xff_ff ? 2 : 1;
}

function didEditControl(
  element: SNElement,
  [from, to]: [number, number],
  inserted: string,
  inputType: string,
  data: string | null = null,
): boolean {
  if (!isMutable(element)) return false;
  replaceControlText(element, from, to, inserted);
  fire(element, "input", { bubbles: true, inputType, data });
  return true;
}

function clipboardEvent(element: SNElement, type: string): ClipboardEvent {
  const event = new ClipboardEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    clipboardData: new DataTransfer(),
  });
  trust(event);
  dispatch(element, event);
  return event;
}

function didCopyControl(
  element: SNElement,
  start: number,
  end: number,
  type: string,
): boolean {
  const event = clipboardEvent(element, type);
  const data = event.defaultPrevented
    ? (event.clipboardData?.getData("text/plain") ?? "")
    : element.value.slice(start, end);
  if (data !== "") writeClipboard(textEntries(data, ""));
  return !event.defaultPrevented;
}

function didTransposeControl(element: SNElement, start: number): boolean {
  const text = element.value;
  if (start === 0 || text.length < 2 || !isMutable(element)) return false;
  const at = Math.min(start, text.length - 1);
  const pair = `${text[at] ?? ""}${text[at - 1] ?? ""}`;
  const before = fire(element, "beforeinput", {
    bubbles: true,
    cancelable: true,
    inputType: "insertTranspose",
    data: pair,
  });
  if (before.defaultPrevented) return true;
  replaceControlText(element, at - 1, at + 1, pair);
  fire(element, "input", { bubbles: true, inputType: "insertTranspose" });
  return true;
}

type ControlCommand = (
  element: SNElement,
  selected: [number, number],
  value: string,
) => boolean;

const CONTROL_COMMANDS = new Map<string, ControlCommand>([
  [
    "inserttext",
    (element, selected, value) =>
      didEditControl(element, selected, value, "insertText", value),
  ],
  [
    "inserthtml",
    (element, selected, value) => {
      const template = document.createElement("template");
      template.innerHTML = value;
      const inserted = template.content?.textContent ?? "";
      return slots(element).tag === "textarea"
        ? didEditControl(element, selected, inserted, "")
        : didEditControl(element, selected, inserted, "insertText", inserted);
    },
  ],
  [
    "delete",
    (element, [start, end]) => {
      if (start === 0 && end === 0) return true;
      const from =
        start === end ? start - codePointBefore(element.value, start) : start;
      return didEditControl(element, [from, end], "", "deleteContentBackward");
    },
  ],
  [
    "forwarddelete",
    (element, [start, end]) => {
      if (start === end && start >= element.value.length) return true;
      const to =
        start === end ? start + codePointAfter(element.value, start) : end;
      return didEditControl(element, [start, to], "", "deleteContentForward");
    },
  ],
  [
    "insertlinebreak",
    (element, selected) =>
      slots(element).tag !== "textarea" ||
      didEditControl(element, selected, "\n", "insertLineBreak"),
  ],
  [
    "insertparagraph",
    (element, selected) =>
      slots(element).tag !== "textarea" ||
      didEditControl(element, selected, "\n", "insertParagraph"),
  ],
  [
    "cut",
    (element, [start, end]) =>
      start === end ||
      !didCopyControl(element, start, end, "cut") ||
      didEditControl(element, [start, end], "", "deleteByCut"),
  ],
  [
    "copy",
    (element, [start, end]) => {
      if (start !== end) didCopyControl(element, start, end, "copy");
      return true;
    },
  ],
  [
    "selectall",
    (element) => {
      selectControl(element, 0, element.value.length, "none");
      return true;
    },
  ],
  [
    "unselect",
    (element) => {
      selectControl(element, 0, 0, "none", { isSelectFired: false });
      return true;
    },
  ],
  [
    "transpose",
    (element, [start, end]) =>
      start === end && didTransposeControl(element, start),
  ],
]);

export function editControl(
  element: SNElement,
  command: string,
  value: string,
): boolean | null {
  const { start, end } = controlSelection(element);
  return CONTROL_COMMANDS.get(command)?.(element, [start, end], value) ?? null;
}

const composing: {
  current: { id: number; start: number; base: string; text: string } | null;
} = { current: null };

export type FieldText = {
  text: string;
  start: number;
  end: number;
  marked: [number, number] | null;
};

type Span = { from: number; to: number; text: string };

function fieldText(element: SNElement): FieldText {
  const text = element.value;
  const { start, end } = isSelectable(element)
    ? controlSelection(element)
    : { start: text.length, end: text.length };
  return { text, start, end, marked: null };
}

export function shownField(id: number): [string, number, number] | null {
  const element = bridge.element(id);
  if (element == null || !isTextControl(element)) return null;
  const { text, start, end } = fieldText(element);
  return isSelectable(element) ? [text, start, end] : [text, -1, -1];
}

function editSpan(base: FieldText, next: FieldText): Span {
  const kept = Math.min(base.text.length, next.text.length);
  const after = Math.min(kept, next.text.length - next.end);
  let end = 0;
  while (end < after && base.text.at(-1 - end) === next.text.at(-1 - end))
    end += 1;
  let from = 0;
  while (from < kept - end && base.text[from] === next.text[from]) from += 1;
  return {
    from,
    to: base.text.length - end,
    text: next.text.slice(from, next.text.length - end),
  };
}

function rebased(
  { text, start, end }: FieldText,
  base: FieldText,
  { from, to, text: inserted }: Span,
): Span | null {
  if (from === to || (base.start <= from && to <= base.end))
    return { from: start, to: end, text: inserted };
  if (inserted === "") {
    if (start !== end) return { from: start, to: end, text: "" };
    return from < base.start
      ? { from: Math.max(0, start - (to - from)), to: start, text: "" }
      : { from: start, to: Math.min(text.length, start + to - from), text: "" };
  }
  const word = base.text.slice(0, from).search(/\S*$/);
  const replaced = base.text.slice(word, to);
  return text.slice(0, end).endsWith(replaced)
    ? {
        from: end - replaced.length,
        to: end,
        text: base.text.slice(word, from) + inserted,
      }
    : null;
}

function rebasedMark(
  id: number,
  { text, start, end }: FieldText,
  base: FieldText,
  next: FieldText,
): { text: string; marked: [number, number] | null; caret: number } {
  const [first, last] = base.marked ?? [base.start, base.end];
  const inserted = next.text.slice(
    first,
    next.text.length - (base.text.length - last),
  );
  const { current } = composing;
  const isKept =
    current?.id === id && text.startsWith(current.text, current.start);
  const from = isKept ? current.start : start;
  const to = isKept ? from + current.text.length : end;
  if (!isKept && current != null)
    composing.current = {
      id,
      start: from,
      base: text.slice(0, from) + text.slice(to),
      text: text.slice(from, to),
    };
  return {
    text: text.slice(0, from) + inserted + text.slice(to),
    marked:
      next.marked == null
        ? null
        : [from + next.marked[0] - first, from + next.marked[1] - first],
    caret: from + next.end - first,
  };
}

function withinMaxLength(
  element: SNElement,
  length: number,
  { from, to, text }: Span,
): string {
  const limit: unknown = Reflect.get(element, "maxLength");
  if (typeof limit !== "number" || limit < 0) return text;
  const cut = text.slice(0, Math.max(0, limit - (length - (to - from))));
  return cut !== text && /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

export function hostEdit(
  id: number,
  base: FieldText,
  next: FieldText,
  isFocused: boolean,
): void {
  const own = bridge.element(id);
  const element = isFocused ? focus.element : own;
  if (element == null) return;
  if (!isTextControl(element)) {
    const { text } = editSpan(base, next);
    if (text !== "") textHooks.command("inserttext", text);
    return;
  }
  if (!isMutable(element)) return;
  const target = slots(element).nodeId;
  const before = fieldText(element);
  const isCurrent =
    element === own &&
    before.text === base.text &&
    (!isSelectable(element) ||
      (before.start === base.start && before.end === base.end));
  if (next.marked != null || composing.current?.id === target) {
    const { text, marked, caret } = isCurrent
      ? { ...next, caret: next.end }
      : rebasedMark(target, before, base, next);
    hostInput(target, text, marked, caret);
  } else applyEdit(element, before, base, next, isCurrent);
  if (element === own || !isSelectable(element)) return;
  const { start, end, direction } = controlSelection(element);
  selectControl(element, start, end, direction, {
    isSelectFired: false,
    isEventFired: false,
    isForced: true,
  });
}

function applyEdit(
  element: SNElement,
  before: FieldText,
  base: FieldText,
  next: FieldText,
  isCurrent: boolean,
): void {
  const id = slots(element).nodeId;
  const change = editSpan(base, next);
  const edit = pending.edit?.id === id ? pending.edit : null;
  if (!isCurrent && edit?.inputType.startsWith("history") === true) {
    pending.edit = null;
    return;
  }
  if (edit == null && change.from === change.to && change.text === "") {
    if (isCurrent) hostSelected(id, next.start, next.end);
    return;
  }
  const span = isCurrent ? change : rebased(before, base, change);
  if (span == null) return;
  const text = withinMaxLength(element, before.text.length, span);
  if (text === "" && span.text !== "" && span.from === span.to) return;
  hostInput(
    id,
    before.text.slice(0, span.from) + text + before.text.slice(span.to),
    null,
    isCurrent && text === span.text ? next.end : span.from + text.length,
  );
}

export function hostHistory(
  id: number,
  kind: string,
  base: FieldText,
  next: FieldText,
): void {
  const element = bridge.element(id);
  if (element == null || !isTextControl(element) || !isMutable(element)) return;
  const isDone =
    didChangeHistory(element, kind) && fieldText(element).text === base.text;
  if (!isDone) {
    pending.edit = null;
    return;
  }
  hostInput(id, next.text, null, next.end);
  didChangeHistory(element, "");
}

export function hostSelected(id: number, anchor: number, focus: number): void {
  const element = bridge.element(id);
  if (element == null || !isSelectable(element)) return;
  const start = Math.min(anchor, focus);
  const end = Math.max(anchor, focus);
  selectControl(element, start, end, directionOf(anchor, focus), {
    isSelectFired: start !== end,
    isPushed: false,
  });
}

export function hostInput(
  id: number,
  value: string,
  marked: [number, number] | null = null,
  at?: number,
): void {
  const element = bridge.element(id);
  if (element == null) return;
  if (marked != null || composing.current?.id === id) {
    composeControl(element, value, marked, at);
    return;
  }
  const edit = pending.edit?.id === id ? pending.edit : null;
  pending.edit = null;
  if (edit?.isCanceled === true) {
    emitAttribute(element, "value", element.value);
    return;
  }
  if (edit == null && value === element.value) return;
  const key = {
    bubbles: true,
    cancelable: true,
    key: "Unidentified",
    keyCode: 229,
  };
  if (edit == null) fire(element, "keydown", key);
  if (bubble.id === id) hideBubble();
  const typed = edit == null ? typedOf(element.value, value) : null;
  if (
    typed != null &&
    fire(element, "beforeinput", { ...typed, bubbles: true, cancelable: true })
      .defaultPrevented
  ) {
    emitAttribute(element, "value", element.value);
    fire(element, "keyup", key);
    return;
  }
  const span =
    edit?.inputType.startsWith("history") === true
      ? changedSpan(element.value, value)
      : null;
  const caret = writeHostValue(element, value, span?.end ?? at);
  if (caret != null && span != null) pending.undone = { id, caret };
  userEdited(element);
  fire(element, "input", {
    bubbles: true,
    ...(typed ?? {
      inputType: edit?.inputType ?? "",
      data: edit?.data ?? null,
    }),
  });
  if (edit == null) fire(element, "keyup", key);
  suggest(element);
}

function userEdited(element: SNElement): void {
  slots(element).isUserEdited = true;
  markValidity();
  if (element === focus.element) focus.isEdited = true;
}

function didFireComposing(
  element: SNElement,
  type: "beforeinput" | "input",
  inputType: string,
  data: string | null,
): boolean {
  const isCommit = inputType === "insertFromComposition";
  return !fire(element, type, {
    bubbles: true,
    cancelable: type === "beforeinput" && isCommit,
    inputType,
    data,
    isComposing: !isCommit,
  }).defaultPrevented;
}

function fireComposition(element: SNElement, type: string, data: string): void {
  fire(element, type, { bubbles: true, cancelable: true, data });
}

function insertComposition(
  element: SNElement,
  value: string,
  text: string,
  at?: number,
): void {
  fireComposition(element, "compositionupdate", text);
  didFireComposing(element, "beforeinput", "insertCompositionText", text);
  writeHostValue(element, value, at);
  userEdited(element);
  didFireComposing(
    element,
    "input",
    "insertCompositionText",
    text === "" ? null : text,
  );
}

function markControl(
  element: SNElement,
  value: string,
  [start, end]: [number, number],
  at?: number,
): void {
  const text = value.slice(start, end);
  composing.current =
    text === ""
      ? null
      : {
          id: slots(element).nodeId,
          start,
          base: value.slice(0, start) + value.slice(end),
          text,
        };
  insertComposition(element, value, text, at);
  if (text === "") fireComposition(element, "compositionend", "");
}

function commitControl(
  element: SNElement,
  value: string,
  previous: { start: number; base: string; text: string },
  committed: string,
): void {
  composing.current = null;
  if (profile() === "android") {
    insertComposition(element, value, committed);
    fireComposition(element, "compositionend", committed);
    return;
  }
  didFireComposing(element, "beforeinput", "deleteCompositionText", null);
  writeHostValue(element, previous.base, previous.start);
  if (previous.text !== "")
    didFireComposing(element, "input", "deleteCompositionText", null);
  if (
    committed !== "" &&
    didFireComposing(element, "beforeinput", "insertFromComposition", committed)
  ) {
    writeHostValue(element, value, previous.start + committed.length);
    userEdited(element);
    didFireComposing(element, "input", "insertFromComposition", committed);
  } else {
    emitAttribute(element, "value", element.value);
  }
  fireComposition(element, "compositionend", committed);
}

function composeControl(
  element: SNElement,
  value: string,
  marked: [number, number] | null,
  at?: number,
): void {
  const isAndroid = profile() === "android";
  const key = {
    bubbles: true,
    cancelable: true,
    key: "Unidentified",
    keyCode: 229,
    isComposing: true,
  };
  if (isAndroid) fire(element, "keydown", key);
  const previous = composing.current;
  const isMarking = marked != null && (isAndroid || marked[0] !== marked[1]);
  if (previous == null && marked != null && marked[0] !== marked[1])
    fireComposition(element, "compositionstart", "");
  if (isMarking) markControl(element, value, marked, at);
  else if (previous != null) {
    const added = Math.max(0, value.length - previous.base.length);
    const committed =
      marked == null ? value.slice(previous.start, previous.start + added) : "";
    commitControl(element, value, previous, committed);
  }
  if (isAndroid) fire(element, "keyup", key);
  suggest(element);
}

function writeHostValue(
  element: SNElement,
  value: string,
  at?: number,
): number | null {
  const selected = isSelectable(element)
    ? { ...controlSelection(element) }
    : null;
  const previous = element.value.length;
  if (hasLiveValue(element)) setLiveValue(element, value);
  else writeAttribute(element, "value", value, false);
  if (selected == null) return null;
  const caret = at ?? selected.end + element.value.length - previous;
  selectControl(element, caret, caret, "none", {
    isSelectFired: false,
    isPushed: false,
  });
  return caret;
}

function typedOf(
  before: string,
  after: string,
): { inputType: string; data: string | null } {
  const { start, end } = changedSpan(before, after);
  const inserted = after.slice(start, end);
  return inserted === "" && before.length > after.length
    ? { inputType: "deleteContentBackward", data: null }
    : { inputType: "insertText", data: inserted };
}

function changedSpan(
  before: string,
  after: string,
): { start: number; end: number } {
  let start = 0;
  while (
    start < before.length &&
    start < after.length &&
    before[start] === after[start]
  )
    start += 1;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before.at(-1 - end) === after.at(-1 - end)
  )
    end += 1;
  return { start, end: after.length - end };
}

function suggestions(
  input: SNElement,
): Array<{ value: string; label: string }> {
  const list = input.list;
  if (list == null || !isTextControl(input) || !isMutable(input)) return [];
  const typed = input.value.toLowerCase();
  const found: Array<{ value: string; label: string }> = [];
  for (const option of list.options) {
    const { value, label } = option;
    if (value === "" || option.disabled) continue;
    if (
      value.toLowerCase().includes(typed) ||
      label.toLowerCase().includes(typed)
    )
      found.push({ value, label: label === value ? "" : label });
  }
  return found.length === 1 && found[0]?.value === input.value ? [] : found;
}

function hideFieldPopups(field: SNElement): void {
  if (bubble.id === slots(field).nodeId) hideBubble();
  if (suggesting.id === slots(field).nodeId) hideSuggestions();
}

function hideSuggestions(): void {
  if (suggesting.id === 0) return;
  if (Forms.supported) Forms.hideSuggestions(suggesting.id);
  suggesting.id = 0;
}

function suggest(input: SNElement): void {
  if (input !== focus.element) return;
  const options = suggestions(input);
  if (options.length === 0) {
    hideSuggestions();
    return;
  }
  const anchor = input.getBoundingClientRect();
  suggesting.id = slots(input).nodeId;
  if (Forms.supported)
    Forms.showSuggestions(slots(input).nodeId, options, boxOf(anchor));
}

Forms.on("suggested", ({ node, value }) => {
  const input = bridge.element(node);
  if (input == null || !isMutable(input)) return;
  setControlValue(input, value);
  suggest(input);
});

const RANGE_KEYS = new Set([
  "PageUp",
  "PageDown",
  "End",
  "Home",
  "ArrowLeft",
  "ArrowUp",
  "ArrowRight",
  "ArrowDown",
]);

function rangeKeyTarget(element: SNElement, key: string): number {
  const range = stepRange("range", slots(element).attributes, null);
  const { min, max } = range;
  if (key === "Home") return min;
  if (key === "End") return max;
  const step = range.step ?? (max - min) / 100;
  const page = Math.max((max - min) / 10, step);
  const forward = computedOf(element, "direction") === "rtl" ? -1 : 1;
  const deltas: Record<string, number> = {
    ArrowUp: step,
    ArrowDown: -step,
    ArrowRight: step * forward,
    ArrowLeft: -step * forward,
    PageUp: page,
    PageDown: -page,
  };
  return Number(element.value) + (deltas[key] ?? 0);
}

function stepRangeByKey(element: SNElement, key: string): void {
  const value = sanitizeValue(
    "range",
    String(rangeKeyTarget(element, key)),
    slots(element).attributes,
  );
  if (value !== element.value) setControlValue(element, value);
}

const MODIFIER_BITS = new Map<string, number>([
  ["ShiftLeft", 1],
  ["ShiftRight", 1],
  ["ControlLeft", 2],
  ["ControlRight", 2],
  ["AltLeft", 4],
  ["AltRight", 4],
  ["MetaLeft", 8],
  ["MetaRight", 8],
  ["CapsLock", 16],
  ["NumLock", 32],
  ["ScrollLock", 64],
]);

const SHORTCUT_BITS = 2 | 4 | 8;

const KEY_CODES: Record<string, number> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  NumpadEnter: 13,
  ShiftLeft: 16,
  ShiftRight: 16,
  ControlLeft: 17,
  ControlRight: 17,
  AltLeft: 18,
  AltRight: 18,
  Pause: 19,
  CapsLock: 20,
  Escape: 27,
  Space: 32,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Insert: 45,
  Delete: 46,
  MetaLeft: 91,
  MetaRight: 92,
  ContextMenu: 93,
  NumpadMultiply: 106,
  NumpadAdd: 107,
  NumpadSubtract: 109,
  NumpadDecimal: 110,
  NumpadDivide: 111,
  NumLock: 144,
  ScrollLock: 145,
  Semicolon: 186,
  Equal: 187,
  Comma: 188,
  Minus: 189,
  Period: 190,
  Slash: 191,
  Backquote: 192,
  BracketLeft: 219,
  Backslash: 220,
  BracketRight: 221,
  Quote: 222,
};

const NAMED_CODES: Record<string, string> = {
  " ": "Space",
  Shift: "ShiftLeft",
  Control: "ControlLeft",
  Alt: "AltLeft",
  Meta: "MetaLeft",
};

export function codeOfKey(key: string): string {
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
  if (/^\d$/.test(key)) return `Digit${key}`;
  return NAMED_CODES[key] ?? key;
}

function keyCodeOf(code: string): number {
  const isAndroid = profile() === "android";
  if (isAndroid && code === "Quote") return 192;
  if (!isAndroid && code === "NumLock") return 12;
  if (/^Key[A-Z]$/.test(code) || /^Digit\d$/.test(code))
    return code.codePointAt(code.length - 1) ?? 0;
  if (/^Numpad\d$/.test(code))
    return (isAndroid ? 48 : 96) + Number(code.slice(6));
  if (/^F\d+$/.test(code)) return 111 + Number(code.slice(1));
  return KEY_CODES[code] ?? 0;
}

function locationOf(code: string): number {
  if (code.startsWith("Numpad")) return profile() === "ios" ? 0 : 3;
  if (!MODIFIER_BITS.has(code) || code.endsWith("Lock")) return 0;
  return code.endsWith("Left") ? 1 : 2;
}

function charCodeOf(key: string): number {
  if (key === "Enter") return 13;
  return [...key].length === 1 ? (key.codePointAt(0) ?? 0) : 0;
}

function stateOf(code: string, isDown: boolean, modifiers: number): number {
  const bit = MODIFIER_BITS.get(code) ?? 0;
  const state = profile() === "ios" ? modifiers & ~96 : modifiers;
  if (bit === 0 || bit >= 16) return state;
  return isDown ? state | bit : state & ~bit;
}

accelerator.modifier = () => (profile() === "android" ? "Control" : "");

type KeyInit = FireInit & { key: string; code: string; state: number };

function keyInitOf(
  code: string,
  key: string,
  state: number,
  isRepeat: boolean,
): KeyInit {
  return {
    bubbles: true,
    cancelable: true,
    key,
    code,
    state,
    keyCode: keyCodeOf(code),
    location: locationOf(code),
    repeat: profile() === "ios" && isRepeat,
    shiftKey: (state & 1) !== 0,
    ctrlKey: (state & 2) !== 0,
    altKey: (state & 4) !== 0,
    metaKey: (state & 8) !== 0,
    modifierCapsLock: (state & 16) !== 0,
    modifierNumLock: (state & 32) !== 0,
    modifierScrollLock: (state & 64) !== 0,
  };
}

const SELECT_STEPS: Record<string, number> = {
  ArrowUp: -1,
  ArrowLeft: -1,
  ArrowDown: 1,
  ArrowRight: 1,
  Home: -Infinity,
  End: Infinity,
};

export function shouldInsertKey(id: number, key: string): boolean {
  const element = bridge.element(id);
  if (element == null) return true;
  const code = codeOfKey(key);
  const init = {
    bubbles: true,
    cancelable: true,
    key,
    code,
    keyCode: keyCodeOf(code),
  };
  const down = fire(element, "keydown", init);
  let isDefault = !down.defaultPrevented;
  if (isDefault && key === "Escape" && didRequestClose()) isDefault = false;
  if (isDefault && key === "Enter") {
    const press = fire(element, "keypress", { ...init, charCode: 13 });
    isDefault = !press.defaultPrevented;
  }
  if (isDefault && key === "Enter" && slots(element).tag === "input") {
    isDefault = false;
    if (TEXT_ENTRY.has(element.type)) {
      commitChange(element);
      implicitSubmit(element);
    }
  }
  fire(element, "keyup", init);
  return isDefault;
}

export function emulateComposition(
  element: SNElement,
  text: string,
  marked: Array<string>,
  settle: () => void,
): void {
  if (focus.element !== element) hostFocused(slots(element).nodeId);
  const { start, end } = controlSelection(element);
  const before = element.value.slice(0, start);
  const after = element.value.slice(end);
  for (const step of marked) {
    hostInput(slots(element).nodeId, before + step + after, [
      start,
      start + step.length,
    ]);
    settle();
  }
  hostInput(slots(element).nodeId, before + text + after);
  settle();
}

export function emulateTyping(
  element: SNElement,
  text: string,
  settle: () => void,
): void {
  if (focus.element !== element) hostFocused(slots(element).nodeId);
  const [first = "", ...rest] = text.split("\n");
  const append = (suffix: string): void => {
    hostInput(slots(element).nodeId, element.value + suffix);
    moveCaretToEnd(element);
  };
  if (first !== "") append(first);
  for (const segment of rest) {
    settle();
    const isDefault = shouldInsertKey(slots(element).nodeId, "Enter");
    settle();
    if (isDefault && slots(element).tag === "textarea") append("\n");
    if (segment !== "") append(segment);
  }
  settle();
}

export function clear(): void {
  focus.element = null;
  resetActivation();
  releaseListening(globalThis);
  for (const child of nodesOf(body)) {
    detach(child);
    bridge.emit(OP.remove, slots(child).nodeId);
    styleChanged(child);
  }
  bridge.flush();
}

export function hostFocused(id: number): void {
  focusElement(id < 0 ? null : (bridge.element(id) ?? null), true);
}

function accessibilityClick(target: SNElement): void {
  const at = coordinates(centerOf(target));
  const down = fire(target, "pointerdown", {
    ...at,
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    buttons: 1,
  });
  const isMouseSuppressed = down.defaultPrevented;
  const mousedown = isMouseSuppressed
    ? null
    : fire(target, "mousedown", {
        ...at,
        bubbles: true,
        cancelable: true,
        buttons: 1,
      });
  if (
    mousedown != null &&
    !mousedown.defaultPrevented &&
    profile() === "android"
  )
    moveFocus(target);
  fire(target, "pointerup", {
    ...at,
    bubbles: true,
    cancelable: true,
    pointerId: 1,
  });
  if (!isMouseSuppressed)
    fire(target, "mouseup", { ...at, bubbles: true, cancelable: true });
  click(target, true, { ...at, pointerId: 1, pointerType: "touch" });
}

function setControlValue(
  element: SNElement,
  value: string,
  isAutofill = false,
): void {
  autofill.isFilling = isAutofill;
  try {
    Reflect.set(
      Object.getPrototypeOf(element) as object,
      "value",
      value,
      element,
    );
  } finally {
    autofill.isFilling = false;
  }
  slots(element).isUserEdited = true;
  fire(element, "input", { bubbles: true });
  fireChange(element);
}

function attributeNumber(
  element: SNElement,
  name: string,
  fallback: number,
): number {
  const raw = slots(element).attributes.get(name) ?? "";
  if (raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function didStepAria(element: SNElement, direction: number): boolean {
  if (profile() === "android") return false;
  const isVertical =
    slots(element).attributes.get("aria-orientation") === "vertical" ||
    slots(element).attributes.get("role") === "spinbutton";
  const [down, up] = isVertical
    ? ["ArrowDown", "ArrowUp"]
    : ["ArrowLeft", "ArrowRight"];
  const key = direction > 0 ? up : down;
  fire(element, "keydown", { bubbles: true, cancelable: true, key });
  fire(element, "keyup", { bubbles: true, cancelable: true, key });
  return true;
}

function didStepRange(element: SNElement, direction: number): boolean {
  if (element.disabled) return false;
  if (
    slots(element).tag !== "input" ||
    !["range", "number"].includes(element.type)
  )
    return didStepAria(element, direction);
  if (slots(element).attributes.has("readonly")) return false;
  const isRange = element.type === "range";
  const min = attributeNumber(element, "min", isRange ? 0 : -Infinity);
  const max = Math.max(
    min,
    attributeNumber(element, "max", isRange ? 100 : Infinity),
  );
  const step = attributeNumber(element, "step", 1);
  const current = Number(element.value);
  const next = Math.min(max, Math.max(min, current + direction * step));
  if (next === current) return false;
  setControlValue(element, String(next));
  return true;
}

function didScrollPage(
  element: SNElement,
  dx: number,
  dy: number,
  share: string,
): boolean {
  const scroller = element === pageBody() ? html : element;
  const [width = 0, height = 0] =
    scroller === html
      ? (nativeHost()?.viewport?.() ?? [0, 0])
      : [scroller.clientWidth, scroller.clientHeight];
  const fraction = share === "" ? 1 : Number(share);
  const { x, y } = slots(scroller).scrollPosition;
  scrollWith(
    scroller,
    {
      x: x + dx * Math.max(Math.trunc(width * fraction), 1),
      y: y + dy * Math.max(Math.trunc(height * fraction), 1),
    },
    { kind: "page", dx, dy },
  );
  const after = slots(scroller).scrollPosition;
  return after.x !== x || after.y !== y;
}

function didFocus(element: SNElement): boolean {
  focusElement(element, false);
  return focus.element === element;
}

function didClick(element: SNElement): boolean {
  if (isTextControl(element)) return didFocus(element);
  if (element.disabled) return false;
  accessibilityClick(element);
  return true;
}

function didToggle(element: SNElement): boolean {
  if (hasDisabledFlag(element)) return false;
  accessibilityClick(element);
  return true;
}

function setAutofilled(element: SNElement, isAutofilled: boolean): void {
  const state = isAutofilled ? AUTOFILL_STATE : 0;
  if (slots(element).autofillState === state) return;
  slots(element).autofillState = state;
  emitState(element);
}

function didSetValue(
  element: SNElement,
  value: string,
  isAutofill = false,
): boolean {
  if (
    element.disabled ||
    slots(element).attributes.has("readonly") ||
    !(
      isTextControl(element) ||
      element.type === "range" ||
      isTemporal(element.type)
    )
  )
    return false;
  setControlValue(element, value, isAutofill);
  return true;
}

const ACTIONS: Record<string, (element: SNElement, value: string) => boolean> =
  {
    click: didClick,
    focus: didFocus,
    blur: (element) => {
      if (focus.element !== element) return false;
      focusElement(null, false);
      return true;
    },
    increment: (element) => didStepRange(element, 1),
    decrement: (element) => didStepRange(element, -1),
    expand: didToggle,
    collapse: didToggle,
    setValue: (element, value) => didSetValue(element, value),
    autofill: (element, value) => didSetValue(element, value, true),
    paste: didPaste,
    history: didChangeHistory,
    scrollUp: (element, share) => didScrollPage(element, 0, -1, share),
    scrollDown: (element, share) => didScrollPage(element, 0, 1, share),
    scrollLeft: (element, share) => didScrollPage(element, -1, 0, share),
    scrollRight: (element, share) => didScrollPage(element, 1, 0, share),
    scrollIntoView: (element) => {
      element.scrollIntoView();
      return true;
    },
    resize: (element, value) => {
      const [width = "", height = ""] = value.split(" ", 2);
      if (width !== "") element.style.setProperty("width", `${width}px`);
      if (height !== "") element.style.setProperty("height", `${height}px`);
      return true;
    },
    showContextMenu: (element) => {
      if ((listenerState(element) & CONTEXT_MENU_STATE) === 0) return false;
      fire(element, "contextmenu", {
        ...coordinates(centerOf(element)),
        bubbles: true,
        cancelable: true,
        button: 2,
      });
      return true;
    },
    customAction: (element, value) => {
      const target = bridge.element(Number(value));
      const ids = (slots(element).attributes.get("aria-actions") ?? "").split(
        /\s+/,
      );
      if (
        target == null ||
        hasDisabledFlag(target) ||
        !ids.includes(slots(target).attributes.get("id") ?? "")
      )
        return false;
      accessibilityClick(target);
      return true;
    },
    escape: (element) => {
      const target = focus.element ?? element;
      const init = { bubbles: true, cancelable: true, key: "Escape" };
      const down = fire(target, "keydown", init);
      fire(target, "keyup", init);
      return down.defaultPrevented || didRequestClose();
    },
  };

const BUTTON_INPUTS = new Set([
  "button",
  "submit",
  "reset",
  "image",
  "color",
  "file",
]);

const keyboard: { spaced: SNElement | null } = { spaced: null };

function keyRole(element: SNElement): string | null {
  if (hasDisabledFlag(element)) return null;
  switch (slots(element).tag) {
    case "button":
    case "geolocation": {
      return "button";
    }
    case "summary": {
      return detailsOf(element) == null ? null : "button";
    }
    case "a":
    case "area": {
      return slots(element).attributes.has("href") ? "link" : null;
    }
    case "input": {
      if (BUTTON_INPUTS.has(element.type)) return "button";
      return element.type === "checkbox" || element.type === "radio"
        ? element.type
        : "input";
    }
    default: {
      return null;
    }
  }
}

const IOS_UNTABBABLE = new Set(["button", "link", "checkbox", "radio"]);

function isTabStop(element: SNElement): boolean {
  if (profile() !== "ios" || slots(element).attributes.has("tabindex"))
    return true;
  return !IOS_UNTABBABLE.has(keyRole(element) ?? "") && !isRange(element);
}

const PSEUDO_BIT = 0x40_00_00_00;

type TabStop = { element: SNElement; pseudo: number | null };

function tabStopOf(id: number): TabStop | null {
  if ((id & PSEUDO_BIT) !== 0) {
    const hit = profile() === "ios" ? null : scrollPseudoOf(id);
    const holder = hit == null ? null : scrollPseudoHolder(hit);
    return holder == null ? null : { element: holder, pseudo: id };
  }
  const element = bridge.element(id);
  return element != null && isTabStop(element)
    ? { element, pseudo: null }
    : null;
}

function stopFrom(
  order: Array<TabStop>,
  start: SNElement,
  isBackward: boolean,
): TabStop | undefined {
  const side = isBackward
    ? NODE_CONSTANTS.DOCUMENT_POSITION_PRECEDING
    : NODE_CONSTANTS.DOCUMENT_POSITION_FOLLOWING;
  const after = order.filter(
    (stop) =>
      stop.element !== start &&
      (start.compareDocumentPosition(stop.element) & side) !== 0,
  );
  return isBackward ? after.at(-1) : after[0];
}

function nextStop(
  order: Array<TabStop>,
  isBackward: boolean,
): TabStop | undefined {
  const { start } = focus;
  focus.start = null;
  const index =
    focus.element == null
      ? -1
      : order.findIndex(
          (stop) =>
            stop.element === focus.element && stop.pseudo === focus.pseudo,
        );
  if (index !== -1) return order[index + (isBackward ? -1 : 1)];
  return start?.isConnected === true
    ? stopFrom(order, start, isBackward)
    : order.at(isBackward ? -1 : 0);
}

function didMoveTabFocus(isBackward: boolean): boolean {
  const order: Array<TabStop> = [];
  const ids = nativeHost()?.focusOrder?.() ?? [];
  for (const id of ids) {
    const stop = tabStopOf(id);
    if (stop != null) order.push(stop);
  }
  if (order.length === 0) return false;
  const stop = nextStop(order, isBackward);
  if (stop == null) {
    focusElement(null, false);
    return true;
  }
  if (stop.pseudo != null) {
    focusScrollPseudo(stop.element, stop.pseudo, true);
    return true;
  }
  const next = stop.element;
  focusElement(next, false, true, true);
  if (slots(next).tag === "input" && isTextControl(next))
    selectControl(next, 0, next.value.length, "none");
  scrollToFocus(next);
  return true;
}

const PAGE_KEYS = new Set([" ", "PageUp", "PageDown"]);

const LINE_STEPS: Record<string, [number, number]> = {
  ArrowUp: [0, -40],
  ArrowDown: [0, 40],
  ArrowLeft: [-40, 0],
  ArrowRight: [40, 0],
  Home: [0, -Infinity],
  End: [0, Infinity],
};

function scrollStep(
  key: string,
  isShift: boolean,
  port: DOMRectLike,
): [number, number] | null {
  if (!PAGE_KEYS.has(key)) return LINE_STEPS[key] ?? null;
  const isUp = key === "PageUp" || (key === " " && isShift);
  return [0, (isUp ? -1 : 1) * Math.max(1, Math.floor(port.height * 0.875))];
}

function didScrollByKey(
  from: SNElement,
  key: string,
  isShift: boolean,
): boolean {
  for (const [scroller, port] of scrollports(from)) {
    const step = scrollStep(key, isShift, port);
    if (step == null) return false;
    const { scrollLeft: left, scrollTop: top } = scroller;
    const x = Math.min(
      Math.max(0, left + step[0]),
      Math.max(0, scroller.scrollWidth - port.width),
    );
    const y = Math.min(
      Math.max(0, top + step[1]),
      Math.max(0, scroller.scrollHeight - port.height),
    );
    if (x === left && y === top) continue;
    scroller.scrollTo(x, y);
    return true;
  }
  return false;
}

function releaseKey(target: SNElement, init: KeyInit): void {
  const pressed = keyboard.spaced;
  if (init.key === " ") keyboard.spaced = null;
  const up = fire(target, "keyup", init);
  if (pressed !== target || up.defaultPrevented) return;
  if (keyRole(target) !== "radio" || !target.checked)
    click(target, true, { detail: 0 });
}

function isActivator(role: string | null): boolean {
  return role != null && role !== "link" && role !== "input";
}

function didActivateByKey(target: SNElement, init: KeyInit): boolean {
  const role = keyRole(target);
  if (init.key === " " && isActivator(role)) return true;
  if (role == null || init.key !== "Enter") return false;
  if (role === "button" || role === "link") click(target, true, { detail: 0 });
  else implicitSubmit(target);
  return true;
}

function didSelectStep(select: SNElement, key: string): boolean {
  if (isDisabledControl(select)) return true;
  if ((key === " " || key === "Enter") && isMenuList(select)) {
    openSelectPicker(select);
    return true;
  }
  const step = SELECT_STEPS[key];
  if (step == null) return false;
  const options = optionsOf(select);
  const enabled = options.filter((option) => !isDisabledControl(option));
  const current = selectedOptionsOf(select).at(-1);
  const at = current == null ? -1 : options.indexOf(current);
  const next = Number.isFinite(step)
    ? step > 0
      ? enabled.find((option) => options.indexOf(option) > at)
      : enabled.findLast((option) => options.indexOf(option) < at)
    : step > 0
      ? enabled.at(-1)
      : enabled[0];
  if (next != null && next !== current) pickOptions(select, [next]);
  return true;
}

function pickOptions(select: SNElement, picked: Array<SNElement>): void {
  let isChanged = false;
  for (const option of optionsOf(select)) {
    const isPicked = picked.includes(option);
    if (option.selected !== isPicked) isChanged = true;
    if (isPicked) slots(option).isSelectednessDirty = true;
    setSelectedness(option, isPicked);
  }
  if (!isChanged) return;
  fire(select, "input", { bubbles: true, composed: true });
  fireChange(select);
}

function pickFromList(select: SNElement, target: SNElement): void {
  if (isDisabledControl(select)) return;
  const option = closest(target, (element) => slots(element).tag === "option");
  if (
    option == null ||
    ownerSelect(option) !== select ||
    isDisabledControl(option)
  )
    return;
  if (!slots(select).attributes.has("multiple")) {
    pickOptions(select, [option]);
    return;
  }
  const selected = selectedOptionsOf(select);
  pickOptions(
    select,
    option.selected
      ? selected.filter((other) => other !== option)
      : [...selected, option],
  );
}

function pickerEntries(select: SNElement): Array<MenuEntry> {
  const top: Array<MenuEntry> = [];
  const sections = new Map<SNElement, Array<MenuEntry>>();
  for (const [index, option] of optionsOf(select).entries()) {
    const group = closest(
      option,
      (element) => slots(element).tag === "optgroup",
    );
    const item: MenuEntry = {
      kind: "radio",
      id: String(index),
      title: option.label,
      checked: option.selected,
      disabled: isDisabledControl(option),
    };
    if (group == null || ownerSelect(group) !== select) {
      top.push(item);
      continue;
    }
    let children = sections.get(group);
    if (children == null) {
      children = [];
      sections.set(group, children);
      top.push({ kind: "section", title: group.label, children });
    }
    children.push(item);
  }
  return top;
}

function setExpanded(select: SNElement, isExpanded: boolean): void {
  const state = isExpanded ? EXPANDED_STATE : 0;
  if (slots(select).expandedState === state) return;
  slots(select).expandedState = state;
  emitState(select);
}

function pickerOf(select: SNElement): Picker | null {
  if (pickers.has(select)) return pickers.get(select) ?? null;
  const element: unknown = select;
  const anchor = element as Element;
  const collapse = (): void => {
    if (shownPicker.select === select) shownPicker.select = null;
    setExpanded(select, false);
  };
  const view = mountView(MenuView, select, {
    anchor,
    mode: "picker",
    onrequest: () => {
      setExpanded(select, true);
      return menuItems(pickerEntries(select));
    },
    onselect: ({ id }) => {
      const option = optionsOf(select)[Number(id)];
      if (option != null && !isDisabledControl(option))
        pickOptions(select, [option]);
      collapse();
      return { keep: false, items: [] };
    },
    ondismissed: collapse,
  });
  if (view == null) {
    pickers.set(select, null);
    return null;
  }
  const tracked = {
    name: "menu",
    surface: null,
    anchor,
    mode: "picker",
    isOpen: () => slots(select).expandedState === EXPANDED_STATE,
    userDismiss: () => view.methods.userDismiss(),
    userOpen: () => {
      view.methods.userOpen();
    },
    userSelect: (id: string, title: string) => {
      view.methods.userSelect(id, title);
    },
  };
  trackView(tracked);
  const picker: Picker = {
    show: () => {
      raiseView(tracked);
      view.methods.show(menuItems(pickerEntries(select)));
    },
    dismiss: () => {
      view.methods.dismiss();
    },
  };
  pickers.set(select, picker);
  return picker;
}

function openSelectPicker(select: SNElement): void {
  if (isDisabledControl(select)) return;
  const picker = pickerOf(select);
  if (picker == null) return;
  focusElement(select, false);
  setExpanded(select, true);
  shownPicker.select = select;
  picker.show();
}

function editByKey(
  element: SNElement,
  [from, to]: [number, number],
  text: string,
  inputType: string,
): void {
  const isEditable = isMutable(element);
  const isTyped = inputType === "insertText";
  if (isDisabledControl(element) || !(isEditable || isTyped)) return;
  const data = isTyped ? text : null;
  const before = fire(element, "beforeinput", {
    bubbles: true,
    cancelable: true,
    inputType,
    data,
  });
  if (!isEditable || before.defaultPrevented) return;
  if (from === to && text === "") return;
  replaceControlText(element, from, to, text);
  fire(element, "input", { bubbles: true, inputType, data });
}

function didMoveCaret(
  element: SNElement,
  key: string,
  isShift: boolean,
): boolean {
  if (slots(element).tag === "textarea") return false;
  if (key === "ArrowUp" || key === "ArrowDown") return true;
  const { start, end, direction } = controlSelection(element);
  const text = element.value;
  const isBackward = direction === "backward";
  const anchor = isBackward ? end : start;
  const head = isBackward ? start : end;
  const steps: Record<string, number> = {
    Home: 0,
    End: text.length,
    ArrowLeft:
      isShift || start === end ? head - codePointBefore(text, head) : start,
    ArrowRight:
      isShift || start === end ? head + codePointAfter(text, head) : end,
  };
  const next = Math.min(Math.max(0, steps[key] ?? head), text.length);
  if (!isShift) {
    selectControl(element, next, next, "none", { isSelectFired: false });
    return true;
  }
  if (next < anchor) selectControl(element, next, anchor, "backward");
  else
    selectControl(element, anchor, next, next === anchor ? "none" : "forward");
  return true;
}

function didControlShortcut(element: SNElement, key: string): boolean {
  const { start, end } = controlSelection(element);
  switch (key.toLowerCase()) {
    case "a": {
      selectControl(element, 0, element.value.length, "none");
      return true;
    }
    case "c": {
      if (start !== end) didCopyControl(element, start, end, "copy");
      return true;
    }
    case "x": {
      return (
        start === end ||
        !didCopyControl(element, start, end, "cut") ||
        didEditControl(element, [start, end], "", "deleteByCut")
      );
    }
    case "v":
    case "z":
    case "y": {
      return false;
    }
    default: {
      return true;
    }
  }
}

function didIosControlKey(element: SNElement, init: KeyInit): boolean | null {
  const { key, state } = init;
  const { start, end } = controlSelection(element);
  if ((state & SHORTCUT_BITS) === 2 && (key === "a" || key === "e")) {
    const at = key === "a" ? 0 : element.value.length;
    selectControl(element, at, at, "none", { isSelectFired: false });
    return true;
  }
  if (key === "Home" || key === "End") return true;
  if (key === "Enter" && slots(element).tag !== "textarea") {
    if (TEXT_ENTRY.has(element.type)) {
      commitChange(element);
      implicitSubmit(element);
    }
    return true;
  }
  if (start !== end) return null;
  if (key === "Delete") return start >= element.value.length || null;
  if (key === "Backspace") return start === 0 || null;
  return null;
}

function didEnterInControl(
  element: SNElement,
  [start, end]: [number, number],
): boolean {
  if (slots(element).tag === "textarea") {
    editByKey(element, [start, end], "\n", "insertLineBreak");
    return true;
  }
  const isStopped =
    isMutable(element) &&
    fire(element, "beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertLineBreak",
    }).defaultPrevented;
  if (!isStopped && TEXT_ENTRY.has(element.type)) {
    commitChange(element);
    implicitSubmit(element);
  }
  return true;
}

function deletionByKey(
  element: SNElement,
  key: string,
  [start, end]: [number, number],
): [number, number] {
  if (start !== end) return [start, end];
  const text = element.value;
  return key === "Backspace"
    ? [Math.max(0, start - codePointBefore(text, start)), end]
    : [start, Math.min(text.length, start + codePointAfter(text, start))];
}

function didControlKey(element: SNElement, init: KeyInit): boolean {
  const { key, state } = init;
  if (profile() === "ios") {
    const isDone = didIosControlKey(element, init);
    if (isDone != null) return isDone;
  }
  if ((state & SHORTCUT_BITS) !== 0)
    return (state & shortcutBit()) === 0 || didControlShortcut(element, key);
  const { start, end } = controlSelection(element);
  if (key === "Enter") return didEnterInControl(element, [start, end]);
  if (key === "Backspace" || key === "Delete") {
    const inputType =
      key === "Backspace" ? "deleteContentBackward" : "deleteContentForward";
    editByKey(
      element,
      deletionByKey(element, key, [start, end]),
      "",
      inputType,
    );
    return true;
  }
  if (LINE_STEPS[key] != null)
    return didMoveCaret(element, key, (state & 1) !== 0);
  if (charCodeOf(key) === 0) return false;
  editByKey(element, [start, end], key, "insertText");
  return true;
}

function shortcutBit(): number {
  return profile() === "ios" ? 8 : 2;
}

function didEditingHostKey({ key, state }: KeyInit): boolean {
  const isCommand = (state & SHORTCUT_BITS) === shortcutBit();
  if (!isCommand && (state & SHORTCUT_BITS) !== 0) return true;
  return textHooks.key(
    key,
    profile() !== "ios" && (state & 1) !== 0,
    isCommand,
  );
}

function didKeyDefault(target: SNElement, init: KeyInit): boolean {
  const { key, state } = init;
  const isShift = (state & 1) !== 0;
  if (key === "Tab") {
    if ((state & SHORTCUT_BITS) === 0) didMoveTabFocus(isShift);
    return true;
  }
  if (key === "Escape") {
    didRequestClose();
    return true;
  }
  if (
    focus.pseudo != null &&
    target === focus.element &&
    (state & SHORTCUT_BITS) === 0 &&
    didScrollPseudoKey(key)
  )
    return true;
  if (isTextControl(target)) return didControlKey(target, init);
  if (isContentEditable(target)) return didEditingHostKey(init);
  if ((state & SHORTCUT_BITS) !== 0) return false;
  const isIos = profile() === "ios";
  if (slots(target).tag === "select")
    return isIos || didSelectStep(target, key);
  if (isRange(target) && RANGE_KEYS.has(key)) {
    stepRangeByKey(target, key);
    return true;
  }
  const isActivated = didActivateByKey(target, init);
  if (!isIos && !isActivated) didScrollByKey(target, key, isShift);
  return true;
}

const IOS_SCROLL_KEYS: Record<string, number> = {
  ArrowUp: 4 | 8,
  ArrowDown: 4 | 8,
  ArrowLeft: 4,
  ArrowRight: 4,
  PageUp: 0,
  PageDown: 0,
  " ": 1,
};

function didIosScroll(target: SNElement, { key, state }: KeyInit): boolean {
  const allowed = IOS_SCROLL_KEYS[key];
  if (
    allowed == null ||
    (state & 15 & ~allowed) !== 0 ||
    isTextControl(target) ||
    isContentEditable(target) ||
    slots(target).tag === "select"
  )
    return false;
  const isUp = key === "ArrowUp";
  const page = isUp ? "PageUp" : "PageDown";
  const extent = isUp ? "Home" : "End";
  const step = (state & 8) !== 0 ? extent : (state & 4) !== 0 ? page : key;
  didScrollByKey(target, step, (state & 1) !== 0);
  return true;
}

const passed = new Set<string>();

export function didHostKey(
  code: string,
  key: string,
  isDown: boolean,
  modifiers = 0,
  isRepeat = false,
): boolean {
  const isIos = profile() === "ios";
  const init = keyInitOf(code, key, stateOf(code, isDown, modifiers), isRepeat);
  const target = activeElement();
  if (!isDown) {
    releaseKey(target, init);
    return !passed.delete(code);
  }
  passed.delete(code);
  if (fire(target, "keydown", init).defaultPrevented) return true;
  if (key === " " && isActivator(keyRole(target))) keyboard.spaced = target;
  if (isIos && didIosScroll(target, init)) return true;
  const charCode = charCodeOf(key);
  const isLinkEnter = key === "Enter" && keyRole(target) === "link";
  if (
    !isLinkEnter &&
    charCode > 0 &&
    (init.state & SHORTCUT_BITS) === 0 &&
    fire(target, "keypress", { ...init, keyCode: charCode, charCode })
      .defaultPrevented
  )
    return true;
  if (didKeyDefault(target, init)) return true;
  passed.add(code);
  return false;
}

export function didPerformAction(
  id: number,
  action: string,
  value = "",
): boolean {
  const element = id === slots(html).nodeId ? html : bridge.element(id);
  const handler = ACTIONS[action];
  return element != null && (handler?.(element, value) ?? false);
}

function resolveURL(url: string, element: SNElement): string {
  try {
    return new URL(url, baseOf(element)).href;
  } catch {
    return url;
  }
}

function isImageSource(element: SNElement): boolean {
  return slots(element).attributes.has("src") || slots(element).tag === "img";
}

function sourceOf(element: SNElement): string {
  const src = slots(element).attributes.get("src") ?? "";
  return src === "" ? "" : resolveURL(src, element);
}

function isReadable(url: string, element: SNElement): boolean {
  try {
    const resolved = new URL(url, baseOf(element));
    return (
      resolved.protocol === "data:" ||
      resolved.protocol === "blob:" ||
      resolved.origin === new URL(baseOf(element)).origin ||
      slots(element).attributes.has("crossorigin")
    );
  } catch {
    return false;
  }
}

export function hostLoaded(
  id: number,
  width: number,
  height: number,
  intrinsic?: [width: number, height: number, ratio: number],
  orientation = 1,
): void {
  const element = bridge.element(id);
  if (element == null) return;
  if (!isImageSource(element)) {
    bridge.keep(OP.setNaturalSize, id, Math.round(width), Math.round(height));
    const url = /^url\("(.*)"\)$/.exec(computedOf(element, "content"))?.[1];
    if (url != null) {
      if (orientation > 1 && isReadable(url, element))
        bridge.keep(OP.setOrientation, id, orientation);
      imageLoaded(element, id, resolveURL(url, element), width, height, "css");
    }
    return;
  }
  slots(element).imageWidth = width;
  slots(element).imageHeight = height;
  slots(element).isImageComplete = true;
  slots(element).sourceURL = sourceOf(element);
  const record = imageLoads.get(element);
  imageLoads.delete(element);
  if (record != null) finishImage(record);
  bridge.keep(OP.setNaturalSize, id, Math.round(width), Math.round(height));
  if (orientation > 1 && isReadable(slots(element).sourceURL, element))
    bridge.keep(OP.setOrientation, id, orientation);
  imageLoaded(element, id, slots(element).sourceURL, width, height);
  if (intrinsic != null) {
    const floats = Float32Array.from(intrinsic);
    bridge.keep(
      OP.setIntrinsicSize,
      id,
      ...new Uint32Array(floats.buffer, floats.byteOffset, floats.length),
    );
  }
  fire(element, "load");
}

export function hostFailed(id: number): void {
  const element = bridge.element(id);
  if (element == null) return;
  if (!isImageSource(element)) {
    bridge.keep(OP.setNaturalSize, id, NONE, NONE);
    return;
  }
  slots(element).imageWidth = 0;
  slots(element).imageHeight = 0;
  slots(element).isImageComplete = true;
  slots(element).sourceURL = sourceOf(element);
  explainLocalFailure(slots(element).sourceURL);
  bridge.keep(OP.setNaturalSize, id, NONE, NONE);
  fire(element, "error");
}

export function hostScrolled(id: number, x: number, y: number): void {
  const element = id === 0 ? html : bridge.element(id);
  if (element == null) return;
  const from = slots(element).scrollPosition;
  const pixel =
    0.75 /
    Math.max(1.5, Number(Reflect.get(globalThis, "devicePixelRatio")) || 1);
  if (Math.abs(from.x - x) >= pixel || Math.abs(from.y - y) >= pixel) {
    userScrolled();
    smoothScrolls.delete(element);
    beginFrame();
    const start = gestures.get(element) ?? from;
    gestures.set(element, start);
    slots(element).scrollPosition = { x, y };
    queueScroll(element, "scroll", frames.index);
    const pending = askCore({
      op: "pending",
      id: slots(element).nodeId,
      left: x,
      top: y,
      x: x !== start.x,
      y: y !== start.y,
    }) as Targets | null;
    if (pending != null) snapChanging(element, pending, frames.index);
    beginFrame();
    moveBubble(false);
  }
  for (const listener of layoutListeners) listener();
}

export function hostScrollEnded(id: number): void {
  const element = id === 0 ? html : bridge.element(id);
  if (element == null || !gestures.delete(element)) return;
  beginFrame();
  const snapped = askCore({
    op: "snapped",
    id: slots(element).nodeId,
  }) as Targets | null;
  if (snapped != null) snapChange(element, snapped, frames.index);
  queueScroll(element, "scrollend", frames.index);
  beginFrame();
}

installTextSelection();
installNodeMembers();
installDocuments();
installXPath();
installDocumentMembers();
installHTMLMembers();
installReflection();
installObservable();
installElementMembers();
installHTMLInsertion();
installLegacyObjects();

export { nativeHost } from "./connection.ts";
