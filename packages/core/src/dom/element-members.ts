import type { SNChild } from "#renderer";
import {
  cachedList,
  capturePointer,
  doesMatch,
  executing,
  hasPointerCapture,
  insertChecked,
  insertIntoDocument,
  isConnectedAnywhere,
  isContentSkipped,
  linked,
  moving,
  nodeTree,
  readAttribute,
  registryOf,
  rootOf,
  setAriaElements,
  slots,
  SNCharacterData,
  SNDocument,
  SNDocumentType,
  SNElement,
  SNFragment,
  SNNode,
  SNShadowRoot,
  tokenList,
} from "#renderer";
import { DOMException, invokeOn } from "#web/events";
import type { DOMTokenList } from "./token-list.ts";
import { isReachable, reference, settingFailure } from "./html-members.ts";
import { getter, method } from "./node-members.ts";

const TOKEN = Symbol("CSSPseudoElement");
const PSEUDO_TYPES = new Set([
  "::before",
  "::after",
  "::marker",
  "::backdrop",
  "::view-transition",
  "::scroll-marker",
]);
const ARIA_LISTS: Record<string, string> = {
  ariaActionsElements: "aria-actions",
  ariaControlsElements: "aria-controls",
  ariaDescribedByElements: "aria-describedby",
  ariaDetailsElements: "aria-details",
  ariaErrorMessageElements: "aria-errormessage",
  ariaFlowToElements: "aria-flowto",
  ariaLabelledByElements: "aria-labelledby",
};

type PseudoState = {
  element: SNElement;
  parent: SNElement | CSSPseudoElement;
  type: string;
};

const pseudoStates = new WeakMap<CSSPseudoElement, PseudoState>();
const pseudoCache = new WeakMap<object, Map<string, CSSPseudoElement>>();

function pseudoState(pseudo: CSSPseudoElement): PseudoState {
  const state = pseudoStates.get(pseudo);
  if (state == null) throw new TypeError("Illegal invocation");
  return state;
}

function normalizedPseudo(value: string): string | null {
  const lowered = value.toLowerCase();
  if (lowered.startsWith("::"))
    return PSEUDO_TYPES.has(lowered) ? lowered : null;
  const legacy = `:${lowered}`;
  return legacy === "::before" || legacy === "::after" ? legacy : null;
}

function pseudoOf(
  owner: SNElement | CSSPseudoElement,
  element: SNElement,
  value: string,
): CSSPseudoElement | null {
  const type = normalizedPseudo(value);
  if (type == null) return null;
  if (type !== "::marker" && owner instanceof CSSPseudoElement) return null;
  let cache = pseudoCache.get(owner);
  if (cache == null) {
    cache = new Map();
    pseudoCache.set(owner, cache);
  }
  let found = cache.get(type);
  if (found == null) {
    found = new CSSPseudoElement(TOKEN);
    pseudoStates.set(found, { element, parent: owner, type });
    cache.set(type, found);
  }
  return found;
}

class CSSPseudoElement {
  constructor(token?: symbol) {
    if (token !== TOKEN)
      throw new TypeError(
        "Failed to construct 'CSSPseudoElement': Illegal constructor",
      );
  }

  get element(): SNElement {
    return pseudoState(this).element;
  }

  get parent(): SNElement | CSSPseudoElement {
    return pseudoState(this).parent;
  }

  get type(): string {
    return pseudoState(this).type;
  }

  pseudo(...args: Array<unknown>): CSSPseudoElement | null {
    if (args.length === 0)
      throw new TypeError(
        "Failed to execute 'pseudo' on 'CSSPseudoElement': 1 argument required, but only 0 present.",
      );
    return pseudoOf(this, pseudoState(this).element, String(args[0]));
  }
}

const frozen = new WeakMap<SNElement, Map<string, ReadonlyArray<SNElement>>>();
const explicitLists = new WeakMap<
  SNElement,
  Map<string, Array<WeakRef<SNElement>>>
>();

