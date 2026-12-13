async (a, b) => {
  const out = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    out.push([
      e.target === document ? "document" : e.target.nodeName,
      e.effectiveDirective,
      e.blockedURI,
      e.sample,
    ]);
  });
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = `style-src 'self' 'nonce-abc' 'report-sample' ${b}/css/; script-src 'self' 'unsafe-inline'`;
  document.head.append(meta);
  const result = {};
  const blocked = document.createElement("style");
  blocked.textContent = ".csp-blocked { width: 17px; }";
  document.head.append(blocked);
  result.blockedSheet = blocked.sheet == null;
  const nonced = document.createElement("style");
  nonced.nonce = "abc";
  nonced.textContent = ".csp-nonced { height: 23px; }";
  document.head.append(nonced);
  result.noncedRules = nonced.sheet?.cssRules.length ?? null;
  const box = document.createElement("div");
  box.className = "csp-blocked csp-nonced";
  box.setAttribute("style", "margin-left: 9px");
  document.body.append(box);
  const computed = getComputedStyle(box);
  result.box = [
    computed.width === "17px",
    computed.height,
    computed.marginLeft,
  ];
  result.attribute = [
    box.getAttribute("style"),
    box.style.marginLeft,
    box.style.cssText,
  ];
  box.style.marginTop = "4px";
  result.cssom = [box.getAttribute("style"), getComputedStyle(box).marginTop];
  const links = [];
  for (const href of [`${b}/css/ok.css`, `${b}/other.css`, `${a}/same.css`]) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    links.push(
      new Promise((resolve) => {
        link.addEventListener("load", () =>
          resolve([href.slice(href.lastIndexOf("/")), "load"]),
        );
        link.onerror = () =>
          resolve([href.slice(href.lastIndexOf("/")), "error"]);
      }),
    );
    document.head.append(link);
  }
  result.links = await Promise.all(links);
  await new Promise((resolve) => setTimeout(resolve, 20));
  for (const element of [blocked, nonced, box]) element.remove();
  for (const link of document.querySelectorAll("link")) link.remove();
  return { result, out };
};
