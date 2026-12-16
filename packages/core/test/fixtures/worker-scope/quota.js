(async () => {
  const attempt = (body) => {
    try {
      return ["ok", String(body())];
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const Q = self.QuotaExceededError;
  const e = new Q("m", { quota: 10, requested: 20 });
  const props = [
    Object.getOwnPropertyNames(Q).sort(),
    Object.getOwnPropertyNames(Q.prototype).sort(),
    Object.getPrototypeOf(Q) === DOMException,
    Object.getPrototypeOf(Q.prototype) === DOMException.prototype,
    Q.length,
  ];
  return {
    props,
    e: [
      e.name,
      e.message,
      e.code,
      e.quota,
      e.requested,
      e instanceof DOMException,
      String(e),
      Object.prototype.toString.call(e),
      Object.keys(e),
    ],
    d: (() => {
      const x = new Q();
      return [x.name, x.message, x.code, x.quota, x.requested];
    })(),
    errs: [
      attempt(() => new Q("m", { quota: -1 })),
      attempt(() => new Q("m", { requested: -1 })),
      attempt(() => new Q("m", { quota: 5, requested: 1 })),
      attempt(() => new Q("m", { quota: NaN })),
      attempt(() => Q("m")),
      attempt(() => new Q("m", 5)),
    ],
    desc: ["quota", "requested"].map((n) => {
      const d = Object.getOwnPropertyDescriptor(Q.prototype, n);
      return [
        typeof d.get,
        typeof d.set,
        d.enumerable,
        d.configurable,
        d.get.name,
      ];
    }),
    clone: (() => {
      const c = structuredClone(e);
      return [c.constructor.name, c.name, c.message, c.quota, c.requested];
    })(),
    plain: (() => {
      const x = new DOMException("m", "QuotaExceededError");
      return [x.name, x.code, x.constructor.name];
    })(),
  };
})();
