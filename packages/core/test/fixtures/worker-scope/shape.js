(async () => {
  const shape = (d) =>
    d == null
      ? null
      : [
          d.get ? `get:${d.get.name}` : "",
          d.set ? `set:${d.set.name}` : "",
          "value" in d
            ? typeof d.value === "function"
              ? `fn:${d.value.name}/${d.value.length}`
              : typeof d.value
            : "",
          d.writable ?? "",
          d.enumerable,
          d.configurable,
        ];
  const list = (o, names) =>
    names.map((n) => [n, shape(Object.getOwnPropertyDescriptor(o, n))]);
  const pending = ["fonts"];
  return {
    scope: list(
      WorkerGlobalScope.prototype,
      Object.getOwnPropertyNames(WorkerGlobalScope.prototype)
        .filter((n) => !pending.includes(n))
        .sort(),
    ),
    dedicated: list(self, [
      "cancelAnimationFrame",
      "close",
      "name",
      "onmessage",
      "onmessageerror",
      "postMessage",
      "requestAnimationFrame",
    ]),
    inherited: [
      "self",
      "location",
      "navigator",
      "atob",
      "onerror",
      "addEventListener",
      "removeEventListener",
      "dispatchEvent",
    ].map((n) => [n, Object.hasOwn(self, n), n in self]),
    eventTarget: list(EventTarget.prototype, [
      "addEventListener",
      "removeEventListener",
      "dispatchEvent",
    ]),
    interfaces: [
      "CustomEvent",
      "PromiseRejectionEvent",
      "WorkerLocation",
      "FileList",
      "EventSource",
    ].map((n) => [n, typeof self[n]]),
    location: [
      Object.prototype.toString.call(location),
      Object.getOwnPropertyNames(WorkerLocation.prototype).sort(),
      Object.isFrozen(location),
      String(location) === location.href,
      location.origin === origin,
    ],
    eventSource: [
      EventSource.CONNECTING,
      EventSource.OPEN,
      EventSource.CLOSED,
      list(EventSource.prototype, ["CONNECTING", "OPEN", "CLOSED"]),
    ],
    misc: [
      Object.prototype.toString.call(self),
      self.self === self,
      onerror,
      onunhandledrejection,
      onrejectionhandled,
      onlanguagechange,
      isSecureContext,
      name,
    ],
  };
})();
