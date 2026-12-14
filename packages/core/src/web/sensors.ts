import type { PermissionState } from "#native/permissions";
import {
  registerPermission,
  sourceRequest,
  sourceState,
} from "#native/permissions";
import type { SensorKind, SensorSample } from "./sensors.native.ts";
import { orientationAngle } from "./device.ts";
import {
  dispatch,
  DOMException,
  Event,
  EventTarget,
  family,
  finiteDouble,
  missingArguments,
  trust,
  withEventHandlers,
} from "./events.ts";
import { DOMMatrix } from "./geometry.ts";
import { idl, slotted } from "./idl.ts";
import { activated } from "./prerender.ts";
import Sensors from "./sensors.native.ts";

const INTERNAL = Symbol("sensors");
const ACCELERATION_ROUNDING = 0.1;
const ANGLE_ROUNDING = Math.PI / 1800;
const EULER_ROUNDING = 0.1;
const EULER_THRESHOLD = 0.1;
const EPSILON = 1e-8;
const MAX_FREQUENCY = 60;
const DEFAULT_FREQUENCY = 10;
const MIN_FREQUENCY = 1;
const PUMP_FREQUENCY = 60;
const PUMP_INTERVAL = 16;
const SENSOR_NAMES = ["accelerometer", "gyroscope", "magnetometer"];

type Vector = { x: number; y: number; z: number; w: number };
type Reading = Vector & { timestamp: number };
type Consumer = {
  frequency: number;
  read: (raw: SensorSample, isChanged: boolean) => void;
};
type Hub = {
  consumers: Set<Consumer>;
  frequency: number;
  reading: Reading | null;
};

const hubs = new Map<SensorKind, Hub>();
const state = { isListening: false, isHidden: false };

function roundTo(value: number, multiple: number): number {
  const scaled = value / multiple;
  return value < 0
    ? -multiple * Math.floor(-scaled + 0.5)
    : multiple * Math.floor(scaled + 0.5);
}

function roundQuaternion({ x, y, z, w }: Vector): Vector {
  const half = Math.acos(w);
  const rounded = roundTo(half * 2, ANGLE_ROUNDING) / 2;
  if (rounded === 0) return { x: 0, y: 0, z: 0, w: 1 };
  const sine = Math.sin(half);
  const axisX = x / sine;
  const axisY = y / sine;
  const axisZ = z / sine;
  const azimuth = roundTo(Math.atan2(axisX, axisY), ANGLE_ROUNDING);
  const elevation = roundTo(
    Math.atan2(axisZ, Math.hypot(axisX, axisY)),
    ANGLE_ROUNDING,
  );
  const roundedSine = Math.sin(rounded);
  return {
    x: Math.sin(azimuth) * Math.cos(elevation) * roundedSine,
    y: Math.cos(azimuth) * Math.cos(elevation) * roundedSine,
    z: Math.sin(elevation) * roundedSine,
    w: Math.cos(rounded),
  };
}

function isOrientation(kind: SensorKind): boolean {
  return kind === "absolute-orientation" || kind === "relative-orientation";
}

function roundSample(sample: SensorSample): Vector {
  if (isOrientation(sample.kind)) return roundQuaternion(sample);
  const multiple =
    sample.kind === "gyroscope" ? ANGLE_ROUNDING : ACCELERATION_ROUNDING;
  return {
    x: roundTo(sample.x, multiple),
    y: roundTo(sample.y, multiple),
    z: roundTo(sample.z, multiple),
    w: 0,
  };
}

function isSame(a: Vector, b: Vector): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z && a.w === b.w;
}

function received(sample: SensorSample): void {
  const hub = hubs.get(sample.kind);
  if (hub == null) return;
  const next = roundSample(sample);
  const isChanged = hub.reading == null || !isSame(hub.reading, next);
  if (isChanged) hub.reading = { ...next, timestamp: performance.now() };
  for (const consumer of hub.consumers) consumer.read(sample, isChanged);
}

function configure(kind: SensorKind): void {
  const hub = hubs.get(kind);
  if (hub == null || state.isHidden) return;
  const frequency = Math.max(
    ...Array.from(hub.consumers, (consumer) => consumer.frequency),
  );
  if (frequency === hub.frequency) return;
  hub.frequency = frequency;
  Sensors.start(kind, frequency);
}

