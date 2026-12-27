async (a) => {
  const out = [];
  const ran = [];
  globalThis.ran = ran;
  document.addEventListener("securitypolicyviolation", (e) => {
    out.push([
      e.target === document ? "document" : e.target.nodeName,
      e.effectiveDirective,
      e.blockedURI,
    ]);
  });
  const add = (values, parent = document.body) => {
    const script = document.createElement("script");
    for (const [name, value] of Object.entries(values)) {
      if (name === "textContent") script.textContent = value;
      else script.setAttribute(name, value);
    }
    parent.append(script);
    return script;
  };
  add({ textContent: "ran.push('plain')" });
  add({ textContent: "ran.push('nonce')", nonce: "abc" });
  add({ textContent: "ran.push('wrong nonce')", nonce: "abd" });
  add({ textContent: "ran.push('module')", type: "module" });
  add({
    textContent: '{"imports":{"mapped":"/mapped.js"}}',
    type: "importmap",
  });
  add({
    textContent: '{"prefetch":[{"urls":["/page"]}]}',
    type: "speculationrules",
  });
  const outer = add({ src: `${a}/outer.js?body=ran.push('outer')` });
  await new Promise((resolve) => {
    outer.addEventListener("load", resolve);
    outer.addEventListener("error", resolve);
  });
  document.body.insertAdjacentHTML(
    "beforeend",
    `<p id="handler" onclick="ran.push('handler')"></p><script>ran.push('markup')</script>`,
  );
  document.querySelector("#handler").click();
  await new Promise((resolve) => setTimeout(resolve, 100));
  return { out, ran };
};
