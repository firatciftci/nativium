void crypto.subtle.digest("SHA-256", new Uint8Array(1)).then((digest) => {
  document.title = String(digest.byteLength);
});
