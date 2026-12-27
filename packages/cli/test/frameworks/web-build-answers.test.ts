import { HeadlessHost } from "@nativium/core/internal/dev";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { inFrontOf, passOn } from "./front.ts";
import { SETTLE, stop, text } from "./harness.ts";
import { serveWebBuild } from "./web-builds.ts";

const WARNED = `console.warn = (text) => { localStorage.setItem("warned", text); }; location.href = "/fallback"`;

it.for(["next", "nuxt", "react-router", "sveltekit", "tanstack-start"])(
  "starts frameworks/%s when the server answers an unknown address with its web build",
  { timeout: 600_000 },
  async (name) => {
    const { build, child, origin } = await serveWebBuild(name);
    const front = await inFrontOf(origin, (key, request, response) => {
      const isDocument = request.headers["sec-fetch-dest"] === "document";
      if (!isDocument || key !== "GET /fallback") return false;
      passOn(request, response, origin, { address: "/" });
      return true;
    });
    const host = new HeadlessHost(front.origin, {
      script: path.join(build, "native/main.js"),
    });
    const shows = async (code: string, wanted: string): Promise<void> => {
      await vi.waitFor(() => {
        expect(String(host.evaluate(code))).toContain(wanted);
      }, SETTLE);
    };
    try {
      await host.start();
      await shows(text(".count"), "Count: 0");
      host.evaluate(WARNED);
      await shows(
        `location.pathname + " " + ${text("h1")}`,
        "/fallback Not found",
      );
      expect(host.evaluate('localStorage.getItem("warned")')).toContain(
        "/fallback' with the app's web build",
      );
    } finally {
      host.close();
      front.close();
      await stop(child);
    }
  },
);
