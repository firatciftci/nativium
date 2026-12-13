(async () => {
  const out = {};
  const s = crypto.subtle;
  const e = (x) =>
    x instanceof Error || (x && x.name) ? x.name + ": " + x.message : String(x);
  const t = async (k, f) => {
    try {
      const v = await f();
      out[k] = v instanceof ArrayBuffer ? "AB" + v.byteLength : v;
    } catch (x) {
      out[k] = e(x);
    }
  };
  const shape = (k) =>
    k && k.type ? [k.type, k.extractable, k.algorithm, k.usages] : k;
  const seed64 = new Uint8Array(64).map((_, i) => i);
  const seed32 = new Uint8Array(32).map((_, i) => i * 3);
  const hex = async (b) =>
    Array.from(new Uint8Array(await s.digest("SHA-256", b)))
      .slice(0, 8)
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("");
  await t("kem seed import", async () =>
    shape(
      await s.importKey("raw-seed", seed64, "ML-KEM-768", true, [
        "decapsulateBits",
      ]),
    ),
  );
  const kpriv = await s.importKey("raw-seed", seed64, "ML-KEM-768", true, [
    "decapsulateBits",
    "decapsulateKey",
  ]);
  await t("kem pub digest", async () =>
    hex(
      await s.exportKey(
        "raw-public",
        await s.getPublicKey(kpriv, ["encapsulateBits"]),
      ),
    ),
  );
  await t("kem1024 pub digest", async () =>
    hex(
      await s.exportKey(
        "raw-public",
        await s.getPublicKey(
          await s.importKey("raw-seed", seed64, "ML-KEM-1024", true, [
            "decapsulateBits",
          ]),
          [],
        ),
      ),
    ),
  );
  await t("kem jwk priv", async () => {
    const j = await s.exportKey("jwk", kpriv);
    return [
      Object.keys(j),
      j.kty,
      j.alg,
      j.key_ops,
      j.ext,
      j.priv.length,
      j.pub.length,
    ];
  });
  await t("kem pkcs8 hex", async () =>
    Array.from(new Uint8Array(await s.exportKey("pkcs8", kpriv)))
      .slice(0, 24)
      .map((x) => x.toString(16).padStart(2, "0"))
      .join(""),
  );
  const kpub = await s.getPublicKey(kpriv, [
    "encapsulateBits",
    "encapsulateKey",
  ]);
  await t("kem spki hex", async () =>
    Array.from(new Uint8Array(await s.exportKey("spki", kpub)))
      .slice(0, 24)
      .map((x) => x.toString(16).padStart(2, "0"))
      .join(""),
  );
  await t("kem jwk pub", async () => {
    const j = await s.exportKey("jwk", kpub);
    return [Object.keys(j), j.kty, j.alg, j.key_ops, j.ext];
  });
  await t("encBits", async () => {
    const r = await s.encapsulateBits("ML-KEM-768", kpub);
    return [
      Object.keys(r),
      r.sharedKey.byteLength,
      r.ciphertext.byteLength,
      Object.prototype.toString.call(r),
    ];
  });
  await t("encBits roundtrip", async () => {
    const r = await s.encapsulateBits({ name: "ML-KEM-768" }, kpub);
    const d = await s.decapsulateBits("ML-KEM-768", kpriv, r.ciphertext);
    return (await hex(d)) === (await hex(r.sharedKey));
  });
  await t("encKey", async () => {
    const r = await s.encapsulateKey("ML-KEM-768", kpub, "AES-GCM", true, [
      "encrypt",
    ]);
    return [Object.keys(r), shape(r.sharedKey), r.ciphertext.byteLength];
  });
  await t("encKey hmac", async () => {
    const r = await s.encapsulateKey(
      "ML-KEM-768",
      kpub,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    return shape(r.sharedKey);
  });
  await t("decKey", async () => {
    const r = await s.encapsulateKey(
      "ML-KEM-768",
      kpub,
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt"],
    );
    const k = await s.decapsulateKey(
      "ML-KEM-768",
      kpriv,
      r.ciphertext,
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt"],
    );
    return [
      shape(k),
      (await hex(await s.exportKey("raw", k))) ===
        (await hex(await s.exportKey("raw", r.sharedKey))),
    ];
  });
  await t("decBits bad ct", async () =>
    hex(await s.decapsulateBits("ML-KEM-768", kpriv, new Uint8Array(1088))),
  );
  await t("decBits short ct", async () =>
    s.decapsulateBits("ML-KEM-768", kpriv, new Uint8Array(10)),
  );
  await t("encBits wrong usage", async () =>
    s.encapsulateBits(
      "ML-KEM-768",
      await s.getPublicKey(kpriv, ["encapsulateKey"]),
    ),
  );
  await t("encBits private", async () =>
    s.encapsulateBits("ML-KEM-768", kpriv),
  );
  await t("encBits wrong alg", async () =>
    s.encapsulateBits("ML-KEM-1024", kpub),
  );
  await t("encBits not kem", async () => s.encapsulateBits("AES-GCM", kpub));
  await t("encKey bad usages", async () =>
    s.encapsulateKey("ML-KEM-768", kpub, "AES-GCM", true, ["sign"]),
  );
  await t("encKey length 128", async () =>
    s.encapsulateKey(
      "ML-KEM-768",
      kpub,
      { name: "AES-GCM", length: 128 },
      true,
      ["encrypt"],
    ),
  );
  await t("getPublicKey secret", async () =>
    s.getPublicKey(
      await s.generateKey({ name: "AES-GCM", length: 128 }, true, ["encrypt"]),
      [],
    ),
  );
  await t("getPublicKey public", async () => s.getPublicKey(kpub, []));
  await t("getPublicKey bad usage", async () =>
    s.getPublicKey(kpriv, ["decapsulateBits"]),
  );
  await t("getPublicKey ec", async () =>
    shape(
      await s.getPublicKey(
        (
          await s.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
            "sign",
          ])
        ).privateKey,
        ["verify"],
      ),
    ),
  );
  await t("getPublicKey rsa", async () =>
    shape(
      await s.getPublicKey(
        (
          await s.generateKey(
            {
              name: "RSA-PSS",
              modulusLength: 1024,
              publicExponent: new Uint8Array([1, 0, 1]),
              hash: "SHA-256",
            },
            false,
            ["sign"],
          )
        ).privateKey,
        ["verify"],
      ),
    ),
  );
  await t("getPublicKey cloned", async () => {
    const pair = await s.generateKey(
      { name: "ECDSA", namedCurve: "P-384" },
      false,
      ["sign"],
    );
    const pub = await s.getPublicKey(structuredClone(pair.privateKey), [
      "verify",
    ]);
    return [
      shape(pub),
      (await hex(await s.exportKey("spki", pub))) ===
        (await hex(await s.exportKey("spki", pair.publicKey))),
    ];
  });
  await t("getPublicKey rsa cloned", async () => {
    const pair = await s.generateKey(
      {
        name: "RSA-OAEP",
        modulusLength: 1024,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-1",
      },
      false,
      ["decrypt"],
    );
    const pub = await s.getPublicKey(structuredClone(pair.privateKey), [
      "encrypt",
    ]);
    return (
      (await hex(await s.exportKey("spki", pub))) ===
      (await hex(await s.exportKey("spki", pair.publicKey)))
    );
  });
  await t("getPublicKey x25519", async () =>
    shape(
      await s.getPublicKey(
        (await s.generateKey({ name: "X25519" }, false, ["deriveBits"]))
          .privateKey,
        [],
      ),
    ),
  );
  await t("kem import raw-public bad", async () =>
    s.importKey(
      "raw-public",
      new Uint8Array(1184).fill(255),
      "ML-KEM-768",
      true,
      [],
    ),
  );
  await t("kem import raw-public len", async () =>
    s.importKey("raw-public", new Uint8Array(100), "ML-KEM-768", true, []),
  );
  await t("kem import seed len", async () =>
    s.importKey("raw-seed", new Uint8Array(32), "ML-KEM-768", true, [
      "decapsulateBits",
    ]),
  );
  await t("kem import raw", async () =>
    s.importKey("raw", new Uint8Array(1184), "ML-KEM-768", true, []),
  );
  await t("kem import raw-seed pub usage", async () =>
    s.importKey("raw-seed", seed64, "ML-KEM-768", true, ["encapsulateBits"]),
  );
  await t("kem import seed empty usage", async () =>
    s.importKey("raw-seed", seed64, "ML-KEM-768", true, []),
  );
  await t("kem gen bad usage", async () =>
    s.generateKey("ML-KEM-768", true, ["sign"]),
  );
  await t("kem gen empty", async () => s.generateKey("ML-KEM-768", true, []));
  await t("kem gen pub only", async () =>
    s.generateKey("ML-KEM-768", true, ["encapsulateBits"]),
  );
  const jpriv = await s.exportKey("jwk", kpriv);
  await t("kem jwk import", async () =>
    shape(
      await s.importKey("jwk", jpriv, "ML-KEM-768", true, ["decapsulateBits"]),
    ),
  );
  await t("kem jwk wrong alg", async () =>
    s.importKey("jwk", { ...jpriv, alg: "ML-KEM-1024" }, "ML-KEM-768", true, [
      "decapsulateBits",
    ]),
  );
  await t("kem jwk bad pub", async () =>
    s.importKey(
      "jwk",
      { ...jpriv, pub: jpriv.pub.slice(4) + "AAAA" },
      "ML-KEM-768",
      true,
      ["decapsulateBits"],
    ),
  );
  await t("kem jwk no alg", async () => {
    const { alg, ...rest } = jpriv;
    return s.importKey("jwk", rest, "ML-KEM-768", true, ["decapsulateBits"]);
  });
  await t("kem jwk kty", async () =>
    s.importKey("jwk", { ...jpriv, kty: "OKP" }, "ML-KEM-768", true, [
      "decapsulateBits",
    ]),
  );
  const dpriv = await s.importKey("raw-seed", seed32, "ML-DSA-44", true, [
    "sign",
  ]);
  for (const n of ["ML-DSA-44", "ML-DSA-65", "ML-DSA-87"])
    await t(n + " pub digest", async () =>
      hex(
        await s.exportKey(
          "raw-public",
          await s.getPublicKey(
            await s.importKey("raw-seed", seed32, n, true, ["sign"]),
            ["verify"],
          ),
        ),
      ),
    );
  await t("dsa pkcs8", async () => {
    const b = new Uint8Array(await s.exportKey("pkcs8", dpriv));
    return [
      b.length,
      Array.from(b.slice(0, 22))
        .map((x) => x.toString(16).padStart(2, "0"))
        .join(""),
    ];
  });
  const dpub = await s.getPublicKey(dpriv, ["verify"]);
  await t("dsa spki", async () => {
    const b = new Uint8Array(await s.exportKey("spki", dpub));
    return [
      b.length,
      Array.from(b.slice(0, 22))
        .map((x) => x.toString(16).padStart(2, "0"))
        .join(""),
    ];
  });
  await t("dsa jwk", async () => {
    const j = await s.exportKey("jwk", dpriv);
    return [Object.keys(j), j.kty, j.alg, j.key_ops];
  });
  await t(
    "dsa sign",
    async () =>
      (await s.sign("ML-DSA-44", dpriv, new Uint8Array([1]))).byteLength,
  );
  await t("dsa sign ctx", async () => {
    const sig = await s.sign(
      { name: "ML-DSA-44", context: new Uint8Array([7]) },
      dpriv,
      new Uint8Array([1]),
    );
    return [
      await s.verify(
        { name: "ML-DSA-44", context: new Uint8Array([7]) },
        dpub,
        sig,
        new Uint8Array([1]),
      ),
      await s.verify("ML-DSA-44", dpub, sig, new Uint8Array([1])),
    ];
  });
  await t("dsa sign ctx long", async () =>
    s.sign(
      { name: "ML-DSA-44", context: new Uint8Array(256) },
      dpriv,
      new Uint8Array([1]),
    ),
  );
  await t("dsa verify ctx long", async () =>
    s.verify(
      { name: "ML-DSA-44", context: new Uint8Array(256) },
      dpub,
      new Uint8Array(2420),
      new Uint8Array([1]),
    ),
  );
  await t("dsa verify bad len", async () =>
    s.verify("ML-DSA-44", dpub, new Uint8Array(10), new Uint8Array([1])),
  );
  await t("dsa ctx not buffer", async () =>
    s.sign({ name: "ML-DSA-44", context: 5 }, dpriv, new Uint8Array([1])),
  );
  await t("dsa import seed len", async () =>
    s.importKey("raw-seed", new Uint8Array(31), "ML-DSA-44", true, ["sign"]),
  );
  await t("dsa import pub len", async () =>
    s.importKey("raw-public", new Uint8Array(100), "ML-DSA-44", true, [
      "verify",
    ]),
  );
  await t("dsa import pub ok", async () =>
    shape(
      await s.importKey("raw-public", new Uint8Array(1312), "ML-DSA-44", true, [
        "verify",
      ]),
    ),
  );
  await t("cc gen", async () =>
    shape(
      await s.generateKey("ChaCha20-Poly1305", true, ["encrypt", "wrapKey"]),
    ),
  );
  await t("cc gen length", async () =>
    shape(
      await s.generateKey({ name: "ChaCha20-Poly1305", length: 128 }, true, [
        "encrypt",
      ]),
    ),
  );
  const ck = await s.importKey(
    "raw-secret",
    new Uint8Array(32).map((_, i) => 0x80 + i),
    "ChaCha20-Poly1305",
    true,
    ["encrypt", "decrypt"],
  );
  await t("cc import shape", async () => shape(ck));
  await t("cc import raw", async () =>
    s.importKey("raw", new Uint8Array(32), "ChaCha20-Poly1305", true, [
      "encrypt",
    ]),
  );
  await t("cc import len", async () =>
    s.importKey("raw-secret", new Uint8Array(16), "ChaCha20-Poly1305", true, [
      "encrypt",
    ]),
  );
  await t("cc enc", async () =>
    hex(
      await s.encrypt(
        {
          name: "ChaCha20-Poly1305",
          iv: new Uint8Array(12),
          additionalData: new Uint8Array([1]),
        },
        ck,
        new Uint8Array([1, 2, 3]),
      ),
    ),
  );
  await t(
    "cc enc len",
    async () =>
      (
        await s.encrypt(
          { name: "ChaCha20-Poly1305", iv: new Uint8Array(12) },
          ck,
          new Uint8Array(5),
        )
      ).byteLength,
  );
  await t("cc enc iv", async () =>
    s.encrypt(
      { name: "ChaCha20-Poly1305", iv: new Uint8Array(16) },
      ck,
      new Uint8Array(5),
    ),
  );
  await t("cc enc tag", async () =>
    s.encrypt(
      { name: "ChaCha20-Poly1305", iv: new Uint8Array(12), tagLength: 96 },
      ck,
      new Uint8Array(5),
    ),
  );
  await t(
    "cc enc tag128",
    async () =>
      (
        await s.encrypt(
          { name: "ChaCha20-Poly1305", iv: new Uint8Array(12), tagLength: 128 },
          ck,
          new Uint8Array(5),
        )
      ).byteLength,
  );
  await t("cc dec bad", async () =>
    s.decrypt(
      { name: "ChaCha20-Poly1305", iv: new Uint8Array(12) },
      ck,
      new Uint8Array(20),
    ),
  );
  await t("cc dec short", async () =>
    s.decrypt(
      { name: "ChaCha20-Poly1305", iv: new Uint8Array(12) },
      ck,
      new Uint8Array(5),
    ),
  );
  await t("cc jwk", async () => s.exportKey("jwk", ck));
  await t("cc export raw", async () => s.exportKey("raw", ck));
  await t(
    "cc export raw-secret",
    async () => (await s.exportKey("raw-secret", ck)).byteLength,
  );
  await t("cc jwk import bad alg", async () =>
    s.importKey(
      "jwk",
      {
        kty: "oct",
        k: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        alg: "A256GCM",
      },
      "ChaCha20-Poly1305",
      true,
      ["encrypt"],
    ),
  );
  await t("supports", async () => [
    SubtleCrypto.supports("encrypt", "AES-GCM"),
    SubtleCrypto.supports("encrypt", {
      name: "AES-GCM",
      iv: new Uint8Array(12),
    }),
    SubtleCrypto.supports("encrypt", "AES-GCM", 5),
    SubtleCrypto.supports("generateKey", "ML-KEM-768"),
    SubtleCrypto.supports("encapsulateBits", "ML-KEM-768"),
    SubtleCrypto.supports("bogus", "AES-GCM"),
    SubtleCrypto.supports("sign", "ML-DSA-44"),
    SubtleCrypto.supports("digest", "SHA-256"),
    SubtleCrypto.supports(
      "deriveKey",
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: new Uint8Array(),
        info: new Uint8Array(),
      },
      "AES-GCM",
    ),
    SubtleCrypto.supports(
      "deriveKey",
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: new Uint8Array(),
        info: new Uint8Array(),
      },
      { name: "AES-GCM", length: 256 },
    ),
    SubtleCrypto.supports("importKey", "Ed25519"),
    SubtleCrypto.supports("exportKey", "ML-KEM-768"),
    SubtleCrypto.supports("wrapKey", "AES-KW"),
    SubtleCrypto.supports("encapsulateKey", "ML-KEM-768", "AES-GCM"),
    SubtleCrypto.supports("encapsulateKey", "ML-KEM-768", {
      name: "AES-GCM",
      length: 256,
    }),
    SubtleCrypto.supports("getPublicKey", "ML-KEM-768"),
    SubtleCrypto.supports("deriveBits", {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: new Uint8Array(),
      iterations: 0,
    }),
    SubtleCrypto.supports(
      "deriveBits",
      {
        name: "PBKDF2",
        hash: "SHA-256",
        salt: new Uint8Array(),
        iterations: 1,
      },
      7,
    ),
    SubtleCrypto.supports("deriveBits", { name: "ECDH" }, 256),
  ]);
  await t("supports len", async () => [
    SubtleCrypto.supports.length,
    Object.getOwnPropertyNames(SubtleCrypto).sort(),
  ]);
  await t("supports throws", async () => SubtleCrypto.supports());
  await t("supports throws 1", async () => SubtleCrypto.supports("encrypt"));
  await t("lengths", async () =>
    [
      "encapsulateKey",
      "encapsulateBits",
      "decapsulateKey",
      "decapsulateBits",
      "getPublicKey",
    ].map((m) => s[m].length),
  );
  await t("args", async () => s.encapsulateBits("ML-KEM-768"));
  await t("args2", async () =>
    s.decapsulateKey(
      "ML-KEM-768",
      kpriv,
      new Uint8Array(1088),
      "AES-GCM",
      true,
    ),
  );
  await t("args3", async () => s.getPublicKey(kpriv));
  return JSON.stringify(out, null, 1);
})();
