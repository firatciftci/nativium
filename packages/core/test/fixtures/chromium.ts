import type { Browser, LaunchOptions } from "playwright-core";
import { chromium } from "playwright-core";
import { inject } from "vitest";

export const WITHOUT_SYSTEM_NOTIFICATIONS =
  "--disable-features=SystemNotifications";

export async function sharedChromium(
  options: LaunchOptions = {},
): Promise<Browser> {
  const response = await fetch(inject("chromiumLauncher"), {
    method: "POST",
    body: JSON.stringify(options),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(text);
  return chromium.connect(text);
}
