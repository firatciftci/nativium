import type { Message } from "#dev/protocol";
import { host } from "#host";
import { cssCommand, Styles } from "./css.ts";
import { domCommand, Nodes } from "./dom.ts";
import { Emulation } from "./emulation.ts";
import { Network } from "./network.ts";
import { Objects } from "./objects.ts";
import { Overlay, overlayCommand } from "./overlay.ts";
import { Runtime, watchConsole } from "./runtime.ts";
import { Screencast } from "./screencast.ts";
import { snapshotCommand } from "./snapshot.ts";

type Request = { id: number; method: string; params?: Record<string, unknown> };

const QUIET = new Set([
  "Inspector.enable",
  "Log.enable",
  "Log.disable",
  "Log.startViolationsReport",
  "Network.setAttachDebugStack",
  "Network.clearAcceptedEncodingsOverride",
  "Network.setBlockedURLs",
  "Network.emulateNetworkConditions",
  "Network.setCacheDisabled",
  "Network.setExtraHTTPHeaders",
  "Page.enable",
  "Page.disable",
  "Page.setLifecycleEventsEnabled",
  "Page.setAdBlockingEnabled",
  "Page.setBypassCSP",
  "Target.setAutoAttach",
  "Target.setDiscoverTargets",
  "Target.setRemoteLocations",
  "Emulation.setEmulatedVisionDeficiency",
  "Emulation.setFocusEmulationEnabled",
  "Emulation.setTouchEmulationEnabled",
  "Emulation.setEmitTouchEventsForMouse",
  "Emulation.setAutoDarkModeOverride",
  "Audits.enable",
  "ServiceWorker.enable",
  "Autofill.enable",
  "Autofill.setAddresses",
  "DOMStorage.enable",
  "Database.enable",
  "IndexedDB.enable",
  "CacheStorage.enable",
  "Animation.enable",
  "LayerTree.enable",
  "Performance.enable",
  "Profiler.enable",
  "HeapProfiler.enable",
  "Debugger.setAsyncCallStackDepth",
  "Debugger.setBlackboxPatterns",
  "Debugger.setPauseOnExceptions",
]);

function send(session: number, payload: object): void {
  const message: Message = {
    channel: "inspect",
    session,
    message: JSON.stringify(payload),
  };
  host().send?.(JSON.stringify(message));
}

function frame(): object {
  return {
    id: "main",
    loaderId: "main",
    url: location.href,
    domainAndRegistry: "",
    securityOrigin: location.origin,
    mimeType: "text/html",
    adFrameStatus: { adFrameType: "none" },
    secureContextType: "Secure",
    crossOriginIsolatedContextType: "NotIsolated",
    gatedAPIFeatures: [],
  };
}

function reload(): void {
  const native = host();
  if (native.reload != null) native.reload();
  else location.reload();
}

function pageCommand(method: string): object | undefined {
  switch (method) {
    case "getFrameTree": {
      return { frameTree: { frame: frame() } };
    }
    case "getResourceTree": {
      return { frameTree: { frame: frame(), resources: [] } };
    }
    case "getNavigationHistory": {
      return {
        currentIndex: 0,
        entries: [
          {
            id: 0,
            url: location.href,
            userTypedURL: location.href,
            title: document.title,
            transitionType: "typed",
          },
        ],
      };
    }
    case "reload": {
      setTimeout(reload, 0);
      return {};
    }
    case "addScriptToEvaluateOnNewDocument": {
      return { identifier: "1" };
    }
    case "getLayoutMetrics": {
      const viewport = {
        pageX: scrollX,
        pageY: scrollY,
        clientWidth: innerWidth,
        clientHeight: innerHeight,
      };
      return {
        cssLayoutViewport: viewport,
        cssVisualViewport: {
          offsetX: 0,
          offsetY: 0,
          ...viewport,
          scale: 1,
          zoom: 1,
        },
        cssContentSize: {
          x: 0,
          y: 0,
          width: document.documentElement.scrollWidth,
          height: document.documentElement.scrollHeight,
        },
      };
    }
    default: {
      return undefined;
    }
  }
}

class Session {
  private readonly objects = new Objects();
  private readonly nodes: Nodes;
  private readonly styles: Styles;
  private readonly overlay: Overlay;
  private readonly runtime: Runtime;
  private readonly network: Network;
  private readonly screencast: Screencast;
  private readonly emulation: Emulation;
  private readonly id: number;

  constructor(id: number) {
    this.id = id;
    const emit = (method: string, params: object): void => {
      send(this.id, { method, params });
    };
    this.nodes = new Nodes(emit);
    this.styles = new Styles(this.nodes, emit);
    this.overlay = new Overlay(emit);
    this.runtime = new Runtime(this.objects, emit);
    this.network = new Network(emit);
    this.screencast = new Screencast(emit);
    this.emulation = new Emulation();
  }

  private async dispatch(
    method: string,
    params: Record<string, unknown>,
  ): Promise<object | undefined> {
    if (QUIET.has(method)) return {};
    const dot = method.indexOf(".");
    const domain = method.slice(0, dot);
    const name = method.slice(dot + 1);
    switch (domain) {
      case "Runtime": {
        return this.runtime.command(name, params);
      }
      case "DOM": {
        return domCommand(this.nodes, this.objects, name, params);
      }
      case "CSS": {
        return cssCommand(this.styles, this.nodes, name, params);
      }
      case "Overlay": {
        return overlayCommand(
          this.overlay,
          this.nodes,
          this.objects,
          name,
          params,
        );
      }
      case "Page": {
        return this.page(name);
      }
      case "Network": {
        return this.network.command(name, params);
      }
      case "DOMSnapshot": {
        return snapshotCommand(name, params);
      }
      case "Emulation": {
        return this.emulation.command(name, params);
      }
      default: {
        return undefined;
      }
    }
  }

  private page(method: string): object | undefined {
    switch (method) {
      case "startScreencast": {
        this.screencast.start();
        return {};
      }
      case "screencastFrameAck": {
        this.screencast.acknowledge();
        return {};
      }
      case "stopScreencast": {
        this.screencast.stop();
        return {};
      }
      default: {
        return pageCommand(method);
      }
    }
  }

  async handle(request: Request): Promise<void> {
    try {
      const result = await this.dispatch(request.method, request.params ?? {});
      if (result == null)
        send(this.id, {
          id: request.id,
          error: { code: -32_601, message: `'${request.method}' wasn't found` },
        });
      else send(this.id, { id: request.id, result });
    } catch (error) {
      send(this.id, {
        id: request.id,
        error: {
          code: -32_000,
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  thrown(error: unknown, text: string): void {
    this.runtime.thrown(error, text);
  }

  close(): void {
    this.overlay.close();
    this.nodes.close();
    this.runtime.close();
    this.network.close();
    this.screencast.stop();
  }
}

const sessions = new Map<number, Session>();
const errors = { isWatched: false };

function watchErrors(): void {
  if (errors.isWatched) return;
  errors.isWatched = true;
  addEventListener("error", (event) => {
    for (const session of sessions.values())
      session.thrown(event.error, "Uncaught");
  });
  addEventListener("unhandledrejection", (event) => {
    for (const session of sessions.values())
      session.thrown(event.reason, "Uncaught (in promise)");
  });
}

watchConsole();

export function inspect(id: number, text: string | undefined): void {
  if (text == null) {
    sessions.get(id)?.close();
    sessions.delete(id);
    return;
  }
  watchErrors();
  let session = sessions.get(id);
  if (session == null) {
    session = new Session(id);
    sessions.set(id, session);
  }
  void session.handle(JSON.parse(text) as Request);
}
