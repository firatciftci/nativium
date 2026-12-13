(async () => {
  const out = {};
  const wait = async (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const frame = document.createElement("iframe");
  frame.src = "/a.html";
  const loaded = async () =>
    new Promise((resolve) =>
      frame.addEventListener("load", resolve, { once: true }),
    );
  let next = loaded();
  document.body.append(frame);
  await next;
  await wait(30);
  const view = frame.contentWindow;
  const old = {
    navigation: view.navigation,
    history: view.history,
    location: view.location,
    document: view.document,
  };
  next = loaded();
  frame.src = "/b.html";
  await next;
  await wait(30);
  const attempt = (name, run) => {
    try {
      out[name] = ["ok", run()];
    } catch (error) {
      out[name] = ["throw", error.name, error.message];
    }
  };
  const settle = async (name, result) => {
    out[name] = await Promise.race([
      Promise.allSettled([result.committed, result.finished]).then((all) =>
        all.map((each) => [each.status, each.reason?.name ?? null]),
      ),
      wait(300).then(() => "pending"),
    ]);
  };
  attempt("entries", () => old.navigation.entries().length);
  attempt("current", () => old.navigation.currentEntry);
  attempt("flags", () => [
    old.navigation.canGoBack,
    old.navigation.canGoForward,
    old.navigation.transition,
    old.navigation.activation?.navigationType ?? null,
  ]);
  let result = null;
  attempt("navigate", () => {
    result = old.navigation.navigate("/c.html");
    return typeof result;
  });
  if (result != null) await settle("navigateResult", result);
  result = null;
  attempt("reload", () => {
    result = old.navigation.reload();
    return typeof result;
  });
  if (result != null) await settle("reloadResult", result);
  attempt("update", () => old.navigation.updateCurrentEntry({ state: 1 }));
  attempt("length", () => old.history.length);
  attempt("state", () => old.history.state);
  attempt("push", () => old.history.pushState(1, ""));
  attempt("back", () => old.history.back());
  attempt("scrollRestoration", () => old.history.scrollRestoration);
  attempt("href", () => old.location.href.replace(location.origin, ""));
  attempt("hash", () => old.location.hash);
  attempt("assign", () => old.location.assign("/c.html"));
  attempt("documentLocation", () => old.document.location);
  attempt("referrer", () =>
    view.document.referrer.replace(location.origin, ""),
  );
  await wait(100);
  out.final = view.document.URL.replace(location.origin, "");
  frame.remove();
  return JSON.stringify(out);
})();
