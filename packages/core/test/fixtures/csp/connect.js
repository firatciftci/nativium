async (a, b) => {
  const out = [];
  const result = {};
  document.addEventListener("securitypolicyviolation", (e) => {
    out.push([
      e.target === document ? "document" : e.target.nodeName,
      e.effectiveDirective,
      e.blockedURI,
      e.disposition,
      e.sample,
      e.lineNumber,
      e.columnNumber,
    ]);
  });
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = `default-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:1 ${b}/open/`;
  document.head.append(meta);
  const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
  const describe = (error) => `${error.name}: ${error.message}`;
  const xhr = new XMLHttpRequest();
  const events = [];
  for (const type of ["loadstart", "error", "load", "loadend"])
    xhr.addEventListener(type, () =>
      events.push([type, xhr.readyState, xhr.status]),
    );
  xhr.open("GET", `${b}/closed.json`);
  xhr.send();
  events.push(["after send", xhr.readyState]);
  const sync = new XMLHttpRequest();
  try {
    sync.open("GET", `${b}/closed.json`, false);
    sync.send();
    result.sync = "ok";
  } catch (error) {
    result.sync = [describe(error), sync.readyState];
  }
  const allowed = new XMLHttpRequest();
  allowed.open("GET", `${b}/open/x.json`);
  await new Promise((resolve) => {
    allowed.onloadend = resolve;
    allowed.send();
  });
  result.allowed = [allowed.status, allowed.responseText];
  const socket = new WebSocket("ws://127.0.0.1:2/socket");
  const socketEvents = [["created", socket.readyState]];
  socket.onerror = () => socketEvents.push(["error", socket.readyState]);
  for (const url of [
    `${b}/closed.json`,
    `${b}/open/x.json`,
    `${a}/same.json`,
    "data:text/plain,hi",
    URL.createObjectURL(new Blob(["x"])),
  ]) {
    try {
      const response = await fetch(url);
      result[url.startsWith("blob:") ? "blob" : url] = [
        response.status,
        await response.text(),
      ];
    } catch (error) {
      result[url.startsWith("blob:") ? "blob" : url] = describe(error);
    }
  }
  await tick();
  await tick();
  result.events = events;
  result.socket = socketEvents;
  return { result, out };
};
