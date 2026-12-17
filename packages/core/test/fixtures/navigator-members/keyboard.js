(async () => {
  const attempt = (f) => {
    try {
      const v = f();
      return v === undefined ? "undefined" : v;
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const vk = navigator.virtualKeyboard;
  const r = vk.boundingRect;
  const proto = Object.getOwnPropertyNames(VirtualKeyboard.prototype)
    .sort()
    .map((key) => {
      const d = Object.getOwnPropertyDescriptor(VirtualKeyboard.prototype, key);
      return [
        key,
        typeof d.get,
        typeof d.set,
        typeof d.value === "function" ? d.value.length : null,
      ];
    });
  const before = vk.overlaysContent;
  vk.overlaysContent = 1;
  const after = vk.overlaysContent;
  vk.overlaysContent = false;
  return [
    String(vk),
    vk === navigator.virtualKeyboard,
    String(r),
    r === vk.boundingRect,
    [r.x, r.y, r.width, r.height],
    proto,
    before,
    after,
    attempt(() => vk.show()),
    attempt(() => vk.hide()),
    attempt(() => new VirtualKeyboard()),
    Object.getPrototypeOf(VirtualKeyboard.prototype) === EventTarget.prototype,
    vk.ongeometrychange,
    attempt(() =>
      Object.getOwnPropertyDescriptor(
        VirtualKeyboard.prototype,
        "boundingRect",
      ).get.call({}),
    ),
  ];
})();
