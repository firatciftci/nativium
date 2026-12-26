import type { Browser } from "playwright-core";
import process from "node:process";
import { chromium } from "playwright-core";
import { inject, it } from "vitest";
import { sharedChromium } from "#core-test/fixtures/chromium";
import { isKeptFromApps } from "./test-sandbox.ts";

async function isBrowserKept(browser: Browser): Promise<boolean> {
  try {
    const session = await browser.newBrowserCDPSession();
    const { processInfo } = await session.send("SystemInfo.getProcessInfo");
    const pid = processInfo.find(({ type }) => type === "browser")?.id;
    if (pid == null)
      throw new Error("no browser process in the list Chromium gave");
    return isKeptFromApps(pid);
  } finally {
    await browser.close();
  }
}

it.runIf(process.platform === "darwin")(
  "keeps every shared Chromium from opening another app, since full Chromium hands a mailto: link to the mail app without asking",
  async ({ expect }) => {
    const browsers = await Promise.all([
      chromium.connect(inject("chromium")),
      sharedChromium(),
      sharedChromium({ channel: "chromium" }),
    ]);
    expect(
      await Promise.all(browsers.map(async (each) => isBrowserKept(each))),
    ).toEqual([true, true, true]);
  },
);
