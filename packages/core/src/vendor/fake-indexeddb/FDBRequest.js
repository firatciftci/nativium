import { InvalidStateError } from "./lib/errors.js";
import FakeEventTarget from "./lib/FakeEventTarget.js";
class FDBRequest extends FakeEventTarget {
  _result = null;
  _source = null;
  _transaction = null;
  _readyState = "pending";
  _onsuccess = null;
  _onerror = null;
  get source() {
    return this._source;
  }
  get transaction() {
    return this._transaction;
  }
  get readyState() {
    return this._readyState;
  }
  get onsuccess() {
    return this._onsuccess;
  }
  set onsuccess(value) {
    this._onsuccess = typeof value === "object" || typeof value === "function" ? value : null;
  }
  get onerror() {
    return this._onerror;
  }
  set onerror(value) {
    this._onerror = typeof value === "object" || typeof value === "function" ? value : null;
  }
  get error() {
    if (this.readyState === "pending") {
      throw new InvalidStateError();
    }
    return this._error ?? null;
  }
  get result() {
    if (this.readyState === "pending") {
      throw new InvalidStateError();
    }
    return this._result;
  }
  get [Symbol.toStringTag]() {
    return "IDBRequest";
  }
}
export default FDBRequest;