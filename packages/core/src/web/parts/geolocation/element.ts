import type { PermissionState } from "#native/permissions";
import {
  sourceRequest,
  sourceState,
  watchPermissions,
} from "#native/permissions";
import { openPermissionSettings } from "#native/settings";
import {
  capabilityHooks,
  document,
  handlerDescriptors,
  html,
  interfaces,
  nativeHost,
  onLayout,
  setGranted,
  slots,
  SNElement,
  watchElements,
} from "#renderer";
import { dispatch, Event, trust } from "#web/events";

type Reason =
  | "recently_attached"
  | "intersection_changed"
  | "intersection_out_of_viewport_or_clipped"
  | "intersection_occluded_or_distorted"
  | "style_invalid"
  | "attribute_changed";

type Visibility = "visible" | "occluded" | "clipped";

type Geolocator = {
  getCurrentPosition: (
    success: (position: unknown) => void,
    failure: (error: unknown) => void,
    options: PositionOptions,
  ) => void;
  watchPosition: (
    success: (position: unknown) => void,
    failure: (error: unknown) => void,
    options: PositionOptions,
  ) => number;
  clearWatch: (id: number) => void;
};

type Capability = {
  isConnected: boolean;
  hasBox: boolean;
  isRegistered: boolean;
  isStyleValid: boolean;
  visibility: Visibility;
  rect: string | null;
  reasons: Map<Reason, number>;
  timer: {
    handle: ReturnType<typeof setTimeout>;
    reason: Reason;
    at: number;
  } | null;
  valid: { isValid: boolean; reason: string };
  status: PermissionState | null;
  initial: PermissionState | null;
  generation: number;
  pending: number | null;
  position: unknown;
  error: unknown;
  watchId: number;
  didAutolocate: boolean;
  isPrecise: boolean;
  isPainted: boolean;
  isAutolocating: boolean;
  check: ReturnType<typeof setTimeout> | null;
};

const TIMEOUT = 500;
const VISIBILITY_DELAY = 100;
const MARGIN = 4;
const CONTRAST = 3;
const FONT_SIZES = [13, 48];
const OPTIONS: PositionOptions = {
  timeout: 10_000,
  maximumAge: 0,
  enableHighAccuracy: true,
};
const EVENTS = "location promptaction promptdismiss validationstatuschange";
const INVALID_DISPLAYS = new Set([
  "contents",
  "inline",
  "list-item",
  "inline list-item",
  "flow-root list-item",
  "inline flow-root list-item",
  "ruby",
  "block ruby",
  "ruby-text",
]);

const elements = watchElements("geolocation");
const capabilities = new WeakMap<SNElement, Capability>();
const installed: { geolocation: Geolocator | null; isRefreshing: boolean } = {
  geolocation: null,
  isRefreshing: false,
};

function capabilityOf(element: SNElement): Capability {
  const found = capabilities.get(element);
  if (found != null) return found;
  const created: Capability = {
    isConnected: false,
    hasBox: false,
    isRegistered: false,
    isStyleValid: true,
    visibility: "visible",
    rect: null,
    reasons: new Map(),
    timer: null,
    valid: { isValid: false, reason: "" },
    status: null,
    initial: null,
    generation: 0,
    pending: null,
    position: null,
    error: null,
    watchId: 0,
    didAutolocate: false,
    isPrecise: false,
    isAutolocating: false,
    check: null,
    isPainted: false,
  };
  capabilities.set(element, created);
  return created;
}

function computed(element: SNElement, name: string): string {
  return nativeHost()?.computed?.(slots(element).nodeId, name) ?? "";
}

function queue(element: SNElement, type: string): void {
  setTimeout(() => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    trust(event);
    dispatch(element, event);
  }, 0);
}

function enabledState(capability: Capability): {
  isValid: boolean;
  reason: string;
} {
  if (!capability.isRegistered)
    return { isValid: false, reason: "unsuccessful_registration" };
  if (capability.reasons.get("style_invalid") === Infinity)
    return { isValid: false, reason: "style_invalid" };
  for (const [reason, until] of capability.reasons)
    if (until === Infinity) return { isValid: false, reason };
  if (capability.timer != null)
    return { isValid: false, reason: capability.timer.reason };
  return { isValid: true, reason: "" };
}

function announce(element: SNElement, capability: Capability): void {
  const next = enabledState(capability);
  if (
    next.isValid === capability.valid.isValid &&
    next.reason === capability.valid.reason
  )
    return;
  capability.valid = next;
  queue(element, "validationstatuschange");
}

