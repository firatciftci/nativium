import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { headlessAudio } from "#headless-audio";
import { headlessTracks } from "#headless-tracks";
import {
  allowAutoplay,
  ConstructedDOMException,
  grantActivation,
  resetActivation,
} from "#web/events";
import { exposeInterfaces } from "#web/idl";
import * as mediastream from "#web/parts/mediastream";
import * as webaudio from "#web/parts/webaudio";
import {
  autoplayPolicy,
  decoding,
  renders,
  scripting,
  streaming,
  surface,
} from "./fixtures/webaudio-probes.ts";

installWindow();
Reflect.set(globalThis, "__nativium", {
  audio: headlessAudio,
  tracks: headlessTracks,
});
for (const name of ["MediaStream", "MediaStreamTrack"] as const)
  Reflect.set(globalThis, name, mediastream[name]);
for (const [name, value] of Object.entries(webaudio))
  Reflect.set(globalThis, name, value);
Reflect.set(globalThis, "DOMException", ConstructedDOMException);
exposeInterfaces();
allowAutoplay(true);

const TOLERANCE = 1e-4;
const DIFFERENT_WAVEFORMS = new Set(["square", "sawtooth", "triangle"]);
const TOLERATED = new Map([["curve", 3e-4]]);

const { args, context: PHONE } = inject("phone");
const server = await chromium.launchServer({
  args: [...args, "--autoplay-policy=no-user-gesture-required"],
});
const browser = await chromium.connect(server.wsEndpoint());
const context = await browser.newContext(PHONE);
const page = await context.newPage();
await page.route("http://localhost/audio", async (route) =>
  route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
);
await page.goto("http://localhost/audio");

afterAll(async () => {
  await server.close();
});

function largestDifference(
  actual: Array<number>,
  expected: Array<number>,
): number {
  let largest = actual.length === expected.length ? 0 : Infinity;
  for (const [index, value] of expected.entries())
    largest = Math.max(largest, Math.abs((actual[index] ?? 0) - value));
  return largest;
}

function rms(samples: Array<number>): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / Math.max(samples.length, 1));
}

function correlation(a: Array<number>, b: Array<number>): number {
  if (rms(a) === 0 && rms(b) === 0) return 1;
  let product = 0;
  for (const [index, value] of b.entries()) product += (a[index] ?? 0) * value;
  return product / (rms(a) * rms(b) * Math.max(b.length, 1));
}

describe("web Audio against Chromium", () => {
  it("validates and reports state as Chromium does", async () => {
    expect(await surface()).toEqual(await page.evaluate(surface));
  });

  it("renders offline graphs within the stated tolerance of Chromium", async () => {
    const expected = (await page.evaluate(renders)) as Record<
      string,
      Array<Array<number>>
    >;
    const actual = (await renders()) as Record<string, Array<Array<number>>>;
    const failing: Record<string, Array<unknown>> = {};
    for (const [name, channels] of Object.entries(expected))
      for (const [index, channel] of channels.entries()) {
        const ours = actual[name]?.[index] ?? [];
        const isMatch = DIFFERENT_WAVEFORMS.has(name)
          ? correlation(ours, channel) >= 0.998 &&
            Math.abs(rms(ours) / rms(channel) - 1) <= 0.015
          : largestDifference(ours, channel) <=
            (TOLERATED.get(name) ?? TOLERANCE);
        if (!isMatch)
          failing[name] = [
            largestDifference(ours, channel),
            correlation(ours, channel),
          ];
      }
    expect(failing).toEqual({});
  });

  it("runs script processors as Chromium does", async () => {
    expect(await scripting()).toEqual(await page.evaluate(scripting));
  });

  it("streams through media stream nodes as Chromium does", async () => {
    expect(await streaming()).toEqual(await page.evaluate(streaming));
  });

  it("decodes audio data as Chromium does", async () => {
    const expected = (await page.evaluate(decoding)) as {
      samples: Array<number>;
    };
    const actual = (await decoding()) as { samples: Array<number> };
    expect(
      largestDifference(actual.samples, expected.samples),
    ).toBeLessThanOrEqual(TOLERANCE);
    expect({ ...actual, samples: [] }).toEqual({ ...expected, samples: [] });
  });

  it("starts suspended without a user activation and resumes after a tap", async () => {
    const strict = await chromium.launch({
      args: [...args, "--autoplay-policy=document-user-activation-required"],
    });
    const policy = await strict.newContext(PHONE);
    const tab = await policy.newPage();
    await tab.route("http://localhost/policy", async (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><button id="tap" style="width:200px;height:200px">tap</button><script>
const probe = (${autoplayPolicy.toString()})();
document.getElementById("tap").addEventListener("click", () => {
  globalThis.done = probe.tapped();
});
globalThis.probe = probe;
</script>`,
      }),
    );
    await tab.goto("http://localhost/policy");
    await tab.waitForTimeout(300);
    await tab.tap("#tap");
    const expected = await tab.evaluate(async () => {
      const found = globalThis as unknown as {
        done: Promise<void>;
        probe: { log: Array<unknown> };
      };
      await found.done;
      return found.probe.log;
    });
    await strict.close();
    allowAutoplay(false);
    resetActivation();
    try {
      const probe = autoplayPolicy();
      await new Promise((resolve) => {
        setTimeout(resolve, 300);
      });
      grantActivation();
      await probe.tapped();
      expect(probe.log).toEqual(expected);
    } finally {
      allowAutoplay(true);
    }
  }, 30_000);
});
