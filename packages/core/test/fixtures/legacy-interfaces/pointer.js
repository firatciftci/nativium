(async () => {
  const out = {};
  const attempt = (f) => {
    try {
      return f();
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const inner = new PointerEvent("pointermove", { clientX: 3, pointerId: 7 });
  const e = new PointerEvent("pointermove", {
    coalescedEvents: [inner],
    predictedEvents: [inner, inner],
  });
  const list = e.getCoalescedEvents();
  out.basic = [
    PointerEvent.prototype.getCoalescedEvents.length,
    list.length,
    list[0] === inner,
    list === e.getCoalescedEvents(),
    Object.isFrozen(list),
    Array.isArray(list),
    e.getPredictedEvents().length,
    e.getPredictedEvents()[1] === inner,
    list[0].target,
    list[0].isTrusted,
  ];
  out.errors = [
    attempt(() => new PointerEvent("x", { coalescedEvents: [1] })),
    attempt(() => new PointerEvent("x", { coalescedEvents: 5 })),
    attempt(() => new PointerEvent("x", { coalescedEvents: null })),
    attempt(
      () => new PointerEvent("x", { predictedEvents: [new MouseEvent("x")] }),
    ),
    attempt(() =>
      PointerEvent.prototype.getCoalescedEvents.call(new MouseEvent("x")),
    ),
  ];
  out.other = [
    new PointerEvent("pointerdown", {
      coalescedEvents: [inner],
    }).getCoalescedEvents().length,
    new PointerEvent("pointerdown", {
      predictedEvents: [inner],
    }).getPredictedEvents().length,
  ];
  const target = document.createElement("div");
  document.body.append(target);
  let seen;
  target.addEventListener("pointermove", (event) => {
    seen = [
      event.getCoalescedEvents().length,
      event.getCoalescedEvents()[0]?.target === target,
    ];
  });
  target.dispatchEvent(
    new PointerEvent("pointermove", { coalescedEvents: [inner] }),
  );
  out.dispatched = seen;
  return out;
})();
