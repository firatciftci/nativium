import { render } from "@nativium/svelte/headless";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { nativeHost } from "#renderer";
import Counter from "./fixtures/Counter.svelte";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

const session: { app: Headless | null; closed: Array<number> } = {
  app: null,
  closed: [],
};

beforeEach(() => {
  session.app = render(Counter);
  session.closed = [];
  const host = nativeHost();
  const close = host?.portClose;
  if (host == null || close == null) throw new Error("no port host");
  host.portClose = (id) => {
    session.closed.push(id);
    close(id);
  };
});

afterEach(async () => {
  await session.app?.destroy();
});

async function collect(): Promise<void> {
  for (let round = 0; round < 5; round++) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function keepSecond(isStarted: boolean): {
  port: WeakRef<MessagePort>;
  kept: MessagePort;
  heard: Array<unknown>;
} {
  const channel = new MessageChannel();
  const heard: Array<unknown> = [];
  if (isStarted) {
    channel.port1.addEventListener("message", (event) => {
      heard.push(event.data);
    });
    channel.port1.start();
  }
  return { port: new WeakRef(channel.port1), kept: channel.port2, heard };
}

it("closes a port that JavaScript drops before starting it", async () => {
  const { port, kept } = keepSecond(false);
  await collect();
  expect(port.deref()).toBeUndefined();
  expect(session.closed).toHaveLength(1);
  kept.postMessage("into the void");
  kept.close();
  expect(session.closed).toHaveLength(2);
});

it("keeps a started port alive while its peer is entangled, then lets it go", async () => {
  const { port, kept, heard } = keepSecond(true);
  await collect();
  expect(port.deref()).toBeDefined();
  kept.postMessage("still here");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(heard).toEqual(["still here"]);
  kept.close();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await collect();
  expect(port.deref()).toBeUndefined();
  expect(session.closed).toHaveLength(2);
});
