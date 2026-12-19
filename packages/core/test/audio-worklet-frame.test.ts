import { expect, it } from "vitest";
import * as webaudio from "#web/parts/webaudio";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

it("gives a processor built while its context is suspended the context's current frame, in a process that ran no other audio", async () => {
  const app = launch(Counter, { url: "https://app.test/" });
  for (const [name, value] of Object.entries(webaudio))
    Reflect.set(globalThis, name, value);
  try {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    oscillator.connect(context.destination);
    oscillator.start();
    while (context.currentTime === 0)
      await new Promise((resolve) => setTimeout(resolve, 10));
    await context.suspend();
    const time = context.currentTime;
    const url = URL.createObjectURL(
      new Blob(
        [
          `registerProcessor("frame", class extends AudioWorkletProcessor {
  constructor() { super(); this.port.postMessage({ frame: currentFrame, time: currentTime }); }
  process() { return false; }
});`,
        ],
        { type: "text/javascript" },
      ),
    );
    await context.audioWorklet.addModule(url);
    const node = new AudioWorkletNode(context, "frame");
    const reply = await new Promise((resolve) => {
      node.port.addEventListener("message", (event) => resolve(event.data));
      node.port.start();
    });
    expect(reply).toEqual({
      frame: Math.round(time * context.sampleRate),
      time,
    });
    await context.close();
  } finally {
    await app.destroy();
  }
}, 60_000);
