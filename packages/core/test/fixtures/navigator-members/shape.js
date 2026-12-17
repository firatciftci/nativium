(async () => {
  const out = {};
  const attempt = (f) => {
    try {
      const v = f();
      return v === undefined ? "undefined" : v;
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const proto = (type) =>
    Object.getOwnPropertyNames(type.prototype)
      .sort()
      .map((key) => {
        const d = Object.getOwnPropertyDescriptor(type.prototype, key);
        return [
          key,
          typeof d.get,
          typeof d.set,
          typeof d.value === "function" ? d.value.length : typeof d.value,
          d.enumerable,
          d.configurable,
          d.writable ?? null,
        ];
      });
  out.protos = ["Plugin", "PluginArray", "MimeType", "MimeTypeArray"].map(
    (name) => [
      name,
      typeof globalThis[name],
      proto(globalThis[name]),
      attempt(() => new globalThis[name]()),
      Object.prototype.toString.call(globalThis[name].prototype),
    ],
  );
  const nav = (key) => {
    const d = Object.getOwnPropertyDescriptor(Navigator.prototype, key);
    return d == null
      ? null
      : [
          typeof d.get,
          typeof d.set,
          typeof d.value === "function" ? d.value.length : null,
          d.enumerable,
          d.configurable,
        ];
  };
  out.nav = [
    "plugins",
    "mimeTypes",
    "pdfViewerEnabled",
    "javaEnabled",
    "sendBeacon",
    "virtualKeyboard",
  ].map((key) => [key, nav(key)]);
  const { plugins, mimeTypes } = navigator;
  out.values = [
    String(plugins),
    String(mimeTypes),
    plugins === navigator.plugins,
    mimeTypes === navigator.mimeTypes,
    plugins.length,
    mimeTypes.length,
    navigator.pdfViewerEnabled,
    navigator.javaEnabled(),
    attempt(() => plugins.item()),
    plugins.item(0),
    plugins.namedItem("x"),
    attempt(() => plugins.namedItem()),
    attempt(() => plugins.refresh()),
    mimeTypes.item(0),
    mimeTypes.namedItem("application/pdf"),
    attempt(() => mimeTypes.item()),
    plugins[0],
    plugins.x,
    Object.keys(plugins),
    [...plugins].length,
    typeof plugins[Symbol.iterator],
    JSON.stringify(plugins),
  ];
  out.illegal = [
    attempt(() => Navigator.prototype.javaEnabled.call({})),
    attempt(() => PluginArray.prototype.item.call({}, 0)),
    attempt(() =>
      Object.getOwnPropertyDescriptor(Navigator.prototype, "plugins").get.call(
        {},
      ),
    ),
  ];
  return out;
})();
