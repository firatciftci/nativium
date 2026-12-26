import { loadPatch } from "./patches.ts";

loadPatch("geolocation", (global) => {
  const { navigator } = global;
  if (Reflect.has(navigator, "geolocation")) document.title += "!";
});
document.body.append("Hello");
