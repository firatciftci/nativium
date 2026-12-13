export const detachedBuffers = new WeakSet<ArrayBuffer>();

export function detachBuffer(
  buffer: ArrayBuffer,
  detached: WeakSet<ArrayBuffer> = detachedBuffers,
): void {
  const hermes: unknown = Reflect.get(globalThis, "HermesInternal");
  const native: unknown =
    hermes == null ? null : Reflect.get(hermes, "detachArrayBuffer");
  if (typeof native !== "function") {
    buffer.transfer();
    return;
  }
  Reflect.apply(native, undefined, [buffer]);
  detached.add(buffer);
}

export function installTransfer(
  detached: WeakSet<ArrayBuffer> = detachedBuffers,
): void {
  if ("transfer" in ArrayBuffer.prototype) return;
  const methods = {
    transfer(this: ArrayBuffer, newLength?: number): ArrayBuffer {
      if (detached.has(this))
        throw new TypeError(
          "Cannot perform ArrayBuffer.prototype.transfer on a detached ArrayBuffer",
        );
      const length =
        newLength === undefined ? this.byteLength : Math.trunc(newLength);
      if (!(length >= 0 && length <= Number.MAX_SAFE_INTEGER))
        throw new RangeError("Invalid array buffer length");
      const out = new ArrayBuffer(length);
      new Uint8Array(out).set(
        new Uint8Array(this, 0, Math.min(length, this.byteLength)),
      );
      detachBuffer(this, detached);
      return out;
    },
    transferToFixedLength(this: ArrayBuffer, newLength?: number): ArrayBuffer {
      return methods.transfer.call(this, newLength);
    },
  };
  for (const [name, value] of Object.entries(methods))
    Reflect.defineProperty(ArrayBuffer.prototype, name, {
      value,
      writable: true,
      configurable: true,
    });
  Reflect.defineProperty(ArrayBuffer.prototype, "detached", {
    get(this: ArrayBuffer): boolean {
      return detached.has(this);
    },
    configurable: true,
  });
}
