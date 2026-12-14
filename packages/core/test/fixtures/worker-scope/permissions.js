(async () => {
  const names = [
    "accelerometer",
    "ambient-light-sensor",
    "background-fetch",
    "background-sync",
    "bluetooth",
    "camera",
    "clipboard-read",
    "clipboard-write",
    "display-capture",
    "fullscreen",
    "geolocation",
    "gyroscope",
    "idle-detection",
    "local-fonts",
    "magnetometer",
    "microphone",
    "midi",
    "nfc",
    "notifications",
    "payment-handler",
    "periodic-background-sync",
    "push",
    "screen-wake-lock",
    "storage-access",
    "window-management",
  ];
  const run = async (descriptor) => {
    try {
      const status = await navigator.permissions.query(descriptor);
      return [
        status.name,
        status.state,
        status instanceof PermissionStatus,
        status.onchange,
      ];
    } catch (error) {
      return [error.name, error.message];
    }
  };
  const out = {};
  for (const name of names) out[name] = await run({ name });
  out.visiblePush = await run({ name: "push", userVisibleOnly: true });
  out.nothing = await run(undefined);
  out.empty = await run({});
  out.text = await run("geolocation");
  out.object = await run({ name: { toString: () => "geolocation" } });
  const construct = (Interface) => {
    try {
      new Interface();
      return "ok";
    } catch (error) {
      return [error.name, error.message];
    }
  };
  out.shape = [
    navigator.permissions === navigator.permissions,
    navigator.permissions instanceof Permissions,
    String(navigator.permissions),
    construct(Permissions),
    construct(PermissionStatus),
    Object.getOwnPropertyNames(PermissionStatus.prototype).sort(),
  ];
  return out;
})();
