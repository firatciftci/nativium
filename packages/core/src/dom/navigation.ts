import type { Host } from "#host";
import type { LinkNavigation, SNDocument, SNElement } from "#renderer";
import type { DOMStringList } from "#web/dom-string-list";
import type { FormData } from "#web/form-data";
import type { Answer, Source } from "#web/load";
import { afterEntry } from "#dev/state";
import {
  autofocusDelegate,
  blurFocus,
  document,
  documentURL,
  focusTo,
  frameHostOf,
  indicatedElement,
  nativeHost,
  navigationHooks,
  ownerOf,
  scheduleFlush,
  scrollToFragment,
  setDocumentURL,
  setFragmentTarget,
  slots,
} from "#renderer";
import { leaveApp } from "#web/auth";
import { held } from "#web/callback-realms";
import { runClassicScript } from "#web/classic-script";
import { deserialize, serialize, serializeMessage } from "#web/clone";
import { deliverCrashReports, rememberCrashURL } from "#web/crash-reporting";
import { isAllowedInline } from "#web/csp";
import { whileUnloading } from "#web/dialogs";
import { domStringList } from "#web/dom-string-list";
import {
  AbortController,
  AbortSignal,
  beforeUnloadEvent,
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
  userActivation,
  withEventHandlers,
} from "#web/events";
import { idl, slotted } from "#web/idl";
import { fromCodeUnits } from "#web/keys";
import {
  answers,
  ask,
  canStartAtOnce,
  elsewhere,
  engine,
  placeOf,
} from "#web/load";
import { navigationTiming } from "#web/performance";
import { beforeActivation, isPrerendering } from "#web/prerender";
import { urlChanged } from "#web/rendering";
import Storage from "#web/storage.native";
import type { SavedFormState } from "./form-state.ts";
import { callingDocuments, owningDocuments } from "./callers.ts";
import { policiesOf, sourceOf } from "./csp.ts";
import { wasDiscarded } from "./discarded.ts";
import { restoreFormState, saveFormState } from "./form-state.ts";
import { unheldFrame } from "./frame-hold.ts";
import {
  currentRealm,
  documentRealms,
  Doubted,
  incumbentGlobal,
  isIncumbentDoubted,
  realmDocument,
  registration,
} from "./realms.ts";
import { canNavigateTop, sandboxOf, sandboxWithin } from "./sandbox.ts";
import { startPolicies } from "./server-policies.ts";
import {
  dropPrefetched,
  dropPrerendered,
  prerenderedAt,
} from "./speculation.ts";
import {
  carryTransition,
  holdIncoming,
  incomingTransition,
  outgoingTransition,
  PageRevealEvent,
  PageSwapEvent,
  revealTransition,
} from "./view-transitions.ts";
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
  source?: string | undefined;
  referrer?: string | undefined;
  initiator?: Source | undefined;
  isServed?: boolean | undefined;
};
type SavedEntry = Omit<
  Entry,
  "url" | "navigationState" | "key" | "id" | "initiator"
> & {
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
  steps?: Array<number>;
  step?: number;
};

export type NavigableHost = {
  document: () => SNDocument;
  fire: (event: Event) => void;
  leave: (
    url: URL,
    initiator: Source | null,
    commit: (url: URL) => void,
    unload: "fired" | "now" | "later",
    source: string | null,
    body: BodyInit | null,
  ) => void;
  isPopupFor: (source: SNDocument) => boolean;
  isInitial: () => boolean;
  isLoaded: () => boolean;
};

type Step = { top: Entry; frames: Map<SessionHistory, Entry> };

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
  const url = new URL(host?.url ?? host?.baseURL ?? "about:blank");
  url.username = "";
  url.password = "";
  return url;
}

function withoutHash(url: URL): string {
  return url.href.split("#", 1)[0] ?? url.href;
}

function incumbentDocument(): SNDocument | null {
  const global = incumbentGlobal();
  return global === globalThis ? document : realmDocument(global);
}

function isWithin(owner: SNDocument, ancestor: SNDocument): boolean {
  let current: SNDocument | null = owner;
  while (current != null && current !== ancestor) {
    const host = frameHostOf(current);
    current = host == null ? null : ownerOf(host);
  }
  return current != null;
}

export function canReach(owner: SNDocument, source: SNDocument): boolean {
  return sandboxOf(source) == null || isWithin(owner, source);
}

function canNavigate(
  target: SessionHistory,
  source: SNDocument | null,
): boolean {
  const sandbox = source == null ? null : sandboxOf(source);
  if (source == null || sandbox == null) return true;
  if (target.isTop) return canNavigateTop(sandbox, userActivation.isActive);
  return (
    canReach(target.host.document(), source) || target.host.isPopupFor(source)
  );
}

function rootOf(owner: SessionHistory): SNElement | null {
  return owner.host.document().documentElement;
}

function fragmentOf(
  owner: SessionHistory,
  url: URL,
): [id: string, target: SNElement | null] {
  const id = decodeURIComponent(url.hash.slice(1));
  const root = rootOf(owner);
  return [id, id === "" || root == null ? null : indicatedElement(root, id)];
}

function followFragment(owner: SessionHistory, url: URL): void {
  const [id, target] = fragmentOf(owner, url);
  scrollToFragment(target, id === "" || id === "top", rootOf(owner));
}

function scrollOf(owner: SessionHistory): [number, number] {
  const root = rootOf(owner);
  return root == null ? [0, 0] : [root.scrollLeft, root.scrollTop];
}

