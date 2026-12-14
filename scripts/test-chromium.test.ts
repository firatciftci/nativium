import { expect, inject, it } from "vitest";

async function endpoint(options: object): Promise<string> {
  const response = await fetch(inject("chromiumLauncher"), {
    method: "POST",
    body: JSON.stringify(options),
  });
  return response.text();
}

it("launches one shared Chromium for each set of launch options", async () => {
  const [first, again, other] = await Promise.all([
    endpoint({ channel: "chromium" }),
    endpoint({ channel: "chromium" }),
    endpoint({}),
  ]);
  expect(first).toMatch(/^ws:/);
  expect(again).toBe(first);
  expect(other).toMatch(/^ws:/);
  expect(other).not.toBe(first);
});
