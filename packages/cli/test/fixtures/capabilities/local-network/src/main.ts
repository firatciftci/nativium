const options = { method: "GET", targetAddressSpace: "local" };

document.body.addEventListener("click", () => {
  void fetch("http://printer.local/status", options);
});
