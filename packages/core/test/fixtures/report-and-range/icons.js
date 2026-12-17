(async () => {
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = "img-src 'none'";
  document.head.append(meta);
  const events = [];
  document.addEventListener("securitypolicyviolation", (event) =>
    events.push([event.effectiveDirective, event.blockedURI.slice(0, 5)]),
  );
  const observer = new ReportingObserver(() => {}, { buffered: true });
  observer.observe();
  const location = document.createElement("geolocation");
  const precise = document.createElement("geolocation");
  precise.setAttribute("accuracymode", "precise");
  document.body.append(location, precise);
  document.body.offsetHeight;
  await new Promise((resolve) => setTimeout(resolve, 500));
  const reports = observer
    .takeRecords()
    .map((report) => report.body.blockedURL.slice(0, 5));
  observer.disconnect();
  return { reports, events };
})();
