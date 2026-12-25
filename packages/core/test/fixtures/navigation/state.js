(async () => {
  const log = [];
  const rel = (u) => (u == null ? u : String(u).replace(location.origin, ""));
  const err = (e) => (e == null ? e : { name: e.name, message: e.message });
  let current = "";
  const push = (x) => log.push(current + ": " + JSON.stringify(x));
  const onNavigate = { fn: null };
  navigation.addEventListener("navigate", (e) => {
    push({
      navigate: e.navigationType,
      url: rel(e.destination.url),
      info: e.info,
      dl: e.downloadRequest,
      ci: e.canIntercept,
      cancelable: e.cancelable,
      same: e.destination.sameDocument,
    });
    onNavigate.fn?.(e);
  });
  navigation.addEventListener("navigatesuccess", () =>
    push({ success: rel(location.href) }),
  );
  navigation.addEventListener("navigateerror", (e) =>
    push({ error: err(e.error) }),
  );
  navigation.addEventListener("currententrychange", (e) =>
    push({
      change: e.navigationType,
      url: rel(navigation.currentEntry.url),
      state: navigation.currentEntry.getState(),
      hstate: history.state,
    }),
  );
  addEventListener("popstate", () => push({ popstate: rel(location.href) }));
  const step = async (name, fn) => {
    current = name;
    try {
      const value = fn();
      if (value && typeof value.then === "function") await value;
    } catch (e) {
      push({ threw: err(e) });
    }
    push({ sync: "end" });
    await settle();
    onNavigate.fn = null;
    push({
      after: rel(location.href),
      index: navigation.currentEntry.index,
      n: navigation.entries().length,
      state: navigation.currentEntry.getState(),
      hstate: history.state,
    });
  };
  const attempt = (name, fn) => {
    try {
      fn();
      push({ [name]: "ok" });
    } catch (e) {
      push({ [name]: err(e) });
    }
  };
  await step("scroll before commit", () => {
    onNavigate.fn = (e) => {
      e.intercept({
        precommitHandler: () => attempt("scrollPre", () => e.scroll()),
      });
      attempt("scrollListener", () => e.scroll());
    };
    navigation.navigate("/s1");
  });
  await step("replaceState keeps state", () => {
    navigation.updateCurrentEntry({ state: { kept: 1 } });
    history.replaceState({ c: 1 }, "", "/r1");
  });
  await step("pushState state", () => {
    history.pushState({ c: 2 }, "", "/r2");
  });
  await step("navigate intercepted hstate", () => {
    onNavigate.fn = (e) => e.intercept();
    navigation.navigate("/r3", { state: 5 });
  });
  await step("reload intercepted hstate", () => {
    history.replaceState({ c: 3 }, "");
    onNavigate.fn = (e) => e.intercept();
    navigation.reload();
  });
  await step("location.reload", () => {
    onNavigate.fn = (e) => e.intercept();
    awaitEvent(navigation, "navigatesuccess");
    location.reload();
  });
  await step("history.go(0)", () => {
    onNavigate.fn = (e) => e.intercept();
    awaitEvent(navigation, "navigatesuccess");
    history.go(0);
  });
  await step("back info", () => {
    awaitEvent(window, "popstate");
    history.back();
  });
  await step("double back", () => {
    navigation.back().committed.then(
      () => push({ b1: rel(location.href) }),
      (e) => push({ b1err: err(e) }),
    );
    navigation.back().committed.then(
      () => push({ b2: rel(location.href) }),
      (e) => push({ b2err: err(e) }),
    );
  });
  await step("push same url", () => {
    onNavigate.fn = (e) => e.intercept();
    navigation.navigate(location.href, { history: "push" });
  });
  await step("download link", () => {
    const a = document.createElement("a");
    a.href = "/file.txt";
    a.download = "name.txt";
    document.body.append(a);
    onNavigate.fn = (e) => {
      attempt("dlIntercept", () => e.intercept());
      e.preventDefault();
    };
    a.click();
    a.remove();
  });
  await step("download link no name", () => {
    const a = document.createElement("a");
    a.href = "/file2.txt";
    a.download = "";
    document.body.append(a);
    onNavigate.fn = (e) => e.preventDefault();
    a.click();
    a.remove();
  });
  await step("reload during ongoing", async () => {
    onNavigate.fn = (e) =>
      e.intercept({ handler: () => new Promise((r) => setTimeout(r, 10)) });
    navigation
      .navigate("/slow")
      .finished.catch((e) => push({ slowErr: err(e) }));
    navigation.reload().finished.then(() => push({ reloaded: true }));
    await new Promise((r) => setTimeout(r, 30));
  });
  await step("traverse during ongoing", async () => {
    onNavigate.fn = (e) => {
      if (e.navigationType !== "traverse")
        e.intercept({
          handler: () =>
            new Promise((r) => e.signal.addEventListener("abort", r)),
        });
    };
    navigation
      .navigate("/slow2")
      .finished.catch((e) => push({ slow2Err: err(e) }));
    navigation.back().finished.then(
      () => push({ backed: rel(location.href) }),
      (e) => push({ backErr: err(e) }),
    );
    await new Promise((r) => setTimeout(r, 30));
  });
  await step("onnavigate handler", () => {
    navigation.onnavigate = (e) => {
      push({ viaHandler: e.navigationType });
      e.intercept();
    };
    navigation.navigate("/oh");
    navigation.onnavigate = null;
  });
  return JSON.stringify(log, null, 1);
})();
