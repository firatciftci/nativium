export const interfaceProbes = {
  stringMap() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const el = document.createElement("div");
    const d = el.dataset as unknown as Record<PropertyKey, unknown>;
    t("same", () => Object.is(el.dataset, d));
    t("tag", () => Object.prototype.toString.call(d));
    t(
      "ctor",
      () => typeof DOMStringMap === "function" && d instanceof DOMStringMap,
    );
    t("new", () => Reflect.construct(DOMStringMap, []));
    t("protoOwn", () => Object.getOwnPropertyNames(DOMStringMap.prototype));
    el.setAttribute("data-foo-bar", "1");
    el.setAttribute("data-", "empty");
    el.setAttribute("data-x-", "trail");
    el.setAttribute("data--y", "dd");
    el.setAttribute("data-A", "upper");
    el.setAttribute("data-1a", "num");
    el.setAttribute("data-a-1", "dig");
    el.setAttribute("data-toString", "ts");
    t("keys", () => Object.keys(d));
    t("get", () => [
      d.fooBar,
      d["foo-bar"],
      d[""],
      d["x-"],
      d["-y"],
      d.Y,
      d.a,
      d.A,
      d["1a"],
      d["a-1"],
      typeof d.toString,
      typeof d.hasOwnProperty,
      d.missing,
    ]);
    t("has", () => [
      "fooBar" in d,
      "foo-bar" in d,
      "toString" in d,
      "valueOf" in d,
      Object.hasOwn(d, "toString"),
      Object.hasOwn(d, "valueOf"),
    ]);
    t("set", () => {
      d.newKey = 5;
      d.camelCaseX = null;
      d.und = undefined;
      return [
        el.getAttribute("data-new-key"),
        el.getAttribute("data-camel-case-x"),
        el.getAttribute("data-und"),
      ];
    });
    t("setDash", () => {
      d["a-b"] = 1;
      return "ok";
    });
    t("setDashUpper", () => {
      d["a-B"] = 1;
      return el.getAttribute("data-a--b");
    });
    t("setBad", () => {
      d["a b"] = 1;
      return "ok";
    });
    t("setSym", () => {
      d[Symbol.iterator] = 1;
      return [d[Symbol.iterator], Object.getOwnPropertySymbols(d).length];
    });
    t("setSymVal", () => {
      d.s = Symbol("value");
      return "ok";
    });
    t("delete", () => [
      delete d.newKey,
      el.hasAttribute("data-new-key"),
      delete d.nothing,
      delete d["a-b"],
      Reflect.deleteProperty(d, "toString"),
    ]);
    t("define", () => {
      Object.defineProperty(d, "defd", { value: 7 });
      return el.getAttribute("data-defd");
    });
    t("defineAcc", () =>
      Reflect.defineProperty(d, "acc", {
        get() {
          return 1;
        },
      }),
    );
    t("desc", () =>
      JSON.stringify(Object.getOwnPropertyDescriptor(d, "fooBar")),
    );
    t(
      "descMissing",
      () => Object.getOwnPropertyDescriptor(d, "toString") === undefined,
    );
    t("json", () => JSON.stringify(d));
    t("spread", () => JSON.stringify(Object.fromEntries(Object.entries(d))));
    t("freeze", () => {
      Object.preventExtensions(d);
      return Object.isExtensible(d);
    });
    t("svg", () => {
      const s = document.createElementNS("http://www.w3.org/2000/svg", "g");
      s.dataset.k = "v";
      return [
        s.getAttribute("data-k"),
        Object.prototype.toString.call(s.dataset),
      ];
    });
    t("setProto", () => Reflect.setPrototypeOf(d, null));
    return out;
  },
  quad() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const pts = (q: DOMQuad): Array<Array<unknown>> =>
      [q.p1, q.p2, q.p3, q.p4].map((p) => [
        p.x,
        p.y,
        p.z,
        p.w,
        Object.prototype.toString.call(p),
      ]);
    t("shape", () => [
      DOMQuad.length,
      Object.getOwnPropertyNames(DOMQuad.prototype).sort(),
      Object.getOwnPropertyNames(DOMQuad).sort(),
      DOMQuad.fromRect.length,
      DOMQuad.fromQuad.length,
    ]);
    t("empty", () => pts(new DOMQuad()));
    t("points", () =>
      pts(
        new DOMQuad(
          { x: 1, y: 2 },
          { x: 3, z: 4, w: 5 },
          undefined,
          new DOMPoint(7, 8, 9, 10),
        ),
      ),
    );
    t("same", () => {
      const q = new DOMQuad();
      return [Object.is(q.p1, q.p1), q.p1 instanceof DOMPoint];
    });
    t("mut", () => {
      const q = new DOMQuad();
      q.p1.x = 5;
      return [q.p1.x, q.getBounds().x];
    });
    t("ro", () => Reflect.set(new DOMQuad(), "p1", new DOMPoint()));
    t("fromRect", () =>
      pts(DOMQuad.fromRect({ x: 1, y: 2, width: 3, height: 4 })),
    );
    t("fromRectEmpty", () => pts(DOMQuad.fromRect()));
    t("fromRectNeg", () =>
      pts(DOMQuad.fromRect({ x: 1, y: 2, width: -3, height: -4 })),
    );
    t("fromRectInf", () => pts(DOMQuad.fromRect({ x: Infinity, width: 1 })));
    t("fromQuad", () => pts(DOMQuad.fromQuad({ p1: { x: 1 }, p3: { y: 2 } })));
    t("fromQuadEmpty", () => pts(DOMQuad.fromQuad()));
    t("bounds", () => {
      const b = new DOMQuad(
        { x: 1, y: 5 },
        { x: -2, y: 3 },
        { x: 4, y: -1 },
        { x: 0, y: 0 },
      ).getBounds();
      return [Object.prototype.toString.call(b), b.x, b.y, b.width, b.height];
    });
    t("boundsNaN", () => {
      const b = new DOMQuad({ x: NaN }).getBounds();
      return [b.x, b.y, b.width, b.height];
    });
    t("boundsInf", () => {
      const b = new DOMQuad({ x: Infinity }, { x: -Infinity }).getBounds();
      return [b.x, b.width];
    });
    t("json", () => JSON.stringify(new DOMQuad({ x: 1 })));
    t("jsonKeys", () => Object.keys(new DOMQuad().toJSON() as object));
    t("badPoint", () => Reflect.construct(DOMQuad, [5]));
    t("nullPoint", () => pts(Reflect.construct(DOMQuad, [null]) as DOMQuad));
    t("illegal", () => DOMQuad.prototype.getBounds.call({}));
    t("illegalGet", () =>
      Object.getOwnPropertyDescriptor(DOMQuad.prototype, "p1")?.get?.call({}),
    );
    t("rectInstance", () => pts(DOMQuad.fromRect(new DOMRect(1, 2, 3, 4))));
    t("boundsWs", () => {
      const q = new DOMQuad({ x: 1, w: 2 });
      return [q.getBounds().x];
    });
    t("fromQuadBad", () => Reflect.apply(DOMQuad.fromQuad, DOMQuad, [5]));
    t("fromRectBad", () => Reflect.apply(DOMQuad.fromRect, DOMQuad, [5]));
    t("desc", () => {
      const d = Object.getOwnPropertyDescriptor(DOMQuad.prototype, "p1");
      return [typeof d?.get, typeof d?.set, d?.enumerable];
    });
    t("pointBad", () => Reflect.apply(DOMQuad.fromQuad, DOMQuad, [{ p1: 5 }]));
    return out;
  },
  domParser() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const ser = (n: Node): string => new XMLSerializer().serializeToString(n);
    const info = (d: Document): Array<unknown> => [
      Object.prototype.toString.call(d),
      d.contentType,
      d.URL,
      d.readyState,
      d.compatMode,
      d.characterSet,
      (d.documentElement as Element | null)?.namespaceURI,
      (d.documentElement as Element | null)?.nodeName,
      d.childNodes.length,
      Object.is(Reflect.get(d, "defaultView"), null),
      Object.is(Reflect.get(d, "location"), null),
    ];
    t("shape", () => [
      DOMParser.length,
      Object.getOwnPropertyNames(DOMParser.prototype).sort(),
      DOMParser.prototype.parseFromString.length,
      XMLSerializer.length,
      Object.getOwnPropertyNames(XMLSerializer.prototype).sort(),
      XMLSerializer.prototype.serializeToString.length,
    ]);
    t("html", () => {
      const d = new DOMParser().parseFromString(
        "<!doctype html><title>x</title><p id=a>hi<script>window.ran=1</script>",
        "text/html",
      );
      return [
        ...info(d),
        d.title,
        d.body.getHTML(),
        d.doctype?.name,
        Reflect.has(globalThis, "ran"),
        d.querySelector("script")?.textContent,
      ];
    });
    t("htmlQuirks", () =>
      info(new DOMParser().parseFromString("<p>a", "text/html")),
    );
    t("htmlEmpty", () => {
      const d = new DOMParser().parseFromString("", "text/html");
      return [...info(d), d.documentElement.outerHTML];
    });
    t("htmlShadow", () => {
      const d = new DOMParser().parseFromString(
        "<div><template shadowrootmode=open><b>s</b></template></div>",
        "text/html",
      );
      return [d.querySelector("div")?.shadowRoot === null, d.body.getHTML()];
    });
    t("badType", () =>
      Reflect.apply(DOMParser.prototype.parseFromString, new DOMParser(), [
        "<a/>",
        "text/plain",
      ]),
    );
    t("noArgs", () =>
      Reflect.apply(DOMParser.prototype.parseFromString, new DOMParser(), [
        "x",
      ]),
    );
    t("xml", () => {
      const d = new DOMParser().parseFromString(
        '<?xml version="1.0"?><!-- c --><root xmlns="urn:a" xmlns:p="urn:p" a="1" p:b="2"><p:child>text &amp; &lt;more&gt; &#65;&#x42;</p:child><empty/><![CDATA[x<y]]><?pi data?></root>',
        "application/xml",
      );
      const r = d.documentElement;
      return [
        ...info(d),
        r.attributes.length,
        [...r.attributes].map((a) => [a.name, a.namespaceURI, a.value]),
        [...r.childNodes].map((n) => [
          n.nodeType,
          n.nodeName,
          (n as Element).namespaceURI ?? null,
          n.textContent,
        ]),
        [...d.childNodes].map((n) => [n.nodeType, n.nodeName]),
        ser(d),
      ];
    });
    t("xmlTypes", () =>
      (
        [
          "text/xml",
          "application/xml",
          "application/xhtml+xml",
          "image/svg+xml",
        ] as const
      ).map((type) => {
        const d = new DOMParser().parseFromString(
          "<svg xmlns='http://www.w3.org/2000/svg'><rect/></svg>",
          type,
        );
        return [
          ...info(d),
          Object.prototype.toString.call(d.documentElement),
          Object.prototype.toString.call(d.documentElement.firstChild),
        ];
      }),
    );
    t("xhtml", () => {
      const d = new DOMParser().parseFromString(
        '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>x</p></body></html>',
        "application/xhtml+xml",
      );
      return [
        ...info(d),
        Object.prototype.toString.call(d.body),
        (d.body as HTMLElement | null)?.firstChild?.nodeName,
        Object.prototype.toString.call(
          (d.body as HTMLElement | null)?.firstChild,
        ),
      ];
    });
    t("xmlError", () => {
      const d = new DOMParser().parseFromString(
        "<a><b></a>",
        "application/xml",
      );
      return [
        ...info(d),
        d.getElementsByTagName("parsererror").length,
        d.documentElement.outerHTML,
      ];
    });
    t("xmlError2", () => {
      const d = new DOMParser().parseFromString("<a>", "text/xml");
      return [d.documentElement.outerHTML];
    });
    t("xmlError3", () => {
      const d = new DOMParser().parseFromString("", "text/xml");
      return [d.documentElement.outerHTML];
    });
    t("xmlError4", () => {
      const d = new DOMParser().parseFromString("<a x='1' x='2'/>", "text/xml");
      return [d.documentElement.outerHTML];
    });
    t("xmlError5", () => {
      const d = new DOMParser().parseFromString("<p:a/>", "text/xml");
      return [d.documentElement.outerHTML];
    });
    t("xmlError6", () => {
      const d = new DOMParser().parseFromString("<a>&nbsp;</a>", "text/xml");
      return [d.documentElement.outerHTML];
    });
    t("xmlError7", () => {
      const d = new DOMParser().parseFromString("<a/><b/>", "text/xml");
      return [d.documentElement.outerHTML];
    });
    t("xmlErrorSvg", () => {
      const d = new DOMParser().parseFromString(
        "<svg xmlns='http://www.w3.org/2000/svg'><g></svg>",
        "image/svg+xml",
      );
      return [d.documentElement.outerHTML];
    });
    t("xmlErrorXhtml", () => {
      const d = new DOMParser().parseFromString(
        '<html xmlns="http://www.w3.org/1999/xhtml"><body><p></body></html>',
        "application/xhtml+xml",
      );
      return [d.documentElement.outerHTML];
    });
    t("doctype", () => {
      const d = new DOMParser().parseFromString(
        '<!DOCTYPE note SYSTEM "Note.dtd"><note/>',
        "text/xml",
      );
      return [
        d.doctype?.name,
        d.doctype?.publicId,
        d.doctype?.systemId,
        ser(d),
      ];
    });
    t("doctypeInternal", () => {
      const d = new DOMParser().parseFromString(
        '<!DOCTYPE n [<!ENTITY e "ee">]><n>&e;</n>',
        "text/xml",
      );
      return [d.doctype?.name, d.documentElement.textContent, ser(d)];
    });
    t("whitespace", () => {
      const d = new DOMParser().parseFromString(
        "<a>\n  <b> x </b>\r\n</a>",
        "text/xml",
      );
      return [
        JSON.stringify(d.documentElement.textContent),
        d.documentElement.childNodes.length,
      ];
    });
    t("attrWs", () => {
      const d = new DOMParser().parseFromString("<a x='1\n2\t3'/>", "text/xml");
      return [JSON.stringify(d.documentElement.getAttribute("x"))];
    });
    t("serHtml", () => {
      const p = document.createElement("p");
      p.innerHTML =
        "a<br>b<img src=x alt='&quot;'><span class=c>&amp;&lt;&gt;\u{A0}</span><!--c-->";
      return ser(p);
    });
    t("serHtmlDoc", () =>
      ser(new DOMParser().parseFromString("<p>x<br></p>", "text/html")).slice(
        0,
        200,
      ),
    );
    t("serSvg", () => {
      const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      s.setAttribute("viewBox", "0 0 1 1");
      s.appendChild(
        document.createElementNS("http://www.w3.org/2000/svg", "g"),
      );
      s.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", "#a");
      return ser(s);
    });
    t("serNs", () => {
      const d = document.implementation.createDocument("urn:x", "r", null);
      const c = d.createElementNS("urn:y", "y:c");
      c.setAttributeNS("urn:z", "z:at", "v");
      c.setAttributeNS("urn:z", "q:bt", "w");
      d.documentElement.appendChild(c);
      d.documentElement.appendChild(d.createElementNS(null, "plain"));
      d.documentElement.appendChild(d.createElementNS("urn:x", "same"));
      return ser(d);
    });
    t("serText", () => [
      ser(document.createTextNode("a<b>&\"'")),
      ser(document.createComment("c")),
      ser(document.createDocumentFragment()),
      ser(
        new DOMParser()
          .parseFromString("<a/>", "text/xml")
          .createProcessingInstruction("t", "d"),
      ),
      ser(
        new DOMParser()
          .parseFromString("<a/>", "text/xml")
          .createCDATASection("x"),
      ),
    ]);
    t("serAttr", () => ser(document.createAttribute("x")));
    t("serBad", () =>
      Reflect.apply(
        XMLSerializer.prototype.serializeToString,
        new XMLSerializer(),
        [{}],
      ),
    );
    t("serNone", () =>
      Reflect.apply(
        XMLSerializer.prototype.serializeToString,
        new XMLSerializer(),
        [],
      ),
    );
    t("serAttrEsc", () => {
      const e = document.createElementNS("urn:a", "e");
      e.setAttribute("v", "a<b>&\"'\t\n\r");
      e.textContent = "\r>";
      return ser(e);
    });
    t("serEmptyHtml", () => {
      const d = document.createElement("div");
      d.append(
        document.createElement("textarea"),
        document.createElement("br"),
        document.createElement("template"),
      );
      return ser(d);
    });
    t("serTemplate", () => {
      const tp = document.createElement("template");
      tp.innerHTML = "<b>x</b>";
      return ser(tp);
    });
    t("serDoctype", () => ser(document.doctype ?? document));
    t("serDocument", () =>
      ser(document.implementation.createHTMLDocument("t")),
    );
    t("serPrefix", () => {
      const e = document.createElementNS("urn:a", "a:e");
      const c = document.createElementNS("urn:a", "b:c");
      e.appendChild(c);
      const f = document.createElementNS("urn:b", "a:f");
      e.appendChild(f);
      return ser(e);
    });
    t("serXmlns", () => {
      const e = document.createElementNS("urn:a", "e");
      e.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:p", "urn:p");
      e.appendChild(document.createElementNS("urn:p", "p:c"));
      return ser(e);
    });
    t("serXmlAttr", () => {
      const e = document.createElementNS("urn:a", "e");
      e.setAttributeNS(
        "http://www.w3.org/XML/1998/namespace",
        "xml:lang",
        "en",
      );
      return ser(e);
    });
    t("roundtrip", () => {
      const src = '<r xmlns="urn:r"><a b="c"/><x:y xmlns:x="urn:x">t</x:y></r>';
      return ser(new DOMParser().parseFromString(src, "text/xml"));
    });
    return out;
  },
  xmlSerializer() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const ser = (n: Node): string => new XMLSerializer().serializeToString(n);
    const E = (ns: string | null, name: string): Element =>
      document.createElementNS(ns, name);
    t("attrNoPrefix", () => {
      const e = E("urn:a", "e");
      e.setAttributeNS("urn:z", "at", "v");
      e.setAttributeNS("urn:y", "bt", "w");
      const c = E("urn:a", "c");
      c.setAttributeNS("urn:z", "at", "1");
      e.appendChild(c);
      return ser(e);
    });
    t("attrPrefixTaken", () => {
      const e = E("urn:a", "p:e");
      e.setAttributeNS("urn:b", "p:at", "v");
      return ser(e);
    });
    t("attrPrefixTaken2", () => {
      const e = E("urn:a", "e");
      e.setAttributeNS("urn:x", "p:one", "1");
      e.setAttributeNS("urn:y", "p:two", "2");
      return ser(e);
    });
    t("attrPrefixChild", () => {
      const e = E("urn:a", "e");
      e.setAttributeNS("urn:x", "p:one", "1");
      const c = E("urn:a", "c");
      c.setAttributeNS("urn:y", "p:two", "2");
      e.appendChild(c);
      return ser(e);
    });
    t("elemPrefixShadow", () => {
      const e = E("urn:a", "p:e");
      const c = E("urn:b", "p:c");
      const g = E("urn:a", "p:g");
      c.appendChild(g);
      e.appendChild(c);
      return ser(e);
    });
    t("defaultRedecl", () => {
      const e = E("urn:a", "e");
      e.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns", "urn:b");
      return ser(e);
    });
    t("defaultSame", () => {
      const e = E("urn:a", "e");
      e.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns", "urn:a");
      return ser(e);
    });
    t("nullInNs", () => {
      const e = E("urn:a", "e");
      const n = e.appendChild(E(null, "n"));
      n.appendChild(E(null, "m"));
      n.appendChild(E("urn:a", "o"));
      return ser(e);
    });
    t("htmlInSvg", () => {
      const s = E("http://www.w3.org/2000/svg", "svg");
      const f = E("http://www.w3.org/2000/svg", "foreignObject");
      f.appendChild(document.createElement("div"));
      s.appendChild(f);
      return ser(s);
    });
    t("htmlAttrs", () => {
      const d = document.createElement("div");
      d.setAttribute("data-x", "1");
      d.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", "u");
      d.setAttributeNS(
        "http://www.w3.org/XML/1998/namespace",
        "xml:space",
        "p",
      );
      d.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:q", "urn:q");
      return ser(d);
    });
    t("prefixedXmlnsElement", () => {
      const e = E("urn:a", "a:e");
      e.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:a", "urn:other");
      return ser(e);
    });
    t("xmlnsPrefixDeclAncestor", () => {
      const e = E("urn:a", "e");
      e.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:p", "urn:p");
      const c = E("urn:a", "c");
      c.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:p", "urn:p");
      e.appendChild(c);
      return ser(e);
    });
    t("emptyNs", () => {
      const e = E(null, "e");
      e.appendChild(E("urn:a", "c"));
      return ser(e);
    });
    t("piEmpty", () => ser(document.createProcessingInstruction("x", "")));
    t("docFrag", () => {
      const f = document.createDocumentFragment();
      f.append(E("urn:a", "a"), "t", document.createElement("b"));
      return ser(f);
    });
    t("doctypes", () => [
      ser(document.implementation.createDocumentType("a", "p", "")),
      ser(document.implementation.createDocumentType("a", "", "s")),
      ser(document.implementation.createDocumentType("a", "p", "s")),
      ser(document.implementation.createDocumentType("a", "", "")),
    ]);
    t("xmlDeclVariants", () =>
      [
        '<?xml version="1.0" encoding="UTF-8"?><a/>',
        '<?xml version="1.0" standalone="yes"?><a/>',
        "<?xml version='1.1' encoding='iso-8859-1' standalone='no'?><a/>",
        "<a/>",
      ].map((s) => ser(new DOMParser().parseFromString(s, "text/xml"))),
    );
    t("outerXml", () => {
      const d = new DOMParser().parseFromString(
        '<r xmlns="urn:r"><c xmlns:p="urn:p" p:x="1"/></r>',
        "text/xml",
      );
      return [
        d.documentElement.firstElementChild?.outerHTML,
        d.documentElement.getHTML(),
      ];
    });
    t("ownerNs", () => {
      const d = new DOMParser().parseFromString(
        '<p:r xmlns:p="urn:p"><p:c/></p:r>',
        "text/xml",
      );
      const c = d.documentElement.firstElementChild ?? d.documentElement;
      return [
        c.outerHTML,
        ser(c),
        c.lookupNamespaceURI("p"),
        c.prefix,
        c.localName,
        c.tagName,
      ];
    });
    t("attrOrder", () => {
      const d = new DOMParser().parseFromString(
        '<r b="1" xmlns:p="urn:p" a="2" p:c="3" xmlns="urn:d"/>',
        "text/xml",
      );
      return [...d.documentElement.attributes].map((a) => a.name);
    });
    t("nsUndeclAttr", () => {
      const d = new DOMParser().parseFromString('<r q:a="1"/>', "text/xml");
      return d.documentElement.outerHTML;
    });
    t("xmlPrefix", () => {
      const d = new DOMParser().parseFromString(
        '<r xml:lang="en" xml:space="preserve"/>',
        "text/xml",
      );
      return [...d.documentElement.attributes].map((a) => [
        a.name,
        a.namespaceURI,
        a.prefix,
        a.localName,
      ]);
    });
    t("emptyDefault", () => {
      const d = new DOMParser().parseFromString(
        '<r xmlns="urn:a"><c xmlns=""><d/></c></r>',
        "text/xml",
      );
      return [d.querySelector("d")?.namespaceURI ?? null, ser(d)];
    });
    t("charRefs", () => {
      const d = new DOMParser().parseFromString(
        "<r a='&#x1F600;&#0;'>&#x1F600;</r>",
        "text/xml",
      );
      return d.documentElement.outerHTML;
    });
    t("badChar", () => {
      const d = new DOMParser().parseFromString("<r>&#xD800;</r>", "text/xml");
      return d.documentElement.outerHTML;
    });
    t("ltInAttr", () => {
      const d = new DOMParser().parseFromString("<r a='<'/>", "text/xml");
      return d.documentElement.outerHTML;
    });
    t("cdataEnd", () => {
      const d = new DOMParser().parseFromString("<r>]]></r>", "text/xml");
      return d.documentElement.outerHTML;
    });
    t("unquoted", () => {
      const d = new DOMParser().parseFromString("<r a=1/>", "text/xml");
      return d.documentElement.outerHTML;
    });
    t("noEq", () => {
      const d = new DOMParser().parseFromString("<r a/>", "text/xml");
      return d.documentElement.outerHTML;
    });
    t("badName", () => {
      const d = new DOMParser().parseFromString("<1r/>", "text/xml");
      return d.documentElement.outerHTML;
    });
    t("unclosedComment", () => {
      const d = new DOMParser().parseFromString("<r><!-- x</r>", "text/xml");
      return d.documentElement.outerHTML;
    });
    t("doubleDash", () => {
      const d = new DOMParser().parseFromString(
        "<r><!-- a -- b --></r>",
        "text/xml",
      );
      return d.documentElement.outerHTML;
    });
    t("multiline", () => {
      const d = new DOMParser().parseFromString("<r>\n  <a>\n</r>", "text/xml");
      return d.documentElement.outerHTML;
    });
    t("textBefore", () => {
      const d = new DOMParser().parseFromString("x<r/>", "text/xml");
      return d.documentElement.outerHTML;
    });
    t("wsBefore", () => {
      const d = new DOMParser().parseFromString("  \n<r/>\n ", "text/xml");
      return [d.childNodes.length, d.documentElement.outerHTML];
    });
    t("bom", () => {
      const d = new DOMParser().parseFromString("\u{FEFF}<r/>", "text/xml");
      return [d.childNodes.length, d.documentElement.outerHTML];
    });
    t("declLate", () => {
      const d = new DOMParser().parseFromString(
        " <?xml version='1.0'?><r/>",
        "text/xml",
      );
      return d.documentElement.outerHTML;
    });
    t("pubDoctype", () => {
      const d = new DOMParser().parseFromString(
        '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "https://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd"><html xmlns="http://www.w3.org/1999/xhtml"><body>&nbsp;</body></html>',
        "application/xhtml+xml",
      );
      return [
        d.doctype?.publicId,
        d.doctype?.systemId,
        d.documentElement.outerHTML,
      ];
    });
    t("svgEntities", () => {
      const d = new DOMParser().parseFromString(
        "<svg xmlns='http://www.w3.org/2000/svg'>&nbsp;</svg>",
        "image/svg+xml",
      );
      return d.documentElement.outerHTML;
    });
    t("htmlInXml", () => {
      const d = new DOMParser().parseFromString(
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title> T  x </title><script>window.ran2=1</script></head><body/></html>',
        "application/xhtml+xml",
      );
      return [
        d.title,
        (d.body as HTMLElement | null)?.outerHTML,
        Reflect.has(globalThis, "ran2"),
        (d.head as HTMLHeadElement | null)?.nodeName,
      ];
    });
    t(
      "nonString",
      () =>
        new DOMParser().parseFromString(String(null), "text/xml")
          .documentElement.outerHTML,
    );
    t("emptyHtmlTypeCase", () =>
      Reflect.apply(DOMParser.prototype.parseFromString, new DOMParser(), [
        "",
        "TEXT/HTML",
      ]),
    );
    return out;
  },
  xmlParseErrors() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const P = (
      s: string,
      type: DOMParserSupportedType = "text/xml",
    ): Document => new DOMParser().parseFromString(s, type);
    const msg = (d: Document): string | null => {
      const e = d.getElementsByTagName("parsererror")[0];
      return e == null ? null : (e.children[1]?.textContent ?? null);
    };
    const shape = (n: Node): unknown =>
      n instanceof Element
        ? [
            n.nodeName,
            n.namespaceURI,
            n.prefix,
            n.localName,
            [...n.childNodes].map((child) => shape(child)),
          ]
        : [n.nodeType, n.nodeValue];
    t("prefixElem", () => {
      const d = P("<p:a><p:b/></p:a>");
      return [shape(d.documentElement), msg(d)];
    });
    t("pending", () => {
      const d = P("<r>\n  <a>\n</r>");
      return shape(d.documentElement);
    });
    t("pending2", () => {
      const d = P("<r>x<a>yy</r>");
      return shape(d.documentElement);
    });
    t("pending3", () => {
      const d = P("<r>x<a>yy");
      return shape(d.documentElement);
    });
    t("pending4", () => {
      const d = P("<r>x<a>yy&bogus;");
      return shape(d.documentElement);
    });
    t("wsOnly", () => msg(P("   \n ")));
    t("crlf", () => msg(P("<r>\r\n<a>\r\n</r>")));
    t("tabs", () => msg(P("<r>\t<a></r>")));
    t("nonAscii", () => msg(P("<r>é😀<a></r>")));
    t("nonAsciiName", () => {
      const d = P("<é><ü/></é>");
      return shape(d.documentElement);
    });
    t("twoNsErrors", () => {
      const d = P("<p:a><q:b/></p:a>");
      return [msg(d), d.getElementsByTagName("parsererror").length];
    });
    t("nsThenFatal", () => {
      const d = P("<p:a><b></p:a>");
      return [msg(d)];
    });
    t("emptyEndTag", () => msg(P("<r></>")));
    t("endNoStart", () => msg(P("<r/></r>")));
    t("ltInText", () => msg(P("<r>a < b</r>")));
    t("ampAlone", () => msg(P("<r>a & b</r>")));
    t("ampNoSemi", () => msg(P("<r>&amp</r>")));
    t("piXml", () => msg(P("<r><?xml x?></r>")));
    t("piNoData", () => {
      const d = P("<r><?t?><?u   v  ?></r>");
      return shape(d.documentElement);
    });
    t("cdataUnterminated", () => msg(P("<r><![CDATA[x</r>")));
    t("doctypeAfter", () => msg(P("<r/><!DOCTYPE r>")));
    t("commentAfter", () => {
      const d = P("<r/><!--c-->\n<?p?>");
      return [...d.childNodes].map((n) => [n.nodeType, n.nodeName]);
    });
    t("attrSpace", () => msg(P("<r a='1'b='2'/>")));
    t("emptyAttrPrefix", () => msg(P("<r xmlns:p=''/>")));
    t("xmlnsRebind", () => msg(P("<r xmlns:xml='urn:x'/>")));
    t("xmlnsDefaultEmpty", () => {
      const d = P("<r xmlns=''/>");
      return [
        shape(d.documentElement),
        [...d.documentElement.attributes].map((a) => [
          a.name,
          a.namespaceURI,
          a.value,
        ]),
      ];
    });
    t("entityInAttr", () => {
      const d = P("<!DOCTYPE r [<!ENTITY e 'v&amp;'>]><r a='&e;'>&e;</r>");
      return [
        d.documentElement.getAttribute("a"),
        d.documentElement.textContent,
      ];
    });
    t("entityMarkup", () => {
      const d = P("<!DOCTYPE r [<!ENTITY e '<b>x</b>'>]><r>&e;</r>");
      return shape(d.documentElement);
    });
    t("attlistDefault", () => {
      const d = P("<!DOCTYPE r [<!ATTLIST r a CDATA 'dflt'>]><r/>");
      return [...d.documentElement.attributes].map((a) => a.name);
    });
    t("htmlDoctypeEntities", () => {
      const d = P(
        '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "x"><r>&eacute;&hellip;&NotAThing;</r>',
        "application/xml",
      );
      return [d.documentElement.textContent, msg(d)];
    });
    t("htmlPubCase", () => {
      const d = P(
        '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" ""><r>&copy;</r>',
      );
      return [d.documentElement.textContent, msg(d)];
    });
    t("longTag", () => msg(P("<root><child></root>")));
    t("xmlDeclBad", () => msg(P("<?xml?><r/>")));
    t("xmlDeclNoVersion", () => msg(P("<?xml encoding='x'?><r/>")));
    t("standaloneBad", () =>
      msg(P("<?xml version='1.0' standalone='maybe'?><r/>")),
    );
    t("textAfterRoot", () => msg(P("<r/>x")));
    t("wsAfterRoot", () => msg(P("<r/>  ")));
    t("unclosedStart", () => msg(P("<r")));
    t("unclosedStart2", () => msg(P("<r a='1'")));
    t("unclosedAttr", () => msg(P("<r a='1/>")));
    t("gtInAttr", () => {
      const d = P("<r a='>'/>");
      return d.documentElement.getAttribute("a");
    });
    t("attrEntities", () => {
      const d = P("<r a='&#9;&#10;&#13;x\ry'/>");
      return JSON.stringify(d.documentElement.getAttribute("a"));
    });
    t("textCr", () =>
      JSON.stringify(P("<r>a\rb\r\nc</r>").documentElement.textContent),
    );
    t("crInCdata", () =>
      JSON.stringify(
        P("<r><![CDATA[a\r\nb]]></r>").documentElement.textContent,
      ),
    );
    t("crInComment", () =>
      JSON.stringify(
        P("<r><!--a\r\nb--></r>").documentElement.firstChild?.nodeValue,
      ),
    );
    return out;
  },
  parsedDocuments() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const P = (
      s: string,
      type: DOMParserSupportedType = "text/xml",
    ): Document => new DOMParser().parseFromString(s, type);
    t("scriptMove", () => {
      const d = P("<p><script>window.moved = 1</script></p>", "text/html");
      const s = d.querySelector("script") ?? d.body;
      document.body.append(s);
      const isR = Reflect.has(globalThis, "moved");
      s.remove();
      return isR;
    });
    t("scriptMoveXhtml", () => {
      const d = P(
        '<html xmlns="http://www.w3.org/1999/xhtml"><body><script>window.moved2 = 1</script></body></html>',
        "application/xhtml+xml",
      );
      const s = d.querySelector("script") ?? d.documentElement;
      document.body.append(s);
      const isR = Reflect.has(globalThis, "moved2");
      s.remove();
      return isR;
    });
    t("imported", () => {
      const d = P("<p id=a>x</p>", "text/html");
      const p = document.importNode(d.getElementById("a") ?? d.body, true);
      document.body.append(p);
      const r = [p.ownerDocument === document, p.textContent];
      p.remove();
      return r;
    });
    t("xmlQuery", () => {
      const d = P('<r xmlns:p="urn:p"><p:a id="1"/><b class="c">x</b></r>');
      return [
        d.getElementsByTagName("p:a").length,
        d.getElementsByTagNameNS("urn:p", "a").length,
        d.querySelector("b.c")?.textContent ?? null,
        d.getElementById("1")?.localName ?? null,
        d.querySelectorAll("*").length,
      ];
    });
    t("xmlEvents", () => {
      const d = P("<r/>");
      let got = 0;
      d.documentElement.addEventListener("x", () => got++);
      d.documentElement.dispatchEvent(new Event("x"));
      return got;
    });
    t("svgDoc", () => {
      const d = P(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><circle r='5'/></svg>",
        "image/svg+xml",
      );
      const svg = document.importNode(
        d.documentElement as Element as SVGSVGElement,
        true,
      );
      document.body.append(svg);
      const r = [
        svg.viewBox.baseVal.width,
        (svg.firstElementChild as SVGCircleElement | null)?.r.baseVal.value,
        svg instanceof SVGSVGElement,
      ];
      svg.remove();
      return r;
    });
    return out;
  },
  scopeSelectors() {
    const host = document.createElement("div");
    host.innerHTML =
      "<section><div class=a><p><i></i></p></div><p class=b></p></section>";
    document.body.append(host);
    const section = host.firstElementChild ?? host;
    const a = section.firstElementChild ?? section;
    const i = a.querySelector("i") ?? a;
    const fragment = document.createDocumentFragment();
    fragment.append(
      document.createElement("p"),
      document.createElement("span"),
    );
    fragment.firstElementChild?.append(document.createElement("b"));
    const shadowHost = document.createElement("div");
    document.body.append(shadowHost);
    const root = shadowHost.attachShadow({ mode: "open" });
    root.innerHTML = "<p><b></b></p><span></span>";
    const names = (list: Iterable<Element>): Array<string> =>
      [...list].map((element) => element.localName);
    const out = [
      names(section.querySelectorAll(":scope > *")),
      names(section.querySelectorAll(":scope p")),
      names(section.querySelectorAll("div :scope")),
      section.querySelector(":scope")?.localName ?? null,
      names(a.querySelectorAll(":scope > p > i")),
      names(section.querySelectorAll(":scope > .a ~ p")),
      names(section.querySelectorAll(":is(:scope) > div")),
      names(section.querySelectorAll(":not(:scope) > p")),
      section.matches(":scope"),
      a.matches("section > :scope"),
      a.matches(":scope > p"),
      i.matches(":scope"),
      i.closest(":scope")?.localName ?? null,
      i.closest("section :scope")?.localName ?? null,
      i.closest(":scope p")?.localName ?? null,
      i.closest("div:has(:scope)")?.className ?? null,
      a.closest(":scope > div")?.localName ?? null,
      names(fragment.querySelectorAll(":scope > *")),
      names(fragment.querySelectorAll(":scope b")),
      fragment.querySelector(":scope") === null,
      names(root.querySelectorAll(":scope > *")),
      names(root.querySelectorAll(":scope b")),
      names(document.querySelectorAll(":scope > body")),
      names(document.querySelectorAll(":scope > *")),
      document.documentElement.matches(":scope"),
      names(section.querySelectorAll(":has(> :scope)")),
      section.querySelectorAll(":scope:has(.b) > p").length,
    ];
    host.remove();
    shadowHost.remove();
    return out;
  },
  otherDocuments() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const P = (
      s: string,
      type: DOMParserSupportedType = "text/xml",
    ): Document => new DOMParser().parseFromString(s, type);
    const H = (): Document => document.implementation.createHTMLDocument("t");
    const ROOT = ":root";
    const first = (
      d: Document | Element | DocumentFragment,
      selector: string,
    ): Element =>
      d.querySelector(selector) ?? document.createElement("missing");
    t("rootXml", () => {
      const d = P("<r><c/></r>");
      return [
        d.querySelectorAll(":root").length,
        d.documentElement.matches(":root"),
        first(d, "c").matches(":root"),
        d.querySelector(`${ROOT} > c`)?.localName ?? null,
        d.documentElement.closest(":root")?.localName ?? null,
      ];
    });
    t("rootHtml", () => {
      const d = P("<p>x</p>", "text/html");
      return [
        d.querySelectorAll(":root").length,
        d.querySelector(":root")?.localName ?? null,
        d.body.matches(":root"),
        d.querySelectorAll(`${ROOT} > *`).length,
        d.querySelectorAll(":scope > body").length,
      ];
    });
    t("rootDetached", () => {
      const d = H();
      const e = d.createElement("div");
      e.append(d.createElement("p"));
      const f = document.createDocumentFragment();
      const g = document.createElement("div");
      f.append(g);
      return [
        e.matches(":root"),
        e.querySelectorAll(`${ROOT} p`).length,
        g.matches(":root"),
        f.querySelectorAll(":root").length,
      ];
    });
    t("rootMoved", () => {
      const d = document.implementation.createDocument(null, "r", null);
      const r = d.documentElement;
      const before = [r.matches(":root"), d.querySelectorAll(":scope").length];
      r.remove();
      const x = d.createElement("x");
      d.append(x);
      return [...before, r.matches(":root"), x.matches(":root")];
    });
    t("baseHtml", () => {
      const d = P(
        "<!doctype html><html><head><base href='https://x.test/a/'></head><body><a href=b>l</a><img src=c><form action=f></form><link href=s></body></html>",
        "text/html",
      );
      return [
        d.baseURI,
        (first(d, "a") as HTMLAnchorElement).href,
        (first(d, "img") as HTMLImageElement).src,
        (first(d, "form") as HTMLFormElement).action,
        (first(d, "link") as HTMLLinkElement).href,
        d.body.baseURI,
        d.URL,
      ];
    });
    t("baseOrder", () => {
      const inBody = P(
        "<p><base href='https://y.test/q/'><a href=b></a></p>",
        "text/html",
      );
      const two = P(
        "<base target=x><base href='https://y.test/1/'><base href='https://z.test/2/'>",
        "text/html",
      );
      const invalid = P("<base href='http://['><a href=b></a>", "text/html");
      return [
        inBody.baseURI,
        (first(inBody, "a") as HTMLAnchorElement).href,
        two.baseURI,
        invalid.baseURI,
        (first(invalid, "a") as HTMLAnchorElement).href,
      ];
    });
    t("baseLive", () => {
      const d = H();
      const a = d.createElement("a");
      a.href = "z";
      d.body.append(a);
      const before = a.href;
      const b = d.createElement("base");
      b.href = "https://w.test/p/";
      d.head.append(b);
      const after = a.href;
      b.remove();
      const detached = d.createElement("a");
      detached.setAttribute("href", "m");
      return [
        before,
        after,
        a.href,
        d.baseURI,
        detached.href,
        d.createTextNode("x").baseURI,
      ];
    });
    t("baseOthers", () => {
      const d = P("<base href='https://x.test/'>", "text/html");
      const a = document.createElement("a");
      a.setAttribute("href", "k");
      const xml = P(
        "<r xmlns='http://www.w3.org/1999/xhtml'><base href='https://x.test/z/'/><a href='q'/></r>",
      );
      const svg = P(
        "<svg xmlns='http://www.w3.org/2000/svg'><base href='https://x.test/'/></svg>",
        "image/svg+xml",
      );
      return [
        document.baseURI,
        a.href,
        d.baseURI,
        xml.baseURI,
        (first(xml, "a") as HTMLAnchorElement).href,
        svg.baseURI,
        H().baseURI,
        document.implementation.createDocument(null, "r", null).baseURI,
      ];
    });
    t("baseShadow", () => {
      const d = H();
      const host = d.createElement("div");
      d.body.append(host);
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML = "<base href='https://s.test/'><a href=b></a>";
      return [d.baseURI, (first(root, "a") as HTMLAnchorElement).href];
    });
    t("collections", () => {
      const d = P(
        "<form></form><img><a href=x name=n></a><area href=y><a name=m></a><script></script><embed><form></form><p id=q></p>",
        "text/html",
      );
      const { forms } = d;
      return [
        d.forms.length,
        d.images.length,
        d.links.length,
        d.anchors.length,
        d.scripts.length,
        d.embeds.length,
        d.plugins.length,
        d.plugins === d.embeds,
        forms === d.forms,
        d.forms === document.forms,
        d.links[0]?.localName ?? null,
        d.all.length,
        (d.all.namedItem("q") as Element | null)?.localName ?? null,
        d.all === document.all,
      ];
    });
    t("collectionsLive", () => {
      const d = H();
      const forms = d.forms;
      d.body.append(d.createElement("form"));
      const n = forms.length;
      d.body.textContent = "";
      const xml = P(
        "<r xmlns='http://www.w3.org/1999/xhtml'><form/><img/><a href='x'/></r>",
      );
      return [
        n,
        forms.length,
        xml.forms.length,
        xml.images.length,
        xml.links.length,
      ];
    });
    return out;
  },
  async documentStyleSheets() {
    const out: Array<unknown> = [];
    const t = async (label: string, run: () => unknown): Promise<void> => {
      try {
        out.push([label, await run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const parsed = (): Document =>
      new DOMParser().parseFromString(
        "<head><style title=t>p { color: red }</style><link rel=stylesheet href='data:text/css,a{}'></head><body><style media=print>b {}</style></body>",
        "text/html",
      );
    const H = (): Document => document.implementation.createHTMLDocument("x");
    const styled = (d: Document, text: string): HTMLStyleElement => {
      const style = d.createElement("style");
      style.textContent = text;
      d.head.append(style);
      return style;
    };
    await t("parsed", () => {
      const d = parsed();
      const style = d.querySelector("style");
      const sheet = style?.sheet;
      return [
        d.styleSheets.length,
        d.styleSheets === document.styleSheets,
        sheet?.cssRules.length,
        sheet?.ownerNode === style,
        d.styleSheets[0] === sheet,
        sheet?.title,
        d.styleSheets[1]?.media.mediaText,
      ];
    });
    await t("linkInert", async () => {
      const d = parsed();
      await new Promise((resolve) => setTimeout(resolve, 50));
      return [d.querySelector("link")?.sheet, d.styleSheets.length];
    });
    await t("created", () => {
      const d = H();
      const style = styled(d, "body { color: rgb(1, 2, 3) }");
      return [
        d.styleSheets.length,
        style.sheet?.cssRules[0]?.cssText,
        getComputedStyle(document.body).color,
        document.styleSheets.length,
      ];
    });
    await t("move", () => {
      const d = H();
      const style = styled(d, "i {}");
      const first = style.sheet;
      document.head.append(style);
      const second = style.sheet;
      const isListed = [...document.styleSheets].includes(second!);
      style.remove();
      return [first != null, first === second, isListed, d.styleSheets.length];
    });
    await t("mutate", () => {
      const d = H();
      const style = styled(d, "i {}");
      style.sheet?.insertRule("u {}", 0);
      const count = style.sheet?.cssRules.length;
      style.textContent = "q {} r {}";
      return [count, style.sheet?.cssRules.length, d.styleSheets.length];
    });
    await t("xml", () => {
      const d = new DOMParser().parseFromString(
        "<r xmlns:h='http://www.w3.org/1999/xhtml'><h:style>p {}</h:style></r>",
        "application/xml",
      );
      return d.styleSheets.length;
    });
    await t("shadow", () => {
      const d = H();
      const host = d.createElement("div");
      d.body.append(host);
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML = "<style>i {}</style>";
      return [
        root.styleSheets.length,
        d.styleSheets.length,
        root.querySelector("style")?.sheet != null,
      ];
    });
    await t("adopted", () => {
      const d = H();
      d.adoptedStyleSheets = [];
      const root = d.body.attachShadow({ mode: "open" });
      const results: Array<string> = [];
      for (const target of [d, root])
        try {
          target.adoptedStyleSheets = [new CSSStyleSheet()];
        } catch (error) {
          results.push(`${(error as Error).name}: ${(error as Error).message}`);
        }
      return results;
    });
    await t("clone", () => {
      const clone = parsed().cloneNode(true) as Document;
      return [clone.styleSheets.length, clone.styleSheets[0]?.cssRules.length];
    });
    return out;
  },
  htmlParsing() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const serialize = (node: Node): string =>
      new XMLSerializer().serializeToString(node);
    const xhtml = (): Element =>
      new DOMParser()
        .parseFromString(
          "<r xmlns='http://www.w3.org/1999/xhtml'><div id='d'/></r>",
          "application/xml",
        )
        .querySelector("div") ?? document.createElement("missing");
    const call = (
      target: object,
      name: string,
      ...args: Array<unknown>
    ): unknown =>
      Reflect.apply(
        Reflect.get(target, name) as (...values: Array<unknown>) => unknown,
        target,
        args,
      );
    const parse = (name: string, ...args: Array<unknown>): Document =>
      call(Document, name, ...args) as Document;
    t("xhtmlElement", () => {
      const element = xhtml();
      element.setHTMLUnsafe("<p>a<b>b</p><br>x &amp; <i>");
      return [serialize(element), element.firstElementChild?.namespaceURI];
    });
    t("plainElement", () => {
      const element =
        new DOMParser()
          .parseFromString("<r><x/></r>", "application/xml")
          .querySelector("x") ?? document.createElement("missing");
      element.setHTMLUnsafe("<p>a</p><Q>b</Q>");
      return [
        serialize(element),
        Array.from(element.children, (child) => child.namespaceURI),
      ];
    });
    t("xmlShadow", () => {
      const root = xhtml().attachShadow({ mode: "open" });
      root.setHTMLUnsafe("<p>a<b>b</p>");
      return [root.childNodes.length, root.getHTML()];
    });
    t("parseHTMLUnsafe", () => {
      const d = parse(
        "parseHTMLUnsafe",
        "<p>a<template shadowrootmode=open><i>s</i></template></p><script>window.__parsedScript = 1</script>",
      );
      return [
        d.contentType,
        d.URL,
        d.compatMode,
        d.body.getHTML(),
        d.querySelector("p")?.shadowRoot != null,
        typeof Reflect.get(globalThis, "__parsedScript"),
        d.defaultView,
        d.readyState,
      ];
    });
    t("parseHTML", () => {
      const d = parse(
        "parseHTML",
        "<p onclick=x>a<script>1</script><template shadowrootmode=open><i>s</i></template></p>",
      );
      return [d.body.getHTML(), d.querySelector("p")?.shadowRoot != null];
    });
    t("parseSanitizer", () =>
      parse("parseHTMLUnsafe", "<p onclick=x>a<b>b</b></p>", {
        sanitizer: { removeElements: ["b"] },
      }).body.getHTML(),
    );
    t("parseMembers", () => [
      Object.keys(Document).join(","),
      Reflect.get(Document, "parseHTMLUnsafe").length,
      String(Reflect.get(Document, "parseHTML")),
    ]);
    t("parseArguments", () => parse("parseHTMLUnsafe"));
    const presets: Array<unknown> = [];
    const host = document.createElement("p");
    const element = host.appendChild(document.createElement("div"));
    for (const name of [
      "setHTMLUnsafe",
      "beforeHTML",
      "appendHTMLUnsafe",
      "streamHTMLUnsafe",
      "streamAppendHTML",
    ])
      try {
        if (name.startsWith("stream"))
          call(element, name, { sanitizer: "nope" });
        else call(element, name, "x", { sanitizer: "nope" });
        presets.push("ok");
      } catch (error) {
        presets.push((error as Error).message);
      }
    for (const name of ["parseHTML", "parseHTMLUnsafe"])
      try {
        parse(name, "x", { sanitizer: "nope" });
      } catch (error) {
        presets.push((error as Error).message);
      }
    out.push(["presets", presets]);
    return out;
  },
  documentClones() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const P = (
      s: string,
      type: DOMParserSupportedType = "text/xml",
    ): Document => new DOMParser().parseFromString(s, type);
    const S = (node: Node): string =>
      new XMLSerializer().serializeToString(node);
    const tag = (value: unknown): string =>
      Object.prototype.toString.call(value);
    t("xml", () => {
      const d = P("<r a='1'><c/></r>");
      const c = d.cloneNode(true) as Document;
      const shallow = d.cloneNode() as Document;
      return [
        tag(c),
        c.contentType,
        S(c),
        c.URL,
        c.ownerDocument,
        c.documentElement.ownerDocument === c,
        c === d,
        tag(shallow),
        shallow.childNodes.length,
      ];
    });
    t("html", () => {
      const d = P("<!doctype html><p>x</p>", "text/html");
      const c = d.cloneNode(true) as Document;
      const quirky = P("<p>x</p>", "text/html").cloneNode(true) as Document;
      return [
        tag(c),
        c.contentType,
        c.compatMode,
        c.body.getHTML(),
        c.doctype?.name ?? null,
        c.URL,
        quirky.compatMode,
      ];
    });
    t("created", () => {
      const html = document.implementation
        .createHTMLDocument("t")
        .cloneNode(true) as Document;
      const svg = P(
        "<svg xmlns='http://www.w3.org/2000/svg'/>",
        "image/svg+xml",
      ).cloneNode(true) as Document;
      const xhtml = document.implementation
        .createDocument("http://www.w3.org/1999/xhtml", "html", null)
        .cloneNode(true) as Document;
      return [
        tag(html),
        html.title,
        html.URL,
        html.characterSet,
        tag(svg),
        svg.contentType,
        S(svg),
        tag(xhtml),
        xhtml.contentType,
        S(xhtml),
      ];
    });
    t("main", () => {
      const shallow = document.cloneNode(false) as Document;
      const deep = document.cloneNode(true) as Document;
      return [
        tag(shallow),
        shallow.contentType,
        shallow.URL,
        shallow.childNodes.length,
        shallow.defaultView,
        shallow.compatMode,
        tag(deep),
        deep.documentElement.localName,
        deep.body.localName,
        deep.defaultView,
      ];
    });
    t("import", () => tag(document.importNode(P("<r/>"), true)));
    return out;
  },
  xmlFragments() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const X = "http://www.w3.org/1999/xhtml";
    const P = (
      s: string,
      type: DOMParserSupportedType = "text/xml",
    ): Document => new DOMParser().parseFromString(s, type);
    const S = (node: Node): string =>
      new XMLSerializer().serializeToString(node);
    const first = (d: Document | ShadowRoot, selector: string): Element =>
      d.querySelector(selector) ?? document.createElement("missing");
    const inner = (markup: string, source = "<r/>"): string => {
      const d = P(source);
      d.documentElement.innerHTML = markup;
      return S(d);
    };
    for (const markup of [
      "<c a='1'>t<d/></c>",
      "<a>",
      "<a></b>",
      "&amp;&lt;&#65;",
      "&nbsp;",
      "&foo;",
      "<?xml version='1.0'?><a/>",
      "<!DOCTYPE a><a/>",
      "",
      "  ",
      "a > b",
      "a]]>b",
      "</x>",
      "a < b",
      "<a b=c/>",
      "<a b='1' b='2'/>",
      "<q:a/>",
      "<a q:b='1'/>",
      "<a xmlns:z=''/>",
      "a<!--c--><?p d?><![CDATA[x]]>",
    ])
      t(markup, () => inner(markup));
    t("namespaces", () => {
      const d = P("<r xmlns='urn:r' xmlns:p='urn:p'/>");
      d.documentElement.innerHTML = "<c/><p:c/><a xmlns:z='urn:z' z:b='1'/>";
      const [c, pc, a] = [...d.documentElement.children];
      return [
        c?.namespaceURI,
        pc?.namespaceURI,
        pc?.prefix,
        a?.attributes[0]?.namespaceURI,
        a?.attributes[1]?.namespaceURI,
        d.documentElement.getHTML(),
      ];
    });
    t("context", () => {
      const d = P("<r xmlns='urn:a'><s xmlns=''/></r>");
      const s = first(d, "s");
      s.innerHTML = "<c/>";
      const q = d.createElementNS("urn:x", "q");
      q.setAttribute("xmlns", "urn:y");
      q.innerHTML = "<c/>";
      const pq = d.createElementNS("urn:x", "p:q");
      pq.innerHTML = "<p:c/>";
      const connected = d.createElementNS("urn:x", "q");
      d.documentElement.append(connected);
      connected.innerHTML = "<c/>";
      return [
        s.firstElementChild?.namespaceURI ?? null,
        q.firstElementChild?.namespaceURI ?? null,
        pq.firstElementChild?.namespaceURI ?? null,
        connected.firstElementChild?.namespaceURI ?? null,
      ];
    });
    t("rawText", () => {
      const d = P(
        `<html xmlns='${X}'><body><script/><style/></body></html>`,
        "application/xhtml+xml",
      );
      const script = first(d, "script");
      script.innerHTML = "<b>&amp;";
      const style = first(d, "style");
      style.innerHTML = "a<b>";
      return [script.childNodes.length, script.textContent, style.textContent];
    });
    t("xhtml", () => {
      const d = P(`<html xmlns='${X}'><body/></html>`, "application/xhtml+xml");
      d.body.innerHTML = "<p>a<br/>b</p><X/>";
      const names = [
        d.body.firstChild?.nodeName,
        d.body.lastChild?.nodeName,
        d.body.getHTML(),
      ];
      d.body.innerHTML = "&nbsp;";
      return names;
    });
    t("outer", () => {
      const d = P("<r><c/><k/></r>");
      first(d, "c").outerHTML = "<e f='g'/><h/>";
      const fragment = d.createDocumentFragment();
      const c = d.createElement("c");
      fragment.append(c);
      c.outerHTML = "<z/>";
      const results: Array<unknown> = [
        S(d),
        fragment.firstElementChild?.namespaceURI,
      ];
      for (const run of [
        () => {
          first(d, "k").outerHTML = "<a>";
        },
        () => {
          d.documentElement.outerHTML = "<z/>";
        },
        () => {
          P("<p>x</p>", "text/html").documentElement.outerHTML = "<z/>";
        },
      ])
        try {
          run();
          results.push(S(d));
        } catch (error) {
          results.push(`${(error as Error).name}: ${(error as Error).message}`);
        }
      return results;
    });
    t("adjacent", () => {
      const d = P("<r xmlns='urn:r'><c/></r>");
      const c = first(d, "c");
      c.insertAdjacentHTML("beforebegin", "<a/>");
      c.insertAdjacentHTML("afterbegin", "<b/>");
      c.insertAdjacentHTML("afterend", "<e/>");
      const result = S(d);
      c.insertAdjacentHTML("beforeend", "<a>");
      return result;
    });
    t("shadow", () => {
      const d = P(
        `<html xmlns='${X}'><body><div/></body></html>`,
        "application/xhtml+xml",
      );
      const root = first(d, "div").attachShadow({ mode: "open" });
      root.innerHTML = "<p/>";
      const result = [
        root.firstChild?.nodeName,
        (root.firstChild as Element | null)?.namespaceURI,
      ];
      root.innerHTML = "<p>";
      return result;
    });
    t("template", () => {
      const d = P(
        `<html xmlns='${X}'><body><template/></body></html>`,
        "application/xhtml+xml",
      );
      const template = first(d, "template") as HTMLTemplateElement;
      template.innerHTML = "<p>x</p><X/>";
      const owner = template.content.ownerDocument;
      return [
        template.childNodes.length,
        template.getHTML(),
        template.outerHTML,
        Object.prototype.toString.call(owner),
        owner.contentType,
        owner.URL,
      ];
    });
    t("getter", () => {
      const d = P("<r xmlns='urn:r'><c a='&quot;'>&lt;</c></r>");
      return [d.documentElement.getHTML(), d.documentElement.outerHTML];
    });
    return out;
  },
  contextualFragments() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    t("html", () => {
      const range = document.createRange();
      range.selectNodeContents(document.body);
      const f = range.createContextualFragment("<p>a</p><td>x");
      return [
        f.childNodes.length,
        f.firstChild?.nodeName,
        f.lastChild?.nodeName,
      ];
    });
    t("text", () => {
      const text = document.createTextNode("x");
      document.body.append(text);
      const range = document.createRange();
      range.setStart(text, 0);
      const f = range.createContextualFragment("<b>1</b>");
      text.remove();
      return f.firstChild?.nodeName;
    });
    t("roots", () => {
      const range = document.createRange();
      range.selectNodeContents(document.documentElement);
      const html =
        range.createContextualFragment("<p>a</p>").firstChild?.nodeName;
      range.setStart(document, 0);
      return [
        html,
        range.createContextualFragment("<p>a</p>").firstChild?.nodeName,
      ];
    });
    t("xml", () => {
      const d = new DOMParser().parseFromString("<r><c/></r>", "text/xml");
      const range = d.createRange();
      range.selectNodeContents(d.documentElement);
      const f = range.createContextualFragment("<z y='1'/>");
      const result = [
        f.firstChild?.nodeName,
        (f.firstChild as Element | null)?.namespaceURI,
        new XMLSerializer().serializeToString(f),
      ];
      range.createContextualFragment("<a>");
      return result;
    });
    t("shape", () => [
      Range.prototype.createContextualFragment.length,
      Object.hasOwn(Range.prototype, "createContextualFragment"),
    ]);
    t("noArguments", () =>
      String(
        Reflect.apply(
          Range.prototype.createContextualFragment,
          document.createRange(),
          [],
        ),
      ),
    );
    return out;
  },
  interfaceConstructors() {
    const out: Array<unknown> = [];
    const message = (run: () => unknown): string => {
      try {
        return Object.prototype.toString.call(run());
      } catch (error) {
        return `${(error as Error).name}: ${(error as Error).message}`;
      }
    };
    const names = [
      "Node",
      "Element",
      "HTMLElement",
      "HTMLDivElement",
      "CharacterData",
      "Text",
      "Comment",
      "DocumentFragment",
      "Document",
      "DocumentType",
      "ShadowRoot",
      "DOMParser",
      "XMLSerializer",
      "Event",
      "CustomEvent",
      "MouseEvent",
      "AbortController",
      "AbortSignal",
      "DOMException",
      "Range",
      "StaticRange",
      "TreeWalker",
      "Selection",
      "MutationObserver",
      "CSSStyleSheet",
      "CSSStyleRule",
      "CSSRule",
      "StyleSheet",
      "MediaList",
      "CSSStyleDeclaration",
      "NamedNodeMap",
      "DOMTokenList",
      "ValidityState",
      "Image",
      "Audio",
      "Option",
      "Animation",
      "IDBRequest",
      "Blob",
      "TextEncoder",
    ];
    for (const name of names) {
      const Type = Reflect.get(globalThis, name) as new () => unknown;
      out.push([
        name,
        message(() => Reflect.apply(Type, undefined, [])),
        message(() => new Type()),
      ]);
    }
    const parser = DOMParser as unknown as () => unknown;
    const bound = parser.bind(undefined);
    out.push([
      "bound",
      message(() => Reflect.apply(bound, undefined, [])),
      DOMParser.prototype.constructor === DOMParser,
      Object.getPrototypeOf(HTMLElement) === Element,
      Object.getPrototypeOf(Node) === EventTarget,
      document.body instanceof HTMLElement,
      document.createElement("div").constructor === HTMLDivElement,
      Object.keys(DOMParser.prototype).includes("constructor"),
      Function.prototype.toString.call(DOMParser),
      Function.prototype.toString.call(HTMLElement),
      Function.prototype.toString.call(Function.prototype.toString),
      DOMParser.name,
      Element.length,
    ]);
    class Custom extends HTMLElement {}
    customElements.define("probe-constructor-custom", Custom);
    const custom = new Custom();
    out.push([
      "subclass",
      custom instanceof Custom,
      custom.constructor === Custom,
      Object.getPrototypeOf(Custom) === HTMLElement,
    ]);
    return out;
  },
  xmlDeclarations() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    type Declared = Document & {
      xmlEncoding: string | null;
      xmlVersion: string | null;
      xmlStandalone: boolean;
    };
    const parse = (
      markup: string,
      type: DOMParserSupportedType = "text/xml",
    ): Declared => new DOMParser().parseFromString(markup, type) as Declared;
    const info = (d: Declared): Array<unknown> => [
      d.xmlEncoding,
      d.xmlVersion,
      d.xmlStandalone,
    ];
    t("main", () => info(document as Declared));
    t("none", () => info(parse("<r/>")));
    t("version", () => info(parse("<?xml version='1.1'?><r/>")));
    t("encoding", () =>
      info(parse("<?xml version='1.0' encoding='utf-8'?><r/>")),
    );
    t("latin", () =>
      info(parse("<?xml version='1.0' encoding='ISO-8859-1'?><r/>")),
    );
    t("standalone", () =>
      info(parse("<?xml version='1.0' standalone='yes'?><r/>")),
    );
    t("standaloneNo", () =>
      info(parse("<?xml version='1.0' standalone='no'?><r/>")),
    );
    t("html", () => info(parse("<p>", "text/html")));
    t("created", () =>
      info(document.implementation.createDocument(null, "r", null) as Declared),
    );
    t("createdHTML", () =>
      info(document.implementation.createHTMLDocument("x") as Declared),
    );
    t("clone", () =>
      info(
        parse(
          "<?xml version='1.0' encoding='ISO-8859-1' standalone='yes'?><r/>",
        ).cloneNode(true) as Declared,
      ),
    );
    t("setSame", () => {
      const d = parse("<r/>");
      d.xmlVersion = "1.0";
      return d.xmlVersion;
    });
    t("setOther", () => {
      const d = parse("<r/>");
      d.xmlVersion = "1.1";
      return d.xmlVersion;
    });
    t("setHTML", () => {
      const d = parse("<p>", "text/html");
      d.xmlVersion = "1.1";
      return d.xmlVersion;
    });
    t("setStandalone", () => {
      const d = parse("<?xml version='1.0' standalone='yes'?><r/>");
      d.xmlStandalone = false;
      const result: Array<unknown> = [
        d.xmlStandalone,
        new XMLSerializer().serializeToString(d),
      ];
      return result;
    });
    return out;
  },
  inlineHandlers() {
    const out: Array<unknown> = [];
    const t = (label: string, run: () => unknown): void => {
      try {
        out.push([label, run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const errors: Array<unknown> = [];
    const onError = (event: ErrorEvent): void => {
      errors.push([
        event.message,
        event.filename === document.URL ? "document" : event.filename,
        event.lineno,
        event.colno,
        (event.error as Error | null)?.name,
      ]);
      event.preventDefault();
    };
    globalThis.addEventListener("error", onError);
    const take = (): Array<unknown> => errors.splice(0);
    const result = (): unknown => Reflect.get(globalThis, "__handled");
    const div = (body: string, name = "onclick"): HTMLElement => {
      const element = document.createElement("div");
      element.setAttribute(name, body);
      return element;
    };
    const host = (markup: string): HTMLElement => {
      const element = document.createElement("div");
      element.setHTMLUnsafe(markup);
      element.addEventListener("submit", (event) => {
        event.preventDefault();
      });
      document.body.append(element);
      return element;
    };
    t("basic", () => {
      const element = div(
        "globalThis.__handled = [this === arguments[0].currentTarget, event.type, arguments.length]",
      );
      element.click();
      return result();
    });
    t("getter", () => {
      const element = div("a(1)\n  b()");
      const handler = element.onclick;
      return [
        handler?.name,
        handler?.length,
        String(handler),
        element.onclick === handler,
      ];
    });
    t("returnFalse", () => {
      const link = document.createElement("a");
      link.href = "#x";
      link.setAttribute("onclick", "return false");
      const event = new MouseEvent("click", { cancelable: true });
      link.dispatchEvent(event);
      const plain = div("");
      plain.onmouseover = () => false;
      plain.onkeydown = () => 0;
      const over = new MouseEvent("mouseover", { cancelable: true });
      const key = new Event("keydown", { cancelable: true });
      plain.dispatchEvent(over);
      plain.dispatchEvent(key);
      return [
        event.defaultPrevented,
        over.defaultPrevented,
        key.defaultPrevented,
      ];
    });
    t("scope", () => {
      const element = host(
        "<form title=ft action=/x><input name=foo value=v1><button id=b title=bt>x</button></form><form id=fo><input name=zz></form><button form=fo id=ob>o</button>",
      );
      const inner = element.querySelector<HTMLElement>("#b")!;
      inner.setAttribute(
        "onclick",
        "globalThis.__handled = [typeof foo, foo.value, title, typeof elements, action.slice(-2), typeof cookie, typeof URL, id, getAttribute('id'), typeof nope, typeof prepend, typeof remove]",
      );
      inner.click();
      const first = result();
      const outer = element.querySelector<HTMLElement>("#ob")!;
      outer.setAttribute(
        "onclick",
        "globalThis.__handled = [typeof zz, typeof elements, typeof body]",
      );
      outer.click();
      element.remove();
      return [first, result()];
    });
    t("bindings", () => {
      const element = div(
        "var x = 2; let y = 3; __created = x + y; var event = 5; globalThis.__handled = [x, y, event, (function () { return typeof x; })(), () => id]",
      );
      element.id = "a";
      element.click();
      element.id = "b";
      const [x, y, event, inner, read] = result() as [
        number,
        number,
        number,
        string,
        () => string,
      ];
      const created: unknown = Reflect.get(globalThis, "__created");
      Reflect.deleteProperty(globalThis, "__created");
      return [x, y, event, inner, read(), created];
    });
    t("strict", () => {
      div(
        "'use strict'; globalThis.__handled = [this === undefined, typeof id]",
      ).click();
      return result();
    });
    t("errors", () => {
      take();
      const lazy = div("{");
      const before = take().length;
      const value = lazy.onclick;
      const getter = take();
      const dispatched = div("a b");
      dispatched.click();
      dispatched.click();
      div("\n nope()").click();
      div("throw new Error('boom')").click();
      const parsed = host("<p onclick='nope2()'>x</p>");
      (parsed.firstElementChild as HTMLElement).click();
      parsed.remove();
      return [before, value, getter, take()];
    });
    t("contexts", () => {
      take();
      div("a b").dispatchEvent(new MouseEvent("click"));
      const input = document.createElement("input");
      input.setAttribute("onfocus", "a b");
      document.body.append(input);
      input.focus();
      input.remove();
      const form = document.createElement("form");
      form.setAttribute("onsubmit", "a b");
      form.addEventListener("submit", (event) => {
        event.preventDefault();
      });
      document.body.append(form);
      form.requestSubmit();
      form.remove();
      return take().map((row) => (row as Array<unknown>)[0]);
    });
    t("attributes", () => {
      const element = div("globalThis.__handled = 'attr'");
      const handler = (): void => {
        Reflect.set(globalThis, "__handled", "idl");
      };
      element.onclick = handler;
      element.click();
      const first = result();
      element.onclick = null;
      const kept = element.getAttribute("onclick");
      element.setAttribute("onclick", "globalThis.__handled = 'attr2'");
      element.click();
      const second = result();
      element.removeAttribute("onclick");
      element.setAttribute("onfoo", "1");
      element.setAttribute("ONKEYUP", "1");
      return [
        first,
        kept,
        second,
        element.onclick,
        typeof Reflect.get(element, "onfoo"),
        typeof element.onkeyup,
      ];
    });
    t("order", () => {
      const element = div("");
      const log: Array<string> = [];
      Reflect.set(globalThis, "__log", log);
      element.addEventListener("click", () => log.push("A"));
      element.setAttribute("onclick", "__log.push('B')");
      element.addEventListener("click", () => log.push("C"));
      element.click();
      element.setAttribute("onclick", "__log.push('B2')");
      element.click();
      element.removeAttribute("onclick");
      element.setAttribute("onclick", "__log.push('B3')");
      element.click();
      element.onclick = null;
      element.onclick = () => log.push("D");
      element.click();
      return log.join(",");
    });
    t("window", () => {
      const { body } = document;
      body.setAttribute("onresize", "1");
      const resize = [
        String(globalThis.onresize),
        globalThis.onresize === body.onresize,
      ];
      body.removeAttribute("onresize");
      body.setAttribute("onerror", "1");
      const error = String(globalThis.onerror);
      body.removeAttribute("onerror");
      return [
        resize,
        globalThis.onresize,
        error,
        typeof div("1", "onload").onload,
      ];
    });
    t("documents", () => {
      const parsed = new DOMParser().parseFromString(
        "<p onclick='1'>x</p>",
        "text/html",
      );
      const other = document.implementation.createHTMLDocument("x");
      const created = other.createElement("p");
      created.setAttribute("onclick", "globalThis.__handled = 'adopted'");
      const before = created.onclick;
      document.body.append(created);
      created.click();
      created.remove();
      return [parsed.querySelector("p")?.onclick, before, result()];
    });
    t("svg", () => {
      const rect = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "rect",
      );
      rect.setAttribute(
        "onclick",
        "globalThis.__handled = [typeof evt, evt === event]",
      );
      rect.dispatchEvent(new MouseEvent("click"));
      return [result(), String(rect.onclick)];
    });
    t("clone", () => {
      const clone = div(
        "globalThis.__handled = 'clone'",
      ).cloneNode() as HTMLElement;
      clone.click();
      return result();
    });
    t("windowEvent", () => {
      let seen: unknown = null;
      const element = div("");
      element.addEventListener("click", (event) => {
        seen = Reflect.get(globalThis, "event") === event;
      });
      element.click();
      return [seen, typeof Reflect.get(globalThis, "event")];
    });
    t("unscopables", () =>
      [Element, Document, DocumentFragment, CharacterData, DocumentType].map(
        (type) => {
          const value: unknown = Reflect.get(
            type.prototype,
            Symbol.unscopables,
          );
          return value != null && typeof value === "object"
            ? [Reflect.getPrototypeOf(value), Object.keys(value).join(",")]
            : null;
        },
      ),
    );
    globalThis.removeEventListener("error", onError);
    return out;
  },
  async fileReader() {
    const out: Array<unknown> = [];
    const t = async (label: string, run: () => unknown): Promise<void> => {
      try {
        out.push([label, await run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const TYPES = [
      "loadstart",
      "progress",
      "load",
      "abort",
      "error",
      "loadend",
    ];
    const shown = (result: unknown): unknown =>
      result instanceof ArrayBuffer ? [...new Uint8Array(result)] : result;
    const read = async (
      method:
        | "readAsArrayBuffer"
        | "readAsBinaryString"
        | "readAsText"
        | "readAsDataURL",
      blob: Blob,
      label?: string,
    ): Promise<Array<unknown>> =>
      new Promise((resolve) => {
        const reader = new FileReader();
        const log: Array<unknown> = [];
        for (const type of TYPES)
          reader.addEventListener(type, (event) => {
            const { loaded, total, lengthComputable } = event as ProgressEvent;
            log.push([
              type,
              reader.readyState,
              loaded,
              total,
              lengthComputable,
              event instanceof ProgressEvent,
              type !== "loadstart" && type.startsWith("load")
                ? shown(reader.result)
                : reader.result,
            ]);
          });
        reader.onloadend = () => {
          resolve(log);
        };
        Reflect.apply(
          reader[method],
          reader,
          label == null ? [blob] : [blob, label],
        );
        log.unshift([reader.readyState, reader.result]);
      });
    const readText = (reader: FileReader, source: unknown): void => {
      Reflect.apply(FileReader.prototype.readAsText, reader, [source]);
    };
    const blob = new Blob(["héllo"], { type: "Text/Plain;charset=utf-8" });
    await t("shape", () => [
      FileReader.length,
      FileReader.EMPTY,
      FileReader.LOADING,
      FileReader.DONE,
      FileReader.prototype.DONE,
      Object.getOwnPropertyNames(FileReader.prototype).toSorted().join(","),
      Object.getPrototypeOf(FileReader.prototype) === EventTarget.prototype,
      String(new FileReader()),
      new FileReader().result,
      new FileReader().error,
      typeof Reflect.get(globalThis, "FileReaderSync"),
    ]);
    await t("arrayBuffer", async () => read("readAsArrayBuffer", blob));
    await t("text", async () => read("readAsText", blob));
    await t("labels", async () => [
      await read("readAsText", blob, "latin1"),
      await read(
        "readAsText",
        new Blob([new Uint8Array([0xe9])], {
          type: "text/plain;charset=windows-1252",
        }),
        "nope",
      ),
      await read(
        "readAsText",
        new Blob([new Uint8Array([0xfe, 0xff, 0, 0x41])]),
      ),
      await read("readAsText", new Blob([new Uint8Array([0xff, 0x41])])),
    ]);
    await t("binary", async () => read("readAsBinaryString", blob));
    await t("dataURL", async () => [
      await read("readAsDataURL", blob),
      await read("readAsDataURL", new Blob([])),
      await read("readAsDataURL", new Blob(["ab"])),
      await read(
        "readAsDataURL",
        new File(["ab"], "f.txt", { type: "image/png" }),
      ),
    ]);
    await t("empty", async () => read("readAsText", new Blob([])));
    await t("arguments", () => {
      const reader = new FileReader();
      const messages: Array<string> = [];
      for (const run of [
        () => {
          readText(reader, "x");
        },
        () => {
          Reflect.apply(reader.readAsArrayBuffer, reader, []);
        },
        () => {
          readText(reader, blob);
          readText(reader, blob);
        },
        () => {
          Reflect.apply(FileReader, undefined, []);
        },
      ])
        try {
          run();
        } catch (error) {
          messages.push(
            `${(error as Error).name}: ${(error as Error).message}`,
          );
        }
      return messages;
    });
    await t(
      "abort",
      async () =>
        new Promise((resolve) => {
          const reader = new FileReader();
          const log: Array<unknown> = [];
          for (const type of TYPES)
            reader.addEventListener(type, () =>
              log.push([type, reader.readyState]),
            );
          readText(reader, blob);
          reader.abort();
          log.push(["after", reader.readyState, reader.result]);
          const idle = new FileReader();
          idle.abort();
          log.push(["idle", idle.readyState]);
          const early = new FileReader();
          early.onloadstart = () => {
            early.abort();
            log.push(["early", early.readyState]);
          };
          readText(early, blob);
          const later = new FileReader();
          later.onloadend = () => {
            setTimeout(() => {
              resolve(log);
            }, 0);
          };
          readText(later, blob);
        }),
    );
    await t(
      "reuse",
      async () =>
        new Promise((resolve) => {
          const reader = new FileReader();
          const log: Array<unknown> = [];
          reader.onload = () => {
            log.push(["load", reader.result]);
            if (log.length === 1) readText(reader, new Blob(["second"]));
          };
          reader.onloadend = () => {
            log.push(["loadend", reader.result]);
            if (reader.result === "second") resolve(log);
          };
          readText(reader, blob);
        }),
    );
    await t(
      "order",
      async () =>
        new Promise((resolve) => {
          const log: Array<string> = [];
          const reader = new FileReader();
          const settle = (entry: string): void => {
            log.push(entry);
            if (log.includes("load") && log.includes("timeout")) resolve(log);
          };
          reader.onload = () => {
            settle("load");
          };
          readText(reader, blob);
          queueMicrotask(() => log.push("microtask"));
          setTimeout(() => {
            settle("timeout");
          }, 0);
        }),
    );
    return out;
  },
  async inlineScripts() {
    const out: Array<unknown> = [];
    const t = async (label: string, run: () => unknown): Promise<void> => {
      try {
        out.push([label, await run()]);
      } catch (error) {
        out.push([
          label,
          `${(error as Error).name}: ${(error as Error).message}`,
        ]);
      }
    };
    const log: Array<unknown> = [];
    Reflect.set(globalThis, "__probeLog", log);
    const added: Array<Node> = [];
    const add = (...nodes: Array<Node>): void => {
      for (const node of nodes) {
        added.push(
          ...(node instanceof DocumentFragment ? node.childNodes : [node]),
        );
        document.body.append(node);
      }
    };
    const make = (
      code: string,
      attributes: Record<string, string> = {},
    ): HTMLScriptElement => {
      const script = document.createElement("script");
      for (const [name, value] of Object.entries(attributes))
        script.setAttribute(name, value);
      script.textContent = code;
      return script;
    };
    const reset = (): string => {
      const result = log.join(",");
      log.length = 0;
      return result;
    };
    await t("append", () => {
      add(
        make("__probeLog.push('ran', document.currentScript.id)", {
          id: "probe-a",
        }),
      );
      log.push("after");
      return reset();
    });
    await t("emptyThenText", () => {
      const script = document.createElement("script");
      add(script);
      log.push("inserted");
      script.append("__probeLog.push('text')");
      script.append("__probeLog.push('again')");
      return reset();
    });
    await t("textProperty", () => {
      const script = document.createElement("script");
      add(script);
      script.text = "__probeLog.push('text')";
      return reset();
    });
    await t("parsed", () => {
      const holder = document.createElement("div");
      holder.innerHTML = "<script>__probeLog.push('inner')<\/script>";
      add(holder);
      holder.insertAdjacentHTML(
        "beforeend",
        "<script>__probeLog.push('adjacent')<\/script>",
      );
      const parsed = new DOMParser().parseFromString(
        "<script>__probeLog.push('parsed')<\/script>",
        "text/html",
      );
      const script = parsed.querySelector("script");
      if (script != null) add(document.importNode(script, true), script);
      return reset() || "none";
    });
    await t("contextual", () => {
      const range = document.createRange();
      range.selectNodeContents(document.body);
      const fragment = range.createContextualFragment(
        "<script>__probeLog.push('contextual')<\/script>",
      );
      log.push("made", (fragment.firstChild as HTMLScriptElement).async);
      add(fragment);
      return reset();
    });
    await t("order", () => {
      const fragment = document.createDocumentFragment();
      fragment.append(
        make(
          "__probeLog.push('one', document.getElementById('probe-two') != null)",
        ),
        make("__probeLog.push('two')", { id: "probe-two" }),
      );
      const holder = document.createElement("div");
      holder.append(make("__probeLog.push('nested')"));
      add(fragment, holder);
      return reset();
    });
    await t("clones", () => {
      const ran = make("__probeLog.push('ran')");
      add(ran);
      add(ran.cloneNode(true));
      add(make("__probeLog.push('fresh')").cloneNode(true));
      ran.remove();
      add(ran);
      ran.textContent = "__probeLog.push('changed')";
      return reset();
    });
    await t("types", () => {
      for (const type of [
        "text/plain",
        "TEXT/JAVASCRIPT",
        " text/javascript ",
        "application/x-javascript",
        "",
        "javascript1.5",
      ])
        add(make(`__probeLog.push(${JSON.stringify(type)})`, { type }));
      add(make("__probeLog.push('vbscript')", { language: "vbscript" }));
      add(make("__probeLog.push('nomodule')", { nomodule: "" }));
      return reset();
    });
    await t("errors", () => {
      const messages: Array<string> = [];
      const listener = (event: ErrorEvent): void => {
        messages.push(event.message);
        event.preventDefault();
      };
      globalThis.addEventListener("error", listener);
      add(make("throw new Error('boom')"));
      add(make("syntax error here"));
      globalThis.removeEventListener("error", listener);
      return [messages.length, messages[0]].join(",");
    });
    await t("events", () => {
      const script = make("__probeLog.push('ran')");
      script.addEventListener("load", () => log.push("load"));
      script.addEventListener("error", () => log.push("error"));
      add(script);
      return reset();
    });
    await t("otherDocuments", () => {
      const other = document.implementation.createHTMLDocument("x");
      const own = other.createElement("script");
      own.textContent = "__probeLog.push('own')";
      other.body.append(own);
      add(own);
      const moved = make("__probeLog.push('moved')");
      other.body.append(moved);
      add(moved);
      return reset() || "none";
    });
    await t("shadowAndTemplate", () => {
      const host = document.createElement("div");
      add(host);
      host
        .attachShadow({ mode: "open" })
        .append(make("__probeLog.push('shadow', document.currentScript)"));
      const template = document.createElement("template");
      template.content.append(make("__probeLog.push('template')"));
      add(template);
      log.push("between");
      add(template.content.cloneNode(true));
      return reset();
    });
    await t("scope", () => {
      add(
        make(
          "__probeLog.push(this === window, (function () { return this === window; })())",
        ),
      );
      return reset();
    });
    await t("lexicalScope", () => {
      const messages: Array<string> = [];
      const listener = (event: ErrorEvent): void => {
        messages.push(event.message);
        event.preventDefault();
      };
      globalThis.addEventListener("error", listener);
      add(
        make(
          "\nlet probeLet = 1; const probeConst = 2; class ProbeClass {}\nfunction probeRead() { return probeLet; }\nfunction probeLater() { return probeTdz; }",
        ),
        make("let probeInline = 3"),
        make(
          "__probeLog.push(typeof probeLet, typeof probeConst, typeof ProbeClass, probeLet + probeConst + probeInline, (probeLet = 5, probeRead()), Object.keys(window).includes('probeLet'))",
        ),
        make("__probeLog.push('ran'); let probeLet = 2;"),
        make("var probeConst;"),
        make("probeConst = 3;"),
        make("\nlet probeEarly = probeLater();\nlet probeTdz = 1;"),
        make("var probeVar = 1;"),
        make("let probeVar = 2;"),
      );
      globalThis.removeEventListener("error", listener);
      return [reset(), ...messages].join("|");
    });
    await t("moduleScripts", async () => {
      const messages: Array<string> = [];
      const listener = (event: ErrorEvent): void => {
        messages.push(`${event.message}@${event.lineno}:${event.colno}`);
        event.preventDefault();
      };
      globalThis.addEventListener("error", listener);
      const data = (code: string): string =>
        `data:text/javascript,${encodeURIComponent(code)}`;
      const settle = async (): Promise<void> =>
        new Promise((resolve) => setTimeout(resolve, 100));
      const lib = data(
        "export let count = 0; export function inc() { count++ } export default 'd'; export * as self from 'probe-lib';",
      );
      add(
        make(JSON.stringify({ imports: { "probe-lib": lib } }), {
          type: "importmap",
        }),
        make(
          "import d, { count, inc } from 'probe-lib'; import * as ns from 'probe-lib'; __probeLog.push(typeof this, document.currentScript, d, count); inc(); __probeLog.push(count, Object.keys(ns).join('+'), Object.prototype.toString.call(ns), import.meta.url === document.URL); var probeModuleVar = 1;",
          { type: "module" },
        ),
      );
      log.push("sync");
      await settle();
      const first = reset();
      const src = URL.createObjectURL(
        new Blob(["__probeLog.push('src', await Promise.resolve(1))"], {
          type: "text/javascript",
        }),
      );
      const loaded = make("", { type: "module", src });
      loaded.addEventListener("load", () => log.push("load"));
      const failed = make("", { type: "module", src: "data:text/plain,x" });
      failed.addEventListener("error", () => log.push("error"));
      add(
        loaded,
        failed,
        make(
          "import('probe-lib').then((m) => __probeLog.push('dynamic', m.count))",
        ),
        make("import { nope } from 'probe-lib';", { type: "module" }),
        make("\nthrow new Error('probe module')", { type: "module" }),
        make(`import ${JSON.stringify(data("import './x.js'"))}`, {
          type: "module",
        }),
        make("import d, { inc } from 'probe-lib'; inc(d); d.missing.call()", {
          type: "module",
        }),
      );
      await settle();
      globalThis.removeEventListener("error", listener);
      return [
        first,
        typeof Reflect.get(globalThis, "probeModuleVar"),
        reset().split(",").toSorted().join(","),
        ...messages
          .map((message) => message.replace(/'data:[^']*'/, "URL"))
          .toSorted(),
      ].join("|");
    });
    await t("moduleCycle", async () => {
      const data = (code: string): string =>
        `data:text/javascript,${encodeURIComponent(code)}`;
      const first = data(
        "import { fromSecond } from 'probe-cycle-b'; export function hoisted() { return 'hoisted' } export const viaSecond = fromSecond; __probeLog.push('a', fromSecond);",
      );
      const second = data(
        "import { hoisted } from 'probe-cycle-a'; __probeLog.push('b', hoisted()); export const fromSecond = 'b';",
      );
      add(
        make(
          JSON.stringify({
            imports: { "probe-cycle-a": first, "probe-cycle-b": second },
          }),
          { type: "importmap" },
        ),
        make(
          "import { viaSecond, hoisted } from 'probe-cycle-a'; __probeLog.push('main', viaSecond, hoisted())",
          { type: "module" },
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 100));
      return reset();
    });
    await t("syntaxErrors", async () => {
      const messages: Array<string> = [];
      const listener = (event: ErrorEvent): void => {
        messages.push(
          `${event.message}@${event.lineno}:${event.colno}:${event.filename === document.URL || !event.message.includes("Failed to")}:${event.error instanceof SyntaxError}`,
        );
        event.preventDefault();
      };
      globalThis.addEventListener("error", listener);
      const fresh = (): HTMLScriptElement => {
        const script = make("");
        add(script);
        return script;
      };
      const box = document.createElement("div");
      add(box);
      box.appendChild(make("let probeOk = 1;\n\n  a b"));
      fresh().text = "foo(1, 2";
      fresh().textContent = "const probeMissing;";
      fresh().insertAdjacentText("afterbegin", "x = {a: 1,, b}");
      box.replaceChildren(make("'use strict'; with (a) {}"));
      add(make("throw new SyntaxError('probe runtime')"));
      add(make("let = ;", { type: "module" }));
      add(make("class A {\n  #x;\n  #x;\n}", { type: "module" }));
      await new Promise((resolve) => setTimeout(resolve, 100));
      globalThis.removeEventListener("error", listener);
      return [reset(), ...messages].join("|");
    });
    await t("customElements", () => {
      customElements.define(
        "probe-script-element",
        class extends HTMLElement {
          connectedCallback(): void {
            log.push("connected");
          }
        },
      );
      const fragment = document.createDocumentFragment();
      fragment.append(
        document.createElement("probe-script-element"),
        make("__probeLog.push('script')"),
      );
      add(fragment);
      log.push("after");
      return reset();
    });
    await t("mutations", async () => {
      const counts: Array<number> = [];
      const observer = new MutationObserver((records) =>
        counts.push(records.length),
      );
      observer.observe(document.body, { childList: true });
      add(make("document.body.append(document.createElement('i'))"));
      await Promise.resolve();
      observer.disconnect();
      document.body.lastElementChild?.remove();
      return counts.join(",");
    });
    for (const node of added) node.parentNode?.removeChild(node);
    Reflect.deleteProperty(globalThis, "__probeLog");
    return out;
  },
};
