const scope = globalThis as unknown as {
  onmessage:
    | ((event: MessageEvent<{ buffer: SharedArrayBuffer }>) => void)
    | null;
  postMessage: (message: unknown) => void;
  crossOriginIsolated: boolean;
};

scope.onmessage = (event) => {
  const shared = new Int32Array(event.data.buffer);
  const waited = Atomics.wait(shared, 3, 0, 5);
  Atomics.store(shared, 1, 42);
  const woken = Atomics.notify(shared, 1);
  Atomics.add(shared, 2, 7);
  scope.postMessage(
    `${waited} ${woken} ${typeof SharedArrayBuffer} ${String(scope.crossOriginIsolated)}`,
  );
};
