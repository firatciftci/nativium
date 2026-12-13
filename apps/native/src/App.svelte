<script lang="ts">
  import {
    openPermissionSettings,
    permissionDetails,
  } from "@nativium/svelte/native";
  import Contacts from "./contacts.native.ts";
  import Device, { Probe } from "./device.native.ts";
  import Hasher from "./hasher.native.ts";
  import Lab from "./lab.native.ts";
  import { MeterView } from "./meter.native.ts";
  import { SliderView } from "./slider.native.ts";

  const model = Device.model();
  let slider: ReturnType<typeof SliderView>;
  let meter: ReturnType<typeof MeterView>;
  let pinged = $state("idle");
  let volume = $state(40);
  let battery = $state<number | null>(null);
  let isTicking = $state(false);
  let ticks = $state(0);
  let counted = $state("idle");
  let waited = $state("idle");
  let waiting: AbortController | null = null;
  let stepped = $state<number | null>(null);
  let probed = $state("idle");
  let stamped = $state("idle");
  let people = $state("idle");
  let access = $state("unknown");
  let hashed = $state("idle");

  function hash() {
    hashed = "hashing";
    const worker = new Worker(new URL("./hash.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.addEventListener("message", (event: MessageEvent<string>) => {
      hashed = `${Hasher.thread} | ${event.data}`;
      worker.terminate();
    });
    worker.postMessage([104, 105, 33]);
  }

  async function countPeople() {
    try {
      people = String(await Contacts.count());
    } catch (error) {
      people = error instanceof Error ? error.name : String(error);
    }
    access = (await permissionDetails("contacts")).state;
  }

  async function later() {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  function churn() {
    for (let index = 0; index < 10_000; index += 1) {
      const each = new Probe(`probe ${index}`);
      if (index % 2 === 0) each.close();
    }
  }

  function teamed(lead: Probe) {
    const team = Device.team({ lead, size: 3 });
    return team.length === 3 && team[0] === lead && team[1] instanceof Probe;
  }

  function weighed(lead: Probe) {
    const spawned = Lab.spawn("lab");
    spawned.hit();
    return spawned instanceof Probe ? Lab.weigh([lead, spawned]) : -1;
  }

  async function probe() {
    probed = "probing";
    const kept = new Probe("kept");
    let struck = 0;
    kept.on("struck", (hits) => {
      struck = hits;
    });
    kept.hit();
    kept.hit();
    const isSame = Device.same(kept) === kept;
    const summary = `${isSame ? "same" : "different"} ${teamed(kept) ? "team" : "no team"} ${kept.label} ${kept.hits} struck ${struck} lab ${weighed(kept)}`;
    churn();
    const open = Device.probes();
    kept.close();
    const collect = (globalThis as { gc?: () => void }).gc;
    let after = "no GC";
    if (collect != null) {
      await later();
      collect();
      await later();
      after = String(Device.probes());
    }
    probed = `${summary}, ${open} open then ${after}`;
  }

  async function stamp() {
    const file = new File(["hello"], "a.txt", { type: "text/plain" });
    const blob = Device.stamp(
      file,
      new Date(1_000),
      new URL("https://example.com/x"),
    );
    stamped = `${blob.type} ${await blob.text()}`;
  }

  async function count() {
    counted = "counting";
    const reader = Device.count(50).getReader();
    let last = 0;
    for (let index = 0; index < 3; index += 1) {
      const { value } = await reader.read();
      last = value ?? last;
    }
    const during = Device.producers();
    await reader.cancel();
    await new Promise((resolve) => setTimeout(resolve, 300));
    counted = `${last} read, producers ${during} then ${Device.producers()}`;
  }

  async function wait() {
    waiting = new AbortController();
    waited = "waiting";
    try {
      await Device.wait(5000, waiting.signal);
      waited = "done";
    } catch (error) {
      waited = error instanceof Error ? error.name : String(error);
    }
  }

  $effect(() => {
    let watched: PermissionStatus | null = null;
    navigator.permissions.query({ name: "contacts" as PermissionName }).then(
      (status) => {
        watched = status;
        access = status.state;
        status.onchange = () => {
          access = status.state;
        };
      },
      async () => {
        access = (await permissionDetails("contacts")).state;
      },
    );
    return () => {
      if (watched != null) watched.onchange = null;
    };
  });

  $effect(() => {
    if (!isTicking) return;
    return Device.on("tick", (detail) => {
      ticks = detail.count;
    });
  });
</script>

<main>
  <h1>Native code on {model}</h1>
  <SliderView
    bind:this={slider}
    bind:value={volume}
    min={0}
    max={100}
    step={1}
    label="Volume"
    style="align-self: stretch"
  />
  <p class="volume">Volume {volume}</p>
  <div class="actions">
    <button onclick={() => Device.haptic("medium")}>Tap</button>
    <button
      onclick={async () => {
        battery = await Device.battery();
      }}>Battery</button
    >
    <button onclick={() => (isTicking = !isTicking)}
      >{isTicking ? "Stop" : "Tick"}</button
    >
    <button onclick={() => slider.reset()}>Reset</button>
  </div>
  <MeterView
    bind:this={meter}
    level={volume}
    label="Level"
    onpinged={(detail) => Math.round(detail.level * 2)}
    style="align-self: stretch"
  />
  <p class="pinged">Pinged {pinged}</p>
  <div class="actions">
    <button
      onclick={async () => {
        const answer = meter.ping();
        pinged = `${answer}, width ${(await meter.currentWidth()) > 0 ? "measured" : "zero"}`;
      }}>Ping</button
    >
  </div>
  <div class="actions">
    <button onclick={count}>Count</button>
    <button onclick={wait}>Wait</button>
    <button onclick={() => waiting?.abort()}>Abort</button>
    <button
      onclick={async () => {
        stepped = await Device.steps(4, (index) => index * 10);
      }}>Steps</button
    >
  </div>
  <div class="actions">
    <button onclick={probe}>Probe</button>
    <button onclick={stamp}>Stamp</button>
  </div>
  <div class="actions">
    <button onclick={countPeople}>People</button>
    <button onclick={() => openPermissionSettings()}>Settings</button>
    <button onclick={hash}>Hash</button>
  </div>
  <p class="battery">
    Battery {battery == null ? "unknown" : `${Math.round(battery * 100)}%`}
  </p>
  <p class="ticks">Ticks {ticks}</p>
  <p class="taps">Taps {Device.taps}</p>
  <p class="counted">Counted {counted}</p>
  <p class="waited">Waited {waited}</p>
  <p class="stepped">Steps {stepped ?? "none"}</p>
  <p class="probed">Probed {probed}</p>
  <p class="stamped">Stamped {stamped}</p>
  <p class="people">People {people}, contacts {access}</p>
  <p class="hashed">Hashed {hashed}</p>
</main>

<style>
  main {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
    padding: 48px 24px;
    font-family: system-ui, sans-serif;
  }

  h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 600;
  }

  p {
    margin: 0;
    font-size: 16px;
  }

  .actions {
    display: flex;
    gap: 12px;
  }

  button {
    padding: 10px 16px;
    border: none;
    border-radius: 12px;
    background: oklch(0.6 0.2 260);
    color: white;
    font-size: 16px;

    &:active {
      background: oklch(0.5 0.2 260);
    }
  }
</style>
