import FDBRequest from "./FDBRequest.js";
class FDBOpenDBRequest extends FDBRequest {
  _onupgradeneeded = null;
  _onblocked = null;
  get onupgradeneeded() {
    return this._onupgradeneeded;
  }
  set onupgradeneeded(value) {
    this._onupgradeneeded = typeof value === "object" || typeof value === "function" ? value : null;
  }
  get onblocked() {
    return this._onblocked;
  }
  set onblocked(value) {
    this._onblocked = typeof value === "object" || typeof value === "function" ? value : null;
  }
  get [Symbol.toStringTag]() {
    return "IDBOpenDBRequest";
  }
}
export default FDBOpenDBRequest;