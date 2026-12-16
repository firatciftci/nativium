import type { AnyProbe } from "./chromium.ts";
import type { Area, Item } from "./shared.ts";
import { apiChromium, apiCore, apiPlan, apiSide } from "./api.ts";
import { areaProbe } from "./chromium.ts";
import {
  cssChromium,
  cssCore,
  cssDescriptors,
  cssPlan,
  cssSide,
} from "./css.ts";
import { htmlChromium, htmlCore, htmlPlan, htmlSide, styleOf } from "./html.ts";

export const PROBES: Record<Area, AnyProbe> = {
  css: areaProbe({
    plan: cssPlan,
    chromium: cssChromium,
    helpers: [cssDescriptors],
    side: cssSide,
  }),
  html: areaProbe({
    plan: htmlPlan,
    chromium: htmlChromium,
    helpers: [styleOf],
    side: htmlSide,
  }),
  api: areaProbe({ plan: apiPlan, chromium: apiChromium, side: apiSide }),
};

export const CORE: Record<
  Area,
  (
    items: Array<Item>,
  ) => Record<string, boolean | null> | Promise<Record<string, boolean | null>>
> = { css: cssCore, html: htmlCore, api: apiCore };
