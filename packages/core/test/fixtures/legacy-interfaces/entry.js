(async () => {
  const dt = new DataTransfer();
  dt.items.add(new File(["hello"], "a.txt", { type: "text/plain" }));
  dt.items.add("str", "text/plain");
  const fileItem = dt.items[0];
  const strItem = dt.items[1];
  const entry = fileItem.webkitGetAsEntry();
  const names = [
    "FileSystemEntry",
    "FileSystemFileEntry",
    "FileSystemDirectoryEntry",
    "FileSystemDirectoryReader",
    "Entry",
    "FileEntry",
    "DOMFileSystem",
    "FileSystem",
  ].map((n) => [n, typeof globalThis[n]]);
  return {
    names,
    length: DataTransferItem.prototype.webkitGetAsEntry.length,
    entry: entry === null ? null : Object.prototype.toString.call(entry),
    str: strItem.webkitGetAsEntry(),
    gone: (() => {
      dt.items.clear();
      try {
        return fileItem.webkitGetAsEntry();
      } catch (e) {
        return [e.name, e.message];
      }
    })(),
    input: (() => {
      const input = document.createElement("input");
      input.type = "file";
      return [
        typeof input.webkitEntries,
        Array.isArray(input.webkitEntries),
        input.webkitEntries.length,
        input.webkitEntries === input.webkitEntries,
        "webkitdirectory" in input,
        input.webkitdirectory,
      ];
    })(),
  };
})();
