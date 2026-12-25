import type { ValidityFlag } from "#validity";
import {
  associate,
  createBareElement,
  descendants,
  formOwner,
  html,
  interfaces,
  isConnectedNode,
  isCustomName,
  isDisabledControl,
  isMainDocumentNode,
  reacting,
  readAttribute,
  registryOf,
  revalidate,
  setAriaElements,
  setCustomHooks,
  setCustomStates,
  setDefaultAria,
  setDefined,
  shadowIncluding,
  slots,
  SNDocument,
  SNElement,
  SNFragment,
  SNNode,
  SNShadowRoot,
} from "#renderer";
import { callbackRealms, held } from "#web/callback-realms";
import { DOMException, invokeOn, operations } from "#web/events";
import { idl, slotted } from "#web/idl";
import { formStateHooks } from "./form-state.ts";
import { bindConstruct } from "./html-element.ts";

type Callback = (...args: Array<unknown>) => unknown;

type Definition = {
  name: string;
  localName: string;
  constructor: object;
  construct: () => unknown;
  observed: Set<string>;
  callbacks: Map<string, Callback>;
  isFormAssociated: boolean;
  disabled: Set<string>;
  stack: Array<SNElement | typeof CONSTRUCTED>;
};

type State = "undefined" | "failed" | "precustomized" | "custom";

const CONSTRUCTED = Symbol("already constructed");

const CALLBACKS = [
  "connectedCallback",
  "disconnectedCallback",
  "adoptedCallback",
  "attributeChangedCallback",
  "connectedMoveCallback",
];

const FORM_CALLBACKS = [
  "formAssociatedCallback",
  "formResetCallback",
  "formDisabledCallback",
  "formStateRestoreCallback",
];

type Registry = {
  byName: Map<string, Definition>;
  byConstructor: Map<object, Definition>;
  waiting: Map<string, Promise<unknown>>;
  resolvers: Map<string, (value: unknown) => void>;
};

const registries = new WeakMap<object, Registry>();
const constructing = new Map<object, Definition>();
const primary: { registry: CustomElementRegistry | null } = { registry: null };
const counts = { definitions: 0 };
const states = new WeakMap<SNElement, State>();
const definitions = new WeakMap<SNElement, Definition>();
const stack: Array<Array<SNElement>> = [];
const reactions = new Map<SNElement, Array<() => void>>();
const defining = { isActive: false };

function report(error: unknown): void {
  const reporter: unknown = Reflect.get(globalThis, "reportError");
  if (typeof reporter === "function") {
    Reflect.apply(reporter, globalThis, [error]);
    return;
  }
  queueMicrotask(() => {
    throw error;
  });
}

function process(elements: Array<SNElement>): void {
  for (const element of elements) {
    const list = reactions.get(element) ?? [];
    for (let next = list.shift(); next != null; next = list.shift()) {
      try {
        operations.during("", next);
      } catch (error) {
        report(error);
      }
    }
    reactions.delete(element);
  }
}

function enqueue(element: SNElement, run: () => void): void {
  const list = reactions.get(element);
  if (list == null) reactions.set(element, [run]);
  else list.push(run);
  const current = stack.at(-1);
  if (current == null) process([element]);
  else current.push(element);
}

function call(
  element: SNElement,
  definition: Definition,
  name: string,
  args: Array<unknown>,
): void {
  const callback = definition.callbacks.get(name);
  if (callback == null) return;
  enqueue(element, () => {
    Reflect.apply(callback, element, args);
  });
}

function definitionOf(element: SNElement): Definition | undefined {
  return states.get(element) === "custom"
    ? definitions.get(element)
    : undefined;
}

function customCall(
  element: SNElement,
  name: string,
  args: Array<unknown>,
): void {
  const definition = definitionOf(element);
  if (definition != null) call(element, definition, name, args);
}

function lookup(element: SNElement): Definition | undefined {
  const registry = registryOf(element);
  if (registry == null) return;
  const definition = registries
    .get(registry)
    ?.byName.get(slots(element).customName ?? slots(element).tag);
  if (definition?.localName !== slots(element).tag) return;
  if (
    slots(element).customName == null &&
    definition.name !== definition.localName
  )
    return;
  return definition;
}

