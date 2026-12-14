const write = print;
const files = globalThis.__vmFiles ?? {};
const TYPES = {
  css: "text/css",
  html: "text/html",
  js: "text/javascript",
  json: "application/json",
  svg: "image/svg+xml",
};
const LIMIT = 10_000;
const pump = setTimeout;
const timers = new Map();
const clock = { now: 0, next: 1, isPumping: false };

function sha256(buffer) {
  const K = [];
  const H = [];
  const prime = (n) => {
    for (let d = 2; d * d <= n; d++) if (n % d === 0) return false;
    return true;
  };
  for (let n = 2, found = 0; found < 64; n++)
    if (prime(n)) {
      if (found < 8) H[found] = ((Math.sqrt(n) % 1) * 2 ** 32) | 0;
      K[found++] = ((Math.cbrt(n) % 1) * 2 ** 32) | 0;
    }
  const input = new Uint8Array(buffer);
  const length = ((input.length + 9 + 63) >> 6) << 6;
  const bytes = new Uint8Array(length);
  bytes.set(input);
  bytes[input.length] = 0x80;
  const view = new DataView(bytes.buffer);
  view.setUint32(length - 4, input.length * 8);
  view.setUint32(length - 8, Math.floor((input.length * 8) / 2 ** 32));
  const w = new Int32Array(64);
  const rotate = (x, n) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 =
        rotate(w[i - 15], 7) ^ rotate(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 =
        rotate(w[i - 2], 17) ^ rotate(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 =
        (h +
          (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) +
          ((e & f) ^ (~e & g)) +
          K[i] +
          w[i]) |
        0;
      const t2 =
        ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) +
          ((a & b) ^ (a & c) ^ (b & c))) |
        0;
      [h, g, f, e, d, c, b, a] = [
        g,
        f,
        e,
        (d + t1) | 0,
        c,
        b,
        a,
        (t1 + t2) | 0,
      ];
    }
    for (const [i, value] of [a, b, c, d, e, f, g, h].entries())
      H[i] = (H[i] + value) | 0;
  }
  const out = new DataView(new ArrayBuffer(32));
  for (const [i, value] of H.entries()) out.setInt32(i * 4, value);
  return out.buffer;
}

const ARITY = [
  0, 2, 2, 1, 1, 3, 1, 2, 3, 2, 2, 2, 1, 1, 3, 1, 1, 2, 3, 2, 2, 2, 2, 1, 3, 4,
  2, 3,
];
const nodes = new Map();

function node(id) {
  let found = nodes.get(id);
  if (found == null) {
    found = {
      id,
      kind: "element",
      tag: "",
      attributes: new Map(),
      children: [],
      parent: null,
    };
    nodes.set(id, found);
  }
  return found;
}

Object.assign(node(0), { tag: "html" });
Object.assign(node(1), { tag: "body", parent: node(0) });
node(0).children.push(node(1));

function detach(child) {
  if (child.parent == null) return;
  const siblings = child.parent.children;
  siblings.splice(siblings.indexOf(child), 1);
  child.parent = null;
}

function apply(words, strings) {
  for (let at = 0; at < words.length;) {
    const code = words[at];
    const arity = ARITY[code];
    if (arity == null || arity === 0)
      throw new Error(`the VM host doesn't know op ${code}`);
    const args = words.slice(at + 1, at + 1 + arity);
    at += 1 + arity;
    if (code === 1 || code === 24)
      Object.assign(node(args[0]), {
        kind: "element",
        tag: strings[args[1]].toLowerCase(),
      });
    else if (code === 11) write(`vm sheet ${JSON.stringify(strings[args[1]])}`);
    else if (code === 2 || code === 3 || code === 4)
      node(args[0]).kind = ["text", "comment", "fragment"][code - 2];
    else if (code === 5) {
      const parent = node(args[0]);
      const moved = node(args[1]);
      const children =
        moved.kind === "fragment" ? [...moved.children] : [moved];
      for (const child of children) {
        detach(child);
        const anchor =
          args[2] === 0xff_ff_ff_ff
            ? -1
            : parent.children.indexOf(nodes.get(args[2]));
        if (anchor < 0) parent.children.push(child);
        else parent.children.splice(anchor, 0, child);
        child.parent = parent;
      }
    } else if (code === 6) detach(node(args[0]));
    else if (code === 13) {
      detach(node(args[0]));
      nodes.delete(args[0]);
    } else if (code === 8)
      node(args[0]).attributes.set(strings[args[1]], strings[args[2]]);
    else if (code === 9) node(args[0]).attributes.delete(strings[args[1]]);
  }
}

