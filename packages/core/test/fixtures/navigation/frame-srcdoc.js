(async () => {
  const out = {};
  const base = history.length;
  const short = (url) => url.replaceAll(location.origin, "");
  const wait = async (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const frame = async (markup, delay) => {
    const element = document.createElement("iframe");
    element.srcdoc = markup;
    const loaded = new Promise((resolve) => {
      element.addEventListener("load", resolve, { once: true });
    });
    document.body.append(element);
    await loaded;
    if (delay > 0) await wait(delay);
    return element;
  };
  const reloaded = (element) =>
    new Promise((resolve) => {
      element.addEventListener("load", resolve, { once: true });
    });
  const state = (view) => [
    view.navigation.entries().map((entry) => short(entry.url)),
    view.history.length - base,
    short(view.location.href),
  ];
  for (const delay of [0, 300]) {
    const element = await frame("<p>x</p>", delay);
    const view = element.contentWindow;
    out[`base${delay}`] = [
      short(view.document.baseURI),
      view.document.URL,
      short(String(new view.URL("#b", view.document.baseURI))),
    ];
    view.location.hash = "a";
    await wait(50);
    out[`hash${delay}`] = state(view);
    view.location.hash = "a2";
    await wait(50);
    out[`second${delay}`] = state(view);
    try {
      view.history.pushState(null, "", "#p");
      out[`push${delay}`] = state(view);
    } catch (error) {
      out[`push${delay}`] = short(`${error.name}: ${error.message}`);
    }
    element.remove();
  }
  {
    const element = await frame("<p>x</p>", 0);
    const view = element.contentWindow;
    const loaded = reloaded(element);
    view.location.href = "#h";
    await loaded;
    out.href = state(element.contentWindow);
    element.contentWindow.location.assign("#h2");
    await wait(100);
    out.assign = state(element.contentWindow);
    element.remove();
  }
  {
    const element = await frame("<a id=l href='#q'>q</a>", 0);
    const loaded = reloaded(element);
    element.contentDocument.getElementById("l").click();
    await loaded;
    out.link = state(element.contentWindow);
    element.remove();
  }
  {
    const element = await frame("<p>x</p>", 0);
    const view = element.contentWindow;
    let committed = null;
    const loaded = reloaded(element);
    view.navigation.navigate("#n").committed.then(
      () => {
        committed = "committed";
      },
      (error) => {
        committed = String(error);
      },
    );
    await loaded;
    out.navigate = [committed, state(element.contentWindow)];
    element.remove();
  }
  {
    const element = await frame("<p>x</p>", 0);
    const view = element.contentWindow;
    await view.navigation.navigate("about:srcdoc#n").committed;
    out.absolute = state(view);
    element.remove();
  }
  return JSON.stringify(out);
})();
