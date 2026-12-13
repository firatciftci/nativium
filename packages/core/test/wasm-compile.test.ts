import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

function leb(value: number): Array<number> {
  const bytes: Array<number> = [];
  let rest = value;
  do {
    const byte = rest & 127;
    rest >>>= 7;
    bytes.push(rest === 0 ? byte : byte | 128);
  } while (rest !== 0);
  return bytes;
}

function section(id: number, body: Array<number>): Array<number> {
  return [id, ...leb(body.length), ...body];
}

function manyFunctions(count: number): Uint8Array<ArrayBuffer> {
  const body = [0, 32, 0, 65, 1, 106, 65, 3, 108, 65, 7, 115, 11];
  const types: Array<number> = [...leb(count)];
  const code: Array<number> = [...leb(count)];
  for (let index = 0; index < count; index++) {
    types.push(0);
    code.push(...leb(body.length), ...body);
  }
  return new Uint8Array([
    0,
    97,
    115,
    109,
    1,
    0,
    0,
    0,
    ...section(1, [1, 96, 1, 127, 1, 127]),
    ...section(3, types),
    ...section(10, code),
  ]);
}

it("compiles a large module off the JS thread, so timers keep firing", async () => {
  const app = render(Counter);
  try {
    const bytes = manyFunctions(20_000);
    let ticks = 0;
    let isDone = false;
    const tick = (): void => {
      ticks += 1;
      if (!isDone) setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
    const module = await WebAssembly.compile(bytes);
    isDone = true;
    expect(WebAssembly.Module.exports(module)).toEqual([]);
    expect(ticks).toBeGreaterThan(3);
  } finally {
    await app.destroy();
  }
});
