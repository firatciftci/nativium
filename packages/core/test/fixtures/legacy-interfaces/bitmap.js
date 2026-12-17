(async () => {
  const out = {};
  const attempt = (f) => {
    try {
      const v = f();
      return v;
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const pixels = (source, w, h) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const x = c.getContext("2d");
    x.drawImage(source, 0, 0);
    return Array.from(x.getImageData(0, 0, w, h).data).join(",");
  };
  const red = new OffscreenCanvas(2, 1);
  const rc = red.getContext("2d");
  rc.fillStyle = "red";
  rc.fillRect(0, 0, 1, 1);
  rc.fillStyle = "blue";
  rc.fillRect(1, 0, 1, 1);
  const bitmap = await createImageBitmap(red);
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 2;
  const ctx = canvas.getContext("bitmaprenderer");
  out.br = [
    String(ctx),
    ctx.canvas === canvas,
    canvas.getContext("bitmaprenderer") === ctx,
    canvas.getContext("2d"),
    attempt(() => ctx.transferFromImageBitmap()),
    attempt(() => ctx.transferFromImageBitmap(5)),
  ];
  ctx.transferFromImageBitmap(bitmap);
  out.br.push(
    [bitmap.width, bitmap.height, canvas.width, canvas.height],
    pixels(canvas, 4, 2),
    attempt(() => ctx.transferFromImageBitmap(bitmap)),
  );
  ctx.transferFromImageBitmap(null);
  out.br.push([canvas.width, canvas.height], pixels(canvas, 4, 2));
  const b2 = await createImageBitmap(red);
  ctx.transferFromImageBitmap(b2);
  canvas.width = 3;
  out.br.push(pixels(canvas, 4, 2), canvas.toDataURL().length > 20);
  const off = new OffscreenCanvas(5, 5);
  const octx = off.getContext("bitmaprenderer");
  out.off = [String(octx), octx.canvas === off];
  octx.transferFromImageBitmap(await createImageBitmap(red));
  const row = pixels(off, 5, 5).split(",").slice(0, 20);
  out.off.push(
    [off.width, off.height],
    row.slice(0, 4).join(),
    row.slice(16, 20).join(),
  );
  const fresh = document.createElement("canvas");
  fresh.getContext("2d");
  out.mixed = [
    fresh.getContext("bitmaprenderer"),
    attempt(() =>
      document
        .createElement("canvas")
        .getContext("bitmaprenderer", { alpha: false })
        .transferFromImageBitmap(null),
    ),
  ];
  return out;
})();
