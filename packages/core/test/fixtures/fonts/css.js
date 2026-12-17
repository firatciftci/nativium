(async () => {
  const attempt = async (run) => {
    try {
      const value = await Promise.race([
        run(),
        new Promise((resolve) => setTimeout(() => resolve("pending"), 1500)),
      ]);
      return value === undefined ? "undefined" : value;
    } catch (error) {
      return [error.name, error.message];
    }
  };
  const out = {};
  const style = document.createElement("style");
  style.textContent =
    "@font-face { font-family: Css; src: url(https://app.test/none.woff2); }";
  document.head.append(style);
  const fonts = document.fonts;
  const [css] = [...fonts];
  const script = new FontFace("Script", "url(https://app.test/none2.woff2)");
  out.start = [fonts.size, css.family, css.status];
  out.addCss = await attempt(() => fonts.add(css) === fonts);
  out.deleteCss = await attempt(() => fonts.delete(css));
  fonts.add(script);
  out.order = [...fonts].map((face) => face.family);
  fonts.clear();
  out.cleared = [fonts.size, [...fonts].map((face) => face.family)];
  fonts.add(script);
  out.iterators = [
    Object.prototype.toString.call(fonts.values()),
    Object.prototype.toString.call(fonts.entries()),
    Object.prototype.toString.call(fonts[Symbol.iterator]()),
    fonts.keys === fonts.values,
    fonts[Symbol.iterator] === fonts.values,
    Object.getOwnPropertyNames(Object.getPrototypeOf(fonts.values())).sort(),
    Object.getPrototypeOf(Object.getPrototypeOf(fonts.values())) ===
      Object.getPrototypeOf(Object.getPrototypeOf([].values())),
  ];
  out.loadBogus = await attempt(() => fonts.load("bogus"));
  out.loadNoArgs = await attempt(() => fonts.load());
  out.checkNoArgs = await attempt(() => fonts.check());
  out.checkCss = await attempt(() => fonts.check("10px Css"));
  out.checkScript = await attempt(() => fonts.check("10px Script"));
  out.checkText = await attempt(() => fonts.check("10px Script", ""));
  out.loadText = await attempt(
    async () => (await fonts.load("10px Script", "")).length,
  );
  out.liveIteration = await attempt(() => {
    const iterator = fonts.values();
    const first = iterator.next().value?.family;
    const late = new FontFace("Late", "url(x)");
    fonts.add(late);
    const rest = [...iterator].map((face) => face.family);
    fonts.delete(late);
    return [first, rest];
  });
  out.loadFromCss = await attempt(async () => {
    await css.load();
    return css.status;
  });
  out.statusAfterCss = [css.status, fonts.status];
  style.remove();
  out.afterRemove = [
    fonts.size,
    css.status,
    [...fonts].map((face) => face.family),
  ];
  out.addRemovedCss = await attempt(() => {
    fonts.add(css);
    return [fonts.size, fonts.has(css)];
  });
  fonts.clear();
  out.familyDescribe = [new FontFace("Two Words", "url(x)").family];
  out.toStrings = [
    String(new FontFace("A", "url(x)")),
    Object.prototype.toString.call(fonts),
    String(fonts.ready),
  ];
  return out;
})();
