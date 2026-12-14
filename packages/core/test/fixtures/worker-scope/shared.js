(async () => {
  const attempt = (body) => {
    try {
      return ["ok", body()];
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const out = {};
  const props = (I) =>
    I == null
      ? null
      : [
          Object.getOwnPropertyNames(I).sort(),
          Object.getOwnPropertyNames(I.prototype).sort(),
        ];
  out.page = [
    props(self.SharedWorker),
    props(self.SharedWorkerGlobalScope),
    attempt(() => new SharedWorker()),
    attempt(() => SharedWorker()),
    attempt(() => new SharedWorker("data:text/javascript,", { type: "nope" })),
  ];
  const body = `
let count = 0;
const shape = () => {
  const own = ["close", "name", "onconnect", "postMessage", "onmessage", "onmessageerror", "requestAnimationFrame", "self", "onerror", "addEventListener"].map((n) => [n, Object.hasOwn(self, n), n in self]);
  const proto = Object.getOwnPropertyNames(SharedWorkerGlobalScope.prototype).filter((n) => n !== "PERSISTENT" && n !== "TEMPORARY").sort();
  const d = (o, n) => { const x = Object.getOwnPropertyDescriptor(o, n); return x == null ? null : [typeof x.get, typeof x.set, typeof x.value, x.enumerable, x.configurable, x.writable ?? null, x.get?.name ?? x.value?.name ?? null, x.value?.length ?? null]; };
  return { own, proto, name: d(self, "name") ?? d(SharedWorkerGlobalScope.prototype, "name"), close: d(self, "close") ?? d(SharedWorkerGlobalScope.prototype, "close"), onconnect: d(self, "onconnect") ?? d(SharedWorkerGlobalScope.prototype, "onconnect"), postMessage: typeof self.postMessage, chain: [Object.getPrototypeOf(self) === SharedWorkerGlobalScope.prototype, Object.getPrototypeOf(SharedWorkerGlobalScope.prototype) === WorkerGlobalScope.prototype, String(self)], selfName: self.name, raf: typeof requestAnimationFrame };
};
onconnect = (event) => {
  count += 1;
  const port = event.ports[0];
  port.postMessage({ count, type: event.type, ctor: event.constructor.name, data: event.data, origin: event.origin, lastEventId: event.lastEventId, sourceIsPort: event.source === port, ports: event.ports.length, isTrusted: event.isTrusted, shape: count === 1 ? shape() : null });
  port.onmessage = (e) => { if (e.data === "close") close(); else if (e.data === "throw") { setTimeout(() => { throw new Error("late"); }); port.postMessage("thrown"); } else port.postMessage(["echo", e.data, count]); };
};`;
  const url = URL.createObjectURL(
    new Blob([body], { type: "text/javascript" }),
  );
  const first = (worker) =>
    new Promise((resolve) => {
      worker.port.onmessage = (e) => resolve(e.data);
      setTimeout(() => resolve("timeout"), 4000);
    });
  const a = new SharedWorker(url, "one");
  out.object = [
    String(a),
    String(a.port),
    a.port instanceof MessagePort,
    a.onerror,
    Object.keys(a),
    a instanceof EventTarget,
  ];
  out.a = await first(a);
  const b = new SharedWorker(url, { name: "one" });
  out.b = await first(b);
  const c = new SharedWorker(url, { name: "two" });
  out.c = await first(c);
  const echo = (worker, value) =>
    new Promise((resolve) => {
      worker.port.onmessage = (e) => resolve(e.data);
      worker.port.postMessage(value);
      setTimeout(() => resolve("timeout"), 4000);
    });
  out.echo = [await echo(a, 1), await echo(b, 2), await echo(c, 3)];
  const errors = [];
  a.onerror = (e) => errors.push(["a", e.constructor.name, e.message ?? null]);
  out.thrown = await echo(a, "throw");
  await new Promise((r) => setTimeout(r, 300));
  out.runtimeErrors = errors.slice();
  const bad = new SharedWorker(
    URL.createObjectURL(
      new Blob(["throw new Error('boom')"], { type: "text/javascript" }),
    ),
  );
  out.bad = await new Promise((resolve) => {
    bad.onerror = (e) =>
      resolve([
        e.constructor.name,
        e.type,
        e.message ?? null,
        e.cancelable,
        e.bubbles,
      ]);
    setTimeout(() => resolve("no error"), 3000);
  });
  const mismatch = new SharedWorker(url, { name: "one", type: "module" });
  out.mismatch = await new Promise((resolve) => {
    mismatch.onerror = (e) => resolve(["error", e.constructor.name]);
    mismatch.port.onmessage = (e) => resolve(["message", e.data.count]);
    setTimeout(() => resolve("nothing"), 2000);
  });
  a.port.postMessage("close");
  await new Promise((r) => setTimeout(r, 300));
  const d = new SharedWorker(url, "one");
  out.afterClose = await first(d);
  return JSON.stringify(out);
})();
