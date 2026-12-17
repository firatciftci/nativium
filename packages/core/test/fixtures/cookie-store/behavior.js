(async () => {
  const out = {};
  const attempt = async (run) => {
    try {
      const value = await run();
      return ["ok", value === undefined ? "undefined" : value];
    } catch (error) {
      return [error.name, error.message];
    }
  };
  const brief = (item) => [
    item.name.slice(0, 8),
    item.value.slice(0, 8),
    item.domain,
    item.path,
    item.expires == null ? null : typeof item.expires,
    item.secure,
    item.sameSite,
    item.partitioned,
  ];
  const order = [];
  cookieStore.onchange = (event) => {
    order.push([
      "change",
      event.changed.map(brief),
      event.deleted.map((item) => JSON.stringify(item)),
      event.isTrusted,
      event.bubbles,
      event.cancelable,
      event.changed === event.changed,
      Object.isFrozen(event.changed),
    ]);
  };
  const settled = cookieStore
    .set("o", "1")
    .then(() => order.push(["resolved"]));
  order.push(["sync"]);
  await settled;
  order.push(["awaited"]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  out.order = order.splice(0);
  out.calls = [];
  for (const run of [
    () => cookieStore.get({}),
    () => cookieStore.get({ url: "https://other.test/" }),
    () => cookieStore.get({ url: "/dir/other" }),
    () => cookieStore.get({ url: "https://app.test/dir/page#x" }),
    () => cookieStore.get({ url: "https://app.test/dir/page?q" }),
    () => cookieStore.getAll({ url: "https://other.test/" }),
    () => cookieStore.getAll({}),
    () => cookieStore.set("a", "x;y"),
    () => cookieStore.set("a=b", "1"),
    () => cookieStore.set("", "a=b"),
    () => cookieStore.set("a\u0001", "1"),
    () => cookieStore.set("a", "x\u007f"),
    () => cookieStore.set("a", "x\ty"),
    () => cookieStore.set(" sp ", " v "),
    () => cookieStore.set({ name: "d", value: "1", domain: ".app.test" }),
    () => cookieStore.set({ name: "d", value: "1", domain: "" }),
    () => cookieStore.set({ name: "d", value: "1", domain: "app.test" }),
    () => cookieStore.set({ name: "d2", value: "1", domain: "test" }),
    () => cookieStore.set({ name: "d", value: "1", path: "" }),
    () => cookieStore.set({ name: "d", value: "1", sameSite: "bogus" }),
    () => cookieStore.set({ name: "n", value: "1", sameSite: "none" }),
    () => cookieStore.set({ name: "l", value: "1", sameSite: "lax" }),
    () => cookieStore.set({ name: "__Secure-a", value: "1" }),
    () => cookieStore.set({ name: "__Host-a", value: "1", domain: "app.test" }),
    () => cookieStore.set({ name: "__host-b", value: "1", path: "/dir" }),
    () => cookieStore.set({ name: "", value: "__Host-x" }),
    () => cookieStore.set({ name: "", value: "__Secure-x" }),
    () => cookieStore.set("n".repeat(4000), "v".repeat(97)),
    () => cookieStore.set({ name: "e", value: "1", expires: 0 }),
    () => cookieStore.set({ name: "e2", value: "1", expires: null }),
    () => cookieStore.set({ name: "e3", value: "1", expires: "x" }),
    () =>
      cookieStore.set({
        name: "e4",
        value: "1",
        expires: Date.now() + 3_600_000,
      }),
    () => cookieStore.set({ name: "f", value: "1", path: "/dir/" }),
    () => cookieStore.set({ name: "g", value: "1", path: "/dir" }),
    () => cookieStore.set({ value: "1" }),
    () => cookieStore.set({ name: "q" }),
    () => cookieStore.set("only"),
    () => cookieStore.set(),
    () => cookieStore.delete(),
    () => cookieStore.delete({}),
    () => cookieStore.delete({ name: "zz", path: "nope" }),
    () => cookieStore.delete({ name: "zz", domain: "other.test" }),
    () => cookieStore.delete("never"),
    () => cookieStore.get("o"),
    () => cookieStore.get({ name: "o" }),
    () => cookieStore.get("missing"),
    () => cookieStore.getAll("o"),
    () => cookieStore.getAll({ name: "o" }),
    () => cookieStore.get(undefined),
    () => cookieStore.get(null),
    () => cookieStore.get.call({}, "o"),
    () => cookieStore.set.call({}, "o", "1"),
    () => new CookieStore(),
  ])
    out.calls.push(await attempt(run));
  await new Promise((resolve) => setTimeout(resolve, 50));
  out.events = order.splice(0);
  out.all = (await cookieStore.getAll()).map(brief);
  out.document = document.cookie;
  const item = await cookieStore.get("o");
  out.keys = Object.keys(item);
  out.plain = Object.getPrototypeOf(item) === Object.prototype;
  document.cookie = "o=; max-age=0";
  document.cookie = "h=1; path=/";
  document.cookie = "h=2; path=/";
  document.cookie = "i=1; max-age=100";
  document.cookie = "h=; path=/; max-age=0";
  await new Promise((resolve) => setTimeout(resolve, 50));
  out.documentEvents = order.splice(0);
  await cookieStore.delete("o");
  await cookieStore.delete({ name: "g", path: "/dir" });
  await cookieStore.delete({ name: "f", path: "/dir" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  out.deleteEvents = order.splice(0);
  cookieStore.onchange = null;
  for (const cookie of await cookieStore.getAll())
    await cookieStore.delete({
      name: cookie.name,
      path: cookie.path,
      domain: cookie.domain ?? undefined,
    });
  document.cookie = "d=; path=/dir; max-age=0";
  document.cookie = "i=; max-age=0";
  out.left = document.cookie;
  return out;
})();
