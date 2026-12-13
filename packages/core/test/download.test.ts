import { render } from "@nativium/svelte/headless";
import { expect, it, vi } from "vitest";
import { installWindow } from "#dom/window";
import { internals } from "#headless-internals";
import { nativeHost } from "#renderer";
import Counter from "./fixtures/Counter.svelte";

it("saves the target of an <a download> through the host", async () => {
  const app = render(Counter);
  const host = nativeHost();
  if (host == null) throw new Error("the headless host is not connected");
  host.url = "http://app.test/notes/";
  installWindow();
  const opened: Array<string> = [];
  host.openURL = (url) => {
    opened.push(url);
  };
  const { downloads } = internals(app).web;
  const link = document.createElement("a");
  document.body.append(link);

  link.href = URL.createObjectURL(new Blob(["a,b"], { type: "text/csv" }));
  link.download = "report/2026.csv";
  link.click();
  await vi.waitFor(() => {
    expect(downloads).toHaveLength(1);
  });
  expect(downloads[0]?.name).toBe("report_2026.csv");
  expect(downloads[0]?.type).toBe("text/csv");
  expect(new TextDecoder().decode(downloads[0]?.data)).toBe("a,b");

  link.href = "data:text/plain,hello";
  link.download = "";
  link.click();
  await vi.waitFor(() => {
    expect(downloads).toHaveLength(2);
  });
  expect(downloads[1]?.name).toBe("download");
  expect(new TextDecoder().decode(downloads[1]?.data)).toBe("hello");

  link.href = "https://other.example/file.txt";
  link.click();
  expect(opened).toEqual(["https://other.example/file.txt"]);
  expect(downloads).toHaveLength(2);
  link.remove();
  await app.destroy();
});
