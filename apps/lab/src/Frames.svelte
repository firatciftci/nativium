<script lang="ts">
  import type { Attachment } from "svelte/attachments";
  import Button from "#lib/components/ui/button.svelte";

  type Turnstile = {
    render: (target: HTMLElement, options: Record<string, unknown>) => string;
    remove: (id: string) => void;
  };

  const KEYS = {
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

  let key = $state<keyof typeof KEYS | null>(null);
  let status = $state("Pick a key to load Turnstile.");
  let token = $state("");
  const messages = $state<Array<string>>([]);
  let frame = $state<HTMLIFrameElement>();

  function load(): Promise<Turnstile> {
    const found = Reflect.get(globalThis, "turnstile") as Turnstile | undefined;
    if (found != null) return Promise.resolve(found);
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

  function turnstile(sitekey: string): Attachment<HTMLElement> {
    return (target) => {
      let api: Turnstile | null = null;
      let id: string | null = null;
      let isLive = true;
      void load()
        .then((loaded) => {
          if (!isLive) return;
          api = loaded;
          id = loaded.render(target, {
            sitekey,
            callback: (value: string) => {
              token = value;
              status = "Passed";
            },
            "error-callback": () => {
              status = "Failed";
            },
          });
        })
        .catch(() => {
          status = "Failed";
        });
      return () => {
        isLive = false;
        if (api != null && id != null) api.remove(id);
      };
    };
  }

  function choose(name: keyof typeof KEYS): void {
    key = name;
    status = "Loading Turnstile";
    token = "";
  }

  function received(event: MessageEvent<unknown>): void {
    if (frame == null || event.source !== frame.contentWindow) return;
    messages.push(`${String(event.data)} (${event.origin})`);
  }
</script>

<svelte:window onmessage={received} />

<section class="frames flex flex-col gap-3 rounded-lg border border-border p-4">
  <h2 class="font-medium">Frames</h2>
  <p class="text-sm text-muted-foreground">
    Shows a Cloudflare Turnstile widget with its test keys and a srcdoc frame
    that exchanges messages with the page.
  </p>
  <div class="flex flex-wrap gap-2">
    {#each [["pass", "Pass"], ["fail", "Fail"], ["challenge", "Challenge"]] as const as [name, label] (name)}
      <Button
        class="turnstile-{name}"
        variant={key === name ? "default" : "outline"}
        onclick={() => {
          choose(name);
        }}>{label}</Button
      >
    {/each}
  </div>
  {#if key != null}
    {#key key}
      <div
        class="turnstile min-h-[65px] mask-[linear-gradient(black,black)]"
        {@attach turnstile(KEYS[key])}
      ></div>
    {/key}
  {/if}
  <p class="turnstile-status text-sm">{status}</p>
  <p class="turnstile-token text-sm break-all text-muted-foreground">
    Token: {token}
  </p>
  <iframe
    class="message-frame h-28 w-full rounded-2xl border border-border"
    title="Message frame"
    srcdoc={SRCDOC}
    bind:this={frame}
  ></iframe>
  <Button
    class="ping"
    variant="outline"
    onclick={() => {
      frame?.contentWindow?.postMessage("ping", "*");
    }}>Send ping</Button
  >
  <p class="frame-messages text-sm text-muted-foreground">
    From the frame: {messages.length === 0
      ? "Nothing yet"
      : messages.join(", ")}
  </p>
</section>
