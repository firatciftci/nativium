const IS_DECLARED = false;
const shared = Object.getOwnPropertyDescriptor(globalThis, "SharedArrayBuffer");
const state = { isIsolated: IS_DECLARED };

export function isCrossOriginIsolated(): boolean {
  return state.isIsolated;
}

export function setCrossOriginIsolated(isIsolated: boolean): void {
  state.isIsolated = isIsolated;
  if (isIsolated && shared != null)
    Object.defineProperty(globalThis, "SharedArrayBuffer", shared);
  else Reflect.deleteProperty(globalThis, "SharedArrayBuffer");
}

export function installCrossOriginIsolated(target: object = globalThis): void {
  Object.defineProperty(target, "crossOriginIsolated", {
    get: () => state.isIsolated,
    enumerable: true,
    configurable: true,
  });
  setCrossOriginIsolated(IS_DECLARED);
}
