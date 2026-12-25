import path from "node:path";
import { testAstro } from "./astro.ts";
import { testNetwork, webServer } from "./harness.ts";
import { testRedirects } from "./redirects.ts";

testAstro("astro", {
  script: "dist/server/entry.mjs",
  args: [],
  isAnnounced: true,
});

testNetwork("astro", "Astro");

testRedirects("astro", "Astro", false, (app) =>
  webServer(app, [], {
    script: path.join(app, "dist/server/entry.mjs"),
    variables: { PORT: "0", HOST: "127.0.0.1" },
    isAnnounced: true,
  }),
);