function stopTimer(capability: Capability): void {
  if (capability.timer == null) return;
  clearTimeout(capability.timer.handle);
  capability.timer = null;
}

function startTimer(
  element: SNElement,
  capability: Capability,
  reason: Reason,
  delay: number,
): void {
  stopTimer(capability);
  capability.timer = {
    reason,
    at: performance.now() + delay,
    handle: setTimeout(() => {
      capability.timer = null;
      capability.reasons.delete(reason);
      refreshReasons(element, capability);
    }, delay),
  };
}

function disableIndefinitely(
  element: SNElement,
  capability: Capability,
  reason: Reason,
): void {
  capability.reasons.set(reason, Infinity);
  stopTimer(capability);
  announce(element, capability);
}

function disableTemporarily(
  element: SNElement,
  capability: Capability,
  reason: Reason,
): void {
  const now = performance.now();
  const until = now + TIMEOUT;
  if ((capability.reasons.get(reason) ?? 0) > until) return;
  capability.reasons.set(reason, until);
  if (capability.timer == null || capability.timer.at - now < TIMEOUT)
    startTimer(element, capability, reason, TIMEOUT);
  announce(element, capability);
}

function enableAfterDelay(
  element: SNElement,
  capability: Capability,
  reason: Reason,
  delay: number,
): void {
  if (!capability.reasons.has(reason)) return;
  capability.reasons.set(reason, performance.now() + delay);
  refreshReasons(element, capability);
}

function refreshReasons(element: SNElement, capability: Capability): void {
  const now = performance.now();
  let latest: [Reason, number] | null = null;
  for (const [reason, until] of capability.reasons) {
    if (until <= now + 1) {
      capability.reasons.delete(reason);
      continue;
    }
    if (until === Infinity) {
      stopTimer(capability);
      announce(element, capability);
      return;
    }
    if (latest == null || until > latest[1]) latest = [reason, until];
  }
  if (latest == null) stopTimer(capability);
  else startTimer(element, capability, latest[0], latest[1] - now);
  announce(element, capability);
}

function isClickingEnabled(capability: Capability): boolean {
  if (!capability.isRegistered) return false;
  const now = performance.now();
  for (const [reason, until] of capability.reasons)
    if (until < now) capability.reasons.delete(reason);
  return capability.reasons.size === 0;
}

type Box = { x: number; y: number; width: number; height: number };

function intersect(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

function viewport(): Box {
  const [width = 0, height = 0] = nativeHost()?.viewport?.() ?? [];
  return { x: 0, y: 0, width, height };
}

function viewportRect(element: SNElement): string {
  const box = intersect(element.getBoundingClientRect(), viewport());
  if (box == null) return "0 0 0 0";
  const left = Math.floor(box.x);
  const top = Math.floor(box.y);
  return `${left} ${top} ${Math.ceil(box.x + box.width) - left} ${Math.ceil(box.y + box.height) - top}`;
}

function ancestors(element: SNElement): Array<SNElement> {
  const found: Array<SNElement> = [];
  for (
    let current = slots(element).parent;
    current instanceof SNElement;
    current = slots(current).parent
  )
    found.push(current);
  return found;
}

function isDistortingTransform(value: string): boolean {
  if (value === "" || value === "none") return false;
  if (value.startsWith("matrix3d(")) return true;
  const parts = /^matrix\(([^)]*)\)$/.exec(value)?.[1]?.split(",").map(Number);
  if (parts == null) return true;
  const [, b = 0, c = 0] = parts;
  return b !== 0 || c !== 0;
}

function visibleArea(element: SNElement, inner: Box): Box | null {
  let visible: Box | null = intersect(inner, viewport());
  for (const ancestor of ancestors(element)) {
    if (ancestor === html || visible == null) continue;
    const overflow = `${computed(ancestor, "overflow-x")} ${computed(ancestor, "overflow-y")}`;
    if (/hidden|scroll|auto|clip/.test(overflow))
      visible = intersect(visible, ancestor.getBoundingClientRect());
  }
  return visible;
}

function isDistorted(element: SNElement): boolean {
  for (const ancestor of [element, ...ancestors(element)])
    if (
      computed(ancestor, "opacity") !== "1" ||
      computed(ancestor, "filter") !== "none" ||
      isDistortingTransform(computed(ancestor, "transform"))
    )
      return true;
  return false;
}

function inset(box: Box): Box {
  return {
    x: box.x + MARGIN,
    y: box.y + MARGIN,
    width: box.width - MARGIN * 2,
    height: box.height - MARGIN * 2,
  };
}

