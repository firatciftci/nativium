import type { EventTarget } from "./events.ts";
import type { GamepadState, GamepadVibration } from "./gamepad.native.ts";
import {
  dispatch,
  Event,
  family,
  grantActivation,
  missingArguments,
  trust,
} from "./events.ts";
import Native from "./gamepad.native.ts";
import { idl, slotted } from "./idl.ts";
import { abandonPrerender } from "./prerender.ts";

const INTERNAL = Symbol("gamepad");
const SLOTS = 8;
const EMPTY: ReadonlyArray<null> = [
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
];
const ACTIVATION_THRESHOLD = 0.9;
const GESTURE_AXIS = 0.5;
const MAX_EFFECT = 5000;
const EFFECTS = new Set(["dual-rumble", "trigger-rumble"]);

type HapticsResult = "complete" | "preempted" | "invalid-parameter";
type Effect = {
  strong: number;
  weak: number;
  leftTrigger: number;
  rightTrigger: number;
};
type Pad = {
  index: number;
  id: string;
  mapping: string;
  isConnected: boolean;
  timestamp: number;
  axes: ReadonlyArray<number>;
  buttons: ReadonlyArray<GamepadButton>;
  vibration: GamepadVibration;
};
type Device = {
  sequence: number;
  playing: ((result: HapticsResult) => void) | null;
};

