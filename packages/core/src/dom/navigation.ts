import type { Host } from "#host";
import type { LinkNavigation, SNElement } from "#renderer";
import type { FormData } from "#web/form-data";
import {
  autofocusDelegate,
  blurFocus,
  document,
  elementWithId,
  focusTo,
  html,
  nativeHost,
  navigationHooks,
  ownerOf,
  scrollToFragment,
} from "#renderer";
import { runClassicScript } from "#web/classic-script";
import { deserialize, serialize, serializeMessage } from "#web/clone";
import { isAllowedInline } from "#web/csp";
import {
  AbortController,
  AbortSignal,
  dispatch,
  DOMException,
  ErrorEvent,
  Event,
  eventSlot,
  EventTarget,
  family,
  HashChangeEvent,
  missingArguments,
  PageTransitionEvent,
  PopStateEvent,
  trust,
  uncaughtEvent,
  withEventHandlers,
} from "#web/events";
import { idl, slotted } from "#web/idl";
import { fromCodeUnits } from "#web/keys";
import { navigationTiming } from "#web/performance";
import { urlChanged } from "#web/rendering";
import Storage from "#web/storage.native";
import type { SavedFormState } from "./form-state.ts";
import { policiesOf } from "./csp.ts";
import { restoreFormState, saveFormState } from "./form-state.ts";
import { fireOnWindow } from "./window-target.ts";

type NavigationType = "push" | "replace" | "reload" | "traverse";
type HistoryHandling = "auto" | "push" | "replace";
type FocusReset = "after-transition" | "manual";
type ScrollBehavior = "after-transition" | "manual";

type Entry = {
  url: URL;
  state: unknown;
  navigationState: Uint8Array | null;
  key: string;
  id: string;
  document: number;
  scrollRestoration: ScrollRestoration;
  scroll?: [number, number] | undefined;
  formState?: SavedFormState | undefined;
};
type SavedEntry = Omit<Entry, "url" | "navigationState" | "key" | "id"> & {
  url: string;
  navigationState?: Uint8Array | null;
  key?: string;
  id?: string;
};
type Activation = { type: NavigationType; from: SavedEntry | null };
type Saved = {
  entries: Array<SavedEntry>;
  index: number;
  document: number;
  activation: Activation | null;
};

const SESSION_HISTORY = "nativium:history";
const INTERNAL = Symbol("navigation");
const NativePromise = Promise;
const then = Reflect.get(NativePromise.prototype, "then") as (
  this: Promise<unknown>,
  ...callbacks: Array<((value: unknown) => unknown) | undefined>
) => Promise<unknown>;
const resolved = NativePromise.resolve();

function react(
  promise: Promise<unknown>,
  onFulfilled?: (value: unknown) => void,
  onRejected?: (reason: unknown) => void,
): void {
  void Reflect.apply(then, promise, [onFulfilled, onRejected]);
}

function microtask(callback: () => void): void {
  react(resolved, callback);
}

