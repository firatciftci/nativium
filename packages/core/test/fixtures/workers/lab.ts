type Scope = {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((...args: Array<unknown>) => unknown) | null;
  postMessage: (message: unknown, transfer?: Array<Transferable>) => void;
  close: () => void;
  name: string;
};

const scope = globalThis as unknown as Scope;
const held: Array<unknown> = [];

function synchronous(base: string): Array<unknown> {
  const out: Array<unknown> = [];
  const run = (label: string, body: () => unknown): void => {
    try {
      out.push([label, body()]);
    } catch (error) {
      out.push([
        label,
        `${(error as Error).name}: ${(error as Error).message}`,
      ]);
    }
  };
  const trace = (xhr: XMLHttpRequest): Array<string> => {
    const events: Array<string> = [];
    for (const type of [
      "readystatechange",
      "loadstart",
      "progress",
      "load",
      "loadend",
      "error",
      "timeout",
    ])
      xhr.addEventListener(type, (event) => {
        events.push(
          event instanceof ProgressEvent
            ? `${type}:${xhr.readyState}:${event.loaded}/${event.total}/${event.lengthComputable}`
            : `${type}:${xhr.readyState}`,
        );
      });
    for (const type of ["loadstart", "progress", "load", "loadend"])
      xhr.upload.addEventListener(type, () => {
        events.push(`upload.${type}`);
      });
    return events;
  };
  run("get", () => {
    const xhr = new XMLHttpRequest();
    const events = trace(xhr);
    xhr.open("GET", `${base}/echo`, false);
    xhr.send();
    return [
      xhr.status,
      xhr.statusText,
      xhr.responseText,
      xhr.getResponseHeader("x-test"),
      xhr.responseURL.replace(base, ""),
      events,
    ];
  });
  run("post", () => {
    const xhr = new XMLHttpRequest();
    const events = trace(xhr);
    xhr.open("POST", `${base}/echo`, false);
    xhr.setRequestHeader("x-custom", "1");
    xhr.send("hello");
    return [xhr.status, xhr.responseText, events];
  });
  run("redirect", () => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", `${base}/redirect`, false);
    xhr.send();
    return [xhr.status, xhr.responseURL.replace(base, "")];
  });
  run("missing", () => {
    const xhr = new XMLHttpRequest();
    const events = trace(xhr);
    xhr.open("GET", `${base}/missing`, false);
    xhr.send();
    return [xhr.status, xhr.statusText, xhr.responseText, events];
  });
  run("unreachable", () => {
    const xhr = new XMLHttpRequest();
    const events = trace(xhr);
    xhr.open("GET", "http://127.0.0.1:1/x", false);
    xhr.send();
    return [xhr.readyState, events];
  });
  run("timeout", () => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", `${base}/slow`, false);
    xhr.timeout = 100;
    xhr.send();
    return "sent";
  });
  run("json", () => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", `${base}/echo`, false);
    xhr.responseType = "json";
    xhr.send();
    return xhr.response;
  });
  run("abort", () => {
    const xhr = new XMLHttpRequest();
    xhr.addEventListener("readystatechange", () => {
      if (xhr.readyState === 4) xhr.abort();
    });
    xhr.open("GET", `${base}/echo`, false);
    xhr.send();
    return xhr.readyState;
  });
  run("twice", () => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", `${base}/echo`, false);
    xhr.send();
    xhr.send();
    return "sent";
  });
  return out;
}

function answer(event: MessageEvent<{ op: string; value?: unknown }>): void {
  const { op, value } = event.data;
  switch (op) {
    case "echo": {
      scope.postMessage(value);
      break;
    }
    case "transfer": {
      const bytes = new Uint8Array(value as ArrayBuffer);
      bytes[0] = 42;
      scope.postMessage(bytes.buffer, [bytes.buffer]);
      scope.postMessage((value as ArrayBuffer).byteLength);
      break;
    }
    case "throw": {
      throw new Error(String(value));
    }
    case "handled": {
      scope.onerror = () => true;
      throw new Error(String(value));
    }
    case "spin": {
      scope.postMessage("spinning");
      for (;;) held.length = 0;
    }
    case "port": {
      const [port] = event.ports;
      if (port == null) return;
      port.onmessage = (message: MessageEvent<number>) => {
        port.postMessage(message.data * 2);
      };
      break;
    }
    case "channel": {
      const channel = new MessageChannel();
      held.push(channel);
      channel.port1.onmessage = (message: MessageEvent<string>) => {
        channel.port1.postMessage(`${message.data}!`);
      };
      scope.postMessage("port", [channel.port2]);
      break;
    }
    case "close": {
      scope.postMessage("closing");
      scope.close();
      scope.postMessage("after close");
      setTimeout(() => {
        scope.postMessage("timer after close");
      }, 0);
      for (const end = performance.now() + 5; performance.now() < end;);
      break;
    }
    case "broadcast": {
      const channel = new BroadcastChannel(String(value));
      held.push(channel);
      channel.onmessage = (message: MessageEvent<string>) => {
        channel.postMessage(`worker heard ${message.data}`);
      };
      scope.postMessage("listening");
      break;
    }
    case "fetch": {
      void fetch(String(value))
        .then(async (response) => response.text())
        .then((text) => {
          scope.postMessage(text);
        });
      break;
    }
    case "sync": {
      scope.postMessage(synchronous(String(value)));
      break;
    }
    case "cookies": {
      const base = String(value);
      const send = (path: string, isCredentialed: boolean): string => {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", `${base}${path}`, false);
        xhr.withCredentials = isCredentialed;
        xhr.send();
        return xhr.responseText;
      };
      const sent = [
        send("/set?name=w", false),
        send("/echo", true),
        send("/set?name=w", true),
        send("/echo", false),
        send("/echo", true),
      ];
      void fetch(`${base}/echo`, { credentials: "include" })
        .then(async (response) => response.text())
        .then((text) => {
          scope.postMessage([...sent, text]);
        });
      break;
    }
    case "scope": {
      scope.postMessage({
        name: scope.name,
        href: location.href,
        isScope:
          globalThis instanceof
          (Reflect.get(globalThis, "WorkerGlobalScope") as typeof EventTarget),
        isScopePrototype:
          Object.getPrototypeOf(globalThis) ===
          (
            Reflect.get(globalThis, "DedicatedWorkerGlobalScope") as {
              prototype: object;
            }
          ).prototype,
        isEventTarget: globalThis instanceof EventTarget,
        tag: Object.prototype.toString.call(globalThis),
        hasDocument: "document" in globalThis,
        hasStorage: "localStorage" in globalThis,
        language: navigator.language,
        random: crypto.getRandomValues(new Uint8Array(4)).length,
        encoded: new TextEncoder().encode("hé").length,
        url: new URL("a/b", "https://example.com/x/").href,
      });
      break;
    }
    default: {
      scope.postMessage(`unknown ${op}`);
    }
  }
}

scope.onmessage = answer;
