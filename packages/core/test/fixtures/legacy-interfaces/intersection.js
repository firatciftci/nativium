(async () => {
  const out = {};
  const attempt = (f) => {
    try {
      return f();
    } catch (e) {
      return [e.name, e.message];
    }
  };
  out.parse = [
    "",
    "5px",
    "1px 2%",
    "1px 2px 3px",
    "1.7px -2.2px 3% 4px",
    "-0.5px 2.5% 1e1px",
  ].map((m) => [
    new IntersectionObserver(() => {}, { scrollMargin: m }).scrollMargin,
    new IntersectionObserver(() => {}, { rootMargin: m }).rootMargin,
  ]);
  out.errors = [
    attempt(() => new IntersectionObserver(() => {}, { scrollMargin: "1em" })),
    attempt(
      () =>
        new IntersectionObserver(() => {}, {
          scrollMargin: "1px 1px 1px 1px 1px",
        }),
    ),
    attempt(
      () =>
        new IntersectionObserver(() => {}, {
          rootMargin: "1em",
          scrollMargin: "1em",
        }),
    ),
  ];
  const run = async (overflow, margin) => {
    const scroller = document.createElement("div");
    scroller.style.cssText = `position: absolute; top: 0; left: 0; width: 100px; height: 100px; overflow: ${overflow}`;
    const spacer = document.createElement("div");
    spacer.style.height = "130px";
    const target = document.createElement("div");
    target.style.cssText = "width: 50px; height: 50px";
    scroller.append(spacer, target);
    document.body.append(scroller);
    const entry = await new Promise((resolve) => {
      const io = new IntersectionObserver(
        (entries) => {
          io.disconnect();
          resolve(entries[0]);
        },
        { scrollMargin: margin },
      );
      io.observe(target);
    });
    scroller.remove();
    return [
      entry.isIntersecting,
      entry.intersectionRatio,
      entry.intersectionRect.top,
      entry.intersectionRect.height,
    ];
  };
  out.effect = [
    await run("auto", "0px"),
    await run("auto", "20px"),
    await run("auto", "50%"),
    await run("hidden", "50%"),
    await run("clip", "50%"),
    await run("scroll", "50%"),
    await run("auto", "0px 0px 40px 0px"),
  ];
  return out;
})();
