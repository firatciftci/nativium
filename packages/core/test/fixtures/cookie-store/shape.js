(async () => {
  const out = {};
  const attempt = (run) => {
    try {
      return ["ok", run()];
    } catch (error) {
      return [error.name, error.message];
    }
  };
  for (const name of ["CookieStore", "CookieChangeEvent"]) {
    const type = self[name];
    const prototype = type.prototype;
    out[name] = {
      length: type.length,
      parent: Object.getPrototypeOf(type).name,
      members: Object.getOwnPropertyNames(prototype)
        .sort()
        .map((key) => {
          const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
          return [
            key,
            descriptor.get ? "get" : typeof descriptor.value,
            descriptor.set ? "set" : "",
            descriptor.value?.length ?? descriptor.get?.length ?? "",
            descriptor.enumerable,
          ];
        }),
      tag: prototype[Symbol.toStringTag],
    };
  }
  const descriptor = Object.getOwnPropertyDescriptor(window, "cookieStore");
  out.window = [
    typeof descriptor.get,
    typeof descriptor.set,
    descriptor.enumerable,
    descriptor.configurable,
    cookieStore === cookieStore,
    String(cookieStore),
    cookieStore.onchange,
  ];
  const event = new CookieChangeEvent("change", {
    changed: [{ name: "x", value: "y" }],
    deleted: [{ name: "z" }, { name: "w", value: "v" }],
    bubbles: true,
  });
  out.event = [
    event.changed,
    event.deleted,
    Object.isFrozen(event.changed),
    event.changed === event.changed,
    event.isTrusted,
    event.bubbles,
    event.type,
  ];
  out.constructed = [
    attempt(() => {
      const empty = new CookieChangeEvent("change");
      return [empty.changed, empty.deleted];
    }),
    attempt(() => new CookieChangeEvent("change", { changed: [{}] }).changed),
    attempt(() => new CookieChangeEvent()),
    attempt(
      () =>
        new CookieChangeEvent("change", {
          changed: [
            {
              name: "a",
              value: "b",
              domain: "d",
              path: "/",
              expires: 5,
              secure: 1,
              sameSite: "lax",
              partitioned: true,
              extra: 1,
            },
          ],
        }).changed,
    ),
    attempt(
      () => new CookieChangeEvent("change", { changed: [{ sameSite: "x" }] }),
    ),
    attempt(() => new CookieChangeEvent("change", { changed: 5 })),
    attempt(
      () =>
        new CookieChangeEvent("change", {
          deleted: [{ expires: null, domain: null }],
        }).deleted,
    ),
    attempt(() =>
      Object.getOwnPropertyDescriptor(
        CookieChangeEvent.prototype,
        "changed",
      ).get.call(new Event("x")),
    ),
  ];
  return out;
})();
