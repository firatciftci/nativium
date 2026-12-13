export const methodProbes: Record<string, () => unknown> = {
  stringConversions() {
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
    const create = (tag: string): HTMLElement => document.createElement(tag);
    const inside = (change: (child: Element) => void): string => {
      const parent = create("div");
      const child = create("b");
      parent.append(child);
      change(child);
      return parent.getHTML();
    };
    const set = (tag: string, name: string, value: unknown): unknown => {
      const element = create(tag);
      Reflect.set(element, name, value);
      return [Reflect.get(element, name), element.outerHTML];
    };
    const character = (change: (text: Text) => void): unknown => {
      const text = document.createTextNode("ab");
      change(text);
      return [text.data, typeof text.data, text.length];
    };
    const cases: Record<string, (value: unknown) => unknown> = {
      createTextNode: (value) =>
        Reflect.get(call(document, "createTextNode", value) as Text, "data"),
      createComment: (value) =>
        Reflect.get(call(document, "createComment", value) as Comment, "data"),
      data: (value) => character((text) => Reflect.set(text, "data", value)),
      nodeValue: (value) =>
        character((text) => Reflect.set(text, "nodeValue", value)),
      textContent: (value) =>
        character((text) => Reflect.set(text, "textContent", value)),
      appendData: (value) =>
        character((text) => call(text, "appendData", value)),
      insertData: (value) =>
        character((text) => call(text, "insertData", 1, value)),
      replaceData: (value) =>
        character((text) => call(text, "replaceData", 0, 1, value)),
      setAttribute: (value) =>
        inside((child) => call(child, "setAttribute", "title", value)),
      setAttributeNS: (value) =>
        inside((child) => call(child, "setAttributeNS", null, "title", value)),
      attributeValue: (value) =>
        inside((child) => {
          child.setAttribute("title", "");
          const attribute = child.getAttributeNode("title");
          if (attribute != null) Reflect.set(attribute, "value", value);
        }),
      attributeNames: (value) => {
        const element = create("b");
        element.setAttribute(String(value), "found");
        return [
          call(element, "getAttribute", value),
          call(element, "hasAttribute", value),
        ];
      },
      append: (value) => inside((child) => call(child, "append", value, "x")),
      prepend: (value) => inside((child) => call(child, "prepend", value, "x")),
      before: (value) => inside((child) => call(child, "before", value)),
      after: (value) => inside((child) => call(child, "after", value)),
      replaceChildren: (value) =>
        inside((child) => call(child, "replaceChildren", value)),
      replaceWith: (value) =>
        inside((child) => call(child, "replaceWith", value)),
      insertAdjacentText: (value) =>
        inside((child) =>
          call(child, "insertAdjacentText", "beforeend", value),
        ),
      insertAdjacentHTML: (value) =>
        inside((child) =>
          call(child, "insertAdjacentHTML", "beforeend", value),
        ),
      classList: (value) =>
        inside((child) => {
          call(child.classList, "add", value, "x");
          call(child.classList, "toggle", "x");
        }),
      classListReads: (value) => {
        const element = create("b");
        element.className = String(value);
        return [
          call(element.classList, "contains", value),
          call(element.classList, "toggle", value),
          element.className,
        ];
      },
      classListValue: (value) =>
        inside((child) => Reflect.set(child.classList, "value", value)),
      dataset: (value) =>
        inside((child) =>
          Reflect.set((child as HTMLElement).dataset, "x", value),
        ),
      styleProperty: (value) =>
        inside((child) =>
          call((child as HTMLElement).style, "setProperty", "order", value),
        ),
      style: (value) =>
        inside((child) =>
          Reflect.set((child as HTMLElement).style, "zIndex", value),
        ),
      cssText: (value) =>
        inside((child) =>
          Reflect.set((child as HTMLElement).style, "cssText", value),
        ),
      title: (value) => set("b", "title", value),
      lang: (value) => set("b", "lang", value),
      hidden: (value) => set("b", "hidden", value),
      tabIndex: (value) => set("b", "tabIndex", value),
      innerHTML: (value) => set("b", "innerHTML", value),
      innerText: (value) => set("b", "innerText", value),
      elementTextContent: (value) => set("b", "textContent", value),
      placeholder: (value) => set("input", "placeholder", value),
      name: (value) => set("input", "name", value),
      maxLength: (value) => set("input", "maxLength", value),
      alt: (value) => set("img", "alt", value),
      colSpan: (value) => set("td", "colSpan", value),
      liValue: (value) => set("li", "value", value),
      progress: (value) => set("progress", "value", value),
      ariaLabel: (value) => set("b", "ariaLabel", value),
      documentTitle: (value) => {
        const { title } = document;
        Reflect.set(document, "title", value);
        const changed = document.title;
        document.title = title;
        return [changed, typeof changed];
      },
      getElementById: (value) => {
        const element = create("b");
        element.id = String(value);
        document.body.append(element);
        const isFound = call(document, "getElementById", value) === element;
        element.remove();
        return isFound;
      },
    };
    const values = [0, 12, true, null, undefined, { toString: () => "o" }];
    return Object.entries(cases).map(([name, run]) => [
      name,
      values.map((value) => {
        try {
          return run(value) ?? null;
        } catch (error) {
          return error instanceof Error ? error.name : "thrown";
        }
      }),
    ]);
  },
  collapsedWhiteSpaceRects() {
    const span =
      (from: number, to: number, child = 0) =>
      (root: HTMLElement): Range => {
        const range = document.createRange();
        const node = root.childNodes.item(child);
        range.setStart(node, from);
        range.setEnd(node, to);
        return range;
      };
    const contents =
      (isInner: boolean) =>
      (root: HTMLElement): Range => {
        const range = document.createRange();
        const node = root.childNodes.item(1);
        range.selectNodeContents(isInner ? (node.firstChild ?? node) : node);
        return range;
      };
    const cases: Array<[string, (root: HTMLElement) => Range]> = [
      ["a <span> </span>b", contents(true)],
      ["a<span>   </span>b", contents(true)],
      ["a  b", span(2, 3)],
      ["a b ", span(3, 4)],
      [" a", span(0, 1)],
      ["<p>a</p> <p>b</p>", contents(false)],
      ["a<br> b", span(0, 1, 2)],
      ["a  b", span(2, 2)],
    ];
    const out: Array<unknown> = [];
    for (const [html, make] of cases) {
      const root = document.createElement("div");
      root.style.width = "200px";
      root.style.lineHeight = "20px";
      root.innerHTML = html;
      document.body.append(root);
      const range = make(root);
      const rects = [...range.getClientRects()];
      const box = range.getBoundingClientRect();
      const top = root.getBoundingClientRect().top;
      out.push([
        rects.map((rect) => [
          rect.width === 0,
          Math.floor((rect.top - top) / 20),
          rect.height > 0,
        ]),
        box.width === 0,
        box.height > 0,
      ]);
      root.remove();
    }
    return out;
  },
  pseudoStylesWithoutBoxes() {
    const sheet = document.createElement("style");
    sheet.textContent =
      ".pz { color: rgb(1, 2, 3); font-size: 20px; } .pz::before { color: rgb(9, 8, 7); margin-left: 3px; width: 10px; padding: 1px 2px; } .pz::after { content: none; padding-top: 2em; } .pz::marker { color: rgb(4, 4, 4); } .pz::first-letter { color: rgb(5, 5, 5); } li.pz::marker { font-size: 10px; }";
    document.head.append(sheet);
    const block = document.createElement("div");
    block.className = "pz";
    block.textContent = "text";
    const list = document.createElement("ul");
    const item = document.createElement("li");
    item.className = "pz";
    list.append(item);
    document.body.append(block, list);
    const names = [
      "color",
      "margin-left",
      "width",
      "padding",
      "padding-top",
      "display",
      "content",
      "font-size",
      "margin-inline-start",
    ];
    const read = (element: Element, pseudo: string): Array<string> => {
      const computed = getComputedStyle(element, pseudo);
      return names.map((name) => computed.getPropertyValue(name));
    };
    const out = [
      read(block, "::before"),
      read(block, ":before"),
      read(block, "::after"),
      read(block, "::marker"),
      read(block, "::first-letter"),
      read(item, "::before"),
      read(list, "::after"),
    ];
    block.remove();
    list.remove();
    sheet.remove();
    return out;
  },
  documentNodeMembers() {
    const documentErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        documentErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const { doctype } = document;
    const html = document.documentElement;
    const names = (): Array<string> =>
      [...document.childNodes].map((node) => node.nodeName);
    const out: Record<string, unknown> = {
      own: [
        "baseURI",
        "childNodes",
        "firstChild",
        "nodeType",
        "parentNode",
        "textContent",
      ].map((name) => Object.hasOwn(Document.prototype, name)),
      document: [
        document.nodeType,
        document.nodeName,
        document.parentNode,
        document.parentElement,
        document.ownerDocument,
        document.isConnected,
        document.textContent,
        document.nodeValue,
        document.firstChild === doctype,
        document.lastChild === html,
        document.hasChildNodes(),
        document.childNodes.length,
        Object.is(document.childNodes, document.childNodes),
        document.getRootNode() === document,
        document.contains(document.body),
        document.contains(document.createElement("p")),
        document.contains(doctype),
        document.baseURI === location.href,
      ],
      doctype: [
        doctype?.name,
        doctype?.publicId,
        doctype?.systemId,
        doctype?.nodeType,
        doctype?.nodeName,
        doctype?.textContent,
        doctype?.parentNode === document,
        doctype?.nextSibling === html,
        html.previousSibling === doctype,
        html.parentNode === document,
        doctype?.isConnected,
        doctype?.getRootNode() === document,
        Object.prototype.toString.call(doctype),
        Object.getOwnPropertyNames(DocumentType.prototype).toSorted(
          (left, right) => left.localeCompare(right),
        ),
      ],
      positions: [
        document.compareDocumentPosition(document.body),
        document.body.compareDocumentPosition(document),
        doctype?.compareDocumentPosition(html),
        html.compareDocumentPosition(doctype!),
        document.head.compareDocumentPosition(document.body),
        document.body.compareDocumentPosition(document.head),
        document.compareDocumentPosition(document),
        document.body.compareDocumentPosition(document.createElement("p")) & ~6,
      ],
      inserts: [
        attempt(() => document.append("x")),
        attempt(() => document.append(document.createElement("p"))),
        attempt(() => document.append("x", document.createComment("c"))),
        attempt(() => document.prepend(document.createDocumentFragment())),
        attempt(() =>
          Reflect.apply(
            Reflect.get(document, "appendChild") as (
              ...args: Array<unknown>
            ) => unknown,
            document,
            [document.createTextNode("x")],
          ),
        ),
        attempt(() => document.append(document.createAttribute("x"))),
        attempt(() =>
          document.append(
            document.implementation.createDocumentType("x", "", ""),
          ),
        ),
        attempt(() =>
          document.prepend(
            document.implementation.createDocumentType("x", "", ""),
          ),
        ),
      ],
    };
    const before = document.createComment("before");
    const after = document.createComment("after");
    document.prepend(before);
    document.append(after);
    out.added = [
      names(),
      before.parentNode === document,
      before.nextSibling === doctype,
      after.previousSibling === html,
      document.lastChild === after,
      after.compareDocumentPosition(html),
    ];
    const replacement = document.createComment("replacement");
    after.replaceWith(replacement);
    before.remove();
    replacement.remove();
    doctype?.after(document.createComment("between"));
    out.edited = names();
    document.childNodes[1]?.remove();
    out.restored = names();
    out.thrown = documentErrors.length;
    return out;
  },
  nodeMethods() {
    const nodeErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        nodeErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const paragraph = document.createElement("p");
    paragraph.append("a", "", "b", document.createElement("i"), "", "c", "d");
    const range = document.createRange();
    range.setStart(paragraph.childNodes[2] as Node, 1);
    range.setEnd(paragraph, 7);
    paragraph.normalize();
    const xml = document.createElementNS("urn:x", "p:thing");
    const child = document.createElementNS("urn:y", "child");
    xml.append(child);
    xml.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:q", "urn:q");
    const other = document.createElement("p");
    other.append("ab", document.createElement("i"), "cd");
    return {
      thrown: nodeErrors.length,
      normalized: [...paragraph.childNodes].map(
        (node) => `${node.nodeName}:${node.nodeValue ?? ""}`,
      ),
      range: [
        range.startContainer === paragraph.firstChild,
        range.startOffset,
        range.endContainer === paragraph,
        range.endOffset,
      ],
      equal: [
        attempt(() =>
          Reflect.apply(
            Reflect.get(Node.prototype, "isEqualNode") as (
              ...args: Array<unknown>
            ) => unknown,
            paragraph,
            [],
          ),
        ),
        paragraph.isEqualNode(null),
        paragraph.isEqualNode(paragraph.cloneNode(true)),
        paragraph.isEqualNode(other),
        document.isEqualNode(document),
        document.doctype?.isEqualNode(
          document.implementation.createDocumentType("html", "", ""),
        ),
        document
          .createElement("a")
          .isEqualNode(
            document.createElementNS("http://www.w3.org/1999/xhtml", "a"),
          ),
        document.createTextNode("x").isEqualNode(document.createComment("x")),
      ],
      names: [xml.prefix, xml.localName, xml.tagName, xml.nodeName],
      lookups: [
        xml.lookupPrefix("urn:x"),
        child.lookupPrefix("urn:q"),
        child.lookupNamespaceURI("q"),
        child.lookupNamespaceURI("p"),
        child.lookupNamespaceURI(null),
        child.lookupNamespaceURI(""),
        child.isDefaultNamespace("urn:y"),
        child.lookupNamespaceURI("xml"),
        child.lookupNamespaceURI("xmlns"),
        document.lookupNamespaceURI(null),
        document.body.lookupNamespaceURI(null),
        document.body.isDefaultNamespace("http://www.w3.org/1999/xhtml"),
        document.body.isDefaultNamespace(""),
        document.doctype?.lookupNamespaceURI(null),
        document.createTextNode("x").lookupNamespaceURI(null),
        document.lookupPrefix("http://www.w3.org/1999/xhtml"),
        attempt(() =>
          Reflect.apply(
            Reflect.get(Node.prototype, "lookupPrefix") as (
              ...args: Array<unknown>
            ) => unknown,
            child,
            [],
          ),
        ),
        attempt(() =>
          Reflect.apply(
            Reflect.get(Node.prototype, "lookupNamespaceURI") as (
              ...args: Array<unknown>
            ) => unknown,
            child,
            [],
          ),
        ),
        attempt(() =>
          Reflect.apply(
            Reflect.get(Node.prototype, "isDefaultNamespace") as (
              ...args: Array<unknown>
            ) => unknown,
            child,
            [],
          ),
        ),
      ],
      serialized: xml.outerHTML,
      baseURI: [paragraph.baseURI, document.createTextNode("").baseURI],
      lengths: [
        Reflect.get(Reflect.get(Node.prototype, "isEqualNode"), "length"),
        Reflect.get(Reflect.get(Node.prototype, "normalize"), "length"),
        Reflect.get(Reflect.get(Node.prototype, "lookupPrefix"), "length"),
      ],
    };
  },
  characterData() {
    const characterErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        characterErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const text = document.createTextNode("hello");
    const range = document.createRange();
    range.setStart(text, 1);
    range.setEnd(text, 5);
    text.replaceData(0, 2, "XYZ");
    const out: Array<unknown> = [text.data, range.startOffset, range.endOffset];
    text.deleteData(1, 100);
    out.push(text.data, range.startOffset, range.endOffset);
    Reflect.apply(
      Reflect.get(text, "insertData") as (...args: Array<unknown>) => unknown,
      text,
      [0, null],
    );
    Reflect.apply(
      Reflect.get(text, "appendData") as (...args: Array<unknown>) => unknown,
      text,
      [undefined],
    );
    out.push(
      text.data,
      text.substringData(0, 4_294_967_296),
      text.substringData(1, -1),
    );
    const failures = [
      () => text.substringData(99, 1),
      () => text.substringData(-1, 2),
      () => text.deleteData(99, 1),
      () => text.insertData(99, "x"),
      () => text.replaceData(99, 1, "x"),
      () =>
        Reflect.apply(
          Reflect.get(CharacterData.prototype, "appendData") as (
            ...args: Array<unknown>
          ) => unknown,
          text,
          [],
        ),
      () =>
        Reflect.apply(
          Reflect.get(CharacterData.prototype, "insertData") as (
            ...args: Array<unknown>
          ) => unknown,
          text,
          [1],
        ),
      () =>
        Reflect.apply(
          Reflect.get(CharacterData.prototype, "deleteData") as (
            ...args: Array<unknown>
          ) => unknown,
          text,
          [1],
        ),
      () =>
        Reflect.apply(
          Reflect.get(CharacterData.prototype, "replaceData") as (
            ...args: Array<unknown>
          ) => unknown,
          text,
          [1, 1],
        ),
      () =>
        Reflect.apply(
          Reflect.get(CharacterData.prototype, "substringData") as (
            ...args: Array<unknown>
          ) => unknown,
          text,
          [1],
        ),
    ].map((run) => attempt(run));
    Reflect.set(text, "data", null);
    const comment = document.createComment("note");
    comment.appendData("!");
    return {
      thrown: characterErrors.length,
      out,
      failures,
      cleared: text.data,
      comment: comment.data,
      lengths: [
        Reflect.get(
          Reflect.get(CharacterData.prototype, "substringData"),
          "length",
        ),
        Reflect.get(
          Reflect.get(CharacterData.prototype, "replaceData"),
          "length",
        ),
      ],
    };
  },
  splitText() {
    const splitErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        splitErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const paragraph = document.createElement("p");
    paragraph.append("hello", "x");
    const text = paragraph.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, 4);
    range.setEnd(paragraph, 1);
    const created = text.splitText(2);
    const loose = document.createTextNode("ab");
    const tail = loose.splitText(1);
    return [
      splitErrors.length,
      text.data,
      created.data,
      paragraph.childNodes.length,
      range.startContainer === created,
      range.startOffset,
      range.endContainer === paragraph,
      range.endOffset,
      created.previousSibling === text,
      text.wholeText,
      created.wholeText,
      tail.data,
      tail.parentNode,
      loose.data,
      attempt(() => text.splitText(10)),
      attempt(() =>
        Reflect.apply(
          Reflect.get(Text.prototype, "splitText") as (
            ...args: Array<unknown>
          ) => unknown,
          text,
          [],
        ),
      ),
    ];
  },
  attributeNodes() {
    const attributeErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        attributeErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const element = document.createElement("div");
    element.setAttributeNS("urn:x", "p:Foo", "1");
    element.setAttributeNS(null, "Bar", "2");
    element.setAttribute("Baz", "3");
    const out: Record<string, unknown> = {
      names: element.getAttributeNames(),
      reads: [
        element.getAttributeNS("urn:x", "Foo"),
        element.getAttributeNS("urn:x", "p:Foo"),
        element.getAttribute("p:Foo"),
        element.getAttribute("p:foo"),
        element.getAttributeNS(null, "Bar"),
        element.getAttribute("bar"),
        element.getAttributeNS("", "baz"),
        element.hasAttributeNS("urn:x", "Foo"),
        element.outerHTML,
      ],
    };
    element.setAttributeNS("urn:x", "q:Foo", "9");
    out.updated = [element.getAttributeNames(), element.getAttribute("p:Foo")];
    element.removeAttributeNS("urn:x", "Foo");
    const node = element.getAttributeNode("BAZ");
    out.node = [
      element.getAttributeNames(),
      node?.name,
      node?.value,
      element.getAttributeNode("nope"),
      element.getAttributeNodeNS(null, "Bar")?.name,
    ];
    const first = document.createAttribute("x");
    first.value = "v";
    const second = document.createAttribute("X");
    second.value = "w";
    const set = [element.setAttributeNode(first)];
    const old = element.setAttributeNode(second);
    out.set = [
      set,
      old === first,
      first.ownerElement,
      first.value,
      element.getAttribute("x"),
      second.ownerElement === element,
      attempt(() => document.createElement("span").setAttributeNode(second)),
      attempt(() => element.removeAttributeNode(first)),
      element.removeAttributeNode(second) === second,
      second.ownerElement,
      element.hasAttribute("x"),
    ];
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.innerHTML = '<use xlink:href="#a" xml:lang="en"/>';
    const use = svg.firstChild as Element;
    const link = use.attributes[0]!;
    out.parsed = [
      link.name,
      link.localName,
      link.prefix,
      link.namespaceURI,
      use.getAttributeNS("http://www.w3.org/1999/xlink", "href"),
      use.getAttribute("xlink:href"),
      use.getAttribute("href"),
    ];
    out.created = [
      ["a b", "a>b", "", "a=b", "A", "1", ":x", "x:"].map((name) =>
        attempt(() => {
          const attribute = document.createAttribute(name);
          return [attribute.name, attribute.localName, attribute.prefix];
        }),
      ),
      (
        [
          ["urn:x", "a:b"],
          [null, "a:b"],
          ["urn:x", "xml:b"],
          ["http://www.w3.org/XML/1998/namespace", "xml:b"],
          ["urn:x", "xmlns"],
          ["http://www.w3.org/2000/xmlns/", "xmlns"],
          ["http://www.w3.org/2000/xmlns/", "x:y"],
          ["urn:x", ":b"],
          ["urn:x", "a:"],
          ["urn:x", ""],
          ["urn:x", "a b"],
          ["urn:x", "a:b:c"],
          ["", "B"],
        ] as Array<[string | null, string]>
      ).map(([namespace, name]) =>
        attempt(() => {
          const attribute = document.createAttributeNS(namespace, name);
          return [
            attribute.name,
            attribute.localName,
            attribute.prefix,
            attribute.namespaceURI,
          ];
        }),
      ),
      [
        () => element.setAttributeNS("urn:x", "a b", "1"),
        () => element.setAttributeNS(null, "a:b", "1"),
        () => element.setAttributeNS("urn:x", "xmlns:x", "1"),
        () => element.setAttributeNS("urn:x", "", "1"),
        () =>
          Reflect.apply(
            Reflect.get(Element.prototype, "setAttributeNS") as (
              ...args: Array<unknown>
            ) => unknown,
            element,
            [],
          ),
        () =>
          Reflect.apply(
            Reflect.get(Element.prototype, "removeAttributeNS") as (
              ...args: Array<unknown>
            ) => unknown,
            element,
            ["x"],
          ),
        () =>
          Reflect.apply(
            Reflect.get(Element.prototype, "getAttributeNodeNS") as (
              ...args: Array<unknown>
            ) => unknown,
            element,
            [],
          ),
        () =>
          Reflect.apply(
            Reflect.get(Element.prototype, "setAttributeNode") as (
              ...args: Array<unknown>
            ) => unknown,
            element,
            [{}],
          ),
      ].map((run) => attempt(run)),
    ];
    const copy = document.createAttributeNS("urn:x", "p:q");
    copy.value = "v";
    const clone = copy.cloneNode() as Attr;
    element.setAttribute("y", "1");
    const live = element.getAttributeNode("y")!;
    out.attr = [
      clone.name,
      clone.namespaceURI,
      clone.prefix,
      clone.value,
      copy.isEqualNode(clone),
      Object.getPrototypeOf(Attr.prototype) === Node.prototype,
      Object.getOwnPropertyNames(Attr.prototype).toSorted((left, right) =>
        left.localeCompare(right),
      ),
      live.nodeType,
      live.nodeName,
      live.nodeValue,
      live.textContent,
      live.childNodes.length,
      live.parentNode,
      live.isConnected,
      live.getRootNode() === live,
      live.ownerDocument === document,
      live.compareDocumentPosition(element),
      element.compareDocumentPosition(live),
      element.getAttributeNode("y") === live,
      attempt(() =>
        Reflect.apply(
          Reflect.get(live, "appendChild") as (
            ...args: Array<unknown>
          ) => unknown,
          live,
          [document.createTextNode("x")],
        ),
      ),
      Object.prototype.toString.call(live),
    ];
    live.textContent = "changed";
    out.written = element.getAttribute("y");
    out.thrown = attributeErrors.length;
    return out;
  },

  secondaryDocuments() {
    const secondaryErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        secondaryErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const kind = (value: unknown): unknown =>
      value != null && typeof value === "object"
        ? Object.prototype.toString.call(value)
        : value;
    const { implementation } = document;
    const html = implementation.createHTMLDocument("Title");
    const xml = implementation.createDocument("urn:x", "p:root", null);
    const doctype = implementation.createDocumentType(
      "svg:svg",
      "-//W3C",
      "http://x",
    );
    const keys = [
      "visibilityState",
      "hidden",
      "readyState",
      "contentType",
      "characterSet",
      "URL",
      "documentURI",
      "cookie",
      "activeElement",
      "scrollingElement",
      "defaultView",
      "location",
      "title",
      "doctype",
      "rootElement",
      "xmlVersion",
      "xmlEncoding",
      "pictureInPictureEnabled",
      "customElementRegistry",
    ] as const;
    const read = (target: Document): Array<unknown> =>
      keys.map((key) => attempt(() => kind(Reflect.get(target, key))));
    html.body.innerHTML = '<p id="a" class="c" name="n">x</p><img name="i">';
    const lookup = (method: string, value: string): unknown =>
      Reflect.apply(
        Reflect.get(html, method) as (argument: string) => unknown,
        html,
        [value],
      );
    const moved = html.createElement("span");
    html.body.append(moved);
    document.body.append(moved);
    const out = {
      html: read(html),
      xml: read(xml),
      implementation: [
        kind(implementation),
        implementation === document.implementation,
        implementation.hasFeature(),
        Object.getOwnPropertyNames(DOMImplementation.prototype).toSorted(
          (left, right) => left.localeCompare(right),
        ),
        [doctype.name, doctype.publicId, doctype.systemId, doctype.parentNode],
        doctype.ownerDocument === document,
      ],
      structure: [
        html.documentElement.outerHTML,
        html.childNodes.length,
        html.doctype?.name,
        html.body.ownerDocument === html,
        html.head.parentNode === html.documentElement,
        html.documentElement.parentNode === html,
        html.body.isConnected,
        html.body.getRootNode() === html,
        html.createElement("div").ownerDocument === html,
        (lookup("getElementById", "a") as Element | null)?.tagName,
        html.querySelector("p")?.className,
        html.querySelectorAll("*").length,
        (lookup("getElementsByTagName", "*") as HTMLCollection).length,
        (lookup("getElementsByClassName", "c") as HTMLCollection).length,
        (lookup("getElementsByName", "n") as NodeList).length,
        moved.ownerDocument === document,
        html.body.contains(moved),
      ],
      xmlStructure: [
        xml.documentElement.outerHTML,
        xml.childNodes.length,
        xml.createElement("Foo").tagName,
        xml.createElement("Foo").namespaceURI,
        xml.createAttribute("AbC").name,
        xml.head,
        xml.body,
        kind(xml),
        kind(html),
        attempt(() => xml.createCDATASection("a]]>b")),
        attempt(() => {
          const section = xml.createCDATASection("cd");
          const element = xml.createElement("e");
          element.append(section);
          return [
            section.nodeName,
            section.nodeType,
            element.getHTML(),
            element.textContent,
            Object.getPrototypeOf(CDATASection.prototype) === Text.prototype,
            kind(section),
          ];
        }),
      ],
      titles: [
        attempt(() => {
          html.title = "Renamed";
          return [html.title, html.head.getHTML()];
        }),
        attempt(() => {
          const bare = implementation.createHTMLDocument();
          bare.head.remove();
          bare.title = "Z";
          return [bare.title, bare.documentElement.outerHTML];
        }),
      ],
      errors: [
        attempt(() => implementation.createDocumentType("a>", "", "")),
        attempt(() => implementation.createDocument("urn:x", "a b")),
        attempt(() =>
          Reflect.apply(
            Reflect.get(implementation, "createDocument") as (
              ...args: Array<unknown>
            ) => unknown,
            implementation,
            ["urn:x", "a", 5],
          ),
        ),
        attempt(() =>
          Reflect.apply(
            Reflect.get(implementation, "createDocument") as (
              ...args: Array<unknown>
            ) => unknown,
            implementation,
            ["urn:x"],
          ),
        ),
      ],
      writes: [
        attempt(() => xml.open()),
        attempt(() => {
          xml.write("a");
          return null;
        }),
        attempt(() => {
          const written = implementation.createHTMLDocument("t");
          const isOpened = written.open() === written;
          const empty = [written.childNodes.length, written.documentElement];
          written.write("<p>a");
          const first = written.documentElement.outerHTML;
          written.write("b</p><i>");
          written.writeln("c");
          written.close();
          const closed = written.documentElement.outerHTML;
          written.write("<!doctype html><b>z");
          return [
            isOpened,
            empty,
            first,
            closed,
            written.documentElement.outerHTML,
            written.doctype?.name,
          ];
        }),
      ],
      thrown: secondaryErrors.length,
    };
    moved.remove();
    return out;
  },
  xpath() {
    const xpathErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        xpathErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const host = document.createElement("div");
    host.innerHTML =
      '<div id="a"><p>one</p><p>two</p><svg><circle r="1"></circle></svg></div>';
    document.body.append(host);
    const iterate = (result: XPathResult): Array<string> => {
      const names: Array<string> = [];
      for (
        let node = result.iterateNext();
        node != null;
        node = result.iterateNext()
      )
        names.push(node.nodeName);
      return names;
    };
    const snapshot = document.evaluate(
      "//p",
      document,
      null,
      XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
      null,
    );
    const describe = (expression: string): unknown =>
      attempt(() => {
        const result = document.evaluate(expression, document);
        switch (result.resultType) {
          case 1: {
            return [1, result.numberValue];
          }
          case 2: {
            return [2, result.stringValue];
          }
          case 3: {
            return [3, result.booleanValue];
          }
          default: {
            return [result.resultType, iterate(result)];
          }
        }
      });
    const live = document.evaluate("//p", document, null, 4, null);
    host.append("z");
    const out = {
      snapshot: [
        snapshot.resultType,
        snapshot.snapshotLength,
        snapshot.snapshotItem(1)?.textContent,
        snapshot.snapshotItem(5),
        snapshot.invalidIteratorState,
        attempt(() => snapshot.iterateNext()),
        attempt(() => snapshot.numberValue),
        attempt(() => snapshot.stringValue),
        attempt(() => snapshot.booleanValue),
        attempt(() => snapshot.singleNodeValue),
      ],
      values: [
        "count(//p)",
        "string(//p)",
        "1=1",
        "//p",
        "//P",
        "//circle",
        "//svg:circle",
        "//div[@id='a']/@id",
        "name(//div[@id='a'])",
      ].map((expression) => describe(expression)),
      errors: [
        attempt(() => document.evaluate("//[", document)),
        attempt(() => document.createExpression("//[")),
        attempt(() => document.evaluate("//x:p", document)),
        attempt(() => document.evaluate("1", document, null, 7, null)),
        attempt(() =>
          Reflect.apply(
            Reflect.get(document, "evaluate") as (
              ...args: Array<unknown>
            ) => unknown,
            document,
            ["//p", {}],
          ),
        ),
        attempt(() =>
          Reflect.apply(
            Reflect.get(document, "evaluate") as (
              ...args: Array<unknown>
            ) => unknown,
            document,
            ["//p"],
          ),
        ),
        attempt(() => live.iterateNext()),
        live.invalidIteratorState,
        attempt(() => new XPathEvaluator().evaluate("1", document).numberValue),
        attempt(() => Reflect.construct(XPathResult, [])),
      ],
      first: attempt(
        () =>
          document.evaluate("//p", document, null, 9, null).singleNodeValue
            ?.textContent,
      ),
      resolver: [
        document.createNSResolver(document.body) === document.body,
        document.evaluate("count(//p)", host, () => null).numberValue,
        document
          .createExpression("count(.//p)")
          .evaluate(host, XPathResult.NUMBER_TYPE).numberValue,
      ],
      shapes: [
        Object.getOwnPropertyNames(XPathResult.prototype).toSorted(
          (left, right) => left.localeCompare(right),
        ),
        Object.getOwnPropertyNames(XPathExpression.prototype),
        Reflect.get(Reflect.get(document, "evaluate"), "length"),
      ],
      thrown: xpathErrors.length,
    };
    host.remove();
    return out;
  },
  documentMisc() {
    const miscErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        miscErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const kind = (value: unknown): unknown =>
      value != null && typeof value === "object"
        ? Object.prototype.toString.call(value)
        : value;
    const policy = Reflect.get(document, "featurePolicy") as {
      features: () => Array<string>;
      allowedFeatures: () => Array<string>;
      allowsFeature: (feature: string, origin?: string) => boolean;
      getAllowlistForFeature: (feature: string) => Array<string>;
    };
    const instruction = document.createProcessingInstruction(
      "xml-stylesheet",
      "c='1' a='2' b='3'",
    );
    const broken = document.createProcessingInstruction("x", "one two");
    const holder = document.createElement("div");
    holder.append(instruction, "x");
    const commands = [
      "bold",
      "copy",
      "paste",
      "selectAll",
      "insertText",
      "defaultParagraphSeparator",
      "BOLD",
      "foo",
    ];
    return {
      values: [
        document.characterSet,
        document.charset,
        document.inputEncoding,
        /^\d\d\/\d\d\/\d{4} \d\d:\d\d:\d\d$/.test(document.lastModified),
        Reflect.get(document, "xmlEncoding"),
        Reflect.get(document, "xmlVersion"),
        document.rootElement,
        Reflect.get(document, "wasDiscarded"),
        Reflect.get(document, "prerendering"),
        document.activeViewTransition,
        document.customElementRegistry === customElements,
        kind(document.fragmentDirective),
        document.pointerLockElement,
        document.pictureInPictureElement,
        document.pictureInPictureEnabled,
        Reflect.get(document, "webkitHidden"),
        Reflect.get(document, "webkitVisibilityState"),
        Reflect.get(document, "webkitIsFullScreen"),
        Reflect.get(document, "webkitCurrentFullScreenElement"),
        Reflect.get(document, "webkitFullscreenElement"),
        Reflect.get(document, "webkitFullscreenEnabled"),
        document.captureEvents(),
        document.releaseEvents(),
        document.clear(),
        document.exitPointerLock(),
        Reflect.apply(
          Reflect.get(document, "ariaNotify") as (
            ...args: Array<unknown>
          ) => unknown,
          document,
          ["hello"],
        ),
        Reflect.apply(
          Reflect.get(document, "webkitExitFullscreen") as (
            ...args: Array<unknown>
          ) => unknown,
          document,
          [],
        ),
        Reflect.apply(
          Reflect.get(document, "webkitCancelFullScreen") as (
            ...args: Array<unknown>
          ) => unknown,
          document,
          [],
        ),
      ],
      policy: [
        kind(policy),
        policy.features().length,
        policy.allowedFeatures().length,
        policy.allowsFeature("camera"),
        policy.allowsFeature("unload"),
        policy.allowsFeature("bogus"),
        policy.allowsFeature("camera", "http://app.test"),
        policy.allowsFeature("camera", "http://other.test"),
        policy.getAllowlistForFeature("camera"),
        policy.getAllowlistForFeature("gamepad"),
        policy.getAllowlistForFeature("unload"),
        attempt(() =>
          Reflect.apply(
            Reflect.get(policy, "allowsFeature") as (
              ...args: Array<unknown>
            ) => unknown,
            policy,
            [],
          ),
        ),
      ],
      commands: commands.map((command) => [
        document.queryCommandSupported(command),
        document.queryCommandEnabled(command),
        document.queryCommandState(command),
        document.queryCommandIndeterm(command),
        document.queryCommandValue(command),
      ]),
      instruction: [
        holder.getHTML(),
        holder.textContent,
        Reflect.apply(
          Reflect.get(instruction, "getAttribute") as (
            ...args: Array<unknown>
          ) => unknown,
          instruction,
          ["a"],
        ),
        Reflect.apply(
          Reflect.get(instruction, "getAttributeNames") as (
            ...args: Array<unknown>
          ) => unknown,
          instruction,
          [],
        ),
        Reflect.apply(
          Reflect.get(instruction, "hasAttribute") as (
            ...args: Array<unknown>
          ) => unknown,
          instruction,
          ["b"],
        ),
        Reflect.apply(
          Reflect.get(instruction, "hasAttributes") as (
            ...args: Array<unknown>
          ) => unknown,
          instruction,
          [],
        ),
        instruction.sheet,
        attempt(() => {
          Reflect.apply(
            Reflect.get(instruction, "setAttribute") as (
              ...args: Array<unknown>
            ) => unknown,
            instruction,
            ["a", 'x"y<&'],
          );
          return instruction.data;
        }),
        attempt(() => {
          Reflect.apply(
            Reflect.get(instruction, "removeAttribute") as (
              ...args: Array<unknown>
            ) => unknown,
            instruction,
            ["c"],
          );
          return instruction.data;
        }),
        attempt(() => {
          Reflect.apply(
            Reflect.get(instruction, "toggleAttribute") as (
              ...args: Array<unknown>
            ) => unknown,
            instruction,
            ["b"],
          );
          return instruction.data;
        }),
        Reflect.apply(
          Reflect.get(broken, "getAttributeNames") as () => unknown,
          broken,
          [],
        ),
        attempt(() => document.createProcessingInstruction("1x", "d")),
        attempt(() => document.createProcessingInstruction("x", "a?>b")),
        attempt(() => document.createCDATASection("x")),
      ],
      tagNames: [
        document.getElementsByTagNameNS("http://www.w3.org/1999/xhtml", "body")
          .length,
        document.getElementsByTagNameNS("*", "html").length,
        document.getElementsByTagNameNS(null, "body").length,
        document.getElementsByTagNameNS("http://www.w3.org/1999/xhtml", "BODY")
          .length,
        document.documentElement.getElementsByTagNameNS("*", "html").length,
        Object.is(
          document.getElementsByTagNameNS("*", "body"),
          document.getElementsByTagNameNS("*", "body"),
        ),
      ],
      points: [
        document.elementsFromPoint(-1, -1),
        attempt(() =>
          Reflect.apply(
            Reflect.get(document, "elementsFromPoint") as (
              ...args: Array<unknown>
            ) => unknown,
            document,
            [1],
          ),
        ),
      ],
      thrown: miscErrors.length,
    };
  },
  async documentPromises() {
    const settle = async (run: () => Promise<unknown>): Promise<unknown> => {
      try {
        return (await run()) ?? "resolved";
      } catch (error) {
        return `${(error as Error).name}: ${(error as Error).message}`;
      }
    };
    const secondary = document.implementation.createHTMLDocument("");
    const skipped = document.startViewTransition();
    skipped.skipTransition();
    const failed = document.startViewTransition({
      update: () => {
        throw new Error("boom");
      },
      types: ["a"],
    });
    const types = [...failed.types];
    const isRoot =
      Reflect.get(failed, "transitionRoot") === document.documentElement;
    const isActive = document.activeViewTransition === failed;
    return [
      await settle(async () => document.hasStorageAccess()),
      await settle(async () =>
        Reflect.apply(
          Reflect.get(document, "hasUnpartitionedCookieAccess") as (
            ...args: Array<unknown>
          ) => unknown,
          document,
          [],
        ),
      ),
      await settle(async () => document.requestStorageAccess()),
      await settle(async () => document.exitPictureInPicture()),
      await settle(async () => secondary.hasStorageAccess()),
      await settle(async () => skipped.updateCallbackDone),
      await settle(async () => skipped.ready),
      await settle(async () => skipped.finished),
      await settle(async () => failed.updateCallbackDone),
      await settle(async () => failed.ready),
      await settle(async () => failed.finished),
      types,
      isRoot,
      isActive,
      document.activeViewTransition,
      Object.getOwnPropertyNames(ViewTransition.prototype).toSorted(
        (left, right) => left.localeCompare(right),
      ),
    ];
  },

  tables() {
    const tableErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        tableErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const table = document.createElement("table");
    table.innerHTML =
      "<caption>c</caption><thead><tr><th>h</th></tr></thead><tbody><tr><td>a</td><td>b</td></tr></tbody><tfoot><tr><td>f</td></tr></tfoot>";
    const rows = [...table.rows];
    const inserted = document.createElement("table");
    const first = inserted.insertRow();
    const cell = first.insertCell();
    cell.textContent = "x";
    first.insertCell(0).textContent = "y";
    const created = document.createElement("table");
    const implicit = document.createElement("table");
    implicit.innerHTML = "<tr><td>1</td></tr>";
    const empty = document.createElement("table");
    const section = document.createElement("tbody");
    const ordered = document.createElement("table");
    ordered.append(
      document.createElement("tfoot"),
      document.createElement("tr"),
      document.createElement("thead"),
    );
    ordered.tFoot?.append(document.createElement("tr"));
    ordered.tHead?.append(document.createElement("tr"));
    const bodies = document.createElement("table");
    bodies.innerHTML = "<tbody></tbody><tbody></tbody>";
    const placed = document.createElement("table");
    placed.innerHTML =
      "<colgroup></colgroup><caption></caption><tbody><tr></tr></tbody>";
    placed.createTHead();
    placed.createTFoot();
    const caption = document.createElement("caption");
    caption.textContent = "z";
    return {
      basic: [
        table.caption?.textContent,
        table.tHead?.tagName,
        table.tFoot?.tagName,
        table.tBodies.length,
        rows.length,
        rows.map((row) => [row.rowIndex, row.sectionRowIndex]),
        rows[1]?.cells.length,
        rows[1]?.cells[1]?.cellIndex,
        Object.is(table.rows, table.rows),
        Object.is(table.tBodies, table.tBodies),
      ],
      insert: [
        inserted.getHTML(),
        first.rowIndex,
        attempt(() => inserted.insertRow(5)),
        attempt(() => inserted.insertRow(-2)),
        attempt(() => first.insertCell(9)),
        attempt(() => {
          first.deleteCell(9);
        }),
        attempt(() => {
          first.deleteCell(-1);
          return first.getHTML();
        }),
        attempt(() => {
          first.deleteCell(-2);
        }),
        (inserted.insertRow(-1), inserted.getHTML()),
      ],
      create: [
        created.createTHead().tagName,
        created.createTFoot().tagName,
        created.createCaption().tagName,
        created.createTBody().tagName,
        created.getHTML(),
        Object.is(created.createTHead(), created.tHead),
        attempt(() => {
          created.deleteTHead();
          created.deleteTFoot();
          created.deleteCaption();
          return created.getHTML();
        }),
        placed.getHTML(),
        attempt(() => {
          bodies.insertRow();
          bodies.createTBody();
          return bodies.getHTML();
        }),
        attempt(() => {
          bodies.deleteRow(-2);
        }),
      ],
      setters: [
        implicit.getHTML(),
        attempt(() => {
          implicit.caption = document.createElement("div");
        }),
        attempt(() => {
          implicit.caption = caption;
          return implicit.getHTML();
        }),
        attempt(() => {
          implicit.tHead = document.createElement("tbody");
        }),
        attempt(() => {
          implicit.tHead = document.createElement("thead");
          return implicit.getHTML();
        }),
        attempt(() => {
          implicit.tFoot = null;
          implicit.tHead = null;
          implicit.caption = null;
          return implicit.getHTML();
        }),
      ],
      deletes: [
        empty.insertRow().parentElement?.tagName,
        attempt(() => {
          empty.deleteRow(5);
        }),
        attempt(() => {
          empty.deleteRow(-1);
          empty.deleteRow(-1);
          return empty.getHTML();
        }),
        attempt(() => {
          empty.deleteRow(0);
        }),
      ],
      section: [
        section.insertRow().tagName,
        section.insertRow(0).rowIndex,
        section.rows.length,
        attempt(() => section.insertRow(7)),
        attempt(() => {
          section.deleteRow(-1);
          return section.rows.length;
        }),
        attempt(() => {
          section.deleteRow(4);
        }),
        attempt(() => {
          section.deleteRow(-1);
          section.deleteRow(-1);
          return section.rows.length;
        }),
      ],
      order: [...ordered.rows].map((row) => [
        row.parentElement?.tagName,
        row.rowIndex,
        row.sectionRowIndex,
      ]),
      lone: [
        document.createElement("tr").rowIndex,
        document.createElement("tr").sectionRowIndex,
        document.createElement("td").cellIndex,
      ],
      thrown: tableErrors.length,
    };
  },
  htmlMembers() {
    const memberErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        memberErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const read = (target: object, key: string): unknown =>
      Reflect.get(target, key);
    const call = (
      target: object,
      key: string,
      ...args: Array<unknown>
    ): unknown =>
      Reflect.apply(
        Reflect.get(target, key) as (...values: Array<unknown>) => unknown,
        target,
        args,
      );
    const select = document.createElement("select");
    select.innerHTML = "<option>a<option>b<optgroup><option>c</optgroup>";
    const list = document.createElement("datalist");
    list.innerHTML = "<option>a<option>b";
    const map = document.createElement("map");
    map.innerHTML = "<area><div><area></div><a></a>";
    const anchor = document.createElement("a");
    anchor.href = "/x?y#z";
    const button = document.createElement("button");
    const target = document.createElement("div");
    target.id = "member-target";
    const interest = document.createElement("a");
    document.body.append(button, target, interest);
    button.setAttribute("commandfor", "member-target");
    button.setAttribute("interestfor", "member-target");
    interest.setAttribute("interestfor", "member-target");
    const image = new Image();
    const link = document.createElement("link");
    const script = document.createElement("script");
    const marquee = document.createElement("marquee");
    const picker = document.createElement("select");
    const template = document.createElement("template");
    const root = document.createElement("div").attachShadow({ mode: "open" });
    const editable = document.createElement("div");
    const input = document.createElement("input");
    const area = document.createElement("textarea");
    area.value = "hello";
    const object = document.createElement("object");
    const frame = document.createElement("frame");
    const out = {
      lists: [
        [...select.querySelectorAll("option")].map((option) => option.index),
        document.createElement("option").index,
        [...list.querySelectorAll("option")].map((option) => option.index),
        map.areas.length,
        Object.is(map.areas, map.areas),
        Object.prototype.toString.call(map.areas),
        anchor.toString(),
        String(document.createElement("a")),
        document.createElement("area").toString(),
        anchor.toString.length,
      ],
      references: [
        Object.is(read(button, "commandForElement"), target),
        Object.is(read(button, "interestForElement"), target),
        Object.is(read(interest, "interestForElement"), target),
        attempt(() => {
          Reflect.set(button, "commandForElement", null);
          return button.getAttribute("commandfor");
        }),
        attempt(() => {
          Reflect.set(button, "commandForElement", {});
        }),
        attempt(() => {
          Reflect.set(button, "interestForElement", target);
          return [
            button.getAttribute("interestfor"),
            Object.is(read(button, "interestForElement"), target),
          ];
        }),
        attempt(() => {
          button.setAttribute("interestfor", "missing");
          return read(button, "interestForElement");
        }),
      ],
      reflections: [
        image.x,
        image.y,
        image.crossOrigin,
        ((image.crossOrigin = "USE-credentials"), image.crossOrigin),
        ((image.crossOrigin = "bogus"), image.crossOrigin),
        image.getAttribute("crossorigin"),
        ((image.crossOrigin = null), image.getAttribute("crossorigin")),
        image.decode.length,
        Object.prototype.toString.call(link.sizes),
        Object.is(link.sizes, link.sizes),
        (Reflect.set(link, "sizes", "16x16 32x32"), link.sizes.length),
        Object.prototype.toString.call(read(link, "blocking")),
        attempt(() => {
          (read(link, "blocking") as DOMTokenList).add("render");
          return link.getAttribute("blocking");
        }),
        (read(link, "blocking") as DOMTokenList).supports("render"),
        attempt(() => link.sizes.supports("x")),
        link.crossOrigin,
        script.crossOrigin,
        (read(script, "blocking") as DOMTokenList).supports("render"),
        typeof read(document.createElement("style"), "blocking"),
        call(marquee, "start"),
        call(marquee, "stop"),
        attempt(() => {
          picker.disabled = true;
          picker.showPicker();
        }),
        read(template, "shadowRootReferenceTarget"),
        (Reflect.set(template, "shadowRootReferenceTarget", "x"),
        template.getAttribute("shadowrootreferencetarget")),
        read(root, "referenceTarget"),
        (Reflect.set(root, "referenceTarget", "a"),
        read(root, "referenceTarget")),
        (Reflect.set(root, "referenceTarget", null),
        read(root, "referenceTarget")),
      ],
      editing: [
        editable.isContentEditable,
        (editable.setAttribute("contenteditable", "true"),
        editable.isContentEditable),
        read(editable, "editContext"),
        attempt(() => {
          Reflect.set(editable, "editContext", {});
        }),
        attempt(() => {
          Reflect.set(editable, "editContext", null);
          return read(editable, "editContext");
        }),
        Array.isArray(input.webkitEntries),
        Object.is(input.webkitEntries, input.webkitEntries),
        input.webkitEntries.length,
        attempt(() => call(input, "createValueRange")),
        attempt(() => {
          input.type = "email";
          return call(input, "createValueRange", 0, 0);
        }),
        attempt(() => call(area, "createValueRange", 1, 99)),
        attempt(() => {
          const range = call(area, "createValueRange", 1, 3) as AbstractRange;
          const backwards = call(
            area,
            "createValueRange",
            3,
            1,
          ) as AbstractRange;
          const shape = [
            Object.prototype.toString.call(range),
            range.startOffset,
            range.endOffset,
            range.collapsed,
            backwards.startOffset,
            backwards.endOffset,
            (call(range, "getClientRects") as DOMRectList).length,
          ];
          area.setRangeText("XY", 0, 0);
          const moved = [range.startOffset, range.endOffset];
          area.value = "abc";
          const reset = [range.startOffset, range.endOffset];
          call(range, "disconnect");
          return [shape, moved, reset, range.collapsed];
        }),
      ],
      embedding: [
        object.contentDocument,
        object.contentWindow,
        object.getSVGDocument(),
        document.createElement("embed").getSVGDocument(),
        read(frame, "contentDocument"),
        read(frame, "contentWindow"),
        attempt(() => {
          object.setCustomValidity("bad");
          return [
            object.form,
            object.willValidate,
            object.validationMessage,
            object.validity.customError,
            object.validity.valid,
            object.checkValidity(),
            object.reportValidity(),
          ];
        }),
        attempt(() => {
          const form = document.createElement("form");
          form.append(object);
          return [Object.is(object.form, form), form.elements.length];
        }),
      ],
      thrown: memberErrors.length,
    };
    button.remove();
    target.remove();
    interest.remove();
    return out;
  },
  framePolicy() {
    const frame = document.createElement("iframe");
    const detached = Reflect.get(frame, "featurePolicy") as {
      allowsFeature: (feature: string, origin?: string) => boolean;
      allowedFeatures: () => Array<string>;
      getAllowlistForFeature: (feature: string) => Array<string>;
    };
    const before = [
      Object.prototype.toString.call(detached),
      Object.is(detached, Reflect.get(frame, "featurePolicy")),
      detached.allowsFeature("camera"),
      detached.allowedFeatures().length,
    ];
    document.body.append(frame);
    const query = (allow: string): Array<unknown> => {
      frame.allow = allow;
      return [
        detached.allowsFeature("camera"),
        detached.getAllowlistForFeature("camera"),
        detached.allowsFeature("camera", "https://x.test"),
        detached.allowsFeature("camera", "http://app.test"),
        detached.allowedFeatures().length,
        detached.getAllowlistForFeature("gamepad"),
        detached.allowsFeature("gamepad", "https://x.test"),
      ];
    };
    const rows = [
      "",
      "camera *",
      "camera https://x.test",
      "camera 'self'",
      "camera 'src'",
      "camera; microphone 'none'",
      "camera 'none'; gamepad 'none'",
      "bogus",
    ].map((allow) => query(allow));
    frame.remove();
    frame.src = "https://x.test/";
    rows.push(query("camera"));
    return [before, rows, frame.getSVGDocument()];
  },

  async observables() {
    const observableErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        observableErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const scope = globalThis as unknown as Record<
      string,
      (new (...args: Array<unknown>) => object) & { prototype: object }
    >;
    const ObservableType = scope.Observable;
    const SubscriberType = scope.Subscriber;
    if (ObservableType == null || SubscriberType == null) return null;
    type Stream = {
      map: (mapper: (value: unknown) => unknown) => Stream;
      subscribe: (next: (value: unknown) => void, options?: object) => void;
      toArray: () => Promise<Array<unknown>>;
    };
    const target = new EventTarget();
    const seen: Array<unknown> = [];
    const controller = new AbortController();
    const when = (type?: string): Stream =>
      Reflect.apply(
        Reflect.get(target, "when") as (...args: Array<unknown>) => Stream,
        target,
        type == null ? [] : [type],
      );
    when("ping")
      .map((event) => `${(event as Event).type}!`)
      .subscribe((value) => seen.push(value), { signal: controller.signal });
    target.dispatchEvent(new Event("ping"));
    controller.abort();
    target.dispatchEvent(new Event("ping"));
    const stream = new ObservableType(
      (subscriber: {
        next: (value: unknown) => void;
        complete: () => void;
      }) => {
        subscriber.next(1);
        subscriber.next(2);
        subscriber.complete();
      },
    ) as Stream;
    const results: Array<unknown> = await stream.toArray();
    const whenLength: unknown = Reflect.get(
      Reflect.get(EventTarget.prototype, "when") as object,
      "length",
    );
    return [
      seen,
      Object.getOwnPropertyNames(ObservableType.prototype).toSorted(),
      Object.getOwnPropertyNames(ObservableType).toSorted(),
      Object.getOwnPropertyNames(SubscriberType.prototype).toSorted(),
      whenLength,
      attempt(() => when()),
      Object.prototype.toString.call(when("a")),
      attempt(() => new SubscriberType()),
      results,
      observableErrors.length,
    ];
  },

  async elementMembers() {
    const elementErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        elementErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const settle = async (run: () => unknown): Promise<unknown> => {
      try {
        return (await run()) ?? "resolved";
      } catch (error) {
        return `${(error as Error).name}: ${(error as Error).message}`;
      }
    };
    const read = (target: object, key: string): unknown =>
      Reflect.get(target, key);
    const call = (
      target: object,
      key: string,
      ...args: Array<unknown>
    ): unknown =>
      Reflect.apply(
        Reflect.get(target, key) as (...values: Array<unknown>) => unknown,
        target,
        args,
      );
    const ids = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map((element: Element) => element.id)
        : value;
    const source = document.createElement("div");
    const first = document.createElement("div");
    first.id = "member-b";
    const second = document.createElement("div");
    second.id = "member-c";
    const hidden = document.createElement("div");
    hidden.style.display = "none";
    const inner = document.createElement("span");
    hidden.append(inner);
    const invisible = document.createElement("div");
    invisible.style.visibility = "hidden";
    invisible.textContent = "v";
    const clear = document.createElement("div");
    clear.style.opacity = "0";
    clear.textContent = "o";
    const bordered = document.createElement("div");
    bordered.style.cssText =
      "border-left: 3.6px solid; border-top: 7px solid; width: 10px";
    const contents = document.createElement("div");
    contents.style.display = "contents";
    contents.textContent = "x";
    document.body.append(
      source,
      first,
      second,
      hidden,
      invisible,
      clear,
      bordered,
      contents,
    );
    source.setAttribute("aria-labelledby", "member-b member-c missing");
    const out = {
      aria: [
        ids(read(source, "ariaLabelledByElements")),
        Object.is(
          read(source, "ariaLabelledByElements"),
          read(source, "ariaLabelledByElements"),
        ),
        Object.isFrozen(read(source, "ariaLabelledByElements")),
        read(source, "ariaActiveDescendantElement"),
        attempt(() => {
          source.setAttribute("aria-activedescendant", "member-b");
          return (read(source, "ariaActiveDescendantElement") as Element | null)
            ?.id;
        }),
        attempt(() => {
          Reflect.set(source, "ariaControlsElements", [second, first]);
          return [
            source.getAttribute("aria-controls"),
            ids(read(source, "ariaControlsElements")),
          ];
        }),
        attempt(() => {
          Reflect.set(source, "ariaDescribedByElements", null);
          return source.getAttribute("aria-describedby");
        }),
        attempt(() => {
          Reflect.set(source, "ariaFlowToElements", [1]);
        }),
        attempt(() => {
          Reflect.set(source, "ariaErrorMessageElements", second);
        }),
        read(source, "ariaDetailsElements"),
        read(source, "ariaActionsElements"),
        attempt(() => {
          Reflect.set(source, "ariaActiveDescendantElement", second);
          return source.getAttribute("aria-activedescendant");
        }),
        attempt(() => {
          Reflect.set(source, "ariaActiveDescendantElement", {});
        }),
        attempt(() => call(source, "ariaNotify", "x")),
        attempt(() => call(source, "ariaNotify")),
      ],
      visibility: [
        source.checkVisibility(),
        hidden.checkVisibility(),
        inner.checkVisibility(),
        invisible.checkVisibility(),
        invisible.checkVisibility({ visibilityProperty: true }),
        invisible.checkVisibility({ checkVisibilityCSS: true }),
        clear.checkVisibility({ opacityProperty: true }),
        clear.checkVisibility({ checkOpacity: true }),
        clear.checkVisibility(),
        document.createElement("div").checkVisibility(),
        attempt(() => call(source, "checkVisibility", 5)),
        document.head.checkVisibility(),
        contents.checkVisibility(),
      ],
      client: [
        bordered.clientLeft,
        bordered.clientTop,
        document.createElement("div").clientLeft,
      ],
      pointer: [
        source.hasPointerCapture(1),
        attempt(() => source.setPointerCapture(1)),
        attempt(() => source.releasePointerCapture(1)),
        attempt(() => call(source, "hasPointerCapture")),
        attempt(() => document.createElement("div").setPointerCapture(1)),
        attempt(() => source.setPointerCapture(99)),
        attempt(() => source.releasePointerCapture(99)),
        attempt(() => document.createElement("div").releasePointerCapture(1)),
        source.hasPointerCapture(99),
        attempt(() => source.setPointerCapture(Number("x"))),
        attempt(() => source.setPointerCapture(1.7)),
      ],
      part: [
        Object.prototype.toString.call(source.part),
        Object.is(source.part, source.part),
        (source.part.add("x"), source.getAttribute("part")),
        (Reflect.set(source, "part", "y z"), source.part.length),
      ],
      pseudo: [
        [
          "::before",
          "::after",
          "::marker",
          "::backdrop",
          "::selection",
          "::placeholder",
          "::view-transition",
          "::scroll-marker",
          ":before",
          "::BEFORE",
          "::part(x)",
          ":marker",
        ].map(
          (type) =>
            (call(source, "pseudo", type) as { type: string } | null)?.type ??
            null,
        ),
        attempt(() => {
          const pseudo = call(source, "pseudo", "::after") as {
            type: string;
            element: Element;
            parent: unknown;
            pseudo: (type: string) => { type: string; parent: unknown } | null;
          };
          const marker = pseudo.pseudo("::marker");
          return [
            Object.prototype.toString.call(pseudo),
            Object.getOwnPropertyNames(
              Object.getPrototypeOf(pseudo),
            ).toSorted(),
            pseudo.element === source,
            Object.is(pseudo, call(source, "pseudo", "::after")),
            pseudo.parent === source,
            marker?.type,
            marker?.parent === pseudo,
            pseudo.pseudo("::before"),
            typeof read(pseudo, "addEventListener"),
          ];
        }),
        attempt(() => call(source, "pseudo")),
        attempt(() =>
          Reflect.construct(
            Reflect.get(globalThis, "CSSPseudoElement") as new () => object,
            [],
          ),
        ),
      ],
      legacy: [
        call(source, "webkitMatchesSelector", "div"),
        attempt(() => call(source, "webkitMatchesSelector", "[")),
        call(source, "scrollIntoViewIfNeeded"),
        call(source, "scrollIntoViewIfNeeded", false),
        call(document.createElement("div"), "webkitRequestFullscreen"),
        Object.is(read(source, "customElementRegistry"), customElements),
        Object.is(
          read(document.createElement("div"), "customElementRegistry"),
          customElements,
        ),
        read(
          document.implementation.createHTMLDocument("").createElement("div"),
          "customElementRegistry",
        ),
        await settle(async () => source.requestPointerLock()),
        await settle(async () =>
          document.createElement("div").requestPointerLock(),
        ),
      ],
      lengths: [
        "ariaNotify",
        "checkVisibility",
        "hasPointerCapture",
        "setPointerCapture",
        "pseudo",
        "requestPointerLock",
        "scrollIntoViewIfNeeded",
        "webkitMatchesSelector",
        "webkitRequestFullScreen",
        "moveBefore",
      ].map((name): unknown =>
        Reflect.get(Reflect.get(Element.prototype, name) as object, "length"),
      ),
      thrown: elementErrors.length,
    };
    for (const element of [
      source,
      first,
      second,
      hidden,
      invisible,
      clear,
      bordered,
      contents,
    ])
      element.remove();
    return out;
  },
  moveBefore() {
    const moveErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        moveErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const move = (parent: object, ...args: Array<unknown>): unknown =>
      Reflect.apply(
        Reflect.get(parent, "moveBefore") as (
          ...values: Array<unknown>
        ) => unknown,
        parent,
        args,
      );
    const log: Array<string> = [];
    class Plain extends HTMLElement {
      connectedCallback(): void {
        log.push("c");
      }

      disconnectedCallback(): void {
        log.push("d");
      }
    }
    class Mover extends HTMLElement {
      connectedCallback(): void {
        log.push("nc");
      }

      disconnectedCallback(): void {
        log.push("nd");
      }

      connectedMoveCallback(): void {
        log.push("move");
      }
    }
    customElements.define("x-move-plain", Plain);
    customElements.define("x-move-aware", Mover);
    const host = document.createElement("div");
    const other = document.createElement("div");
    document.body.append(host, other);
    const plain = document.createElement("x-move-plain");
    const aware = document.createElement("x-move-aware");
    const input = document.createElement("input");
    host.append(plain, aware, input);
    log.length = 0;
    const observer = new MutationObserver(() => {});
    observer.observe(document.body, { childList: true, subtree: true });
    input.focus();
    move(other, plain, null);
    move(other, aware, null);
    move(other, input, null);
    const records = observer
      .takeRecords()
      .map((record) => [
        record.target === other ? "other" : "host",
        record.addedNodes.length,
        record.removedNodes.length,
      ]);
    observer.disconnect();
    const detached = document.createElement("div");
    const loose = document.createElement("span");
    const out = {
      log: [...log],
      focused: document.activeElement === input,
      records,
      errors: [
        attempt(() => move(other, loose, null)),
        attempt(() => move(detached, plain, null)),
        attempt(() => move(other, document.createTextNode("t"), null)),
        attempt(() => {
          const text = document.createTextNode("t");
          other.append(text);
          move(other, text, null);
          return other.lastChild === text;
        }),
        attempt(() => move(other, plain, loose)),
        attempt(() => move(other, other, null)),
        attempt(() => move(other, plain)),
        attempt(() => move(other, {}, null)),
        attempt(() => {
          const fragment = document.createDocumentFragment();
          fragment.append(loose);
          return move(fragment, document.createElement("i"), null);
        }),
        attempt(() => {
          const fragment = document.createDocumentFragment();
          const left = document.createElement("i");
          const right = document.createElement("b");
          fragment.append(left, right);
          move(fragment, right, left);
          return [...fragment.childNodes].map((node) => node.nodeName);
        }),
        attempt(() => move(document, document.documentElement, null)),
        attempt(() => {
          const comment = document.createComment("c");
          document.append(comment);
          move(document, comment, document.documentElement);
          const isFirst =
            document.firstChild === comment ||
            document.childNodes[1] === comment;
          comment.remove();
          return isFirst;
        }),
      ],
      after: [...log],
      thrown: moveErrors.length,
    };
    host.remove();
    other.remove();
    return out;
  },

  sanitizer() {
    const scope = globalThis as unknown as Record<
      string,
      (new (
        ...args: Array<unknown>
      ) => Record<string, (...args: Array<unknown>) => unknown>) & {
        prototype: object;
        length: number;
      }
    >;
    const SanitizerType = scope.Sanitizer;
    if (SanitizerType == null) return null;
    const build = (config?: unknown): unknown => {
      try {
        return (
          config === undefined ? new SanitizerType() : new SanitizerType(config)
        ).get?.();
      } catch (error) {
        return `${(error as Error).name}: ${(error as Error).message}`;
      }
    };
    const blank = new SanitizerType({});
    const ops = [
      blank.allowElement?.("div"),
      blank.allowElement?.({
        name: "svg",
        namespace: "http://www.w3.org/2000/svg",
        attributes: ["viewBox"],
      }),
      blank.removeElement?.("b"),
      blank.replaceElementWithChildren?.("i"),
      blank.allowAttribute?.("title"),
      blank.removeAttribute?.("onclick"),
      blank.setComments?.(false),
      blank.setDataAttributes?.(true),
      blank.setJavascriptURLs?.(false),
      blank.allowProcessingInstruction?.("xml-stylesheet"),
      blank.removeProcessingInstruction?.("foo"),
    ];
    const allow = new SanitizerType({
      elements: [
        "p",
        { name: "a", attributes: ["href"], removeAttributes: [] },
      ],
      attributes: ["class"],
      replaceWithChildrenElements: ["span"],
    });
    const second = [
      allow.allowElement?.("p"),
      allow.removeElement?.("p"),
      allow.allowAttribute?.("id"),
      allow.removeAttribute?.("class"),
      allow.setDataAttributes?.(true),
      allow.get?.(),
      allow.allowElement?.({ name: "a", attributes: ["title"] }),
      allow.get?.(),
    ];
    const unsafe = new SanitizerType({});
    unsafe.removeUnsafe?.();
    return {
      defaults: build(),
      named: JSON.stringify(build("default")) === JSON.stringify(build()),
      empty: build({}),
      invalid: [
        build({ elements: ["p"], removeElements: ["b"] }),
        build({ attributes: ["a"], removeAttributes: ["b"] }),
        build({ removeAttributes: [], dataAttributes: true }),
        build({ elements: ["p", "p"] }),
        build({ replaceWithChildrenElements: ["b"], removeElements: ["b"] }),
        build("x"),
        build(5),
        build({ elements: "p" }),
      ],
      named2: build({
        elements: [
          "P",
          { name: "circle", namespace: "http://www.w3.org/2000/svg" },
          { name: "x", namespace: null },
        ],
        attributes: [
          { name: "href", namespace: "http://www.w3.org/1999/xlink" },
          "id",
        ],
      }),
      instructions: build({ processingInstructions: ["a", { target: "b" }] }),
      ops,
      after: blank.get?.(),
      second,
      unsafe: unsafe.get?.(),
      shape: [
        Object.getOwnPropertyNames(SanitizerType.prototype).toSorted(),
        SanitizerType.length,
        Reflect.get(
          Reflect.get(SanitizerType.prototype, "allowElement") as object,
          "length",
        ),
      ],
    };
  },
  async htmlInsertion() {
    const insertErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        insertErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const call = (
      target: object,
      key: string,
      ...args: Array<unknown>
    ): unknown =>
      Reflect.apply(
        Reflect.get(target, key) as (...values: Array<unknown>) => unknown,
        target,
        args,
      );
    const make = (): HTMLElement => {
      const host = document.createElement("div");
      host.innerHTML = "<p>x</p>";
      return host;
    };
    const names = [
      "setHTML",
      "setHTMLUnsafe",
      "beforeHTML",
      "beforeHTMLUnsafe",
      "afterHTML",
      "afterHTMLUnsafe",
      "appendHTML",
      "appendHTMLUnsafe",
      "prependHTML",
      "prependHTMLUnsafe",
      "replaceWithHTML",
      "replaceWithHTMLUnsafe",
      "streamHTML",
      "streamHTMLUnsafe",
      "streamAppendHTML",
      "streamBeforeHTML",
      "streamReplaceWithHTML",
    ];
    const evil =
      '<b onclick="x()" title="t" data-k="v" style="color:red">a</b><script>window.__ran=1</script><a href="javascript:alert(1)">l</a><a href="/ok">o</a><!--c--><iframe></iframe><svg><use href="#x"></use><circle r="1" onload="y"></circle></svg><template><i onclick="z">t</i></template><x-foo>f</x-foo><unknown-el>u</unknown-el><span id="s" class="c">s</span>';
    const run = (key: string, markup: string, options?: unknown): string => {
      const host = make();
      call(host, key, markup, options);
      return host.getHTML();
    };
    const first = make();
    call(first.firstChild as object, "beforeHTML", "<b>1</b>");
    call(first.firstChild?.nextSibling as object, "afterHTML", "<i>2</i>");
    const second = make();
    call(second, "prependHTML", "<u>0</u>");
    call(second.firstChild as object, "replaceWithHTML", "<s>r</s><s>t</s>");
    const text = make();
    call(text.firstChild?.firstChild as object, "afterHTML", "<b>t</b>");
    const style = document.createElement("style");
    call(style, "setHTML", "p{}");
    const script = document.createElement("script");
    call(script, "setHTML", "1");
    const appended = make();
    const writer = (
      call(appended, "streamAppendHTML") as WritableStream<string>
    ).getWriter();
    await writer.write("<b>a");
    await writer.write("</b><i>b</i>");
    await writer.close();
    const streamed = make();
    const setter = (
      call(streamed, "streamHTML") as WritableStream<string>
    ).getWriter();
    await setter.write("<script>1</script><u onclick=1>x</u>");
    await setter.close();
    const shadowHost = document.createElement("div");
    const root = shadowHost.attachShadow({ mode: "open" });
    call(root, "setHTML", "<b onclick=1>s</b>");
    call(root, "appendHTML", "<i>a</i>");
    call(root, "prependHTML", "<u>p</u>");
    const safeShadow = make();
    call(
      safeShadow,
      "setHTML",
      '<div><template shadowrootmode="open"><b>s</b></template></div>',
    );
    const unsafeShadow = make();
    call(
      unsafeShadow,
      "setHTMLUnsafe",
      '<div><template shadowrootmode="open"><b>s</b></template></div>',
    );
    const appendShadow = make();
    call(
      appendShadow,
      "appendHTMLUnsafe",
      '<div><template shadowrootmode="open"><b>s</b></template></div>',
    );
    return {
      lengths: names.map((name): [string, unknown] => [
        name,
        Reflect.get(Reflect.get(Element.prototype, name) as object, "length"),
      ]),
      setHTML: run("setHTML", evil),
      setHTMLUnsafe: run("setHTMLUnsafe", evil).length,
      appendHTML: run("appendHTML", evil),
      appendHTMLUnsafe: run(
        "appendHTMLUnsafe",
        "<i onclick=1>u</i><script>window.__ran2=1</script>",
      ),
      placed: [first.getHTML(), second.getHTML(), text.getHTML()],
      detached: [
        attempt(() => call(document.createElement("div"), "beforeHTML", "<b>")),
        attempt(() =>
          call(document.createElement("div"), "replaceWithHTML", "<b>"),
        ),
        attempt(() => call(document.createTextNode("x"), "afterHTML", "<b>")),
      ],
      configured: [
        run("setHTML", "<b onclick=1 title=t>x</b><i>y</i>", {
          sanitizer: { elements: ["b"], attributes: ["onclick"] },
        }),
        run("setHTMLUnsafe", "<b onclick=1 title=t>x</b><i>y</i>", {
          sanitizer: { elements: ["b"], attributes: ["onclick"] },
        }),
        run("setHTML", "<b>x</b><i>y</i>", {
          sanitizer: new (Reflect.get(globalThis, "Sanitizer") as new (
            config: unknown,
          ) => object)({ removeElements: ["i"] }),
        }),
        run("setHTML", "<b>x</b>", { sanitizer: "default" }),
        attempt(() => call(make(), "setHTML", "x", { sanitizer: "nope" })),
        run("setHTML", "<b>x</b><i>y</i><p>z</p>", {
          sanitizer: {
            replaceWithChildrenElements: ["b"],
            removeElements: ["i"],
          },
        }),
        run(
          "setHTML",
          '<div data-x="1" aria-label="l" role="r" dir="ltr" lang="en" hidden tabindex=1>d</div>',
        ),
      ],
      contexts: [style.getHTML(), script.getHTML()],
      streams: [
        Object.prototype.toString.call(call(make(), "streamAppendHTML")),
        appended.getHTML(),
        streamed.getHTML(),
      ],
      shadow: [
        root.getHTML(),
        [
          safeShadow.getHTML(),
          safeShadow.firstElementChild?.shadowRoot != null,
        ],
        unsafeShadow.firstElementChild?.shadowRoot != null,
        appendShadow.lastElementChild?.shadowRoot != null,
      ],
      thrown: insertErrors.length,
    };
  },

  legacyObjects() {
    const legacyErrors: Array<string> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        legacyErrors.push(name);
        return `${name}: ${message}`;
      }
    };
    const describe = (target: object, key: PropertyKey): unknown => {
      const found = Object.getOwnPropertyDescriptor(target, key);
      if (found == null) return null;
      return {
        value:
          found.value instanceof Node
            ? (found.value as Element).id
            : typeof found.value,
        writable: found.writable,
        enumerable: found.enumerable,
        configurable: found.configurable,
      };
    };
    const select = document.createElement("select");
    select.innerHTML =
      '<option id="a">a</option><option id="b" name="nb">b</option>';
    const indexed = select as unknown as Record<string, unknown>;
    const form = document.createElement("form");
    form.innerHTML =
      '<input id="i0" name="first"><input id="i1" name="action"><button id="i2" name="second"></button><img id="i3" name="pic"><input type="radio" name="radio" id="r1"><input type="radio" name="radio" id="r2">';
    const named = form as unknown as Record<string, unknown>;
    const div = document.createElement("div");
    div.id = "d";
    const before = [
      Object.keys(select),
      Reflect.ownKeys(select).length,
      (indexed[0] as Element | undefined)?.id,
      (indexed[1] as Element | undefined)?.id,
      indexed[2] ?? null,
      0 in select,
      2 in select,
      "nb" in select,
      describe(select, 0),
      describe(select, "1"),
      describe(select, 2),
    ];
    const extra = document.createElement("option");
    extra.id = "c";
    indexed[3] = extra;
    const afterSet = [
      select.length,
      (indexed[2] as Element | undefined)?.id ?? null,
      (indexed[3] as Element | undefined)?.id,
    ];
    indexed[0] = null;
    const afterNull = [select.length, (indexed[0] as Element | undefined)?.id];
    const badSet = attempt(() => {
      "use strict";
      indexed[0] = "x";
      return select.length;
    });
    const deleted = [
      attempt(() => {
        "use strict";
        return delete indexed[0];
      }),
      attempt(() => {
        "use strict";
        return delete indexed[9];
      }),
    ];
    const defined = [
      attempt(() =>
        Object.defineProperty(select, 0, { value: 1, configurable: true }),
      ),
      attempt(() => Object.defineProperty(select, 0, { get: () => 1 })),
    ];
    const expando = [
      Reflect.defineProperty(select, "foo", { value: 1 }),
      Object.keys(select),
    ];
    return {
      select: {
        before,
        afterSet,
        afterNull,
        badSet,
        deleted,
        defined,
        expando,
      },
      form: [
        Object.keys(form),
        Reflect.ownKeys(form),
        (named[0] as Element | undefined)?.id,
        (named[3] as Element | undefined)?.id ?? null,
        (named.first as Element | undefined)?.id,
        (named.action as Element | undefined)?.id,
        (named.second as Element | undefined)?.id,
        (named.pic as Element | undefined)?.id,
        "first" in form,
        "pic" in form,
        describe(form, 0),
        describe(form, "first"),
        describe(form, "action"),
        Object.getOwnPropertyNames(form),
        attempt(() => {
          "use strict";
          named[0] = 1;
          return named[0] === 1;
        }),
        attempt(() => {
          "use strict";
          named.first = 1;
          return named.first === 1;
        }),
        attempt(() => {
          "use strict";
          named[7] = 1;
        }),
        attempt(() => Object.defineProperty(form, 0, { value: 1 })),
        attempt(() => Object.defineProperty(form, "first", { value: 1 })),
        attempt(() => {
          "use strict";
          return delete named.second;
        }),
        attempt(() => {
          "use strict";
          return delete named[0];
        }),
        attempt(() => {
          "use strict";
          named.expando = 1;
          return named.expando;
        }),
        (() => {
          const list = named.radio as RadioNodeList | undefined;
          return [
            list?.length,
            Object.is(list, named.radio),
            list instanceof RadioNodeList,
          ];
        })(),
      ],
      plain: [
        Object.keys(div),
        Reflect.ownKeys(div),
        Object.getOwnPropertyNames(document.createTextNode("x")),
        Reflect.ownKeys(document),
        Reflect.ownKeys(document.createDocumentFragment()),
        Reflect.ownKeys(document.createComment("c")),
        Reflect.ownKeys(document.createAttribute("a")),
        Reflect.ownKeys(div.attachShadow({ mode: "open" })),
        Reflect.ownKeys(document.implementation.createHTMLDocument("")),
        Reflect.ownKeys(document.createElement("svg")),
      ],
      thrown: legacyErrors.length,
    };
  },
  characterDataConstructors() {
    const describe = (node: CharacterData): unknown => [
      Object.prototype.toString.call(node),
      node.nodeType,
      node.data,
      node.ownerDocument === document,
      node.parentNode,
    ];
    const results: Array<unknown> = [];
    for (const type of [Text, Comment]) {
      for (const args of [
        [],
        [undefined],
        [null],
        ["x"],
        [5],
        [{ toString: () => "y" }],
      ])
        results.push(describe(Reflect.construct(type, args) as CharacterData));
      results.push(type.length, type.name);
      try {
        Reflect.apply(type, null, []);
      } catch (error) {
        results.push(String(error));
      }
    }
    class Sub extends Text {}
    const sub = new Sub("sub");
    results.push(
      sub instanceof Sub,
      sub instanceof Text,
      sub.data,
      Object.getPrototypeOf(sub) === Sub.prototype,
    );
    const text = new Text("joined");
    const parent = document.createElement("div");
    parent.append(text, new Comment("note"));
    results.push(parent.getHTML(), text.splitText(2).data, parent.getHTML());
    document.body.append(parent);
    results.push(parent.textContent, parent.getBoundingClientRect().width > 0);
    parent.remove();
    return results;
  },
  lengthLimits() {
    const outcome = (change: () => void): string => {
      try {
        change();
        return "ok";
      } catch (error) {
        return error instanceof DOMException
          ? `${error.name}: ${error.message}`
          : String(error);
      }
    };
    const results: Array<unknown> = [];
    for (const tag of ["input", "textarea"])
      for (const name of ["maxLength", "minLength"]) {
        for (const value of [
          -1,
          -0,
          0,
          5,
          "7",
          "-3",
          2_147_483_648,
          -2_147_483_649,
          NaN,
          1.9,
          null,
        ]) {
          const element = document.createElement(tag);
          element.setAttribute(name.toLowerCase(), "4");
          results.push([
            tag,
            name,
            String(value),
            outcome(() => Reflect.set(element, name, value)),
            Reflect.get(element, name),
            element.getAttribute(name.toLowerCase()),
          ]);
        }
        for (const attribute of [
          "+4",
          " 4",
          "4x",
          "-4",
          "",
          "2147483648",
          "0",
          "\t9",
        ]) {
          const element = document.createElement(tag);
          element.setAttribute(name.toLowerCase(), attribute);
          results.push([tag, name, attribute, Reflect.get(element, name)]);
        }
      }
    const input = document.createElement("input");
    input.maxLength = 3;
    results.push(
      outcome(() => (input.minLength = 5)),
      input.minLength,
    );
    input.removeAttribute("maxlength");
    input.minLength = 5;
    results.push(
      outcome(() => (input.maxLength = 2)),
      input.maxLength,
    );
    return results;
  },
  async selectionAroundTextControls() {
    const host = document.createElement("div");
    host.innerHTML =
      "<p>main text</p><input value=hello><textarea>area</textarea>";
    document.body.append(host);
    const [paragraph, input, area] = [...host.children] as [
      HTMLElement,
      HTMLInputElement,
      HTMLTextAreaElement,
    ];
    const selection = document.getSelection();
    if (selection == null) return "no selection";
    const out: Array<unknown> = [];
    const name = (node: Node | null): string | null =>
      node == null ? null : node === host ? "host" : node.nodeName;
    const state = (label: string): void => {
      const range = selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      out.push([
        label,
        selection.type,
        selection.rangeCount,
        selection.isCollapsed,
        String(selection),
        name(selection.anchorNode),
        selection.anchorOffset,
        name(selection.focusNode),
        selection.focusOffset,
        range?.collapsed,
        name(range?.startContainer ?? null),
        range?.startOffset,
        selection.direction,
      ]);
    };
    selection.removeAllRanges();
    state("start");
    input.focus();
    state("focus");
    input.setSelectionRange(1, 3, "backward");
    state("range");
    input.blur();
    state("blur");
    area.focus();
    area.select();
    state("area");
    area.blur();
    input.focus();
    state("refocus");
    selection.collapse(paragraph, 0);
    state("collapse while focused");
    input.blur();
    input.focus();
    input.remove();
    state("removed");
    host.append(input);
    input.focus();
    selection.removeAllRanges();
    state("removeAllRanges while focused");
    input.blur();
    state("blur after removeAllRanges");
    selection.selectAllChildren(paragraph);
    state("paragraph");
    host.remove();
    out.push([
      selection.type,
      selection.rangeCount,
      selection.anchorNode === document.body,
    ]);
    return out;
  },
};
