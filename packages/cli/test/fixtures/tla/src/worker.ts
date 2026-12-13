const value = await Promise.resolve("worker awaited");
postMessage(value);
