import FileWorker from "./lib/file-worker.ts?worker";

const { alert: ask } = globalThis;

if (localStorage.getItem("held-file") != null) {
  const worker = new FileWorker({ name: "held-file" });
  worker.addEventListener("message", (event: MessageEvent<string>) => {
    document.documentElement.dataset.heldFile = event.data;
  });
  ask("This page keeps a file open.");
}
