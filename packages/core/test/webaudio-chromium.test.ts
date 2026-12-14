import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { headlessAudio } from "#headless-audio";
import { ConstructedDOMException } from "#web/events";
import { exposeInterfaces } from "#web/idl";
import * as webaudio from "#web/parts/webaudio";
import { decoding, renders, surface } from "./fixtures/webaudio-probes.ts";

installWindow();
Reflect.set(globalThis, "__nativium", { audio: headlessAudio });
for (const [name, value] of Object.entries(webaudio))
  Reflect.set(globalThis, name, value);
Reflect.set(globalThis, "DOMException", ConstructedDOMException);
exposeInterfaces();

const TOLERANCE = 1e-4;
const DIFFERENT_WAVEFORMS = new Set(["square", "sawtooth", "triangle"]);
const TOLERATED = new Map([["curve", 3e-4]]);

const { args, context: PHONE } = inject("phone");
const server = await chromium.launchServer({ args });
const browser = await chromium.connect(server.wsEndpoint());
const context = await browser.newContext(PHONE);
const page = await context.newPage();
await page.route("http://localhost/audio", async (route) =>
  route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
);
await page.goto("http://localhost/audio");

afterAll(async () => {
  await server.kill();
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
});
