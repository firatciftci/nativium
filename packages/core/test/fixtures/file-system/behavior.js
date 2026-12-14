(async () => {
  const out = [];
  const log = (...v) => out.push(v);
  const fail = async (label, body) => {
    try {
      log(label, "ok", await body());
    } catch (e) {
      log(label, e.name, e.message, e instanceof DOMException);
    }
  };
  try {
    const top = await navigator.storage.getDirectory();
    log(
      "root",
      top.kind,
      top.name,
      String(top),
      await top.isSameEntry(await navigator.storage.getDirectory()),
    );
    const tag = String(Math.random()).slice(2);
    const root = await top.getDirectoryHandle(`run-${tag}`, { create: true });
    const errors = await top.getDirectoryHandle(`errors-${tag}`, {
      create: true,
    });
    await fail("missing", () => root.getFileHandle("nope"));
    await fail("badname", () => root.getFileHandle("a/b", { create: true }));
    await fail("dot", () => root.getDirectoryHandle("..", { create: true }));
    await fail("backslash", () => root.getFileHandle("a\\b", { create: true }));
    await fail("badOptions", () => root.getFileHandle("x", 5));
    await fail("empty", () => root.getFileHandle("", { create: true }));
    await fail("noargs", () => root.getFileHandle());
    const file = await root.getFileHandle("a.txt", { create: true });
    log(
      "file",
      file.kind,
      file.name,
      String(file),
      Object.prototype.toString.call(file),
    );
    const w = await file.createWritable();
    log("writable", w.mode, w instanceof WritableStream, w.locked);
    await w.write("hello");
    await w.write(new Uint8Array([33, 33]));
    await w.write(new Blob([" blob"]));
    await w.write({ type: "write", position: 0, data: "J" });
    await w.seek(1);
    await w.write("E");
    await fail("badwrite", () => w.write({ type: "write" }));
    log(
      "closedAfterFail",
      await w.close().then(
        () => "closed",
        (e) => e.name,
      ),
    );
    const w1 = await file.createWritable();
    await w1.write("abc");
    await w1.truncate(2);
    await w1.close();
    let f = await file.getFile();
    log(
      "contents",
      await f.text(),
      f.size,
      f.name,
      f.type,
      typeof f.lastModified,
      f instanceof File,
      f.webkitRelativePath,
    );
    const w2 = await file.createWritable({ keepExistingData: true });
    await w2.write({ type: "seek", position: 2 });
    await w2.write("Z");
    await w2.write({ type: "truncate", size: 5 });
    log("beforeClose", await (await file.getFile()).text());
    await w2.close();
    f = await file.getFile();
    log("keep", JSON.stringify(await f.text()), f.size);
    const w3 = await file.createWritable();
    await w3.write("x");
    await w3.abort();
    log("aborted", await (await file.getFile()).text());
    const w4 = await file.createWritable();
    await w4.write("streamed");
    const writer = w4.getWriter();
    await writer.write(" more");
    await writer.close();
    log("writer", await (await file.getFile()).text());
    await fail("seekBeyond", async () => {
      const s = await file.createWritable({ keepExistingData: true });
      await s.seek(100);
      await s.write("!");
      await s.close();
      return (await file.getFile()).size;
    });
    const dir = await root.getDirectoryHandle("d", { create: true });
    const sub = await dir.getDirectoryHandle("e", { create: true });
    const inner = await sub.getFileHandle("f.bin", { create: true });
    log(
      "resolve",
      await root.resolve(inner),
      await dir.resolve(inner),
      await sub.resolve(dir),
      await root.resolve(root),
    );
    await fail("mismatchFile", () => root.getFileHandle("d"));
    await fail("mismatchDir", () => root.getDirectoryHandle("a.txt"));
    await fail("notEmpty", () => root.removeEntry("d"));
    await fail("removeMissing", () => root.removeEntry("zzz"));
    await root.getFileHandle("b.txt", { create: true });
    const names = [];
    for await (const [name, handle] of root)
      names.push([name, handle.kind, handle.name]);
    names.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    log("entries", names);
    const vals = [];
    for await (const h of root.values()) vals.push(h.name);
    log("values", vals.sort());
    const it = root.entries();
    log(
      "iter",
      Object.prototype.toString.call(it),
      typeof it.next,
      it[Symbol.asyncIterator]() === it,
      Object.getOwnPropertyNames(Object.getPrototypeOf(it)).sort(),
      Object.getPrototypeOf(Object.getPrototypeOf(it)) ===
        Object.getPrototypeOf(
          Object.getPrototypeOf(
            Object.getPrototypeOf((async function* () {})()),
          ),
        ),
    );
    log(
      "same",
      await file.isSameEntry(await root.getFileHandle("a.txt")),
      await file.isSameEntry(root),
      await dir.isSameEntry(await root.getDirectoryHandle("d")),
    );
    log(
      "perm",
      await file.queryPermission(),
      await file.queryPermission({ mode: "readwrite" }),
      await file.requestPermission({ mode: "readwrite" }),
    );
    const b = await root.getFileHandle("b.txt");
    await b.move("c.txt");
    log("moved", b.name, (await b.getFile()).name);
    await b.move(dir);
    log("movedDir", b.name, await root.resolve(b));
    await b.move(sub, "g.txt");
    log("movedBoth", b.name, await root.resolve(b));
    await fail("moveOnto", () => b.move(root, "d"));
    await (
      await (
        await sub.getFileHandle("o.txt", { create: true })
      ).createWritable()
    ).close();
    await fail("moveOntoFile", async () => {
      await b.move("o.txt");
      const k = [];
      for await (const n of sub.keys()) k.push(n);
      return [b.name, k.sort()];
    });
    await fail("moveBadName", () => b.move("x/y"));
    await fail("moveNoArgs", () => b.move());
    await fail("syncMissing", async () => {
      const x = await root.getFileHandle("gone", { create: true });
      await root.removeEntry("gone");
      return typeof x.createSyncAccessHandle === "function"
        ? x.createSyncAccessHandle().then(async (s) => {
            s.close();
            const k = [];
            for await (const n of root.keys()) k.push(n);
            return k.sort();
          })
        : "none";
    });
    const wo = await file.createWritable();
    await wo.write("pending");
    log("whileOpen", await (await file.getFile()).text());
    await wo.close();
    const e = await errors.getFileHandle("e.txt", { create: true });
    await fail("writeNoArgs", async () => {
      const s = await e.createWritable();
      try {
        return await s.write();
      } finally {
        await s.abort();
      }
    });
    await fail("badMode", () => file.createWritable({ mode: "x" }));
    await fail("seekNoPos", () =>
      e.createWritable().then((s) => s.write({ type: "seek" })),
    );
    await fail("truncNoSize", () =>
      e.createWritable().then((s) => s.write({ type: "truncate" })),
    );
    await fail("noType", () =>
      e.createWritable().then((s) => s.write({ data: "x" })),
    );
    await fail("badType", () =>
      e.createWritable().then((s) => s.write({ type: "zap" })),
    );
    await fail("lockAfterError", () =>
      e.createWritable({ mode: "exclusive" }).then((s) => s.mode),
    );
    await fail("removeAfterError", () => errors.removeEntry("e.txt"));
    await root.removeEntry("a.txt");
    await fail("staleFile", () => file.getFile());
    await fail("staleWritable", async () => {
      const s = await file.createWritable();
      await s.write("q");
      await s.close();
      const k = [];
      for await (const n of root.keys()) k.push(n);
      return k.sort();
    });
    await fail("staleRemove", () => file.remove());
    await fail("staleMove", () => file.move("zz.txt"));
    await sub.remove({ recursive: true });
    await fail("staleDir", () => sub.getFileHandle("x", { create: true }));
    const est = await navigator.storage.estimate();
    log("estimate", typeof est.usage, typeof est.quota);
    await dir.getFileHandle("k", { create: true });
    await fail("dirRemoveNonEmpty", () => dir.remove());
    await dir.remove({ recursive: true });
    const left = [];
    for await (const k of root.keys()) left.push(k);
    log("left", left);
    if (typeof FileSystemSyncAccessHandle === "function") {
      const h = await root.getFileHandle("s.bin", { create: true });
      const sync = await h.createSyncAccessHandle();
      log("sync", Object.prototype.toString.call(sync), sync.mode);
      await fail("lockedWritable", () => h.createWritable());
      await fail("lockedSync", () => h.createSyncAccessHandle());
      await fail("lockedGetFile", async () => (await h.getFile()).size);
      log(
        "write",
        sync.write(new Uint8Array([1, 2, 3, 4])),
        sync.write(new Uint8Array([9]), { at: 1 }),
        sync.write(new DataView(new ArrayBuffer(2))),
        sync.getSize(),
      );
      const buf = new Uint8Array(10);
      log(
        "read",
        sync.read(buf, { at: 0 }),
        [...buf],
        sync.read(buf),
        sync.read(new Uint8Array(2), { at: 100 }),
      );
      sync.truncate(2);
      sync.flush();
      log("size", sync.getSize(), sync.write(new Uint8Array([7])));
      log("sizeAfter", sync.getSize());
      await fail("readNoArgs", () => sync.read());
      await fail("readString", () => sync.read("x"));
      await fail("negAt", () => sync.read(new Uint8Array(1), { at: -1 }));
      sync.close();
      sync.close();
      await fail("closedRead", () => sync.read(new Uint8Array(1)));
      await fail("closedSize", () => sync.getSize());
      await fail("closedTruncate", () => sync.truncate(1));
      await fail("closedFlush", () => sync.flush());
      await fail("closedWrite", () => sync.write(new Uint8Array(1)));
      log("after", [
        ...new Uint8Array(await (await h.getFile()).arrayBuffer()),
      ]);
      const ro = await h.createSyncAccessHandle({ mode: "read-only" });
      log("ro", ro.mode);
      await fail("roWrite", () => ro.write(new Uint8Array(1)));
      await fail("roTruncate", () => ro.truncate(1));
      await fail("roFlush", () => ro.flush());
      await fail("removeLocked", () => root.removeEntry("s.bin"));
      await fail("removeLockedHandle", () => h.remove());
      await fail("moveLocked", () => h.move("s2.bin"));
      const ro2 = await h.createSyncAccessHandle({ mode: "read-only" });
      await fail("roThenRw", () => h.createSyncAccessHandle());
      await fail("roThenWritable", () => h.createWritable());
      ro.close();
      ro2.close();
      const sw = await h.createSyncAccessHandle({ mode: "readwrite-unsafe" });
      log("unsafe", sw.mode);
      const sw2 = await h.createSyncAccessHandle({ mode: "readwrite-unsafe" });
      await fail("unsafeThenRw", () => h.createSyncAccessHandle());
      sw.close();
      sw2.close();
      const ws = await h.createWritable({ mode: "siloed" });
      const ws2 = await h.createWritable();
      log("siloed", ws.mode, ws2.mode);
      await fail("siloedThenSync", () => h.createSyncAccessHandle());
      await fail("exclusiveWhileSiloed", () =>
        h.createWritable({ mode: "exclusive" }),
      );
      await ws.close();
      await ws2.close();
      const ex = await h.createWritable({ mode: "exclusive" });
      await fail("exclusiveTwice", () => h.createWritable());
      await ex.close();
      await root.removeEntry("s.bin");
    }
    await root.getFileHandle("r", { create: true });
    await fail("removeRun", () => root.remove({ recursive: true }));
    await fail("afterRemove", async () => {
      const k = [];
      for await (const n of root.keys()) k.push(n);
      return k;
    });
    await fail("recreate", () =>
      root.getFileHandle("x", { create: true }).then((h) => h.name),
    );
    await fail("lookup", () => top.getDirectoryHandle(`run-${tag}`));
  } catch (e) {
    log("THROWN", e.name, e.message, String(e.stack).split("\n").slice(0, 3));
  }
  return out;
})();
