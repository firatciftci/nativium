import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import { installWindow } from "#dom/window";
import { finishShare, internals } from "#headless-internals";
import { nativeHost } from "#renderer";
import Counter from "./fixtures/Counter.svelte";

it("shares through the host's share sheet", async () => {
  const app = render(Counter);
  const host = nativeHost();
  if (host == null) throw new Error("the headless host is not connected");
  host.url = "http://app.test/notes/";
  installWindow();
  expect(navigator.canShare({})).toBe(false);
  expect(navigator.canShare({ files: [new File([], "hello.txt")] })).toBe(true);
  expect(navigator.canShare({ url: "hello" })).toBe(true);
  await expect(navigator.share({})).rejects.toThrow(TypeError);

  const done = navigator.share({ title: "hello", url: "hello" });
  expect(internals(app).web.shares).toEqual([
    {
      id: 1,
      title: "hello",
      text: "",
      url: "http://app.test/notes/hello",
      files: [],
    },
  ]);
  await expect(navigator.share({ text: "again" })).rejects.toMatchObject({
    name: "InvalidStateError",
  });
  finishShare(app, true);
  await expect(done).resolves.toBeUndefined();

  const canceled = navigator.share({ text: "hello" });
  finishShare(app, false);
  await expect(canceled).rejects.toMatchObject({ name: "AbortError" });

  const dismissed = navigator.share({ text: "hello" });
  expect(app.dismiss()).toBe(true);
  await expect(dismissed).rejects.toMatchObject({ name: "AbortError" });
});

it("shares files of the types Chromium permits", async () => {
  const app = render(Counter);
  installWindow();
  const note = new File(["hi"], "note.txt", { type: "text/plain" });
  const shared = navigator.share({ files: [note] });
  expect(internals(app).web.shares.at(-1)?.files).toEqual([note]);
  finishShare(app, true);
  await expect(shared).resolves.toBeUndefined();
  await expect(
    navigator.share({
      files: [
        new File(["x"], "tool.exe", { type: "application/octet-stream" }),
      ],
    }),
  ).rejects.toMatchObject({
    name: "NotAllowedError",
    message: "Permission denied",
  });
  await expect(
    navigator.share({
      files: [new File(["x"], "photo", { type: "image/png" })],
    }),
  ).rejects.toMatchObject({ name: "NotAllowedError" });
  await expect(
    navigator.share({
      files: Array.from(
        { length: 11 },
        (_, index) =>
          new File(["x"], `note-${index}.txt`, { type: "text/plain" }),
      ),
    }),
  ).rejects.toMatchObject({ name: "NotAllowedError" });
  expect(navigator.canShare({ files: [] })).toBe(false);
});