function upgrade(element: SNElement, definition: Definition): void {
  const state = states.get(element);
  if (state !== undefined && state !== "undefined") return;
  definitions.set(element, definition);
  states.set(element, "failed");
  reacting(() => {
    for (const [name, value] of slots(element).attributes.entries())
      if (definition.observed.has(name))
        call(element, definition, "attributeChangedCallback", [
          name,
          null,
          value,
          null,
        ]);
    if (isConnectedNode(element))
      call(element, definition, "connectedCallback", []);
    definition.stack.push(element);
    try {
      if (definition.disabled.has("shadow") && slots(element).shadow != null)
        throw new DOMException(
          "Failed to execute 'define' on 'CustomElementRegistry': the element has a shadow root, but the definition disables shadow.",
          "NotSupportedError",
        );
      states.set(element, "precustomized");
      if (definition.isFormAssociated) associate(element);
      const result = constructAs(definition);
      if (result !== element)
        throw new TypeError(
          "Failed to construct 'CustomElement': The result must be the same as the element being upgraded.",
        );
    } catch (error) {
      states.set(element, "failed");
      definitions.delete(element);
      reactions.delete(element);
      throw error;
    } finally {
      definition.stack.pop();
    }
    states.set(element, "custom");
    setDefined(element, true);
    syncAssociation(element);
  });
}

function constructAs(definition: Definition): unknown {
  const previous = constructing.get(definition.constructor);
  constructing.set(definition.constructor, definition);
  try {
    return definition.construct();
  } finally {
    if (previous == null) constructing.delete(definition.constructor);
    else constructing.set(definition.constructor, previous);
  }
}

function tryUpgrade(element: SNElement): void {
  const definition = lookup(element);
  if (definition == null) return;
  enqueue(element, () => {
    upgrade(element, definition);
  });
}

function markUndefined(element: SNElement): void {
  states.set(element, "undefined");
  setDefined(element, false);
}

formStateHooks.custom = (element) =>
  definitionOf(element)?.isFormAssociated === true
    ? slots(element).association
    : null;

formStateHooks.restore = (element, saved) => {
  const { association } = slots(element);
  if (association != null && saved.value != null)
    association.value = saved.value;
  if (saved.state != null)
    customCall(element, "formStateRestoreCallback", [saved.state, "restore"]);
};

setCustomHooks({
  isActive: () => counts.definitions > 0,
  global: () => primary.registry,
  isRegistry: (value) => registries.has(value as object),
  isDefined: (element) => lookup(element) != null,
  enter() {
    stack.push([]);
  },
  leave() {
    const elements = stack.pop();
    if (elements != null) process(elements);
  },
  created(element, isSynchronous) {
    const definition = lookup(element);
    if (definition == null) {
      if (isCustomName(slots(element).tag) || slots(element).customName != null)
        markUndefined(element);
      return;
    }
    markUndefined(element);
    if (!isSynchronous) {
      enqueue(element, () => {
        upgrade(element, definition);
      });
      return;
    }
    try {
      upgrade(element, definition);
    } catch (error) {
      report(error);
    }
  },
  adopted(element, from, to) {
    const definition = definitionOf(element);
    if (definition != null)
      call(element, definition, "adoptedCallback", [from, to]);
  },
  connected(element) {
    const state = states.get(element);
    if (state === "custom") {
      const definition = definitions.get(element);
      if (definition != null)
        call(element, definition, "connectedCallback", []);
      syncAssociation(element);
      return;
    }
    if (state === "undefined") tryUpgrade(element);
  },
  disconnected(element) {
    const definition = definitionOf(element);
    if (definition != null)
      call(element, definition, "disconnectedCallback", []);
    syncAssociation(element);
  },
  moved(element) {
    const definition = definitionOf(element);
    if (definition == null) return;
    if (definition.callbacks.has("connectedMoveCallback")) {
      call(element, definition, "connectedMoveCallback", []);
      return;
    }
    call(element, definition, "disconnectedCallback", []);
    call(element, definition, "connectedCallback", []);
  },
  formReset(element) {
    customCall(element, "formResetCallback", []);
  },
  attributeChanged(element, name, previous, value) {
    if (name === "disabled" || name === "form") {
      syncAssociation(element);
      if (slots(element).tag === "fieldset")
        for (const inner of shadowIncluding(element)) syncAssociation(inner);
    }
    const definition = definitionOf(element);
    if (definition?.observed.has(name) === true)
      call(element, definition, "attributeChangedCallback", [
        name,
        previous,
        value,
        null,
      ]);
  },
});

