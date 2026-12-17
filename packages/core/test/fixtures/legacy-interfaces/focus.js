(async () => {
  const out = {};
  const attempt = (f) => {
    try {
      return f();
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const canvas = document.createElement("canvas");
  canvas.width = 20;
  canvas.height = 20;
  const button = document.createElement("button");
  canvas.append(button);
  document.body.append(canvas);
  const outside = document.createElement("button");
  document.body.append(outside);
  const ctx = canvas.getContext("2d");
  out.lang = [ctx.lang];
  ctx.lang = "tr";
  ctx.save();
  ctx.lang = "en";
  out.lang.push(ctx.lang);
  ctx.restore();
  out.lang.push(ctx.lang);
  ctx.reset();
  out.lang.push(ctx.lang);
  ctx.lang = "de";
  canvas.width = 20;
  out.lang.push(ctx.lang);
  ctx.lang = null;
  out.lang.push(ctx.lang);
  ctx.lang = "";
  out.lang.push(ctx.lang);
  const read = () => {
    const d = ctx.getImageData(0, 0, 20, 20).data;
    const set = [];
    for (let i = 0; i < d.length; i += 4)
      if (d[i + 3])
        set.push(
          [
            (i / 4) % 20,
            Math.floor(i / 80),
            d[i],
            d[i + 1],
            d[i + 2],
            d[i + 3],
          ].join(":"),
        );
    return set;
  };
  out.errors = [
    attempt(() => ctx.drawFocusIfNeeded()),
    attempt(() => ctx.drawFocusIfNeeded(5)),
    attempt(() => ctx.drawFocusIfNeeded(new Path2D(), 5)),
    attempt(() => ctx.drawFocusIfNeeded(new Path2D())),
  ];
  ctx.rect(5, 5, 10, 10);
  ctx.drawFocusIfNeeded(button);
  out.unfocused = read().length;
  outside.focus();
  ctx.drawFocusIfNeeded(outside);
  out.outside = read().length;
  button.focus();
  out.focused = document.activeElement === button;
  ctx.drawFocusIfNeeded(button);
  const ring = read();
  out.ring = [
    ring.length > 60,
    ring.includes("10:3:0:95:204:255"),
    ring.includes("3:10:0:95:204:255"),
    ring.some((pixel) => pixel.startsWith("10:10:")),
  ];
  ctx.reset();
  const path = new Path2D();
  path.rect(2, 2, 4, 4);
  ctx.drawFocusIfNeeded(path, button);
  out.pathRing = read().length > 30;
  canvas.remove();
  outside.remove();
  return out;
})();