function invalidURL(prefix: string, href: string): DOMException {
  const shown = /^[a-z][\d+.a-z-]*:\/\/[^/?#]*$/i.test(href)
    ? `${href}/`
    : href;
  return new DOMException(`${prefix}Invalid URL '${shown}'.`, "SyntaxError");
}

function newKey(): string {
  return crypto.randomUUID();
}

function illegalConstructor(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function connected(): Host {
  const host = nativeHost();
  if (host == null) throw new Error("the DOM needs a connected host");
  return host;
}

function initialURL(): URL {
  const host = nativeHost();
  return new URL(host?.url ?? host?.baseURL ?? "about:blank");
}

function withoutHash(url: URL): string {
  return url.href.split("#", 1)[0] ?? url.href;
}

function followFragment(url: URL): void {
  const id = decodeURIComponent(url.hash.slice(1));
  const target = id === "" ? null : elementWithId(html, id);
  scrollToFragment(target, id === "" || id === "top");
}

function scrollOf(): [number, number] {
  return [html.scrollLeft, html.scrollTop];
}

function savedEntry(entry: Entry): SavedEntry {
  return { ...entry, url: entry.url.href };
}

function restoredEntry(saved: SavedEntry): Entry {
  return {
    ...saved,
    url: new URL(saved.url),
    navigationState: saved.navigationState ?? null,
    key: saved.key ?? newKey(),
    id: saved.id ?? newKey(),
  };
}

class SessionHistory {
  entries: Array<Entry> = [];
  index = 0;
  document = 0;
  activation: { type: NavigationType; from: Entry | null } = {
    type: "push",
    from: null,
  };
  pending: Activation | null = null;

  get current(): Entry {
    let entry = this.entries[this.index];
    if (entry == null) {
      entry = this.fresh(initialURL());
      this.entries[this.index] = entry;
    }
    return entry;
  }

  get length(): number {
    return this.entries.length;
  }

  fresh(url: URL, key = newKey()): Entry {
    return {
      url,
      state: null,
      navigationState: null,
      key,
      id: newKey(),
      document: this.document,
      scrollRestoration: "auto",
    };
  }

  put(entry: Entry, isReplace: boolean): Array<Entry> {
    const disposed = isReplace
      ? this.entries.slice(this.index, this.index + 1)
      : this.entries.slice(this.index + 1);
    if (isReplace) this.entries[this.index] = entry;
    else {
      this.entries.splice(this.index + 1, Infinity, entry);
      this.index += 1;
    }
    this.save();
    return disposed;
  }

  load(url: URL): void {
    this.document = 1;
    this.entries = [];
    this.index = 0;
    const history = Storage.supported
      ? Storage.session(SESSION_HISTORY).history
      : undefined;
    if (history != null) {
      const saved = deserialize(
        Uint8Array.from(atob(history), (unit) => unit.codePointAt(0) ?? 0),
      ) as Saved;
      this.document = saved.document + 1;
      this.entries = saved.entries.map((entry) => restoredEntry(entry));
      this.index = saved.index;
      const previous = this.entries[this.index];
      if (previous?.url.href === url.href) {
        const activation = saved.activation ?? {
          type: "reload",
          from: savedEntry(previous),
        };
        const from = activation.from;
        this.activation = {
          type: activation.type,
          from:
            from == null
              ? null
              : (this.entries.find((entry) => entry.id === from.id) ??
                restoredEntry(from)),
        };
        previous.document = this.document;
        if (activation.type === "traverse")
          restoreFormState(previous.formState);
        this.save();
        return;
      }
      this.activation = { type: "push", from: previous ?? null };
    }
    this.put(this.fresh(url), this.entries.length === 0);
  }

  save(): void {
    const saved: Saved = {
      entries: this.entries.map((entry) => savedEntry(entry)),
      index: this.index,
      document: this.document,
      activation: this.pending,
    };
    if (Storage.supported)
      Storage.setSession(
        SESSION_HISTORY,
        "history",
        btoa(fromCodeUnits(serialize(saved))),
      );
  }
}

const session = new SessionHistory();

type Deferred = {
  promise: Promise<NavigationHistoryEntry>;
  resolve: (entry: NavigationHistoryEntry) => void;
  reject: (reason: unknown) => void;
};

function deferred(): Deferred {
  const settled = NativePromise.withResolvers<NavigationHistoryEntry>();
  react(settled.promise, undefined, () => {});
  return settled;
}

type Tracker = {
  info: unknown;
  state: Uint8Array | null;
  key: string | null;
  committed: Deferred;
  finished: Deferred;
  isCommitted: boolean;
};

function newTracker(
  info: unknown,
  state: Uint8Array | null,
  key: string | null = null,
): Tracker {
  return {
    info,
    state,
    key,
    committed: deferred(),
    finished: deferred(),
    isCommitted: false,
  };
}

type NavigationResult = {
  committed: Promise<NavigationHistoryEntry>;
  finished: Promise<NavigationHistoryEntry>;
};

function resultOf(tracker: Tracker): NavigationResult {
  return {
    committed: tracker.committed.promise,
    finished: tracker.finished.promise,
  };
}

function rejected(error: unknown): NavigationResult {
  const tracker = newTracker(undefined, null);
  tracker.committed.reject(error);
  tracker.finished.reject(error);
  return resultOf(tracker);
}

type Entries = { entries: Array<Entry>; document: number };
type FrameSession = Entries & {
  index: number;
  activation: NavigationActivation | null;
};

const entrySlots = slotted<{ entry: Entry; owner: Entries }>();
const entryObjects = new WeakMap<Entry, NavigationHistoryEntry>();
const frameSessions = new WeakMap<Navigation, FrameSession>();

function objectOf(
  entry: Entry,
  owner: Entries = session,
): NavigationHistoryEntry {
  let object = entryObjects.get(entry);
  if (object == null) {
    object = new NavigationHistoryEntry(INTERNAL, entry);
    entrySlots.slot(object).owner = owner;
    entryObjects.set(entry, object);
  }
  return object;
}

function stateOf(bytes: Uint8Array | null): unknown {
  return bytes == null ? undefined : deserialize(bytes);
}

export class NavigationHistoryEntry extends EventTarget {
  declare ondispose: ((event: Event) => void) | null;

  constructor(token?: symbol, entry?: Entry) {
    super();
    if (token !== INTERNAL || entry == null)
      throw illegalConstructor("NavigationHistoryEntry");
    entrySlots.slots.set(this, { entry, owner: session });
  }

  get key(): string {
    return entrySlots.slot(this).entry.key;
  }

  get id(): string {
    return entrySlots.slot(this).entry.id;
  }

  get url(): string | null {
    return entrySlots.slot(this).entry.url.href;
  }

  get index(): number {
    const { entry, owner } = entrySlots.slot(this);
    return owner.entries.indexOf(entry);
  }

  get sameDocument(): boolean {
    const { entry, owner } = entrySlots.slot(this);
    return entry.document === owner.document;
  }

  getState(): unknown {
    return stateOf(entrySlots.slot(this).entry.navigationState);
  }
}

withEventHandlers(NavigationHistoryEntry, ["dispose"]);
idl(NavigationHistoryEntry);

type Destination = {
  url: URL;
  entry: Entry | null;
  state: Uint8Array | null;
  sameDocument: boolean;
};

const destinations = slotted<Destination>();

export class NavigationDestination {
  constructor(token?: symbol, destination?: Destination) {
    if (token !== INTERNAL || destination == null)
      throw illegalConstructor("NavigationDestination");
    destinations.slots.set(this, destination);
  }

  get key(): string {
    return destinations.slot(this).entry?.key ?? "";
  }

  get id(): string {
    return destinations.slot(this).entry?.id ?? "";
  }

  get url(): string {
    return destinations.slot(this).url.href;
  }

  get index(): number {
    const { entry } = destinations.slot(this);
    return entry == null ? -1 : session.entries.indexOf(entry);
  }

  get sameDocument(): boolean {
    return destinations.slot(this).sameDocument;
  }

  getState(): unknown {
    return stateOf(destinations.slot(this).state);
  }
}

idl(NavigationDestination);

const transitions = slotted<{
  navigationType: NavigationType;
  from: NavigationHistoryEntry;
  to: NavigationDestination;
  committed: Deferred;
  finished: Deferred;
}>();

export class NavigationTransition {
  constructor(
    token?: symbol,
    navigationType?: NavigationType,
    from?: NavigationHistoryEntry,
    to?: NavigationDestination,
  ) {
    if (
      token !== INTERNAL ||
      navigationType == null ||
      from == null ||
      to == null
    )
      throw illegalConstructor("NavigationTransition");
    transitions.slots.set(this, {
      navigationType,
      from,
      to,
      committed: deferred(),
      finished: deferred(),
    });
  }

  get navigationType(): NavigationType {
    return transitions.slot(this).navigationType;
  }

  get from(): NavigationHistoryEntry {
    return transitions.slot(this).from;
  }

  get to(): NavigationDestination {
    return transitions.slot(this).to;
  }

  get committed(): Promise<NavigationHistoryEntry> {
    return transitions.slot(this).committed.promise;
  }

  get finished(): Promise<NavigationHistoryEntry> {
    return transitions.slot(this).finished.promise;
  }
}

idl(NavigationTransition);

const activations = slotted<{
  navigationType: NavigationType;
  from: NavigationHistoryEntry | null;
  entry: NavigationHistoryEntry;
}>();

export class NavigationActivation {
  constructor(
    token?: symbol,
    navigationType?: NavigationType,
    from?: NavigationHistoryEntry | null,
    entry?: NavigationHistoryEntry,
  ) {
    if (token !== INTERNAL || navigationType == null || entry == null)
      throw illegalConstructor("NavigationActivation");
    activations.slots.set(this, { navigationType, from: from ?? null, entry });
  }

  get entry(): NavigationHistoryEntry {
    return activations.slot(this).entry;
  }

  get from(): NavigationHistoryEntry | null {
    return activations.slot(this).from;
  }

  get navigationType(): NavigationType {
    return activations.slot(this).navigationType;
  }
}

idl(NavigationActivation);

const NAVIGATION_TYPES = new Set<unknown>([
  "push",
  "replace",
  "reload",
  "traverse",
]);

function enumValue<T extends string>(
  value: unknown,
  allowed: ReadonlySet<unknown>,
  context: string,
  type: string,
): T {
  const text = String(value);
  if (!allowed.has(text))
    throw new TypeError(
      `${context}The provided value '${text}' is not a valid enum value of type ${type}.`,
    );
  return text as T;
}

function changeContext(member: string): string {
  return `Failed to construct 'NavigationCurrentEntryChangeEvent': Failed to read the '${member}' property from 'NavigationCurrentEntryChangeEventInit': `;
}

function navigateContext(member: string): string {
  return `Failed to construct 'NavigateEvent': Failed to read the '${member}' property from 'NavigateEventInit': `;
}

const changes = family<{
  navigationType: NavigationType | null;
  from: NavigationHistoryEntry;
}>("from");

export class NavigationCurrentEntryChangeEvent extends Event {
  constructor(
    type: string,
    init?: EventInit & {
      navigationType?: NavigationType | null;
      from: NavigationHistoryEntry;
    },
  ) {
    if (arguments.length < 2)
      throw missingArguments(
        "NavigationCurrentEntryChangeEvent",
        2,
        arguments.length,
      );
    const given = init as Partial<NonNullable<typeof init>> | null | undefined;
    if (given?.from === undefined)
      throw new TypeError(
        `${changeContext("from")}Required member is undefined.`,
      );
    if (!entrySlots.slots.has(given.from))
      throw new TypeError(
        `${changeContext("from")}Failed to convert value to 'NavigationHistoryEntry'.`,
      );
    const navigationType =
      given.navigationType == null
        ? null
        : enumValue<NavigationType>(
            given.navigationType,
            NAVIGATION_TYPES,
            changeContext("navigationType"),
            "NavigationType",
          );
    super(type, given);
    changes.init(this, { navigationType, from: given.from });
  }

  get navigationType(): NavigationType | null {
    return changes.of(this).navigationType;
  }

  get from(): NavigationHistoryEntry {
    return changes.of(this).from;
  }
}

idl(NavigationCurrentEntryChangeEvent);

type Interception =
  | "none"
  | "intercepted"
  | "committed"
  | "scrolled"
  | "finished";

type NavigateSlot = {
  navigationType: NavigationType;
  destination: NavigationDestination;
  canIntercept: boolean;
  userInitiated: boolean;
  hashChange: boolean;
  signal: AbortSignal;
  formData: FormData | null;
  downloadRequest: string | null;
  info: unknown;
  sourceElement: Element | null;
  hasUAVisualTransition: boolean;
  interception: Interception;
  handlers: Array<() => unknown>;
  precommitHandlers: Array<
    (controller: NavigationPrecommitController) => unknown
  >;
  focusReset: FocusReset | null;
  scroll: ScrollBehavior | null;
  isCommitted: boolean;
};

const navigates = family<NavigateSlot>("destination");

const FOCUS_RESETS = new Set<unknown>(["after-transition", "manual"]);
const SCROLLS = new Set<unknown>(["after-transition", "manual"]);

type NavigateEventInit = EventInit & {
  navigationType?: NavigationType;
  destination: NavigationDestination;
  canIntercept?: boolean;
  userInitiated?: boolean;
  hashChange?: boolean;
  signal: AbortSignal;
  formData?: FormData | null;
  downloadRequest?: string | null;
  info?: unknown;
  sourceElement?: Element | null;
  hasUAVisualTransition?: boolean;
};

function eventFailure(method: string): string {
  return `Failed to execute '${method}' on 'NavigateEvent': `;
}

function asFunction(
  value: unknown,
  context: string,
): ((...args: Array<unknown>) => unknown) | null {
  if (value === undefined) return null;
  if (typeof value !== "function")
    throw new TypeError(`${context}The given value is not a function.`);
  return value as (...args: Array<unknown>) => unknown;
}

export class NavigateEvent extends Event {
  constructor(type: string, init?: NavigateEventInit | null) {
    if (arguments.length < 2)
      throw missingArguments("NavigateEvent", 2, arguments.length);
    const given = (init ?? {}) as Partial<NavigateEventInit>;
    if (given.destination === undefined)
      throw new TypeError(
        `${navigateContext("destination")}Required member is undefined.`,
      );
    if (!destinations.slots.has(given.destination))
      throw new TypeError(
        `${navigateContext("destination")}Failed to convert value to 'NavigationDestination'.`,
      );
    const navigationType =
      given.navigationType === undefined
        ? "push"
        : enumValue<NavigationType>(
            given.navigationType,
            NAVIGATION_TYPES,
            navigateContext("navigationType"),
            "NavigationType",
          );
    if (given.signal === undefined)
      throw new TypeError(
        `${navigateContext("signal")}Required member is undefined.`,
      );
    if (!(given.signal instanceof AbortSignal))
      throw new TypeError(
        `${navigateContext("signal")}Failed to convert value to 'AbortSignal'.`,
      );
    super(type, given);
    navigates.init(this, {
      navigationType,
      destination: given.destination,
      canIntercept: Boolean(given.canIntercept),
      userInitiated: Boolean(given.userInitiated),
      hashChange: Boolean(given.hashChange),
      signal: given.signal,
      formData: given.formData ?? null,
      downloadRequest: given.downloadRequest ?? null,
      info: given.info,
      sourceElement: given.sourceElement ?? null,
      hasUAVisualTransition: Boolean(given.hasUAVisualTransition),
      interception: "none",
      handlers: [],
      precommitHandlers: [],
      focusReset: null,
      scroll: null,
      isCommitted: false,
    });
  }

  get navigationType(): NavigationType {
    return navigates.of(this).navigationType;
  }

  get destination(): NavigationDestination {
    return navigates.of(this).destination;
  }

  get canIntercept(): boolean {
    return navigates.of(this).canIntercept;
  }

  get userInitiated(): boolean {
    return navigates.of(this).userInitiated;
  }

  get hashChange(): boolean {
    return navigates.of(this).hashChange;
  }

  get signal(): AbortSignal {
    return navigates.of(this).signal;
  }

  get formData(): FormData | null {
    return navigates.of(this).formData;
  }

  get downloadRequest(): string | null {
    return navigates.of(this).downloadRequest;
  }

  get info(): unknown {
    return navigates.of(this).info;
  }

  get sourceElement(): Element | null {
    return navigates.of(this).sourceElement;
  }

  intercept(
    options: {
      focusReset?: FocusReset;
      handler?: () => unknown;
      precommitHandler?: (controller: NavigationPrecommitController) => unknown;
      scroll?: ScrollBehavior;
    } | null = {},
  ): void {
    const slot = navigates.of(this);
    const failure = eventFailure("intercept");
    const context = (member: string): string =>
      `${failure}Failed to read the '${member}' property from 'NavigationInterceptOptions': `;
    const given = (options ?? {}) as Partial<NonNullable<typeof options>>;
    const focusReset =
      given.focusReset === undefined
        ? null
        : enumValue<FocusReset>(
            given.focusReset,
            FOCUS_RESETS,
            context("focusReset"),
            "NavigationFocusReset",
          );
    const handler = asFunction(given.handler, context("handler"));
    const precommitHandler = asFunction(
      given.precommitHandler,
      context("precommitHandler"),
    );
    const scroll =
      given.scroll === undefined
        ? null
        : enumValue<ScrollBehavior>(
            given.scroll,
            SCROLLS,
            context("scroll"),
            "NavigationScrollBehavior",
          );
    const event = eventSlot(this);
    if (!event.isTrusted)
      throw new DOMException(
        `${failure}intercept() may only be called on a trusted event.`,
        "SecurityError",
      );
    if (!slot.canIntercept)
      throw new DOMException(
        `${failure}A navigation with URL '${slot.destination.url}' cannot be intercepted by in a window with origin '${session.current.url.origin}' and URL '${session.current.url.href}'.`,
        "SecurityError",
      );
    if (!event.isDispatching)
      throw new DOMException(
        `${failure}intercept() may only be called while the navigate event is being dispatched.`,
        "InvalidStateError",
      );
    if (event.isCanceled)
      throw new DOMException(
        `${failure}intercept() may not be called if the event has been canceled.`,
        "InvalidStateError",
      );
    if (handler != null) slot.handlers.push(() => handler());
    if (precommitHandler != null)
      slot.precommitHandlers.push((controller) => precommitHandler(controller));
    if (focusReset != null) slot.focusReset = focusReset;
    if (scroll != null) slot.scroll = scroll;
    slot.interception = "intercepted";
  }

  scroll(): void {
    const slot = navigates.of(this);
    const failure = eventFailure("scroll");
    if (!eventSlot(this).isTrusted)
      throw new DOMException(
        `${failure}scroll() may only be called on a trusted event.`,
        "SecurityError",
      );
    if (slot.interception === "none")
      throw new DOMException(
        `${failure}intercept() must be called before scroll()`,
        "InvalidStateError",
      );
    if (slot.interception === "intercepted")
      throw new DOMException(
        `${failure}scroll() may not be called before commit.`,
        "InvalidStateError",
      );
    if (slot.interception !== "committed")
      throw new DOMException(
        `${failure}scroll() already called`,
        "InvalidStateError",
      );
    slot.interception = "scrolled";
    processScroll(slot.navigationType);
  }

  get hasUAVisualTransition(): boolean {
    return navigates.of(this).hasUAVisualTransition;
  }
}

idl(NavigateEvent);

const precommits = slotted<{ event: NavigateEvent; tracker: Tracker | null }>();

function precommitFailure(method: string): string {
  return `Failed to execute '${method}' on 'NavigationPrecommitController': `;
}

export class NavigationPrecommitController {
  constructor(
    token?: symbol,
    event?: NavigateEvent,
    tracker: Tracker | null = null,
  ) {
    if (token !== INTERNAL || event == null)
      throw illegalConstructor("NavigationPrecommitController");
    precommits.slots.set(this, { event, tracker });
  }

  addHandler(handler: () => unknown): void {
    const { event } = precommits.slot(this);
    if (arguments.length === 0)
      throw missingArguments(
        "NavigationPrecommitController",
        1,
        0,
        "addHandler",
      );
    const failure = precommitFailure("addHandler");
    if (typeof handler !== "function")
      throw new TypeError(`${failure}parameter 1 is not of type 'Function'.`);
    const slot = navigates.of(event);
    if (slot.isCommitted)
      throw new DOMException(
        `${failure}navigation has already committed.`,
        "InvalidStateError",
      );
    slot.handlers.push(() => Reflect.apply(handler, undefined, []));
  }

  redirect(
    url: string | URL,
    options: { state?: unknown; info?: unknown } | null = {},
  ): void {
    const { event, tracker } = precommits.slot(this);
    if (arguments.length === 0)
      throw missingArguments("NavigationPrecommitController", 1, 0, "redirect");
    const failure = precommitFailure("redirect");
    const href = String(url);
    const given = (options ?? {}) as Partial<NonNullable<typeof options>>;
    const slot = navigates.of(event);
    if (slot.isCommitted)
      throw new DOMException(
        `${failure}navigation has already committed.`,
        "InvalidStateError",
      );
    if (slot.navigationType !== "push" && slot.navigationType !== "replace")
      throw new DOMException(
        `${failure}redirect() may only be used on push and replace navigations.`,
        "InvalidStateError",
      );
    const next = URL.parse(href, document.baseURI);
    if (next == null) throw invalidURL(failure, href);
    if (!canRewrite(next))
      throw new DOMException(
        `${failure}Cannot redirect to '${next.href}' in a document with origin '${session.current.url.origin}' and URL '${session.current.url.href}'.`,
        "SecurityError",
      );
    const destination = destinations.slot(slot.destination);
    if (given.state !== undefined)
      destination.state = serializeMessage(
        given.state,
        [],
        failure,
        null,
        "storage",
      ).bytes;
    if (given.info !== undefined) {
      slot.info = given.info;
      if (tracker != null) tracker.info = given.info;
    }
    destination.url = next;
  }
}

idl(NavigationPrecommitController);

type Ongoing = {
  event: NavigateEvent;
  tracker: Tracker | null;
  controller: AbortController;
  transition: NavigationTransition | null;
};

const api: {
  isLoadingInPlace: boolean;
  ongoing: Ongoing | null;
  transition: NavigationTransition | null;
  upcoming: Map<string, Tracker>;
  isFocusChanged: boolean;
  activation: NavigationActivation | null;
} = {
  isLoadingInPlace: false,
  ongoing: null,
  transition: null,
  upcoming: new Map(),
  isFocusChanged: false,
  activation: null,
};

function navigationFailure(method: string): string {
  return `Failed to execute '${method}' on 'Navigation': `;
}

function serializedState(state: unknown, method: string): Uint8Array | null {
  return state === undefined
    ? null
    : serializeMessage(state, [], navigationFailure(method), null, "storage")
        .bytes;
}

function frameLoadError(): DOMException {
  return new DOMException(
    "A frame's document can't be replaced through its navigation object",
    "NotSupportedError",
  );
}

const HISTORY_BEHAVIORS = new Set<unknown>(["auto", "push", "replace"]);

export class Navigation extends EventTarget {
  declare onnavigate: ((event: NavigateEvent) => void) | null;
  declare onnavigatesuccess: ((event: Event) => void) | null;
  declare onnavigateerror: ((event: ErrorEvent) => void) | null;
  declare oncurrententrychange:
    | ((event: NavigationCurrentEntryChangeEvent) => void)
    | null;

  constructor(token?: symbol) {
    super();
    if (token !== INTERNAL) throw illegalConstructor("Navigation");
  }

  get currentEntry(): NavigationHistoryEntry | null {
    const frame = frameSessions.get(this);
    if (frame == null) return objectOf(session.current);
    const entry = frame.entries[frame.index];
    return entry == null ? null : objectOf(entry, frame);
  }

  get transition(): NavigationTransition | null {
    return frameSessions.has(this) ? null : api.transition;
  }

  get activation(): NavigationActivation | null {
    const frame = frameSessions.get(this);
    return frame == null ? api.activation : frame.activation;
  }

  get canGoBack(): boolean {
    return (frameSessions.get(this) ?? session).index > 0;
  }

  get canGoForward(): boolean {
    const { index, entries } = frameSessions.get(this) ?? session;
    return index < entries.length - 1;
  }

  back(options: { info?: unknown } | null = {}): NavigationResult {
    const { index, entries } = frameSessions.get(this) ?? session;
    const entry = entries[index - 1];
    if (entry == null)
      return rejected(new DOMException("Cannot go back", "InvalidStateError"));
    return this.traverseTo(entry.key, options);
  }

  entries(): Array<NavigationHistoryEntry> {
    const owner = frameSessions.get(this) ?? session;
    return owner.entries.map((entry) => objectOf(entry, owner));
  }

  forward(options: { info?: unknown } | null = {}): NavigationResult {
    const { index, entries } = frameSessions.get(this) ?? session;
    const entry = entries[index + 1];
    if (entry == null)
      return rejected(
        new DOMException("Cannot go forward", "InvalidStateError"),
      );
    return this.traverseTo(entry.key, options);
  }

  navigate(
    url: string | URL,
    options: {
      history?: HistoryHandling;
      info?: unknown;
      state?: unknown;
    } | null = {},
  ): NavigationResult {
    if (arguments.length === 0)
      throw missingArguments("Navigation", 1, 0, "navigate");
    if (frameSessions.has(this)) return rejected(frameLoadError());
    const href = String(url);
    const given = (options ?? {}) as Partial<NonNullable<typeof options>>;
    const handling =
      given.history === undefined
        ? "auto"
        : enumValue<HistoryHandling>(
            given.history,
            HISTORY_BEHAVIORS,
            `${navigationFailure("navigate")}Failed to read the 'history' property from 'NavigationNavigateOptions': `,
            "NavigationHistoryBehavior",
          );
    const next = URL.parse(href, document.baseURI);
    if (next == null) return rejected(invalidURL("", href));
    if (next.protocol === "javascript:")
      return rejected(
        new DOMException(
          "The javascript: protocol is not supported",
          "NotSupportedError",
        ),
      );
    let state: Uint8Array | null;
    try {
      state = serializedState(given.state, "navigate");
    } catch (error) {
      return rejected(error);
    }
    const tracker = newTracker(given.info, state);
    navigateTo(next, { handling, tracker });
    return resultOf(tracker);
  }

  reload(
    options: { info?: unknown; state?: unknown } | null = {},
  ): NavigationResult {
    if (frameSessions.has(this)) return rejected(frameLoadError());
    const given = (options ?? {}) as Partial<NonNullable<typeof options>>;
    let state: Uint8Array | null;
    try {
      state = serializedState(given.state, "reload");
    } catch (error) {
      return rejected(error);
    }
    const tracker = newTracker(given.info, state);
    reloadNavigation(tracker);
    return resultOf(tracker);
  }

  traverseTo(
    key: string | number,
    options: { info?: unknown } | null = {},
  ): NavigationResult {
    if (arguments.length === 0)
      throw missingArguments("Navigation", 1, 0, "traverseTo");
    const frame = frameSessions.get(this);
    if (frame == null) return traverseToKey(String(key), options?.info);
    const current = frame.entries[frame.index];
    if (current?.key !== String(key))
      return rejected(new DOMException("Invalid key", "InvalidStateError"));
    const entry = objectOf(current, frame);
    const tracker = newTracker(options?.info, null, current.key);
    tracker.committed.resolve(entry);
    tracker.finished.resolve(entry);
    return resultOf(tracker);
  }

  updateCurrentEntry(options?: { state: unknown } | null): void {
    if (arguments.length === 0)
      throw missingArguments("Navigation", 1, 0, "updateCurrentEntry");
    const failure = navigationFailure("updateCurrentEntry");
    const given = (options ?? {}) as Partial<NonNullable<typeof options>>;
    if (given.state === undefined)
      throw new TypeError(
        `${failure}Failed to read the 'state' property from 'NavigationUpdateCurrentEntryOptions': Required member is undefined.`,
      );
    const bytes = serializeMessage(
      given.state,
      [],
      failure,
      null,
      "storage",
    ).bytes;
    const frame = frameSessions.get(this);
    if (frame == null) {
      const entry = session.current;
      entry.navigationState = bytes;
      session.save();
      fireCurrentEntryChange(null, objectOf(entry));
      return;
    }
    const entry = frame.entries[frame.index];
    if (entry == null)
      throw new DOMException(
        `${failure}updateCurrent() cannot be called when navigation.current is null.`,
        "InvalidStateError",
      );
    entry.navigationState = bytes;
    fire(
      this,
      new NavigationCurrentEntryChangeEvent("currententrychange", {
        navigationType: null,
        from: objectOf(entry, frame),
      }),
    );
  }
}

withEventHandlers(Navigation, [
  "navigate",
  "navigatesuccess",
  "navigateerror",
  "currententrychange",
]);
idl(Navigation);

export const navigation = new Navigation(INTERNAL);

export function frameNavigation(): {
  navigation: Navigation;
  commit: (url: string) => void;
} {
  const frame: FrameSession = {
    entries: [],
    index: 0,
    document: 0,
    activation: null,
  };
  const own = new Navigation(INTERNAL);
  frameSessions.set(own, frame);
  return {
    navigation: own,
    commit: (url) => {
      const previous = frame.entries[frame.index];
      frame.document += 1;
      const entry = session.fresh(new URL(url));
      entry.document = frame.document;
      frame.entries = [entry];
      frame.index = 0;
      frame.activation = new NavigationActivation(
        INTERNAL,
        "replace",
        previous == null ? null : objectOf(previous, frame),
        objectOf(entry, frame),
      );
    },
  };
}

function fire(target: EventTarget, event: Event): void {
  trust(event);
  dispatch(target, event);
}

function fireCurrentEntryChange(
  navigationType: NavigationType | null,
  from: NavigationHistoryEntry,
): void {
  fire(
    navigation,
    new NavigationCurrentEntryChangeEvent("currententrychange", {
      navigationType,
      from,
    }),
  );
}

function canRewrite(url: URL): boolean {
  const current = session.current.url;
  return url.protocol !== "javascript:" && url.origin === current.origin;
}

function errorEvent(error: unknown): ErrorEvent {
  const report = uncaughtEvent(error, session.current.url.href);
  return new ErrorEvent("navigateerror", {
    message: error instanceof DOMException ? "Uncaught " : report.message,
    filename: report.filename,
    lineno: report.lineno,
    colno: report.colno,
    error,
  });
}

function settleTransition(
  ongoing: Ongoing,
  settle: (deferred: Deferred) => void,
): void {
  const { transition } = ongoing;
  if (transition == null) return;
  settle(transitions.slot(transition).finished);
  if (api.transition === transition) api.transition = null;
}

function abortOngoing(): void {
  const ongoing = api.ongoing;
  if (ongoing == null) return;
  api.isFocusChanged = false;
  const slot = eventSlot(ongoing.event);
  if (slot.isDispatching && slot.cancelable) slot.isCanceled = true;
  const error = new DOMException("Navigation was aborted", "AbortError");
  ongoing.controller.abort(error);
  api.ongoing = null;
  fire(navigation, errorEvent(error));
  rejectTracker(ongoing, error);
  settleTransition(ongoing, (deferred) => {
    deferred.reject(error);
  });
  if (ongoing.transition != null && !navigates.of(ongoing.event).isCommitted)
    transitions.slot(ongoing.transition).committed.reject(error);
}

function rejectTracker(ongoing: Ongoing, error: unknown): void {
  const { tracker } = ongoing;
  if (tracker == null) return;
  if (!tracker.isCommitted) tracker.committed.reject(error);
  tracker.finished.reject(error);
}

function processScroll(type: NavigationType): void {
  if (type === "push" || type === "replace") {
    followFragment(session.current.url);
    return;
  }
  const scroll = session.current.scroll;
  if (scroll != null) html.scrollTo(scroll[0], scroll[1]);
}

function finishInterception(event: NavigateEvent, didFulfill: boolean): void {
  const slot = navigates.of(event);
  if (slot.interception === "none" || slot.interception === "finished") return;
  const wasScrolled = slot.interception === "scrolled";
  slot.interception = "finished";
  if (slot.focusReset !== "manual" && !api.isFocusChanged) {
    const target = autofocusDelegate(html);
    if (target == null) blurFocus();
    else focusTo(target);
  }
  if (didFulfill && !wasScrolled && slot.scroll !== "manual")
    processScroll(slot.navigationType);
}

function waitForAll(
  callbacks: Array<() => unknown>,
  onSuccess: () => void,
  onFailure: (reason: unknown) => void,
): void {
  const promises: Array<Promise<unknown>> = [];
  for (const callback of callbacks)
    try {
      promises.push(NativePromise.resolve(callback()));
    } catch (error) {
      promises.push(NativePromise.reject(error));
    }
  if (promises.length === 0) {
    microtask(onSuccess);
    return;
  }
  let remaining = promises.length;
  let hasFailed = false;
  for (const promise of promises)
    react(
      promise,
      () => {
        remaining -= 1;
        if (remaining === 0 && !hasFailed) onSuccess();
      },
      (reason) => {
        if (hasFailed) return;
        hasFailed = true;
        onFailure(reason);
      },
    );
}

function succeed(ongoing: Ongoing): void {
  if (api.ongoing !== ongoing) return;
  api.ongoing = null;
  finishInterception(ongoing.event, true);
  fire(navigation, new Event("navigatesuccess"));
  ongoing.tracker?.finished.resolve(objectOf(session.current));
  settleTransition(ongoing, (deferred) => {
    deferred.resolve(objectOf(session.current));
  });
}

function fail(ongoing: Ongoing, reason: unknown): void {
  if (api.ongoing !== ongoing) return;
  api.ongoing = null;
  finishInterception(ongoing.event, false);
  fire(navigation, errorEvent(reason));
  rejectTracker(ongoing, reason);
  if (ongoing.transition != null && !navigates.of(ongoing.event).isCommitted)
    transitions.slot(ongoing.transition).committed.reject(reason);
  settleTransition(ongoing, (deferred) => {
    deferred.reject(reason);
  });
}

function notifyCommitted(): void {
  const ongoing = api.ongoing;
  if (ongoing == null) return;
  const entry = objectOf(session.current);
  navigates.of(ongoing.event).isCommitted = true;
  if (ongoing.tracker != null && !ongoing.tracker.isCommitted) {
    ongoing.tracker.isCommitted = true;
    ongoing.tracker.committed.resolve(entry);
  }
  if (ongoing.transition != null)
    transitions.slot(ongoing.transition).committed.resolve(entry);
}

function updateEntries(
  type: NavigationType,
  from: NavigationHistoryEntry,
  disposed: Array<Entry>,
): void {
  notifyCommitted();
  fireCurrentEntryChange(type, from);
  for (const entry of disposed) {
    const object = entryObjects.get(entry);
    if (object != null) fire(object, new Event("dispose"));
  }
}

type NavigateParams = {
  type: NavigationType;
  destination: Destination;
  tracker: Tracker | null;
  canIntercept: boolean;
  cancelable: boolean;
  hashChange: boolean;
  userInitiated: boolean;
  sourceElement: Element | null;
  formData: FormData | null;
  downloadRequest: string | null;
  intercepted: (isDeferred: boolean) => void;
  natural: ((isDeferred: boolean) => void) | null;
  crossDocument: (() => void) | null;
  isStaying?: boolean;
};

function runNavigation(params: NavigateParams): void {
  abortOngoing();
  api.isFocusChanged = false;
  const tracker =
    params.tracker ??
    (params.destination.entry == null
      ? null
      : (api.upcoming.get(params.destination.entry.key) ?? null));
  if (params.destination.entry != null)
    api.upcoming.delete(params.destination.entry.key);
  const controller = new AbortController();
  const destination = new NavigationDestination(INTERNAL, params.destination);
  const event = new NavigateEvent("navigate", {
    navigationType: params.type,
    destination,
    canIntercept: params.canIntercept,
    userInitiated: params.userInitiated,
    hashChange: params.hashChange,
    signal: controller.signal,
    formData: params.formData,
    downloadRequest: params.downloadRequest,
    info: tracker?.info,
    sourceElement: params.sourceElement,
    cancelable: params.cancelable,
  });
  const ongoing: Ongoing = { event, tracker, controller, transition: null };
  api.ongoing = ongoing;
  fire(navigation, event);
  if (api.ongoing !== ongoing) return;
  if (event.defaultPrevented) {
    abortOngoing();
    return;
  }
  const slot = navigates.of(event);
  const isIntercepted = slot.interception !== "none";
  if (!isIntercepted && params.crossDocument != null) {
    params.crossDocument();
    if (params.isStaying === true && api.ongoing === ongoing)
      api.ongoing = null;
    return;
  }
  if (isIntercepted) {
    ongoing.transition = new NavigationTransition(
      INTERNAL,
      params.type,
      objectOf(session.current),
      destination,
    );
    api.transition = ongoing.transition;
  }
  const commit = isIntercepted ? params.intercepted : params.natural;
  const finish = (isDeferred: boolean): void => {
    if (api.ongoing !== ongoing) return;
    commit?.(isDeferred);
    if (api.ongoing !== ongoing) return;
    if (slot.interception === "intercepted") slot.interception = "committed";
    waitForAll(
      slot.handlers,
      () => {
        succeed(ongoing);
      },
      (reason) => {
        fail(ongoing, reason);
      },
    );
  };
  if (slot.precommitHandlers.length > 0) {
    const precommit = new NavigationPrecommitController(
      INTERNAL,
      event,
      tracker,
    );
    waitForAll(
      slot.precommitHandlers.map((handler) => () => handler(precommit)),
      () => {
        finish(true);
      },
      (reason) => {
        fail(ongoing, reason);
      },
    );
    return;
  }
  if (params.type === "traverse")
    microtask(() => {
      finish(false);
    });
  else finish(false);
}

function queueHashChange(oldURL: URL, newURL: URL): void {
  setTimeout(() => {
    fireOnWindow(
      new HashChangeEvent("hashchange", {
        oldURL: oldURL.href,
        newURL: newURL.href,
      }),
    );
  }, 0);
}

function commitUpdate(
  url: URL,
  type: "push" | "replace",
  state: unknown,
  navigationState: Uint8Array | null,
): void {
  const previous = session.current;
  const from = objectOf(previous);
  previous.scroll = scrollOf();
  if (url.href !== previous.url.href) urlChanged(url.href, type);
  const entry: Entry = {
    ...session.fresh(url, type === "replace" ? previous.key : newKey()),
    state,
    navigationState,
    scrollRestoration: previous.scrollRestoration,
  };
  const disposed = session.put(entry, type === "replace");
  updateEntries(type, from, disposed);
}

function loadInPlace(url: URL, type: "push" | "replace", state: unknown): void {
  const previous = session.current;
  previous.scroll = scrollOf();
  if (url.href !== previous.url.href) urlChanged(url.href, type);
  const entry: Entry = {
    ...session.fresh(url, type === "replace" ? previous.key : newKey()),
    state,
    scrollRestoration: previous.scrollRestoration,
  };
  session.put(entry, type === "replace");
  if (type === "replace") return;
  session.activation = { type, from: previous };
  api.activation = new NavigationActivation(
    INTERNAL,
    type,
    objectOf(previous),
    objectOf(entry),
  );
}

function commitFragment(
  url: URL,
  type: "push" | "replace",
  navigationState: Uint8Array | null,
): void {
  const previous = session.current.url;
  commitUpdate(url, type, null, navigationState);
  followFragment(url);
  fireOnWindow(new PopStateEvent("popstate", { state: null }));
  if (url.hash !== previous.hash) queueHashChange(previous, url);
}

function commitReload(navigationState: Uint8Array | null): void {
  const entry = session.current;
  if (navigationState != null) entry.navigationState = navigationState;
  entry.state = null;
  session.save();
  updateEntries("reload", objectOf(entry), []);
}

function commitTraverse(target: Entry, isDeferred: boolean): void {
  const index = session.entries.indexOf(target);
  if (index === -1) return;
  const previous = session.current;
  const from = objectOf(previous);
  previous.scroll = scrollOf();
  session.index = index;
  session.save();
  if (previous.url.href !== target.url.href)
    urlChanged(target.url.href, "traverse");
  updateEntries("traverse", from, []);
  const finish = (): void => {
    fireOnWindow(new PopStateEvent("popstate", { state: target.state }));
    if (
      withoutHash(previous.url) === withoutHash(target.url) &&
      previous.url.hash !== target.url.hash
    )
      queueHashChange(previous.url, target.url);
  };
  if (isDeferred) finish();
  else setTimeout(finish, 0);
}

function beforeUnload(): void {
  fireOnWindow(new Event("beforeunload", { cancelable: true }));
}

function leave(
  url: URL,
  type: NavigationType,
  commit: () => void,
  isUnloadFired = false,
): void {
  if (!isUnloadFired) beforeUnload();
  session.current.formState = saveFormState();
  session.pending = { type, from: savedEntry(session.current) };
  commit();
  session.save();
  session.pending = null;
  fireOnWindow(new PageTransitionEvent("pagehide", { persisted: false }));
  connected().reload?.(url.href);
}

function leaveTo(url: URL, type: "push" | "replace"): void {
  leave(url, type, () => {
    session.put(
      {
        ...session.fresh(
          url,
          type === "replace" ? session.current.key : undefined,
        ),
        document: 0,
      },
      type === "replace",
    );
  });
}

function reloadNavigation(tracker: Tracker | null): void {
  const current = session.current;
  runNavigation({
    type: "reload",
    destination: {
      url: current.url,
      entry: null,
      state: tracker?.state ?? current.navigationState,
      sameDocument: false,
    },
    tracker,
    canIntercept: true,
    cancelable: true,
    hashChange: false,
    userInitiated: false,
    sourceElement: null,
    formData: null,
    downloadRequest: null,
    intercepted: () => {
      commitReload(tracker?.state ?? null);
    },
    natural: null,
    crossDocument: () => {
      leave(session.current.url, "reload", () => {});
    },
  });
}

type NavigateOptions = {
  handling: HistoryHandling;
  tracker?: Tracker | null;
  link?: LinkNavigation | undefined;
};

function navigateTo(url: URL, options: NavigateOptions): void {
  const current = session.current.url;
  const { link } = options;
  const tracker = options.tracker ?? null;
  const type =
    options.handling === "auto"
      ? url.href === current.href
        ? "replace"
        : "push"
      : options.handling;
  const isFragment =
    link?.formData == null &&
    link?.downloadRequest == null &&
    withoutHash(url) === withoutHash(current) &&
    url.href.includes("#");
  const isSameOrigin = url.origin === current.origin;
  const destination: Destination = {
    url,
    entry: null,
    state: tracker?.state ?? null,
    sameDocument: isFragment,
  };
  const instead = link?.instead;
  runNavigation({
    type,
    destination,
    tracker,
    canIntercept: canRewrite(url),
    cancelable: true,
    hashChange: isFragment && url.hash !== current.hash,
    userInitiated: link?.isUser ?? false,
    sourceElement: (link?.source ?? null) as Element | null,
    formData: link?.formData ?? null,
    downloadRequest: link?.downloadRequest ?? null,
    intercepted: () => {
      commitUpdate(destination.url, type, null, destination.state);
    },
    natural: isFragment
      ? () => {
          commitFragment(url, type, destination.state);
        }
      : null,
    crossDocument: isFragment
      ? null
      : instead != null
        ? () => {
            const loading = instead((href) => {
              leaveTo(new URL(href, current), type);
            });
            if (loading == null) return;
            api.isLoadingInPlace = true;
            const done = (): void => {
              api.isLoadingInPlace = false;
            };
            react(NativePromise.resolve(loading.done), done, done);
          }
        : isSameOrigin
          ? () => {
              leaveTo(url, type);
            }
          : () => {
              connected().openURL?.(url.href);
            },
    isStaying: instead != null || !isSameOrigin,
  });
}

function traverse(index: number, isUser: boolean): void {
  const target = session.entries[index];
  if (target == null || index === session.index) return;
  if (api.ongoing != null) {
    abortOngoing();
    microtask(() => {
      traverse(index, isUser);
    });
    return;
  }
  const destination: Destination = {
    url: target.url,
    entry: target,
    state: target.navigationState,
    sameDocument: target.document === session.document,
  };
  const base = {
    type: "traverse" as const,
    destination,
    tracker: null,
    hashChange:
      withoutHash(target.url) === withoutHash(session.current.url) &&
      target.url.hash !== session.current.url.hash,
    userInitiated: isUser,
    sourceElement: null,
    formData: null,
    downloadRequest: null,
  };
  if (!destination.sameDocument) {
    beforeUnload();
    runNavigation({
      ...base,
      canIntercept: false,
      cancelable: false,
      intercepted: () => {},
      natural: null,
      crossDocument: () => {
        leave(
          target.url,
          "traverse",
          () => {
            session.index = index;
          },
          true,
        );
      },
    });
    return;
  }
  const commit = (isDeferred: boolean): void => {
    commitTraverse(target, isDeferred);
  };
  runNavigation({
    ...base,
    canIntercept: true,
    cancelable: true,
    intercepted: commit,
    natural: commit,
    crossDocument: null,
  });
}

function traverseBy(delta: number, isUser = false): void {
  setTimeout(() => {
    traverse(session.index + delta, isUser);
  }, 0);
}

function traverseToKey(key: string, info: unknown): NavigationResult {
  const current = session.current;
  if (key === current.key) {
    const entry = objectOf(current);
    const tracker = newTracker(info, null, key);
    tracker.committed.resolve(entry);
    tracker.finished.resolve(entry);
    return resultOf(tracker);
  }
  if (session.entries.every((entry) => entry.key !== key))
    return rejected(new DOMException("Invalid key", "InvalidStateError"));
  const existing = api.upcoming.get(key);
  if (existing != null) return resultOf(existing);
  const tracker = newTracker(info, null, key);
  api.upcoming.set(key, tracker);
  setTimeout(() => {
    const index = session.entries.findIndex((entry) => entry.key === key);
    if (index === -1 || index === session.index) {
      api.upcoming.delete(key);
      return;
    }
    traverse(index, false);
  }, 0);
  return resultOf(tracker);
}

const histories = slotted<SessionHistory>();

function addEntry(
  state: unknown,
  url: string | URL | null | undefined,
  isReplace: boolean,
): void {
  const prefix = `Failed to execute '${isReplace ? "replaceState" : "pushState"}' on 'History': `;
  const { bytes } = serializeMessage(state, [], prefix, null, "storage");
  const current = session.current.url;
  const next = url == null ? current : URL.parse(String(url), current);
  if (next?.origin !== current.origin)
    throw new DOMException(
      `${prefix}A history state object with URL '${next?.href ?? String(url)}' cannot be created in a document with origin '${current.origin}' and URL '${current.href}'.`,
      "SecurityError",
    );
  const classic = deserialize(bytes, []);
  const type = isReplace ? "replace" : "push";
  if (api.isLoadingInPlace) {
    loadInPlace(next, type, classic);
    return;
  }
  const destination: Destination = {
    url: next,
    entry: null,
    state: null,
    sameDocument: true,
  };
  const commit = (): void => {
    commitUpdate(destination.url, type, classic, null);
  };
  runNavigation({
    type,
    destination,
    tracker: null,
    canIntercept: true,
    cancelable: true,
    hashChange: false,
    userInitiated: false,
    sourceElement: null,
    formData: null,
    downloadRequest: null,
    intercepted: commit,
    natural: commit,
    crossDocument: null,
  });
}

export class History {
  constructor(token?: symbol) {
    if (token !== INTERNAL) throw illegalConstructor("History");
    histories.slots.set(this, session);
  }

  get length(): number {
    return histories.slot(this).length;
  }

  get scrollRestoration(): ScrollRestoration {
    return histories.slot(this).current.scrollRestoration;
  }

  set scrollRestoration(value: string) {
    histories.slot(this);
    if (value !== "auto" && value !== "manual") return;
    session.current.scrollRestoration = value;
    session.save();
  }

  get state(): unknown {
    return histories.slot(this).current.state;
  }

  back(): void {
    histories.slot(this);
    traverseBy(-1);
  }

  forward(): void {
    histories.slot(this);
    traverseBy(1);
  }

  go(delta = 0): void {
    histories.slot(this);
    const steps = Math.trunc(Number(delta)) || 0;
    if (steps === 0) reloadNavigation(null);
    else traverseBy(steps);
  }

  pushState(state: unknown, unused: string, url?: string | URL | null): void {
    histories.slot(this);
    addEntry(state, url, false);
    void unused;
  }

  replaceState(
    state: unknown,
    unused: string,
    url?: string | URL | null,
  ): void {
    histories.slot(this);
    addEntry(state, url, true);
    void unused;
  }
}

idl(History);

export const history = new History(INTERNAL);

function assign(href: string, handling: HistoryHandling): void {
  navigateTo(new URL(href, session.current.url), { handling });
}

function editURL(edit: (url: URL) => void): void {
  const next = new URL(session.current.url);
  edit(next);
  assign(next.href, "auto");
}

const LOCATION_MEMBERS: PropertyDescriptorMap =
  Object.getOwnPropertyDescriptors({
    get ancestorOrigins(): Array<string> {
      return [];
    },
    get href(): string {
      return session.current.url.href;
    },
    set href(value: string) {
      assign(value, "auto");
    },
    get origin(): string {
      return session.current.url.origin;
    },
    get protocol(): string {
      return session.current.url.protocol;
    },
    set protocol(value: string) {
      editURL((url) => {
        url.protocol = value;
      });
    },
    get host(): string {
      return session.current.url.host;
    },
    set host(value: string) {
      editURL((url) => {
        url.host = value;
      });
    },
    get hostname(): string {
      return session.current.url.hostname;
    },
    set hostname(value: string) {
      editURL((url) => {
        url.hostname = value;
      });
    },
    get port(): string {
      return session.current.url.port;
    },
    set port(value: string) {
      editURL((url) => {
        url.port = value;
      });
    },
    get pathname(): string {
      return session.current.url.pathname;
    },
    set pathname(value: string) {
      editURL((url) => {
        url.pathname = value;
      });
    },
    get search(): string {
      return session.current.url.search;
    },
    set search(value: string) {
      editURL((url) => {
        url.search = value;
      });
    },
    get hash(): string {
      return session.current.url.hash;
    },
    set hash(value: string) {
      const next = new URL(session.current.url);
      next.hash = value;
      if (next.hash === session.current.url.hash) return;
      assign(next.href, "auto");
    },
    assign(url: string | URL): void {
      assign(String(url), "auto");
    },
    reload(): void {
      reloadNavigation(null);
    },
    replace(url: string | URL): void {
      assign(String(url), "replace");
    },
    toString(): string {
      return session.current.url.href;
    },
  });

for (const descriptor of Object.values(LOCATION_MEMBERS)) {
  descriptor.configurable = false;
  if ("value" in descriptor) descriptor.writable = false;
}

export class Location {
  constructor(token?: symbol) {
    if (token !== INTERNAL) throw illegalConstructor("Location");
    Object.defineProperties(this, {
      valueOf: { value: Reflect.get(Object.prototype, "valueOf") as unknown },
      ...LOCATION_MEMBERS,
      [Symbol.toPrimitive]: { value: undefined },
    });
  }
}

idl(Location);

export const location = new Location(INTERNAL) as Location & {
  href: string;
  origin: string;
};

export function hasHistoryEntry(delta: number): boolean {
  return session.entries[session.index + delta] != null;
}

export function didNavigateBack(): boolean {
  if (session.index === 0) return false;
  traverseBy(-1, true);
  return true;
}

export function installNavigation(): void {
  session.load(initialURL());
  const { type } = session.activation;
  navigationTiming.type =
    type === "traverse"
      ? "back_forward"
      : type === "reload"
        ? "reload"
        : "navigate";
  api.activation = new NavigationActivation(
    INTERNAL,
    session.activation.type,
    session.activation.from == null ? null : objectOf(session.activation.from),
    objectOf(session.current),
  );
  navigationHooks.navigate = (href, link) => {
    const url = new URL(href, session.current.url);
    if (url.protocol === "javascript:") runJavaScriptURL(url, link.source);
    else navigateTo(url, { handling: "auto", link });
  };
  navigationHooks.focusChanged = () => {
    if (api.ongoing != null) api.isFocusChanged = true;
  };
}

function runJavaScriptURL(url: URL, source: SNElement): void {
  const owner = ownerOf(source);
  if (owner !== document) return;
  const isAllowed = isAllowedInline(
    policiesOf(owner),
    "script-src-elem",
    url.href,
    { isNavigation: true },
  );
  if (!isAllowed) return;
  let code: string;
  try {
    code = decodeURIComponent(url.href.slice("javascript:".length));
  } catch {
    code = url.href.slice("javascript:".length);
  }
  setTimeout(() => {
    runClassicScript(code, document.URL);
  }, 0);
}

export const navigationGlobals = {
  Navigation,
  NavigateEvent,
  NavigationActivation,
  NavigationCurrentEntryChangeEvent,
  NavigationDestination,
  NavigationHistoryEntry,
  NavigationPrecommitController,
  NavigationTransition,
};
