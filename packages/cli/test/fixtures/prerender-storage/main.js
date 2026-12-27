const set = (name, value) => Reflect.set(globalThis, name, value);

const settled = (request) =>
  new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error));
  });

async function open() {
  const request = indexedDB.open("notes", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("notes");
  return settled(request);
}

function put(db, key, isCommitted) {
  const transaction = db.transaction("notes", "readwrite");
  transaction.objectStore("notes").put(1, key);
  if (isCommitted) transaction.commit();
}

async function writeLast() {
  const db = await open();
  const cache = await caches.open("pages");
  setTimeout(() => {
    localStorage.setItem("last", "1");
    Reflect.set(document, "cookie", "last=1; max-age=1000; path=/");
    put(db, "last", false);
    put(db, "last, with commit()", true);
    void cache.put("/last", new Response("1"));
    localStorage.setItem("ready", "1");
    if (location.search === "?itself") location.assign("https://other.test/");
  }, 50);
}

function prerender(url) {
  const script = document.createElement("script");
  script.type = "speculationrules";
  script.textContent = JSON.stringify({
    prerender: [{ urls: [url], eagerness: "immediate" }],
  });
  document.head.append(script);
  const wait = setInterval(() => {
    if (localStorage.getItem("ready") == null) return;
    clearInterval(wait);
    script.remove();
    set("isDropped", true);
  }, 1);
}

async function read() {
  const db = await open();
  const notes = db.transaction("notes").objectStore("notes");
  const keys = await settled(notes.getAllKeys());
  const cache = await caches.open("pages");
  const cached = await cache.keys();
  const found = {
    local: localStorage.getItem("last"),
    cookie: Reflect.get(document, "cookie"),
    keys,
    cached: cached.map(({ url }) => new URL(url).pathname),
  };
  set("found", JSON.stringify(found));
}

if (document.prerendering) void writeLast();
else {
  set("prerender", prerender);
  set("read", read);
  set("isReady", true);
}