function listedElements(
  source: SNElement,
  attribute: string,
): Array<SNElement> | null {
  const explicit = explicitLists.get(source)?.get(attribute);
  if (explicit != null) {
    const found: Array<SNElement> = [];
    for (const ref of explicit) {
      const target = ref.deref();
      if (target != null && isReachable(source, target)) found.push(target);
    }
    return found;
  }
  const value = readAttribute(source, attribute);
  if (value == null) return null;
  const root = source.getRootNode() as {
    getElementById?: (id: string) => unknown;
  };
  const found: Array<SNElement> = [];
  for (const id of value.split(/[\t\n\f\r ]+/)) {
    const target = id === "" ? null : root.getElementById?.(id);
    if (target instanceof SNElement) found.push(target);
  }
  return found;
}

function stableList(
  source: SNElement,
  attribute: string,
  found: Array<SNElement>,
): ReadonlyArray<SNElement> {
  let lists = frozen.get(source);
  if (lists == null) {
    lists = new Map();
    frozen.set(source, lists);
  }
  const previous = lists.get(attribute);
  if (
    previous?.length === found.length &&
    previous.every((element, index) => element === found[index])
  )
    return previous;
  const next = Object.freeze([...found]);
  lists.set(attribute, next);
  return next;
}

function syncExplicit(source: SNElement): void {
  const lists = new Map<string, Array<SNElement>>();
  const explicit =
    explicitLists.get(source) ?? new Map<string, Array<WeakRef<SNElement>>>();
  for (const [attribute, refs] of explicit) {
    const targets: Array<SNElement> = [];
    for (const ref of refs) {
      const target = ref.deref();
      if (target != null) targets.push(target);
    }
    lists.set(attribute, targets);
  }
  setAriaElements(source, false, lists);
}

function elementList(member: string, attribute: string): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: true,
    get(this: SNElement): ReadonlyArray<SNElement> | null {
      const found = listedElements(this, attribute);
      return found == null ? null : stableList(this, attribute, found);
    },
    set(this: SNElement, value: unknown): void {
      let lists = explicitLists.get(this);
      if (lists == null) {
        lists = new Map();
        explicitLists.set(this, lists);
      }
      if (value == null) {
        lists.delete(attribute);
        invokeOn(this, "removeAttribute", attribute);
        syncExplicit(this);
        return;
      }
      const context = settingFailure(member, "Element");
      if (
        typeof value !== "object" ||
        typeof Reflect.get(value, Symbol.iterator) !== "function"
      )
        throw new TypeError(
          `${context}The object must have a callable @@iterator property.`,
        );
      const elements: Array<WeakRef<SNElement>> = [];
      for (const item of value as Iterable<unknown>) {
        if (!(item instanceof SNElement))
          throw new TypeError(
            `${context}Failed to convert value to 'Element'.`,
          );
        elements.push(new WeakRef(item));
      }
      invokeOn(this, "setAttribute", attribute, "");
      lists.set(attribute, elements);
      syncExplicit(this);
      const watched = lists;
      slots(this).attributes.watch(attribute, () => {
        if (readAttribute(this, attribute) === "" || !watched.has(attribute))
          return;
        watched.delete(attribute);
        syncExplicit(this);
      });
    },
  };
}

function styleOf(element: SNElement): CSSStyleDeclaration {
  const compute: unknown = Reflect.get(globalThis, "getComputedStyle");
  if (typeof compute !== "function") throw new TypeError("no window");
  return Reflect.apply(compute, globalThis, [element]) as CSSStyleDeclaration;
}

function flatParent(element: SNElement): SNElement | null {
  const parent = nodeTree.element(element);
  if (parent instanceof SNElement) return parent;
  const root = rootOf(element);
  return root instanceof SNShadowRoot ? (linked(root.host) as SNElement) : null;
}

type VisibilityOptions = {
  contentVisibilityAuto?: unknown;
  checkOpacity?: unknown;
  opacityProperty?: unknown;
  checkVisibilityCSS?: unknown;
  visibilityProperty?: unknown;
};

function visibilityFlags(options: unknown): VisibilityOptions {
  if (
    options != null &&
    typeof options !== "object" &&
    typeof options !== "function"
  )
    throw new TypeError(
      "Failed to execute 'checkVisibility' on 'Element': The provided value is not of type 'CheckVisibilityOptions'.",
    );
  return options ?? {};
}

