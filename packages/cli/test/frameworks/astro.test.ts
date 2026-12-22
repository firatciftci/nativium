import { testAstro } from "./astro.ts";
import { testNetwork } from "./harness.ts";

testAstro("astro", {
  script: "dist/server/entry.mjs",
  args: [],
  isAnnounced: true,
});

testNetwork("astro", "Astro");
