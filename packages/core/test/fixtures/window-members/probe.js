(async () => {
  const out = {};
  const show = (v) =>
    typeof v === "function"
      ? `function ${v.name} ${v.length}`
      : typeof v === "object" && v !== null
        ? Object.prototype.toString.call(v)
        : v;
  const keys = [
    "blur",
    "captureEvents",
    "clientInformation",
    "close",
    "closed",
    "crashReport",
    "external",
    "focus",
    "isSecureContext",
    "locationbar",
    "menubar",
    "moveBy",
    "moveTo",
    "name",
    "opener",
    "originAgentCluster",
    "personalbar",
    "releaseEvents",
    "resizeBy",
    "resizeTo",
    "screenLeft",
    "screenTop",
    "screenX",
    "screenY",
    "scrollbars",
    "status",
    "statusbar",
    "stop",
    "toolbar",
  ];
  out.descriptors = keys.map((k) => {
    const d = Object.getOwnPropertyDescriptor(window, k) ?? {};
    return [
      k,
      Object.hasOwn(Window.prototype, k),
      typeof d.get,
      typeof d.set,
      "value" in d,
      d.writable,
      d.enumerable,
      d.configurable,
      d.get?.name,
      d.set?.name,
      show(window[k]),
    ];
  });
  const attempt = async (f) => {
    try {
      const v = await f();
      return ["ok", show(v)];
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const proto = (name) =>
    Object.getOwnPropertyNames(globalThis[name].prototype)
      .sort()
      .map((k) => {
        const d = Object.getOwnPropertyDescriptor(
          globalThis[name].prototype,
          k,
        );
        return [
          k,
          typeof d.get,
          typeof d.value === "function" ? d.value.length : null,
          d.enumerable,
        ];
      });
  out.interfaces = ["BarProp", "External", "CrashReportContext"].map((name) => [
    name,
    proto(name),
    String(globalThis[name]),
    Object.prototype.toString.call(globalThis[name].prototype),
  ]);
  out.constructors = await Promise.all(
    ["BarProp", "External", "CrashReportContext"].map((name) =>
      attempt(() => new globalThis[name]()),
    ),
  );
  out.bars = [
    "locationbar",
    "menubar",
    "personalbar",
    "scrollbars",
    "statusbar",
    "toolbar",
  ].map((k) => [
    window[k].visible,
    window[k] === window[k],
    window[k] === locationbar,
  ]);
  out.external = [
    external.AddSearchProvider("x"),
    external.IsSearchProviderInstalled("x"),
    external === window.external,
  ];
  out.calls = await Promise.all([
    attempt(() => captureEvents(1)),
    attempt(() => releaseEvents()),
    attempt(() => focus()),
    attempt(() => blur()),
    attempt(() => stop()),
    attempt(() => moveTo()),
    attempt(() => moveTo(1)),
    attempt(() => moveBy()),
    attempt(() => resizeTo()),
    attempt(() => resizeBy(1)),
    attempt(() => moveTo(Symbol("x"), 1)),
  ]);
  out.client = clientInformation === navigator;
  out.secure = [isSecureContext, originAgentCluster, closed];
  const crash = window.crashReport;
  out.crash = [crash === window.crashReport];
  for (const step of [
    () => crash.set("a", "b"),
    () => crash.delete("a"),
    () => crash.initialize(),
  ])
    out.crash.push(await attempt(step));
  const pending = crash.initialize(64);
  out.crash.push(await attempt(() => crash.set("a", "b")));
  out.crash.push(await attempt(() => pending));
  for (const step of [
    () => crash.initialize(1024),
    () => crash.set("a", "b"),
    () => crash.set("a"),
    () => crash.set("key", "x".repeat(40)),
    () => crash.set("key", "x".repeat(30)),
    () => crash.set("<>", "<>"),
    () => crash.set("c", "d"),
    () => crash.delete("a"),
    () => crash.delete("missing"),
    () => crash.set("c", "d"),
    () => crash.delete(),
  ])
    out.crash.push(await attempt(step));
  name = "abc";
  out.name = [name, window.name];
  name = 5;
  out.name.push(window.name);
  name = "";
  status = "hi";
  out.status = [status];
  status = undefined;
  out.status.push(status);
  status = "";
  opener = null;
  out.opener = [
    opener,
    Object.getOwnPropertyDescriptor(window, "opener")?.value,
  ];
  return out;
})();
