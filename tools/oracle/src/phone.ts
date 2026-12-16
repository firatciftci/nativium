import type { BrowserContextOptions } from "playwright-core";
import { devices } from "playwright-core";

export const PHONE_VIEWPORT = { width: 390, height: 844 };

export const PHONE_META =
  '<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1">';

export const PHONE_ARGS: Array<string> = [
  "--blink-settings=primaryHoverType=1,availableHoverTypes=1,primaryPointerType=2,availablePointerTypes=2,editingBehavior=3",
  "--touch-selection-strategy=direction",
  "--enable-blink-features=ContactsManager,ContactsManagerExtraProperties,NetInfoDownlinkMax,NotificationContentImage,WebShare",
];

export function phone(deviceScaleFactor = 1): BrowserContextOptions {
  return {
    viewport: PHONE_VIEWPORT,
    screen: PHONE_VIEWPORT,
    userAgent: devices["Pixel 7"].userAgent,
    deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
  };
}
