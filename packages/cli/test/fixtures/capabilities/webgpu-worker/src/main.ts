const worker = new Worker(new URL("compute.ts", import.meta.url), {
  type: "module",
});
worker.addEventListener("message", (event) => {
  document.title = String(event.data);
});
