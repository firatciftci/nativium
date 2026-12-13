import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { binding } from "#binding";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

interface ResizableArrayBuffer {
  readonly buffer: ArrayBuffer;
  readonly address: number;
  readonly byteLength: number;
  resize: (length: number) => boolean;
  byte: (offset: number) => number | null;
  setByte: (offset: number, value: number) => boolean;
}

const native = binding as {
  externalSharedArrayBuffer: (length: number) => SharedArrayBuffer;
  releasedSharedBlocks: () => number;
  ResizableArrayBuffer: new (
    length: number,
    maxLength: number,
  ) => ResizableArrayBuffer;
};

function share(): Int32Array {
  return new Int32Array(native.externalSharedArrayBuffer(16));
}

it("makes a SharedArrayBuffer over memory the binding owns and releases it once unused", async () => {
  const buffer = native.externalSharedArrayBuffer(16);
  const view = new Int32Array(buffer);
  expect(Object.prototype.toString.call(buffer)).toBe(
    "[object SharedArrayBuffer]",
  );
  expect([buffer.byteLength, buffer.growable]).toEqual([16, false]);
  expect([Atomics.add(view, 1, 5), Atomics.load(view, 1)]).toEqual([0, 5]);
  const waiting = Atomics.waitAsync(view, 2, 0);
  expect(Atomics.notify(view, 2)).toBe(1);
  expect(await waiting.value).toBe("ok");

  const released = native.releasedSharedBlocks();
  share();
  for (let round = 0; round < 20; round++) {
    if (native.releasedSharedBlocks() > released) break;
    gc();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(native.releasedSharedBlocks()).toBeGreaterThan(released);
});

function views(buffer: ArrayBuffer): Array<Uint8Array> {
  return [
    new Uint8Array(buffer),
    new Uint8Array(buffer, 4),
    new Uint8Array(buffer, 0, 4),
    new Uint8Array(buffer, 4, 4),
  ];
}

function shape(list: Array<Uint8Array>): Array<Array<number | undefined>> {
  return list.map((view) => [
    view.length,
    view.byteLength,
    view.byteOffset,
    view[0],
    view[3],
  ]);
}

it("grows a resizable ArrayBuffer in place while its views behave as V8's own", () => {
  const resizable = new native.ResizableArrayBuffer(8, 65_536);
  const plain = new ArrayBuffer(8, { maxByteLength: 65_536 });
  const buffer = resizable.buffer;
  expect([buffer.resizable, buffer.maxByteLength, buffer.byteLength]).toEqual([
    true,
    65_536,
    8,
  ]);
  const ours = views(buffer);
  const theirs = views(plain);
  for (const list of [ours, theirs]) list[0]?.set([1, 2, 3, 4, 5, 6, 7, 8]);
  const address = resizable.address;

  expect(resizable.resize(4096)).toBe(true);
  plain.resize(4096);
  expect([resizable.address, resizable.byteLength, buffer.byteLength]).toEqual([
    address,
    4096,
    4096,
  ]);
  expect(shape(ours)).toEqual(shape(theirs));
  expect(resizable.setByte(4000, 7)).toBe(true);
  expect(ours[0]?.[4000]).toBe(7);
  ours[0]?.set([9], 100);
  expect(resizable.byte(100)).toBe(9);

  buffer.resize(6);
  plain.resize(6);
  expect([resizable.address, resizable.byteLength]).toEqual([address, 6]);
  expect(shape(ours)).toEqual(shape(theirs));
  expect(resizable.byte(6)).toBe(null);

  expect(resizable.resize(65_537)).toBe(false);
  expect(resizable.byteLength).toBe(6);
  expect(() => new native.ResizableArrayBuffer(9, 8)).toThrow(
    "Invalid array buffer length",
  );
});
