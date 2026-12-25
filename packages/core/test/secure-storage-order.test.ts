import { beforeEach, expect, it, vi } from "vitest";
import { SecureStorage } from "@nativium/core/native";

type Call = { name: string; end: (error?: Error) => void };

const host = vi.hoisted(() => {
  const calls: Array<Call> = [];
  const call = async (name: string): Promise<void> =>
    new Promise((resolve, reject) => {
      calls.push({
        name,
        end: (error) => {
          if (error == null) resolve();
          else reject(error);
        },
      });
    });
  return {
    calls,
    module: {
      get: async (key: string) => {
        await call(`get ${key}`);
        return key;
      },
      set: async (key: string, value: string) => call(`set ${key} ${value}`),
      delete: async (key: string) => call(`delete ${key}`),
    },
  };
});

vi.mock("#web/secure-storage.native", () => ({ default: host.module }));

beforeEach(() => {
  host.calls.length = 0;
});

function names(): Array<string> {
  return host.calls.map(({ name }) => name);
}

async function end(index: number, error?: Error): Promise<void> {
  host.calls[index]?.end(error);
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

it("starts a write to a key only once the one before it has ended, in the order of the calls", async () => {
  const storage = new SecureStorage();
  void storage.set("token", "first");
  void storage.set("token", "second");
  void storage.delete("token");
  void storage.set("name", "other");
  expect(names()).toEqual(["set token first", "set name other"]);
  await end(0);
  expect(names().slice(2)).toEqual(["set token second"]);
  await end(2);
  expect(names().slice(3)).toEqual(["delete token"]);
  await end(3);
  void storage.set("token", "last");
  expect(names().slice(4)).toEqual(["set token last"]);
});

it("runs the writes behind one that fails, and only that one rejects", async () => {
  const storage = new SecureStorage();
  const first = storage.set("token", "first");
  const second = storage.set("token", "second");
  const failed = expect(first).rejects.toThrow("no space");
  await end(0, new Error("no space"));
  await failed;
  expect(names()).toEqual(["set token first", "set token second"]);
  await end(1);
  await second;
});

it("reads after the writes called before it, and never holds up a write behind it", async () => {
  const storage = new SecureStorage();
  void storage.get("token");
  void storage.set("token", "first");
  const read = storage.get("token");
  void storage.set("token", "second");
  expect(names()).toEqual(["get token", "set token first"]);
  await end(1);
  expect(names().slice(2)).toEqual(["get token", "set token second"]);
  await end(2);
  expect(await read).toBe("token");
});
