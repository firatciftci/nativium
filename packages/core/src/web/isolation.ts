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

function isIsolatedNow(): boolean {
  return state.isIsolated;
}

Object.defineProperty(isIsolatedNow, "name", {
  value: "get crossOriginIsolated",
});

export function installCrossOriginIsolated(target: object = globalThis): void {
  Object.defineProperty(target, "crossOriginIsolated", {
    get: isIsolatedNow,
    enumerable: true,
    configurable: true,
  });
  setCrossOriginIsolated(IS_DECLARED);
}
