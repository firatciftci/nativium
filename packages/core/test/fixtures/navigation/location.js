(async () => {
  const out = {};
  const run = Reflect.get(globalThis, "eval");
  const short = (url) => String(url).replaceAll(location.origin, "");
  const tries = (body) => {
    try {
      return body();
    } catch (error) {
      return error.name;
    }
  };
  const describe = (holder) => {
    const { get, set, ...rest } =
      Object.getOwnPropertyDescriptor(holder, "location") ?? {};
    return [get?.name, get?.length, set?.name, set?.length, rest];
  };
  const seen = [];
  const watch = (event) => {
    seen.push([
      short(event.destination.url),
      event.navigationType,
      event.hashChange,
    ]);
    event.preventDefault();
  };
  const during = (body) => {
    seen.length = 0;
    const thrown = tries(() => {
      if (typeof body === "string") run(body);
      else body();
      return null;
    });
    return [thrown, ...seen];
  };
  const kept = location;
  out.descriptors = [describe(globalThis), describe(document)];
  out.listed = [
    Object.keys(globalThis).includes("location"),
    Object.keys(document).includes("location"),
  ];

  navigation.addEventListener("navigate", watch);
  out.window = during('window.location = "/window"');
  out.self = during('self.location = "/self?a=1#b"');
  out.globalThis = during('globalThis.location = "relative"');
  out.top = during('top.location = "/top"');
  out.document = during('document.location = "/document"');
  out.sloppy = during("location = '/sloppy'");
  out.strict = during("'use strict'; location = '/strict'");
  out.declared = during("var location = '/declared'");
  out.values = [
    new URL("/url", location.href),
    { toString: () => "/object" },
    null,
    undefined,
    7,
    "",
  ].map((value) =>
    during(() => {
      Reflect.set(globalThis, "location", value);
    }),
  );
  out.symbol = during("window.location = Symbol('no')");
  navigation.removeEventListener("navigate", watch);

  run("window.location = '#hash'");
  out.hash = [short(location.href), location === kept, typeof location];

  const replacing = { value: "no", configurable: true, writable: true };
  for (const [name, holder] of [
    ["window", globalThis],
    ["document", document],
  ])
    out[`replacing ${name}`] = [
      Reflect.deleteProperty(holder, "location"),
      tries(() =>
        run("'use strict'; (holder) => delete holder.location")(holder),
      ),
      Reflect.defineProperty(holder, "location", replacing),
      tries(() => Object.defineProperty(holder, "location", replacing) && "ok"),
      holder.location === kept,
    ];

  const { get, set } = Object.getOwnPropertyDescriptor(globalThis, "location");
  out.receivers = [
    tries(() => get.call() === kept),
    tries(() => get.call(globalThis) === kept),
    tries(() => get.call({})),
    tries(() => get.call(document) === kept),
    tries(() => Object.create(globalThis).location === kept),
    tries(() => set.call({}, "/no")),
  ];
  const detached = document.implementation.createHTMLDocument("");
  out.detached = [
    detached.location,
    during(() => {
      detached.location = "/detached";
    }),
    describe(detached),
  ];

  const frame = document.createElement("iframe");
  const loads = (body) =>
    new Promise((resolve) => {
      frame.addEventListener(
        "load",
        () => {
          resolve([
            frame.contentWindow.location.pathname,
            frame.contentDocument.location === frame.contentWindow.location,
            describe(frame.contentWindow),
            describe(frame.contentDocument),
            short(location.href),
          ]);
        },
        { once: true },
      );
      setTimeout(() => resolve("never loaded"), 3000);
      body();
    });
  frame.src = "/first";
  out["frame first"] = await loads(() => document.body.append(frame));
  const view = frame.contentWindow;
  out["frame window"] = await loads(() => {
    frame.contentWindow.location = "/second";
  });
  out["frame document"] = await loads(() => {
    frame.contentDocument.location = "/third";
  });
  out["frame script"] = await loads(() => {
    frame.contentWindow.eval("location = '/fourth'");
  });
  out["frame kept"] = [
    frame.contentWindow === view,
    Reflect.deleteProperty(view, "location"),
    Reflect.defineProperty(view, "location", replacing),
    view.location.pathname,
    tries(() => get.call(view) === view.location),
  ];
  navigation.addEventListener("navigate", watch);
  out["from a frame"] = [
    during(() => view.eval("parent.location = '/parent'")),
    during(() => view.eval("top.location = '/up'")),
    during(() => view.eval("parent.document.location = '/up'")),
  ];
  navigation.removeEventListener("navigate", watch);
  frame.remove();

  const popup = window.open("about:blank", "popup");
  const arrives = async (path) => {
    for (let tries = 0; tries < 200; tries++) {
      if (
        popup.location.pathname === path &&
        popup.document.readyState === "complete"
      )
        return [path, describe(popup)];
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return ["never arrived", popup.location.href];
  };
  popup.location = "/first";
  out["popup first"] = await arrives("/first");
  popup.location = "/second";
  out["popup window"] = await arrives("/second");
  popup.document.location = "/third";
  out["popup document"] = await arrives("/third");
  popup.eval("location = '/fourth'");
  out["popup script"] = await arrives("/fourth");
  out["popup kept"] = [
    Reflect.deleteProperty(popup, "location"),
    short(location.href),
  ];
  popup.close();
  return JSON.stringify(out);
})();
