document.body.textContent = new Date(0).toLocaleDateString("en-US");
if (import.meta.env.NATIVIUM_PLATFORM === "android")
  new RTCPeerConnection().close();
if (import.meta.env.NATIVIUM_PLATFORM === "ios")
  navigator.geolocation.getCurrentPosition(() => {});