function isCovered(element: SNElement): boolean {
  let isSampled = false;
  for (const rect of element.getClientRects()) {
    const inner = inset(rect);
    if (inner.width <= 0 || inner.height <= 0) continue;
    isSampled = true;
    const xs = [
      inner.x + 0.5,
      inner.x + inner.width / 2,
      inner.x + inner.width - 0.5,
    ];
    const ys = [
      inner.y + 0.5,
      inner.y + inner.height / 2,
      inner.y + inner.height - 0.5,
    ];
    for (const x of xs)
      for (const y of ys) {
        const hit = document.elementFromPoint(x, y);
        if (hit !== element && (hit == null || !element.contains(hit)))
          return true;
      }
  }
  return !isSampled;
}

function visibilityOf(element: SNElement): Visibility {
  const inner = inset(element.getBoundingClientRect());
  if (inner.width <= 0 || inner.height <= 0) return "clipped";
  const visible = visibleArea(element, inner);
  if (
    visible == null ||
    visible.width * visible.height < inner.width * inner.height - 0.5
  )
    return "clipped";
  return isDistorted(element) || isCovered(element) ? "occluded" : "visible";
}

function parseColor(value: string): [number, number, number, number] | null {
  const match = /^rgba?\(([^)]*)\)$/.exec(value.trim());
  if (match == null) return null;
  const parts = (match[1] ?? "").split(/[\s,/]+/).filter((part) => part !== "");
  const [r = 0, g = 0, b = 0, a = 1] = parts.map(Number);
  return [r / 255, g / 255, b / 255, a];
}