function constructNew(definition: Definition, prototype: object): SNElement {
  const element = createBareElement(definition.localName);
  if (definition.name !== definition.localName)
    slots(element).customName = definition.name;
  Object.setPrototypeOf(element, prototype);
  definitions.set(element, definition);
  states.set(element, "custom");
  if (definition.isFormAssociated) associate(element);
  return element;
}

function listedMember(name: string): () => unknown {
  return Reflect.get(
    interfaces.named("HTMLInputElement").prototype,
    name,
  ) as () => unknown;
}

function listedValue(name: string, element: SNElement): unknown {
  return Reflect.get(
    interfaces.named("HTMLInputElement").prototype,
    name,
    element,
  ) as unknown;
}

function construct(target: unknown, name: string): SNElement {
  const definition =
    constructing.get(target as object) ??
    (primary.registry == null
      ? undefined
      : registries.get(primary.registry)?.byConstructor.get(target as object));
  if (definition == null || typeof target !== "function")
    throw new TypeError(`Failed to construct '${name}': Illegal constructor`);
  const prototype: unknown = Reflect.get(target, "prototype");
  const shape =
    typeof prototype === "object" && prototype != null
      ? prototype
      : SNElement.prototype;
  const last = definition.stack.at(-1);
  if (last == null) return constructNew(definition, shape);
  if (last === CONSTRUCTED)
    throw new TypeError(
      "Failed to construct 'CustomElement': This instance is already constructed",
    );
  Object.setPrototypeOf(last, shape);
  definition.stack[definition.stack.length - 1] = CONSTRUCTED;
  return last;
}

bindConstruct(construct);

function names(value: unknown): Set<string> {
  if (value == null) return new Set();
  if (
    typeof value !== "object" ||
    typeof Reflect.get(value, Symbol.iterator) !== "function"
  )
    throw new TypeError(
      "Failed to execute 'define' on 'CustomElementRegistry': The provided value cannot be converted to a sequence.",
    );
  return new Set(Array.from(value as Iterable<unknown>, String));
}

function prototypeOf(constructor: object): object {
  const prototype: unknown = Reflect.get(constructor, "prototype");
  if (typeof prototype !== "object" || prototype == null)
    throw new TypeError(
      "Failed to execute 'define' on 'CustomElementRegistry': The 'prototype' property of the constructor is not an object.",
    );
  return prototype;
}

function callbacksOf(
  prototype: object,
  keys: Array<string>,
  callbacks: Map<string, Callback>,
): void {
  for (const key of keys) {
    const value: unknown = Reflect.get(prototype, key);
    if (value == null) continue;
    if (typeof value !== "function")
      throw new TypeError(
        `Failed to execute 'define' on 'CustomElementRegistry': The '${key}' property of the prototype is not a function.`,
      );
    callbacks.set(key, held(value as Callback));
  }
}

function invalidName(name: string): DOMException {
  return new DOMException(
    `Failed to execute 'define' on 'CustomElementRegistry': "${name}" is not a valid custom element name`,
    "SyntaxError",
  );
}

function built(
  name: string,
  constructor: object,
  localName = name,
): Definition {
  const registrar = callbackRealms.registering(constructor);
  const prototype = prototypeOf(constructor);
  const callbacks = new Map<string, Callback>();
  callbacksOf(prototype, CALLBACKS, callbacks);
  const observed = callbacks.has("attributeChangedCallback")
    ? names(Reflect.get(constructor, "observedAttributes"))
    : new Set<string>();
  const disabled = names(Reflect.get(constructor, "disabledFeatures"));
  const isFormAssociated = Reflect.get(constructor, "formAssociated") === true;
  if (isFormAssociated) callbacksOf(prototype, FORM_CALLBACKS, callbacks);
  return {
    name,
    localName,
    constructor,
    construct: () =>
      callbackRealms.run(constructor, registrar, () =>
        Reflect.construct(constructor as new () => unknown, []),
      ),
    observed,
    callbacks,
    isFormAssociated,
    disabled,
    stack: [],
  };
}

