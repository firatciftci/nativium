import "./style.css";

document.body.textContent = `${import.meta.env.NATIVIUM_PLATFORM} ${import.meta.env.NATIVIUM_NATIVE}`;
if (import.meta.env.NATIVIUM_PLATFORM === "ios") console.warn("only on iOS");
if (import.meta.env.NATIVIUM_PLATFORM === "android")
  console.warn("only on Android");
if (!import.meta.env.NATIVIUM_NATIVE) console.warn("only on the web");