function isAncestryHidden(
  element: SNElement,
  isOpacityChecked: boolean,
  isAutoChecked: boolean,
): boolean {
  for (
    let current: SNElement | null = element;
    current != null;
    current = flatParent(current)
  ) {
    const style = styleOf(current);
    if (style.display === "none") return true;
    if (current !== element && style.contentVisibility === "hidden")
      return true;
    if (
      isAutoChecked &&
      current !== element &&
      style.contentVisibility === "auto" &&
      isContentSkipped(current)
    )
      return true;
    if (isOpacityChecked && Number(style.opacity) === 0) return true;
  }
  return false;
}

function isVisible(element: SNElement, flags: VisibilityOptions): boolean {
  if (!isConnectedAnywhere(element)) return false;
  const isOpacityChecked =
    Boolean(flags.checkOpacity) || Boolean(flags.opacityProperty);
  const isVisibilityChecked =
    Boolean(flags.checkVisibilityCSS) || Boolean(flags.visibilityProperty);
  const own = styleOf(element);
  if (own.display === "contents") return false;
  if (isVisibilityChecked && own.visibility !== "visible") return false;
  return !isAncestryHidden(
    element,
    isOpacityChecked,
    Boolean(flags.contentVisibilityAuto),
  );
}

function clientEdge(element: SNElement, side: "left" | "top"): number {
  if (!isConnectedAnywhere(element)) return 0;
  const style = styleOf(element);
  if (["none", "inline", "contents"].includes(style.display)) return 0;
  return Math.trunc(
    Number(style.getPropertyValue(`border-${side}-width`).replace("px", "")) ||
      0,
  );
}

function pointerId(value: unknown): number {
  const id = Math.trunc(Number(value));
  return Number.isFinite(id) ? id : 0;
}

function shadowIncludingRoot(node: SNNode | SNDocument): SNNode | SNDocument {
  let root = node instanceof SNDocument ? node : rootOf(node);
  while (root instanceof SNShadowRoot) root = rootOf(linked(root.host));
  return root;
}

function moveBefore(
  parent: SNElement | SNDocument | SNFragment,
  args: Array<unknown>,
  owner: string,
): void {
  const [node, child] = args;
  const context = executing("moveBefore", owner);
  if (!(node instanceof SNCharacterData || node instanceof SNElement))
    throw node instanceof SNDocumentType ||
      node instanceof SNFragment ||
      isNode(node)
      ? invalidHierarchy(context)
      : new TypeError(`${context}parameter 1 is not of type 'Node'.`);
  if (child != null && !isNode(child))
    throw new TypeError(`${context}parameter 2 is not of type 'Node'.`);
  if (shadowIncludingRoot(parent) !== shadowIncludingRoot(node))
    throw invalidHierarchy(context);
  const anchor = (child ?? null) as SNChild | null;
  if (anchor != null && nodeTree.parent(anchor) !== parent)
    throw new DOMException(
      `${context}The node before which the new node is to be inserted is not a child of this node.`,
      "NotFoundError",
    );
  moving.isActive = true;
  try {
    if (parent instanceof SNDocument)
      insertIntoDocument(
        parent,
        [node],
        anchor === node ? nodeTree.next(node) : anchor,
        context,
      );
    else
      insertChecked(
        parent,
        [node],
        anchor === node ? nodeTree.next(node) : anchor,
        context,
      );
  } finally {
    moving.isActive = false;
  }
}

function isNode(value: unknown): boolean {
  return value instanceof SNNode || value instanceof SNDocument;
}

function invalidHierarchy(context: string): DOMException {
  return new DOMException(
    `${context}State-preserving atomic move cannot be performed on nodes participating in an invalid hierarchy.`,
    "HierarchyRequestError",
  );
}

function scrollIfNeeded(element: SNElement, center: unknown): void {
  const rect = element.getBoundingClientRect();
  const width = Number(Reflect.get(globalThis, "innerWidth")) || 0;
  const height = Number(Reflect.get(globalThis, "innerHeight")) || 0;
  if (
    rect.top >= 0 &&
    rect.left >= 0 &&
    rect.bottom <= height &&
    rect.right <= width
  )
    return;
  const position = center === false ? "nearest" : "center";
  element.scrollIntoView({ block: position, inline: position });
}

async function pointerLock(element: SNElement): Promise<never> {
  throw new DOMException(
    isConnectedAnywhere(element)
      ? "The root document of this element is not valid for pointer lock."
      : "Failed to execute 'requestPointerLock' on 'Element': Target Element removed from DOM",
    "WrongDocumentError",
  );
}

