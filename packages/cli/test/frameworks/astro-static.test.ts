import { testAstro } from "./astro.ts";

testAstro("astro-static", {
  script: "node_modules/astro/bin/astro.mjs",
  args: ["preview", "--port", "0", "--host", "127.0.0.1", "--ignore-lock"],
  isAnnounced: false,
});
