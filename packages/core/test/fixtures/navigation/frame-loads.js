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
  const describe = (inner) => {
    const own = inner.navigation;
    return {
      url: short(inner.document.URL),
      entries: own
        .entries()
        .map((entry) => [short(entry.url), entry.index, entry.sameDocument]),
      current:
        own.currentEntry == null
          ? null
          : [short(own.currentEntry.url), own.currentEntry.index],
      back: own.canGoBack,
      forward: own.canGoForward,
      activation:
        own.activation == null
          ? null
          : [
              own.activation.navigationType,
              short(own.activation.entry?.url ?? ""),
              short(own.activation.from?.url ?? ""),
            ],
      lengths: [history.length - base, inner.history.length - base],
      state: inner.history.state,
    };
  };
  const frame = document.createElement("iframe");
  frame.srcdoc =
    "<script>var oldVar = 1; addEventListener('pagehide', (e) => parent.log.push(['srcdoc pagehide', e.persisted, e.target === document])); addEventListener('beforeunload', () => parent.log.push(['srcdoc beforeunload'])); document.addEventListener('visibilitychange', () => parent.log.push(['srcdoc vis', document.visibilityState]));</script>";
  const loaded = async () =>
    new Promise((resolve) =>
      frame.addEventListener("load", resolve, { once: true }),
    );
  frame.addEventListener("load", () =>
    log.push(["iframe load", short(frame.contentDocument?.URL ?? "")]),
  );
  let next = loaded();
  document.body.append(frame);
  await limit(next);
  await wait(30);
  const view = frame.contentWindow;
  const first = {
    navigation: view.navigation,
    location: view.location,
    history: view.history,
    document: view.document,
  };
  view.addEventListener("message", () => log.push(["old message listener"]));
  log.push(["before assign"]);
  next = loaded();
  view.location.href = "/a.html";
  log.push([
    "after assign",
    short(view.document.URL),
    short(view.location.href),
  ]);
  await limit(next).catch((error) => log.push(["error", String(error)]));
  await wait(30);
  out.identity = [
    frame.contentWindow === view,
    typeof view.oldVar,
    view.window === view,
    view.self === view,
    view.document.defaultView === view,
    view.navigation === first.navigation,
    view.location === first.location,
    view.history === first.history,
    view.document === first.document,
    first.document.defaultView,
    first.navigation.currentEntry,
    first.location.href,
  ];
  out.afterA = describe(view);
  view.postMessage("x", "*");
  await wait(50);
  log.push(["reload"]);
  next = loaded();
  view.location.reload();
  await limit(next).catch((error) => log.push(["error", String(error)]));
  await wait(30);
  out.afterReload = describe(view);
  log.push(["navigate b"]);
  next = loaded();
  const navigationB = view.navigation;
  navigationB.addEventListener("navigate", (event) =>
    log.push([
      "navigate event",
      event.navigationType,
      short(event.destination.url),
      event.canIntercept,
      event.destination.sameDocument,
      event.cancelable,
    ]),
  );
  const result = navigationB.navigate("/b.html", { state: { s: 1 } });
  result.committed.then(
    () => log.push(["committed"]),
    (error) => log.push(["committed rejected", error.name]),
  );
  result.finished.then(
    () => log.push(["finished"]),
    (error) => log.push(["finished rejected", error.name]),
  );
  await limit(next).catch((error) => log.push(["error", String(error)]));
  await wait(50);
  out.afterB = describe(view);
  out.bState = view.navigation.currentEntry.getState();
  log.push(["back"]);
  next = loaded();
  view.history.back();
  await limit(next).catch((error) => log.push(["error", String(error)]));
  await wait(50);
  out.afterBack = describe(view);
  log.push(["navigation reload"]);
  next = loaded();
  const reloaded = view.navigation.reload({ state: 5 });
  reloaded.committed.then(
    () => log.push(["reload committed"]),
    (error) => log.push(["reload committed rejected", error.name]),
  );
  await limit(next).catch((error) => log.push(["error", String(error)]));
  await wait(50);
  out.afterNavigationReload = describe(view);
  out.reloadState = view.navigation.currentEntry.getState();
  log.push(["back to srcdoc"]);
  next = loaded();
  view.navigation.traverseTo(view.navigation.entries()[0].key);
  await limit(next).catch((error) => log.push(["error", String(error)]));
  await wait(50);
  out.afterSrcdoc = describe(view);
  out.srcdocScript = [
    typeof frame.contentWindow.oldVar,
    typeof view.oldVar,
    frame.contentWindow === view,
    view.eval("globalThis === window"),
  ];
  frame.remove();
  out.log = log;
  return JSON.stringify(out);
})();
