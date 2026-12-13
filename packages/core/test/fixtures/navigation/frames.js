(async () => {
  const out = {};
  const describe = (inner) => {
    const own = inner.navigation;
    return {
      isApp: own === navigation,
      isNavigation: own instanceof inner.Navigation,
      entries: own
        .entries()
        .map((entry) => [
          entry.url,
          entry.index,
          entry.sameDocument,
          typeof entry.key,
        ]),
      current:
        own.currentEntry == null
          ? null
          : [own.currentEntry.url, own.currentEntry.index],
      back: own.canGoBack,
      forward: own.canGoForward,
      transition: own.transition,
      activation:
        own.activation == null
          ? null
          : [
              own.activation.navigationType,
              own.activation.entry.url,
              own.activation.from?.url ?? null,
            ],
    };
  };
  const failure = (run) => {
    try {
      run();
      return null;
    } catch (error) {
      return `${error.name}: ${error.message}`;
    }
  };
  const blank = document.createElement("iframe");
  document.body.append(blank);
  out.blank = describe(blank.contentWindow);
  out.blankUpdate = failure(() =>
    blank.contentWindow.navigation.updateCurrentEntry({ state: 1 }),
  );
  const srcdoc = document.createElement("iframe");
  srcdoc.srcdoc = "<p>x</p>";
  const loaded = new Promise((resolve) =>
    srcdoc.addEventListener("load", resolve, { once: true }),
  );
  document.body.append(srcdoc);
  await loaded;
  const inner = srcdoc.contentWindow;
  out.srcdoc = describe(inner);
  const events = [];
  inner.navigation.addEventListener("currententrychange", (event) =>
    events.push([event.navigationType, event.from.url]),
  );
  navigation.addEventListener("currententrychange", () => events.push("app"));
  inner.navigation.updateCurrentEntry({ state: 5 });
  out.state = [
    inner.navigation.currentEntry.getState(),
    navigation.currentEntry.getState() ?? null,
  ];
  const same = inner.navigation.traverseTo(inner.navigation.currentEntry.key);
  out.same = (await same.finished).url;
  const settle = async (result) => {
    try {
      await result.finished;
      return "ok";
    } catch (error) {
      return `${error.name}: ${error.message}`;
    }
  };
  out.backResult = await settle(inner.navigation.back());
  out.keyResult = await settle(inner.navigation.traverseTo("nope"));
  out.events = events;
  out.app = describe(window);
  blank.remove();
  srcdoc.remove();
  return JSON.stringify(out);
})();
