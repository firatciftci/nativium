(async () => {
  const log = [];
  const rel = (u) => (u == null ? u : String(u).replace(location.origin, ""));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const settle = async () => {
    for (let i = 0; i < 5; i++) await tick();
  };
  const err = (e) => (e == null ? e : { name: e.name, message: e.message });
  let current = "";
  const push = (x) => log.push(current + ": " + JSON.stringify(x));
  const onNavigate = { fn: null };
  navigation.addEventListener("navigate", (e) => {
    push({
      navigate: e.navigationType,
      url: rel(e.destination.url),
      hash: e.hashChange,
      cancelable: e.cancelable,
      canIntercept: e.canIntercept,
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
    push({ change: e.navigationType, url: rel(navigation.currentEntry.url) }),
  );
  addEventListener("popstate", () => push({ popstate: rel(location.href) }));
  addEventListener("hashchange", () =>
    push({ hashchange: rel(location.href) }),
  );
  const watch = (name, result) => {
    result.committed.then(
      () => push({ committed: name }),
      (e) => push({ committedRejected: name, error: err(e) }),
    );
    result.finished.then(
      () => push({ finished: name }),
      (e) => push({ finishedRejected: name, error: err(e) }),
    );
    return result;
  };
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
    if (typeof navigation === "object")
      push({
        after: rel(location.href),
        index: navigation.currentEntry.index,
        n: navigation.entries().length,
      });
  };
  const attempt = (name, fn) => {
    try {
      const r = fn();
      push({ [name]: "ok", r: r === undefined ? "undefined" : typeof r });
    } catch (e) {
      push({ [name]: err(e) });
    }
  };

  await step("back at start", () => {
    watch("bs", navigation.back());
  });
  await step("forward at end", () => {
    watch("fe", navigation.forward());
  });
  await step("pushState hash", () => history.pushState(null, "", "#a"));
  await step("location.hash same", () => {
    location.hash = "a";
  });
  await step("navigate same hash", () =>
    watch("sh", navigation.navigate("#a")),
  );
  await step("hash with intercept", () => {
    onNavigate.fn = (e) =>
      e.intercept({
        handler: async () => push({ handler: rel(location.href) }),
      });
    watch("hi", navigation.navigate("#b"));
  });
  await step("location.href same", () => {
    onNavigate.fn = (e) => e.intercept();
    location.href = location.href.split("#")[0];
  });
  await step("prevent then intercept", () => {
    onNavigate.fn = (e) => {
      e.preventDefault();
      attempt("intercept", () => e.intercept());
      push({ aborted: e.signal.aborted });
      queueMicrotask(() => push({ abortedLater: e.signal.aborted }));
    };
    watch("pi", navigation.navigate("/pi"));
  });
  await step("intercept then prevent", () => {
    onNavigate.fn = (e) => {
      e.intercept({ handler: () => push({ handlerRan: true }) });
      e.preventDefault();
      push({ prevented: e.defaultPrevented });
    };
    watch("ip", navigation.navigate("/ip"));
  });
  await step("intercept twice", () => {
    onNavigate.fn = (e) => {
      e.intercept({ handler: () => push({ h: 1 }), scroll: "manual" });
      e.intercept({ handler: () => push({ h: 2 }) });
    };
    watch("i2", navigation.navigate("/i2"));
  });
  await step("intercept cross origin", () => {
    onNavigate.fn = (e) => {
      attempt("xo", () => e.intercept());
      e.preventDefault();
    };
    watch("xo", navigation.navigate("https://example.com/x"));
  });
  await step("nested navigate in listener", () => {
    let done = false;
    onNavigate.fn = (e) => {
      if (done) {
        e.intercept();
        return;
      }
      done = true;
      attempt("nested", () => watch("nn-inner", navigation.navigate("/inner")));
      e.intercept();
    };
    watch("nn-outer", navigation.navigate("/outer"));
  });
  await step("pushState in listener", () => {
    let done = false;
    onNavigate.fn = (e) => {
      if (done) return;
      done = true;
      attempt("ps", () => history.pushState(null, "", "/ps-inner"));
      attempt("outerIntercept", () => e.intercept());
      push({ outerAborted: e.signal.aborted });
    };
    watch("pl", navigation.navigate("/ps-outer"));
  });
  await step("updateCurrentEntry in listener", () => {
    onNavigate.fn = (e) => {
      attempt("uce", () => navigation.updateCurrentEntry({ state: 1 }));
      e.intercept();
    };
    watch("ul", navigation.navigate("/uce"));
  });
  await step("transition promises", () => {
    onNavigate.fn = (e) =>
      e.intercept({ handler: () => new Promise((r) => setTimeout(r, 5)) });
    const r = watch("tp", navigation.navigate("/tp"));
    const t = navigation.transition;
    push({
      hasTransition: t != null,
      nt: t?.navigationType,
      from: rel(t?.from?.url),
      to: rel(t?.to?.url),
      toKey: t?.to?.key,
      toIndex: t?.to?.index,
      toSame: t?.to?.sameDocument,
      finishedSame: t?.finished === r.finished,
      committedSame: t?.committed === r.committed,
      toTag: Object.prototype.toString.call(t?.to),
    });
    t?.finished.then(() =>
      push({ transitionFinished: navigation.transition == null }),
    );
    t?.committed.then(() =>
      push({ transitionCommitted: navigation.transition != null }),
    );
  });
  await step("transition rejected", () => {
    onNavigate.fn = (e) =>
      e.intercept({ handler: () => Promise.reject(new Error("x")) });
    watch("tr", navigation.navigate("/tr"));
    const t = navigation.transition;
    t?.finished.catch((e) =>
      push({
        tFinishedRejected: err(e),
        transitionNull: navigation.transition == null,
      }),
    );
  });
  await step("focus reset", async () => {
    const input = document.createElement("input");
    input.id = "in";
    document.body.append(input);
    input.focus();
    push({
      before: document.activeElement?.id || document.activeElement?.localName,
    });
    onNavigate.fn = (e) =>
      e.intercept({
        handler: async () => {
          await tick();
          push({
            during:
              document.activeElement?.id || document.activeElement?.localName,
          });
        },
      });
    await navigation.navigate("/focus").finished;
    push({
      after: document.activeElement?.id || document.activeElement?.localName,
    });
    input.focus();
    onNavigate.fn = (e) => e.intercept({ focusReset: "manual" });
    await navigation.navigate("/focus-manual").finished;
    push({
      afterManual:
        document.activeElement?.id || document.activeElement?.localName,
    });
    const other = document.createElement("button");
    other.id = "btn";
    document.body.append(other);
    onNavigate.fn = (e) => e.intercept({ handler: () => other.focus() });
    await navigation.navigate("/focus-moved").finished;
    push({
      afterMoved:
        document.activeElement?.id || document.activeElement?.localName,
    });
    input.focus();
    onNavigate.fn = (e) => e.intercept({ handler: () => Promise.reject(1) });
    await navigation.navigate("/focus-failed").finished.catch(() => {});
    push({
      afterFailed:
        document.activeElement?.id || document.activeElement?.localName,
    });
    const auto = document.createElement("input");
    auto.id = "auto";
    auto.autofocus = true;
    document.body.append(auto);
    input.focus();
    onNavigate.fn = (e) => e.intercept();
    await navigation.navigate("/focus-auto").finished;
    push({
      afterAuto:
        document.activeElement?.id || document.activeElement?.localName,
    });
    input.remove();
    other.remove();
    auto.remove();
  });
  await step("precommit errors", async () => {
    let saved;
    onNavigate.fn = (e) =>
      e.intercept({
        precommitHandler: async (c) => {
          saved = c;
          attempt("redirectBad", () => c.redirect("http://[bad"));
          attempt("redirectCross", () => c.redirect("https://example.com/"));
          attempt("redirectJs", () => c.redirect("javascript:1"));
          attempt("redirectState", () => c.redirect("/s", { state: () => 1 }));
          attempt("addHandler", () =>
            c.addHandler(() => push({ added: rel(location.href) })),
          );
          attempt("addHandlerBad", () => c.addHandler(5));
          attempt("redirectNone", () => c.redirect());
          await tick();
          push({ preEnd: rel(location.href) });
        },
      });
    watch("pe", navigation.navigate("/pe"));
    await settle();
    attempt("redirectAfter", () => saved.redirect("/late"));
    attempt("addHandlerAfter", () => saved.addHandler(() => {}));
  });
  await step("precommit rejects", () => {
    onNavigate.fn = (e) =>
      e.intercept({
        precommitHandler: () => Promise.reject(new TypeError("pre")),
        handler: () => push({ shouldNot: true }),
      });
    watch("prj", navigation.navigate("/prj"));
  });
  await step("precommit traverse redirect", () => {
    onNavigate.fn = (e) =>
      e.intercept({
        precommitHandler: (c) => {
          attempt("travRedirect", () => c.redirect("/x"));
        },
      });
    watch("ptr", navigation.back());
  });
  await step("precommit on pushState", () => {
    onNavigate.fn = (e) =>
      attempt("prePush", () => e.intercept({ precommitHandler: () => {} }));
    history.pushState(null, "", "/pre-ps");
  });
  await step("precommit on hash", () => {
    onNavigate.fn = (e) =>
      attempt("preHash", () => e.intercept({ precommitHandler: () => {} }));
    watch("ph", navigation.navigate("#pre-hash"));
  });
  await step("precommit aborted", async () => {
    onNavigate.fn = (e) => {
      if (e.destination.url.endsWith("/pa1"))
        e.intercept({
          precommitHandler: () => new Promise((r) => setTimeout(r, 10)),
          handler: () => push({ pa1Handler: true }),
        });
      else e.intercept();
    };
    watch("pa1", navigation.navigate("/pa1"));
    await tick();
    watch("pa2", navigation.navigate("/pa2"));
    await new Promise((r) => setTimeout(r, 30));
  });
  await step("dispose on replace", () => {
    const old = navigation.currentEntry;
    old.addEventListener("dispose", (e) =>
      push({
        disposed: rel(old.url),
        index: old.index,
        trusted: e.isTrusted,
        cancelable: e.cancelable,
        bubbles: e.bubbles,
      }),
    );
    history.replaceState(null, "", "/replaced");
    push({
      oldIndex: old.index,
      oldUrl: rel(old.url),
      oldKey: old.key === navigation.currentEntry.key,
      oldSame: old.sameDocument,
    });
  });
  await step("getState identity", () => {
    navigation.updateCurrentEntry({ state: { a: [1] } });
    const e = navigation.currentEntry;
    push({
      same: e.getState() === e.getState(),
      equal: JSON.stringify(e.getState()),
    });
  });
  await step("synthetic event", async () => {
    let dest;
    onNavigate.fn = (e) => {
      dest = e.destination;
      e.intercept();
    };
    await navigation.navigate("/synthetic").finished;
    const ev = new NavigateEvent("navigate", {
      destination: dest,
      canIntercept: true,
      info: 7,
      navigationType: "replace",
      hashChange: true,
      userInitiated: true,
      signal: new AbortController().signal,
      formData: null,
      downloadRequest: "d",
      sourceElement: null,
      hasUAVisualTransition: true,
    });
    push({
      nt: ev.navigationType,
      ci: ev.canIntercept,
      info: ev.info,
      hash: ev.hashChange,
      user: ev.userInitiated,
      dl: ev.downloadRequest,
      ua: ev.hasUAVisualTransition,
      trusted: ev.isTrusted,
      dest: ev.destination === dest,
    });
    attempt("syntheticIntercept", () => ev.intercept());
    attempt("syntheticScroll", () => ev.scroll());
    try {
      new NavigateEvent("navigate", { destination: {} });
    } catch (e) {
      push({ badDest: err(e) });
    }
    try {
      new NavigateEvent("navigate", { destination: dest, signal: {} });
    } catch (e) {
      push({ noSignal: err(e) });
    }
    try {
      const x = new NavigateEvent("navigate", { destination: dest });
      push({ defaultSignal: String(x.signal), nt: x.navigationType });
    } catch (e) {
      push({ noSignal2: err(e) });
    }
    try {
      new NavigationCurrentEntryChangeEvent("x", { from: {} });
    } catch (e) {
      push({ badFrom: err(e) });
    }
    try {
      new NavigationCurrentEntryChangeEvent("x", {
        from: navigation.currentEntry,
        navigationType: "bogus",
      });
    } catch (e) {
      push({ badNt: err(e) });
    }
  });
  await step("entry ondispose and toString", () => {
    const e = navigation.currentEntry;
    push({
      ondispose: e.ondispose,
      onnavigate: navigation.onnavigate,
      keys: Object.keys(e),
      json: JSON.stringify(e),
    });
  });
  await step("replaceable", () => {
    const n = navigation;
    window.navigation = 5;
    const d = Object.getOwnPropertyDescriptor(window, "navigation");
    push({
      value: d.value,
      writable: d.writable,
      enumerable: d.enumerable,
      configurable: d.configurable,
    });
    delete window.navigation;
    push({
      afterDelete: typeof window.navigation,
      sameObj: window.navigation === n,
    });
  });
  return JSON.stringify(log, null, 1);
})();
