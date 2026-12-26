import { afterEach, expect, it, vi } from "vitest";
import { Crypto } from "#web/crypto";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

it("lists and opens the camera in a release app that has no Web Crypto", async () => {
  vi.spyOn(Crypto.prototype, "subtle", "get").mockImplementation(() => {
    throw new Error("this build doesn't link web-crypto");
  });
  const app = launch(Counter);
  app.permissions.set("camera", "granted");
  try {
    const found = await navigator.mediaDevices.enumerateDevices();
    expect(found.map(({ kind }) => kind)).toContain("videoinput");
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    const [track] = stream.getVideoTracks();
    expect(track?.getSettings().deviceId).toMatch(/^[\da-f]{64}$/);
    track?.stop();
  } finally {
    await app.destroy();
  }
});
