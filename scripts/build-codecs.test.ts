import { describe, expect, it } from "vitest";
import { hostSlice } from "./build-codecs.ts";

describe("hostSlice", () => {
  it("names the macOS and Linux slices that the recorder links", () => {
    expect(hostSlice("darwin", "arm64")).toBe("darwin-arm64");
    expect(hostSlice("darwin", "x64")).toBe("darwin-x64");
    expect(hostSlice("linux", "x64")).toBe("linux-x64");
    expect(hostSlice("linux", "arm64")).toBe("linux-arm64");
  });

  it("builds no codecs for Windows, whose binding links none", () => {
    expect(hostSlice("win32", "x64")).toBeNull();
    expect(hostSlice("win32", "arm64")).toBeNull();
  });
});