function own(registry: CustomElementRegistry): Registry {
  const found = registries.get(registry);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

class CustomElementRegistry {
  constructor() {
    registries.set(this, {
      byName: new Map(),
      byConstructor: new Map(),
      waiting: new Map(),
      resolvers: new Map(),
    });
  }

  define(
    name: string,
    constructor: unknown,
    options?: { extends?: string },
  ): void {
    if (typeof constructor !== "function")
      throw new TypeError(
        "Failed to execute 'define' on 'CustomElementRegistry': parameter 2 is not of type 'Function'.",
      );
    if (!isCustomName(name)) throw invalidName(name);
    const { byName, byConstructor, resolvers, waiting } = own(this);
    if (byName.has(name))
      throw new DOMException(
        `Failed to execute 'define' on 'CustomElementRegistry': the name "${name}" has already been used with this registry`,
        "NotSupportedError",
      );
    if (byConstructor.has(constructor))
      throw new DOMException(
        "Failed to execute 'define' on 'CustomElementRegistry': this constructor has already been used with this registry",
        "NotSupportedError",
      );
    const extend = options?.extends;
    if (extend != null && isCustomName(extend))
      throw new DOMException(
        `Failed to execute 'define' on 'CustomElementRegistry': "${extend}" is a valid custom element name`,
        "NotSupportedError",
      );
    if (defining.isActive)
      throw new DOMException(
        "Failed to execute 'define' on 'CustomElementRegistry': A custom element definition is already being processed.",
        "NotSupportedError",
      );
    defining.isActive = true;
    let definition: Definition;
    try {
      definition = built(name, constructor, extend);
    } finally {
      defining.isActive = false;
    }
    byName.set(name, definition);
    byConstructor.set(constructor, definition);
    counts.definitions += 1;
    reacting(() => {
      for (const element of [html, ...shadowIncluding(html)])
        if (
          states.get(element) === "undefined" &&
          lookup(element) === definition
        )
          tryUpgrade(element);
    });
    resolvers.get(name)?.(constructor);
    resolvers.delete(name);
    waiting.delete(name);
  }

  get(name: string): unknown {
    return own(this).byName.get(name)?.constructor;
  }

  getName(constructor: unknown): string | null {
    return own(this).byConstructor.get(constructor as object)?.name ?? null;
  }

  whenDefined(name: string): PromiseLike<unknown> {
    if (!isCustomName(name)) return Promise.reject(invalidName(name));
    const { byName, waiting, resolvers } = own(this);
    const found = byName.get(name);
    if (found != null) return Promise.resolve(found.constructor);
    const existing = waiting.get(name);
    if (existing != null) return existing;
    const promise = new Promise<unknown>((resolve) => {
      resolvers.set(name, resolve);
    });
    waiting.set(name, promise);
    return promise;
  }

  initialize(root: unknown): void {
    if (!(root instanceof SNNode) && !(root instanceof SNDocument))
      throw new TypeError(
        "Failed to execute 'initialize' on 'CustomElementRegistry': parameter 1 is not of type 'Node'.",
      );
    const isGlobal = this === primary.registry;
    if (
      isGlobal &&
      (root instanceof SNDocument
        ? root.documentElement !== html
        : !isMainDocumentNode(root))
    )
      throw new DOMException(
        "Failed to execute 'initialize' on 'CustomElementRegistry': The registry provided is a global registry from another document",
        "NotSupportedError",
      );
    const value = isGlobal ? undefined : this;
    if (root instanceof SNShadowRoot && slots(root).registry === null)
      slots(root).registry = value;
    const start = root instanceof SNDocument ? root.documentElement : root;
    if (!(start instanceof SNElement || start instanceof SNFragment)) return;
    reacting(() => {
      for (const element of [start, ...descendants(start)])
        if (element instanceof SNElement && slots(element).registry === null) {
          slots(element).registry = value;
          tryUpgrade(element);
        }
    });
  }

  upgrade(root: SNNode): void {
    if (!(root instanceof SNElement)) return;
    reacting(() => {
      for (const element of [root, ...shadowIncluding(root)]) {
        const definition = lookup(element);
        if (definition != null) upgrade(element, definition);
      }
    });
  }
}

idl(CustomElementRegistry);

const customElements = new CustomElementRegistry();
primary.registry = customElements;

const associations = new WeakMap<
  SNElement,
  { owner: SNElement | null; isDisabled: boolean }
>();

function syncAssociation(element: SNElement): void {
  if (definitionOf(element)?.isFormAssociated !== true) return;
  const previous = associations.get(element) ?? {
    owner: null,
    isDisabled: false,
  };
  const next = {
    owner: formOwner(element),
    isDisabled: isDisabledControl(element),
  };
  associations.set(element, next);
  if (next.owner !== previous.owner)
    customCall(element, "formAssociatedCallback", [next.owner]);
  if (next.isDisabled !== previous.isDisabled)
    customCall(element, "formDisabledCallback", [next.isDisabled]);
}

const ARIA_PROPERTIES = [
  "role",
  "ariaAtomic",
  "ariaAutoComplete",
  "ariaBrailleLabel",
  "ariaBrailleRoleDescription",
  "ariaBusy",
  "ariaChecked",
  "ariaColCount",
  "ariaColIndex",
  "ariaColIndexText",
  "ariaColSpan",
  "ariaCurrent",
  "ariaDescription",
  "ariaDisabled",
  "ariaExpanded",
  "ariaHasPopup",
  "ariaHidden",
  "ariaInvalid",
  "ariaKeyShortcuts",
  "ariaLabel",
  "ariaLevel",
  "ariaLive",
  "ariaModal",
  "ariaMultiLine",
  "ariaMultiSelectable",
  "ariaOrientation",
  "ariaPlaceholder",
  "ariaPosInSet",
  "ariaPressed",
  "ariaReadOnly",
  "ariaRelevant",
  "ariaRequired",
  "ariaRoleDescription",
  "ariaRowCount",
  "ariaRowIndex",
  "ariaRowIndexText",
  "ariaRowSpan",
  "ariaSelected",
  "ariaSetSize",
  "ariaSort",
  "ariaValueMax",
  "ariaValueMin",
  "ariaValueNow",
  "ariaValueText",
];

function ariaAttribute(property: string): string {
  return property === "role"
    ? "role"
    : `aria-${property.slice(4).toLowerCase()}`;
}

for (const property of ARIA_PROPERTIES) {
  if (Reflect.has(SNElement.prototype, property)) continue;
  const name = ariaAttribute(property);
  Object.defineProperty(SNElement.prototype, property, {
    configurable: true,
    enumerable: true,
    get(this: SNElement): string | null {
      return readAttribute(this, name);
    },
    set(this: SNElement, value: unknown) {
      if (value == null) invokeOn(this, "removeAttribute", name);
      else invokeOn(this, "setAttribute", name, String(value));
    },
  });
}

const INTERNALS = Symbol("internals");
const stateSets = slotted<{ owner: SNElement; values: Set<string> }>();
const internalsSlots = slotted<{
  element: SNElement;
  aria: Map<string, string>;
  states: CustomStateSet;
}>();

function illegalConstructor(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

class CustomStateSet {
  declare keys: () => SetIterator<string>;
  declare [Symbol.iterator]: () => SetIterator<string>;

  constructor(token?: symbol, owner?: SNElement) {
    if (token !== INTERNALS || owner == null)
      throw illegalConstructor("CustomStateSet");
    stateSets.slots.set(this, { owner, values: new Set() });
  }

  get size(): number {
    return stateSets.slot(this).values.size;
  }

  entries(): SetIterator<[string, string]> {
    return stateSets.slot(this).values.entries();
  }

  forEach(
    callback: (value: string, key: string, set: CustomStateSet) => void,
    thisArg?: unknown,
  ): void {
    for (const value of stateSets.slot(this).values)
      Reflect.apply(callback, thisArg, [value, value, this]);
  }

  has(value: string): boolean {
    return stateSets.slot(this).values.has(value);
  }

  values(): SetIterator<string> {
    return stateSets.slot(this).values.values();
  }

  add(value: string): this {
    const { owner, values } = stateSets.slot(this);
    values.add(value);
    setCustomStates(owner, values);
    return this;
  }

  delete(value: string): boolean {
    const { owner, values } = stateSets.slot(this);
    const isDeleted = values.delete(value);
    setCustomStates(owner, values);
    return isDeleted;
  }

  clear(): void {
    const { owner, values } = stateSets.slot(this);
    values.clear();
    setCustomStates(owner, values);
  }
}

idl(CustomStateSet);
for (const key of ["keys", Symbol.iterator])
  Object.defineProperty(CustomStateSet.prototype, key, {
    value: Reflect.get(CustomStateSet.prototype, "values"),
    writable: true,
    enumerable: key === "keys",
    configurable: true,
  });

const VALIDITY_FLAGS: Array<ValidityFlag> = [
  "valueMissing",
  "typeMismatch",
  "patternMismatch",
  "tooLong",
  "tooShort",
  "rangeUnderflow",
  "rangeOverflow",
  "stepMismatch",
  "badInput",
  "customError",
];

function associated(internals: ElementInternals, method: string): SNElement {
  const { element } = internalsSlots.slot(internals);
  if (slots(element).association == null)
    throw new DOMException(
      `Failed to execute '${method}' on 'ElementInternals': The target element is not a form-associated custom element.`,
      "NotSupportedError",
    );
  return element;
}

class ElementInternals {
  constructor(token?: symbol, element?: SNElement) {
    if (token !== INTERNALS || element == null)
      throw illegalConstructor("ElementInternals");
    internalsSlots.slots.set(this, {
      element,
      aria: new Map(),
      states: new CustomStateSet(INTERNALS, element),
    });
  }

  get states(): CustomStateSet {
    return internalsSlots.slot(this).states;
  }

  get shadowRoot(): unknown {
    return slots(internalsSlots.slot(this).element).shadow;
  }

  get form(): SNElement | null {
    return formOwner(associated(this, "form"));
  }

  get labels(): unknown {
    return listedValue("labels", associated(this, "labels"));
  }

  get willValidate(): unknown {
    return listedValue("willValidate", associated(this, "willValidate"));
  }

  get validity(): unknown {
    return listedValue("validity", associated(this, "validity"));
  }

  get validationMessage(): unknown {
    return listedValue(
      "validationMessage",
      associated(this, "validationMessage"),
    );
  }

  setFormValue(value: unknown, state: unknown = value): void {
    const element = associated(this, "setFormValue");
    const { association } = slots(element);
    if (association == null) return;
    association.value = value;
    association.state = state;
  }

  setValidity(
    flags: Partial<Record<ValidityFlag, boolean>> = {},
    message?: string,
    anchor?: SNElement,
  ): void {
    const element = associated(this, "setValidity");
    const set = new Set(VALIDITY_FLAGS.filter((flag) => flags[flag] === true));
    if (set.size > 0 && (message == null || message === ""))
      throw new TypeError(
        "Failed to execute 'setValidity' on 'ElementInternals': The second argument should not be empty if one or more flags in the first argument are true.",
      );
    if (anchor != null && ![...shadowIncluding(element)].includes(anchor))
      throw new DOMException(
        "Failed to execute 'setValidity' on 'ElementInternals': The Element argument should be a shadow-including descendant of the target element.",
        "NotFoundError",
      );
    const { association } = slots(element);
    if (association != null)
      association.validity = {
        flags: set,
        message: set.size > 0 ? String(message) : "",
      };
    revalidate();
  }

  checkValidity(): boolean {
    return Reflect.apply(
      listedMember("checkValidity"),
      associated(this, "checkValidity"),
      [],
    ) as boolean;
  }

  reportValidity(): boolean {
    return Reflect.apply(
      listedMember("reportValidity"),
      associated(this, "reportValidity"),
      [],
    ) as boolean;
  }
}

idl(ElementInternals);

for (const property of ARIA_PROPERTIES) {
  const name = ariaAttribute(property);
  Object.defineProperty(ElementInternals.prototype, property, {
    configurable: true,
    enumerable: true,
    get(this: ElementInternals): string | null {
      return internalsSlots.slot(this).aria.get(name) ?? null;
    },
    set(this: ElementInternals, value: unknown) {
      const { element, aria } = internalsSlots.slot(this);
      if (value == null) aria.delete(name);
      else aria.set(name, String(value));
      setDefaultAria(element, aria);
    },
  });
}

const ARIA_ELEMENT_LISTS: Record<string, string> = {
  ariaActionsElements: "aria-actions",
  ariaControlsElements: "aria-controls",
  ariaDescribedByElements: "aria-describedby",
  ariaDetailsElements: "aria-details",
  ariaErrorMessageElements: "aria-errormessage",
  ariaFlowToElements: "aria-flowto",
  ariaLabelledByElements: "aria-labelledby",
};

const internalLists = new WeakMap<
  ElementInternals,
  Map<string, ReadonlyArray<SNElement>>
>();

function listsOf(
  internals: ElementInternals,
): Map<string, ReadonlyArray<SNElement>> {
  let lists = internalLists.get(internals);
  if (lists == null) {
    lists = new Map();
    internalLists.set(internals, lists);
  }
  return lists;
}

function settingError(member: string, message: string): TypeError {
  return new TypeError(
    `Failed to set the '${member}' property on 'ElementInternals': ${message}`,
  );
}

function setDefaultElements(
  internals: ElementInternals,
  attribute: string,
  targets: ReadonlyArray<SNElement> | null,
): void {
  const lists = listsOf(internals);
  if (targets == null) lists.delete(attribute);
  else lists.set(attribute, targets);
  setAriaElements(internalsSlots.slot(internals).element, true, lists);
}

for (const [property, attribute] of Object.entries(ARIA_ELEMENT_LISTS))
  Object.defineProperty(ElementInternals.prototype, property, {
    configurable: true,
    enumerable: true,
    get(this: ElementInternals): ReadonlyArray<SNElement> | null {
      return listsOf(this).get(attribute) ?? null;
    },
    set(this: ElementInternals, value: unknown) {
      if (value == null) {
        setDefaultElements(this, attribute, null);
        return;
      }
      if (typeof value !== "object")
        throw settingError(
          property,
          "The provided value cannot be converted to a sequence.",
        );
      if (typeof Reflect.get(value, Symbol.iterator) !== "function")
        throw settingError(
          property,
          "The object must have a callable @@iterator property.",
        );
      const targets: Array<SNElement> = [];
      for (const item of value as Iterable<unknown>) {
        if (!(item instanceof SNElement))
          throw settingError(property, "Failed to convert value to 'Element'.");
        targets.push(item);
      }
      setDefaultElements(this, attribute, Object.freeze(targets));
    },
  });

const activeDescendants = new WeakMap<ElementInternals, SNElement>();

Object.defineProperty(
  ElementInternals.prototype,
  "ariaActiveDescendantElement",
  {
    configurable: true,
    enumerable: true,
    get(this: ElementInternals): SNElement | null {
      return activeDescendants.get(this) ?? null;
    },
    set(this: ElementInternals, value: unknown) {
      if (value == null) activeDescendants.delete(this);
      else if (value instanceof SNElement) activeDescendants.set(this, value);
      else
        throw settingError(
          "ariaActiveDescendantElement",
          "Failed to convert value to 'Element'.",
        );
    },
  },
);

const attached = new WeakSet<SNElement>();

function attachError(message: string): DOMException {
  return new DOMException(
    `Failed to execute 'attachInternals' on 'HTMLElement': ${message}`,
    "NotSupportedError",
  );
}

interfaces.define({
  attachInternals: {
    configurable: true,
    writable: true,
    value(this: SNElement): ElementInternals {
      if (slots(this).customName != null)
        throw attachError(
          "Unable to attach ElementInternals to a customized built-in element.",
        );
      const definition = definitions.get(this);
      if (definition == null)
        throw attachError(
          "Unable to attach ElementInternals to non-custom elements.",
        );
      if (definition.disabled.has("internals"))
        throw attachError(
          "ElementInternals is disabled by disabledFeature static field.",
        );
      if (attached.has(this))
        throw attachError(
          "ElementInternals for the specified element was already attached.",
        );
      const state = states.get(this);
      if (state !== "precustomized" && state !== "custom")
        throw attachError(
          "The attachInternals() function cannot be called prior to the execution of the custom element constructor.",
        );
      attached.add(this);
      return new ElementInternals(INTERNALS, this);
    },
  },
});

export function installCustomElements(): Record<string, unknown> {
  return {
    customElements,
    CustomElementRegistry,
    ElementInternals,
    CustomStateSet,
  };
}

for (const [name, value] of Object.entries(installCustomElements()))
  if (!Reflect.has(globalThis, name))
    Object.defineProperty(globalThis, name, {
      value,
      writable: true,
      configurable: true,
    });
