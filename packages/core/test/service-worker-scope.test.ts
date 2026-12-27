import { afterEach, expect, it, vi } from "vitest";
import type { ExtendableEvent } from "#web/service-worker-scope";
import { EventTarget } from "#web/events";
import { serviceScope } from "#web/service-worker-scope";

const SCOPE = "https://example.com/";
const WORKER = {
  id: 1,
  scriptURL: `${SCOPE}sw.js`,
  state: "activated",
} as const;

afterEach(() => {
  vi.unstubAllGlobals();
});

it("says of each event whether a listener threw, apart from what its promises did", async () => {
  vi.stubGlobal("reportError", () => {});
  const target = new EventTarget();
  const slow = Promise.withResolvers<void>();
  const add = (type: string, run: (event: ExtendableEvent) => void): void => {
    target.addEventListener(type, (event) => {
      run(event as ExtendableEvent);
    });
  };
  add("slow", (event) => {
    event.waitUntil(slow.promise);
  });
  add("rejecting", (event) => {
    event.waitUntil(Promise.reject(new Error("refused")));
  });
  add("throwing", () => {
    throw new Error("thrown");
  });
  add("both", (event) => {
    event.waitUntil(Promise.reject(new Error("refused")));
    throw new Error("thrown");
  });
  const answers = new Map<unknown, Array<unknown>>();
  const { receive } = serviceScope({
    scope: target,
    info: {
      scope: SCOPE,
      updateViaCache: "imports",
      installing: null,
      waiting: null,
      active: WORKER,
    },
    worker: WORKER,
    permission: "granted",
    send: (value) => {
      const [op, id, ...rest] = value as Array<unknown>;
      if (op === "done") answers.set(id, rest);
    },
    reportError: () => {},
    events: {},
  });
  const types = ["slow", "rejecting", "throwing", "both"];
  for (const type of types)
    receive({ data: ["event", type, type, {}], ports: [] });
  slow.resolve();
  await expect.poll(() => answers.size).toBe(types.length);
  expect(Object.fromEntries(answers)).toEqual({
    slow: [true, false],
    rejecting: [false, false],
    throwing: [true, true],
    both: [false, true],
  });
});
