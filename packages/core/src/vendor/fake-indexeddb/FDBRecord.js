class FDBRecord {
  constructor(key, primaryKey, value) {
    this._key = key;
    this._primaryKey = primaryKey;
    this._value = value;
  }
  get key() {
    return this._key;
  }
  get primaryKey() {
    return this._primaryKey;
  }
  get value() {
    return this._value;
  }
  get [Symbol.toStringTag]() {
    return "IDBRecord";
  }
}
export default FDBRecord;