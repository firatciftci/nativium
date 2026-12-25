(() => {
  const config = JSON.parse(document.currentScript.dataset.config);
  const VIEWS = config.views;
  const ERRORS = config.errors;
  const bytesOf = (items) => Uint8Array.from(items).buffer;
  const encode = (root) => {
    const seen = new Map();
    const walk = (value) => {
      if (typeof value === "string" || typeof value === "boolean") return value;
      if (typeof value === "number")
        return Number.isFinite(value) && !Object.is(value, -0)
          ? value
          : ["n", Object.is(value, -0) ? "-0" : String(value)];
      if (typeof value === "bigint") return ["g", String(value)];
      if (value === undefined) return ["u"];
      if (value === null || typeof value !== "object") return null;
      if (seen.has(value)) return ["@", seen.get(value)];
      seen.set(value, seen.size);
      if (Array.isArray(value)) return ["a", Array.from(value, walk)];
      if (value instanceof Date) return ["d", value.getTime()];
      if (value instanceof RegExp) return ["r", value.source, value.flags];
      if (value instanceof Map)
        return [
          "m",
          Array.from(value, ([key, item]) => [walk(key), walk(item)]),
        ];
      if (value instanceof Set) return ["t", Array.from(value, walk)];
      if (value instanceof ArrayBuffer)
        return ["x", [...new Uint8Array(value)]];
      if (ArrayBuffer.isView(value))
        return [
          "v",
          value.constructor.name,
          [...new Uint8Array(value.buffer, value.byteOffset, value.byteLength)],
        ];
      if (value instanceof Error) return ["e", value.name, value.message];
      return ["o", Object.keys(value).map((key) => [key, walk(value[key])])];
    };
    return JSON.stringify(walk(root));
  };
  const decode = (text) => {
    const refs = [];
    const walk = (node) => {
      if (!Array.isArray(node)) return node;
      const [tag, first, second] = node;
      if (tag === "u") return undefined;
      if (tag === "n") return Number(first);
      if (tag === "g") return BigInt(first);
      if (tag === "@") return refs[first];
      const index = refs.length;
      const keep = (value) => (refs[index] = value);
      refs.push(null);
      switch (tag) {
        case "a": {
          const out = keep([]);
          for (const item of first) out.push(walk(item));
          return out;
        }
        case "o": {
          const out = keep({});
          for (const [key, item] of first)
            Object.defineProperty(out, key, {
              value: walk(item),
              writable: true,
              enumerable: true,
              configurable: true,
            });
          return out;
        }
        case "m": {
          const out = keep(new Map());
          for (const [key, item] of first) out.set(walk(key), walk(item));
          return out;
        }
        case "t": {
          const out = keep(new Set());
          for (const item of first) out.add(walk(item));
          return out;
        }
        case "d":
          return keep(new Date(first));
        case "r":
          return keep(new RegExp(first, second));
        case "x":
          return keep(bytesOf(first));
        case "v":
          return keep(
            VIEWS.includes(first)
              ? new window[first](bytesOf(second))
              : new Uint8Array(bytesOf(second)),
          );
        case "e":
          return keep(
            new (ERRORS.includes(first) ? window[first] : Error)(second),
          );
        default:
          return null;
      }
    };
    return walk(JSON.parse(text));
  };
  const native = window.webkit?.messageHandlers?.nativium ?? window.nativium;
  const send = (detail) =>
    native.postMessage(JSON.stringify({ ...detail, key: config.key }));
  const trusted = window.trustedTypes?.createPolicy("nativium", {
    createHTML: (text) => text,
  });
  const restrict = (policy) => {
    const meta = document.createElement("meta");
    meta.httpEquiv = "Content-Security-Policy";
    meta.content = policy;
    document.head.append(meta);
  };
  for (const policy of config.policies) restrict(policy);
  const frame = document.createElement("iframe");
  let turn = 0;
  const assign = (name, value) =>
    value == null
      ? frame.removeAttribute(name)
      : frame.setAttribute(
          name,
          name === "srcdoc" && trusted != null
            ? trusted.createHTML(value)
            : value,
        );
  for (const [name, value] of config.attributes) assign(name, value);
  frame.addEventListener("load", () => send({ type: "load", turn }));
  frame.addEventListener("focus", () => send({ type: "focus" }));
  document.addEventListener("securitypolicyviolation", (event) => {
    if (event.effectiveDirective === "frame-src")
      send({ type: "blocked", url: event.blockedURI });
  });
  window.addEventListener("message", (event) => {
    if (event.source == null || event.source !== frame.contentWindow) return;
    let data;
    try {
      data = encode(event.data);
    } catch {
      return;
    }
    send({ type: "message", data, origin: event.origin });
  });
  const ROLES = {
    A: "link",
    BUTTON: "button",
    SELECT: "combobox",
    TEXTAREA: "textbox",
    IMG: "image",
    SUMMARY: "button",
  };
  const INPUTS = {
    button: "button",
    submit: "button",
    reset: "button",
    image: "button",
    checkbox: "checkbox",
    radio: "radio",
    range: "slider",
    search: "searchbox",
  };
  const clean = (text) =>
    (text ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const roleOf = (element) => {
    const role = element.getAttribute("role");
    if (role != null) return role;
    if (/^H[1-6]$/.test(element.tagName)) return "heading";
    if (element.tagName !== "INPUT") return ROLES[element.tagName] ?? null;
    return element.type === "hidden"
      ? null
      : (INPUTS[element.type] ?? "textbox");
  };
  const nameOf = (element) => {
    const doc = element.ownerDocument;
    const labelled = (element.getAttribute("aria-labelledby") ?? "")
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent)
      .filter((text) => text != null);
    const labels = [...(element.labels ?? [])].map(
      (label) => label.textContent,
    );
    const button =
      element.tagName === "INPUT" && INPUTS[element.type] === "button"
        ? element.value
        : null;
    const contents =
      element.tagName === "INPUT" ||
      element.tagName === "SELECT" ||
      element.tagName === "TEXTAREA"
        ? null
        : element.textContent;
    const found = [
      element.getAttribute("aria-label"),
      labelled.join(" "),
      element.getAttribute("alt"),
      labels.join(" "),
      button,
      contents,
      element.getAttribute("title"),
      element.getAttribute("placeholder"),
    ].find((text) => clean(text) !== "");
    return clean(found);
  };
  const read = () => {
    let doc = null;
    try {
      doc = frame.contentDocument;
    } catch {}
    const url = doc?.URL ?? frame.getAttribute("src") ?? "about:blank";
    if (doc == null) return JSON.stringify({ url, isReadable: false });
    const elements = [];
    for (const element of doc.querySelectorAll(
      "a[href], button, input, select, textarea, img, summary, h1, h2, h3, h4, h5, h6, [role]",
    )) {
      const box = element.getBoundingClientRect();
      if (
        box.width === 0 ||
        box.height === 0 ||
        element.closest("[aria-hidden=true]") != null
      )
        continue;
      const role = roleOf(element);
      if (role == null || role === "none" || role === "presentation") continue;
      const entry = {
        role,
        label: nameOf(element),
        frame: [box.x, box.y, box.width, box.height],
      };
      if (role === "checkbox" || role === "radio")
        entry.checked = element.checked === true;
      else if (
        role === "textbox" ||
        role === "searchbox" ||
        role === "combobox"
      )
        entry.value = element.value ?? "";
      elements.push(entry);
    }
    return JSON.stringify({ url, elements });
  };
  window.__nativium = {
    post: (data, origin) =>
      frame.contentWindow?.postMessage(decode(data), origin),
    set: (name, value) => {
      if (name === "src" || name === "srcdoc") turn += 1;
      assign(name, value);
    },
    restrict,
    read,
  };
  document.body.append(frame);
  send({ type: "ready" });
})();
