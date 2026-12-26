export default {
  i18n: { locales: ["en", "tr"], defaultLocale: "en" },
  redirects: async () => [
    { source: "/old", destination: "/about", permanent: false },
  ],
  rewrites: async () => [
    { source: "/news/:slug", destination: "/posts/:slug" },
  ],
};
