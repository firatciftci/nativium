import { testAstro } from "./astro.ts";

testAstro("astro", {
  script: "dist/server/entry.mjs",
  args: [],
  isAnnounced: true,
});
