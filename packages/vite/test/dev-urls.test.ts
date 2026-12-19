import { expect, it } from "vitest";
import { moduleURLs } from "#dev-urls";

it("names a module and its source map without the URL global, which the engine installs only after its first modules run", () => {
  const url = URL;
  Reflect.deleteProperty(globalThis, "URL");
  try {
    expect(
      moduleURLs("http://localhost:5173/", "/app/root.tsx", "/__nativium/map"),
    ).toEqual({
      url: "http://localhost:5173/app/root.tsx",
      map: "http://localhost:5173/__nativium/map?url=%2Fapp%2Froot.tsx",
    });
    expect(
      moduleURLs(
        "http://10.0.2.2:5173/index.html",
        "/@fs/tmp/app/x.js",
        "/__nativium/map",
      ).url,
    ).toBe("http://10.0.2.2:5173/@fs/tmp/app/x.js");
    expect(
      moduleURLs(
        "http://localhost:5173/",
        "virtual:nuxt/entry",
        "/__nativium/map",
      ).url,
    ).toBe("virtual:nuxt/entry");
  } finally {
    Reflect.set(globalThis, "URL", url);
  }
});
