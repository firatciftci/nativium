(async () => {
  const out = {};
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("dsl-probe-" + Math.random(), 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("b");
      request.result.createObjectStore("a");
      store.createIndex("y", "y");
      store.createIndex("x", "x");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const names = db.objectStoreNames;
  const attempt = (f) => {
    try {
      return f();
    } catch (e) {
      return [e.name, e.message];
    }
  };
  out.db = [
    String(names),
    names === db.objectStoreNames,
    names.length,
    names[0],
    names[1],
    names[2],
    names.item(0),
    names.item(-1),
    names.item("1"),
    names.item(4294967296),
    names.contains("a"),
    names.contains("c"),
    attempt(() => names.item()),
    attempt(() => names.contains()),
    [...names],
    Object.keys(names),
    JSON.stringify(names),
    typeof names[Symbol.iterator],
    names[Symbol.iterator] === Array.prototype[Symbol.iterator]
      ? "array iterator"
      : "own",
    Object.getOwnPropertyNames(names),
    "0" in names,
    Object.getOwnPropertyDescriptor(names, 0),
  ];
  names[0] = "zz";
  out.db.push(names[0]);
  names[5] = "q";
  out.db.push(names[5], Object.getOwnPropertyNames(names));
  const tx = db.transaction(["b"]);
  const store = tx.objectStore("b");
  out.tx = [
    String(tx.objectStoreNames),
    [...tx.objectStoreNames],
    [...store.indexNames],
    store.indexNames === store.indexNames,
  ];
  out.loc = [
    String(location.ancestorOrigins),
    location.ancestorOrigins === location.ancestorOrigins,
  ];
  db.close();
  out.worker = await new Promise((resolve) => {
    const w = new Worker(
      URL.createObjectURL(
        new Blob(
          [
            "postMessage([typeof DOMStringList, Object.getOwnPropertyNames(DOMStringList.prototype)])",
          ],
          { type: "text/javascript" },
        ),
      ),
    );
    w.onmessage = (e) => resolve(e.data);
  });
  return out;
})();
