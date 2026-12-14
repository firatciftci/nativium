(async () => {
  const out = {};
  const attempt = (body) => {
    try {
      return ["ok", body()];
    } catch (e) {
      return [e.name, e.message];
    }
  };
  out.rafErrors = [
    attempt(() => requestAnimationFrame()),
    attempt(() => requestAnimationFrame(5)),
    attempt(() => cancelAnimationFrame()),
    attempt(() => cancelAnimationFrame("x")),
  ];
  const order = [];
  await new Promise((resolve) => {
    const a = requestAnimationFrame((t) => {
      order.push(["a", typeof t, t <= performance.now()]);
      out.same = t;
    });
    const b = requestAnimationFrame((t) => {
      order.push(["b", t === out.same]);
      requestAnimationFrame((t2) => {
        order.push(["nested", t2 > t]);
        resolve();
      });
    });
    const c = requestAnimationFrame(() => order.push(["canceled"]));
    cancelAnimationFrame(c);
    order.push(["ids", typeof a, b - a, c - b]);
    setTimeout(() => order.push(["t0"]), 0);
    Promise.resolve().then(() => order.push(["micro"]));
  });
  delete out.same;
  out.order = order;
  const events = [];
  onunhandledrejection = (e) => {
    events.push([
      "onunhandled",
      e.constructor.name,
      e.reason,
      e.cancelable,
      e.isTrusted,
      e.promise instanceof Promise,
    ]);
    e.preventDefault();
  };
  addEventListener("rejectionhandled", (e) =>
    events.push(["handled", e.reason, e.cancelable]),
  );
  const p = Promise.reject("boom");
  await new Promise((r) => setTimeout(r, 20));
  p.catch(() => {});
  await new Promise((r) => setTimeout(r, 20));
  out.rejections = events;
  const errs = [];
  onerror = function (message, filename, lineno, colno, error) {
    errs.push([
      "onerror",
      arguments.length,
      typeof message,
      error?.message,
      this === self,
    ]);
    return true;
  };
  addEventListener("error", (e) =>
    errs.push(["listener", e.constructor.name, e.message, e.defaultPrevented]),
  );
  setTimeout(() => {
    throw new Error("kaboom");
  }, 0);
  await new Promise((r) => setTimeout(r, 20));
  out.errors = errs;
  out.handlerCoerce = [typeof onmessage, onlanguagechange, onrejectionhandled];
  out.loc = [
    location instanceof WorkerLocation,
    attempt(() => new WorkerLocation()),
    location.href.slice(0, 5),
    String(location) === location.href,
    JSON.stringify(location),
    attempt(() =>
      Object.getOwnPropertyDescriptor(
        WorkerLocation.prototype,
        "href",
      ).get.call({}),
    ),
    Object.getOwnPropertyDescriptor(WorkerLocation.prototype, "toString")
      .enumerable,
  ];
  const n0 = name;
  name = 5;
  out.name = [
    n0,
    name,
    typeof Object.getOwnPropertyDescriptor(self, "name").value,
  ];
  origin = "x";
  out.origin = [
    origin,
    typeof Object.getOwnPropertyDescriptor(self, "origin").value,
  ];
  return out;
})();