function illegal(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

const buttons = slotted<{
  value: number;
  pressed: boolean;
  touched: boolean;
}>();

export class GamepadButton {
  constructor(...args: Array<unknown>) {
    if (args[0] !== INTERNAL) throw illegal("GamepadButton");
    buttons.slots.set(this, { value: 0, pressed: false, touched: false });
  }

  get pressed(): boolean {
    return buttons.slot(this).pressed;
  }

  get touched(): boolean {
    return buttons.slot(this).touched;
  }

  get value(): number {
    return buttons.slot(this).value;
  }
}

idl(GamepadButton);

const pads = slotted<Pad>();

export class Gamepad {
  constructor(...args: Array<unknown>) {
    const [token, index] = args;
    if (token !== INTERNAL) throw illegal("Gamepad");
    pads.slots.set(this, {
      index: index as number,
      id: "",
      mapping: "",
      isConnected: false,
      timestamp: 0,
      axes: Object.freeze([]),
      buttons: Object.freeze([]),
      vibration: "none",
    });
  }

  get id(): string {
    return pads.slot(this).id;
  }

  get index(): number {
    return pads.slot(this).index;
  }

  get connected(): boolean {
    return pads.slot(this).isConnected;
  }

  get timestamp(): number {
    return pads.slot(this).timestamp;
  }

  get mapping(): string {
    return pads.slot(this).mapping;
  }

  get axes(): ReadonlyArray<number> {
    return pads.slot(this).axes;
  }

  get buttons(): ReadonlyArray<GamepadButton> {
    return pads.slot(this).buttons;
  }

  get vibrationActuator(): GamepadHapticActuator | null {
    return actuatorFor(pads.slot(this));
  }
}

idl(Gamepad);

const actuators = slotted<{
  index: number;
  type: string;
  effects: ReadonlyArray<string>;
  shouldReset: boolean;
}>();

function numberParameter(params: unknown, key: string): number {
  const value: unknown = params == null ? undefined : Reflect.get(params, key);
  if (value === undefined) return 0;
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(
      `Failed to execute 'playEffect' on 'GamepadHapticActuator': Failed to read the '${key}' property from 'GamepadEffectParameters': The provided double value is non-finite.`,
    );
  return number;
}

function assertEffectArguments(count: number): void {
  if (count === 0)
    throw missingArguments("GamepadHapticActuator", 1, 0, "playEffect");
}

async function failed(): Promise<HapticsResult> {
  const { promise, reject } = Promise.withResolvers<HapticsResult>();
  reject();
  return promise;
}

export class GamepadHapticActuator {
  constructor(...args: Array<unknown>) {
    const [token, index, type] = args;
    if (token !== INTERNAL) throw illegal("GamepadHapticActuator");
    actuators.slots.set(this, {
      index: index as number,
      type: type === "vibration" ? "vibration" : "dual-rumble",
      effects: Object.freeze(
        type === "trigger-rumble"
          ? ["trigger-rumble", "dual-rumble"]
          : type === "dual-rumble"
            ? ["dual-rumble"]
            : [],
      ),
      shouldReset: false,
    });
  }

  get effects(): ReadonlyArray<string> {
    return actuators.slot(this).effects;
  }

  get type(): string {
    return actuators.slot(this).type;
  }

  async playEffect(...args: Array<unknown>): Promise<HapticsResult> {
    const actuator = actuators.slot(this);
    assertEffectArguments(args.length);
    const [type, params] = args;
    const effect = String(type);
    if (!EFFECTS.has(effect))
      throw new TypeError(
        `Failed to execute 'playEffect' on 'GamepadHapticActuator': The provided value '${effect}' is not a valid enum value of type GamepadHapticEffectType.`,
      );
    if (
      params != null &&
      typeof params !== "object" &&
      typeof params !== "function"
    )
      throw new TypeError(
        "Failed to execute 'playEffect' on 'GamepadHapticActuator': The provided value is not of type 'GamepadEffectParameters'.",
      );
    const duration = numberParameter(params, "duration");
    const leftTrigger = numberParameter(params, "leftTrigger");
    const rightTrigger = numberParameter(params, "rightTrigger");
    const startDelay = numberParameter(params, "startDelay");
    const strong = numberParameter(params, "strongMagnitude");
    const weak = numberParameter(params, "weakMagnitude");
    const magnitudes = [strong, weak, leftTrigger, rightTrigger];
    if (
      duration < 0 ||
      startDelay < 0 ||
      magnitudes.some((magnitude) => magnitude < 0 || magnitude > 1) ||
      duration + startDelay > MAX_EFFECT
    )
      return "invalid-parameter";
    actuator.shouldReset = false;
    const result = await play(actuator.index, startDelay, duration, {
      strong,
      weak,
      leftTrigger,
      rightTrigger,
    });
    if (result === "complete") {
      actuator.shouldReset = true;
      setTimeout(() => {
        if (!actuator.shouldReset) return;
        actuator.shouldReset = false;
        void resetDevice(actuator.index).catch(() => {});
      }, 0);
    }
    return result;
  }

  async reset(): Promise<HapticsResult> {
    return resetDevice(actuators.slot(this).index);
  }
}

idl(GamepadHapticActuator);

const gamepadEvents = family<{ gamepad: Gamepad | null }>("gamepad");

export class GamepadEvent extends Event {
  constructor(
    type: string,
    init: ({ gamepad?: unknown } & EventInit) | null = {},
  ) {
    if (arguments.length === 0) throw missingArguments("GamepadEvent", 1, 0);
    const gamepad: unknown = init?.gamepad;
    if (gamepad != null && !(gamepad instanceof Gamepad))
      throw new TypeError(
        "Failed to construct 'GamepadEvent': Failed to read the 'gamepad' property from 'GamepadEventInit': Failed to convert value to 'Gamepad'.",
      );
    super(type, init ?? {});
    gamepadEvents.init(this, { gamepad: gamepad ?? null });
  }

  get gamepad(): Gamepad | null {
    return gamepadEvents.of(this).gamepad;
  }
}

idl(GamepadEvent);

const state = {
  target: null as EventTarget | null,
  front: [] as Array<Gamepad | null>,
  back: [] as Array<Gamepad | null>,
  isFrontExposed: false,
  isBackExposed: false,
  hasInteracted: false,
  start: null as number | null,
  hasConnectionListener: false,
  listening: { connected: false, disconnected: false },
  isProcessing: false,
  isHidden: false,
  isUpdating: false,
  unsubscribe: null as (() => void) | null,
  actuators: [...EMPTY] as Array<GamepadHapticActuator | null>,
  devices: new Map<number, Device>(),
};

function actuatorFor(pad: Pad): GamepadHapticActuator | null {
  if (!pad.isConnected || pad.vibration === "none") return null;
  state.actuators[pad.index] ??= new GamepadHapticActuator(
    INTERNAL,
    pad.index,
    pad.vibration,
  );
  return state.actuators[pad.index] ?? null;
}

function vibrate(index: number, effect: Effect): void {
  Native.vibrate(
    index,
    effect.strong,
    effect.weak,
    effect.leftTrigger,
    effect.rightTrigger,
  );
}

const STILL: Effect = { strong: 0, weak: 0, leftTrigger: 0, rightTrigger: 0 };

async function play(
  index: number,
  startDelay: number,
  duration: number,
  effect: Effect,
): Promise<HapticsResult> {
  const device = state.devices.get(index);
  if (device == null) return failed();
  const sequence = ++device.sequence;
  device.playing?.("preempted");
  if (startDelay > 0) vibrate(index, STILL);
  return new Promise((resolve) => {
    device.playing = resolve;
    setTimeout(() => {
      if (device.sequence !== sequence || state.devices.get(index) !== device)
        return;
      vibrate(index, effect);
      setTimeout(() => {
        if (device.sequence !== sequence || state.devices.get(index) !== device)
          return;
        device.playing = null;
        resolve("complete");
      }, duration);
    }, startDelay);
  });
}

async function resetDevice(index: number): Promise<HapticsResult> {
  const device = state.devices.get(index);
  if (device == null) return failed();
  device.sequence++;
  vibrate(index, STILL);
  const playing = device.playing;
  device.playing = null;
  playing?.("preempted");
  return "complete";
}

function shutDown(index: number): void {
  const device = state.devices.get(index);
  if (device == null) return;
  state.devices.delete(index);
  device.sequence++;
  if (device.playing == null) return;
  vibrate(index, STILL);
  device.playing("preempted");
  device.playing = null;
}

function hasGesture(samples: Array<GamepadState>): boolean {
  for (const sample of samples) {
    if (
      sample.buttons.some(({ pressed }) => pressed) ||
      sample.axes.some((axis) => Math.abs(axis) > GESTURE_AXIS)
    )
      return true;
  }
  return false;
}

function isSameAxes(axes: ReadonlyArray<number>, next: Array<number>): boolean {
  return (
    axes.length === next.length && axes.every((axis, at) => axis === next[at])
  );
}

function update(pad: Gamepad, sample: GamepadState, now: number): void {
  const slot = pads.slot(pad);
  const isNew = !slot.isConnected || slot.id !== sample.id;
  slot.isConnected = true;
  slot.timestamp = Math.max(now, state.start ?? now);
  if (!isSameAxes(slot.axes, sample.axes))
    slot.axes = Object.freeze([...sample.axes]);
  const isSameButtons =
    slot.buttons.length === sample.buttons.length &&
    slot.buttons.every((button, at) => {
      const next = sample.buttons[at];
      const data = buttons.slot(button);
      return (
        data.value === next?.value &&
        data.pressed === next.pressed &&
        data.touched === (next.pressed || next.value > 0)
      );
    });
  if (!isSameButtons) {
    const list =
      slot.buttons.length === sample.buttons.length
        ? [...slot.buttons]
        : sample.buttons.map(() => new GamepadButton(INTERNAL));
    for (const [at, next] of sample.buttons.entries()) {
      const button = list[at];
      if (button == null) continue;
      buttons.slots.set(button, {
        value: next.value,
        pressed: next.pressed,
        touched: next.pressed || next.value > 0,
      });
    }
    slot.buttons = Object.freeze(list);
  }
  slot.vibration = sample.vibration;
  if (!isNew) {
    return;
  }

  slot.id = sample.id;
  slot.mapping = sample.isStandard ? "standard" : "";
}

function sampleDevices(): void {
  const now = performance.now();
  state.start ??= now;
  const samples = Native.sample();
  if (!state.hasInteracted && hasGesture(samples)) state.hasInteracted = true;
  const visible = state.hasInteracted ? samples : [];
  const byIndex = new Map(visible.map((sample) => [sample.index, sample]));
  for (const sample of samples)
    if (sample.vibration !== "none" && !state.devices.has(sample.index))
      state.devices.set(sample.index, { sequence: 0, playing: null });
  for (const index of state.devices.keys())
    if (
      samples.every(
        (sample) => sample.index !== index || sample.vibration === "none",
      )
    )
      shutDown(index);
  for (let index = 0; index < SLOTS; index++) {
    const sample = byIndex.get(index);
    if (sample == null) {
      state.back[index] = null;
      continue;
    }
    const pad = state.back[index] ?? new Gamepad(INTERNAL, index);
    update(pad, sample, now);
    state.back[index] = pad;
  }
}

function startUpdating(): void {
  if (state.isUpdating) return;
  state.isUpdating = true;
  Native.activate(true);
  if (state.hasConnectionListener)
    state.unsubscribe = Native.on("changed", () => {
      if (state.hasConnectionListener && !state.isHidden) sampleAndCompare();
    });
}

function stopUpdating(): void {
  if (!state.isUpdating) return;
  state.isUpdating = false;
  state.unsubscribe?.();
  state.unsubscribe = null;
  Native.activate(false);
}

function connectionOf(
  previous: Gamepad | null,
  next: Gamepad | null,
): { isFound: boolean; isLost: boolean; isChanged: boolean } {
  const old = previous == null ? null : pads.slot(previous);
  const now = next == null ? null : pads.slot(next);
  const wasConnected = old?.isConnected === true;
  const isConnected = now?.isConnected === true;
  const isIdChanged = old != null && now != null && old.id !== now.id;
  const isFound = isIdChanged || (!wasConnected && isConnected);
  const isLost = isIdChanged || (wasConnected && !isConnected);
  if (now == null) return { isFound, isLost, isChanged: isFound || isLost };
  const isAxisChanged = now.axes.some((axis, at) =>
    old != null && at < old.axes.length ? old.axes[at] !== axis : axis !== 0,
  );
  const isButtonChanged = now.buttons.some((button, at) => {
    const data = buttons.slot(button);
    const before = old?.buttons[at];
    if (before == null) return data.value !== 0 || data.pressed;
    const previousData = buttons.slot(before);
    return (
      previousData.value !== data.value || previousData.pressed !== data.pressed
    );
  });
  return {
    isFound,
    isLost,
    isChanged: isFound || isLost || isAxisChanged || isButtonChanged,
  };
}

function fire(type: string, pad: Gamepad): void {
  const target = state.target;
  if (target == null) return;
  const event = new GamepadEvent(type, { gamepad: pad, cancelable: true });
  trust(event);
  dispatch(target, event);
}

function sampleAndCompare(): void {
  if (state.isProcessing || state.isHidden) return;
  state.isProcessing = true;
  try {
    startUpdating();
    if (state.back.length === 0) state.back = [...EMPTY];
    if (state.front.length === 0) state.front = [...EMPTY];
    sampleDevices();
    const changes = state.back.map((pad, index) =>
      connectionOf(state.front[index] ?? null, pad),
    );
    if (changes.every(({ isChanged }) => !isChanged)) return;
    const previous = state.front;
    state.front = state.back;
    state.back = previous;
    state.isBackExposed = state.isFrontExposed;
    state.isFrontExposed = false;
    for (const [index, change] of changes.entries()) {
      if (!state.hasConnectionListener) continue;
      const lost = state.back[index];
      if (lost != null && change.isLost) {
        state.actuators[index] = null;
        pads.slot(lost).isConnected = false;
        state.isBackExposed = true;
        fire("gamepaddisconnected", lost);
      }
      const found = state.front[index];
      if (found == null || !change.isFound) {
        continue;
      }

      state.isFrontExposed = true;
      fire("gamepadconnected", found);
    }
    if (state.isBackExposed) state.back = [];
  } finally {
    state.isProcessing = false;
  }
}

function getGamepads(): Array<Gamepad | null> {
  abandonPrerender();
  if (!state.isHidden) sampleAndCompare();
  if (state.front.length === 0) state.front = [...EMPTY];
  if (
    !state.isHidden &&
    state.front.some(
      (pad) =>
        pad != null &&
        pads
          .slot(pad)
          .buttons.some(
            (button) => buttons.slot(button).value > ACTIVATION_THRESHOLD,
          ),
    )
  )
    grantActivation();
  state.isFrontExposed = true;
  return [...state.front];
}

function listenersChanged(): void {
  const wasListening = state.hasConnectionListener;
  state.hasConnectionListener =
    state.listening.connected || state.listening.disconnected;
  if (state.hasConnectionListener === wasListening) return;
  stopUpdating();
  if (!state.hasConnectionListener || state.isHidden) return;
  startUpdating();
  sampleAndCompare();
}

export function gamepadVisibility(isHidden: boolean): void {
  if (!Native.supported || state.isHidden === isHidden) return;
  state.isHidden = isHidden;
  stopUpdating();
  if (isHidden) return;
  if (state.hasConnectionListener || state.front.length > 0) startUpdating();
  if (state.hasConnectionListener) sampleAndCompare();
}

export function installGamepad(
  target: EventTarget,
  watch: (type: string, watcher: (hasListeners: boolean) => void) => void,
): Record<string, unknown> {
  if (!Native.supported) return {};
  stopUpdating();
  for (const index of state.devices.keys()) shutDown(index);
  Object.assign(state, {
    target,
    front: [],
    back: [],
    isFrontExposed: false,
    isBackExposed: false,
    hasInteracted: false,
    start: null,
    hasConnectionListener: false,
    listening: { connected: false, disconnected: false },
    isHidden: false,
  });
  state.actuators.fill(null);
  watch("gamepadconnected", (hasListeners) => {
    state.listening.connected = hasListeners;
    listenersChanged();
  });
  watch("gamepaddisconnected", (hasListeners) => {
    state.listening.disconnected = hasListeners;
    listenersChanged();
  });
  return { Gamepad, GamepadButton, GamepadEvent, GamepadHapticActuator };
}

export function navigatorGamepad(): Record<string, unknown> {
  return Native.supported ? { getGamepads } : {};
}
