async () => {
  const out = [];
  const result = {};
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
  meta.content =
    "require-trusted-types-for 'script'; trusted-types one two 'allow-duplicates'";
  document.head.append(meta);
  const attempt = (name, run) => {
    try {
      result[name] = run() ?? "ok";
    } catch (error) {
      result[name] = `${error.name}: ${error.message}`;
    }
  };
  const div = document.createElement("div");
  attempt("innerHTML", () => {
    div.innerHTML = "<b>x</b>";
  });
  attempt("outerHTML", () => {
    div.outerHTML = "<b>x</b>";
  });
  attempt("insertAdjacentHTML", () => {
    div.insertAdjacentHTML("beforeend", "<i>x</i>");
  });
  attempt("setHTMLUnsafe", () => {
    div.setHTMLUnsafe("<i>x</i>");
  });
  attempt("write", () => {
    document.write("<i>x</i>");
  });
  attempt("parseFromString", () => {
    new DOMParser().parseFromString("<p>x</p>", "text/html");
  });
  attempt("createContextualFragment", () => {
    document.createRange().createContextualFragment("<p>x</p>");
  });
  attempt("srcdoc", () => {
    document.createElement("iframe").srcdoc = "<p>x</p>";
  });
  attempt("srcdocAttribute", () => {
    document.createElement("iframe").setAttribute("srcdoc", "<p>x</p>");
  });
  const script = document.createElement("script");
  attempt("text", () => {
    script.text = "1";
  });
  attempt("textContent", () => {
    script.textContent = "1";
  });
  attempt("innerText", () => {
    script.innerText = "1";
  });
  attempt("src", () => {
    script.src = "/x.js";
  });
  attempt("srcAttribute", () => {
    script.setAttribute("src", "/x.js");
  });
  attempt("appendedText", () => {
    const appended = document.createElement("script");
    appended.append("window.appendedRan = 1");
    document.body.append(appended);
    appended.remove();
    return String(globalThis.appendedRan);
  });
  attempt("handlerAttribute", () => {
    div.setAttribute("onclick", "1");
  });
  attempt("handlerProperty", () => {
    div.addEventListener("click", () => {});
  });
  attempt("stringTimer", () => {
    setTimeout("1", 0);
  });
  attempt("disallowedPolicy", () => {
    trustedTypes.createPolicy("three", {});
  });
  attempt("allowedPolicy", () => {
    trustedTypes.createPolicy("one", { createHTML: (value) => value });
  });
  attempt("duplicatePolicy", () => {
    trustedTypes.createPolicy("one", {});
  });
  attempt("defaultPolicy", () => {
    trustedTypes.createPolicy("default", {});
  });
  const policy = trustedTypes.createPolicy("two", {
    createHTML: (value) => `${value}!`,
    createScript: (value) => value,
    createScriptURL: (value) => value,
  });
  attempt("trustedHTML", () => {
    div.innerHTML = policy.createHTML("<b>y</b>");
    return div.getHTML();
  });
  attempt("trustedScript", () => {
    script.text = policy.createScript("2");
    return script.text;
  });
  attempt("attributeNode", () => {
    const attribute = document.createAttribute("onclick");
    attribute.value = "1";
    div.setAttributeNode(attribute);
  });
  attempt("nullHTML", () => {
    div.innerHTML = null;
    return div.getHTML();
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  return { result, out };
};
