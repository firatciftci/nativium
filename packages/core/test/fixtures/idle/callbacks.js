(async () => {
  const out = {};
  const attempt = (body) => {
    try {
      return ["ok", body()];
    } catch (e) {
      return [e.name, e.message];
    }
  };
  out.shape = [
    typeof requestIdleCallback,
    requestIdleCallback.length,
    cancelIdleCallback.length,
    typeof IdleDeadline,
    Object.getOwnPropertyNames(IdleDeadline.prototype).sort(),
    typeof Object.getOwnPropertyDescriptor(IdleDeadline.prototype, "didTimeout")
      ?.get,
    Object.prototype.toString.call(IdleDeadline.prototype),
    Object.getOwnPropertyDescriptor(window, "requestIdleCallback") != null,
    Object.getOwnPropertyDescriptor(Window.prototype, "requestIdleCallback") !=
      null,
  ];
  out.errors = [
    attempt(() => requestIdleCallback()),
    attempt(() => requestIdleCallback(5)),
    attempt(() => requestIdleCallback(() => {}, 5)),
    attempt(() => requestIdleCallback(() => {}, { timeout: "x" })),
    attempt(() => requestIdleCallback(() => {}, { timeout: -1 })),
    attempt(() => cancelIdleCallback()),
    attempt(() => cancelIdleCallback("abc")),
    attempt(() => new IdleDeadline()),
  ];
  for (const id of out.errors)
    if (id[0] === "ok" && typeof id[1] === "number") cancelIdleCallback(id[1]);
  const a = requestIdleCallback(() => {});
  const b = requestIdleCallback(() => {});
  const t = setTimeout(() => {}, 0);
  cancelIdleCallback(a);
  cancelIdleCallback(b);
  clearTimeout(t);
  out.handles = [typeof a, b - a, a > 0];
  const order = [];
  await new Promise((resolve) => {
    let pending = 2;
    const done = () => {
      pending -= 1;
      if (pending === 0) resolve();
    };
    requestIdleCallback(function (deadline) {
      order.push([
        "idle1",
        deadline.didTimeout,
        deadline.timeRemaining() >= 0,
        deadline.timeRemaining() <= 50,
        typeof this,
        this === window,
        arguments.length,
      ]);
      requestIdleCallback(() => {
        order.push(["idle-nested"]);
        done();
      });
      Promise.resolve().then(() => order.push(["idle1 micro"]));
    });
    requestIdleCallback(() => order.push(["idle2"]));
    setTimeout(() => order.push(["timeout0"]), 0);
    requestAnimationFrame(() => {
      order.push(["raf"]);
      done();
    });
    Promise.resolve().then(() => order.push(["micro"]));
    const c = requestIdleCallback(() => order.push(["canceled"]));
    cancelIdleCallback(c);
  });
  const at = (name) => order.findIndex((entry) => entry[0] === name);
  out.order = [
    order[0],
    order.filter((entry) => entry[0].startsWith("idle")),
    at("timeout0") < at("idle1"),
    at("raf") >= 0,
    at("canceled"),
  ];
  const timed = await new Promise((resolve) => {
    requestIdleCallback(
      (deadline) =>
        resolve([
          deadline.didTimeout,
          deadline.didTimeout
            ? deadline.timeRemaining() === 0
            : deadline.timeRemaining() >= 0 && deadline.timeRemaining() <= 50,
        ]),
      { timeout: 5 },
    );
    const end = performance.now() + 40;
    while (performance.now() < end);
    setTimeout(() => {
      const s = performance.now() + 40;
      while (performance.now() < s);
    }, 0);
  });
  out.timed = timed;
  const thrown = await new Promise((resolve) => {
    const seen = [];
    const handler = (e) => {
      seen.push(["error", e.message]);
      e.preventDefault();
    };
    window.addEventListener("error", handler);
    requestIdleCallback(() => {
      throw new Error("boom");
    });
    requestIdleCallback(() => {
      seen.push(["after"]);
      window.removeEventListener("error", handler);
      resolve(seen);
    });
  });
  out.thrown = thrown;
  const deadlineObj = await new Promise((resolve) =>
    requestIdleCallback((d) => resolve(d)),
  );
  out.deadline = [
    Object.prototype.toString.call(deadlineObj),
    deadlineObj.timeRemaining() >= 0,
    deadlineObj instanceof IdleDeadline,
    Object.keys(deadlineObj).length,
  ];
  return JSON.stringify(out);
})();
