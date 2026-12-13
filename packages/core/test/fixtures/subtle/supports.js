(async () => {
  const S = (...a) => {
    try {
      return SubtleCrypto.supports(...a);
    } catch (e) {
      return e.name;
    }
  };
  const k = (
    await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"],
    )
  ).publicKey;
  const x = (
    await crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"])
  ).publicKey;
  const iv = new Uint8Array(12),
    e = new Uint8Array();
  const cases = {
    gcmLen: S("encrypt", { name: "AES-GCM", iv }, 5),
    gcmTag33: S("encrypt", { name: "AES-GCM", iv, tagLength: 33 }),
    gcmIv0: S("encrypt", { name: "AES-GCM", iv: e }),
    cbcIv8: S("encrypt", { name: "AES-CBC", iv: new Uint8Array(8) }),
    ctrLen0: S("encrypt", {
      name: "AES-CTR",
      counter: new Uint8Array(16),
      length: 0,
    }),
    ctrCounter8: S("encrypt", {
      name: "AES-CTR",
      counter: new Uint8Array(8),
      length: 64,
    }),
    genAes100: S("generateKey", { name: "AES-GCM", length: 100 }),
    genAes192: S("generateKey", { name: "AES-GCM", length: 192 }),
    genAesNo: S("generateKey", "AES-GCM"),
    genHmac: S("generateKey", { name: "HMAC", hash: "SHA-256" }),
    genHmac0: S("generateKey", { name: "HMAC", hash: "SHA-256", length: 0 }),
    genRsa1000: S("generateKey", {
      name: "RSA-PSS",
      modulusLength: 1000,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    }),
    genRsaExp3: S("generateKey", {
      name: "RSA-PSS",
      modulusLength: 2048,
      publicExponent: new Uint8Array([3]),
      hash: "SHA-256",
    }),
    genRsaExp5: S("generateKey", {
      name: "RSA-PSS",
      modulusLength: 2048,
      publicExponent: new Uint8Array([5]),
      hash: "SHA-256",
    }),
    genEcdsa: S("generateKey", { name: "ECDSA", namedCurve: "P-256" }),
    genLen: S("generateKey", "Ed25519", 5),
    digestLen: S("digest", "SHA-256", 256),
    hkdfNull: S("deriveBits", {
      name: "HKDF",
      hash: "SHA-256",
      salt: e,
      info: e,
    }),
    hkdf7: S(
      "deriveBits",
      { name: "HKDF", hash: "SHA-256", salt: e, info: e },
      7,
    ),
    hkdf256: S(
      "deriveBits",
      { name: "HKDF", hash: "SHA-256", salt: e, info: e },
      256,
    ),
    hkdfHuge: S(
      "deriveBits",
      { name: "HKDF", hash: "SHA-256", salt: e, info: e },
      256 * 255 * 8 + 8,
    ),
    pbkdfNull: S("deriveBits", {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: e,
      iterations: 1,
    }),
    pbkdf256: S(
      "deriveBits",
      { name: "PBKDF2", hash: "SHA-256", salt: e, iterations: 1 },
      256,
    ),
    pbkdf0: S(
      "deriveBits",
      { name: "PBKDF2", hash: "SHA-256", salt: e, iterations: 1 },
      0,
    ),
    ecdhNull: S("deriveBits", { name: "ECDH", public: k }),
    ecdh256: S("deriveBits", { name: "ECDH", public: k }, 256),
    ecdh300: S("deriveBits", { name: "ECDH", public: k }, 300),
    ecdh7: S("deriveBits", { name: "ECDH", public: k }, 7),
    x255: S("deriveBits", { name: "X25519", public: x }, 255),
    x300: S("deriveBits", { name: "X25519", public: x }, 300),
    xEcdhKey: S("deriveBits", { name: "ECDH", public: x }, 256),
    dkHmac: S(
      "deriveKey",
      { name: "HKDF", hash: "SHA-256", salt: e, info: e },
      { name: "HMAC", hash: "SHA-256" },
    ),
    dkPbkdf: S(
      "deriveKey",
      { name: "HKDF", hash: "SHA-256", salt: e, info: e },
      "PBKDF2",
    ),
    wrapKw: S("wrapKey", "AES-KW"),
    wrapGcm: S("wrapKey", { name: "AES-GCM", iv }),
    wrapGcmLen: S("wrapKey", { name: "AES-GCM", iv }, 5),
    unwrapAddl: S("unwrapKey", "AES-KW", "AES-GCM"),
    unwrapAddlEd: S("unwrapKey", "AES-KW", "Ed25519"),
    wrapAddl: S("wrapKey", "AES-KW", "HKDF"),
    wrapAddlEd: S("wrapKey", "AES-KW", "Ed25519"),
    encKeyHkdf: S("encapsulateKey", "ML-KEM-768", "HKDF"),
    encKeyHmac: S("encapsulateKey", "ML-KEM-768", {
      name: "HMAC",
      hash: "SHA-256",
    }),
    encKeyAes128: S("encapsulateKey", "ML-KEM-768", {
      name: "AES-GCM",
      length: 128,
    }),
    encKeyEd: S("encapsulateKey", "ML-KEM-768", "Ed25519"),
    encKeyNone: S("encapsulateKey", "ML-KEM-768"),
    encBitsAddl: S("encapsulateBits", "ML-KEM-768", "AES-GCM"),
    encKeyLen: S("encapsulateKey", "ML-KEM-768", 5),
    gpkEc: S("getPublicKey", "ECDSA"),
    gpkEcNamed: S("getPublicKey", { name: "ECDSA", namedCurve: "P-256" }),
    gpkAes: S("getPublicKey", "AES-GCM"),
    gpkHmac: S("getPublicKey", "HMAC"),
    gpkRsa: S("getPublicKey", "RSA-OAEP"),
    gpkX: S("getPublicKey", "X25519"),
    gpkCc: S("getPublicKey", "ChaCha20-Poly1305"),
    exportHkdf: S("exportKey", "HKDF"),
    exportAes: S("exportKey", "AES-GCM"),
    importHmacNoHash: S("importKey", "HMAC"),
    importHmac: S("importKey", { name: "HMAC", hash: "SHA-256" }),
    importEc: S("importKey", "ECDSA"),
    importAesLen: S("importKey", "AES-GCM", 128),
    signEcdsa: S("sign", { name: "ECDSA", hash: "SHA-256" }),
    signEcdsaNo: S("sign", "ECDSA"),
    signPssNo: S("sign", "RSA-PSS"),
    signPss: S("sign", { name: "RSA-PSS", saltLength: 32 }),
    signDsaCtx: S("sign", { name: "ML-DSA-44", context: new Uint8Array(256) }),
    signDsaLen: S("sign", "ML-DSA-44", 5),
    ccIv16: S("encrypt", { name: "ChaCha20-Poly1305", iv: new Uint8Array(16) }),
    ccIv12: S("encrypt", { name: "ChaCha20-Poly1305", iv }),
    ccTag96: S("encrypt", { name: "ChaCha20-Poly1305", iv, tagLength: 96 }),
    gcmTag96: S("encrypt", { name: "AES-GCM", iv, tagLength: 96 }),
    decapBits: S("decapsulateBits", "ML-KEM-768"),
    unknownOp: S("deriveKey", "HKDF"),
    lenNeg: S(
      "deriveBits",
      { name: "HKDF", hash: "SHA-256", salt: e, info: e },
      -1,
    ),
    lenStr: S(
      "deriveBits",
      { name: "HKDF", hash: "SHA-256", salt: e, info: e },
      "256",
    ),
    caseOp: S("Encrypt", { name: "AES-GCM", iv }),
    caseAlg: S("encrypt", { name: "aes-gcm", iv }),
  };
  return JSON.stringify(cases);
})();
