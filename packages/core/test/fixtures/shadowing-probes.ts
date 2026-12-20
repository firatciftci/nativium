export const shadowingProbes: Record<string, () => unknown> = {
  async namedControlsOverrideMembers() {
    const prototypes = {
      node: Node.prototype,
      element: Element.prototype,
      html: HTMLElement.prototype,
      form: HTMLFormElement.prototype,
      target: EventTarget.prototype,
    };
    type Kind = keyof typeof prototypes;
    const read = (kind: Kind, name: string, node: object): unknown =>
      Object.getOwnPropertyDescriptor(prototypes[kind], name)?.get?.call(node);
    const form = document.createElement("form");
    const call = (kind: Kind, name: string, ...args: Array<unknown>): unknown =>
      Reflect.apply(
        Reflect.get(prototypes[kind], name) as (
          ...values: Array<unknown>
        ) => unknown,
        form,
        args,
      );
    const nameOf = (node: object | null | undefined): string =>
      node == null ? "none" : String(read("node", "nodeName", node));
    const names = new Set(["id", "name", "action", "method", "target"]);
    for (const prototype of Object.values(prototypes))
      for (const name of Object.getOwnPropertyNames(prototype))
        if (name !== "constructor" && !name.startsWith("on")) names.add(name);
    const container = document.createElement("div");
    document.body.append(container);
    call("element", "setAttribute", "id", "shadowed");
    call("element", "setAttribute", "action", "#sent");
    for (const name of [...names].toSorted()) {
      const input = document.createElement("input");
      input.setAttribute("name", name);
      call("node", "appendChild", input);
    }
    const probe = document.createElement("input");
    probe.setAttribute("name", "probe");
    probe.setAttribute("value", "kept");
    const label = document.createElement("span");
    label.append("label text");
    call("element", "append", probe, label);
    const records: Array<string> = [];
    const observer = new MutationObserver((batch) => {
      for (const record of batch)
        records.push(`${record.type} ${nameOf(record.target)}`);
    });
    observer.observe(container, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    container.append(form);
    call("element", "setAttribute", "data-state", "one");
    label.append(" more");
    const text = label.firstChild;
    if (text instanceof Text) text.data = "changed";
    await Promise.resolve();
    const range = document.createRange();
    range.selectNodeContents(label);
    const selection = getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const formRange = document.createRange();
    formRange.selectNode(form);
    const outer = String(read("element", "outerHTML", form));
    const copy = call("node", "cloneNode", true) as Element;
    const path: Array<string> = [];
    probe.addEventListener("ping", (event) => {
      for (const target of event.composedPath())
        path.push(target instanceof Node ? nameOf(target) : "window");
    });
    probe.dispatchEvent(new Event("ping", { bubbles: true, composed: true }));
    const submitted: Array<string> = [];
    call("target", "addEventListener", "submit", (event: Event) => {
      event.preventDefault();
      submitted.push(event.type);
    });
    call("form", "requestSubmit");
    const walker = document.createTreeWalker(
      container,
      NodeFilter.SHOW_ELEMENT,
    );
    let walked = 0;
    while (walker.nextNode() != null) walked += 1;
    const iterator = document.createNodeIterator(form, NodeFilter.SHOW_TEXT);
    const texts: Array<string> = [];
    for (
      let node = iterator.nextNode();
      node != null;
      node = iterator.nextNode()
    )
      texts.push(node.textContent ?? "");
    const box = call("element", "getBoundingClientRect") as DOMRect;
    probe.focus();
    const controls = read("form", "elements", form) as HTMLCollection;
    const result = {
      selected: range.toString(),
      selectedText: selection?.toString(),
      anchorName: nameOf(selection?.anchorNode),
      formRange: formRange.toString().endsWith("changed more"),
      isSerialized: outer.endsWith("<span>changed more</span></form>"),
      isXML: new XMLSerializer().serializeToString(form).includes("kept"),
      isCopied: String(read("element", "outerHTML", copy)) === outer,
      path,
      submitted,
      probe: new FormData(form).get("probe"),
      isWalked: walked === names.size + 3,
      texts,
      closest: nameOf(probe.closest("form")),
      isContained: container.contains(probe),
      position: probe.compareDocumentPosition(container),
      root: nameOf(probe.getRootNode()),
      isFound: container.querySelectorAll("input").length === names.size + 1,
      matched: nameOf(container.querySelector("#shadowed")),
      display: getComputedStyle(form).display,
      isSized: box.width > 0,
      rects: (call("element", "getClientRects") as DOMRectList).length,
      focused: nameOf(document.activeElement),
      isListed: controls.length === names.size + 1,
      isValid: call("form", "checkValidity"),
    };
    call("form", "reset");
    const moved = document.createElement("section");
    container.append(moved);
    moved.append(form);
    await Promise.resolve();
    call("element", "remove");
    await Promise.resolve();
    observer.disconnect();
    container.remove();
    return { ...result, records };
  },
  async namedControlsOverrideReflection() {
    const prototypes = {
      node: Node.prototype,
      element: Element.prototype,
      html: HTMLElement.prototype,
      form: HTMLFormElement.prototype,
    };
    type Kind = keyof typeof prototypes;
    const form = document.createElement("form");
    const read = (kind: Kind, name: string): unknown =>
      Object.getOwnPropertyDescriptor(prototypes[kind], name)?.get?.call(form);
    const write = (kind: Kind, name: string, value: unknown): void => {
      Object.getOwnPropertyDescriptor(prototypes[kind], name)?.set?.call(
        form,
        value,
      );
    };
    const call = (kind: Kind, name: string, ...args: Array<unknown>): unknown =>
      Reflect.apply(
        Reflect.get(prototypes[kind], name) as (
          ...values: Array<unknown>
        ) => unknown,
        form,
        args,
      );
    const names = new Set(["id", "name", "action", "method", "target"]);
    for (const prototype of Object.values(prototypes))
      for (const name of Object.getOwnPropertyNames(prototype))
        if (name !== "constructor" && !name.startsWith("on")) names.add(name);
    call("element", "setAttribute", "action", "#sent");
    for (const name of names) {
      const input = document.createElement("input");
      input.setAttribute("name", name);
      call("node", "appendChild", input);
    }
    const probe = document.createElement("input");
    probe.setAttribute("name", "probe");
    call("node", "appendChild", probe);
    document.body.append(form);
    const resets: Array<string> = [];
    Reflect.set(globalThis, "shadowedResets", resets);
    call(
      "element",
      "setAttribute",
      "onreset",
      "shadowedResets.push(event.type)",
    );
    call("form", "reset");
    call("element", "setAttribute", "class", "marked first");
    (read("element", "classList") as DOMTokenList).toggle("second");
    const dataset = read("html", "dataset") as DOMStringMap;
    dataset.kind = "shadowed";
    write("form", "noValidate", true);
    write("html", "hidden", true);
    write("html", "title", "titled");
    call("element", "toggleAttribute", "data-flag");
    const result = {
      resets,
      byClass: document.querySelectorAll(".marked.second").length,
      kind: dataset.kind,
      attributes: call("element", "getAttributeNames"),
      action: String(read("form", "action")).endsWith("#sent"),
      namespace: call("node", "lookupNamespaceURI", null),
      prefix: call("node", "lookupPrefix", "http://www.w3.org/1999/xhtml"),
      byName: document.querySelectorAll("[name='probe']").length,
    };
    Reflect.deleteProperty(globalThis, "shadowedResets");
    call("element", "remove");
    return result;
  },
};
