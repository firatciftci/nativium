async (a, b) => {
  const out = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    out.push([
      "document",
      e.effectiveDirective,
      e.blockedURI.replace(/^blob:.*/u, "blob:"),
      e.disposition,
    ]);
  });
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = `script-src 'self' 'unsafe-inline' blob:; worker-src blob: ${b}/workers/; connect-src 'self'`;
  document.head.append(meta);
  const source = `
    const seen = [];
    self.addEventListener("securitypolicyviolation", (e) => {
      seen.push([
        e.constructor.name,
        e.target === self,
        e.effectiveDirective,
        e.blockedURI,
        e.documentURI,
        e.sourceFile,
        e.disposition,
        e.originalPolicy,
      ]);
    });
    onmessage = async (event) => {
      const results = ["onsecuritypolicyviolation" in self, typeof SecurityPolicyViolationEvent];
      for (const url of event.data) {
        try {
          const response = await fetch(url);
          results.push(response.status);
        } catch (error) {
          results.push(error.name + ": " + error.message);
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      postMessage({ results, seen });
    };
  `;
  const url = URL.createObjectURL(
    new Blob([source], { type: "text/javascript" }),
  );
  const worker = new Worker(url);
  const reply = await new Promise((resolve) => {
    worker.onmessage = (event) => resolve(event.data);
    worker.onerror = (event) => resolve(`error ${event.message}`);
    worker.postMessage([`${a}/same.json`, `${b}/closed.json`]);
  });
  worker.terminate();
  const blocked = [];
  for (const target of [`${a}/worker.js`, `${b}/other/worker.js`]) {
    try {
      const other = new Worker(target);
      await new Promise((resolve) => {
        other.onerror = (event) => {
          blocked.push([
            "error",
            event.constructor.name,
            event.message ?? null,
          ]);
          resolve();
        };
        setTimeout(resolve, 200);
      });
      other.terminate();
    } catch (error) {
      blocked.push(`${error.name}: ${error.message}`);
    }
  }
  return { reply, blocked, out };
};
