async (canWait) => {
  const out = [];
  const name = `w-${String(Math.random()).slice(2)}.bin`;
  const body = `onmessage = async (event) => {
    const root = await navigator.storage.getDirectory();
    const file = await root.getFileHandle(${JSON.stringify(name)}, { create: true });
    try {
      const handle = await file.createSyncAccessHandle();
      self.kept = handle;
      if (event.data === "write") handle.write(new Uint8Array([1, 2, 3]));
      postMessage("ok");
    } catch (error) {
      postMessage(error.name);
    }
  };`;
  const url = URL.createObjectURL(
    new Blob([body], { type: "text/javascript" }),
  );
  const ask = (worker, message) =>
    new Promise((resolve) => {
      worker.onmessage = (event) => resolve(event.data);
      worker.postMessage(message);
    });
  const root = await navigator.storage.getDirectory();
  const first = new Worker(url);
  out.push(["first", await ask(first, "write")]);
  out.push([
    "whileHeld",
    await root
      .getFileHandle(name)
      .then((file) => file.createWritable())
      .then(
        () => "ok",
        (error) => error.name,
      ),
  ]);
  first.terminate();
  const reopen = async () => {
    try {
      const stream = await (
        await root.getFileHandle(name)
      ).createWritable({ keepExistingData: true });
      await stream.close();
      return "ok";
    } catch (error) {
      return error.name;
    }
  };
  const released = Date.now();
  let window = await reopen();
  while (
    canWait &&
    window === "NoModificationAllowedError" &&
    Date.now() - released < 5000
  ) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    window = await reopen();
  }
  out.push(["window", window]);
  const second = new Worker(url);
  out.push(["second", await ask(second, "")]);
  second.terminate();
  const third = new Worker(url);
  out.push(["third", await ask(third, "")]);
  third.terminate();
  out.push(["size", (await (await root.getFileHandle(name)).getFile()).size]);
  await root.removeEntry(name);
  return out;
};
