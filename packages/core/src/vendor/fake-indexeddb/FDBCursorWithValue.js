import FDBCursor from "./FDBCursor.js";
class FDBCursorWithValue extends FDBCursor {
  _value = undefined;
  constructor(source, range, direction, request) {
    super(source, range, direction, request);
  }
  get value() {
    return this._value;
  }
  get [Symbol.toStringTag]() {
    return "IDBCursorWithValue";
  }
}
export default FDBCursorWithValue;