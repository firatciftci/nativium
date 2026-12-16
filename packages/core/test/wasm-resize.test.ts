import { render } from "@nativium/svelte/headless";
import process from "node:process";
import { expect, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const PAGE = 65_536;

function resizes(): Array<string> {
  const memory = new WebAssembly.Memory({ initial: 0, maximum: 4 });
  const buffer = memory.toResizableBuffer();
  const results: Array<string> = [];
  for (const length of [2 * PAGE, 3 * PAGE - 1, PAGE]) {
    try {
      buffer.resize(length);
      results.push(`ok ${buffer.byteLength}`);
    } catch (error) {
      results.push(String(error));
    }
  }
  return results;
}

it.skipIf(process.platform === "win32")(
  "refuses resizes that aren't page multiples in every app the process renders",
  async () => {
    const expected = [
      `ok ${2 * PAGE}`,
      "RangeError: ArrayBuffer.prototype.resize: Invalid length parameter",
      "RangeError: ArrayBuffer.prototype.resize: Invalid length parameter",
    ];
    for (let round = 0; round < 2; round++) {
      const app = render(Counter);
      try {
        expect(resizes()).toEqual(expected);
      } finally {
        await app.destroy();
      }
    }
  },
);