function subscribe(kind: SensorKind, consumer: Consumer): void {
  if (!state.isListening) {
    state.isListening = true;
    Sensors.on("sampled", received);
  }
  let hub = hubs.get(kind);
  if (hub == null) {
    hub = { consumers: new Set(), frequency: 0, reading: null };
    hubs.set(kind, hub);
  }
  hub.consumers.add(consumer);
  configure(kind);
}

function unsubscribe(kind: SensorKind, consumer: Consumer): void {
  const hub = hubs.get(kind);
  if (!hub?.consumers.delete(consumer)) return;
  if (hub.consumers.size > 0) {
    configure(kind);
    return;
  }
  hubs.delete(kind);
  if (!state.isHidden) Sensors.stop(kind);
}

function permissionNames(kind: SensorKind): Array<string> {
  switch (kind) {
    case "gyroscope": {
      return ["gyroscope"];
    }
    case "absolute-orientation": {
      return SENSOR_NAMES;
    }
    case "relative-orientation": {
      return ["accelerometer", "gyroscope"];
    }
    default: {
      return ["accelerometer"];
    }
  }
}

async function isAllowed(kind: SensorKind): Promise<boolean> {
  for (const name of permissionNames(kind))
    if ((await sourceState(name, "prompt")) === "denied") return false;
  return true;
}

function remapped(kind: SensorKind, reading: Reading): Reading {
  const angle = orientationAngle();
  if (angle === 0) return reading;
  if (isOrientation(kind)) {
    const half = (-angle * Math.PI) / 360;
    const qw = Math.cos(half);
    const qz = Math.sin(half);
    const { x, y, z, w } = reading;
    return {
      x: qw * x + qz * y,
      y: qw * y - qz * x,
      z: qw * z + qz * w,
      w: qw * w - qz * z,
      timestamp: reading.timestamp,
    };
  }
  const cos = Math.round(Math.cos((angle * Math.PI) / 180));
  const sin = Math.round(Math.sin((angle * Math.PI) / 180));
  return {
    ...reading,
    x: reading.x * cos - reading.y * sin,
    y: reading.x * sin + reading.y * cos,
  };
}

