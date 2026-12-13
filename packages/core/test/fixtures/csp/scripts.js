async (a, b) => {
  const out = [];
  const ran = [];
  globalThis.ran = ran;
  document.addEventListener("securitypolicyviolation", (e) => {
    out.push({
      target: e.target === document ? "document" : e.target.nodeName,
      isTrusted: e.isTrusted,
      bubbles: e.bubbles,
      composed: e.composed,
      documentURI: e.documentURI,
      referrer: e.referrer,
      blockedURI: e.blockedURI,
      violatedDirective: e.violatedDirective,
      effectiveDirective: e.effectiveDirective,
      originalPolicy: e.originalPolicy,
      sourceFile: e.sourceFile,
      sample: e.sample,
      disposition: e.disposition,
      statusCode: e.statusCode,
      lineNumber: e.lineNumber,
      columnNumber: e.columnNumber,
    });
  });
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = `script-src 'report-sample' 'nonce-abc' 'sha256-cg2JpTCV9Uu+UL0c70kKf1QYFBgkR6PrJ9PqTSnjAvw=' 'sha384-n-i_nGN4nAE_4APgiAigw4LhFqph345d8tjhIHlq5r8G--AGFzHKDcxKbhliRgEZ' 'unsafe-hashes' 'sha256-xY+Y9b5xD7XzjwCQHL9+GdWjRuO4ThUCzORkPGMYB1A=' https://ok.test http://*.wild.test:8080/path/ ${b}/allowed/ 'unsafe-inline'; style-src 'self'`;
  document.head.append(meta);
  const inline = (text, nonce) => {
    const script = document.createElement("script");
    if (nonce != null) script.setAttribute("nonce", nonce);
    script.textContent = text;
    document.body.append(script);
    return script;
  };
  inline("ran.push('plain')");
  const beforeTask = out.length;
  inline("ran.push('nonce')", "abc");
  inline("ran.push('wrong nonce')", "abd");
  inline("window.hashed = 1");
  inline("window.hashed384 = 1");
  const handler = document.createElement("div");
  handler.setAttribute("onclick", "ran.push('detached handler')");
  handler.click();
  const hashedHandler = document.createElement("div");
  hashedHandler.setAttribute("onclick", "window.handled2 = 1");
  document.body.append(hashedHandler);
  hashedHandler.click();
  const plainHandler = document.createElement("button");
  plainHandler.setAttribute("onclick", "ran.push('handler')");
  document.body.append(plainHandler);
  plainHandler.click();
  const urls = [
    "https://ok.test/a.js",
    "http://ok.test/a.js",
    "http://a.wild.test:8080/path/x.js",
    "http://wild.test:8080/path/x.js",
    "http://a.wild.test:8080/other/x.js",
    "http://a.wild.test/path/x.js",
    `${a}/local.js`,
    `${b}/allowed/x.js?body=ran.push('external')`,
    `${b}/allowed`,
    `${b}/other/x.js`,
    `${b}/allowed/x.js#frag`,
  ];
  const loads = [];
  for (const url of urls) {
    const script = document.createElement("script");
    script.src = url;
    loads.push(
      await new Promise((resolve) => {
        script.addEventListener("load", () => resolve([url, "load"]));
        script.onerror = () => resolve([url, "error"]);
        document.head.append(script);
      }),
    );
  }
  const nonced = document.createElement("script");
  nonced.nonce = "abc";
  nonced.src = `${a}/nonced.js?body=ran.push('nonced external')`;
  loads.push(
    await new Promise((resolve) => {
      nonced.addEventListener("load", () =>
        resolve(["nonced", "load", nonced.nonce]),
      );
      nonced.onerror = () => resolve(["nonced", "error"]);
      document.head.append(nonced);
    }),
  );
  const link = document.createElement("a");
  link.href = "javascript:ran.push('javascript url')";
  document.body.append(link);
  link.click();
  let timer;
  try {
    timer = setTimeout("ran.push('string timer')", 0) == null ? "none" : "id";
  } catch (error) {
    timer = String(error);
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  for (const element of [handler, hashedHandler, plainHandler, link])
    element.remove();
  return {
    beforeTask,
    ran,
    hashed: [globalThis.hashed, globalThis.hashed384, globalThis.handled2],
    loads,
    timer,
    out,
  };
};
