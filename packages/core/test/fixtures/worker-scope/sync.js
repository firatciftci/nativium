(async () => {
  const names = [
    "SyncManager",
    "PeriodicSyncManager",
    "ServiceWorkerRegistration",
    "ServiceWorker",
    "NavigationPreloadManager",
    "ServiceWorkerContainer",
    "TimestampTrigger",
    "PushManager",
    "BackgroundFetchManager",
    "BackgroundFetchRecord",
    "BackgroundFetchRegistration",
  ];
  const out = {};
  for (const name of names) {
    const C = self[name];
    if (C === undefined) {
      out[name] = null;
      continue;
    }
    let ctor;
    try {
      new C();
      ctor = "ok";
    } catch (e) {
      ctor = [e.name, e.message];
    }
    out[name] = {
      length: C.length,
      parent: Object.getPrototypeOf(C).name,
      members: Object.getOwnPropertyNames(C.prototype)
        .filter((n) => n !== "paymentManager")
        .sort(),
      ctor,
      tag: Object.prototype.toString.call(C.prototype),
    };
  }
  return out;
})();
