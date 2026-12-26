import { addTemplate } from "nuxt/kit";

export default defineNuxtConfig({
  modules: [
    "@nativium/nuxt",
    (_, nuxt) => {
      addTemplate({
        filename: "title.css",
        getContents: () => "h1 { color: #14532d; }",
      });
      nuxt.options.css.push("#build/title.css");
    },
  ],
  compatibilityDate: "2026-12-01",
  devtools: { enabled: false },
  nativium: { app: { origin: "http://localhost:5320" } },
});
