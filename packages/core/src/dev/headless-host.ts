import type { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import vm from "node:vm";
import { CookieJar } from "tough-cookie";
import type { NativeCore } from "#headless-internals";
import type { Host, HostEnv, HostStorage } from "#host";
import { binding } from "#binding";
import { headlessAudio } from "#headless-audio";
import { canvasRun } from "#headless-canvas";
import { codec, codecPush } from "#headless-codec";
import { HeadlessData, openDatabase } from "#headless-data";
import { loadFontFace, trackLoadPolicy } from "#headless-fonts";
import { headlessGL, headlessWebGPU, headlessWebRTC } from "#headless-gl";
import { hermesGlobals } from "#headless-globals";
import { HeadlessNatives } from "#headless-natives";
import { HeadlessPermissions } from "#headless-permissions";
import { headlessRecorder } from "#headless-recorder";
import { randomBuffer, subtle } from "#headless-subtle";
import { fetchRelayed, spawnSync, syncCall } from "#headless-sync";
import { headlessTracks } from "#headless-tracks";
import { cookieList, HeadlessWeb, nodeFetch, transfer } from "#headless-web";
import { HeadlessWorkers } from "#headless-workers";
import { imageSize } from "#image-size";
import { workerRuntime } from "#script-build";
import { isNewerFormat } from "#web/data-store";
import { withImports } from "#web/runtime-path";
import { analyzeScript } from "#web/script-parser";
import { CLIENT_PATH, ENGINE_URL } from "./protocol.ts";
import { hubURL } from "./token.ts";

const native = binding as {
  Core: new () => NativeCore;
  a11yRoles: () => Array<string>;
};

const FRAME = 1000 / 60;
const KEPT_MS = 30_000;
const LAST_WRITES_MS = 3000;
const hostListeners = new WeakSet<object>();
const DYNAMIC_IMPORT = /\bimport\s*\(/;
const EVENTS = 2;

function sqliteStorage(path: string): HostStorage & { close: () => void } {
  let opened: DatabaseSync | null = null;
  let version = 0;
  const database = (): DatabaseSync =>
    (opened ??= openDatabase(
      path,
      "CREATE TABLE IF NOT EXISTS items (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    ));
  const run = (sql: string, ...values: Array<string>): number =>
    Number(
      database()
        .prepare(sql)
        .run(...values).changes,
    );
  const save = (sql: string, ...values: Array<string>): void => {
    version++;
    try {
      run(sql, ...values);
    } catch (error) {
      if (!isNewerFormat(error)) throw error;
    }
  };
  return {
    load: () => {
      const items: Record<string, string> = {};
      for (const row of database()
        .prepare("SELECT key, value FROM items")
        .all())
        items[String(row.key)] = String(row.value);
      return JSON.stringify(items);
    },
    set: (key, value) => {
      if (value == null) save("DELETE FROM items WHERE key = ?", key);
      else
        save(
          "INSERT INTO items (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
          key,
          value,
        );
    },
    swap: (key, from, to) => {
      if (from == null && to == null)
        return (
          database().prepare("SELECT 1 FROM items WHERE key = ?").get(key) ==
          null
        );
      const changes =
        from == null
          ? run(
              "INSERT OR IGNORE INTO items (key, value) VALUES (?, ?)",
              key,
              to ?? "",
            )
          : to == null
            ? run("DELETE FROM items WHERE key = ? AND value = ?", key, from)
            : run(
                "UPDATE items SET value = ? WHERE key = ? AND value = ?",
                to,
                key,
                from,
              );
      if (changes === 0) return false;
      version++;
      return true;
    },
    clear: () => {
      save("DELETE FROM items");
    },
    version: () => version,
    close: () => {
      if (opened?.isOpen === true) opened.close();
    },
  };
}

const scripts = new Map<string, { source: string; script: vm.Script }>();

function runScript(source: string, context: vm.Context, file: string): void {
  const known = scripts.get(file);
  if (known?.source === source) {
    known.script.runInContext(context);
    return;
  }
  const analysis = DYNAMIC_IMPORT.test(source) ? analyzeScript(source) : null;
  const script = new vm.Script(
    analysis == null ? source : withImports(source, analysis.imports, file),
    { filename: file },
  );
  scripts.set(file, { source, script });
  script.runInContext(context);
}

type Run = {
  isAlive: boolean;
  page: string | null;
  isPrerender: boolean;
  workers: HeadlessWorkers | null;
  context: vm.Context | null;
  socket: WebSocket | null;
  onRejection: ((reason: unknown, promise: unknown) => void) | null;
  ticker: ReturnType<typeof setInterval> | null;
  timers: Set<ReturnType<typeof setTimeout>>;
  requests: Map<number, { controller: AbortController; isKept: boolean }>;
  web: HeadlessWeb | null;
  host: Host | null;
};

function newRun(page: string | null, isPrerender = false): Run {
  return {
    isAlive: true,
    page,
    isPrerender,
    workers: null,
    context: null,
    socket: null,
    onRejection: null,
    ticker: null,
    timers: new Set(),
    requests: new Map(),
    web: null,
    host: null,
  };
}

type Stores = {
  storage: ReturnType<typeof sqliteStorage>;
  cache: ReturnType<typeof sqliteStorage>;
  data: HeadlessData;
  cookies: CookieJar;
  modules: Map<string, string>;
  claims: Map<string, Run>;
  windows: Set<HeadlessHost>;
};

const FILE_TYPES: Record<string, string | undefined> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".txt": "text/plain",
};

export class HeadlessHost {
  private readonly url: string;
  private readonly script: string | null;
  private readonly engine: string | null;
  private run = newRun(null);
  private readonly prerenders = new Map<string, Run>();
  private readonly name: string;
  private env: HostEnv & { width: number; height: number };
  private readonly stores: Stores;
  private readonly session = new Map<string, Map<string, string>>();
  private readonly realms = new WeakSet<object>();
  private isDiscarded = false;
  private opened: { url: string; isLink: boolean } | null = null;

  latency = 0;

  constructor(
    url: string,
    {
      name = "headless",
      storage = ":memory:",
      cache = ":memory:",
      data = ":memory:",
      script = null,
      engine = null,
      stores = null,
      ...env
    }: HostEnv & {
      name?: string;
      storage?: string;
      cache?: string;
      data?: string;
      script?: string | null;
      engine?: string | null;
      stores?: Stores | null;
    } = {},
  ) {
    this.url = url;
    this.script = script;
    this.engine = engine;
    this.name = name;
    this.env = { width: 390, height: 844, ...env };
    this.stores = stores ?? {
      storage: sqliteStorage(storage),
      cache: sqliteStorage(cache),
      data: new HeadlessData(data),
      cookies: new CookieJar(),
      modules: new Map(),
      claims: new Map(),
      windows: new Set(),
    };
    this.stores.windows.add(this);
  }

  private loadFont(
    run: Run,
    core: NativeCore,
    host: Host,
    index: number,
  ): void {
    void loadFontFace(core, index, run.page ?? this.url, host).then(() => {
      if (run.isAlive) host.fontsChanged?.();
    });
  }

  private wake(run: Run, core: NativeCore, host: Host): void {
    for (const index of core.wantedFonts())
      this.loadFont(run, core, host, index);
    if (run.ticker != null || !core.animating() || !run.isAlive) return;
    run.ticker = setInterval(() => {
      if ((core.tick(performance.now()) & EVENTS) !== 0)
        host.animationEvents?.();
      if (core.animating() || run.ticker == null) return;
      clearInterval(run.ticker);
      run.ticker = null;
    }, FRAME);
  }

  private bundledFile(address: string): string | null {
    if (this.script == null) return null;
    const { origin, pathname } = new URL(address);
    if (origin !== new URL(this.url).origin) return null;
    const folder = path.dirname(path.resolve(this.script));
    const file = path.join(folder, decodeURIComponent(pathname));
    const isFile =
      file.startsWith(folder + path.sep) &&
      statSync(file, { throwIfNoEntry: false })?.isFile() === true;
    return isFile ? file : null;
  }

  private async pictureAt(
    address: string,
    base: string,
  ): Promise<Uint8Array | null> {
    try {
      const { href } = new URL(address, base);
      const file = this.bundledFile(href);
      if (file != null) return new Uint8Array(readFileSync(file));
      const response = await nodeFetch(href);
      return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
    } catch {
      return null;
    }
  }

  private async connect(): Promise<{ source: string; socket: WebSocket }> {
    const response = await nodeFetch(new URL(CLIENT_PATH, this.url));
    if (!response.ok)
      throw new Error(`the dev client failed: ${response.status}`);
    const source = await response.text();
    const socket = new WebSocket(hubURL(this.url));
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener(
        "error",
        () => reject(new Error("the hub refused")),
        { once: true },
      );
    });
    return { source, socket };
  }

  private stop(run: Run): void {
    run.isAlive = false;
    if (run.ticker != null) clearInterval(run.ticker);
    run.ticker = null;
    for (const timer of run.timers) clearTimeout(timer);
    run.timers.clear();
    for (const { controller, isKept } of run.requests.values())
      if (isKept) setTimeout(() => controller.abort(), KEPT_MS).unref();
      else controller.abort();
    run.requests.clear();
    run.socket?.close();
    run.socket = null;
    run.workers?.close();
    run.workers = null;
    if (run.onRejection != null)
      process.off("unhandledRejection", run.onRejection);
    run.onRejection = null;
  }

  private async finishWrites({ host }: Run): Promise<void> {
    const end = performance.now() + LAST_WRITES_MS;
    do await new Promise((resolve) => setImmediate(resolve));
    while (performance.now() < end && host?.finishWrites?.() === true);
  }

  private drop(run: Run): void {
    this.stop(run);
    void this.finishWrites(run);
  }

  private async restart(page: string | null): Promise<void> {
    const left = this.run;
    this.stop(left);
    for (const run of this.prerenders.values()) this.drop(run);
    this.prerenders.clear();
    const run = newRun(page);
    this.run = run;
    try {
      await this.finishWrites(left);
      await this.launch(run);
    } catch (error) {
      if (run.isAlive) throw error;
    }
  }

  private prerender(url: string): void {
    if (this.prerenders.has(url)) return;
    const run = newRun(url, true);
    this.prerenders.set(url, run);
    void this.launchPrerender(url, run);
  }

  private async launchPrerender(url: string, run: Run): Promise<void> {
    try {
      await this.launch(run);
    } catch {
      this.cancelPrerender(url);
    }
  }

  private cancelPrerender(url: string): void {
    const run = this.prerenders.get(url);
    if (run == null) return;
    this.prerenders.delete(url);
    this.drop(run);
  }

  private activate(url: string): boolean {
    const run = this.prerenders.get(url);
    if (run?.host?.activate == null) return false;
    this.prerenders.delete(url);
    this.drop(this.run);
    for (const other of this.prerenders.values()) this.drop(other);
    this.prerenders.clear();
    run.isPrerender = false;
    this.run = run;
    run.host.activate();
    return true;
  }

  private async launch(run: Run): Promise<void> {
    const core = new native.Core();
    core.setViewport(this.env);
    const { source, socket } =
      this.script == null
        ? await this.connect()
        : { source: readFileSync(this.script, "utf8"), socket: null };
    if (!run.isAlive) {
      socket?.close();
      return;
    }
    run.socket = socket;
    const isCurrent = (): boolean => run.isAlive;
    const { claims } = this.stores;
    const isClaimed = (name: string): boolean =>
      claims.get(name)?.isAlive === true;
    const { requests } = run;
    const images = new Map<number, string>();
    const sizeOf = async (
      src: string,
    ): Promise<[number, number, number] | null> => {
      const picture = await this.pictureAt(src, this.url);
      try {
        return picture == null ? null : imageSize(picture);
      } catch {
        return null;
      }
    };
    const loadImages = (target: Host): void => {
      const sources: Array<[number, string]> = Array.from(
        core.query(0, "img[src]") ?? [],
        (id) => [id, core.attribute(id, "src") ?? ""],
      );
      for (const { node, url } of core.replacedImages())
        sources.push([node, url]);
      for (const [id, src] of sources) {
        if (images.get(id) === src) continue;
        images.set(id, src);
        void (async () => {
          const size = await sizeOf(src);
          if (images.get(id) !== src) return;
          if (size == null) target.failed?.(id);
          else target.loaded?.(id, size[0], size[1], -1, -1, -1, size[2]);
        })();
      }
    };
    const loadCssImages = (): void => {
      for (const url of core.wantedImages()) {
        void (async () => {
          const data = await this.pictureAt(url, run.page ?? this.url);
          if (isCurrent()) core.setImageData(url, data);
        })();
      }
    };
    const web = new HeadlessWeb(
      this.session,
      this.stores.data,
      this.stores.cookies,
    );
    const natives = new HeadlessNatives(core, () => this.env, {
      modules: web.stubs(),
    });
    web.scale = this.env.scale ?? 3;
    web.wasDiscarded = this.isDiscarded;
    this.isDiscarded = false;
    run.web = web;
    const { opened } = this;
    this.opened = null;
    if (opened != null)
      web.launches.pending.push(web.launches.record(opened.url, opened));
    let isStepping = false;
    const step = (): void => {
      if (isStepping) return;
      isStepping = true;
      setTimeout(() => {
        isStepping = false;
        if (natives.step()) step();
      }, 0);
    };
    const host: Host = {
      platform: "headless",
      heldModules: () => [...this.stores.modules.keys()],
      moduleCode: (key) => this.stores.modules.get(key) ?? null,
      keepModule: (key, code) => {
        this.stores.modules.set(key, code);
      },
      canvas: canvasRun,
      gl: headlessGL,
      webgpu: headlessWebGPU,
      webrtc: headlessWebRTC,
      tracks: headlessTracks,
      audio: headlessAudio,
      recorder: headlessRecorder,
      name: this.name,
      baseURL: new URL("/", this.url).href,
      ...(run.page != null && { url: run.page }),
      ...(run.isPrerender && { prerendering: true }),
      prerender: (url) => {
        if (run === this.run) this.prerender(url);
      },
      cancelPrerender: (url) => {
        if (run === this.run || url === run.page) this.cancelPrerender(url);
      },
      viewport: () => [this.env.width, this.env.height],
      apply: (words, strings) => {
        if (!core.apply(words, strings)) return false;
        loadImages(host);
        loadCssImages();
        this.wake(run, core, host);
        step();
        return true;
      },
      natives: natives.specs,
      permissions: new HeadlessPermissions(),
      animations: (request) => {
        const result = core.animations(request);
        loadCssImages();
        this.wake(run, core, host);
        return result;
      },
      text: (request) => core.text(request),
      fonts: () => core.fonts(),
      stats: () => {
        core.frame();
        return core.stats();
      },
      loadFont: (index) => {
        this.loadFont(run, core, host, index);
      },
      request: (id, method, url, headers, body, hasCredentials, keepalive) => {
        const controller = new AbortController();
        const entry = { controller, isKept: keepalive != null };
        requests.set(id, entry);
        const file = method === "GET" ? this.bundledFile(url) : null;
        if (file != null) {
          setTimeout(() => {
            if (!requests.delete(id)) return;
            const body = readFileSync(file);
            const type =
              FILE_TYPES[path.extname(file)] ?? "application/octet-stream";
            host.responded?.(id, 200, "OK", url, [["content-type", type]]);
            host.received?.(id, Uint8Array.from(body).buffer);
            host.completed?.(id, null);
          }, 0);
          return;
        }
        void transfer(
          host,
          id,
          url,
          { method, headers, body },
          controller.signal,
          hasCredentials ? web.cookies : null,
          keepalive == null
            ? null
            : {
                state: keepalive,
                cookies: web.cookies,
                isAlive: isCurrent,
                answered: () => {
                  entry.isKept = false;
                },
              },
        ).finally(() => requests.delete(id));
      },
      cookie: (url) => web.cookies.getCookieStringSync(url, { http: false }),
      cookieList: (url) => cookieList(web.cookies, url),
      setCookie: (url, line) => {
        web.cookies.setCookieSync(line, url, {
          http: false,
          loose: true,
          ignoreError: true,
        });
      },
      requestSync: (method, url, headers, body, timeout, hasCredentials) => {
        const { json, data } = spawnSync(
          syncCall(method, url, headers, body, timeout, hasCredentials),
          hasCredentials ? web.cookies : null,
        );
        return [json, data];
      },
      cancelRequest: (id) => {
        requests.get(id)?.controller.abort();
        web.cancel(id);
      },
      rect: (id) => core.rect(id),
      scrollSize: (id) => core.scrollSize(id),
      svgQuery: (id, op, text, args) => core.svgQuery(id, op, text, args),
      hitTest: (x, y) => core.hitTest(x, y),
      layout: () => core.layout(),
      a11y: () => {
        const bytes = core.a11yTree();
        return bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        );
      },
      a11yRoles: () => native.a11yRoles(),
      focusOrder: () => core.a11yFocusOrder(),
      computed: (id, property) => core.computed(id, property),
      query: (scope, selector) => core.query(scope, selector),
      matches: (id, selector, scope) => core.matches(id, selector, scope),
      mediaMatches: (query, scope) => core.mediaMatches(query, scope),
      beginPrint: (scope) => {
        const margin = 96 / 2.54;
        core.beginPrint(
          816,
          1056,
          [margin, margin, margin, margin],
          scope === 0xff_ff_ff_ff ? null : scope,
        );
      },
      endPrint: () => {
        core.endPrint();
      },
      drag: (x, y, toX, toY, duration) => {
        const id = core.hitTest(x, y);
        if (id == null) return;
        const steps = Math.max(2, Math.trunc(duration / 16));
        core.press(id);
        host.dispatch?.(id, "pointerdown", x, y);
        for (let step = 1; step <= steps; step++) {
          const progress = step / steps;
          const type = step < steps ? "pointermove" : "pointerup";
          if (step === steps) core.press(null);
          host.dispatch?.(
            id,
            type,
            x + (toX - x) * progress,
            y + (toY - y) * progress,
          );
        }
      },
      tap: (x, y, surface) => {
        const id =
          surface == null
            ? core.hitTest(x, y)
            : core.hitTestSurface(surface, x, y);
        if (id == null) return;
        core.press(id);
        host.dispatch?.(id, "pointerdown", x, y);
        core.press(null);
        host.dispatch?.(id, "pointerup", x, y);
        host.dispatch?.(id, "click", x, y);
      },
      storage: this.stores.storage,
      cache: this.stores.cache,
      claim: (name) => {
        if (isClaimed(name)) return false;
        claims.set(name, run);
        return true;
      },
      isClaimed,
      release: (name) => {
        if (claims.get(name) === run) claims.delete(name);
      },
      randomBytes: randomBuffer,
      subtle,
      codec,
      codecPush,
      scrollTo: (id, x, y) => {
        const [minX = 0, minY = 0, maxX = 0, maxY = 0] = (
          core.scroll(id) ?? []
        ).slice(5);
        const left = Math.max(minX, Math.min(x, maxX));
        const top = Math.max(minY, Math.min(y, maxY));
        core.setScroll(id, left, top);
        host.scrolled?.(id, left, top);
      },
      setEnv: (env) => {
        const { width, height } = this.env;
        this.env = { ...this.env, ...env };
        core.setViewport(this.env);
        host.environmentChanged?.(
          this.env.width !== width || this.env.height !== height,
        );
      },
      send: (text) => socket?.send(text),
      load: (url) => {
        const { context } = run;
        if (url === ENGINE_URL) {
          if (context == null || this.engine == null) return false;
          runScript(readFileSync(this.engine, "utf8"), context, this.engine);
          return true;
        }
        if (context == null || this.script == null) return false;
        const file = path.join(
          path.dirname(this.script),
          path.normalize(new URL(url).pathname),
        );
        if (!existsSync(file)) return false;
        runScript(readFileSync(file, "utf8"), context, file);
        return true;
      },
      reload: (url) => {
        if (!isCurrent() || run !== this.run) return;
        if (url != null && this.activate(url)) return;
        void this.restart(url ?? run.page);
      },
    };
    trackLoadPolicy(host);
    const workers = new HeadlessWorkers({
      target: () => host,
      report: (error) => {
        host.uncaught?.(error);
      },
      source: workerRuntime,
      relay: async (call) =>
        fetchRelayed(call, call.hasCredentials ? web.cookies : null),
    });
    run.workers = workers;
    Object.assign(host, workers.host());
    web.connect(host, (name, event, detail) =>
      natives.isBound(name) ? natives.emit(name, event, detail) : null,
    );
    socket?.addEventListener("message", (event: MessageEvent<string>) => {
      setTimeout(() => {
        if (isCurrent()) host.receive?.(event.data);
      }, this.latency);
    });
    const globals: Record<string, unknown> = { __nativium: host };
    const report = (error: unknown): void => {
      (globals.console as Console).error("Uncaught", error);
    };
    const context = vm.createContext(
      Object.assign(
        globals,
        hermesGlobals(report, () => !run.isAlive, run.timers),
      ),
    );
    const ContextPromise = vm.runInContext(
      "Promise",
      context,
    ) as PromiseConstructor;
    this.realms.add(ContextPromise);
    run.onRejection = (reason, promise) => {
      if (promise instanceof ContextPromise) report(reason);
      else if (
        !this.realms.has((promise as Promise<unknown>).constructor) &&
        process
          .listeners("unhandledRejection")
          .every((listener) => hostListeners.has(listener))
      )
        throw reason;
    };
    hostListeners.add(run.onRejection);
    process.on("unhandledRejection", run.onRejection);
    run.host = host;
    run.context = context;
    runScript(source, context, this.script ?? "nativium-client.js");
  }

  get pendingRequests(): number {
    return this.run.requests.size;
  }

  get web(): HeadlessWeb | null {
    return this.run.web;
  }

  async start(): Promise<void> {
    await this.launch(this.run);
  }

  async open(url: string, { isLink = true } = {}): Promise<void> {
    this.opened = { url, isLink };
    await this.restart(url);
  }

  async openWindow(url = this.url): Promise<HeadlessHost> {
    const window = new HeadlessHost(url, {
      ...this.env,
      name: this.name,
      script: this.script,
      engine: this.engine,
      stores: this.stores,
    });
    await window.start();
    return window;
  }

  async discard(): Promise<void> {
    this.isDiscarded = true;
    await this.restart(this.run.page);
  }

  evaluate(code: string): unknown {
    const { context } = this.run;
    if (context == null) throw new Error("the host has not started");
    return vm.runInContext(code, context);
  }

  close(): void {
    this.stop(this.run);
    for (const run of this.prerenders.values()) this.stop(run);
    this.prerenders.clear();
    this.stores.windows.delete(this);
    if (this.stores.windows.size > 0) return;
    this.stores.storage.close();
    this.stores.cache.close();
    this.stores.data.close();
  }
}
