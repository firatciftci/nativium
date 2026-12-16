"use strict";
function dispose(log) {
  {
    using first = { [Symbol.dispose]: () => log.push("first") };
    using second = { [Symbol.dispose]: () => log.push("second") };
    log.push(typeof first, typeof second);
  }
  return log;
}
async function load(name) {
  await using handle = { [Symbol.asyncDispose]: async () => {} };
  const module = await import(name);
  return [module, handle];
}
const label = `${dispose([]).join(",")}`;
let value = 0;
value ??= 1;
value ||= 2;
value &&= 3;
globalThis.result = { label, load, value, nested: globalThis?.result?.label ?? null };