function savedEntry({ initiator: _, ...entry }: Entry): SavedEntry {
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

const joint: { steps: Array<Step>; step: number } = { steps: [], step: 0 };
const frameSessions = new WeakMap<SNDocument, SessionHistory>();
const openFrames = new Set<SessionHistory>();

function combinedSource(owners: Iterable<SNDocument>): Source | null {
  const sources = Array.from(owners, (owner) => sourceOf(owner));
  const [first, ...others] = sources;
  if (first == null) return null;
  if (sources.some(({ policies }) => policies == null))
    return { ...first, policies: null };
  const policies = [...(first.policies ?? [])];
  let { sandbox } = first;
  for (const { sandbox: flags } of others)
    if (flags != null) sandbox = sandboxWithin(sandbox, [...flags].join(" "));
  const added = others.flatMap((other) => other.policies ?? []);
  for (const policy of added) {
    const isKnown = policies.some(
      ({ text, disposition }) =>
        text === policy.text && disposition === policy.disposition,
    );
    if (!isKnown) policies.push(policy);
  }
  return { ...first, policies, sandbox };
}

function framedDocuments(): Array<SNDocument> {
  return Array.from(openFrames, ({ host }) => host.document());
}

function currentCallers(
  incumbent: SNDocument,
): ReturnType<typeof callingDocuments> {
  if (openFrames.size === 0) return { nearest: [incumbent], isCertain: true };
  return callingDocuments(
    framedDocuments(),
    isIncumbentDoubted() ? null : incumbent,
  );
}

registration.realmOf = (callback) => {
  if (openFrames.size === 0 && currentRealm() == null) return null;
  const incumbent = incumbentDocument();
  const framed = new Set(framedDocuments());
  if (incumbent != null && incumbent !== document) framed.add(incumbent);
  const owners = owningDocuments(callback, [...framed]);
  if (owners !== "engine") {
    const [owner] = owners?.length === 1 ? owners : [];
    if (owner == null) return new Doubted(incumbentGlobal());
    return documentRealms.get(owner) ?? null;
  }
  if (incumbent == null) return new Doubted(null);
  const { nearest, isCertain } = currentCallers(incumbent);
  const [caller = incumbent] = nearest?.length === 1 ? nearest : [];
  const global = documentRealms.get(caller) ?? globalThis;
  return isCertain && nearest?.length === 1 ? global : new Doubted(global);
};

export function navigatingSource(
  url: URL,
  action: string,
  isAllowed: (source: SNDocument) => boolean,
): Source | null {
  const incumbent = incumbentDocument();
  if (incumbent == null) return null;
  const { nearest, isCertain } = currentCallers(incumbent);
  const callers = isCertain ? nearest : null;
  const askers =
    nearest == null || nearest.includes(incumbent) ? [incumbent] : nearest;
  if (askers.some((asker) => isAllowed(asker)))
    return combinedSource(
      new Set(callers ?? [incumbent, document, ...framedDocuments()]),
    );
  throw new DOMException(
    `Failed to ${action}: The current window does not have permission to navigate the target frame to '${url.href}'.`,
    "SecurityError",
  );
}

function sessionsInSteps(): Set<SessionHistory> {
  const found = new Set<SessionHistory>();
  for (const step of joint.steps)
    for (const owner of step.frames.keys()) found.add(owner);
  return found;
}

function prune(owner: SessionHistory): Array<Entry> {
  joint.steps.splice(joint.step + 1);
  const used = new Set<Entry>();
  for (const step of joint.steps) {
    used.add(step.top);
    for (const entry of step.frames.values()) used.add(entry);
  }
  let disposed: Array<Entry> = [];
  const owners = new Set([topSession(), owner, ...sessionsInSteps()]);
  for (const each of owners) {
    const current = each.entries[each.index];
    const removed = each.entries.filter(
      (entry) => entry !== current && !used.has(entry),
    );
    if (removed.length === 0) continue;
    each.entries = each.entries.filter((entry) => !removed.includes(entry));
    each.index = current == null ? 0 : each.entries.indexOf(current);
    if (each === owner) disposed = removed;
  }
  return disposed;
}

function withEntry(step: Step, owner: SessionHistory, entry: Entry): Step {
  const frames = new Map(step.frames);
  if (owner.isTop) return { top: entry, frames };
  frames.set(owner, entry);
  return { top: step.top, frames };
}

function replaceInSteps(owner: SessionHistory, from: Entry, to: Entry): void {
  for (const step of joint.steps)
    if (owner.isTop) {
      if (step.top === from) step.top = to;
    } else if (step.frames.get(owner) === from) step.frames.set(owner, to);
}

function stepOf(owner: SessionHistory, entry: Entry): number {
  let found = -1;
  for (const [index, step] of joint.steps.entries()) {
    const held = owner.isTop ? step.top : step.frames.get(owner);
    if (
      held === entry &&
      (found === -1 ||
        Math.abs(index - joint.step) < Math.abs(found - joint.step))
    )
      found = index;
  }
  return found;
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
  wentBack: string | null = null;
  isPrivate = false;
  hasLeft = false;
  isClosed = false;
  view: View;
  readonly host: NavigableHost;
  readonly isTop: boolean;

  constructor(host: NavigableHost, isTop: boolean) {
    this.host = host;
    this.isTop = isTop;
    this.view = newView(this);
  }

  get current(): Entry {
    let entry = this.entries[this.index];
    if (entry != null) return entry;
    if (!this.isTop) {
      const owner = this.host.document();
      return {
        ...this.fresh(new URL(documentURL(owner))),
        initiator: sourceOf(owner),
      };
    }
    entry = this.fresh(initialURL());
    this.entries[this.index] = entry;
    if (joint.steps.length === 0)
      joint.steps = [{ top: entry, frames: new Map() }];
    return entry;
  }

  get length(): number {
    return Math.max(joint.steps.length, 1);
  }

  materialize(): void {
    this.entries[this.index] ??= this.current;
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
    if (!this.isTop && joint.steps.length === 0) topSession().materialize();
    const previous = this.entries[this.index];
    if (isReplace || joint.steps.length === 0) {
      this.entries[this.index] = entry;
      if (previous != null) replaceInSteps(this, previous, entry);
      else if (joint.steps.length === 0)
        joint.steps = [{ top: entry, frames: new Map() }];
      else {
        const step = joint.steps[joint.step];
        if (step != null)
          joint.steps[joint.step] = withEntry(step, this, entry);
      }
      this.save();
      return previous == null ? [] : [previous];
    }
    const disposed = prune(this);
    this.entries.push(entry);
    this.index = this.entries.length - 1;
    const base = joint.steps[joint.step] ?? {
      top: topSession().current,
      frames: new Map(),
    };
    joint.steps.push(withEntry(base, this, entry));
    joint.step = joint.steps.length - 1;
    this.save();
    return disposed;
  }

  go(entry: Entry, step: number): void {
    const index = this.entries.indexOf(entry);
    if (index !== -1) this.index = index;
    if (step !== -1) joint.step = step;
    this.save();
  }

  load(url: URL): void {
    this.hasLeft = false;
    this.document = 1;
    this.entries = [];
    this.index = 0;
    joint.steps = [];
    joint.step = 0;
    const history =
      Storage.supported && !this.isPrivate
        ? Storage.session(SESSION_HISTORY).history
        : undefined;
    if (history != null) {
      const saved = deserialize(
        Uint8Array.from(atob(history), (unit) => unit.codePointAt(0) ?? 0),
      ) as Saved;
      this.document = saved.document + 1;
      this.entries = saved.entries.map((entry) => restoredEntry(entry));
      this.index = saved.index;
      const steps = saved.steps ?? this.entries.map((_, index) => index);
      for (const index of steps) {
        const top = this.entries[index];
        if (top != null) joint.steps.push({ top, frames: new Map() });
      }
      joint.step = saved.step ?? this.index;
      const previous = this.entries[this.index];
      const isRestored = previous?.url.origin === url.origin && wasDiscarded();
      if (isRestored || previous?.url.href === url.href) {
        this.resume(saved, previous, isRestored);
        return;
      }
      this.activation = { type: "push", from: previous ?? null };
    }
    this.put(this.fresh(url), this.entries.length === 0);
  }

  resume(saved: Saved, previous: Entry, isRestored: boolean): void {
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
    if (isRestored || activation.type === "traverse")
      restoreFormState(previous.formState);
    this.save();
  }

  save(): void {
    scheduleFlush();
    if (!this.isTop || this.isPrivate || this.hasLeft) return;
    rememberCrashURL(this.current.url.href);
    const saved: Saved = {
      entries: this.entries.map((entry) => savedEntry(entry)),
      index: this.index,
      document: this.document,
      activation: this.pending,
      steps: joint.steps.map((step) => this.entries.indexOf(step.top)),
      step: joint.step,
    };
    if (Storage.supported)
      Storage.setSession(
        SESSION_HISTORY,
        "history",
        btoa(fromCodeUnits(serialize(saved))),
      );
  }
}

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

type View = {
  owner: SessionHistory;
  navigation: Navigation;
  history: History;
  location: Location;
  isLoadingInPlace: boolean;
  ongoing: Ongoing | null;
  transition: NavigationTransition | null;
  upcoming: Map<string, Tracker>;
  isFocusChanged: boolean;
  activation: NavigationActivation | null;
  objects: WeakMap<Entry, NavigationHistoryEntry>;
  retired: URL | null;
};

const entrySlots = slotted<{ entry: Entry; owner: SessionHistory }>();
const views = slotted<View>();

function newView(owner: SessionHistory): View {
  const view: View = {
    owner,
    navigation: new Navigation(INTERNAL),
    history: new History(INTERNAL),
    location: new Location(INTERNAL),
    isLoadingInPlace: false,
    ongoing: null,
    transition: null,
    upcoming: new Map(),
    isFocusChanged: false,
    activation: null,
    objects: new WeakMap(),
    retired: null,
  };
  views.slots.set(view.navigation, view);
  views.slots.set(view.history, view);
  views.slots.set(view.location, view);
  return view;
}

function isActive(view: View): boolean {
  return view.owner.view === view && !view.owner.isClosed;
}

function objectOf(
  entry: Entry,
  view: View = topSession().view,
): NavigationHistoryEntry {
  let object = view.objects.get(entry);
  if (object == null) {
    object = new NavigationHistoryEntry(INTERNAL, entry);
    entrySlots.slot(object).owner = view.owner;
    view.objects.set(entry, object);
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
    entrySlots.slots.set(this, { entry, owner: topSession() });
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
  owner: SessionHistory;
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
    const { entry, owner } = destinations.slot(this);
    return entry == null ? -1 : owner.entries.indexOf(entry);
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
  navigable: SessionHistory | null;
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
      navigable: null,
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
    const current = (slot.navigable ?? topSession()).current.url;
    if (!slot.canIntercept)
      throw new DOMException(
        `${failure}A navigation with URL '${slot.destination.url}' cannot be intercepted by in a window with origin '${current.origin}' and URL '${current.href}'.`,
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
    if (handler != null) slot.handlers.push(held(handler));
    if (precommitHandler != null)
      slot.precommitHandlers.push(held(precommitHandler));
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
    processScroll(slot.navigable ?? topSession(), slot.navigationType);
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
    slot.handlers.push(held(handler));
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
    const owner = slot.navigable ?? topSession();
    const next = URL.parse(href, owner.host.document().baseURI);
    if (next == null) throw invalidURL(failure, href);
    if (!canRewrite(owner, next))
      throw new DOMException(
        `${failure}Cannot redirect to '${next.href}' in a document with origin '${owner.current.url.origin}' and URL '${owner.current.url.href}'.`,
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

function navigationFailure(method: string): string {
  return `Failed to execute '${method}' on 'Navigation': `;
}

function serializedState(state: unknown, method: string): Uint8Array | null {
  return state === undefined
    ? null
    : serializeMessage(state, [], navigationFailure(method), null, "storage")
        .bytes;
}

function pending(): NavigationResult {
  const tracker = newTracker(undefined, null);
  return resultOf(tracker);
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
    const view = views.slot(this);
    const { owner } = view;
    if (!isActive(view) || (!owner.isTop && owner.entries.length === 0))
      return null;
    return objectOf(owner.current, view);
  }

  get transition(): NavigationTransition | null {
    const view = views.slot(this);
    return isActive(view) ? view.transition : null;
  }

  get activation(): NavigationActivation | null {
    const view = views.slot(this);
    return isActive(view) ? view.activation : null;
  }

  get canGoBack(): boolean {
    const view = views.slot(this);
    return isActive(view) && view.owner.index > 0;
  }

  get canGoForward(): boolean {
    const view = views.slot(this);
    const { index, entries } = view.owner;
    return isActive(view) && index < entries.length - 1;
  }

  back(options: { info?: unknown } | null = {}): NavigationResult {
    const view = views.slot(this);
    if (!isActive(view)) return pending();
    const { index, entries } = view.owner;
    const entry = entries[index - 1];
    if (entry == null)
      return rejected(new DOMException("Cannot go back", "InvalidStateError"));
    return this.traverseTo(entry.key, options);
  }

  entries(): Array<NavigationHistoryEntry> {
    const view = views.slot(this);
    if (!isActive(view)) return [];
    return view.owner.entries.map((entry) => objectOf(entry, view));
  }

  forward(options: { info?: unknown } | null = {}): NavigationResult {
    const view = views.slot(this);
    if (!isActive(view)) return pending();
    const { index, entries } = view.owner;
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
    const view = views.slot(this);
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
    return isActive(view)
      ? navigateFrom(view, href, handling, given)
      : pending();
  }

  reload(
    options: { info?: unknown; state?: unknown } | null = {},
  ): NavigationResult {
    const view = views.slot(this);
    if (!isActive(view)) return pending();
    const given = (options ?? {}) as Partial<NonNullable<typeof options>>;
    let state: Uint8Array | null;
    try {
      state = serializedState(given.state, "reload");
    } catch (error) {
      return rejected(error);
    }
    const tracker = newTracker(given.info, state);
    reloadNavigation(view.owner, tracker);
    return resultOf(tracker);
  }

  traverseTo(
    key: string | number,
    options: { info?: unknown } | null = {},
  ): NavigationResult {
    if (arguments.length === 0)
      throw missingArguments("Navigation", 1, 0, "traverseTo");
    const view = views.slot(this);
    if (!isActive(view)) return pending();
    return traverseToKey(view.owner, String(key), options?.info);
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
    const view = views.slot(this);
    const { owner } = view;
    if (!isActive(view) || (!owner.isTop && owner.entries.length === 0))
      throw new DOMException(
        `${failure}updateCurrent() cannot be called when navigation.current is null.`,
        "InvalidStateError",
      );
    const entry = owner.current;
    entry.navigationState = bytes;
    owner.save();
    fireCurrentEntryChange(view, null, objectOf(entry, view));
  }
}

withEventHandlers(Navigation, [
  "navigate",
  "navigatesuccess",
  "navigateerror",
  "currententrychange",
]);
idl(Navigation);

export type FrameNavigable = {
  readonly view: () => {
    navigation: Navigation;
    history: History;
    location: Location;
  };
  navigate: (url: URL, initiator: Source | null) => void;
  srcdoc: (source: string, initiator: Source) => void;
  assign: (href: string, handling: HistoryHandling) => void;
  referrer: () => string;
  adopt: (owner: SNDocument) => void;
  close: () => void;
};

export function frameNavigable(host: NavigableHost): FrameNavigable {
  const owner = new SessionHistory(host, false);
  openFrames.add(owner);
  return {
    view: () => owner.view,
    adopt: (created) => {
      frameSessions.set(created, owner);
    },
    close: () => {
      openFrames.delete(owner);
      owner.isClosed = true;
    },
    navigate: (url, initiator) => {
      navigateTo(owner, url, { handling: "auto", initiator });
    },
    srcdoc: (source, initiator) => {
      navigateTo(owner, new URL("about:srcdoc"), {
        handling: "auto",
        source,
        initiator,
      });
    },
    assign: (href, handling) => {
      assign(owner.view, href, handling, "set the 'href' property");
    },
    referrer: () => owner.current.referrer ?? "",
  };
}

function fire(target: EventTarget, event: Event): void {
  trust(event);
  dispatch(target, event);
}

function fireCurrentEntryChange(
  view: View,
  navigationType: NavigationType | null,
  from: NavigationHistoryEntry,
): void {
  fire(
    view.navigation,
    new NavigationCurrentEntryChangeEvent("currententrychange", {
      navigationType,
      from,
    }),
  );
}

function canRewrite(owner: SessionHistory, url: URL): boolean {
  const current = owner.current.url;
  return url.protocol !== "javascript:" && url.origin === current.origin;
}

function errorEvent(owner: SessionHistory, error: unknown): ErrorEvent {
  const report = uncaughtEvent(error, owner.current.url.href);
  return new ErrorEvent("navigateerror", {
    message: error instanceof DOMException ? "Uncaught " : report.message,
    filename: report.filename,
    lineno: report.lineno,
    colno: report.colno,
    error,
  });
}

function settleTransition(
  view: View,
  ongoing: Ongoing,
  settle: (deferred: Deferred) => void,
): void {
  const { transition } = ongoing;
  if (transition == null) return;
  settle(transitions.slot(transition).finished);
  if (view.transition === transition) view.transition = null;
}

function abortOngoing(view: View): void {
  const ongoing = view.ongoing;
  if (ongoing == null) return;
  view.isFocusChanged = false;
  const slot = eventSlot(ongoing.event);
  if (slot.isDispatching && slot.cancelable) slot.isCanceled = true;
  const error = new DOMException("Navigation was aborted", "AbortError");
  ongoing.controller.abort(error);
  view.ongoing = null;
  fire(view.navigation, errorEvent(view.owner, error));
  rejectTracker(ongoing, error);
  settleTransition(view, ongoing, (deferred) => {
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

function processScroll(owner: SessionHistory, type: NavigationType): void {
  if (type === "push" || type === "replace") {
    followFragment(owner, owner.current.url);
    return;
  }
  const scroll = owner.current.scroll;
  if (scroll != null) rootOf(owner)?.scrollTo(scroll[0], scroll[1]);
}

function finishInterception(
  view: View,
  event: NavigateEvent,
  didFulfill: boolean,
): void {
  const slot = navigates.of(event);
  if (slot.interception === "none" || slot.interception === "finished") return;
  const wasScrolled = slot.interception === "scrolled";
  slot.interception = "finished";
  const root = rootOf(view.owner);
  if (root != null && !view.isFocusChanged && slot.focusReset !== "manual") {
    const target = autofocusDelegate(root);
    if (target == null) blurFocus();
    else focusTo(target);
  }
  if (didFulfill && !wasScrolled && slot.scroll !== "manual")
    processScroll(view.owner, slot.navigationType);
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

function succeed(view: View, ongoing: Ongoing): void {
  if (view.ongoing !== ongoing) return;
  view.ongoing = null;
  finishInterception(view, ongoing.event, true);
  fire(view.navigation, new Event("navigatesuccess"));
  const entry = objectOf(view.owner.current, view);
  ongoing.tracker?.finished.resolve(entry);
  settleTransition(view, ongoing, (deferred) => {
    deferred.resolve(entry);
  });
}

function fail(view: View, ongoing: Ongoing, reason: unknown): void {
  if (view.ongoing !== ongoing) return;
  view.ongoing = null;
  finishInterception(view, ongoing.event, false);
  fire(view.navigation, errorEvent(view.owner, reason));
  rejectTracker(ongoing, reason);
  if (ongoing.transition != null && !navigates.of(ongoing.event).isCommitted)
    transitions.slot(ongoing.transition).committed.reject(reason);
  settleTransition(view, ongoing, (deferred) => {
    deferred.reject(reason);
  });
}

function notifyCommitted(view: View): void {
  const ongoing = view.ongoing;
  if (ongoing == null) return;
  const entry = objectOf(view.owner.current, view);
  navigates.of(ongoing.event).isCommitted = true;
  if (ongoing.tracker != null && !ongoing.tracker.isCommitted) {
    ongoing.tracker.isCommitted = true;
    ongoing.tracker.committed.resolve(entry);
  }
  if (ongoing.transition != null)
    transitions.slot(ongoing.transition).committed.resolve(entry);
}

function updateEntries(
  view: View,
  type: NavigationType,
  from: NavigationHistoryEntry,
  disposed: Array<Entry>,
): void {
  notifyCommitted(view);
  fireCurrentEntryChange(view, type, from);
  for (const entry of disposed) {
    const object = view.objects.get(entry);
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
  staying?: { is: boolean };
  hasUAVisualTransition?: boolean;
};

function navigateFrom(
  view: View,
  href: string,
  handling: HistoryHandling,
  given: { info?: unknown; state?: unknown },
): NavigationResult {
  const next = URL.parse(href, view.owner.host.document().baseURI);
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
  navigateTo(view.owner, next, {
    handling,
    tracker,
    initiator: sourceOf(view.owner.host.document()),
  });
  return resultOf(tracker);
}

function restoreScrollAs(owner: SessionHistory, value: string): void {
  if (value !== "auto" && value !== "manual") return;
  owner.current.scrollRestoration = value;
  owner.save();
}

function upcomingOf(view: View, entry: Entry | null): Tracker | null {
  if (entry == null) return null;
  const found = view.upcoming.get(entry.key) ?? null;
  view.upcoming.delete(entry.key);
  return found;
}

function runNavigation(owner: SessionHistory, params: NavigateParams): void {
  const { view } = owner;
  if (owner.host.isInitial() && params.crossDocument != null) {
    abortOngoing(view);
    params.crossDocument();
    return;
  }
  abortOngoing(view);
  view.isFocusChanged = false;
  const tracker = params.tracker ?? upcomingOf(view, params.destination.entry);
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
    hasUAVisualTransition: params.hasUAVisualTransition === true,
  });
  navigates.of(event).navigable = owner;
  const ongoing: Ongoing = { event, tracker, controller, transition: null };
  view.ongoing = ongoing;
  fire(view.navigation, event);
  if (view.ongoing !== ongoing) return;
  if (event.defaultPrevented) {
    abortOngoing(view);
    return;
  }
  const slot = navigates.of(event);
  const isIntercepted = slot.interception !== "none";
  if (!isIntercepted && params.crossDocument != null) {
    params.crossDocument();
    if (params.staying?.is === true && view.ongoing === ongoing)
      view.ongoing = null;
    return;
  }
  if (isIntercepted) {
    ongoing.transition = new NavigationTransition(
      INTERNAL,
      params.type,
      objectOf(owner.current, view),
      destination,
    );
    view.transition = ongoing.transition;
  }
  const commit = isIntercepted ? params.intercepted : params.natural;
  const finish = (isDeferred: boolean): void => {
    if (view.ongoing !== ongoing) return;
    commit?.(isDeferred);
    if (view.ongoing !== ongoing) return;
    if (slot.interception === "intercepted") slot.interception = "committed";
    waitForAll(
      slot.handlers,
      () => {
        succeed(view, ongoing);
      },
      (reason) => {
        fail(view, ongoing, reason);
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
        fail(view, ongoing, reason);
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

function queueHashChange(
  owner: SessionHistory,
  oldURL: URL,
  newURL: URL,
): void {
  setTimeout(() => {
    owner.host.fire(
      new HashChangeEvent("hashchange", {
        oldURL: oldURL.href,
        newURL: newURL.href,
      }),
    );
  }, 0);
}

function changeURL(
  owner: SessionHistory,
  from: URL,
  url: URL,
  type: NavigationType,
): void {
  if (url.href === from.href) return;
  if (owner.isTop) urlChanged(url.href, type);
  else setDocumentURL(owner.host.document(), url.href);
}

function commitUpdate(
  owner: SessionHistory,
  url: URL,
  type: "push" | "replace",
  state: unknown,
  navigationState: Uint8Array | null,
): void {
  const { view } = owner;
  const previous = owner.current;
  const from = objectOf(previous, view);
  previous.scroll = scrollOf(owner);
  changeURL(owner, previous.url, url, type);
  const entry: Entry = {
    ...owner.fresh(url, type === "replace" ? previous.key : newKey()),
    state,
    navigationState,
    scrollRestoration: previous.scrollRestoration,
    source: previous.source,
    initiator: previous.initiator,
    isServed: previous.isServed,
  };
  const disposed = owner.put(entry, type === "replace");
  updateEntries(view, type, from, disposed);
}

function loadInPlace(url: URL, type: "push" | "replace", state: unknown): void {
  const main = topSession();
  const previous = main.current;
  previous.scroll = scrollOf(main);
  if (url.href !== previous.url.href) urlChanged(url.href, type);
  const entry: Entry = {
    ...main.fresh(url, type === "replace" ? previous.key : newKey()),
    state,
    scrollRestoration: previous.scrollRestoration,
  };
  main.put(entry, type === "replace");
  if (type === "replace") return;
  main.activation = { type, from: previous };
  main.view.activation = new NavigationActivation(
    INTERNAL,
    type,
    objectOf(previous),
    objectOf(entry),
  );
}

function commitFragment(
  owner: SessionHistory,
  url: URL,
  type: "push" | "replace",
  navigationState: Uint8Array | null,
): void {
  const previous = owner.current.url;
  commitUpdate(owner, url, type, null, navigationState);
  followFragment(owner, url);
  owner.host.fire(new PopStateEvent("popstate", { state: null }));
  if (url.hash !== previous.hash) queueHashChange(owner, previous, url);
}

function commitReload(
  owner: SessionHistory,
  navigationState: Uint8Array | null,
): void {
  const entry = owner.current;
  if (navigationState != null) entry.navigationState = navigationState;
  entry.state = null;
  owner.save();
  updateEntries(owner.view, "reload", objectOf(entry, owner.view), []);
}

function commitTraverse(
  owner: SessionHistory,
  target: Entry,
  step: number,
  isDeferred: boolean,
  hasUAVisualTransition: boolean,
): void {
  if (!owner.entries.includes(target)) return;
  const previous = owner.current;
  const from = objectOf(previous, owner.view);
  previous.scroll = scrollOf(owner);
  owner.go(target, step);
  changeURL(owner, previous.url, target.url, "traverse");
  updateEntries(owner.view, "traverse", from, []);
  const isHashChange =
    withoutHash(previous.url) === withoutHash(target.url) &&
    previous.url.hash !== target.url.hash;
  if (isHashChange) setFragmentTarget(fragmentOf(owner, target.url)[1]);
  const finish = (): void => {
    owner.host.fire(
      new PopStateEvent("popstate", {
        state: target.state,
        hasUAVisualTransition,
      }),
    );
    if (isHashChange) queueHashChange(owner, previous.url, target.url);
  };
  if (isDeferred) finish();
  else setTimeout(finish, 0);
}

function beforeUnload(owner: SessionHistory): void {
  owner.host.fire(beforeUnloadEvent());
}

function startDocument(
  owner: SessionHistory,
  type: NavigationType,
  from: Entry | null,
): void {
  owner.document += 1;
  const entry = owner.current;
  entry.document = owner.document;
  if (!owner.host.isInitial()) {
    owner.view.retired = from?.url ?? new URL("about:blank");
    owner.view = newView(owner);
  }
  owner.view.activation = new NavigationActivation(
    INTERNAL,
    type,
    from == null ? null : objectOf(from, owner.view),
    objectOf(entry, owner.view),
  );
}

export function hideLeaving(
  leaving: SNDocument,
  fire: (event: Event) => void,
): void {
  whileUnloading("pagehide", () => {
    fire(new PageTransitionEvent("pagehide", { persisted: false }));
  });
  if (slots(leaving).visibilityState !== "visible") return;
  slots(leaving).visibilityState = "hidden";
  whileUnloading("visibilitychange", () => {
    const event = new Event("visibilitychange", { bubbles: true });
    trust(event);
    dispatch(leaving, event);
  });
}

const arrivals: { current: AbortController | null } = { current: null };

function leave(
  owner: SessionHistory,
  url: URL,
  type: NavigationType,
  commit: (url: URL) => void,
  initiator: Source | null,
  isUnloadFired = false,
  source: string | null = null,
  body: BodyInit | null = null,
): void {
  if (!owner.isTop) {
    const from = owner.entries.length === 0 ? null : owner.current;
    owner.host.leave(
      url,
      initiator,
      (arrived) => {
        commit(arrived);
        startDocument(owner, type, from);
      },
      isUnloadFired ? "fired" : type === "traverse" ? "later" : "now",
      source,
      body,
    );
    return;
  }
  if (!isUnloadFired) beforeUnload(owner);
  arrivals.current?.abort();
  const isOld = type === "reload" || type === "traverse";
  const shown = isOld || body != null ? null : prerenderedAt(url.href);
  if (shown == null) dropPrerendered(url.href);
  if (shown != null) depart(owner, new URL(shown), type, commit, null);
  else if (isOld || (body == null && canStartAtOnce(url)))
    depart(owner, url, type, commit, null);
  else void arrive(owner, { url, initiator, body }, type, commit);
}

async function arrive(
  owner: SessionHistory,
  request: { url: URL; initiator: Source | null; body: BodyInit | null },
  type: NavigationType,
  commit: (url: URL) => void,
): Promise<void> {
  const { view } = owner;
  const { ongoing } = view;
  const controller = new AbortController();
  const { signal } = controller;
  arrivals.current = controller;
  try {
    const landing = await ask({ ...request, signal });
    if (signal.aborted) return;
    if (landing.kind === "start") {
      dropPrerendered(landing.url.href);
      if (landing.isAnswered) dropPrefetched();
      depart(owner, landing.url, type, commit, landing.answer);
      return;
    }
    if (view.ongoing === ongoing) {
      if (landing.kind === "stay" && !landing.isFailed) view.ongoing = null;
      else abortOngoing(view);
    }
    if (landing.kind === "leave") leaveTopPage(landing.url);
  } catch (error) {
    if (!signal.aborted) throw error;
  }
}

function depart(
  owner: SessionHistory,
  url: URL,
  type: NavigationType,
  commit: (url: URL) => void,
  answer: Answer | null,
): void {
  owner.current.scroll = scrollOf(owner);
  owner.current.formState = saveFormState();
  const from = owner.current;
  owner.pending = { type, from: savedEntry(from) };
  commit(url);
  if (answer != null) owner.current.isServed = answer.isShown;
  owner.save();
  owner.pending = null;
  owner.hasLeft = true;
  const isSameOrigin = url.origin === from.url.origin;
  const viewTransition =
    isSameOrigin && type !== "reload" ? outgoingTransition() : null;
  owner.host.fire(
    new PageSwapEvent("pageswap", {
      activation: isSameOrigin
        ? new NavigationActivation(
            INTERNAL,
            type,
            objectOf(from),
            objectOf(owner.current),
          )
        : null,
      viewTransition,
    }),
  );
  carry("transition", carryTransition(viewTransition));
  carry("answer", answer?.isCarried === true ? JSON.stringify(answer) : null);
  carry(
    "policies",
    answer?.policies == null ? null : JSON.stringify(answer.policies),
  );
  hideLeaving(owner.host.document(), (event) => {
    owner.host.fire(event);
  });
  connected().reload?.(url.href);
}

function leaveTo(
  owner: SessionHistory,
  url: URL,
  type: "push" | "replace",
  initiator: Source | null,
  source: string | null = null,
  body: BodyInit | null = null,
): void {
  leave(
    owner,
    url,
    type,
    (arrived) => {
      owner.put(
        {
          ...owner.fresh(
            arrived,
            type === "replace" && owner.entries.length > 0
              ? owner.current.key
              : undefined,
          ),
          document: 0,
          source: source ?? undefined,
          referrer: initiator?.referrer ?? "",
          initiator:
            initiator == null || owner.isTop
              ? undefined
              : { ...initiator, form: null },
        },
        type === "replace",
      );
    },
    initiator,
    false,
    source,
    body,
  );
}

function reloadNavigation(
  owner: SessionHistory,
  tracker: Tracker | null,
): void {
  const current = owner.current;
  runNavigation(owner, {
    type: "reload",
    destination: {
      owner,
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
      commitReload(owner, tracker?.state ?? null);
    },
    natural: null,
    crossDocument: () => {
      leave(
        owner,
        owner.current.url,
        "reload",
        (arrived) => {
          owner.current.url = arrived;
          owner.current.referrer = sourceOf(owner.host.document()).referrer;
        },
        owner.current.initiator ?? null,
        false,
        owner.current.source ?? null,
      );
    },
  });
}

type NavigateOptions = {
  handling: HistoryHandling;
  tracker?: Tracker | null;
  link?: LinkNavigation | undefined;
  source?: string;
  initiator: Source | null;
};

function isSameAddress(
  owner: SessionHistory,
  url: URL,
  link: LinkNavigation | undefined,
): boolean {
  return link?.formData == null && url.href === owner.current.url.href;
}

function navigateTo(
  owner: SessionHistory,
  url: URL,
  options: NavigateOptions,
): void {
  const current = owner.current.url;
  const { link } = options;
  const tracker = options.tracker ?? null;
  const isLoading =
    !owner.isTop &&
    !owner.host.isInitial() &&
    !owner.host.isLoaded() &&
    link == null;
  const type =
    options.handling === "auto"
      ? isLoading || owner.host.isInitial() || isSameAddress(owner, url, link)
        ? "replace"
        : "push"
      : options.handling;
  const isFragment =
    options.source == null &&
    link?.formData == null &&
    link?.downloadRequest == null &&
    !owner.host.isInitial() &&
    withoutHash(url) === withoutHash(current) &&
    url.href.includes("#");
  const isLeavingApp =
    owner.isTop && url.protocol !== "about:" && url.origin !== current.origin;
  const destination: Destination = {
    owner,
    url,
    entry: null,
    state: tracker?.state ?? null,
    sameDocument: isFragment,
  };
  const instead = link?.instead;
  const staying = {
    is:
      instead != null ||
      isLeavingApp ||
      (!owner.isTop && placeOf(url, null) === "outside"),
  };
  runNavigation(owner, {
    type,
    destination,
    tracker,
    canIntercept: canRewrite(owner, url),
    cancelable: true,
    hashChange: isFragment && url.hash !== current.hash,
    userInitiated: link?.isUser ?? false,
    sourceElement: (link?.source ?? null) as Element | null,
    formData: link?.formData ?? null,
    downloadRequest: link?.downloadRequest ?? null,
    intercepted: () => {
      commitUpdate(owner, destination.url, type, null, destination.state);
    },
    natural: isFragment
      ? () => {
          commitFragment(owner, url, type, destination.state);
        }
      : null,
    crossDocument: isFragment
      ? null
      : instead != null
        ? () => {
            const loading = instead((href, body) => {
              staying.is = false;
              leaveTo(
                owner,
                new URL(href, current),
                type,
                options.initiator,
                null,
                body,
              );
            });
            if (loading == null) return;
            owner.view.isLoadingInPlace = true;
            const done = (): void => {
              owner.view.isLoadingInPlace = false;
            };
            react(NativePromise.resolve(loading.done), done, done);
          }
        : !isLeavingApp
          ? () => {
              leaveTo(
                owner,
                url,
                type,
                options.initiator,
                options.source ?? null,
              );
            }
          : () => {
              leaveTopPage(url);
            },
    staying,
  });
}

function changesAt(step: number): Array<[SessionHistory, Entry]> {
  const target = joint.steps[step];
  if (target == null) return [];
  const changes: Array<[SessionHistory, Entry]> = [];
  if (topSession().current !== target.top)
    changes.push([topSession(), target.top]);
  for (const [owner, entry] of target.frames)
    if (openFrames.has(owner) && owner.current !== entry)
      changes.push([owner, entry]);
  return changes;
}

function traverseStep(
  step: number,
  isUser: boolean,
  hasUAVisualTransition = false,
  source: SNDocument | null = null,
): void {
  const changes = changesAt(step);
  if (changes.some(([owner]) => !canNavigate(owner, source))) return;
  if (changes.length === 0 && joint.steps[step] != null) {
    joint.step = step;
    topSession().save();
  }
  for (const [owner, entry] of changes)
    traverse(owner, entry, step, isUser, hasUAVisualTransition);
}

function traverse(
  owner: SessionHistory,
  target: Entry,
  step: number,
  isUser: boolean,
  hasUAVisualTransition = false,
): void {
  const { view } = owner;
  if (!owner.entries.includes(target) || target === owner.current) return;
  if (owner.isTop) arrivals.current?.abort();
  if (view.ongoing != null) {
    abortOngoing(view);
    microtask(() => {
      traverse(owner, target, step, isUser, hasUAVisualTransition);
    });
    return;
  }
  const destination: Destination = {
    owner,
    url: target.url,
    entry: target,
    state: target.navigationState,
    sameDocument: target.document === owner.document,
  };
  const base = {
    type: "traverse" as const,
    destination,
    tracker: null,
    hashChange:
      withoutHash(target.url) === withoutHash(owner.current.url) &&
      target.url.hash !== owner.current.url.hash,
    userInitiated: isUser,
    sourceElement: null,
    formData: null,
    downloadRequest: null,
    hasUAVisualTransition,
  };
  if (!destination.sameDocument) {
    if (owner.isTop) beforeUnload(owner);
    runNavigation(owner, {
      ...base,
      canIntercept: false,
      cancelable: false,
      intercepted: () => {},
      natural: null,
      crossDocument: () => {
        leave(
          owner,
          target.url,
          "traverse",
          (arrived) => {
            target.url = arrived;
            owner.go(target, step);
          },
          target.initiator ?? null,
          owner.isTop,
          target.source ?? null,
        );
      },
    });
    return;
  }
  const commit = (isDeferred: boolean): void => {
    commitTraverse(owner, target, step, isDeferred, hasUAVisualTransition);
  };
  runNavigation(owner, {
    ...base,
    canIntercept: true,
    cancelable: true,
    intercepted: commit,
    natural: commit,
    crossDocument: null,
  });
}

function traverseBy(
  delta: number,
  isUser = false,
  hasUAVisualTransition = false,
): void {
  const source = isUser ? null : incumbentDocument();
  setTimeout(() => {
    traverseStep(joint.step + delta, isUser, hasUAVisualTransition, source);
  }, 0);
}

function traverseToKey(
  owner: SessionHistory,
  key: string,
  info: unknown,
): NavigationResult {
  const { view } = owner;
  const current = owner.current;
  if (key === current.key && owner.entries.includes(current)) {
    const entry = objectOf(current, view);
    const tracker = newTracker(info, null, key);
    tracker.committed.resolve(entry);
    tracker.finished.resolve(entry);
    return resultOf(tracker);
  }
  if (owner.entries.every((entry) => entry.key !== key))
    return rejected(new DOMException("Invalid key", "InvalidStateError"));
  const existing = view.upcoming.get(key);
  if (existing != null) return resultOf(existing);
  const tracker = newTracker(info, null, key);
  const source = incumbentDocument();
  view.upcoming.set(key, tracker);
  setTimeout(() => {
    const target = owner.entries.find((entry) => entry.key === key);
    if (target == null || target === owner.current || !isActive(view)) {
      view.upcoming.delete(key);
      return;
    }
    const step = stepOf(owner, target);
    if (step === -1) traverse(owner, target, -1, false);
    else traverseStep(step, false, false, source);
  }, 0);
  return resultOf(tracker);
}

function addEntry(
  owner: SessionHistory,
  state: unknown,
  url: string | URL | null | undefined,
  isReplace: boolean,
): void {
  const prefix = `Failed to execute '${isReplace ? "replaceState" : "pushState"}' on 'History': `;
  const { bytes } = serializeMessage(state, [], prefix, null, "storage");
  const current = owner.current.url;
  const next =
    url == null
      ? current
      : URL.parse(String(url), owner.host.document().baseURI);
  if (next?.origin !== current.origin)
    throw new DOMException(
      `${prefix}A history state object with URL '${next?.href ?? String(url)}' cannot be created in a document with origin '${(current.protocol === "about:" ? topSession().current.url : current).origin}' and URL '${current.href}'.`,
      "SecurityError",
    );
  const classic = deserialize(bytes, []);
  const type = isReplace ? "replace" : "push";
  if (owner.view.isLoadingInPlace) {
    loadInPlace(next, type, classic);
    return;
  }
  const destination: Destination = {
    owner,
    url: next,
    entry: null,
    state: null,
    sameDocument: true,
  };
  const commit = (): void => {
    commitUpdate(owner, destination.url, type, classic, null);
  };
  runNavigation(owner, {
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

function activeHistory(
  view: View,
  member: string,
  isMethod: boolean,
): SessionHistory {
  if (isActive(view)) return view.owner;
  throw new DOMException(
    `${isMethod ? `Failed to execute '${member}' on` : `Failed to read the '${member}' property from`} 'History': May not use a History object associated with a Document that is not fully active`,
    "SecurityError",
  );
}

export class History {
  constructor(token?: symbol) {
    if (token !== INTERNAL) throw illegalConstructor("History");
  }

  get length(): number {
    return activeHistory(views.slot(this), "length", false).length;
  }

  get scrollRestoration(): ScrollRestoration {
    return activeHistory(views.slot(this), "scrollRestoration", false).current
      .scrollRestoration;
  }

  set scrollRestoration(value: string) {
    restoreScrollAs(
      activeHistory(views.slot(this), "scrollRestoration", false),
      value,
    );
  }

  get state(): unknown {
    return activeHistory(views.slot(this), "state", false).current.state;
  }

  back(): void {
    activeHistory(views.slot(this), "back", true);
    traverseBy(-1);
  }

  forward(): void {
    activeHistory(views.slot(this), "forward", true);
    traverseBy(1);
  }

  go(delta = 0): void {
    const owner = activeHistory(views.slot(this), "go", true);
    const steps = Math.trunc(Number(delta)) || 0;
    if (steps === 0) reloadNavigation(owner, null);
    else traverseBy(steps);
  }

  pushState(state: unknown, unused: string, url?: string | URL | null): void {
    addEntry(
      activeHistory(views.slot(this), "pushState", true),
      state,
      url,
      false,
    );
    void unused;
  }

  replaceState(
    state: unknown,
    unused: string,
    url?: string | URL | null,
  ): void {
    addEntry(
      activeHistory(views.slot(this), "replaceState", true),
      state,
      url,
      true,
    );
    void unused;
  }
}

idl(History);

function urlOf(view: View): URL {
  return view.retired ?? view.owner.current.url;
}

function assign(
  view: View,
  href: string,
  handling: HistoryHandling,
  action: string,
): void {
  if (!isActive(view)) return;
  const { owner } = view;
  const url = new URL(href, owner.host.document().baseURI);
  const initiator = navigatingSource(url, `${action} on 'Location'`, (source) =>
    canNavigate(owner, source),
  );
  navigateTo(owner, url, { handling, initiator });
}

function editURL(view: View, property: string, edit: (url: URL) => void): void {
  const next = new URL(urlOf(view));
  edit(next);
  assign(view, next.href, "auto", `set the '${property}' property`);
}

function locationOf(target: unknown): View {
  return views.slot(target as Location);
}

const ancestorLists = new WeakMap<object, DOMStringList>();

class LocationMembers {
  get ancestorOrigins(): DOMStringList {
    const known = ancestorLists.get(this);
    if (known != null) return known;
    const { owner } = locationOf(this);
    const list = domStringList(
      owner.isTop ? [] : [topSession().current.url.origin],
    );
    ancestorLists.set(this, list);
    return list;
  }

  get href(): string {
    return urlOf(locationOf(this)).href;
  }

  set href(value: string) {
    assign(locationOf(this), value, "auto", "set the 'href' property");
  }

  get origin(): string {
    return urlOf(locationOf(this)).origin;
  }

  get protocol(): string {
    return urlOf(locationOf(this)).protocol;
  }

  set protocol(value: string) {
    editURL(locationOf(this), "protocol", (url) => {
      url.protocol = value;
    });
  }

  get host(): string {
    return urlOf(locationOf(this)).host;
  }

  set host(value: string) {
    editURL(locationOf(this), "host", (url) => {
      url.host = value;
    });
  }

  get hostname(): string {
    return urlOf(locationOf(this)).hostname;
  }

  set hostname(value: string) {
    editURL(locationOf(this), "hostname", (url) => {
      url.hostname = value;
    });
  }

  get port(): string {
    return urlOf(locationOf(this)).port;
  }

  set port(value: string) {
    editURL(locationOf(this), "port", (url) => {
      url.port = value;
    });
  }

  get pathname(): string {
    return urlOf(locationOf(this)).pathname;
  }

  set pathname(value: string) {
    editURL(locationOf(this), "pathname", (url) => {
      url.pathname = value;
    });
  }

  get search(): string {
    return urlOf(locationOf(this)).search;
  }

  set search(value: string) {
    editURL(locationOf(this), "search", (url) => {
      url.search = value;
    });
  }

  get hash(): string {
    return urlOf(locationOf(this)).hash;
  }

  set hash(value: string) {
    const view = locationOf(this);
    const next = new URL(urlOf(view));
    next.hash = value;
    if (next.hash === urlOf(view).hash) return;
    assign(view, next.href, "auto", "set the 'hash' property");
  }

  assign(url: string | URL): void {
    assign(locationOf(this), String(url), "auto", "execute 'assign'");
  }

  reload(): void {
    const view = locationOf(this);
    if (isActive(view)) reloadNavigation(view.owner, null);
  }

  replace(url: string | URL): void {
    assign(locationOf(this), String(url), "replace", "execute 'replace'");
  }

  toString(): string {
    return urlOf(locationOf(this)).href;
  }
}

const LOCATION_MEMBERS: PropertyDescriptorMap =
  Object.getOwnPropertyDescriptors(LocationMembers.prototype);
Reflect.deleteProperty(LOCATION_MEMBERS, "constructor");

for (const descriptor of Object.values(LOCATION_MEMBERS)) {
  descriptor.enumerable = true;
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

const session = new SessionHistory(
  {
    document: () => document,
    fire: (event) => {
      fireOnWindow(event);
    },
    leave: () => {},
    isPopupFor: () => false,
    isInitial: () => false,
    isLoaded: () => true,
  },
  true,
);

function topSession(): SessionHistory {
  return session;
}

export function leaveTopPage(
  url: URL,
  stay: (isAway: boolean) => void = () => {},
): void {
  if (/^https?:$/u.test(url.protocol)) dropPrerendered();
  leaveApp(
    url,
    (arrival) => {
      dropPrerendered();
      dropPrefetched();
      abortOngoing(session.view);
      leaveTo(session, arrival, "push", elsewhere);
    },
    stay,
  );
}

function reloadOnReturn(isAway: boolean): void {
  let wasAway = isAway;
  const changed = (): void => {
    if (document.visibilityState === "hidden") wasAway = true;
    else if (wasAway) {
      document.removeEventListener("visibilitychange", changed);
      reloadNavigation(session, null);
    }
  };
  document.addEventListener("visibilitychange", changed);
}

export function leaveEmptyPage(url: URL): void {
  if (session.wentBack != null) {
    reloadOnReturn(session.wentBack === "away");
    return;
  }
  leaveTopPage(url, (isAway) => {
    if (joint.step > 0) {
      carry("back", isAway ? "away" : "here");
      traverseBy(-1, true);
    } else reloadOnReturn(isAway);
  });
}

export function navigateFromView(url: URL): void {
  navigateTo(session, url, { handling: "auto", initiator: elsewhere });
}

export const navigation = session.view.navigation;
export const history = session.view.history;
export const location = session.view.location as Location & {
  href: string;
  origin: string;
};

export function hasHistoryEntry(delta: number): boolean {
  return joint.steps[joint.step + delta] != null;
}

export function didNavigateBack(hasUAVisualTransition = false): boolean {
  if (joint.step === 0) return false;
  traverseBy(-1, true, hasUAVisualTransition);
  return true;
}

export function historyStep(): number {
  return joint.step;
}

export function hasLeftPage(): boolean {
  return session.hasLeft;
}

function navigableOf(source: SNElement): SessionHistory {
  return frameSessions.get(ownerOf(source)) ?? session;
}

const RESTORE_ATTEMPTS = 60;
const RESTORE_WAITS = 600;

function restoreScroll(
  target: [number, number],
  { key } = session.current,
  attempts = RESTORE_ATTEMPTS,
  last: [number, number] | null = null,
): void {
  setTimeout(() => {
    const { current } = session;
    if (current.key !== key || current.scrollRestoration !== "auto") return;
    const root = rootOf(session);
    const now: [number, number] | null =
      root == null ? null : [root.scrollLeft, root.scrollTop];
    const isMovedElsewhere =
      last != null && (now?.[0] !== last[0] || now[1] !== last[1]);
    if (isMovedElsewhere || attempts <= 0) return;
    root?.scrollTo(target[0], target[1]);
    const reached: [number, number] | null =
      root == null ? null : [root.scrollLeft, root.scrollTop];
    if (reached?.[0] !== target[0] || reached[1] !== target[1])
      restoreScroll(target, current, attempts - 1, reached);
  }, 1000 / 60);
}

function restoreScrollOnceShown(
  target: [number, number],
  waits = RESTORE_WAITS,
): void {
  if (waits <= 0 || document.body?.firstElementChild != null)
    restoreScroll(target);
  else
    setTimeout(() => {
      restoreScrollOnceShown(target, waits - 1);
    }, 1000 / 60);
}

export function persistPageState(): void {
  session.current.scroll = scrollOf(session);
  session.current.formState = saveFormState();
  session.save();
}

export function isServerEntry(): boolean {
  return session.current.isServed === true;
}

export function settleServerEntry(url: URL, isShown: boolean): void {
  if (url.href !== session.current.url.href)
    history.replaceState(history.state, "", url);
  session.current.isServed = isShown;
  session.save();
}

export function openAt(home: string): void {
  engine.home = home;
  const { pathname, search, hash } = session.current.url;
  if (pathname === "/")
    history.replaceState(history.state, "", home + search + hash);
}

export function installNavigation(): void {
  wasDiscarded();
  setTimeout(() => {
    void deliverCrashReports();
  }, 0);
  startSession(isPrerendering());
  beforeActivation(() => {
    startSession(false);
  });
  navigationHooks.navigate = (href, link) => {
    const owner = navigableOf(link.source);
    const url = new URL(href, owner.current.url);
    if (url.protocol === "javascript:") runJavaScriptURL(url, link.source);
    else
      navigateTo(owner, url, {
        handling: "auto",
        link,
        initiator: { ...sourceOf(ownerOf(link.source)), form: link.form },
      });
  };
  navigationHooks.leave = (href, source) => {
    const owner = navigableOf(source);
    const url = new URL(href);
    if (owner.isTop) leaveTopPage(url);
    else leaveTo(owner, url, "push", sourceOf(ownerOf(source)));
  };
  navigationHooks.focusChanged = () => {
    for (const owner of [session, ...openFrames])
      if (owner.view.ongoing != null) owner.view.isFocusChanged = true;
  };
}

type Carried = "transition" | "answer" | "policies" | "back";

function carry(key: Carried, text: string | null): void {
  if (Storage.supported) Storage.setSession(SESSION_HISTORY, key, text);
}

function carried(key: Carried): string | null {
  if (!Storage.supported) return null;
  const text = Storage.session(SESSION_HISTORY)[key] ?? null;
  if (text != null) carry(key, null);
  return text;
}

function reveal(): void {
  const transition = carried("transition");
  if (transition != null) holdIncoming(transition);
  answers.carried = JSON.parse(carried("answer") ?? "null") as Answer | null;
  session.wentBack = carried("back");
  afterEntry(() => {
    unheldFrame(() => {
      const viewTransition = incomingTransition(transition);
      fireOnWindow(new PageRevealEvent("pagereveal", { viewTransition }));
      revealTransition(viewTransition);
    });
  });
}

function startSession(isPrivate: boolean): void {
  session.isPrivate = isPrivate;
  session.load(initialURL());
  startPolicies(
    session.current.url.pathname,
    isPrivate
      ? null
      : (JSON.parse(carried("policies") ?? "null") as Answer["policies"]),
  );
  if (!isPrivate) reveal();
  const { type } = session.activation;
  const { scroll } = session.current;
  if (scroll != null && (type === "reload" || type === "traverse"))
    restoreScrollOnceShown(scroll);
  navigationTiming.type =
    type === "traverse"
      ? "back_forward"
      : type === "reload"
        ? "reload"
        : "navigate";
  session.view.activation = new NavigationActivation(
    INTERNAL,
    session.activation.type,
    session.activation.from == null ? null : objectOf(session.activation.from),
    objectOf(session.current),
  );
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
