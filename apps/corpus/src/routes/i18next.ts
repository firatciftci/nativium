import i18next from "i18next";
import type { Route } from "#probe";

const route: Route = async (_root, probe) => {
  const i18n = i18next.createInstance();
  const changes: Array<string> = [];
  i18n.on("languageChanged", (language) => changes.push(language));
  await i18n.init({
    lng: "en",
    fallbackLng: "en",
    resources: {
      en: {
        translation: {
          greeting: "Hello, {{name}}!",
          apple_one: "{{count}} apple",
          apple_other: "{{count}} apples",
          friend_male: "A boyfriend",
          friend_female: "A girlfriend",
          nested: { deep: "Deep value" },
          onlyEnglish: "Fallback text",
        },
      },
      de: {
        translation: {
          greeting: "Hallo, {{name}}!",
          apple_one: "{{count}} Apfel",
          apple_other: "{{count}} Äpfel",
        },
      },
    },
  });
  probe.equal(
    "interpolation",
    i18n.t("greeting", { name: "Ada" }),
    "Hello, Ada!",
  );
  probe.equal(
    "plural",
    [i18n.t("apple", { count: 1 }), i18n.t("apple", { count: 3 })],
    ["1 apple", "3 apples"],
  );
  probe.equal(
    "context",
    i18n.t("friend", { context: "female" }),
    "A girlfriend",
  );
  probe.equal("nested", i18n.t("nested.deep"), "Deep value");
  await i18n.changeLanguage("de");
  probe.equal("changed", i18n.t("apple", { count: 2 }), "2 Äpfel");
  probe.equal("fallback", i18n.t("onlyEnglish"), "Fallback text");
  probe.equal("events", changes, ["en", "de"]);
  probe.equal("dir", i18n.dir("ar"), "rtl");
};

export default route;
