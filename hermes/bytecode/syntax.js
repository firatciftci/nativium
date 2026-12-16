"use strict";
async function* numbers(limit) {
  for (let index = 0; index < limit; index++) yield await index;
}
class Counter {
  #count = 0;
  static created = 0;
  static {
    Counter.created += 1;
  }
  get count() {
    return this.#count;
  }
  increment() {
    this.#count += 1;
    return this;
  }
}
function block() {
  const before = () => late;
  let late = 1;
  return before();
}
async function collect() {
  const values = [];
  for await (const value of numbers(3)) values.push(value);
  return values;
}
const patterns = [/(?<year>\d{4})-(?<day>\d{2})|(?<day>\d{2})\/(?<year>\d{4})/, /[\p{L}--[a-z]]/v, /(?i:abc)d/];
globalThis.result = { counter: new Counter().increment().count, block, collect, patterns };
