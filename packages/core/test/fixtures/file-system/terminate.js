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
  const nameOf = (promise) =>
    promise.then(
      () => "ok",
      (error) => error.name,
    );
  const root = await navigator.storage.getDirectory();
  const first = new Worker(url);
  out.push(["first", await ask(first, "write")]);
  out.push([
    "whileHeld",
    await nameOf(
      root.getFileHandle(name).then((file) => file.createWritable()),
    ),
  ]);
  first.terminate();
  const released = async (attempt) => {
    const started = Date.now();
    let answer = await attempt();
    while (
      canWait &&
      answer === "NoModificationAllowedError" &&
      Date.now() - started < 5000
    ) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      answer = await attempt();
    }
    return answer;
  };
  const reopen = async () => {
    const file = await root.getFileHandle(name);
    const stream = await file.createWritable({ keepExistingData: true });
    await stream.close();
  };
  out.push(["window", await released(() => nameOf(reopen()))]);
  const second = new Worker(url);
  out.push(["second", await ask(second, "")]);
  second.terminate();
  const third = new Worker(url);
  out.push(["third", await released(() => ask(third, ""))]);
  third.terminate();
  out.push(["size", (await (await root.getFileHandle(name)).getFile()).size]);
  out.push(["removed", await released(() => nameOf(root.removeEntry(name)))]);
  return out;
};
