import { expect, it } from "vitest";
import { createStorage } from "#web/storage";

it("reads the stored items on first use, not on creation", () => {
  const writes: Array<[string, string | null]> = [];
  let loads = 0;
  const storage = createStorage({
    load: () => {
      loads++;
      return JSON.stringify({ theme: "dark", count: "2" });
    },
    set: (key, value) => {
      writes.push([key, value]);
    },
    clear: () => {
      writes.push(["", null]);
    },
  });
  expect(loads).toBe(0);
  expect("theme" in storage).toBe(true);
  expect(loads).toBe(1);
  expect(storage.getItem("count")).toBe("2");
  storage.setItem("count", "3");
  expect([storage.length, Reflect.get(storage, "count"), loads]).toEqual([
    2,
    "3",
    1,
  ]);
  expect(writes).toEqual([["count", "3"]]);
});

it("localStorage keeps half a surrogate pair in a host that keeps only well-formed text", () => {
  const stored = new Map<string, string>();
  const open = () =>
    createStorage({
      load: () => JSON.stringify(Object.fromEntries(stored)),
      set: (key, value) => {
        if (value == null) stored.delete(key.toWellFormed());
        else stored.set(key.toWellFormed(), value.toWellFormed());
      },
      clear: () => stored.clear(),
    });
  const texts = [
    "a\u{D83D}",
    "a\u{D83D}b",
    "\u{DE00}\u{D83D}",
    "\u{1F600}",
    "a\0b",
    '\0"a"',
    '\0"',
    "\0",
    "",
  ];
  const storage = open();
  for (const text of texts) storage.setItem(text, text);
  const again = open();
  expect(Object.entries(again)).toEqual(texts.map((text) => [text, text]));
  for (const text of texts) again.removeItem(text);
  expect(stored.size).toBe(0);
});

it("reads again after a failed load instead of starting empty", () => {
  let isFailing = true;
  const writes: Array<string> = [];
  const storage = createStorage({
    load: () => {
      if (isFailing) throw new Error("disk I/O error");
      return JSON.stringify({ theme: "dark" });
    },
    set: (key) => {
      writes.push(key);
    },
    clear: () => {},
  });
  for (const run of [
    () => storage.getItem("theme"),
    () => storage.getItem("theme"),
    () => {
      storage.setItem("theme", "light");
    },
  ])
    expect(run).toThrow("disk I/O error");
  expect(writes).toEqual([]);
  isFailing = false;
  expect(storage.getItem("theme")).toBe("dark");
});
