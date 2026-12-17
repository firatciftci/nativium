(async () => {
  const attempt = (f) => {
    try {
      return String(f());
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const keys = Object.getOwnPropertyNames(Clipboard.prototype).map((key) => {
    const d = Object.getOwnPropertyDescriptor(Clipboard.prototype, key);
    return [
      key,
      d.enumerable,
      typeof d.value === "function" ? d.value.length : typeof d.value,
    ];
  });
  return {
    type: typeof Clipboard,
    length: Clipboard.length,
    name: Clipboard.name,
    keys,
    parent:
      Object.getPrototypeOf(Clipboard.prototype) === EventTarget.prototype,
    parentCtor: Object.getPrototypeOf(Clipboard) === EventTarget,
    instance: navigator.clipboard instanceof Clipboard,
    tag: Object.prototype.toString.call(navigator.clipboard),
    constructed: attempt(() => new Clipboard()),
    called: attempt(() => Clipboard()),
    descriptor: (() => {
      const d = Object.getOwnPropertyDescriptor(globalThis, "Clipboard");
      return [d.writable, d.enumerable, d.configurable];
    })(),
    illegal: await navigator.clipboard.readText.call({}).then(
      () => "ok",
      (e) => [e.name, e.message],
    ),
  };
})();
