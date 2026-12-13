(async () => {
  const out = {};
  const log = [];
  globalThis.log = log;
  const base = history.length;
  const short = (url) => url.replace(location.origin, "");
  const wait = async (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const limit = async (promise) =>
    Promise.race([
      promise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), 3000),
      ),
    ]);
  const top = () => [
    history.length - base,
    navigation.entries().map((entry) => short(entry.url)),
    navigation.currentEntry.index,
    short(location.href),
  ];
  const frame = document.createElement("iframe");
  const inner = () => frame.contentWindow;
  const framed = () => [
    short(inner().document.URL),
    inner().history.length - base,
    inner()
      .navigation.entries()
      .map((entry) => short(entry.url)),
    inner().navigation.currentEntry?.index ?? null,
  ];
  const onPopState = (event) => log.push(["top popstate", event.state]);
  addEventListener("popstate", onPopState);
  const onNavigate = (event) =>
    log.push([
      "top navigate",
      event.navigationType,
      short(event.destination.url),
    ]);
  navigation.addEventListener("navigate", onNavigate);
  out.start = top();
  frame.src = "/a.html";
  const loaded = async () =>
    new Promise((resolve) =>
      frame.addEventListener("load", resolve, { once: true }),
    );
  let next = loaded();
  document.body.append(frame);
  const blank = inner().navigation;
  blank.addEventListener("navigate", (event) =>
    log.push([
      "blank navigate",
      event.navigationType,
      short(event.destination.url),
    ]),
  );
  out.sync = [
    frame.contentDocument?.URL ?? null,
    inner().location.href,
    inner().navigation.entries().length,
  ];
  await limit(next);
  await wait(30);
  out.initial = [
    top(),
    framed(),
    inner().navigation.activation?.navigationType ?? null,
    short(inner().document.referrer),
    inner().navigation === blank,
    inner().document.location === inner().location,
    inner().location.ancestorOrigins.length,
  ];
  history.pushState(1, "", "/t1");
  out.afterTopPush = [top(), framed()];
  next = loaded();
  frame.src = "/b.html";
  out.afterSrcSet = short(inner().document.URL);
  await limit(next);
  await wait(30);
  out.afterFrameB = [top(), framed()];
  inner().history.pushState("fs", "", "/b2.html");
  out.afterFramePush = [top(), framed(), short(inner().location.href)];
  inner().addEventListener("popstate", (event) =>
    log.push(["frame popstate", event.state]),
  );
  history.back();
  await wait(100);
  out.afterTopBack1 = [top(), framed()];
  next = loaded();
  history.back();
  await limit(next).catch((error) => log.push(["error", String(error)]));
  await wait(30);
  out.afterTopBack2 = [top(), framed()];
  history.back();
  await wait(100);
  out.afterTopBack3 = [top(), framed()];
  next = loaded();
  history.go(2);
  await limit(next).catch((error) => log.push(["error", String(error)]));
  await wait(100);
  out.afterGo2 = [top(), framed()];
  inner().location.hash = "h";
  await wait(50);
  out.afterHash = [top(), framed()];
  history.pushState(2, "", "/t2");
  out.afterTopPush2 = [top(), framed()];
  frame.remove();
  out.afterRemove = top();
  removeEventListener("popstate", onPopState);
  navigation.removeEventListener("navigate", onNavigate);
  out.log = log;
  return JSON.stringify(out);
})();
