export default defineNuxtConfig({
  modules: ["@nativium/nuxt"],
  compatibilityDate: "2026-12-01",
  devtools: { enabled: false },
  nativium: { app: { origin: "http://localhost:5320" } },
});
