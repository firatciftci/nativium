import { updates } from "@nativium/core/native";

document.body.textContent = "version one";
Reflect.set(globalThis, "updates", updates);
if (import.meta.env.NATIVIUM_PLATFORM === "android")
  Reflect.set(globalThis, "connection", new RTCPeerConnection());