function linear(channel: number): number {
  return channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]: [number, number, number, number]): number {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function isMasked(element: SNElement): boolean {
  for (const ancestor of [element, ...ancestors(element)]) {
    const mask = computed(ancestor, "mask-image");
    if (mask !== "" && mask !== "none") return true;
  }
  return false;
}

function isStyleValid(element: SNElement): boolean {
  const display = computed(element, "display");
  if (
    display === "" ||
    display === "none" ||
    INVALID_DISPLAYS.has(display) ||
    display.includes("table")
  )
    return false;
  const color = parseColor(computed(element, "color"));
  const background = parseColor(computed(element, "background-color"));
  if (
    color == null ||
    background == null ||
    color[3] !== 1 ||
    background[3] !== 1
  )
    return false;
  const [light = 0, dark = 0] = [
    luminance(color),
    luminance(background),
  ].toSorted((a, b) => b - a);
  if ((light + 0.05) / (dark + 0.05) < CONTRAST) return false;
  const size = Number(computed(element, "font-size").replace("px", ""));
  const [smallest = 0, largest = 0] = FONT_SIZES;
  return size >= smallest && size <= largest;
}

function isRendered(element: SNElement): boolean {
  return (
    element.getClientRects().length > 0 &&
    computed(element, "visibility") === "visible"
  );
}

function checkStyle(
  element: SNElement,
  capability: Capability,
  hasBox: boolean,
): void {
  const isValid =
    hasBox &&
    isStyleValid(element) &&
    !(capability.isPainted && isMasked(element));
  if (isValid && isValid === capability.isStyleValid) return;
  capability.isStyleValid = isValid;
  if (isValid) enableAfterDelay(element, capability, "style_invalid", TIMEOUT);
  else if (capability.reasons.get("style_invalid") !== Infinity)
    disableIndefinitely(element, capability, "style_invalid");
}

function scheduleVisibility(element: SNElement, capability: Capability): void {
  if (capability.check != null) return;
  capability.check = setTimeout(() => {
    capability.check = null;
    if (!element.isConnected || !capability.hasBox) return;
    capability.isPainted = true;
    checkStyle(element, capability, true);
    observeVisibility(element, capability);
  }, VISIBILITY_DELAY);
}

function observeVisibility(element: SNElement, capability: Capability): void {
  const next = visibilityOf(element);
  if (next === capability.visibility) return;
  capability.visibility = next;
  if (next === "visible") {
    const attached = capability.reasons.get("recently_attached");
    const now = performance.now();
    const delay = attached != null && attached > now ? attached - now : TIMEOUT;
    enableAfterDelay(
      element,
      capability,
      "intersection_occluded_or_distorted",
      delay,
    );
    enableAfterDelay(
      element,
      capability,
      "intersection_out_of_viewport_or_clipped",
      delay,
    );
    return;
  }
  disableIndefinitely(
    element,
    capability,
    next === "occluded"
      ? "intersection_occluded_or_distorted"
      : "intersection_out_of_viewport_or_clipped",
  );
}

function connected(element: SNElement, capability: Capability): void {
  capability.isConnected = true;
  const generation = capability.generation;
  void sourceState("geolocation", "prompt").then((status) => {
    if (generation !== capability.generation || !capability.isConnected) return;
    updateStatus(element, capability, status);
  });
}

function disconnected(element: SNElement, capability: Capability): void {
  capability.isConnected = false;
  capability.hasBox = false;
  capability.generation += 1;
  capability.status = null;
  capability.rect = null;
  capability.isRegistered = false;
  capability.visibility = "visible";
  capability.reasons.clear();
  stopTimer(capability);
  if (capability.check != null) clearTimeout(capability.check);
  capability.check = null;
  setGranted(element, false);
}

function attached(element: SNElement, capability: Capability): void {
  capability.hasBox = true;
  capability.rect = "0 0 0 0";
  capability.isPainted = false;
  disableTemporarily(element, capability, "recently_attached");
  observeVisibility(element, capability);
}

function register(element: SNElement, capability: Capability): void {
  const generation = capability.generation;
  setTimeout(() => {
    if (generation !== capability.generation || !capability.hasBox) return;
    capability.isRegistered = true;
    announce(element, capability);
  }, 0);
}

function trackRect(element: SNElement, capability: Capability): void {
  const rect = viewportRect(element);
  if (capability.rect != null && capability.rect !== rect)
    disableTemporarily(element, capability, "intersection_changed");
  capability.rect = rect;
  scheduleVisibility(element, capability);
}

function trackRegistration(
  element: SNElement,
  capability: Capability,
  isShown: boolean,
): void {
  if (isShown && !capability.isRegistered) register(element, capability);
  else if (!isShown && capability.isRegistered) {
    capability.isRegistered = false;
    announce(element, capability);
  }
}

function refresh(element: SNElement): void {
  if (slots(element).namespaceURI !== "http://www.w3.org/1999/xhtml") return;
  const capability = capabilityOf(element);
  if (!element.isConnected) {
    if (capability.isConnected) disconnected(element, capability);
    return;
  }
  if (!capability.isConnected) connected(element, capability);
  const hasBox = element.getClientRects().length > 0;
  if (hasBox && !capability.hasBox) attached(element, capability);
  else if (!hasBox && capability.hasBox) {
    capability.hasBox = false;
    capability.rect = null;
  }
  checkStyle(element, capability, hasBox);
  if (hasBox) trackRect(element, capability);
  trackRegistration(element, capability, hasBox && isRendered(element));
  if (capability.isAutolocating) autolocate(element, capability, false);
}

function attributeChanged(
  element: SNElement,
  name: string,
  value: string | null,
): void {
  const capability = capabilityOf(element);
  if (name === "accuracymode") {
    const isPrecise = value?.toLowerCase() === "precise";
    if (isPrecise !== capability.isPrecise) {
      capability.isPrecise = isPrecise;
      disableTemporarily(element, capability, "attribute_changed");
    }
  } else if (name === "watch" && value == null) clearWatch(capability);
  else if (name === "autolocate") {
    capability.isAutolocating = value != null;
    if (value != null) autolocate(element, capability, false);
  }
}

function refreshAll(): void {
  if (installed.isRefreshing) return;
  installed.isRefreshing = true;
  try {
    for (const element of elements) refresh(element);
  } finally {
    installed.isRefreshing = false;
  }
}

function isRenderedNow(element: SNElement): boolean {
  return element.isConnected && isRendered(element);
}

function canAutolocate(element: SNElement, capability: Capability): boolean {
  if (capability.didAutolocate || capability.status !== "granted") return false;
  return isRenderedNow(element);
}

function autolocate(
  element: SNElement,
  capability: Capability,
  isForced: boolean,
): void {
  if (
    !isForced &&
    (!canAutolocate(element, capability) || capability.didAutolocate)
  )
    return;
  capability.didAutolocate = true;
  locate(element, capability);
}

function settle(
  element: SNElement,
  capability: Capability,
  position: unknown,
  error: unknown,
): void {
  capability.position = position;
  capability.error = error;
  queue(element, "location");
}

function locate(element: SNElement, capability: Capability): void {
  const { geolocation } = installed;
  if (geolocation == null) return;
  const success = (position: unknown): void => {
    settle(element, capability, position, null);
  };
  const failure = (error: unknown): void => {
    settle(element, capability, null, error);
  };
  if (element.hasAttribute("watch")) {
    clearWatch(capability);
    capability.watchId = geolocation.watchPosition(success, failure, OPTIONS);
  } else geolocation.getCurrentPosition(success, failure, OPTIONS);
}

function clearWatch(capability: Capability): void {
  if (capability.watchId === 0) return;
  installed.geolocation?.clearWatch(capability.watchId);
  capability.watchId = 0;
}

function updateStatus(
  element: SNElement,
  capability: Capability,
  status: PermissionState,
): void {
  const isChanged = capability.status !== status;
  capability.status = status;
  capability.initial ??= status;
  setGranted(element, status === "granted");
  if (!isChanged) return;
  if (status !== "granted") {
    clearWatch(capability);
    return;
  }
  if (capability.isAutolocating)
    autolocate(element, capability, capability.pending != null);
  else if (capability.pending != null) locate(element, capability);
}

async function prompt(
  element: SNElement,
  capability: Capability,
): Promise<void> {
  capability.pending = performance.now();
  const generation = capability.generation;
  let result: PermissionState;
  if (capability.status === "denied") {
    await openPermissionSettings();
    result = "prompt";
  } else result = await sourceRequest("geolocation", "prompt");
  if (generation !== capability.generation) return;
  if (result !== "prompt") updateStatus(element, capability, result);
  capability.pending = null;
  dispatchNow(element, result === "prompt" ? "promptdismiss" : "promptaction");
}

function dispatchNow(element: SNElement, type: string): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  trust(event);
  dispatch(element, event);
}

