(async () => {
  const attempt = async (run) => {
    try {
      const value = await Promise.race([
        run(),
        new Promise((resolve) => setTimeout(() => resolve("pending"), 1500)),
      ]);
      return value === undefined ? "undefined" : value;
    } catch (error) {
      return [error.name, error.message];
    }
  };
  const out = {};
  const keys = [
    "style",
    "weight",
    "stretch",
    "unicodeRange",
    "variant",
    "featureSettings",
    "variationSettings",
    "display",
    "ascentOverride",
    "descentOverride",
    "lineGapOverride",
    "sizeAdjust",
  ];
  const inputs = {
    style: [
      "italic",
      "OBLIQUE",
      "oblique 10deg",
      "oblique 10deg 20deg",
      "oblique 20deg 10deg",
      " normal ",
      "bold",
      "oblique 100deg",
    ],
    weight: [
      "bold",
      "700",
      " 300  600 ",
      "1000",
      "1001",
      "0",
      "normal bold",
      "bolder",
      "400.5",
      "auto",
    ],
    stretch: ["condensed", "75%", "50% 200%", "Expanded", "-5%", "auto"],
    unicodeRange: [
      "u+0041",
      "U+0-7F, U+100-17F",
      "U+4??",
      "U+110000",
      "U+41-40",
      "bogus",
      "U+0025-00FF, u+4??",
    ],
    variant: ["small-caps", "normal", "bogus"],
    featureSettings: [
      '"liga" 0',
      "'kern'",
      '"liga" on, "dlig"',
      "liga",
      '"lig"',
      "normal",
    ],
    variationSettings: ['"wght" 400', "'wdth' 75.5", "wght 400", "normal"],
    display: ["SWAP", "optional", "bogus", "auto"],
    ascentOverride: ["90%", "normal", "-1%", "10px"],
    descentOverride: ["0%"],
    lineGapOverride: ["5.5%"],
    sizeAdjust: ["120%", "-1%", "normal"],
  };
  out.descriptors = {};
  for (const key of keys) {
    out.descriptors[key] = [];
    for (const value of inputs[key]) {
      const face = new FontFace("D", "url(x)", { [key]: value });
      out.descriptors[key].push([
        value,
        face[key],
        face.status,
        face.status === "error" ? await attempt(() => face.loaded) : "pending",
      ]);
    }
  }
  const setter = new FontFace("S", "url(x)");
  out.setters = [];
  for (const [key, value] of [
    ["weight", "bold"],
    ["weight", "bogus"],
    ["style", "italic"],
    ["unicodeRange", "U+41"],
    ["family", "Other"],
    ["family", "'Quoted'"],
    ["display", "bogus"],
  ]) {
    out.setters.push([
      key,
      value,
      await attempt(() => {
        setter[key] = value;
        return setter[key];
      }),
      setter.status,
    ]);
  }
  out.families = [];
  for (const family of [
    "A",
    "'Quoted'",
    '"Double"',
    "Two Words",
    "serif",
    "",
    "a,b",
    "  spaced  ",
    5,
    null,
  ]) {
    const face = new FontFace(family, "url(x)");
    out.families.push([
      String(family),
      face.family,
      face.status,
      face.status === "error" ? await attempt(() => face.loaded) : "pending",
    ]);
  }
  out.sources = [];
  for (const source of [
    "url(x)",
    "bogus",
    "",
    "local(Arial)",
    "url(a), url(b) format('woff2')",
    "url(x) format(bogus)",
    "url(x),",
    5,
    null,
    undefined,
    {},
  ]) {
    const face = new FontFace("Src", source);
    out.sources.push([
      String(source),
      face.status,
      face.status === "error" ? await attempt(() => face.loaded) : "pending",
    ]);
  }
  const fonts = self.fonts ?? document.fonts;
  out.setCtor = await attempt(() => String(new FontFaceSet([])));
  out.setCtor0 = await attempt(() => String(new FontFaceSet()));
  out.proto = Object.getOwnPropertyNames(FontFaceSet.prototype).sort();
  out.faceProto = Object.getOwnPropertyNames(FontFace.prototype).sort();
  out.hasOwn = [
    Object.getOwnPropertyNames(fonts),
    typeof fonts.onloading,
    typeof fonts.onloadingdone,
    typeof fonts.onloadingerror,
  ];
  out.forEachArgs = await attempt(() => {
    const face = new FontFace("F", "url(x)");
    fonts.add(face);
    const seen = [];
    fonts.forEach(function (a, b, c) {
      seen.push([a === face, b === face, c === fonts, this === 7]);
    }, 7);
    fonts.delete(face);
    return seen;
  });
  out.addTwice = await attempt(() => {
    const face = new FontFace("T", "url(x)");
    fonts.add(face);
    fonts.add(face);
    const size = fonts.size;
    fonts.delete(face);
    return [size, fonts.delete(face)];
  });
  out.addError = await attempt(() => {
    const face = new FontFace("E", new Uint8Array([1]));
    fonts.add(face);
    const r = [fonts.size, fonts.has(face), fonts.status];
    fonts.clear();
    return r;
  });
  out.loadNone = await attempt(
    async () => (await fonts.load("10px Nothing")).length,
  );
  out.loadGeneric = await attempt(
    async () => (await fonts.load("10px sans-serif")).length,
  );
  out.localMissing = await attempt(async () => {
    const face = new FontFace(
      "L",
      'local("Nativium Missing Face"), local(sans-serif)',
    );
    const status = face.status;
    const error = await face.load().then(
      () => null,
      (reason) => reason.name,
    );
    return [status, face.status, error];
  });
  out.checks = [];
  for (const font of [
    "10px serif",
    "bold",
    "10px",
    "10px Nothing, serif",
    "italic 10px x",
    "10px/2 a",
    "inherit",
    "10px 'a",
  ])
    out.checks.push([font, await attempt(() => fonts.check(font))]);
  out.events = await attempt(async () => {
    const seen = [];
    const listen = (event) =>
      seen.push([
        event.type,
        event.fontfaces.map((face) => face.family),
        fonts.status,
      ]);
    for (const type of ["loading", "loadingdone", "loadingerror"])
      fonts.addEventListener(type, listen);
    const face = new FontFace("Ev", "url(https://app.test/none.woff2)");
    fonts.add(face);
    seen.push(["added", fonts.status]);
    const loading = face.load().catch(() => {});
    seen.push(["sync", face.status, fonts.status]);
    await loading;
    await new Promise((resolve) => setTimeout(resolve, 50));
    fonts.delete(face);
    for (const type of ["loading", "loadingdone", "loadingerror"])
      fonts.removeEventListener(type, listen);
    return seen;
  });
  out.eventCtor =
    typeof FontFaceSetLoadEvent === "function"
      ? (() => {
          const e = new FontFaceSetLoadEvent("x", {
            fontfaces: [new FontFace("Q", "url(x)")],
          });
          return [
            e.fontfaces.length,
            Object.isFrozen(e.fontfaces),
            Array.isArray(e.fontfaces),
          ];
        })()
      : "none";
  return out;
})();
