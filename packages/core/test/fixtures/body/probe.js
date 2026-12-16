(async () => {
  const out = [];
  const attempt = async (run) => {
    try {
      const v = await run();
      return ["ok", v === undefined ? "undefined" : v];
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const desc = (P, k) => {
    const d = Object.getOwnPropertyDescriptor(P, k);
    return d == null
      ? null
      : [
          d.get ? "get" : typeof d.value,
          d.enumerable,
          (d.value ?? d.get).length,
        ];
  };
  const show = (f) =>
    [...f].map(([k, v]) => [
      k,
      typeof v === "string" ? v : [v.constructor.name, v.name, v.type, v.size],
    ]);
  const mp =
    (body, ct = "multipart/form-data; boundary=x") =>
    async () =>
      show(
        await new Response(body, {
          headers: { "content-type": ct },
        }).formData(),
      );
  const drain = async (s) => {
    const parts = [];
    for await (const c of s) parts.push(c);
    return parts;
  };
  const fd = new FormData();
  fd.append("a", "1");
  fd.append("f", new Blob(["xyz"], { type: "text/plain" }), "n.txt");
  const part = (head, body) =>
    new Uint8Array([
      45,
      45,
      120,
      13,
      10,
      ...new TextEncoder().encode(head),
      ...body,
      13,
      10,
      45,
      45,
      120,
      45,
      45,
    ]);
  out.push(
    [
      "formData",
      "textStream",
      "duplex",
      "keepalive",
      "integrity",
      "isHistoryNavigation",
      "isReloadNavigation",
      "targetAddressSpace",
    ].map((k) => [k, desc(Request.prototype, k)]),
  );
  out.push(
    ["formData", "textStream"].map((k) => [k, desc(Response.prototype, k)]),
    desc(Blob.prototype, "textStream"),
  );
  const r = new Request("https://app.test/x", {
    method: "POST",
    body: "a=1&b=%20",
    keepalive: true,
    integrity: "sha256-abc",
    duplex: "half",
  });
  out.push([
    r.duplex,
    r.keepalive,
    r.integrity,
    r.isHistoryNavigation,
    r.isReloadNavigation,
    r.targetAddressSpace,
    new Request("/").keepalive,
    new Request("/").integrity,
  ]);
  for (const run of [
    () => new Request("/", { duplex: "full" }),
    () => new Request("/", { method: "POST", body: new ReadableStream() }),
    () =>
      new Request("/", {
        method: "POST",
        body: new ReadableStream(),
        duplex: "half",
      }).duplex,
    () =>
      new Request("/", {
        method: "POST",
        body: new ReadableStream(),
        duplex: "half",
        keepalive: true,
      }),
    () => new Request("/", { integrity: 5 }).integrity,
    () =>
      new Request(new Request("/", { keepalive: true, integrity: "x" }))
        .keepalive,
    () => new Request("/", { targetAddressSpace: "bogus" }),
    () =>
      ["public", "private", "loopback", "local", "unknown"].map(
        (v) => new Request("/", { targetAddressSpace: v }).targetAddressSpace,
      ),
    () =>
      new Request(new Request("/", { targetAddressSpace: "local" }))
        .targetAddressSpace,
    () => [
      new Request("/", { keepalive: true }).clone().keepalive,
      new Request("/", { integrity: "abc" }).clone().integrity,
    ],
    () =>
      new Request("/", { integrity: "sha256-x", mode: "no-cors" }).integrity,
    () =>
      new Request(
        new Request("/", {
          method: "POST",
          body: new ReadableStream(),
          duplex: "half",
        }),
      ).duplex,
    () =>
      Reflect.apply(
        Object.getOwnPropertyDescriptor(Request.prototype, "keepalive").get,
        {},
        [],
      ),
    () => Reflect.apply(Response.prototype.text, {}, []),
    () => Reflect.apply(Request.prototype.formData, {}, []),
    () => Reflect.apply(Response.prototype.formData, {}, []),
    () => Reflect.apply(Response.prototype.textStream, {}, []),
    () => Reflect.apply(Blob.prototype.textStream, {}, []),
    async () => [
      ...(await new Response("a=1&b=%20&a=2", {
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }).formData()),
    ],
    async () => show(await new Response(fd).formData()),
    async () => new Response("x").formData(),
    async () =>
      new Response("a=1", {
        headers: { "content-type": "text/plain" },
      }).formData(),
    async () => [
      ...(await new Request("https://app.test/", {
        method: "POST",
        body: "a=1",
      }).formData()),
    ],
    async () => {
      const res = new Response("a=1", {
        headers: { "content-type": "application/x-www-form-urlencoded" },
      });
      await res.text();
      return res.formData();
    },
    async () =>
      show(
        await new Request("https://app.test/", {
          method: "POST",
          body: new URLSearchParams("q=1"),
        }).formData(),
      ),
    async () => {
      const res = new Response("a=1", {
        headers: { "content-type": "application/x-www-form-urlencoded" },
      });
      const p = res.formData();
      return [res.bodyUsed, show(await p)];
    },
    async () => {
      const res = new Response("x");
      await res.formData().catch(() => {});
      return res.bodyUsed;
    },
    mp('--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--\r\n'),
    mp('--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--'),
    mp(
      '--x\r\nContent-Disposition: form-data; name="f"; filename="a.txt"\r\n\r\nhi\r\n--x--\r\n',
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="f"; filename="a.txt"\r\nContent-Type: image/png\r\n\r\nhi\r\n--x--\r\n',
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="f"; filename=""\r\n\r\nhi\r\n--x--\r\n',
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a%22b"\r\n\r\né\r\n--x--\r\n',
    ),
    mp("--x\r\ncontent-disposition: form-data; name=a\r\n\r\n1\r\n--x--\r\n"),
    mp(
      '--x\r\nContent-Disposition: attachment; name="a"\r\n\r\n1\r\n--x--\r\n',
    ),
    mp("--x\r\nContent-Type: text/plain\r\n\r\n1\r\n--x--\r\n"),
    mp(
      'preamble\r\n--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--\r\nepilogue',
    ),
    mp("--x--\r\n"),
    mp(""),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--\r\n',
      "multipart/form-data",
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--\r\n',
      'multipart/form-data; boundary="x"',
    ),
    mp('--x\nContent-Disposition: form-data; name="a"\n\n1\n--x--\n'),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\nline1\r\nline2\r\n--x\r\nContent-Disposition: form-data; name="b"\r\n\r\n\r\n--x--\r\n',
    ),
    mp('--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x\r\n'),
    mp('--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1'),
    mp('--x  \r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--'),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\nX-Other: y\r\n\r\n1\r\n--x--',
    ),
    mp('--x\r\nContent-Disposition: form-data; name="a"\r\n1\r\n--x--'),
    mp("--x\r\nContent-Disposition: form-data\r\n\r\n1\r\n--x--"),
    mp('--x\r\nContent-Disposition: form-data; name=""\r\n\r\n1\r\n--x--'),
    mp(
      '--x\r\nContent-Disposition: form-data; filename="f"; name="a"\r\n\r\n1\r\n--x--',
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"; filename="d/e\\\\f.txt"\r\n\r\n1\r\n--x--',
    ),
    mp('--x\r\nContent-Disposition:form-data;name="a"\r\n\r\n1\r\n--x--'),
    mp('--x\r\nContent-Disposition: FORM-DATA; NAME="a"\r\n\r\n1\r\n--x--'),
    mp('--x\r\nContent-Disposition: FORM-DATA; name="a"\r\n\r\n1\r\n--x--'),
    mp('--x\r\nContent-Disposition: form-data; NAME="a"\r\n\r\n1\r\n--x--'),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"; FILENAME="f"\r\n\r\n1\r\n--x--',
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a" ; filename = "f"\r\n\r\n1\r\n--x--',
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"; name="b"\r\n\r\n1\r\n--x--',
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\nContent-Disposition: form-data; name="b"\r\n\r\n1\r\n--x--',
    ),
    mp('--x\r\n Content-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--'),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\nContent-Type: Image/PNG; q=1\r\n\r\n1\r\n--x--',
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"; filename="f"\r\nContent-Type: Image/PNG; q=1\r\n\r\n1\r\n--x--',
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"; filename="f"\r\nContent-Type: \r\n\r\n1\r\n--x--',
    ),
    mp('--x\r\nContent-Disposition: form-data; name="a\r\n\r\n1\r\n--x--'),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\nContent-Type: text/plain; charset=latin1\r\n\r\né\r\n--x--',
    ),
    mp(
      "--x\r\nContent-Disposition: form-data; name=\"a\"; filename*=UTF-8''%C3%A9\r\n\r\n1\r\n--x--",
    ),
    mp('--x\r\nContent-Disposition: form-data; name="é"\r\n\r\n1\r\n--x--'),
    mp('--xy\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--'),
    mp('--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1--x\r\n--x--'),
    mp("--x\r\nContent-Disposition: form-data; name=a b\r\n\r\n1\r\n--x--"),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n\r\n--x--\r\n--x--',
    ),
    mp('\r\n--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--'),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"; filename="f"\r\n\r\n\xff\xfe\r\n--x--',
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--',
      "multipart/form-data; boundary=x; charset=utf-8",
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--',
      "multipart/form-data;boundary=x",
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--',
      "multipart/mixed; boundary=x",
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--',
      'multipart/form-data; boundary=""',
    ),
    mp(
      '----\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n------',
      "multipart/form-data; boundary=--",
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--',
      "Multipart/Form-Data; BOUNDARY=x",
    ),
    mp(
      '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--',
      "multipart/form-data; boundary=x, text/plain",
    ),
    mp("a=1&b", "application/x-www-form-urlencoded"),
    mp("a=1&b", "application/x-www-form-urlencoded;charset=utf-8"),
    mp("a+b=c%2", "Application/X-WWW-Form-URLEncoded"),
    mp("", "application/x-www-form-urlencoded"),
    mp("a=1", " application/x-www-form-urlencoded "),
    mp("a=1", "text/html"),
    mp("a=1", "application/x-www-form-urlencoded, text/plain"),
    mp("a=1", "text/plain, application/x-www-form-urlencoded"),
    mp("﻿a=1", "application/x-www-form-urlencoded"),
    mp("%FF=%FE", "application/x-www-form-urlencoded"),
    async () => {
      const f = await new Response(
        part(
          'Content-Disposition: form-data; name="a"; filename="f"\r\n\r\n',
          [255, 254],
        ),
        { headers: { "content-type": "multipart/form-data; boundary=x" } },
      ).formData();
      const v = f.get("a");
      return [
        v.size,
        [...new Uint8Array(await v.arrayBuffer())],
        v.lastModified > 0,
      ];
    },
    async () =>
      (
        await new Response(
          part('Content-Disposition: form-data; name="a"\r\n\r\n', [255]),
          { headers: { "content-type": "multipart/form-data; boundary=x" } },
        ).formData()
      ).get("a"),
    async () => {
      const s = new Blob(["héllo"]).textStream();
      return [Object.prototype.toString.call(s), s.locked, await drain(s)];
    },
    async () => drain(new Response("abc").textStream()),
    async () => {
      const res = new Response("abc");
      res.textStream();
      return [res.bodyUsed, res.body.locked];
    },
    async () => {
      const res = new Response("abc");
      await res.text();
      return res.textStream();
    },
    async () => {
      const res = new Response("abc");
      res.body.getReader();
      return res.textStream();
    },
    async () => {
      const res = new Response("abc");
      return res.textStream() === res.body;
    },
    async () => drain(new Response(null).textStream()),
    async () => drain(new Blob([new Uint8Array([0xe2, 0x82])]).textStream()),
    async () => drain(new Blob(["﻿ab"]).textStream()),
    async () => {
      const req = new Request("https://app.test/", {
        method: "POST",
        body: "a",
      });
      const parts = await drain(req.textStream());
      return [parts, req.bodyUsed];
    },
    async () =>
      drain(
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array([0xc3]));
              c.enqueue(new Uint8Array([0xa9, 0x41]));
              c.enqueue(new Uint8Array([]));
              c.close();
            },
          }),
        ).textStream(),
      ),
    async () =>
      drain(
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue("str");
              c.close();
            },
          }),
        ).textStream(),
      ),
    async () => [
      Response.prototype.textStream.length,
      Blob.prototype.textStream.length,
      Request.prototype.formData.length,
    ],
  ])
    out.push(await attempt(run));
  return out;
})();
