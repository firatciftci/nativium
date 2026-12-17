(async () => {
  const out = {};
  const attempt = (f) => {
    try {
      const v = f();
      return v;
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const ae = new MessageEvent("x");
  out.msg = [
    attempt(() => ae.initMessageEvent()),
    (ae.initMessageEvent("a"),
    JSON.stringify([
      ae.type,
      ae.bubbles,
      ae.cancelable,
      ae.data,
      ae.origin,
      ae.lastEventId,
      ae.source,
      ae.ports.length,
    ])),
    attempt(() => ae.initMessageEvent("b", 1, 0, { k: 1 }, 7, 8, null, null)),
    JSON.stringify([
      ae.type,
      ae.bubbles,
      ae.cancelable,
      ae.data,
      ae.origin,
      ae.lastEventId,
      ae.source,
    ]),
    attempt(() => ae.initMessageEvent("c", true, true, 1, "", "", 5)),
    attempt(() => ae.initMessageEvent("c", true, true, 1, "", "", null, [1])),
    attempt(() => ae.initMessageEvent("c", true, true, 1, "", "", null, 5)),
  ];
  const ch = new MessageChannel();
  ae.initMessageEvent("d", false, false, 0, "", "", null, [ch.port1]);
  out.msg.push(
    ae.ports.length,
    Object.isFrozen(ae.ports),
    ae.ports === ae.ports,
  );
  let during;
  const target = new EventTarget();
  target.addEventListener("e", (event) => {
    event.initMessageEvent("z", true, true, 9);
    during = [event.type, event.data];
  });
  target.dispatchEvent(new MessageEvent("e", { data: 1 }));
  out.msg.push(during);
  const te = document.createEvent("TextEvent");
  out.text = [
    te.data,
    te.type,
    attempt(() => te.initTextEvent()),
    (te.initTextEvent("t"),
    JSON.stringify([te.type, te.bubbles, te.cancelable, te.view, te.data])),
    attempt(() => te.initTextEvent("u", true, true, 5, "d")),
    (te.initTextEvent("u", true, true, null, 7), te.data),
    te instanceof UIEvent,
    Object.getPrototypeOf(TextEvent.prototype) === UIEvent.prototype,
    document.createEvent("textevent").constructor.name,
  ];
  const be = document.createEvent("BeforeUnloadEvent");
  out.before = [
    be.returnValue,
    be.type,
    be instanceof Event,
    Object.getPrototypeOf(BeforeUnloadEvent.prototype) === Event.prototype,
  ];
  be.initEvent("beforeunload", true, true);
  be.returnValue = null;
  out.before.push(be.returnValue);
  be.returnValue = undefined;
  out.before.push(be.returnValue, be.defaultPrevented);
  const frame = document.createElement("iframe");
  frame.srcdoc = "<p>a</p>";
  document.body.append(frame);
  await new Promise((r) => {
    frame.onload = r;
  });
  const seen = await new Promise((resolve) => {
    frame.contentWindow.addEventListener("beforeunload", (event) =>
      resolve([
        event.constructor.name,
        event.cancelable,
        event.bubbles,
        event.returnValue,
        event.isTrusted,
        event.defaultPrevented,
      ]),
    );
    frame.srcdoc = "<p>b</p>";
  });
  out.before.push(seen);
  frame.remove();
  return out;
})();
