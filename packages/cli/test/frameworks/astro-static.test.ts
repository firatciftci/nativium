import { testAstro } from "./astro.ts";

testAstro("astro-static", {
  script: "node_modules/astro/bin/astro.mjs",
  args: (port) => [
    "preview",
    "--port",
    String(port),
    "--host",
    "127.0.0.1",
    "--ignore-lock",
  ],
});
