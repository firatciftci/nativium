import { DOMException } from "#web/events";
import { idl, illegal } from "#web/idl";
import {
  atLeast,
  double,
  executing,
  float,
  FLOAT_MAX,
  invalidState,
  sequence,
  setting,
} from "./convert.ts";
import { audioHost } from "./host.ts";
import { TOKEN } from "./slots.ts";

export type ParamSpec = {
  name: string;
  defaultValue: number;
  minValue?: number;
  maxValue?: number;
  rate?: "a-rate" | "k-rate";
  fixedBy?: string;
};

type Scheduled = {
  method: string;
  values: Array<number>;
  time: number;
  duration: number;
  isCurve: boolean;
};

type ParamSlot = {
  id: number;
  context: object;
  defaultValue: number;
  minValue: number;
  maxValue: number;
  name: string;
  rate: "a-rate" | "k-rate";
  fixedBy: string | undefined;
  events: Array<Scheduled>;
};

const RATES = ["a-rate", "k-rate"] as const;
const SMALLEST = 1.401298464324817e-45;

const slots = new WeakMap<object, ParamSlot>();

function slot(param: unknown): ParamSlot {
  const found = slots.get(param as object);
  if (found == null) throw illegal();
  return found;
}

export function paramSlot(param: unknown): ParamSlot | undefined {
  return slots.get(param as object);
}

export function createParam(
  id: number,
  context: object,
  spec: ParamSpec,
): AudioParam {
  return new AudioParam(TOKEN, id, context, spec);
}

function checkTime(time: number, where: string, label = "Time"): void {
  if (time < 0)
    throw new RangeError(
      `${where}${label} must be a finite non-negative number: ${time}`,
    );
}

function number(value: number, digits: number): string {
  const [mantissa = "", exponent] = value.toPrecision(digits).split("e", 2);
  const trimmed = mantissa.includes(".")
    ? mantissa.replace(/0+$/, "").replace(/\.$/, "")
    : mantissa;
  return exponent == null ? trimmed : `${trimmed}e${exponent}`;
}

function describe(event: Scheduled): string {
  if (event.isCurve)
    return `setValueCurveAtTime(..., ${number(event.time, 16)}, ${number(event.duration, 16)})`;
  const [value = 0, ...rest] = event.values;
  const extra = rest.map((item) => `, ${number(item, 6)}`).join("");
  return `${event.method}(${number(value, 6)}, ${number(event.time, 16)}${extra})`;
}

function isInside(time: number, curve: Scheduled): boolean {
  return time >= curve.time && time < curve.time + curve.duration;
}

function checkOverlap(self: ParamSlot, added: Scheduled, where: string): void {
  for (const event of self.events) {
    const isOverlaps =
      (event.isCurve && isInside(added.time, event)) ||
      (added.isCurve && isInside(event.time, added)) ||
      (event.isCurve &&
        added.isCurve &&
        isInside(event.time + event.duration, added));
    if (isOverlaps)
      throw new DOMException(
        `${where}${describe(added)} overlaps ${describe(event)}`,
        "NotSupportedError",
      );
  }
}

function schedule(self: ParamSlot, event: Scheduled, where: string): void {
  checkOverlap(self, event, where);
  self.events.push(event);
}

export class AudioParam {
  constructor(token?: symbol, id?: number, context?: object, spec?: ParamSpec) {
    if (token !== TOKEN || id == null || context == null || spec == null)
      throw new TypeError("Illegal constructor");
    slots.set(this, {
      id,
      context,
      defaultValue: spec.defaultValue,
      minValue: spec.minValue ?? -FLOAT_MAX,
      maxValue: spec.maxValue ?? FLOAT_MAX,
      name: spec.name,
      rate: spec.rate ?? "a-rate",
      fixedBy: spec.fixedBy,
      events: [],
    });
  }

  get value(): number {
    return Math.fround(audioHost().call(slot(this).id, "value", []));
  }

  set value(value: unknown) {
    const self = slot(this);
    const converted = float(value, setting("value", "AudioParam"));
    audioHost().call(self.id, "setValue", [converted]);
  }

  get automationRate(): string {
    return slot(this).rate;
  }

  set automationRate(value: unknown) {
    const self = slot(this);
    const text = String(value);
    const rate = RATES.find((candidate) => candidate === text);
    if (rate == null) return;
    if (self.fixedBy != null && rate !== self.rate)
      throw invalidState(
        `${setting("automationRate", "AudioParam")}${self.fixedBy}.${self.name}.automationRate is fixed and cannot be changed to "${rate}"`,
      );
    self.rate = rate;
    audioHost().call(self.id, "setAutomationRate", [rate === "k-rate" ? 1 : 0]);
  }

  get defaultValue(): number {
    return slot(this).defaultValue;
  }

  get minValue(): number {
    return slot(this).minValue;
  }

  get maxValue(): number {
    return slot(this).maxValue;
  }

