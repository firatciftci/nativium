(async () => {
  const out = {};
  for (const n of [
    "FileSystemHandle",
    "FileSystemFileHandle",
    "FileSystemDirectoryHandle",
    "FileSystemWritableFileStream",
    "FileSystemSyncAccessHandle",
    "StorageManager",
  ]) {
    const I = self[n];
    if (I == null) {
      out[n] = null;
      continue;
    }
    const p = I.prototype;
    out[n] = {
      length: I.length,
      parent: Object.getPrototypeOf(I).name,
      members: Object.getOwnPropertyNames(p)
        .sort()
        .map((k) => {
          const d = Object.getOwnPropertyDescriptor(p, k);
          return [
            k,
            d.get ? "get" : typeof d.value,
            d.set ? "set" : "",
            d.value?.length ?? d.get?.length ?? "",
            d.enumerable,
          ];
        }),
      symbols: Object.getOwnPropertySymbols(p).map((s) => [
        String(s),
        typeof p[s] === "function" ? p[s].name : String(p[s]),
      ]),
    };
  }
  return out;
})();
