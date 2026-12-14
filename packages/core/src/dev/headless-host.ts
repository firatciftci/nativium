import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import vm from "node:vm";
import type { NativeCore } from "#headless-internals";
import type { Host, HostEnv, HostStorage } from "#host";
import { binding } from "#binding";
import { canvasRun } from "#headless-canvas";
import { codec, codecPush } from "#headless-codec";
import { HeadlessData } from "#headless-data";
import { loadFontFace } from "#headless-fonts";
import { headlessGL, headlessWebGPU, headlessWebRTC } from "#headless-gl";
import { hermesGlobals } from "#headless-globals";
import { HeadlessNatives } from "#headless-natives";
import { HeadlessPermissions } from "#headless-permissions";
import { randomBuffer, subtle } from "#headless-subtle";
import { fetchRelayed, spawnSync, syncCall } from "#headless-sync";
import { headlessTracks } from "#headless-tracks";
import { HeadlessWeb, nodeFetch, transfer } from "#headless-web";
import { HeadlessWorkers } from "#headless-workers";
import { imageSize } from "#image-size";
import { workerRuntime } from "#script-build";
import { withImports } from "#web/runtime-path";
import { analyzeScript } from "#web/script-parser";
import { CLIENT_PATH, HUB_PATH } from "./protocol.ts";

const native = binding as {
  Core: new () => NativeCore;
  a11yRoles: () => Array<string>;
};

