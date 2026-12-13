import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

type Button = { pressed: boolean; touched: boolean; value: number };
type Actuator = {
  type: string;
  effects: Array<string>;
  playEffect: (...args: Array<unknown>) => Promise<string>;
  reset: () => Promise<string>;
};
type Pad = {
  id: string;
  index: number;
  connected: boolean;
  mapping: string;
  timestamp: number;
  axes: Array<number>;
  buttons: Array<Button>;
  vibrationActuator: Actuator | null;
};
type PadEvent = Event & { gamepad: Pad };

function pads(): Array<Pad | null> {
  return navigator.getGamepads() as Array<Pad | null>;
}

async function tick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

it("hides gamepads until a button press and then exposes Chromium's snapshot objects", async () => {
  const app = render(Counter);
  expect(pads()).toEqual([null, null, null, null, null, null, null, null]);
  const index = app.gamepads.connect({ axes: [0.2, 0, 0, 0] });
  expect(pads()[index]).toBeNull();
  app.gamepads.press(index, 0, 0.5);
  const pad = pads()[index];
  expect(pad).toMatchObject({
    id: "Headless Gamepad (STANDARD GAMEPAD)",
    index: 0,
    connected: true,
    mapping: "standard",
  });
  expect(pad?.axes).toEqual([0.2, 0, 0, 0]);
  expect(Object.isFrozen(pad?.axes)).toBe(true);
  expect(pad?.buttons).toHaveLength(17);
  expect({ ...pad?.buttons[0] }).toEqual({});
  expect([
    pad?.buttons[0]?.pressed,
    pad?.buttons[0]?.touched,
    pad?.buttons[0]?.value,
  ]).toEqual([true, true, 0.5]);
  expect([pad?.buttons[1]?.pressed, pad?.buttons[1]?.touched]).toEqual([
    false,
    false,
  ]);
  expect(pads()[index]).toBe(pad);
  expect(pad?.axes).toBe(pad?.axes);
  expect(navigator.userActivation.isActive).toBe(false);
  app.gamepads.press(index, 0, 0.95);
  const pressed = pads()[index];
  expect(pressed).not.toBe(pad);
  expect(pad?.buttons[0]?.value).toBe(0.5);
  expect(pressed?.buttons[0]?.value).toBe(0.95);
  expect(navigator.userActivation.isActive).toBe(true);
  expect(app.gamepads.isActive).toBe(true);
  await app.destroy();
});

it("fires gamepadconnected and gamepaddisconnected while a listener is registered", async () => {
  const app = render(Counter);
  const events: Array<PadEvent> = [];
  const record = (event: Event): void => {
    events.push(event as PadEvent);
  };
  addEventListener("gamepadconnected", record);
  addEventListener("gamepaddisconnected", record);
  const index = app.gamepads.connect({ vibration: "none" });
  await tick();
  expect(events).toHaveLength(0);
  app.gamepads.press(index, 3);
  await tick();
  expect(events.map(({ type }) => type)).toEqual(["gamepadconnected"]);
  const [connected] = events;
  expect([
    connected?.bubbles,
    connected?.cancelable,
    connected?.isTrusted,
  ]).toEqual([false, true, true]);
  expect(connected?.gamepad).toBe(pads()[index]);
  expect(connected?.gamepad.vibrationActuator).toBeNull();
  app.gamepads.move(index, 1, -1);
  await tick();
  expect(events).toHaveLength(1);
  app.gamepads.disconnect(index);
  await tick();
  expect(events.map(({ type }) => type)).toEqual([
    "gamepadconnected",
    "gamepaddisconnected",
  ]);
  expect(events[1]?.gamepad.connected).toBe(false);
  expect(events[1]?.gamepad.axes).toEqual([0, -1, 0, 0]);
  expect(pads()[index]).toBeNull();
  removeEventListener("gamepadconnected", record);
  removeEventListener("gamepaddisconnected", record);
  await app.destroy();
});

it("plays, preempts, and resets haptic effects like Chromium's actuator", async () => {
  const app = render(Counter);
  const index = app.gamepads.connect();
  const trigger = app.gamepads.connect({ vibration: "trigger-rumble" });
  app.gamepads.press(index, 0);
  const actuator = pads()[index]?.vibrationActuator;
  expect([actuator?.type, actuator?.effects]).toEqual([
    "dual-rumble",
    ["dual-rumble"],
  ]);
  expect(actuator).toBe(pads()[index]?.vibrationActuator);
  const triggers = pads()[trigger]?.vibrationActuator;
  expect([triggers?.type, triggers?.effects]).toEqual([
    "dual-rumble",
    ["trigger-rumble", "dual-rumble"],
  ]);
  expect(
    await actuator?.playEffect("dual-rumble", { strongMagnitude: 2 }),
  ).toBe("invalid-parameter");
  expect(
    await actuator?.playEffect("dual-rumble", {
      duration: 4000,
      startDelay: 1001,
    }),
  ).toBe("invalid-parameter");
  await expect(actuator?.playEffect("rumble")).rejects.toThrow(
    "Failed to execute 'playEffect' on 'GamepadHapticActuator': The provided value 'rumble' is not a valid enum value of type GamepadHapticEffectType.",
  );
  expect(app.gamepads.vibrations).toEqual([]);
  expect(
    await actuator?.playEffect("dual-rumble", {
      duration: 10,
      strongMagnitude: 1,
      weakMagnitude: 0.5,
    }),
  ).toBe("complete");
  await tick();
  expect(app.gamepads.vibrations).toEqual([
    { index, strong: 1, weak: 0.5, leftTrigger: 0, rightTrigger: 0 },
    { index, strong: 0, weak: 0, leftTrigger: 0, rightTrigger: 0 },
  ]);
  const long = actuator?.playEffect("dual-rumble", {
    duration: 3000,
    weakMagnitude: 1,
  });
  const next = actuator?.playEffect("dual-rumble", {
    duration: 3000,
    startDelay: 10,
    weakMagnitude: 0.25,
  });
  expect(await long).toBe("preempted");
  expect(await actuator?.reset()).toBe("complete");
  expect(await next).toBe("preempted");
  app.gamepads.disconnect(index);
  expect(pads()[index]).toBeNull();
  await expect(actuator?.reset()).rejects.toBeUndefined();
  await app.destroy();
});
