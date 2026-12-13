import { updates } from "@nativium/core/native";

document.body.textContent = "version one";
Reflect.set(globalThis, "updates", updates);
