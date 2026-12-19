import { expect, it } from "vitest";
import { isAppRunning } from "./a11y-snapshot.ts";

const LISTED = [
  "PID\tStatus\tLabel",
  "-\t0\tUIKitApplication:dev.nativium.devapp.lab[8e1f][rb-legacy]",
  "4321\t0\tUIKitApplication:dev.nativium.devapp[3c4d][rb-legacy]",
  "-\t0\tUIKitApplication:dev.nativium.devapp.kit[77aa][rb-legacy]",
].join("\n");

it("finds the dev app the run launched, not one that exited earlier", () => {
  expect(isAppRunning(LISTED, "dev.nativium.devapp")).toBe(true);
  expect(isAppRunning(LISTED, "dev.nativium.devapp.lab")).toBe(false);
  expect(isAppRunning(LISTED, "dev.nativium.devapp.kit")).toBe(false);
  expect(isAppRunning(LISTED, "dev.nativium.devapp.feed")).toBe(false);
});
