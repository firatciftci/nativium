(async () => {
  const log = [];
  const rel = (u) => (u == null ? u : String(u).replace(location.origin, ""));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const keys = new Map();
  const keyName = (k) => {
    if (k == null || k === "") return k;
    if (!keys.has(k)) keys.set(k, "k" + keys.size);
    return keys.get(k);
  };
  const ids = new Map();
  const idName = (k) => {
    if (k == null || k === "") return k;
    if (!ids.has(k)) ids.set(k, "i" + ids.size);
    return ids.get(k);
  };
  const entry = (e) =>
    e == null
      ? e
      : {
          url: rel(e.url),
          key: keyName(e.key),
          id: idName(e.id),
          index: e.index,
          same: e.sameDocument,
          state: e.getState(),
        };
  const err = (e) =>
    e == null
      ? e
      : { name: e.name, message: e.message, ctor: e.constructor?.name };
  let current = "";
  const describe = (e) => {
    if (e.type === "navigate") {
      return {
        t: e.type,
        nt: e.navigationType,
        dest: {
          url: rel(e.destination.url),
          key: keyName(e.destination.key),
          id: idName(e.destination.id),
          index: e.destination.index,
          same: e.destination.sameDocument,
          state: e.destination.getState(),
        },
        canIntercept: e.canIntercept,
        user: e.userInitiated,
        hash: e.hashChange,
        cancelable: e.cancelable,
        info: e.info,
        form: e.formData == null ? null : [...e.formData],
        dl: e.downloadRequest,
        src: e.sourceElement?.id ?? null,
        aborted: e.signal.aborted,
        ua: e.hasUAVisualTransition,
        trusted: e.isTrusted,
        bubbles: e.bubbles,
        composed: e.composed,
        loc: rel(location.href),
        cur: entry(navigation.currentEntry),
        transition:
          navigation.transition == null
            ? null
            : navigation.transition.navigationType,
      };
    }
    if (e.type === "currententrychange")
      return {
        t: e.type,
        nt: e.navigationType,
        from: entry(e.from),
        loc: rel(location.href),
        cur: entry(navigation.currentEntry),
        trusted: e.isTrusted,
        cancelable: e.cancelable,
        transition:
          navigation.transition == null
            ? null
            : {
                nt: navigation.transition.navigationType,
                from: entry(navigation.transition.from),
                to:
                  navigation.transition.to == null
                    ? null
                    : rel(navigation.transition.to.url),
              },
      };
    if (e.type === "navigateerror")
      return {
        t: e.type,
        error: err(e.error),
        message: e.message,
        ctor: e.constructor.name,
        transition:
          navigation.transition == null
            ? null
            : navigation.transition.navigationType,
      };
    if (e.type === "navigatesuccess")
      return {
        t: e.type,
        ctor: e.constructor.name,
        transition:
          navigation.transition == null
            ? null
            : navigation.transition.navigationType,
        loc: rel(location.href),
      };
    if (e.type === "popstate")
      return {
        t: e.type,
        state: e.state,
        loc: rel(location.href),
        cur: navigation.currentEntry.index,
        hasUA: e.hasUAVisualTransition,
      };
    if (e.type === "hashchange")
      return { t: e.type, oldURL: rel(e.oldURL), newURL: rel(e.newURL) };
    if (e.type === "dispose") return { t: e.type };
    return { t: e.type };
  };
  const push = (x) => log.push(current + ": " + JSON.stringify(x));
  for (const type of [
    "navigate",
    "currententrychange",
    "navigatesuccess",
    "navigateerror",
  ])
    navigation.addEventListener(type, (e) => push(describe(e)));
  for (const type of ["popstate", "hashchange"])
    addEventListener(type, (e) => push(describe(e)));
  const onNavigate = { fn: null };
  navigation.addEventListener("navigate", (e) => onNavigate.fn?.(e));
  const watch = (name, result) => {
    result.committed.then(
      (v) => push({ committed: name, value: entry(v) }),
      (e) => push({ committedRejected: name, error: err(e) }),
    );
    result.finished.then(
      (v) => push({ finished: name, value: entry(v) }),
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
    push({
      after: {
        loc: rel(location.href),
        cur: entry(navigation.currentEntry),
        n: navigation.entries().length,
        all: navigation.entries().map((x) => x.index + ":" + rel(x.url)),
        back: navigation.canGoBack,
        fwd: navigation.canGoForward,
        hstate: history.state,
        transition: navigation.transition,
      },
    });
    onNavigate.fn = null;
  };

  await step("initial", () => {
    push({
      cur: entry(navigation.currentEntry),
      activation:
        navigation.activation == null
          ? null
          : {
              nt: navigation.activation.navigationType,
              from: entry(navigation.activation.from),
              same: navigation.activation.entry === navigation.currentEntry,
            },
      tag: Object.prototype.toString.call(navigation),
      entryTag: Object.prototype.toString.call(navigation.currentEntry),
      same: navigation.currentEntry === navigation.entries()[0],
      same2: navigation.currentEntry === navigation.currentEntry,
    });
  });
  await step("pushState", () => history.pushState({ a: 1 }, "", "/p1"));
  await step("replaceState", () => history.replaceState({ b: 2 }, "", "/p1r"));
  await step("pushState same url", () => history.pushState(null, ""));
  await step("hash", () => {
    location.hash = "x";
  });
  await step("navigate hash", () =>
    watch("nh", navigation.navigate("#y", { state: { s: 1 }, info: { i: 1 } })),
  );
  await step("navigate intercept", () => {
    onNavigate.fn = (e) =>
      e.intercept({
        handler: async () => {
          push({
            handler: "start",
            loc: rel(location.href),
            transition: navigation.transition?.navigationType,
            from: entry(navigation.transition?.from),
          });
          await tick();
          push({ handler: "end" });
        },
      });
    watch("ni", navigation.navigate("/n1", { state: { s: 2 }, info: "info" }));
  });
  await step("updateCurrentEntry", () => {
    navigation.updateCurrentEntry({ state: { u: 1 } });
    push({ state: navigation.currentEntry.getState(), hstate: history.state });
  });
  await step("reload intercept", () => {
    onNavigate.fn = (e) => e.intercept();
    watch("ri", navigation.reload({ info: 3, state: { r: 1 } }));
  });
  await step("reload keep state", () => {
    onNavigate.fn = (e) => e.intercept();
    watch("rk", navigation.reload());
  });
  await step("back", () => {
    onNavigate.fn = (e) => push({ backEvent: e.navigationType });
    watch("b", navigation.back({ info: "b" }));
  });
  await step("history.back", () => {
    awaitEvent(window, "popstate");
    history.back();
  });
  await step("forward", () => watch("f", navigation.forward()));
  await step("traverseTo first", () =>
    watch(
      "tt",
      navigation.traverseTo(navigation.entries()[0].key, { info: 9 }),
    ),
  );
  await step("traverseTo current", () =>
    watch("tc", navigation.traverseTo(navigation.currentEntry.key)),
  );
  await step("traverse intercept", () => {
    onNavigate.fn = (e) =>
      e.intercept({
        handler: async () => {
          push({ handler: "traverse", loc: rel(location.href) });
        },
      });
    watch("ti", navigation.traverseTo(navigation.entries()[2].key));
  });
  await step("traverse cancel", () => {
    onNavigate.fn = (e) => {
      e.preventDefault();
      push({ prevented: e.defaultPrevented });
    };
    watch("tx", navigation.forward());
  });
  await step("push disposes", () => {
    for (const e of navigation.entries())
      e.addEventListener("dispose", () => push({ disposed: rel(e.url) }));
    navigation.entries()[navigation.entries().length - 1].ondispose = () =>
      push({ ondispose: true });
    history.pushState(null, "", "/after-dispose");
  });
  await step("cancel push", () => {
    onNavigate.fn = (e) => e.preventDefault();
    watch("cp", navigation.navigate("/canceled"));
  });
  await step("cancel pushState", () => {
    onNavigate.fn = (e) => e.preventDefault();
    history.pushState(null, "", "/canceled-ps");
  });
  await step("handler throws", () => {
    onNavigate.fn = (e) =>
      e.intercept({
        handler: () => {
          throw new TypeError("boom");
        },
      });
    watch("ht", navigation.navigate("/throws"));
  });
  await step("handler rejects late", () => {
    onNavigate.fn = (e) =>
      e.intercept({
        handler: async () => {
          await tick();
          throw new RangeError("late");
        },
      });
    watch("hr", navigation.navigate("/rejects"));
  });
  await step("abort by second", async () => {
    let first;
    onNavigate.fn = (e) => {
      first ??= e;
      e.intercept({ handler: () => new Promise((r) => setTimeout(r, 20)) });
      e.signal.addEventListener("abort", () =>
        push({ abort: rel(e.destination.url), reason: err(e.signal.reason) }),
      );
    };
    watch("a1", navigation.navigate("/first"));
    await tick();
    watch("a2", navigation.navigate("/second"));
    await new Promise((r) => setTimeout(r, 50));
  });
  await step("abort by pushState", async () => {
    onNavigate.fn = (e) => {
      if (e.navigationType === "push" && e.destination.url.endsWith("/slow"))
        e.intercept({ handler: () => new Promise((r) => setTimeout(r, 20)) });
    };
    watch("ap", navigation.navigate("/slow"));
    await tick();
    history.pushState(null, "", "/ps-during");
    await new Promise((r) => setTimeout(r, 50));
  });
  await step("errors", async () => {
    const tryIt = async (name, fn) => {
      try {
        const r = fn();
        await r.committed.then(
          () => push({ [name]: "committed" }),
          (e) => push({ [name]: "committedRejected", error: err(e) }),
        );
        await r.finished.catch(() => {});
      } catch (e) {
        push({ [name]: "threw", error: err(e) });
      }
    };
    await tryIt("bad url", () => navigation.navigate("http://[bad"));
    await tryIt("bad state", () =>
      navigation.navigate("#z", { state: () => 1 }),
    );
    await tryIt("bad key", () => navigation.traverseTo("nope"));
    await tryIt("javascript", () => navigation.navigate("javascript:void 0"));
    await tryIt("history push bad", () =>
      navigation.navigate("#q", { history: "bogus" }),
    );
    try {
      navigation.updateCurrentEntry({});
    } catch (e) {
      push({ update: err(e) });
    }
    try {
      navigation.updateCurrentEntry({ state: Symbol() });
    } catch (e) {
      push({ updateSym: err(e) });
    }
    try {
      navigation.updateCurrentEntry();
    } catch (e) {
      push({ updateNone: err(e) });
    }
  });
  await step("intercept late", async () => {
    let saved;
    onNavigate.fn = (e) => {
      saved = e;
    };
    history.pushState(null, "", "/late");
    try {
      saved.intercept();
    } catch (e) {
      push({ late: err(e) });
    }
    try {
      saved.scroll();
    } catch (e) {
      push({ scroll: err(e) });
    }
  });
  await step("scroll before commit", async () => {
    onNavigate.fn = (e) => {
      try {
        e.scroll();
      } catch (er) {
        push({ scrollEarly: err(er) });
      }
      try {
        e.intercept({ scroll: "bogus" });
      } catch (er) {
        push({ badScroll: err(er) });
      }
      try {
        e.intercept({ focusReset: "bogus" });
      } catch (er) {
        push({ badFocus: err(er) });
      }
      try {
        e.intercept({ handler: 5 });
      } catch (er) {
        push({ badHandler: err(er) });
      }
      e.intercept({
        scroll: "manual",
        handler: async () => {
          e.scroll();
          push({ scrolled: true });
          try {
            e.scroll();
          } catch (er) {
            push({ scrollTwice: err(er) });
          }
        },
      });
    };
    watch("sb", navigation.navigate("/scroll"));
  });
  await step("cross origin", () => {
    onNavigate.fn = (e) => {
      push({ x: e.canIntercept, url: e.destination.url });
      e.preventDefault();
    };
    watch("xo", navigation.navigate("https://example.com/"));
  });
  await step("precommit redirect", () => {
    onNavigate.fn = (e) =>
      e.intercept({
        precommitHandler: async (c) => {
          push({
            pre: Object.prototype.toString.call(c),
            loc: rel(location.href),
          });
          c.redirect("/redirected", { state: { rd: 1 }, info: "ri" });
        },
        handler: async () =>
          push({
            post: rel(location.href),
            dest: rel(e.destination.url),
            state: navigation.currentEntry.getState(),
          }),
      });
    watch("pr", navigation.navigate("/pre", { state: { pre: 1 } }));
  });
  await step("precommit on traverse", () => {
    onNavigate.fn = (e) => {
      try {
        e.intercept({ precommitHandler: () => {} });
      } catch (er) {
        push({ preTraverse: err(er) });
        e.intercept();
      }
    };
    watch("pt", navigation.back());
  });
  await step("link click", () => {
    const a = document.createElement("a");
    a.id = "link";
    a.href = "/linked";
    document.body.append(a);
    onNavigate.fn = (e) => e.intercept();
    a.click();
    a.remove();
  });
  await step("hash link click", () => {
    const a = document.createElement("a");
    a.id = "hlink";
    a.href = "#frag";
    document.body.append(a);
    a.click();
    a.remove();
  });
  await step("form get", () => {
    const f = document.createElement("form");
    f.id = "fget";
    f.action = "/searched";
    f.innerHTML = '<input name="q" value="v">';
    document.body.append(f);
    onNavigate.fn = (e) => e.intercept();
    awaitEvent(navigation, "navigatesuccess");
    f.requestSubmit();
    f.remove();
  });
  await step("form post", () => {
    const f = document.createElement("form");
    f.id = "fpost";
    f.action = "/posted";
    f.method = "post";
    f.innerHTML = '<input name="q" value="w">';
    document.body.append(f);
    onNavigate.fn = (e) => e.intercept();
    awaitEvent(navigation, "navigatesuccess");
    f.requestSubmit();
    f.remove();
  });
  await step("location.assign intercepted", () => {
    onNavigate.fn = (e) => e.intercept();
    location.assign("/assigned?x=1");
  });
  await step("location.replace intercepted", () => {
    onNavigate.fn = (e) => e.intercept();
    location.replace("/replaced");
  });
  await step("navigate replace option", () => {
    onNavigate.fn = (e) => e.intercept();
    watch("nr", navigation.navigate("/nr", { history: "replace" }));
  });
  await step("navigate same url auto", () => {
    onNavigate.fn = (e) => e.intercept();
    watch("ns", navigation.navigate(location.href));
  });
  await step("constructors", () => {
    try {
      new NavigateEvent("navigate");
    } catch (e) {
      push({ ne: err(e) });
    }
    try {
      new NavigateEvent("navigate", {});
    } catch (e) {
      push({ ne2: err(e) });
    }
    try {
      new NavigationCurrentEntryChangeEvent("x", {});
    } catch (e) {
      push({ ce: err(e) });
    }
    const ce = new NavigationCurrentEntryChangeEvent("x", {
      from: navigation.currentEntry,
    });
    push({ ce: ce.navigationType, from: ce.from === navigation.currentEntry });
    for (const C of [
      Navigation,
      NavigationHistoryEntry,
      NavigationTransition,
      NavigationDestination,
      NavigationActivation,
      NavigationPrecommitController,
    ]) {
      try {
        new C();
      } catch (e) {
        push({ [C.name]: err(e) });
      }
    }
    const d = Object.getOwnPropertyDescriptor(window, "navigation");
    push({
      desc: {
        get: typeof d.get,
        set: typeof d.set,
        enumerable: d.enumerable,
        configurable: d.configurable,
        writable: d.writable,
        value: typeof d.value,
      },
    });
  });
  return JSON.stringify(log, null, 1);
})();