function illegal(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

type SensorSlot = {
  kind: SensorKind;
  frequency: number;
  isScreen: boolean;
  phase: "idle" | "activating" | "activated";
  generation: number;
  lastReported: number;
  pending: ReturnType<typeof setTimeout> | null;
  consumer: Consumer | null;
  quaternion: ReadonlyArray<number> | null;
};

const sensors = slotted<SensorSlot>();

function options(
  name: string,
  value: unknown,
): { frequency: number; isScreen: boolean } {
  if (value == null) return { frequency: DEFAULT_FREQUENCY, isScreen: false };
  const dictionary = "SpatialSensorOptions";
  if (typeof value !== "object" && typeof value !== "function")
    throw new TypeError(
      `Failed to construct '${name}': The provided value is not of type '${dictionary}'.`,
    );
  const rawFrequency: unknown = Reflect.get(value, "frequency");
  const frequency =
    rawFrequency === undefined
      ? 0
      : finiteDouble(
          rawFrequency,
          () =>
            `Failed to construct '${name}': Failed to read the 'frequency' property from 'SensorOptions': `,
        );
  const rawFrame: unknown = Reflect.get(value, "referenceFrame");
  const frame = rawFrame === undefined ? "device" : String(rawFrame);
  if (frame !== "device" && frame !== "screen")
    throw new TypeError(
      `Failed to construct '${name}': Failed to read the 'referenceFrame' property from '${dictionary}': The provided value '${frame}' is not a valid enum value of type LocalCoordinateSystem.`,
    );
  return {
    frequency:
      frequency === 0
        ? DEFAULT_FREQUENCY
        : Math.max(MIN_FREQUENCY, Math.min(MAX_FREQUENCY, frequency)),
    isScreen: frame === "screen",
  };
}

function hubReading(sensor: Sensor): Reading | null {
  const slot = sensors.slot(sensor);
  if (slot.phase !== "activated") return null;
  const reading = hubs.get(slot.kind)?.reading ?? null;
  if (reading == null) return null;
  return slot.isScreen ? remapped(slot.kind, reading) : reading;
}

function notifyReading(sensor: Sensor): void {
  const slot = sensors.slot(sensor);
  slot.pending = null;
  const reading = hubs.get(slot.kind)?.reading;
  if (reading == null || slot.phase !== "activated") return;
  slot.lastReported = reading.timestamp;
  slot.quaternion = null;
  const event = new Event("reading");
  trust(event);
  dispatch(sensor, event);
}

function readingChanged(sensor: Sensor): void {
  const slot = sensors.slot(sensor);
  const reading = hubs.get(slot.kind)?.reading;
  if (reading == null || slot.pending != null || slot.phase !== "activated")
    return;
  slot.quaternion = null;
  const wait = 1000 / slot.frequency - (reading.timestamp - slot.lastReported);
  slot.pending = setTimeout(
    () => {
      notifyReading(sensor);
    },
    Math.max(0, wait),
  );
}

function release(slot: SensorSlot): void {
  if (slot.pending != null) clearTimeout(slot.pending);
  slot.pending = null;
  if (slot.consumer != null) unsubscribe(slot.kind, slot.consumer);
  slot.consumer = null;
  slot.lastReported = 0;
}

function failSensor(
  sensor: Sensor,
  generation: number,
  name: string,
  message: string,
): void {
  const slot = sensors.slot(sensor);
  release(slot);
  setTimeout(() => {
    if (slot.generation !== generation || slot.phase === "idle") return;
    slot.phase = "idle";
    const event = new SensorErrorEvent("error", {
      error: new DOMException(message, name),
    });
    trust(event);
    dispatch(sensor, event);
  }, 0);
}

async function activate(sensor: Sensor): Promise<void> {
  const slot = sensors.slot(sensor);
  const { generation } = slot;
  await activated();
  const isPermitted = await isAllowed(slot.kind);
  if (slot.generation !== generation || slot.phase !== "activating") return;
  if (!isPermitted) {
    failSensor(
      sensor,
      generation,
      "NotAllowedError",
      "Permissions to access sensor are not granted",
    );
    return;
  }
  if (!Sensors.has(slot.kind)) {
    failSensor(
      sensor,
      generation,
      "NotReadableError",
      "Could not connect to a sensor",
    );
    return;
  }
  const consumer: Consumer = {
    frequency: slot.frequency,
    read: (_raw, isChanged) => {
      if (isChanged) readingChanged(sensor);
    },
  };
  slot.consumer = consumer;
  subscribe(slot.kind, consumer);
  setTimeout(() => {
    if (slot.generation !== generation || slot.phase !== "activating") return;
    slot.phase = "activated";
    if (hubs.get(slot.kind)?.reading != null) readingChanged(sensor);
    const event = new Event("activate");
    trust(event);
    dispatch(sensor, event);
  }, 0);
}

export class Sensor extends EventTarget {
  declare onerror: ((event: Event) => void) | null;
  declare onreading: ((event: Event) => void) | null;
  declare onactivate: ((event: Event) => void) | null;

  constructor(...args: Array<unknown>) {
    super();
    const [token, kind, frequency, isScreen] = args;
    if (token !== INTERNAL) throw illegal("Sensor");
    sensors.slots.set(this, {
      kind: kind as SensorKind,
      frequency: frequency as number,
      isScreen: isScreen === true,
      phase: "idle",
      generation: 0,
      lastReported: 0,
      pending: null,
      consumer: null,
      quaternion: null,
    });
  }

  get activated(): boolean {
    return sensors.slot(this).phase === "activated";
  }

  get hasReading(): boolean {
    return hubReading(this) != null;
  }

  get timestamp(): number | null {
    return hubReading(this)?.timestamp ?? null;
  }

  start(): void {
    const slot = sensors.slot(this);
    if (slot.phase !== "idle") return;
    slot.phase = "activating";
    slot.generation += 1;
    void activate(this);
  }

  stop(): void {
    const slot = sensors.slot(this);
    if (slot.phase === "idle") return;
    slot.generation += 1;
    release(slot);
    slot.phase = "idle";
  }
}

withEventHandlers(Sensor, ["reading", "activate", "error"]);
idl(Sensor);

function spatial(
  name: string,
  kind: SensorKind,
  value: unknown,
): [symbol, SensorKind, number, boolean] {
  const parsed = options(name, value);
  return [INTERNAL, kind, parsed.frequency, parsed.isScreen];
}

export class Accelerometer extends Sensor {
  constructor(...args: Array<unknown>) {
    super(
      ...(args[0] === INTERNAL
        ? args
        : spatial("Accelerometer", "accelerometer", args[0])),
    );
  }

  get x(): number | null {
    return hubReading(this)?.x ?? null;
  }

  get y(): number | null {
    return hubReading(this)?.y ?? null;
  }

  get z(): number | null {
    return hubReading(this)?.z ?? null;
  }
}

idl(Accelerometer);

export class LinearAccelerationSensor extends Accelerometer {
  constructor(...args: Array<unknown>) {
    super(
      ...spatial("LinearAccelerationSensor", "linear-acceleration", args[0]),
    );
  }
}

idl(LinearAccelerationSensor);

export class GravitySensor extends Accelerometer {
  constructor(...args: Array<unknown>) {
    super(...spatial("GravitySensor", "gravity", args[0]));
  }
}

idl(GravitySensor);

export class Gyroscope extends Sensor {
  constructor(...args: Array<unknown>) {
    super(...spatial("Gyroscope", "gyroscope", args[0]));
  }

  get x(): number | null {
    return hubReading(this)?.x ?? null;
  }

  get y(): number | null {
    return hubReading(this)?.y ?? null;
  }

  get z(): number | null {
    return hubReading(this)?.z ?? null;
  }
}

idl(Gyroscope);

const MATRIX = "Failed to execute 'populateMatrix' on 'OrientationSensor': ";

export class OrientationSensor extends Sensor {
  constructor(...args: Array<unknown>) {
    if (args[0] !== INTERNAL) throw illegal("OrientationSensor");
    super(...args);
  }

  get quaternion(): ReadonlyArray<number> | null {
    const slot = sensors.slot(this);
    const reading = hubReading(this);
    if (reading == null) return null;
    slot.quaternion ??= Object.freeze([
      reading.x,
      reading.y,
      reading.z,
      reading.w,
    ]);
    return slot.quaternion;
  }

  populateMatrix(...args: Array<unknown>): void {
    if (args.length === 0)
      throw new TypeError(`${MATRIX}1 argument required, but only 0 present.`);
    const [target] = args;
    const isArray =
      target instanceof Float32Array || target instanceof Float64Array;
    if (!isArray && !(target instanceof DOMMatrix))
      throw new TypeError(
        `${MATRIX}The provided value is not of type '(DOMMatrix or Float32Array or Float64Array)'.`,
      );
    if (isArray && target.length < 16)
      throw new TypeError(
        `${MATRIX}Target buffer must have at least 16 elements.`,
      );
    const reading = hubReading(this);
    if (reading == null)
      throw new DOMException(
        `${MATRIX}Sensor data is not available.`,
        "NotReadableError",
      );
    const { x, y, z, w } = reading;
    const values = [
      1 - 2 * (y * y + z * z),
      2 * (x * y - z * w),
      2 * (x * z + y * w),
      0,
      2 * (x * y + z * w),
      1 - 2 * (x * x + z * z),
      2 * (y * z - x * w),
      0,
      2 * (x * z - y * w),
      2 * (y * z + x * w),
      1 - 2 * (x * x + y * y),
      0,
      0,
      0,
      0,
      1,
    ];
    if (isArray) {
      target.set(values);
      return;
    }
    for (const [index, value] of values.entries())
      Reflect.set(
        target,
        `m${Math.floor(index / 4) + 1}${(index % 4) + 1}`,
        value,
      );
  }
}

idl(OrientationSensor);

export class AbsoluteOrientationSensor extends OrientationSensor {
  constructor(...args: Array<unknown>) {
    super(
      ...spatial("AbsoluteOrientationSensor", "absolute-orientation", args[0]),
    );
  }
}

idl(AbsoluteOrientationSensor);

export class RelativeOrientationSensor extends OrientationSensor {
  constructor(...args: Array<unknown>) {
    super(
      ...spatial("RelativeOrientationSensor", "relative-orientation", args[0]),
    );
  }
}

idl(RelativeOrientationSensor);

const sensorErrors = family<{ error: DOMException }>("error");

export class SensorErrorEvent extends Event {
  constructor(type: unknown, init: unknown) {
    if (arguments.length < 2)
      throw missingArguments("SensorErrorEvent", 2, arguments.length);
    if (typeof init !== "object" && typeof init !== "function")
      throw new TypeError(
        "Failed to construct 'SensorErrorEvent': The provided value is not of type 'SensorErrorEventInit'.",
      );
    const error: unknown =
      init == null ? undefined : Reflect.get(init, "error");
    const prefix =
      "Failed to construct 'SensorErrorEvent': Failed to read the 'error' property from 'SensorErrorEventInit': ";
    if (error === undefined)
      throw new TypeError(`${prefix}Required member is undefined.`);
    if (Object.prototype.toString.call(error) !== "[object DOMException]")
      throw new TypeError(
        `${prefix}Failed to convert value to 'DOMException'.`,
      );
    super(String(type), init as EventInit);
    sensorErrors.init(this, { error: error as DOMException });
  }

  get error(): DOMException {
    return sensorErrors.of(this).error;
  }
}

idl(SensorErrorEvent);

type Angles = {
  alpha: number | null;
  beta: number | null;
  gamma: number | null;
};

function nullableDouble(value: unknown, failure: () => string): number | null {
  return value == null ? null : finiteDouble(value, failure);
}

function dictionaryOf(
  value: unknown,
  failure: () => string,
  name: string,
): object | null {
  if (value == null) return null;
  if (typeof value !== "object" && typeof value !== "function")
    throw new TypeError(
      `${failure()}The provided value is not of type '${name}'.`,
    );
  return value;
}

const orientations = family<Angles & { absolute: boolean }>("absolute");

export class DeviceOrientationEvent extends Event {
  static async requestPermission(): Promise<PermissionState> {
    return requestSensors();
  }

  constructor(type: unknown, ...rest: Array<unknown>) {
    const [init] = rest;
    if (arguments.length === 0)
      throw missingArguments("DeviceOrientationEvent", 1, 0);
    const prefix = "Failed to construct 'DeviceOrientationEvent': ";
    const dictionary = dictionaryOf(
      init,
      () => prefix,
      "DeviceOrientationEventInit",
    );
    super(String(type), dictionary ?? {});
    const read = (key: string): unknown =>
      dictionary == null ? undefined : Reflect.get(dictionary, key);
    const angle = (key: string): number | null =>
      nullableDouble(
        read(key),
        () =>
          `${prefix}Failed to read the '${key}' property from 'DeviceOrientationEventInit': `,
      );
    const isAbsolute = Boolean(read("absolute"));
    orientations.init(this, {
      absolute: isAbsolute,
      alpha: angle("alpha"),
      beta: angle("beta"),
      gamma: angle("gamma"),
    });
  }

  get alpha(): number | null {
    return orientations.of(this).alpha;
  }

  get beta(): number | null {
    return orientations.of(this).beta;
  }

  get gamma(): number | null {
    return orientations.of(this).gamma;
  }

  get absolute(): boolean {
    return orientations.of(this).absolute;
  }
}

idl(DeviceOrientationEvent);

type Axes = { x: number | null; y: number | null; z: number | null };
const accelerations = slotted<Axes>();

export class DeviceMotionEventAcceleration {
  constructor(...args: Array<unknown>) {
    const [token, axes] = args as [symbol?, Axes?];
    if (token !== INTERNAL || axes == null)
      throw illegal("DeviceMotionEventAcceleration");
    accelerations.slots.set(this, axes);
  }

  get x(): number | null {
    return accelerations.slot(this).x;
  }

  get y(): number | null {
    return accelerations.slot(this).y;
  }

  get z(): number | null {
    return accelerations.slot(this).z;
  }
}

idl(DeviceMotionEventAcceleration);

const rotations = slotted<Angles>();

export class DeviceMotionEventRotationRate {
  constructor(...args: Array<unknown>) {
    const [token, angles] = args as [symbol?, Angles?];
    if (token !== INTERNAL || angles == null)
      throw illegal("DeviceMotionEventRotationRate");
    rotations.slots.set(this, angles);
  }

  get alpha(): number | null {
    return rotations.slot(this).alpha;
  }

  get beta(): number | null {
    return rotations.slot(this).beta;
  }

  get gamma(): number | null {
    return rotations.slot(this).gamma;
  }
}

idl(DeviceMotionEventRotationRate);

type Motion = {
  acceleration: DeviceMotionEventAcceleration | null;
  accelerationIncludingGravity: DeviceMotionEventAcceleration | null;
  rotationRate: DeviceMotionEventRotationRate | null;
  interval: number;
};

const motions = family<Motion>("interval");

export class DeviceMotionEvent extends Event {
  static async requestPermission(): Promise<PermissionState> {
    return requestSensors();
  }

  constructor(type: unknown, ...rest: Array<unknown>) {
    const [init] = rest;
    if (arguments.length === 0)
      throw missingArguments("DeviceMotionEvent", 1, 0);
    const prefix = "Failed to construct 'DeviceMotionEvent': ";
    const dictionary = dictionaryOf(
      init,
      () => prefix,
      "DeviceMotionEventInit",
    );
    super(String(type), dictionary ?? {});
    const read = (from: object | null, key: string): unknown =>
      from == null ? undefined : Reflect.get(from, key);
    const member = (key: string): string =>
      `${prefix}Failed to read the '${key}' property from 'DeviceMotionEventInit': `;
    const nested = (
      key: string,
      name: string,
      fields: Array<string>,
    ): Record<string, number | null> | null => {
      const value = read(dictionary, key);
      if (value === undefined) return null;
      const inner =
        value === null ? {} : dictionaryOf(value, () => member(key), name);
      return Object.fromEntries(
        fields.map((field) => [
          field,
          nullableDouble(
            read(inner, field),
            () =>
              `${member(key)}Failed to read the '${field}' property from '${name}': `,
          ),
        ]),
      );
    };
    const axes = (key: string): DeviceMotionEventAcceleration | null => {
      const values = nested(key, "DeviceMotionEventAccelerationInit", [
        "x",
        "y",
        "z",
      ]);
      return values == null
        ? null
        : new DeviceMotionEventAcceleration(INTERNAL, {
            x: values.x ?? null,
            y: values.y ?? null,
            z: values.z ?? null,
          });
    };
    const acceleration = axes("acceleration");
    const accelerationIncludingGravity = axes("accelerationIncludingGravity");
    const rawInterval = read(dictionary, "interval");
    const interval =
      rawInterval === undefined
        ? 0
        : finiteDouble(rawInterval, () => member("interval"));
    const rates = nested("rotationRate", "DeviceMotionEventRotationRateInit", [
      "alpha",
      "beta",
      "gamma",
    ]);
    motions.init(this, {
      acceleration,
      accelerationIncludingGravity,
      interval,
      rotationRate:
        rates == null
          ? null
          : new DeviceMotionEventRotationRate(INTERNAL, {
              alpha: rates.alpha ?? null,
              beta: rates.beta ?? null,
              gamma: rates.gamma ?? null,
            }),
    });
  }

  get acceleration(): DeviceMotionEventAcceleration | null {
    return motions.of(this).acceleration;
  }

  get accelerationIncludingGravity(): DeviceMotionEventAcceleration | null {
    return motions.of(this).accelerationIncludingGravity;
  }

  get rotationRate(): DeviceMotionEventRotationRate | null {
    return motions.of(this).rotationRate;
  }

  get interval(): number {
    return motions.of(this).interval;
  }
}

idl(DeviceMotionEvent);

async function requestSensors(): Promise<PermissionState> {
  return sourceRequest("accelerometer", "prompt");
}

function eulerAngles({ x, y, z, w }: Vector): Angles {
  const r = [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
  ];
  const at = (index: number): number => r[index] ?? 0;
  const flipped = (): number => {
    const beta = -Math.asin(at(7));
    return beta + (beta >= 0 ? -Math.PI : Math.PI);
  };
  let alpha: number;
  let beta: number;
  let gamma: number;
  if (Math.abs(at(8)) < EPSILON) {
    if (Math.abs(at(6)) < EPSILON) {
      alpha = Math.atan2(at(3), at(0));
      beta = (at(7) > 0 ? Math.PI : -Math.PI) / 2;
      gamma = 0;
    } else if (at(6) > 0) {
      alpha = Math.atan2(-at(1), at(4));
      beta = Math.asin(at(7));
      gamma = -Math.PI / 2;
    } else {
      alpha = Math.atan2(at(1), -at(4));
      beta = flipped();
      gamma = -Math.PI / 2;
    }
  } else if (at(8) > 0) {
    alpha = Math.atan2(-at(1), at(4));
    beta = Math.asin(at(7));
    gamma = Math.atan2(-at(6), at(8));
  } else {
    alpha = Math.atan2(at(1), -at(4));
    beta = flipped();
    gamma = Math.atan2(at(6), -at(8));
  }
  if (alpha < 0) alpha += 2 * Math.PI;
  const degrees = (radians: number): number =>
    roundTo((radians * 180) / Math.PI, EULER_ROUNDING);
  return { alpha: degrees(alpha), beta: degrees(beta), gamma: degrees(gamma) };
}

type Pump = { start: () => void; stop: () => void };

function windowDispatch(event: Event): void {
  trust(event);
  dispatch(windowTarget(), event);
}

const windows: { target: EventTarget | null } = { target: null };

function windowTarget(): EventTarget {
  if (windows.target == null) throw new TypeError("no window");
  return windows.target;
}

function orientationPump(isAbsolute: boolean): Pump {
  const type = isAbsolute ? "deviceorientationabsolute" : "deviceorientation";
  const run: {
    generation: number;
    kind: SensorKind | null;
    consumer: Consumer | null;
    last: Angles | null;
  } = { generation: 0, kind: null, consumer: null, last: null };
  const fire = (angles: Angles, isAbsoluteReading: boolean): void => {
    windowDispatch(
      new DeviceOrientationEvent(type, {
        ...angles,
        absolute: isAbsoluteReading,
      }),
    );
  };
  const isDifferent = (angles: Angles): boolean => {
    const { last } = run;
    if (last == null) return true;
    return (["alpha", "beta", "gamma"] as const).some(
      (key) =>
        Math.abs((angles[key] ?? 0) - (last[key] ?? 0)) >= EULER_THRESHOLD,
    );
  };
  const stop = (): void => {
    run.generation += 1;
    if (run.kind != null && run.consumer != null)
      unsubscribe(run.kind, run.consumer);
    run.kind = null;
    run.consumer = null;
    run.last = null;
  };
  const start = (): void => {
    stop();
    const { generation } = run;
    void (async () => {
      const kinds: Array<SensorKind> = isAbsolute
        ? ["absolute-orientation"]
        : ["relative-orientation", "absolute-orientation"];
      let found: SensorKind | null = null;
      for (const kind of kinds)
        if (found == null && (await isAllowed(kind)) && Sensors.has(kind))
          found = kind;
      if (generation !== run.generation) return;
      if (found == null) {
        setTimeout(() => {
          if (generation !== run.generation) return;
          fire({ alpha: null, beta: null, gamma: null }, isAbsolute);
          stop();
        }, 0);
        return;
      }
      const kind = found;
      const consumer: Consumer = {
        frequency: PUMP_FREQUENCY,
        read: (raw) => {
          const angles = eulerAngles(raw);
          if (!isDifferent(angles)) return;
          run.last = angles;
          fire(angles, kind === "absolute-orientation");
        },
      };
      run.kind = kind;
      run.consumer = consumer;
      subscribe(kind, consumer);
    })();
  };
  return { start, stop };
}

function inDegrees(value: number | null): number | null {
  return value == null ? null : (value * 180) / Math.PI;
}

function hasReadings(kinds: Iterable<SensorKind>): boolean {
  for (const kind of kinds) if (hubs.get(kind)?.reading == null) return false;
  return true;
}

function motionPump(): Pump {
  const kinds: Array<SensorKind> = [
    "accelerometer",
    "linear-acceleration",
    "gyroscope",
  ];
  const run: {
    generation: number;
    timer: ReturnType<typeof setInterval> | null;
    consumers: Map<SensorKind, Consumer>;
  } = { generation: 0, timer: null, consumers: new Map() };
  const axes = (kind: SensorKind): Axes => {
    const reading = run.consumers.has(kind) ? hubs.get(kind)?.reading : null;
    return reading == null
      ? { x: null, y: null, z: null }
      : { x: reading.x, y: reading.y, z: reading.z };
  };
  const fire = (): void => {
    const gyroscope = axes("gyroscope");
    windowDispatch(
      new DeviceMotionEvent("devicemotion", {
        acceleration: axes("linear-acceleration"),
        accelerationIncludingGravity: axes("accelerometer"),
        rotationRate: {
          alpha: inDegrees(gyroscope.x),
          beta: inDegrees(gyroscope.y),
          gamma: inDegrees(gyroscope.z),
        },
        interval: PUMP_INTERVAL,
      }),
    );
  };
  const stop = (): void => {
    run.generation += 1;
    if (run.timer != null) clearInterval(run.timer);
    run.timer = null;
    for (const [kind, consumer] of run.consumers) unsubscribe(kind, consumer);
    run.consumers.clear();
  };
  const start = (): void => {
    stop();
    const { generation } = run;
    void (async () => {
      const available: Array<SensorKind> = [];
      for (const kind of kinds)
        if ((await isAllowed(kind)) && Sensors.has(kind)) available.push(kind);
      if (generation !== run.generation) return;
      if (available.length === 0) {
        setTimeout(() => {
          if (generation !== run.generation) return;
          fire();
          stop();
        }, 0);
        return;
      }
      for (const kind of available) {
        const consumer: Consumer = {
          frequency: PUMP_FREQUENCY,
          read: () => {},
        };
        run.consumers.set(kind, consumer);
        subscribe(kind, consumer);
      }
      run.timer = setInterval(() => {
        if (hasReadings(run.consumers.keys())) fire();
      }, PUMP_INTERVAL);
    })();
  };
  return { start, stop };
}

const pumps = new Map<string, { pump: Pump; isActive: boolean }>();

function listenersChanged(type: string, hasListeners: boolean): void {
  const entry = pumps.get(type);
  if (entry == null || entry.isActive === hasListeners) return;
  entry.isActive = hasListeners;
  if (hasListeners && !state.isHidden) entry.pump.start();
  else entry.pump.stop();
}

export function sensorsVisibility(isHidden: boolean): void {
  if (!Sensors.supported || state.isHidden === isHidden) return;
  if (isHidden)
    for (const [kind, hub] of hubs) {
      Sensors.stop(kind);
      hub.frequency = 0;
    }
  state.isHidden = isHidden;
  for (const { pump, isActive } of pumps.values())
    if (isActive) {
      if (isHidden) pump.stop();
      else pump.start();
    }
  if (!isHidden) for (const kind of hubs.keys()) configure(kind);
}

export function installSensors(
  target: EventTarget,
  watch: (type: string, watcher: (hasListeners: boolean) => void) => void,
): Record<string, unknown> {
  if (!Sensors.supported) return {};
  for (const { pump } of pumps.values()) pump.stop();
  pumps.clear();
  hubs.clear();
  state.isHidden = false;
  windows.target = target;
  for (const name of SENSOR_NAMES)
    registerPermission(name, {
      state: async () => "granted",
      request: async () => "granted",
    });
  pumps.set("deviceorientation", {
    pump: orientationPump(false),
    isActive: false,
  });
  pumps.set("deviceorientationabsolute", {
    pump: orientationPump(true),
    isActive: false,
  });
  pumps.set("devicemotion", { pump: motionPump(), isActive: false });
  for (const type of pumps.keys())
    watch(type, (hasListeners) => {
      listenersChanged(type, hasListeners);
    });
  return {
    Accelerometer,
    AbsoluteOrientationSensor,
    DeviceMotionEvent,
    DeviceMotionEventAcceleration,
    DeviceMotionEventRotationRate,
    DeviceOrientationEvent,
    GravitySensor,
    Gyroscope,
    LinearAccelerationSensor,
    OrientationSensor,
    RelativeOrientationSensor,
    Sensor,
    SensorErrorEvent,
  };
}
