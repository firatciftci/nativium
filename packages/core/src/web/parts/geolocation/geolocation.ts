import type {
  GeolocationFailure,
  GeolocationReading,
} from "#web/geolocation.native";
import { hasFamily, useFamily } from "#native/linked";
import { sourceRequest, sourceState } from "#native/permissions";
import { held } from "#web/callback-realms";
import { missingArguments, report } from "#web/events";
import Native from "#web/geolocation.native";
import { idl, slotted } from "#web/idl";
import { whenActivated } from "#web/prerender";
import { installGeolocationElement } from "./element.ts";

const INTERNAL = Symbol("geolocation");
const MAX_UNSIGNED_LONG = 0xff_ff_ff_ff;
const MAX_DELAY = 0x7f_ff_ff_ff;

function illegal(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

type CoordinatesData = {
  latitude: number;
  longitude: number;
  altitude: number | null;
  accuracy: number;
  altitudeAccuracy: number | null;
  heading: number | null;
  speed: number | null;
};

const coordinates = slotted<CoordinatesData>();

export class GeolocationCoordinates {
  constructor(...args: Array<unknown>) {
    const [token, data] = args;
    if (token !== INTERNAL) throw illegal("GeolocationCoordinates");
    coordinates.slots.set(this, data as CoordinatesData);
  }

  get latitude(): number {
    return coordinates.slot(this).latitude;
  }

  get longitude(): number {
    return coordinates.slot(this).longitude;
  }

  get altitude(): number | null {
    return coordinates.slot(this).altitude;
  }

  get accuracy(): number {
    return coordinates.slot(this).accuracy;
  }

  get altitudeAccuracy(): number | null {
    return coordinates.slot(this).altitudeAccuracy;
  }

  get heading(): number | null {
    return coordinates.slot(this).heading;
  }

  get speed(): number | null {
    return coordinates.slot(this).speed;
  }

  toJSON(): Record<string, number | null> {
    const data = coordinates.slot(this);
    return {
      accuracy: data.accuracy,
      latitude: data.latitude,
      longitude: data.longitude,
      altitude: data.altitude,
      altitudeAccuracy: data.altitudeAccuracy,
      heading: data.heading,
      speed: data.speed,
    };
  }
}

idl(GeolocationCoordinates);

const positions = slotted<{
  coords: GeolocationCoordinates;
  timestamp: number;
}>();

export class GeolocationPosition {
  constructor(...args: Array<unknown>) {
    const [token, coords, timestamp] = args;
    if (token !== INTERNAL) throw illegal("GeolocationPosition");
    positions.slots.set(this, {
      coords: coords as GeolocationCoordinates,
      timestamp: timestamp as number,
    });
  }

  get coords(): GeolocationCoordinates {
    return positions.slot(this).coords;
  }

  get timestamp(): number {
    return positions.slot(this).timestamp;
  }

  toJSON(): Record<string, unknown> {
    const { coords, timestamp } = positions.slot(this);
    return { timestamp, coords: coords.toJSON() };
  }
}

idl(GeolocationPosition);

const PERMISSION_DENIED = 1;
const POSITION_UNAVAILABLE = 2;
const TIMEOUT = 3;

const failures = slotted<{ code: number; message: string }>();

export class GeolocationPositionError {
  constructor(...args: Array<unknown>) {
    const [token, code, message] = args;
    if (token !== INTERNAL) throw illegal("GeolocationPositionError");
    failures.slots.set(this, {
      code: code as number,
      message: message as string,
    });
  }

  get code(): number {
    return failures.slot(this).code;
  }

  get message(): string {
    return failures.slot(this).message;
  }
}

idl(GeolocationPositionError, {
  PERMISSION_DENIED,
  POSITION_UNAVAILABLE,
  TIMEOUT,
});

type Options = {
  enableHighAccuracy: boolean;
  maximumAge: number;
  timeout: number;
};

type Notifier = {
  success: (position: GeolocationPosition) => void;
  failure: ((error: GeolocationPositionError) => void) | null;
  options: Options;
  timer: ReturnType<typeof setTimeout> | null;
  deadline: number;
  remaining: number | null;
  isUsingCache: boolean;
  hasRun: boolean;
};

const state: {
  oneShots: Set<Notifier>;
  watchers: Map<number, Notifier>;
  last: GeolocationPosition | null;
  isConnected: boolean;
  isAsking: boolean;
  isUpdating: boolean;
  isHighAccuracy: boolean;
  isHidden: boolean;
  isListening: boolean;
  nextId: number;
  generation: number;
} = {
  oneShots: new Set(),
  watchers: new Map(),
  last: null,
  isConnected: false,
  isAsking: false,
  isUpdating: false,
  isHighAccuracy: false,
  isHidden: false,
  isListening: false,
  nextId: 1,
  generation: 0,
};

function hasListeners(): boolean {
  return state.oneShots.size > 0 || state.watchers.size > 0;
}

function invoke(
  callback: ((value: never) => void) | null,
  value: unknown,
): void {
  if (callback == null) return;
  try {
    Reflect.apply(callback, undefined, [value]);
  } catch (error) {
    report(error);
  }
}

function runSuccess(notifier: Notifier, position: GeolocationPosition): void {
  notifier.hasRun = true;
  invoke(notifier.success, position);
}

function runFailure(notifier: Notifier, error: GeolocationPositionError): void {
  notifier.hasRun = true;
  invoke(notifier.failure, error);
}

function positionError(
  code: number,
  message: string,
): GeolocationPositionError {
  return new GeolocationPositionError(INTERNAL, code, message);
}

function stopTimer(notifier: Notifier): void {
  if (notifier.timer == null) return;
  clearTimeout(notifier.timer);
  notifier.timer = null;
  notifier.remaining = Math.max(0, notifier.deadline - performance.now());
}

function schedule(notifier: Notifier, delay: number): void {
  if (notifier.timer != null) clearTimeout(notifier.timer);
  notifier.deadline = performance.now() + delay;
  notifier.timer =
    delay > MAX_DELAY
      ? null
      : setTimeout(() => {
          timerFired(notifier);
        }, delay);
}

function startTimer(notifier: Notifier): void {
  const delay = notifier.remaining ?? notifier.options.timeout;
  notifier.remaining = null;
  schedule(notifier, delay);
}

function useCache(notifier: Notifier): void {
  notifier.isUsingCache = true;
  schedule(notifier, 0);
}

function isOwned(notifier: Notifier): boolean {
  if (state.oneShots.has(notifier)) return true;
  for (const watcher of state.watchers.values())
    if (watcher === notifier) return true;
  return false;
}

function timerFired(notifier: Notifier): void {
  notifier.timer = null;
  if (!isOwned(notifier)) return;
  if (notifier.isUsingCache) {
    notifier.isUsingCache = false;
    if (state.last != null) runSuccess(notifier, state.last);
    state.oneShots.delete(notifier);
    if (hasListeners()) update();
    else stopUpdating();
    return;
  }
  runFailure(notifier, positionError(TIMEOUT, "Timeout expired"));
  state.oneShots.delete(notifier);
  if (!hasListeners()) stopUpdating();
}

function hasSuitableCache(options: Options): boolean {
  const { last } = state;
  if (last == null || options.maximumAge === 0) return false;
  return last.timestamp > Date.now() - options.maximumAge;
}

function stopTimers(): void {
  for (const notifier of state.oneShots) stopTimer(notifier);
  for (const notifier of state.watchers.values()) stopTimer(notifier);
}

function startTimers(): void {
  const pending = [
    ...state.oneShots,
    ...[...state.watchers.values()].filter((notifier) => !notifier.hasRun),
  ];
  for (const notifier of pending)
    if (notifier.isUsingCache || hasSuitableCache(notifier.options))
      useCache(notifier);
    else startTimer(notifier);
}

function stopUpdating(): void {
  state.generation += 1;
  if (state.isUpdating) Native.stop();
  state.isUpdating = false;
  state.isConnected = false;
  state.isAsking = false;
  state.isHighAccuracy = false;
  stopTimers();
}

function isHighAccuracyWanted(): boolean {
  for (const notifier of state.oneShots)
    if (notifier.options.enableHighAccuracy) return true;
  for (const notifier of state.watchers.values())
    if (notifier.options.enableHighAccuracy) return true;
  return false;
}

function update(): void {
  if (state.isHidden) return;
  if (!state.isConnected) {
    if (!state.isAsking) connect();
    return;
  }
  const isHighAccuracy = isHighAccuracyWanted();
  if (state.isUpdating && isHighAccuracy === state.isHighAccuracy) return;
  state.isHighAccuracy = isHighAccuracy;
  state.isUpdating = true;
  Native.start(isHighAccuracy);
}

function connect(): void {
  state.isAsking = true;
  const { generation } = state;
  void (async () => {
    let permission = await sourceState("geolocation", "prompt");
    if (permission === "prompt")
      permission = await sourceRequest("geolocation", "prompt");
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (generation !== state.generation) return;
    state.isAsking = false;
    if (permission === "granted") {
      state.isConnected = true;
      if (hasListeners()) update();
      else stopUpdating();
      return;
    }
    state.last = null;
    handleError(
      positionError(PERMISSION_DENIED, "User denied Geolocation"),
      true,
    );
  })();
}

function handleError(error: GeolocationPositionError, isFatal: boolean): void {
  if (isFatal) stopTimers();
  const oneShots = [...state.oneShots];
  state.oneShots = new Set();
  const watchers = [...state.watchers.values()];
  if (isFatal) state.watchers.clear();
  for (const notifier of [...oneShots, ...watchers])
    if (isFatal || !notifier.isUsingCache) runFailure(notifier, error);
  if (!hasListeners()) stopUpdating();
  if (isFatal) return;
  for (const notifier of oneShots)
    if (notifier.isUsingCache) state.oneShots.add(notifier);
    else stopTimer(notifier);
}

function isValid(reading: GeolocationReading): boolean {
  return (
    reading.latitude >= -90 &&
    reading.latitude <= 90 &&
    reading.longitude >= -180 &&
    reading.longitude <= 180 &&
    reading.accuracy >= 0
  );
}

function position(reading: GeolocationReading): GeolocationPosition {
  const { altitude, altitudeAccuracy, heading, speed } = reading;
  const coords = new GeolocationCoordinates(INTERNAL, {
    latitude: reading.latitude,
    longitude: reading.longitude,
    altitude: altitude != null && altitude > -10_000 ? altitude : null,
    accuracy: reading.accuracy,
    altitudeAccuracy:
      altitudeAccuracy != null && altitudeAccuracy >= 0
        ? altitudeAccuracy
        : null,
    heading: heading != null && heading >= 0 && heading <= 360 ? heading : null,
    speed: speed != null && speed >= 0 ? speed : null,
  });
  return new GeolocationPosition(
    INTERNAL,
    coords,
    Math.floor(reading.timestamp),
  );
}

function positioned(reading: GeolocationReading): void {
  if (!state.isUpdating || state.isHidden || !isValid(reading)) return;
  const next = position(reading);
  state.last = next;
  stopTimers();
  const oneShots = [...state.oneShots];
  state.oneShots = new Set();
  const watchers = [...state.watchers.values()];
  for (const notifier of [...oneShots, ...watchers]) runSuccess(notifier, next);
  if (!hasListeners()) stopUpdating();
}

function failed(failure: GeolocationFailure): void {
  if (!state.isUpdating || state.isHidden) return;
  if (failure.isDenied) {
    state.last = null;
    handleError(
      positionError(PERMISSION_DENIED, "User denied Geolocation"),
      true,
    );
    return;
  }
  handleError(positionError(POSITION_UNAVAILABLE, failure.message), false);
}

const OPTIONS = "The provided value is not of type 'PositionOptions'.";

function clamped(value: unknown, key: string, method: string): number {
  const fail = (message: string): TypeError =>
    new TypeError(
      `Failed to execute '${method}' on 'Geolocation': Failed to read the '${key}' property from 'PositionOptions': ${message}`,
    );
  if (typeof value === "symbol")
    throw fail("Cannot convert a Symbol value to a number");
  if (typeof value === "bigint")
    throw fail("Cannot convert a BigInt value to a number");
  const number = Number(value);
  if (Number.isNaN(number)) return 0;
  const bounded = Math.min(Math.max(number, 0), MAX_UNSIGNED_LONG);
  const floor = Math.floor(bounded);
  const fraction = bounded - floor;
  if (fraction > 0.5 || (fraction === 0.5 && floor % 2 === 1)) return floor + 1;
  return floor;
}

function readOptions(value: unknown, method: string): Options {
  if (value == null)
    return {
      enableHighAccuracy: false,
      maximumAge: 0,
      timeout: MAX_UNSIGNED_LONG,
    };
  if (typeof value !== "object" && typeof value !== "function")
    throw new TypeError(
      `Failed to execute '${method}' on 'Geolocation': ${OPTIONS}`,
    );
  const enableHighAccuracy: unknown = Reflect.get(value, "enableHighAccuracy");
  const maximumAge: unknown = Reflect.get(value, "maximumAge");
  const maximum =
    maximumAge === undefined ? 0 : clamped(maximumAge, "maximumAge", method);
  const timeout: unknown = Reflect.get(value, "timeout");
  return {
    enableHighAccuracy: Boolean(enableHighAccuracy),
    maximumAge: maximum,
    timeout:
      timeout === undefined
        ? MAX_UNSIGNED_LONG
        : clamped(timeout, "timeout", method),
  };
}

function notifierOf(args: Array<unknown>, method: string): Notifier {
  if (args.length === 0) throw missingArguments("Geolocation", 1, 0, method);
  const [success, failure, options] = args;
  if (typeof success !== "function")
    throw new TypeError(
      `Failed to execute '${method}' on 'Geolocation': parameter 1 is not of type 'Function'.`,
    );
  if (failure != null && typeof failure !== "function")
    throw new TypeError(
      `Failed to execute '${method}' on 'Geolocation': parameter 2 is not of type 'Function'.`,
    );
  return {
    success: held(success as Notifier["success"]),
    failure:
      failure == null
        ? null
        : held(failure as NonNullable<Notifier["failure"]>),
    options: readOptions(options, method),
    timer: null,
    deadline: 0,
    remaining: null,
    isUsingCache: false,
    hasRun: false,
  };
}

function startRequest(notifier: Notifier): void {
  if (state.isHidden) return;
  if (hasSuitableCache(notifier.options)) {
    useCache(notifier);
    return;
  }
  startTimer(notifier);
  update();
}

const geolocations = slotted<object>();

export class Geolocation {
  constructor(...args: Array<unknown>) {
    if (args[0] !== INTERNAL) throw illegal("Geolocation");
    geolocations.slots.set(this, {});
  }

  getCurrentPosition(...args: Array<unknown>): void {
    geolocations.slot(this);
    const notifier = notifierOf(args, "getCurrentPosition");
    state.oneShots.add(notifier);
    whenActivated(() => {
      if (state.oneShots.has(notifier)) startRequest(notifier);
    });
  }

  watchPosition(...args: Array<unknown>): number {
    geolocations.slot(this);
    const notifier = notifierOf(args, "watchPosition");
    const id = state.nextId;
    state.nextId = id >= 0x7f_ff_ff_ff ? 1 : id + 1;
    state.watchers.set(id, notifier);
    whenActivated(() => {
      if (state.watchers.get(id) === notifier) startRequest(notifier);
    });
    return id;
  }

  clearWatch(...args: Array<unknown>): void {
    geolocations.slot(this);
    if (args.length === 0)
      throw missingArguments("Geolocation", 1, 0, "clearWatch");
    const id = Int32Array.of(Number(args[0]))[0] ?? 0;
    if (id <= 0) return;
    const notifier = state.watchers.get(id);
    if (notifier == null) return;
    stopTimer(notifier);
    state.watchers.delete(id);
    if (!hasListeners()) stopUpdating();
  }
}

idl(Geolocation);

for (const method of ["getCurrentPosition", "watchPosition", "clearWatch"])
  Object.defineProperty(
    Reflect.get(Geolocation.prototype, method) as object,
    "length",
    { value: 1 },
  );

export function geolocationVisibility(isHidden: boolean): void {
  if (!isLinked() || isHidden === state.isHidden) return;
  state.isHidden = isHidden;
  if (!isHidden && hasListeners()) {
    startTimers();
    update();
  } else stopUpdating();
}

function isLinked(): boolean {
  return hasFamily("geolocation") && Native.supported;
}

const element: { type: unknown } = { type: null };

export function installGeolocation(): Record<string, unknown> {
  if (!isLinked()) return {};
  stopUpdating();
  for (const notifier of state.oneShots) stopTimer(notifier);
  state.oneShots.clear();
  state.watchers.clear();
  state.last = null;
  state.isHidden = false;
  state.nextId = 1;
  if (!state.isListening) {
    Native.on("positioned", positioned);
    Native.on("failed", failed);
    state.isListening = true;
  }
  const geolocation = new Geolocation(INTERNAL);
  element.type = installGeolocationElement(geolocation).HTMLGeolocationElement;
  return {
    get geolocation() {
      useFamily("geolocation");
      return geolocation;
    },
  };
}

export function geolocationInterfaces(): Record<string, unknown> {
  if (!isLinked()) return {};
  return {
    Geolocation,
    GeolocationCoordinates,
    GeolocationPosition,
    GeolocationPositionError,
    HTMLGeolocationElement: element.type,
  };
}
