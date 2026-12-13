async (a, b) => {
  const out = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    out.push([
      e.target === document ? "document" : e.target.nodeName,
      e.effectiveDirective,
      e.blockedURI,
    ]);
  });
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = `img-src 'self' ${b}/ok/`;
  document.head.append(meta);
  const loads = [];
  for (const src of [`${a}/x.png`, `${b}/x.png`, `${b}/ok/x.png`]) {
    const image = document.createElement("img");
    loads.push(
      new Promise((resolve) => {
        image.addEventListener("load", () => resolve([src.slice(-8), "load"]));
        image.addEventListener("error", () =>
          resolve([src.slice(-8), "error", image.complete, image.naturalWidth]),
        );
      }),
    );
    image.src = src;
    document.body.append(image);
  }
  const result = await Promise.all(loads);
  for (const image of document.querySelectorAll("img")) image.remove();
  return { result, out };
};
