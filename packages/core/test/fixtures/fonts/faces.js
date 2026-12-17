(async () => {
  const font = () => {
    const u16 = (v) => [(v >> 8) & 255, v & 255];
    const u32 = (v) => [
      (v >>> 24) & 255,
      (v >>> 16) & 255,
      (v >>> 8) & 255,
      v & 255,
    ];
    const zeros = (n) => Array.from({ length: n }, () => 0);
    const name = (() => {
      const text = [..."Probe"].flatMap((c) => u16(c.charCodeAt(0)));
      const ids = [1, 2, 4, 6];
      const strings = ids.map((id) =>
        id === 2 ? [..."Regular"].flatMap((c) => u16(c.charCodeAt(0))) : text,
      );
      const records = [];
      let offset = 0;
      for (const [i, id] of ids.entries()) {
        records.push(
          ...u16(3),
          ...u16(1),
          ...u16(0x409),
          ...u16(id),
          ...u16(strings[i].length),
          ...u16(offset),
        );
        offset += strings[i].length;
      }
      return [
        ...u16(0),
        ...u16(ids.length),
        ...u16(6 + 12 * ids.length),
        ...records,
        ...strings.flat(),
      ];
    })();
    const glyph = [
      ...u16(1),
      ...u16(0),
      ...u16(0),
      ...u16(500),
      ...u16(700),
      ...u16(3),
      ...u16(0),
      1,
      1,
      1,
      1,
      ...u16(0),
      ...u16(0),
      ...u16(500),
      ...u16(0),
      ...u16(0),
      ...u16(700),
      ...u16(0),
      ...u16(0x10000 - 700),
      0,
      0,
    ];
    const tables = {
      "OS/2": [
        ...u16(3),
        ...u16(500),
        ...u16(400),
        ...u16(5),
        ...u16(0),
        ...zeros(20),
        ...u16(0),
        ...zeros(10),
        ...zeros(16),
        ...[..."NONE"].map((c) => c.charCodeAt(0)),
        ...u16(0x40),
        ...u16(0x41),
        ...u16(0x41),
        ...u16(800),
        ...u16(0x10000 - 200),
        ...u16(0),
        ...u16(800),
        ...u16(200),
        ...u32(1),
        ...u32(0),
        ...u16(500),
        ...u16(700),
        ...u16(0),
        ...u16(32),
        ...u16(1),
      ],
      cmap: [
        ...u16(0),
        ...u16(1),
        ...u16(3),
        ...u16(1),
        ...u32(12),
        ...u16(4),
        ...u16(32),
        ...u16(0),
        ...u16(4),
        ...u16(4),
        ...u16(1),
        ...u16(0),
        ...u16(0x41),
        ...u16(0xffff),
        ...u16(0),
        ...u16(0x41),
        ...u16(0xffff),
        ...u16(0x10000 - 64),
        ...u16(1),
        ...u16(0),
        ...u16(0),
      ],
      glyf: glyph,
      head: [
        ...u32(0x10000),
        ...u32(0x10000),
        ...u32(0),
        ...u32(0x5f0f3cf5),
        ...u16(0x000b),
        ...u16(1000),
        ...zeros(16),
        ...u16(0),
        ...u16(0),
        ...u16(500),
        ...u16(700),
        ...u16(0),
        ...u16(8),
        ...u16(2),
        ...u16(0),
        ...u16(0),
      ],
      hhea: [
        ...u32(0x10000),
        ...u16(800),
        ...u16(0x10000 - 200),
        ...u16(0),
        ...u16(500),
        ...u16(0),
        ...u16(0),
        ...u16(500),
        ...u16(1),
        ...u16(0),
        ...u16(0),
        ...zeros(8),
        ...u16(0),
        ...u16(2),
      ],
      hmtx: [...u16(500), ...u16(0), ...u16(500), ...u16(0)],
      loca: [...u16(0), ...u16(0), ...u16(glyph.length / 2)],
      maxp: [
        ...u32(0x10000),
        ...u16(2),
        ...u16(4),
        ...u16(1),
        ...u16(0),
        ...u16(0),
        ...u16(2),
        ...zeros(18),
      ],
      name,
      post: [
        ...u32(0x30000),
        ...u32(0),
        ...u16(0x10000 - 100),
        ...u16(50),
        ...u32(0),
        ...zeros(16),
      ],
    };
    const tags = Object.keys(tables);
    const header = [
      ...u32(0x10000),
      ...u16(tags.length),
      ...u16(128),
      ...u16(3),
      ...u16(tags.length * 16 - 128),
    ];
    let offset = 12 + 16 * tags.length;
    const directory = [];
    const body = [];
    for (const tag of tags) {
      const data = tables[tag];
      const padded = [...data, ...zeros((4 - (data.length % 4)) % 4)];
      let sum = 0;
      for (let i = 0; i < padded.length; i += 4)
        sum =
          (sum +
            ((padded[i] << 24) |
              (padded[i + 1] << 16) |
              (padded[i + 2] << 8) |
              padded[i + 3])) >>>
          0;
      directory.push(
        ...[...tag].map((c) => c.charCodeAt(0)),
        ...u32(sum),
        ...u32(offset),
        ...u32(data.length),
      );
      body.push(...padded);
      offset += padded.length;
    }
    return new Uint8Array([...header, ...directory, ...body]).buffer;
  };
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
  const fonts = self.fonts ?? document.fonts;
  const events = [];
  for (const type of ["loading", "loadingdone", "loadingerror"])
    fonts.addEventListener(type, (event) =>
      events.push([
        type,
        Object.prototype.toString.call(event),
        event.fontfaces.map((face) => face.family),
      ]),
    );
  const describe = (face) => [
    face.family,
    face.style,
    face.weight,
    face.stretch,
    face.unicodeRange,
    face.featureSettings,
    face.display,
    face.ascentOverride,
    face.sizeAdjust,
    face.status,
  ];
  const out = {};
  out.types = [
    typeof FontFace,
    typeof FontFaceSet,
    typeof FontFaceSetLoadEvent,
    Object.prototype.toString.call(fonts),
    fonts instanceof FontFaceSet,
    FontFace.length,
    fonts.size,
    fonts.status,
    self.fonts === fonts,
    "fonts" in self,
  ];
  out.errors = await Promise.all([
    attempt(() => new FontFace()),
    attempt(() => new FontFace("A")),
    attempt(() => describe(new FontFace("A", 5))),
    attempt(() => new FontFace("A", "url(x)", 5)),
    attempt(() => FontFace("A", "url(x)")),
  ]);
  const good = new FontFace("Probe Face", font(), {
    weight: "bold",
    style: "italic",
    unicodeRange: "U+41",
  });
  out.good = [describe(good), good.loaded === good.loaded];
  await new Promise((resolve) => setTimeout(resolve, 0));
  out.goodAfterTask = describe(good);
  out.goodLoaded = await attempt(async () => (await good.loaded) === good);
  const bad = new FontFace("Bad Face", new Uint8Array([1, 2, 3, 4]));
  out.bad = describe(bad);
  out.badLoaded = await attempt(() => bad.loaded);
  out.badAfter = describe(bad);
  const syntax = new FontFace("Syntax", "url(x)", { weight: "bogus" });
  out.syntax = [
    describe(syntax),
    await attempt(() => syntax.loaded),
    await attempt(() => syntax.load()),
  ];
  const unloaded = new FontFace(
    "Remote",
    "url(https://app.test/missing.woff2)",
  );
  out.unloaded = describe(unloaded);
  const view = new FontFace("View Face", new Uint8Array(font()));
  out.view = [
    describe(view),
    await attempt(async () => (await view.loaded).status),
  ];
  out.set = [
    fonts.add(good) === fonts,
    fonts.size,
    fonts.has(good),
    fonts.has(bad),
    fonts.check("10px 'Probe Face'"),
    fonts.check("10px 'Missing Face'"),
    await attempt(() => fonts.check("bogus")),
    fonts.delete(bad),
    fonts.delete(good),
    fonts.size,
    await attempt(() => fonts.add(5)),
  ];
  fonts.add(good);
  fonts.add(view);
  out.iteration = [
    [...fonts].map((face) => face.family),
    [...fonts.keys()].length,
    [...fonts.values()].length,
    [...fonts.entries()].map(([a, b]) => a === b),
  ];
  out.loadMatching = await attempt(async () =>
    (await fonts.load("italic bold 10px 'Probe Face'", "A")).map(
      (face) => face.family,
    ),
  );
  out.ready = await attempt(async () => (await fonts.ready) === fonts);
  fonts.add(unloaded);
  out.remote = [unloaded.status, fonts.status];
  out.remoteLoad = await attempt(() => unloaded.load());
  out.remoteAfter = [unloaded.status, fonts.status];
  await new Promise((resolve) => setTimeout(resolve, 50));
  fonts.clear();
  out.cleared = [fonts.size, fonts.status];
  out.events = events;
  return out;
})();
