void navigator.gpu.requestAdapter().then((adapter) => {
  postMessage(adapter?.info.vendor ?? "");
});
