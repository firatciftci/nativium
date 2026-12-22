import { expect, it } from "vitest";
import { iosSlices } from "./ios-frameworks.ts";

function targets(sdk?: string): Array<string> {
  return iosSlices(sdk).map((slice) => slice.rust);
}

it("builds every target unless a device job names its own, and refuses a name it doesn't know", () => {
  expect(targets()).toEqual(["aarch64-apple-ios", "aarch64-apple-ios-sim"]);
  expect(targets("iphonesimulator")).toEqual(["aarch64-apple-ios-sim"]);
  expect(targets("iphoneos")).toEqual(["aarch64-apple-ios"]);
  expect(() => iosSlices("macosx")).toThrow('NATIVIUM_IOS_SDK is "macosx"');
});
