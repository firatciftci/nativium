void navigator.gpu.requestAdapter().then((adapter) => {
  document.title = adapter?.info.vendor ?? "";
});
