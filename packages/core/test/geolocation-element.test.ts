import { render } from "@nativium/svelte/headless";
import { expect, it, vi } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const PLACE = { latitude: 41.8919, longitude: -87.6051, accuracy: 15 };

type Capability = HTMLElement & {
  isValid: boolean;
  invalidReason: string;
  permissionStatus: string;
  initialPermissionStatus: string;
  position: GeolocationPosition | null;
  watch: boolean;
};

async function settled(check: () => void): Promise<void> {
  await vi.waitFor(check, { timeout: 20_000, interval: 5 });
}

async function mount(
  markup: string,
): Promise<{ element: Capability; events: Array<string> }> {
  document.body.innerHTML = markup;
  const element = document.querySelector<Capability>("geolocation")!;
  const events: Array<string> = [];
  for (const type of ["location", "promptaction", "promptdismiss"])
    element.addEventListener(type, () => {
      events.push(
        `${type} ${element.permissionStatus} ${element.position?.coords.latitude ?? "-"}`,
      );
    });
  await settled(() => expect(element.isValid).toBe(true));
  return { element, events };
}

it("asks for permission, then locates once the person allows it", async () => {
  const app = render(Counter);
  app.permissions.set("geolocation", "prompt");
  app.geolocation.position = PLACE;
  const ask = app.permissions.request.bind(app.permissions);
  app.permissions.request = (name, fallback) => {
    app.permissions.set(name, "granted");
    return ask(name, fallback);
  };
  const { element, events } = await mount("<geolocation></geolocation>");
  expect(element.isValid).toBe(true);
  expect(document.querySelector("geolocation:granted")).toBeNull();
  app.tap(element);
  await settled(() =>
    expect(events).toEqual([
      "promptaction granted -",
      "location granted 41.8919",
    ]),
  );
  expect(app.permissions.prompted).toEqual(["geolocation"]);
  expect(element.initialPermissionStatus).toBe("prompt");
  expect(document.querySelector("geolocation:granted")).toBe(element);
  await app.destroy();
});

it("sends a denied permission to the app's settings", async () => {
  const app = render(Counter);
  app.permissions.set("geolocation", "denied");
  const { element, events } = await mount("<geolocation></geolocation>");
  app.tap(element);
  await settled(() => expect(events).toEqual(["promptdismiss denied -"]));
  expect(app.permissions.settingsOpened).toBe(1);
  expect(app.permissions.prompted).toEqual([]);
  await app.destroy();
});

it("stops watching when the permission is revoked or watch is removed", async () => {
  const app = render(Counter);
  app.permissions.set("geolocation", "granted");
  app.geolocation.position = PLACE;
  const { element, events } = await mount("<geolocation watch></geolocation>");
  element.focus();
  app.hardwareKey("Enter");
  await settled(() => expect(events).toEqual(["location granted 41.8919"]));
  expect(app.geolocation.isRunning).toBe(true);
  element.watch = false;
  await settled(() => expect(app.geolocation.isRunning).toBe(false));
  element.watch = true;
  app.tap(element);
  await settled(() => expect(app.geolocation.isRunning).toBe(true));
  app.permissions.set("geolocation", "denied");
  await settled(() => expect(app.geolocation.isRunning).toBe(false));
  expect(element.permissionStatus).toBe("denied");
  await app.destroy();
});

it("disables the element briefly after its accuracy mode changes", async () => {
  const app = render(Counter);
  const { element } = await mount("<geolocation></geolocation>");
  expect(element.isValid).toBe(true);
  element.setAttribute("accuracymode", "PRECISE");
  expect(element.invalidReason).toBe("attribute_changed");
  element.setAttribute("accuracymode", "precise");
  expect(element.isValid).toBe(false);
  await settled(() => expect(element.isValid).toBe(true));
  await app.destroy();
});
