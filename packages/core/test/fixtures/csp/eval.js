async () => {
  const out = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    out.push([e.effectiveDirective, e.blockedURI, e.sample]);
  });
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = "script-src 'self' 'unsafe-inline' 'report-sample'";
  document.head.append(meta);
  const result = [];
  for (const run of [() => eval("1 + 1"), () => new Function("return 2")()]) {
    try {
      result.push(run());
    } catch (error) {
      result.push(`${error.name}: ${error.message}`);
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { result, out };
};
