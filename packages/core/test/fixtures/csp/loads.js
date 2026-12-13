async (a, b) => {
  const out = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    out.push([
      e.target === document ? "document" : e.target.nodeName,
      e.effectiveDirective,
      e.blockedURI,
      e.sourceFile,
    ]);
  });
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = "img-src 'self'; font-src 'self'";
  document.head.append(meta);
  const box = document.createElement("div");
  box.style.cssText = `width: 10px; height: 10px; background: red; mask-image: url(${b}/mask.png)`;
  document.body.append(box);
  const style = document.createElement("style");
  style.textContent = `@font-face { font-family: Blocked; src: url(${b}/f.woff2) } .f { font-family: Blocked }`;
  document.head.append(style);
  const text = document.createElement("p");
  text.className = "f";
  text.textContent = "x";
  document.body.append(text);
  const face = await document.fonts.load("16px Blocked").then(
    (loaded) => loaded.map((font) => font.status),
    (error) => `${error.name}: ${error.message}`,
  );
  await document.fonts.ready;
  await new Promise((resolve) => setTimeout(resolve, 100));
  const status = [...document.fonts].map((font) => [font.family, font.status]);
  box.remove();
  text.remove();
  style.remove();
  return { face, status, out: out.sort() };
};