function compound(text) {
  const parts =
    text.match(/[#.]?[\w-]+|\*|\[[^\]]+\]|:[\w-]+(?:\([^)]*\))?/g) ?? [];
  if (parts.join("") !== text) return null;
  return (element) =>
    parts.every((part) => {
      if (part === "*") return true;
      if (part.startsWith("#"))
        return element.attributes.get("id") === part.slice(1);
      if (part.startsWith("."))
        return (element.attributes.get("class") ?? "")
          .split(/\s+/)
          .includes(part.slice(1));
      if (part.startsWith("[")) {
        const [, name, value] =
          /^\[\s*([\w-]+)\s*(?:=\s*["']?([^"'\]]*)["']?\s*)?\]$/.exec(part) ??
          [];
        if (name == null) return false;
        return value == null
          ? element.attributes.has(name)
          : element.attributes.get(name) === value;
      }
      if (part.startsWith(":")) return false;
      return element.tag === part.toLowerCase();
    });
}

function matcher(selector) {
  const alternatives = [];
  for (const alternative of selector.split(",")) {
    const steps = alternative
      .trim()
      .replace(/\s*>\s*/g, " > ")
      .split(/\s+/);
    const chain = [];
    let combinator = " ";
    for (const step of steps) {
      if (step === ">") {
        combinator = ">";
        continue;
      }
      const test = compound(step);
      if (test == null) return null;
      chain.push({ test, combinator });
      combinator = " ";
    }
    alternatives.push(chain);
  }
  const matchesChain = (element, chain, index) => {
    if (element.kind !== "element" || !chain[index].test(element)) return false;
    if (index === 0) return true;
    let parent = element.parent;
    while (parent != null) {
      if (matchesChain(parent, chain, index - 1)) return true;
      if (chain[index].combinator === ">") return false;
      parent = parent.parent;
    }
    return false;
  };
  return (element) =>
    alternatives.some((chain) =>
      matchesChain(element, chain, chain.length - 1),
    );
}

function query(scope, selector) {
  const test = matcher(selector);
  if (test == null) return [];
  const found = [];
  const walk = (parent) => {
    for (const child of parent.children) {
      if (test(child)) found.push(child.id);
      walk(child);
    }
  };
  walk(node(scope));
  return found;
}

function schedule(callback, delay, args, repeat) {
  const id = clock.next++;
  const wait = Math.max(Number(delay) || 0, 0);
  timers.set(id, {
    at: clock.now + wait,
    id,
    callback,
    args,
    repeat: repeat ? Math.max(wait, 1) : null,
  });
  if (!clock.isPumping) {
    clock.isPumping = true;
    pump(step, 0);
  }
  return id;
}

function step() {
  let next = null;
  for (const timer of timers.values())
    if (
      next == null ||
      timer.at < next.at ||
      (timer.at === next.at && timer.id < next.id)
    )
      next = timer;
  if (next == null || next.at > LIMIT) {
    clock.isPumping = false;
    write(`vm body ${JSON.stringify(document.body.getHTML())}`);
    return;
  }
  clock.now = Math.max(clock.now, next.at);
  if (next.repeat == null) timers.delete(next.id);
  else next.at = clock.now + next.repeat;
  pump(step, 0);
  if (typeof next.callback === "function") next.callback(...next.args);
}

globalThis.setTimeout = (callback, delay, ...args) =>
  schedule(callback, delay, args, false);
globalThis.setInterval = (callback, delay, ...args) =>
  schedule(callback, delay, args, true);
globalThis.clearTimeout = (id) => {
  timers.delete(id);
};
globalThis.clearInterval = clearTimeout;
globalThis.requestAnimationFrame = (callback) =>
  schedule(() => callback(clock.now), 16 - (clock.now % 16), [], false);
globalThis.cancelAnimationFrame = clearTimeout;
globalThis.queueMicrotask = (callback) => HermesInternal.enqueueJob(callback);
globalThis.performance = { now: () => clock.now };
globalThis.console = {
  log: write,
  info: write,
  debug() {},
  warn: (...args) => write("console.warn", ...args),
  error: (...args) => write("console.error", ...args),
};
globalThis.__nativium = {
  platform: "ios",
  name: "vm",
  app: "dev.nativium.vm",
  baseURL: "http://localhost/",
  url: "http://localhost/",
  languages: ["en-US"],
  apply,
  request(id, method, url, headers) {
    const { pathname, search } = new URL(url);
    const key = files[pathname + search] == null ? pathname : pathname + search;
    const file = files[key];
    if (file != null) write(`vm used ${key}`);
    write(
      `fetch ${method} ${pathname}${search} ${file == null ? 404 : 200} ${JSON.stringify(headers)}`,
    );
    schedule(
      () => {
        const host = globalThis.__nativium;
        const type = TYPES[pathname.slice(pathname.lastIndexOf(".") + 1)];
        host.responded(
          id,
          file == null ? 404 : 200,
          file == null ? "Not Found" : "OK",
          url,
          file?.headers ?? (type == null ? [] : [["content-type", type]]),
        );
        if (file != null) {
          const bytes = new Uint8Array(file.body.length);
          for (let index = 0; index < file.body.length; index++)
            bytes[index] = file.body.charCodeAt(index);
          host.received(id, bytes.buffer);
        }
        host.completed(id, null);
      },
      1,
      [],
      false,
    );
  },
  load(url) {
    const pathname = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "");
    const chunk = globalThis.__vmChunks?.[pathname];
    const file = files[pathname];
    if (chunk == null && file == null) return false;
    write(`vm used ${pathname}`);
    if (chunk == null) (0, eval)(file.body);
    else chunk();
    return true;
  },
  evaluate: (source) => (0, eval)(source),
  subtle(op, args) {
    if (op === "digest" && args[0] === "SHA-256") return [sha256(args[1])];
    throw new Error(`the VM host has no ${op}`);
  },
  randomBytes(length) {
    const bytes = new Uint8Array(length);
    for (let index = 0; index < length; index++)
      bytes[index] = Math.floor(Math.random() * 256);
    return bytes.buffer;
  },
  query,
  matches: (id, selector) => matcher(selector)?.(node(id)) ?? false,
  uncaught(error) {
    write(`Uncaught ${error?.stack ?? error}`);
  },
};