function activate(element: SNElement, event: { isTrusted: boolean }): void {
  if (!event.isTrusted) return;
  const capability = capabilityOf(element);
  if (
    capability.pending != null &&
    performance.now() - capability.pending < TIMEOUT
  )
    return;
  refreshAll();
  if (!isRenderedNow(element) || !isClickingEnabled(capability)) return;
  if (capability.status === "granted") {
    if (capability.isAutolocating) autolocate(element, capability, true);
    else locate(element, capability);
    return;
  }
  void prompt(element, capability);
}

function self(value: unknown): SNElement {
  if (!(value instanceof SNElement) || slots(value).tag !== "geolocation")
    throw new TypeError("Illegal invocation");
  return value;
}

function permissionsChanged(name: string | null): void {
  if (name != null && name !== "geolocation") return;
  for (const element of elements) {
    const capability = capabilities.get(element);
    if (capability?.isConnected !== true) continue;
    const generation = capability.generation;
    void sourceState("geolocation", "prompt").then((status) => {
      if (generation !== capability.generation) return;
      updateStatus(element, capability, status);
    });
  }
}

class GeolocationMembers {
  get accuracymode(): string {
    return slots(self(this)).attributes.get("accuracymode") ?? "";
  }

  set accuracymode(value: unknown) {
    self(this).setAttribute("accuracymode", String(value));
  }

  get autolocate(): boolean {
    return self(this).hasAttribute("autolocate");
  }

  set autolocate(value: unknown) {
    self(this).toggleAttribute("autolocate", Boolean(value));
  }

  get watch(): boolean {
    return self(this).hasAttribute("watch");
  }

  set watch(value: unknown) {
    self(this).toggleAttribute("watch", Boolean(value));
  }

  get position(): unknown {
    return capabilities.get(self(this))?.position ?? null;
  }

  get error(): unknown {
    return capabilities.get(self(this))?.error ?? null;
  }

  get isValid(): boolean {
    return capabilities.get(self(this))?.valid.isValid ?? false;
  }

  get invalidReason(): string {
    return capabilities.get(self(this))?.valid.reason ?? "";
  }

  get initialPermissionStatus(): PermissionState {
    return capabilities.get(self(this))?.initial ?? "prompt";
  }

  get permissionStatus(): PermissionState {
    return capabilities.get(self(this))?.status ?? "prompt";
  }
}

export function installGeolocationElement(
  geolocation: Geolocator,
): Record<string, unknown> {
  installed.geolocation = geolocation;
  const type = interfaces.register("HTMLGeolocationElement", "geolocation");
  if (capabilityHooks.activate == null) {
    const members: PropertyDescriptorMap = handlerDescriptors(
      EVENTS,
      "HTMLGeolocationElement",
    );
    const own = Object.getOwnPropertyDescriptors(GeolocationMembers.prototype);
    for (const [name, descriptor] of Object.entries(own))
      if (name !== "constructor") members[name] = descriptor;
    for (const [name, descriptor] of Object.entries(members))
      Object.defineProperty(type.prototype, name, {
        ...descriptor,
        enumerable: true,
      });
    onLayout(refreshAll);
    watchPermissions(permissionsChanged);
  }
  capabilityHooks.activate = activate;
  capabilityHooks.attributeChanged = attributeChanged;
  return { HTMLGeolocationElement: type };
}
