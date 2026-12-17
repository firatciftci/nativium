(async () => {
  const attempt = (f) => {
    try {
      const v = f();
      return v === undefined ? "undefined" : v;
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const out = {};
  const proto = (type) =>
    typeof type !== "function"
      ? typeof type
      : Object.getOwnPropertyNames(type.prototype)
          .sort()
          .map((key) => {
            const d = Object.getOwnPropertyDescriptor(type.prototype, key);
            return [
              key,
              typeof d.get,
              typeof d.value === "function" ? d.value.length : null,
            ];
          });
  out.types = [
    "ReportingObserver",
    "Report",
    "ReportBody",
    "CSPViolationReportBody",
    "DeprecationReportBody",
    "InterventionReportBody",
  ].map((name) => [
    name,
    proto(globalThis[name]),
    typeof globalThis[name] === "function"
      ? [
          globalThis[name].length,
          attempt(() => String(new globalThis[name](() => {}))),
        ]
      : null,
  ]);
  out.errors = [
    attempt(() => new ReportingObserver()),
    attempt(() => new ReportingObserver(5)),
    attempt(() => String(new ReportingObserver(() => {}, { types: "x" }))),
    attempt(() => String(new ReportingObserver(() => {}, 5))),
  ];
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = "img-src 'none'";
  document.head.append(meta);
  const early = new ReportingObserver(() => {}, { buffered: false });
  const img = document.createElement("img");
  img.src = "https://elsewhere.test/blocked.png";
  document.body.append(img);
  await new Promise((r) => setTimeout(r, 300));
  const seen = await new Promise((resolve) => {
    const observer = new ReportingObserver(
      (reports, self) =>
        resolve([
          reports.length,
          self === observer,
          reports.map((r) => [
            Object.prototype.toString.call(r),
            r.type,
            r.url,
            Object.prototype.toString.call(r.body),
            JSON.stringify(r),
            JSON.stringify(r.body),
            Object.keys(r),
            Object.getOwnPropertyNames(Object.getPrototypeOf(r)).sort(),
          ]),
        ]),
      { buffered: true },
    );
    observer.observe();
  });
  out.buffered = seen;
  out.early = [early.takeRecords().length];
  early.observe();
  const earlyCalls = [];
  const early2 = new ReportingObserver((reports) =>
    earlyCalls.push(reports.length),
  );
  early2.observe();
  early2.disconnect();
  const calls = { filtered: 0, all: [], early: 0 };
  const filtered = new ReportingObserver(
    () => {
      calls.filtered++;
    },
    { types: ["deprecation"] },
  );
  filtered.observe();
  const all = new ReportingObserver(function (reports, self) {
    calls.all.push([
      reports.length,
      this === all,
      self === all,
      reports[0].body.blockedURL,
      reports[0].body.lineNumber,
    ]);
  });
  all.observe();
  all.observe();
  const img2 = document.createElement("img");
  img2.src = "https://elsewhere.test/blocked2.png";
  document.body.append(img2);
  await new Promise((r) => setTimeout(r, 300));
  const records = all.takeRecords();
  out.live = [
    records.length,
    calls,
    earlyCalls,
    filtered.takeRecords().length,
    early.takeRecords().length,
  ];
  all.disconnect();
  filtered.disconnect();
  early.disconnect();
  return out;
})();
