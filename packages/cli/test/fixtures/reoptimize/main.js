import Ajv from "ajv";

const later = "./later.js";
const { draft } = await import(/* @vite-ignore */ later);
document.body.textContent = `${typeof Ajv} ${draft}`;
Reflect.set(globalThis, "ready", true);
await fetch(`/__ready?text=${encodeURIComponent(document.body.textContent)}`);
