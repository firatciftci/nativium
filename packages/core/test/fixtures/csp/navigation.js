async (a, b) => {
  const out = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    out.push([
      e.target === document ? "document" : e.target.nodeName,
      e.effectiveDirective,
      e.blockedURI,
      e.disposition,
    ]);
  });
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = `base-uri 'self'; form-action ${b}/allowed/`;
  document.head.append(meta);
  const result = {};
  const base = document.createElement("base");
  base.href = `${b}/elsewhere/`;
  document.head.append(base);
  const link = document.createElement("a");
  link.href = "relative";
  result.base = [
    document.baseURI === location.href,
    link.href === `${a}/relative`,
  ];
  base.href = `${a}/inner/`;
  result.sameBase = document.baseURI;
  base.remove();
  const form = document.createElement("form");
  form.action = `${a}/submit`;
  const input = document.createElement("input");
  input.name = "q";
  input.value = "1";
  form.append(input);
  document.body.append(form);
  form.submit();
  await new Promise((resolve) => setTimeout(resolve, 100));
  result.url = location.href === `${a}/page`;
  form.remove();
  return { result, out };
};
