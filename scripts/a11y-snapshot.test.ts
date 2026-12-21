import { expect, it } from "vitest";
import type { Snapshot } from "./a11y-snapshot.ts";
import {
  findNode,
  frontPackage,
  isAppRunning,
  isOwnWindow,
  settledTree,
  shownPage,
  treeDifferences,
} from "./a11y-snapshot.ts";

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

const TOOLBAR: Snapshot = {
  type: "button",
  label: "Tabs",
  frame: [0, 0, 9, 9],
};
const PAGE: Snapshot = { type: "other", label: "switch", frame: [0, 0, 9, 9] };

function treeOf(...children: Array<Snapshot>): Snapshot {
  return { type: "window", label: "", frame: [0, 0, 9, 9], children };
}

function pageIn(top: Snapshot): Snapshot | null {
  return findNode(top, (node) => node.label === "switch");
}

it("waits for the page the browser lists late, instead of comparing the browser's own toolbar", async () => {
  const later = [treeOf(TOOLBAR), treeOf(TOOLBAR, PAGE)];
  const top = await shownPage(
    "switch",
    treeOf(TOOLBAR),
    pageIn,
    async () => later.shift() ?? treeOf(),
    () => true,
  );
  expect(pageIn(top)).toEqual(PAGE);
});

async function neverListed(isLoaded: boolean): Promise<Snapshot> {
  return shownPage(
    "switch",
    treeOf(TOOLBAR),
    pageIn,
    async () => treeOf(TOOLBAR),
    () => isLoaded,
    30,
  );
}

it("ends as infrastructure when the browser loaded the page and never listed it, and fails when the page never loaded", async () => {
  await expect(neverListed(true)).rejects.toMatchObject({
    name: "InfraError",
    message:
      "the browser loaded the page switch but never listed it in its accessibility tree within 0.03 s",
  });
  await expect(neverListed(false)).rejects.toMatchObject({
    name: "Error",
    message: "the browser never loaded the page switch within 0.03 s",
  });
});

it("counts a side that listed nothing, so two empty trees never match", () => {
  expect(treeDifferences([], [])).toEqual([
    "the reference listed nothing to compare",
    "the app listed nothing to compare",
  ]);
  expect(treeDifferences(["button"], ["button"])).toEqual([]);
});

it("accepts the permission dialog only where a case asks for it", () => {
  const dialog = "com.google.android.permissioncontroller";
  expect(isOwnWindow(dialog, "com.android.chrome")).toBe(false);
  expect(
    isOwnWindow(dialog, "com.android.chrome", ".permissioncontroller"),
  ).toBe(true);
});

const LAUNCHER = "com.google.android.apps.nexuslauncher";
const DUMP = `<?xml version='1.0'?><hierarchy rotation="0"><node index="0" text="" package="${LAUNCHER}" bounds="[0,0][9,9]"/></hierarchy>`;

it("never takes the tree of another app's window, and names that app", async () => {
  expect(frontPackage(DUMP)).toBe(LAUNCHER);
  const read = () => ({ top: treeOf(TOOLBAR, PAGE), front: LAUNCHER });
  await expect(
    settledTree(
      read,
      (top, front) =>
        isOwnWindow(front, "dev.nativium.devapp.lab") ? top : null,
      0,
      1,
    ),
  ).rejects.toThrow(`the window in front belonged to ${LAUNCHER}`);
  expect(await settledTree(read, (top) => top, 0, 1)).toEqual(
    treeOf(TOOLBAR, PAGE),
  );
});
