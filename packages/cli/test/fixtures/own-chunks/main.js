import { name } from "./config.js";

async function greet() {
  const { greeting } = await import("./lazy.js");
  Reflect.set(globalThis, "greeting", greeting);
}

document.querySelector("#box").textContent = name;
void greet();
