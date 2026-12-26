(() => {
  const log = JSON.parse(sessionStorage.getItem("log") ?? "[]");
  const path = (url) => (url == null ? url : new URL(url).pathname);
  const activation = navigation.activation;
  const from = activation.from;
  const timing = performance.getEntriesByType("navigation")[0];
  log.push({
    url: location.pathname,
    type: activation.navigationType,
    from:
      from == null
        ? null
        : {
            url: path(from.url),
            index: from.index,
            same: from.sameDocument,
            current: from === navigation.currentEntry,
          },
    entry: activation.entry === navigation.currentEntry,
    entries: navigation
      .entries()
      .map((entry) => `${path(entry.url)}:${entry.sameDocument}`),
    index: navigation.currentEntry.index,
    state: navigation.currentEntry.getState() ?? null,
    hstate: history.state,
    timing: timing?.type ?? null,
  });
  sessionStorage.setItem("log", JSON.stringify(log));
  const events = [];
  for (const type of ["navigate", "navigateerror"])
    navigation.addEventListener(type, (event) => {
      events.push(
        type === "navigate"
          ? `navigate ${event.navigationType} ${event.canIntercept} ${event.cancelable} ${event.destination.sameDocument}`
          : type,
      );
      sessionStorage.setItem(`events${log.length}`, JSON.stringify(events));
    });
  for (const type of ["beforeunload", "pagehide", "visibilitychange"])
    addEventListener(type, () => {
      events.push(`${type} ${document.visibilityState}`);
      sessionStorage.setItem(`events${log.length}`, JSON.stringify(events));
    });
  setTimeout(() => {
    if (log.length === 1) {
      navigation.updateCurrentEntry({ state: { kept: 1 } });
      history.replaceState({ classic: 1 }, "");
      location.reload();
    } else if (log.length === 2)
      navigation.navigate("/b", { state: { lost: 1 } });
    else if (log.length === 3) history.back();
    else if (log.length === 4) navigation.reload({ state: { lost: 2 } });
    else if (log.length === 5) location.replace("/c");
    else if (log.length === 6) location.assign("/d");
    else if (log.length === 7) {
      const link = document.createElement("a");
      link.href = "/e";
      document.body.append(link);
      link.click();
    }
  }, 50);
})();