async function requestQuietly(element: SNElement): Promise<void> {
  const request = Reflect.get(
    element,
    "requestFullscreen",
  ) as () => Promise<void>;
  try {
    await Reflect.apply(request, element, []);
  } catch {}
}

function fullscreen(element: SNElement): void {
  void requestQuietly(element);
}

function elementMembers(): PropertyDescriptorMap {
  const owner = "Element";
  const lists: PropertyDescriptorMap = {};
  for (const [member, attribute] of Object.entries(ARIA_LISTS))
    lists[member] = elementList(member, attribute);
  return {
    ...lists,
    ariaActiveDescendantElement: reference(
      "ariaActiveDescendantElement",
      "aria-activedescendant",
      owner,
    ),
    ariaNotify: method(owner, "ariaNotify", 1, () => {}),
    checkVisibility: method(
      owner,
      "checkVisibility",
      0,
      (self: SNElement, [options]) => isVisible(self, visibilityFlags(options)),
    ),
    clientLeft: getter((self: SNElement) => clientEdge(self, "left")),
    clientTop: getter((self: SNElement) => clientEdge(self, "top")),
    hasPointerCapture: method(
      owner,
      "hasPointerCapture",
      1,
      (self: SNElement, [id]) => {
        try {
          return hasPointerCapture(self, pointerId(id), "hasPointerCapture");
        } catch {
          return false;
        }
      },
    ),
    setPointerCapture: method(
      owner,
      "setPointerCapture",
      1,
      (self: SNElement, [id]) => {
        hasPointerCapture(self, pointerId(id), "setPointerCapture");
        if (!self.isConnected)
          throw new DOMException(
            "Failed to execute 'setPointerCapture' on 'Element': InvalidStateError",
            "InvalidStateError",
          );
        capturePointer(self);
      },
    ),
    releasePointerCapture: method(
      owner,
      "releasePointerCapture",
      1,
      (self: SNElement, [id]) => {
        if (hasPointerCapture(self, pointerId(id), "releasePointerCapture"))
          capturePointer(null);
      },
    ),
    part: {
      configurable: true,
      enumerable: true,
      get(this: SNElement): DOMTokenList {
        return cachedList(this, "tokens:part", () => tokenList(this, "part"));
      },
      set(this: SNElement, value: unknown): void {
        invokeOn(this, "setAttribute", "part", String(value));
      },
    },
    pseudo: method(owner, "pseudo", 1, (self: SNElement, [type]) =>
      pseudoOf(self, self, String(type)),
    ),
    requestPointerLock: method(
      owner,
      "requestPointerLock",
      0,
      async (self: SNElement) => pointerLock(self),
    ),
    scrollIntoViewIfNeeded: method(
      owner,
      "scrollIntoViewIfNeeded",
      0,
      (self: SNElement, [center]) => {
        scrollIfNeeded(self, center);
      },
    ),
    webkitMatchesSelector: method(
      owner,
      "webkitMatchesSelector",
      1,
      (self: SNElement, [selector]) =>
        doesMatch(self, String(selector), "webkitMatchesSelector"),
    ),
    webkitRequestFullScreen: method(
      owner,
      "webkitRequestFullScreen",
      0,
      fullscreen,
    ),
    webkitRequestFullscreen: method(
      owner,
      "webkitRequestFullscreen",
      0,
      fullscreen,
    ),
    customElementRegistry: getter((self: SNElement) => registryOf(self)),
    moveBefore: method(owner, "moveBefore", 2, (self: SNElement, args) => {
      moveBefore(self, args, owner);
    }),
  };
}

export function installElementMembers(): void {
  Object.defineProperties(SNElement.prototype, elementMembers());
  Object.defineProperty(SNDocument.prototype, "moveBefore", {
    ...method("Document", "moveBefore", 2, (self: SNDocument, args) => {
      moveBefore(self, args, "Document");
    }),
  });
  Object.defineProperty(SNFragment.prototype, "moveBefore", {
    ...method("DocumentFragment", "moveBefore", 2, (self: SNFragment, args) => {
      moveBefore(self, args, "DocumentFragment");
    }),
  });
  Object.defineProperty(CSSPseudoElement.prototype, Symbol.toStringTag, {
    configurable: true,
    value: "CSSPseudoElement",
  });
}

export const elementGlobals = { CSSPseudoElement };
