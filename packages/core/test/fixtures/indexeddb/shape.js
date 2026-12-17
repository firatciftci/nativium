(async () => {
  const req = (r) =>
    new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  const name = "shape-" + Math.random();
  const open = indexedDB.open(name, 3);
  let upgrade = null;
  open.onupgradeneeded = (event) => {
    upgrade = event;
    const db = open.result;
    const store = db.createObjectStore("s", {
      keyPath: "id",
      autoIncrement: true,
    });
    store.createIndex("i", "v", { unique: true, multiEntry: false });
  };
  const db = await req(open);
  const tx = db.transaction(["s"], "readwrite", { durability: "relaxed" });
  const store = tx.objectStore("s");
  const index = store.index("i");
  const put = store.put({ v: 1 });
  await req(put);
  const cursorRequest = store.openCursor();
  const cursor = await req(cursorRequest);
  await req(store.put({ v: 2 }));
  const records = [
    ...(await req(store.getAllRecords({ direction: "prev" }))),
    ...(await req(index.getAllRecords({ query: 1 }))),
    ...(await req(store.getAllRecords({ query: IDBKeyRange.lowerBound(5) }))),
  ].map((record) => [
    String(record),
    record.key,
    record.primaryKey,
    record.value.v,
  ]);
  let constructed;
  try {
    constructed = String(new IDBRecord());
  } catch (e) {
    constructed = e.name;
  }
  const range = IDBKeyRange.bound(1, 5, true, false);
  const shape = (value, iface, only) => {
    const own =
      only == null && value != null
        ? Object.getOwnPropertyNames(value)
            .filter((n) => !n.startsWith("_"))
            .sort()
        : [];
    const proto = globalThis[iface].prototype;
    const members = (
      only ??
      Object.getOwnPropertyNames(proto).filter(
        (n) => n !== "constructor" && !n.startsWith("_"),
      )
    )
      .sort()
      .map((n) => {
        const d = Object.getOwnPropertyDescriptor(proto, n);
        return [
          n,
          d.get ? "get" : "",
          d.set ? "set" : "",
          typeof d.value === "function" ? "fn" : "",
          d.enumerable,
          d.configurable,
        ];
      });
    return { own, members };
  };
  const strict = (target, key, value) => {
    "use strict";
    try {
      target[key] = value;
      return ["ok", String(target[key])];
    } catch (e) {
      return [e.name];
    }
  };
  const values = {
    db: [db.name === name, db.version, [...db.objectStoreNames]],
    tx: [
      tx.mode,
      tx.durability,
      tx.db === db,
      [...tx.objectStoreNames],
      tx.error,
    ],
    store: [
      store.name,
      store.keyPath,
      store.autoIncrement,
      [...store.indexNames],
      store.transaction === tx,
    ],
    index: [
      index.name,
      index.keyPath,
      index.multiEntry,
      index.unique,
      index.objectStore === store,
    ],
    request: [
      put.readyState,
      put.source === store,
      put.transaction === tx,
      open.source,
      open.transaction,
      open.readyState,
    ],
    cursor: [
      cursor.value.v,
      cursor.key,
      cursor.primaryKey,
      cursor.direction,
      cursor.source === store,
      cursor.request === cursorRequest,
    ],
    range: [range.lower, range.upper, range.lowerOpen, range.upperOpen],
    upgrade: [
      upgrade.oldVersion,
      upgrade.newVersion,
      upgrade instanceof IDBVersionChangeEvent,
    ],
    writes: [
      strict(put, "readyState", "x"),
      strict(db, "version", 9),
      strict(range, "lower", 0),
      strict(tx, "mode", "x"),
      strict(index, "unique", false),
    ],
    handlers: [
      put.onsuccess !== null,
      open.onblocked,
      db.onversionchange,
      db.onclose,
      tx.oncomplete,
    ],
    records: [records, constructed],
  };
  const shapes = {
    IDBDatabase: shape(db, "IDBDatabase"),
    IDBTransaction: shape(tx, "IDBTransaction"),
    IDBObjectStore: shape(store, "IDBObjectStore"),
    IDBIndex: shape(index, "IDBIndex"),
    IDBRequest: shape(put, "IDBRequest"),
    IDBOpenDBRequest: shape(open, "IDBOpenDBRequest"),
    IDBCursorWithValue: shape(cursor, "IDBCursorWithValue"),
    IDBCursor: shape(cursor, "IDBCursor"),
    IDBKeyRange: shape(range, "IDBKeyRange"),
    IDBVersionChangeEvent: shape(upgrade, "IDBVersionChangeEvent", [
      "newVersion",
      "oldVersion",
    ]),
    IDBFactory: shape(indexedDB, "IDBFactory"),
    IDBRecord: shape(records.length > 0 ? null : null, "IDBRecord", [
      "key",
      "primaryKey",
      "value",
    ]),
  };
  await new Promise((resolve) => {
    tx.oncomplete = resolve;
  });
  db.close();
  await req(indexedDB.deleteDatabase(name));
  return { values, shapes };
})();
