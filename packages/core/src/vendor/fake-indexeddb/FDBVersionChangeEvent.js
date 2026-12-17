import FakeEvent from "./lib/FakeEvent.js";
class FDBVersionChangeEvent extends FakeEvent {
  constructor(type, parameters = {}) {
    super(type);
    this._newVersion = parameters.newVersion !== undefined ? parameters.newVersion : null;
    this._oldVersion = parameters.oldVersion !== undefined ? parameters.oldVersion : 0;
  }
  get newVersion() {
    return this._newVersion;
  }
  get oldVersion() {
    return this._oldVersion;
  }
  get [Symbol.toStringTag]() {
    return "IDBVersionChangeEvent";
  }
}
export default FDBVersionChangeEvent;