  setValueAtTime(value: unknown, startTime: unknown): AudioParam {
    const self = slot(this);
    const where = executing("setValueAtTime", "AudioParam");
    atLeast(arguments.length, 2, "AudioParam", "setValueAtTime");
    const converted = float(value, where);
    const time = double(startTime, where);
    checkTime(time, where);
    schedule(
      self,
      {
        method: "setValueAtTime",
        values: [converted],
        time,
        duration: 0,
        isCurve: false,
      },
      where,
    );
    audioHost().call(self.id, "setValueAtTime", [converted, time]);
    return this;
  }

  linearRampToValueAtTime(value: unknown, endTime: unknown): AudioParam {
    const self = slot(this);
    const where = executing("linearRampToValueAtTime", "AudioParam");
    atLeast(arguments.length, 2, "AudioParam", "linearRampToValueAtTime");
    const converted = float(value, where);
    const time = double(endTime, where);
    checkTime(time, where);
    schedule(
      self,
      {
        method: "linearRampToValueAtTime",
        values: [converted],
        time,
        duration: 0,
        isCurve: false,
      },
      where,
    );
    audioHost().call(self.id, "linearRampToValueAtTime", [converted, time]);
    return this;
  }

  exponentialRampToValueAtTime(value: unknown, endTime: unknown): AudioParam {
    const self = slot(this);
    const where = executing("exponentialRampToValueAtTime", "AudioParam");
    atLeast(arguments.length, 2, "AudioParam", "exponentialRampToValueAtTime");
    const converted = float(value, where);
    const time = double(endTime, where);
    if (Math.abs(converted) < SMALLEST)
      throw new RangeError(
        `${where}The float target value provided (${converted}) should not be in the range (${(-SMALLEST).toPrecision(5)}, ${SMALLEST.toPrecision(5)}).`,
      );
    checkTime(time, where);
    schedule(
      self,
      {
        method: "exponentialRampToValue",
        values: [converted],
        time,
        duration: 0,
        isCurve: false,
      },
      where,
    );
    audioHost().call(self.id, "exponentialRampToValueAtTime", [
      converted,
      time,
    ]);
    return this;
  }

  setTargetAtTime(
    target: unknown,
    startTime: unknown,
    timeConstant: unknown,
  ): AudioParam {
    const self = slot(this);
    const where = executing("setTargetAtTime", "AudioParam");
    atLeast(arguments.length, 3, "AudioParam", "setTargetAtTime");
    const converted = float(target, where);
    const time = double(startTime, where);
    const constant = float(timeConstant, where);
    checkTime(time, where);
    checkTime(constant, where, "Time constant");
    schedule(
      self,
      {
        method: "setTargetAtTime",
        values: [converted, constant],
        time,
        duration: 0,
        isCurve: false,
      },
      where,
    );
    audioHost().call(self.id, "setTargetAtTime", [converted, time, constant]);
    return this;
  }

  setValueCurveAtTime(
    values: unknown,
    startTime: unknown,
    duration: unknown,
  ): AudioParam {
    const self = slot(this);
    const where = executing("setValueCurveAtTime", "AudioParam");
    atLeast(arguments.length, 3, "AudioParam", "setValueCurveAtTime");
    const curve = Float32Array.from(
      sequence(values, where, (item) => float(item, where)),
    );
    const time = double(startTime, where);
    const length = double(duration, where);
    checkTime(time, where);
    if (length <= 0)
      throw new RangeError(
        `${where}Duration must be a finite positive number: ${length}`,
      );
    if (curve.length < 2)
      throw invalidState(
        `${where}The curve length provided (${curve.length}) is less than the minimum bound (2).`,
      );
    schedule(
      self,
      {
        method: "setValueCurveAtTime",
        values: [],
        time,
        duration: length,
        isCurve: true,
      },
      where,
    );
    audioHost().write(self.id, "setValueCurveAtTime", [time, length], curve);
    return this;
  }

  cancelScheduledValues(cancelTime: unknown): AudioParam {
    const self = slot(this);
    const where = executing("cancelScheduledValues", "AudioParam");
    atLeast(arguments.length, 1, "AudioParam", "cancelScheduledValues");
    const time = double(cancelTime, where);
    checkTime(time, where);
    self.events = self.events.filter((event) => event.time < time);
    audioHost().call(self.id, "cancelScheduledValues", [time]);
    return this;
  }

  cancelAndHoldAtTime(cancelTime: unknown): AudioParam {
    const self = slot(this);
    const where = executing("cancelAndHoldAtTime", "AudioParam");
    atLeast(arguments.length, 1, "AudioParam", "cancelAndHoldAtTime");
    const time = double(cancelTime, where);
    checkTime(time, where);
    self.events = self.events.filter(
      (event) =>
        event.time < time &&
        !(event.isCurve && event.time + event.duration > time),
    );
    audioHost().call(self.id, "cancelAndHoldAtTime", [time]);
    return this;
  }
}
idl(AudioParam);

export function paramId(param: AudioParam): number {
  return slot(param).id;
}
