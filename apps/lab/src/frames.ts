import { one, press, stamp } from "./lib/dom.ts";

type Turnstile = {
  render: (target: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
};

const KEYS: Record<string, string> = {
  pass: "1x00000000000000000000AA",
  fail: "2x00000000000000000000AB",
  challenge: "3x00000000000000000000FF",
};
const SCRIPT =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SRCDOC = `<style>body{font:15px system-ui;margin:12px;color:#222}</style>
<p id="out">Waiting for the page</p>
<button id="hello">Say hello</button>
<input id="name" aria-label="Name">
<script>
  const out = document.getElementById("out");
  addEventListener("message", (event) => {
    out.textContent = "Got " + event.data + " from " + event.origin;
    event.source.postMessage("pong", "*");
  });
  document.getElementById("hello").onclick = () => parent.postMessage("hello", "*");
  parent.postMessage("ready", "*");
<\/script>`;

async function load(): Promise<Turnstile> {
  const found = Reflect.get(globalThis, "turnstile") as Turnstile | undefined;
  if (found != null) return found;
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.addEventListener("load", () => {
      resolve(Reflect.get(globalThis, "turnstile") as Turnstile);
    });
    script.addEventListener("error", () => {
      reject(new Error("Turnstile did not load"));
    });
    document.head.append(script);
  });
}

export default function frames(root: HTMLElement): () => void {
  const status = one(root, ".turnstile-status");
  const token = one(root, ".turnstile-token");
  const frame = one<HTMLIFrameElement>(root, ".message-frame");
  const list = one(root, ".frame-messages");
  const choices = [...root.querySelectorAll<HTMLElement>("[data-key]")];
  const messages: Array<string> = [];
  let widget: HTMLElement | null = null;
  let stop: (() => void) | null = null;

  const mount = async (sitekey: string): Promise<void> => {
    stop?.();
    const target = stamp(root, ".turnstile-template");
    widget?.replaceWith(target);
    if (widget == null) one(root, ".turnstile-template").after(target);
    widget = target;
    const widgetState: {
      api: Turnstile | null;
      id: string | null;
      isLive: boolean;
    } = { api: null, id: null, isLive: true };
    stop = () => {
      widgetState.isLive = false;
      const { api, id } = widgetState;
      if (api != null && id != null) api.remove(id);
    };
    try {
      const loaded = await load();
      if (!widgetState.isLive) return;
      widgetState.api = loaded;
      widgetState.id = loaded.render(target, {
        sitekey,
        callback: (value: string) => {
          token.textContent = `Token: ${value}`;
          status.textContent = "Passed";
        },
        "error-callback": () => {
          status.textContent = "Failed";
        },
      });
    } catch {
      status.textContent = "Failed";
    }
  };

  for (const choice of choices)
    choice.addEventListener("click", () => {
      const key = choice.dataset.key ?? "";
      for (const each of choices) press(each, each === choice);
      status.textContent = "Loading Turnstile";
      token.textContent = "Token: ";
      void mount(KEYS[key] ?? "");
    });

  const received = (event: MessageEvent<unknown>): void => {
    if (event.source !== frame.contentWindow) return;
    messages.push(`${String(event.data)} (${event.origin})`);
    list.textContent = `From the frame: ${messages.join(", ")}`;
  };
  window.addEventListener("message", received);
  frame.srcdoc = SRCDOC;
  one(root, ".ping").addEventListener("click", () => {
    frame.contentWindow?.postMessage("ping", "*");
  });
  return () => {
    stop?.();
    window.removeEventListener("message", received);
  };
}
