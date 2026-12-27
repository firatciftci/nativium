async (a) => {
  const out = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    out.push([
      e.effectiveDirective,
      e.blockedURI,
      e.disposition,
      e.originalPolicy,
      e.statusCode,
      e.documentURI,
    ]);
  });
  const result = {};
  try {
    result.fetch = (await fetch(`${a}/same.json`)).status;
  } catch (error) {
    result.fetch = String(error);
  }
  const xhr = new XMLHttpRequest();
  xhr.open("GET", `${a}/again.json`);
  await new Promise((resolve) => {
    xhr.onloadend = resolve;
    xhr.send();
  });
  result.xhr = xhr.status;
  const link = document.createElement("link");
  link.rel = "preload";
  link.setAttribute("as", "fetch");
  link.setAttribute("crossorigin", "");
  link.href = `${a}/preloaded.json`;
  await new Promise((resolve) => {
    link.onload = resolve;
    link.onerror = resolve;
    document.head.append(link);
  });
  result.preloaded = (await fetch(`${a}/preloaded.json`)).status;
  const script = document.createElement("script");
  script.setAttribute("nonce", "abc");
  script.textContent = "window.noncedRan = 1";
  document.body.append(script);
  result.nonce = [
    script.nonce,
    script.getAttribute("nonce"),
    String(globalThis.noncedRan),
  ];
  script.remove();
  const event = new SecurityPolicyViolationEvent("securitypolicyviolation");
  result.event = [
    event.bubbles,
    event.composed,
    event.cancelable,
    event.disposition,
    event.blockedURI,
    event.lineNumber,
    Object.getOwnPropertyNames(SecurityPolicyViolationEvent.prototype).filter(
      (name) => name !== "constructor",
    ),
  ];
  try {
    new SecurityPolicyViolationEvent("x", { disposition: "nope" });
  } catch (error) {
    result.invalid = `${error.name}: ${error.message}`;
  }
  result.handler = [
    "onsecuritypolicyviolation" in globalThis,
    "onsecuritypolicyviolation" in document,
    "onsecuritypolicyviolation" in document.body,
  ];
  await new Promise((resolve) => setTimeout(resolve, 100));
  return { result, out };
};
