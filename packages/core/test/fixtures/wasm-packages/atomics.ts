export const ATOMICS_MODULE =
  "AGFzbQEAAAABFQNgA39/fgF/YAN/fn4Bf2ACf38BfwIQAQNlbnYGbWVtb3J5AgMBAQMEAwABAgcaAwR3YWl0AAAGd2FpdDY0AAEGbm90aWZ5AAIKJgMMACAAIAEgAv4BAgALDAAgACABIAL+AgMACwoAIAAgAf4AAgAL";

export const atomicsProbe = async ({
  atomics,
}: Record<string, Array<number>>): Promise<unknown> => {
  const memory = new WebAssembly.Memory({
    initial: 1,
    maximum: 1,
    shared: true,
  });
  const module = new WebAssembly.Module(new Uint8Array(atomics ?? []));
  const { exports } = new WebAssembly.Instance(module, { env: { memory } });
  const wait = exports.wait as (
    address: number,
    expected: number,
    timeout: bigint,
  ) => number;
  const notify = exports.notify as (address: number, count: number) => number;
  const view = new Int32Array(memory.buffer);
  const settle = (run: () => unknown): unknown => {
    try {
      return run();
    } catch (error) {
      return [
        (error as Error).name,
        (error as Error).message,
        error instanceof WebAssembly.RuntimeError,
      ];
    }
  };
  const source = `onmessage = ({ data }) => {
  const view = new Int32Array(data.memory.buffer);
  if (data.role === "js") {
postMessage("ready");
postMessage(Atomics.wait(view, 1, 0, 10000));
return;
  }
  const { exports } = new WebAssembly.Instance(data.module, { env: { memory: data.memory } });
  const early = [exports.wait(8, 1, 0n), exports.wait(8, 0, 1000n), exports.wait64(16, 1n, 0n)];
  postMessage("ready");
  postMessage([...early, exports.wait(8, 0, 10000000000n)]);
};`;
  const url = URL.createObjectURL(
    new Blob([source], { type: "text/javascript" }),
  );
  const start = (role: string): [Worker, () => Promise<unknown>] => {
    const worker = new Worker(url);
    const inbox: Array<unknown> = [];
    const waiting: Array<(value: unknown) => void> = [];
    worker.addEventListener("message", (event) => {
      const resolve = waiting.shift();
      if (resolve == null) inbox.push(event.data);
      else resolve(event.data);
    });
    worker.postMessage({ role, module, memory });
    const next = async (): Promise<unknown> =>
      inbox.length > 0
        ? inbox.shift()
        : new Promise((resolve) => {
            waiting.push(resolve);
          });
    return [worker, next];
  };
  const pause = 5;
  const didWakeOne = async (wake: () => number): Promise<boolean> => {
    for (let attempt = 0; attempt < 2000; attempt++) {
      if (wake() === 1) return true;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
    return false;
  };
  const main = [
    settle(() => wait(0, 1, 0n)),
    settle(() => wait(0, 0, 0n)),
    notify(0, 1),
  ];
  const [jsWorker, jsNext] = start("js");
  const jsReady = await jsNext();
  const isJsWoken = await didWakeOne(() => notify(4, 1));
  const jsResult = await jsNext();
  const [wasmWorker, wasmNext] = start("wasm");
  const wasmReady = await wasmNext();
  const isWasmWoken = await didWakeOne(() => Atomics.notify(view, 2, 1));
  const wasmResult = await wasmNext();
  jsWorker.terminate();
  wasmWorker.terminate();
  const pending = Atomics.waitAsync(view, 3, 0);
  const asyncNotified = notify(12, 1);
  return {
    main,
    js: [jsReady, isJsWoken, jsResult],
    wasm: [wasmReady, isWasmWoken, wasmResult],
    async: [pending.async, asyncNotified, await pending.value],
    idle: [notify(4, 1), Atomics.notify(view, 2, 1)],
  };
};
