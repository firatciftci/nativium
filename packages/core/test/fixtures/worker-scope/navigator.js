(async () => {
  const attempt = (body) => {
    try {
      return ["ok", body()];
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const connection = navigator.connection;
  const memory = navigator.deviceMemory;
  const getter = (name) => {
    const descriptor = Object.getOwnPropertyDescriptor(
      WorkerNavigator.prototype,
      name,
    );
    return [
      typeof descriptor.get,
      descriptor.get.name,
      descriptor.enumerable,
      attempt(() => descriptor.get.call({})),
    ];
  };
  return {
    getters: [getter("connection"), getter("deviceMemory")],
    connection: [
      connection instanceof NetworkInformation,
      connection instanceof EventTarget,
      connection === navigator.connection,
      String(connection),
      typeof connection.effectiveType,
      ["slow-2g", "2g", "3g", "4g"].includes(connection.effectiveType),
      connection.rtt % 25,
      typeof connection.downlink,
      connection.saveData,
      connection.onchange,
    ],
    construct: attempt(() => new NetworkInformation()),
    memory: [typeof memory, memory > 0 && Number.isInteger(Math.log2(memory))],
    concurrency: [
      typeof navigator.hardwareConcurrency,
      navigator.hardwareConcurrency > 0,
    ],
  };
})();