const FRAME = 1000 / 60;
const DYNAMIC_IMPORT = /\bimport\s*\(/;
const EVENTS = 2;

function sqliteStorage(path: string): HostStorage & { close: () => void } {
  const database = new DatabaseSync(path);
  database.exec(
    "CREATE TABLE IF NOT EXISTS items (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  );
  const upsert = database.prepare(
    "INSERT INTO items (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
  );
  const remove = database.prepare("DELETE FROM items WHERE key = ?");
  return {
    load: () => {
      const items: Record<string, string> = {};
      for (const row of database.prepare("SELECT key, value FROM items").all())
        items[String(row.key)] = String(row.value);
      return JSON.stringify(items);
    },
    set: (key, value) => {
      if (value == null) remove.run(key);
      else upsert.run(key, value);
    },
    clear: () => {
      database.exec("DELETE FROM items");
    },
    close: () => {
      if (database.isOpen) database.close();
    },
  };
}

function runScript(source: string, context: vm.Context, file: string): void {
  const analysis = DYNAMIC_IMPORT.test(source) ? analyzeScript(source) : null;
  vm.runInContext(
    analysis == null ? source : withImports(source, analysis.imports),
    context,
    { filename: file },
  );
}

export class HeadlessHost {
  private workers: HeadlessWorkers | null = null;
  private readonly url: string;
  private readonly script: string | null;
  private page: string | null = null;
  private context: vm.Context | null = null;
  private readonly name: string;
  private env: HostEnv & { width: number; height: number };
  private socket: WebSocket | null = null;
  private readonly storage: ReturnType<typeof sqliteStorage>;
  private readonly cache: ReturnType<typeof sqliteStorage>;
  private readonly data: HeadlessData;
  private readonly session = new Map<string, Map<string, string>>();
  private onRejection: ((reason: unknown, promise: unknown) => void) | null =
    null;
  private readonly realms = new WeakSet<object>();
  private ticker: ReturnType<typeof setInterval> | null = null;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private generation = 0;
  private isDiscarded = false;
  web: HeadlessWeb | null = null;

  latency = 0;

  constructor(
    url: string,
    {
      name = "headless",
      storage = ":memory:",
      cache = ":memory:",
      data = ":memory:",
      script = null,
      ...env
    }: HostEnv & {
      name?: string;
      storage?: string;
      cache?: string;
      data?: string;
      script?: string | null;
    } = {},
  ) {
    this.url = url;
    this.script = script;
    this.name = name;
    this.env = { width: 390, height: 844, ...env };
    this.storage = sqliteStorage(storage);
    this.cache = sqliteStorage(cache);
    this.data = new HeadlessData(data);
  }

  private wake(core: NativeCore, host: Host): void {
    if (this.ticker != null || !core.animating()) return;
    this.ticker = setInterval(() => {
      if ((core.tick(performance.now()) & EVENTS) !== 0)
        host.animationEvents?.();
      if (core.animating() || this.ticker == null) return;
      clearInterval(this.ticker);
      this.ticker = null;
    }, FRAME);
  }

  private async connect(): Promise<{ source: string; socket: WebSocket }> {
    const response = await nodeFetch(new URL(CLIENT_PATH, this.url));
    if (!response.ok)
      throw new Error(`the dev client failed: ${response.status}`);
    const source = await response.text();
    const socket = new WebSocket(
      new URL(HUB_PATH, this.url.replace(/^http/, "ws")),
    );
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

  private stop(): void {
    this.generation++;
    if (this.ticker != null) clearInterval(this.ticker);
    this.ticker = null;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.socket?.close();
    this.socket = null;
    this.workers?.close();
    this.workers = null;
    if (this.onRejection != null)
      process.off("unhandledRejection", this.onRejection);
    this.onRejection = null;
  }

  private async restart(): Promise<void> {
    this.stop();
    const generation = this.generation;
    try {
      await this.start();
    } catch (error) {
      if (generation === this.generation) throw error;
    }
  }

  async start(): Promise<void> {
    const generation = this.generation;
    const core = new native.Core();
    core.setViewport(this.env);
    const { source, socket } =
      this.script == null
        ? await this.connect()
        : { source: readFileSync(this.script, "utf8"), socket: null };
    if (generation !== this.generation) {
      socket?.close();
      return;
    }
    this.socket = socket;
    const isCurrent = (): boolean => generation === this.generation;
    const requests = new Map<number, AbortController>();
    const images = new Map<number, string>();
    const sizeOf = async (src: string): Promise<[number, number] | null> => {
      try {
        const response = await nodeFetch(new URL(src, this.url));
        return response.ok
          ? imageSize(new Uint8Array(await response.arrayBuffer()))
          : null;
      } catch {
        return null;
      }
    };
    const loadImages = (target: Host): void => {
      const ids = core.query(0, "img[src]") ?? [];
      for (const id of ids) {
        const src = core.attribute(id, "src") ?? "";
        if (images.get(id) === src) continue;
        images.set(id, src);
        void (async () => {
          const size = await sizeOf(src);
          if (images.get(id) !== src) return;
          if (size == null) target.failed?.(id);
          else target.loaded?.(id, size[0], size[1]);
        })();
      }
    };
    const loadCssImages = (): void => {
      for (const url of core.wantedImages()) {
        void (async () => {
          let data: Uint8Array | null = null;
          try {
            const response = await fetch(new URL(url, this.page ?? this.url));
            if (response.ok)
              data = new Uint8Array(await response.arrayBuffer());
          } catch {}
          if (!isCurrent()) return;
          core.setImageData(url, data);
        })();
      }
    };
    const web = new HeadlessWeb(this.session, this.data);
    const natives = new HeadlessNatives(core, () => this.env, {
      modules: web.stubs(),
    });
    web.scale = this.env.scale ?? 3;
    web.wasDiscarded = this.isDiscarded;
    this.isDiscarded = false;
    this.web = web;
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
      canvas: canvasRun,
      gl: headlessGL,
      webgpu: headlessWebGPU,
      webrtc: headlessWebRTC,
      tracks: headlessTracks,
      name: this.name,
      baseURL: new URL("/", this.url).href,
      ...(this.page != null && { url: this.page }),
      viewport: () => [this.env.width, this.env.height],
      apply: (words, strings) => {
        core.apply(words, strings);
        loadImages(host);
        loadCssImages();
        this.wake(core, host);
        step();
      },
      native: (handle, name, method, props) => {
        const result = natives.call(handle, name, method, props);
        step();
        return result;
      },
      natives: natives.specs,
      permissions: new HeadlessPermissions(),
      animations: (request) => {
        const result = core.animations(request);
        loadCssImages();
        this.wake(core, host);
        return result;
      },
      text: (request) => core.text(request),
      fonts: () => core.fonts(),
      stats: () => {
        core.frame();
        return core.stats();
      },
      loadFont: (index) => {
        void loadFontFace(core, index, this.page ?? this.url).then(() => {
          host.fontsChanged?.();
        });
      },
      request: (id, method, url, headers, body, hasCredentials) => {
        const controller = new AbortController();
        requests.set(id, controller);
        void transfer(
          host,
          id,
          url,
          { method, headers, body },
          controller.signal,
          hasCredentials ? web.cookies : null,
        ).finally(() => requests.delete(id));
      },
      cookie: (url) => web.cookies.getCookieStringSync(url, { http: false }),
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
        requests.get(id)?.abort();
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
      storage: this.storage,
      cache: this.cache,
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
        if (this.env.width !== width || this.env.height !== height)
          host.resized?.();
      },
      send: (text) => socket?.send(text),
      load: (url) => {
        const { context } = this;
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
        if (!isCurrent()) return;
        this.page = url ?? this.page;
        void this.restart();
      },
    };
    const workers = new HeadlessWorkers({
      target: () => host,
      report: (error) => {
        host.uncaught?.(error);
      },
      source: workerRuntime,
      relay: async (call) =>
        fetchRelayed(call, call.hasCredentials ? web.cookies : null),
    });
    this.workers = workers;
    Object.assign(host, workers.host());
    natives.connect(host);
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
        hermesGlobals(report, () => false, this.timers),
      ),
    );
    const ContextPromise = vm.runInContext(
      "Promise",
      context,
    ) as PromiseConstructor;
    this.realms.add(ContextPromise);
    this.onRejection = (reason, promise) => {
      if (promise instanceof ContextPromise) report(reason);
      else if (!this.realms.has((promise as Promise<unknown>).constructor))
        throw reason;
    };
    process.on("unhandledRejection", this.onRejection);
    this.context = context;
    runScript(source, context, this.script ?? "nativium-client.js");
  }

  async discard(): Promise<void> {
    this.isDiscarded = true;
    await this.restart();
  }

  evaluate(code: string): unknown {
    if (this.context == null) throw new Error("the host has not started");
    return vm.runInContext(code, this.context);
  }

  close(): void {
    this.stop();
    this.storage.close();
    this.cache.close();
    this.data.close();
  }
}
