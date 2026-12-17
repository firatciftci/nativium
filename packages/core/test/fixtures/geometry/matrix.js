(async () => {
  const out = [];
  const KEYS = [
    "m11",
    "m12",
    "m13",
    "m14",
    "m21",
    "m22",
    "m23",
    "m24",
    "m31",
    "m32",
    "m33",
    "m34",
    "m41",
    "m42",
    "m43",
    "m44",
  ];
  const show = (value) => {
    if (value instanceof DOMMatrixReadOnly)
      return [
        value.constructor.name,
        value.is2D,
        value.isIdentity,
        ...KEYS.map((key) => (Object.is(value[key], -0) ? "-0" : value[key])),
      ];
    if (value instanceof DOMPointReadOnly)
      return [value.constructor.name, value.x, value.y, value.z, value.w];
    if (ArrayBuffer.isView(value))
      return [value.constructor.name, ...Array.from(value)];
    return value;
  };
  const run = (name, call) => {
    try {
      out.push([name, "ok", show(call())]);
    } catch (error) {
      out.push([name, error.name, error.message]);
    }
  };
  const M = (...values) => new DOMMatrix(values);
  const R = (...values) => new DOMMatrixReadOnly(values);
  const general = () =>
    M(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
  const flat = () => M(1, 2, 3, 4, 5, 6);
  const names = (object) => Object.getOwnPropertyNames(object).sort().join();

  out.push([
    "shape",
    names(DOMMatrixReadOnly.prototype),
    names(DOMMatrix.prototype),
    names(DOMMatrixReadOnly),
    names(DOMMatrix),
    DOMMatrix.length,
    DOMMatrixReadOnly.length,
    typeof WebKitCSSMatrix,
    typeof WebKitCSSMatrix === "function" && WebKitCSSMatrix === DOMMatrix,
    Object.getOwnPropertyDescriptor(window, "WebKitCSSMatrix") == null
      ? null
      : Object.keys(Object.getOwnPropertyDescriptor(window, "WebKitCSSMatrix")),
    Object.getPrototypeOf(DOMMatrix) === DOMMatrixReadOnly,
  ]);
  for (const method of [
    "multiply",
    "translate",
    "scale",
    "scale3d",
    "scaleNonUniform",
    "rotate",
    "rotateFromVector",
    "rotateAxisAngle",
    "skewX",
    "skewY",
    "flipX",
    "flipY",
    "inverse",
    "transformPoint",
    "toFloat32Array",
    "toFloat64Array",
    "toJSON",
    "toString",
  ])
    out.push(["length " + method, DOMMatrixReadOnly.prototype[method].length]);
  for (const method of [
    "multiplySelf",
    "preMultiplySelf",
    "translateSelf",
    "scaleSelf",
    "scale3dSelf",
    "rotateSelf",
    "rotateFromVectorSelf",
    "rotateAxisAngleSelf",
    "skewXSelf",
    "skewYSelf",
    "invertSelf",
    "setMatrixValue",
  ])
    out.push(["length " + method, DOMMatrix.prototype[method].length]);

  run("empty", () => new DOMMatrix());
  run("readonly empty", () => new DOMMatrixReadOnly());
  run("undefined", () => new DOMMatrix(undefined));
  run("six", () => flat());
  run("sixteen", () => general());
  run("five", () => M(1, 2, 3, 4, 5));
  run("seventeen", () =>
    M(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17),
  );
  run("typed six", () => new DOMMatrix(new Float32Array([1, 2, 3, 4, 5, 6])));
  run("strings six", () => new DOMMatrix(["1", "2", "3", "4", "5", "6"]));
  run("nan six", () => new DOMMatrix([NaN, 0, 0, 1, 0, 0]));
  run("object init", () => new DOMMatrix({ a: 2 }));
  run("number init", () => new DOMMatrix(5));
  run("null init", () => new DOMMatrix(null));
  run("matrix init", () => new DOMMatrix(general()));
  run("readonly sixteen", () =>
    R(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
  );
  run("three d identity", () =>
    M(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
  );
  run("call without new", () => DOMMatrix());

  for (const text of [
    "",
    "none",
    "  none  ",
    "NONE",
    "matrix(1, 2, 3, 4, 5, 6)",
    "matrix(1,2,3,4,5,6)",
    "matrix3d(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16)",
    "translate(10px, 20px)",
    "translate(10px)",
    "translateX(5px) translateY(6px)",
    "translateZ(7px)",
    "translate3d(1px, 2px, 3px)",
    "translate(1in, 2cm)",
    "translate(1mm, 1pt)",
    "translate(1pc, 1q)",
    "translate(0, 0)",
    "translate(10, 20)",
    "translate(1em)",
    "translate(50%)",
    "translate(1vw)",
    "translate(calc(10px + 5px))",
    "translate(calc(10px + 1em))",
    "rotate(45deg)",
    "rotate(90deg)",
    "rotate(180deg)",
    "rotate(270deg)",
    "rotate(-90deg)",
    "rotate(0.5turn)",
    "rotate(100grad)",
    "rotate(1rad)",
    "rotate(0)",
    "rotate(30deg) translate(10px, 20px)",
    "rotateX(30deg)",
    "rotateY(30deg)",
    "rotateZ(30deg)",
    "rotate3d(1, 1, 0, 45deg)",
    "rotate3d(0, 0, 1, 90deg)",
    "rotate3d(0, 0, 0, 90deg)",
    "scale(2)",
    "scale(2, 3)",
    "scaleX(2)",
    "scaleY(3)",
    "scaleZ(4)",
    "scale3d(2, 3, 4)",
    "scale(50%)",
    "skew(30deg)",
    "skew(30deg, 20deg)",
    "skewX(30deg)",
    "skewY(30deg)",
    "skewX(45deg)",
    "perspective(100px)",
    "perspective(0)",
    "translate(10px) bogus",
    "bogus",
    "inherit",
    "initial",
    "unset",
    "var(--x)",
    "translate(10px), scale(2)",
    "translate(1px, 2px, 3px)",
    "rotate(45)",
    "scale(2) rotate(45deg) translate(5px, 6px) skewX(10deg)",
  ]) {
    run("string " + JSON.stringify(text), () => new DOMMatrix(text));
  }
  run("readonly string", () => new DOMMatrixReadOnly("translate(1px, 2px)"));
  run("readonly bogus", () => new DOMMatrixReadOnly("bogus"));
  run("WebKitCSSMatrix string", () =>
    typeof WebKitCSSMatrix === "function"
      ? new WebKitCSSMatrix("scale(2)")
      : null,
  );
  run("WebKitCSSMatrix empty", () =>
    typeof WebKitCSSMatrix === "function" ? new WebKitCSSMatrix() : null,
  );

  run("fromMatrix empty", () => DOMMatrix.fromMatrix());
  run("fromMatrix undefined", () => DOMMatrix.fromMatrix(undefined));
  run("fromMatrix null", () => DOMMatrix.fromMatrix(null));
  run("fromMatrix a", () => DOMMatrix.fromMatrix({ a: 2, f: 3 }));
  run("fromMatrix m11", () => DOMMatrix.fromMatrix({ m11: 2, m42: 3 }));
  run("fromMatrix mismatch", () => DOMMatrix.fromMatrix({ a: 2, m11: 3 }));
  run("fromMatrix mismatch f", () => DOMMatrix.fromMatrix({ f: 2, m42: 3 }));
  run("fromMatrix match", () => DOMMatrix.fromMatrix({ a: 2, m11: 2 }));
  run("fromMatrix zeros", () => DOMMatrix.fromMatrix({ a: 0, m11: -0 }));
  run("fromMatrix nan", () => DOMMatrix.fromMatrix({ a: NaN, m11: NaN }));
  run("fromMatrix 3d", () => DOMMatrix.fromMatrix({ m13: 1 }));
  run("fromMatrix m33", () => DOMMatrix.fromMatrix({ m33: 2 }));
  run("fromMatrix m44", () => DOMMatrix.fromMatrix({ m44: 2 }));
  run("fromMatrix is2D true conflict", () =>
    DOMMatrix.fromMatrix({ m13: 1, is2D: true }),
  );
  run("fromMatrix is2D true", () => DOMMatrix.fromMatrix({ a: 3, is2D: true }));
  run("fromMatrix is2D false", () =>
    DOMMatrix.fromMatrix({ a: 3, is2D: false }),
  );
  run("fromMatrix m33 zero 2D", () =>
    DOMMatrix.fromMatrix({ m33: 0, is2D: true }),
  );
  run("fromMatrix negative zero", () =>
    DOMMatrix.fromMatrix({ m13: -0, m33: 1 }),
  );
  run("fromMatrix all", () =>
    DOMMatrix.fromMatrix({
      m11: 1,
      m12: 2,
      m13: 3,
      m14: 4,
      m21: 5,
      m22: 6,
      m23: 7,
      m24: 8,
      m31: 9,
      m32: 10,
      m33: 11,
      m34: 12,
      m41: 13,
      m42: 14,
      m43: 15,
      m44: 16,
    }),
  );
  run("fromMatrix matrix", () => DOMMatrix.fromMatrix(general()));
  run("fromMatrix readonly", () => DOMMatrixReadOnly.fromMatrix(flat()));
  run("fromMatrix string field", () => DOMMatrix.fromMatrix({ a: "2" }));
  run("fromMatrix bad field", () => DOMMatrix.fromMatrix({ a: "x" }));
  run("fromMatrix number", () => DOMMatrix.fromMatrix(5));
  run("fromFloat32Array six", () =>
    DOMMatrix.fromFloat32Array(new Float32Array([1, 2, 3, 4, 5, 6])),
  );
  run("fromFloat32Array sixteen", () =>
    DOMMatrixReadOnly.fromFloat32Array(new Float32Array(16).fill(0.1)),
  );
  run("fromFloat32Array five", () =>
    DOMMatrix.fromFloat32Array(new Float32Array(5)),
  );
  run("fromFloat32Array wrong type", () =>
    DOMMatrix.fromFloat32Array(new Float64Array(6)),
  );
  run("fromFloat64Array six", () =>
    DOMMatrix.fromFloat64Array(new Float64Array([1, 2, 3, 4, 5, 6])),
  );
  run("fromFloat64Array seven", () =>
    DOMMatrix.fromFloat64Array(new Float64Array(7)),
  );
  run("fromFloat64Array array", () => DOMMatrix.fromFloat64Array([1, 2]));

  run("multiply", () => general().multiply(flat()));
  run("multiply flat", () => flat().multiply(M(7, 8, 9, 10, 11, 12)));
  run("multiply init", () => flat().multiply({ a: 2, m43: 3 }));
  run("multiply empty", () => flat().multiply());
  run("multiply bad", () => flat().multiply({ a: 1, m11: 2 }));
  run("multiply readonly", () => R(1, 2, 3, 4, 5, 6).multiply(flat()));
  run("translate", () => flat().translate(10, 20));
  run("translate z", () => flat().translate(10, 20, 30));
  run("translate zero z", () => flat().translate(10, 20, 0));
  run("translate none", () => flat().translate());
  run("translate 3d", () => general().translate(1, 2, 3));
  run("scale", () => flat().scale(2));
  run("scale xy", () => flat().scale(2, 3));
  run("scale xyz", () => flat().scale(2, 3, 4));
  run("scale origin", () => flat().scale(2, 3, 1, 10, 20));
  run("scale origin z", () => flat().scale(2, 3, 1, 10, 20, 30));
  run("scale none", () => flat().scale());
  run("scale undefined y", () => flat().scale(2, undefined));
  run("scale 3d general", () => general().scale(2, 3, 4, 5, 6, 7));
  run("scaleNonUniform", () => flat().scaleNonUniform(2, 3));
  run("scaleNonUniform one", () => flat().scaleNonUniform(2));
  run("scaleNonUniform none", () => flat().scaleNonUniform());
  run("scale3d", () => flat().scale3d(2));
  run("scale3d one", () => flat().scale3d(1, 5, 6, 7));
  run("scale3d origin", () => flat().scale3d(2, 5, 6, 7));
  run("scale3d none", () => flat().scale3d());
  run("rotate", () => flat().rotate(30));
  run("rotate 90", () => flat().rotate(90));
  run("rotate 180", () => flat().rotate(180));
  run("rotate -90", () => flat().rotate(-90));
  run("rotate 360", () => flat().rotate(360));
  run("rotate 450", () => flat().rotate(450));
  run("rotate xy", () => flat().rotate(30, 40));
  run("rotate xyz", () => flat().rotate(30, 40, 50));
  run("rotate x00", () => flat().rotate(30, 0, 0));
  run("rotate 00z", () => flat().rotate(0, 0, 50));
  run("rotate undefined", () => flat().rotate(30, undefined, undefined));
  run("rotate none", () => flat().rotate());
  run("rotate general", () => general().rotate(10, 20, 30));
  run("rotate nan", () => flat().rotate(NaN));
  run("rotateFromVector", () => flat().rotateFromVector(1, 1));
  run("rotateFromVector y", () => flat().rotateFromVector(0, 1));
  run("rotateFromVector neg", () => flat().rotateFromVector(-1, 0));
  run("rotateFromVector zero", () => flat().rotateFromVector(0, 0));
  run("rotateFromVector none", () => flat().rotateFromVector());
  run("rotateFromVector x", () => flat().rotateFromVector(3));
  run("rotateAxisAngle", () => flat().rotateAxisAngle(1, 1, 1, 45));
  run("rotateAxisAngle z", () => flat().rotateAxisAngle(0, 0, 1, 45));
  run("rotateAxisAngle z2", () => flat().rotateAxisAngle(0, 0, 2, 90));
  run("rotateAxisAngle x", () => flat().rotateAxisAngle(1, 0, 0, 90));
  run("rotateAxisAngle y", () => flat().rotateAxisAngle(0, 1, 0, 30));
  run("rotateAxisAngle zero axis", () => flat().rotateAxisAngle(0, 0, 0, 45));
  run("rotateAxisAngle none", () => flat().rotateAxisAngle());
  run("rotateAxisAngle zero angle", () => flat().rotateAxisAngle(1, 0, 0, 0));
  run("rotateAxisAngle general", () => general().rotateAxisAngle(1, 2, 3, 40));
  run("skewX", () => flat().skewX(30));
  run("skewX 45", () => flat().skewX(45));
  run("skewX none", () => flat().skewX());
  run("skewY", () => flat().skewY(30));
  run("skewY 90", () => flat().skewY(90));
  run("skewX general", () => general().skewX(20));
  run("flipX", () => flat().flipX());
  run("flipY", () => general().flipY());
  run("inverse", () => flat().inverse());
  run("inverse identity", () => new DOMMatrix().inverse());
  run("inverse 3d", () =>
    M(2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, 5, 6, 7, 1).inverse(),
  );
  run("inverse general", () =>
    M(1, 2, 0, 1, 0, 1, 3, 0, 2, 0, 1, 1, 1, 1, 1, 2).inverse(),
  );
  run("inverse singular", () => general().inverse());
  run("inverse singular 2d", () => M(1, 2, 2, 4, 5, 6).inverse());
  run("inverse rotate", () => flat().rotate(30).inverse());
  run("transformPoint", () => flat().transformPoint({ x: 1, y: 2 }));
  run("transformPoint 3d", () =>
    general().transformPoint({ x: 1, y: 2, z: 3, w: 4 }),
  );
  run("transformPoint none", () => flat().transformPoint());
  run("transformPoint point", () =>
    flat().transformPoint(new DOMPoint(3, 4, 5, 6)),
  );
  run("matrixTransform", () => new DOMPoint(1, 2).matrixTransform(flat()));
  run("matrixTransform init", () =>
    new DOMPoint(1, 2).matrixTransform({ a: 2, m43: 5 }),
  );
  run("matrixTransform bad", () =>
    new DOMPoint(1, 2).matrixTransform({ a: 2, m11: 3 }),
  );
  run("matrixTransform none", () => new DOMPoint(1, 2).matrixTransform());
  run("toFloat32Array", () => flat().rotate(30).toFloat32Array());
  run("toFloat64Array", () => general().toFloat64Array());
  run("toJSON", () => JSON.stringify(flat().toJSON()));
  run("toJSON 3d", () => JSON.stringify(general().toJSON()));
  run("toJSON keys", () => Object.keys(flat().toJSON()).join());
  run("toString 2d", () => flat().toString());
  run("toString 3d", () => general().toString());
  run("toString fractions", () =>
    M(0.1, 1e-7, 1e21, -0, 1 / 3, 123456789.125).toString(),
  );
  run("toString rotate", () => flat().rotate(30).toString());
  run("toString nan", () => M(NaN, 0, 0, 1, 0, 0).toString());
  run("toString infinity", () => M(Infinity, 0, 0, 1, 0, 0).toString());
  run("String()", () => String(new DOMMatrix()));
  run("isIdentity negative zero", () => M(1, -0, 0, 1, 0, 0).isIdentity);
  run(
    "isIdentity 3d",
    () => M(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1).isIdentity,
  );

  for (const key of [
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
    "m13",
    "m14",
    "m23",
    "m24",
    "m31",
    "m32",
    "m33",
    "m34",
    "m43",
    "m44",
  ]) {
    run("set " + key + " 5", () => {
      const m = new DOMMatrix();
      m[key] = 5;
      return m;
    });
  }
  run("set m13 zero", () => {
    const m = new DOMMatrix();
    m.m13 = -0;
    return m;
  });
  run("set m33 one", () => {
    const m = new DOMMatrix();
    m.m33 = 1;
    return m;
  });
  run("set m13 back", () => {
    const m = new DOMMatrix();
    m.m13 = 2;
    m.m13 = 0;
    return m;
  });
  run("set m11 string", () => {
    const m = new DOMMatrix();
    m.m11 = "3";
    return m;
  });
  run("set m11 object", () => {
    const m = new DOMMatrix();
    m.m11 = {};
    return m;
  });
  run("readonly set", () => {
    const m = new DOMMatrixReadOnly();
    m.m11 = 3;
    return m;
  });

  run("multiplySelf", () => flat().multiplySelf(general()));
  run("multiplySelf init", () => flat().multiplySelf({ m33: 3 }));
  run("multiplySelf bad", () => flat().multiplySelf({ b: 1, m12: 2 }));
  run("preMultiplySelf", () => flat().preMultiplySelf(general()));
  run("preMultiplySelf flat", () => flat().preMultiplySelf(flat()));
  run("translateSelf", () => flat().translateSelf(1, 2, 3));
  run("scaleSelf", () => flat().scaleSelf(2, 3, 4, 5, 6, 7));
  run("scaleSelf one", () => flat().scaleSelf(2));
  run("scale3dSelf", () => flat().scale3dSelf(2, 1, 2, 3));
  run("rotateSelf", () => flat().rotateSelf(10, 20, 30));
  run("rotateSelf z", () => flat().rotateSelf(45));
  run("rotateFromVectorSelf", () => flat().rotateFromVectorSelf(3, 4));
  run("rotateAxisAngleSelf", () => flat().rotateAxisAngleSelf(0, 1, 1, 60));
  run("skewXSelf", () => flat().skewXSelf(10));
  run("skewYSelf", () => flat().skewYSelf(10));
  run("invertSelf", () => flat().invertSelf());
  run("invertSelf singular", () => M(1, 2, 2, 4, 5, 6).invertSelf());
  run("invertSelf 3d singular", () => general().invertSelf());
  run("self identity", () => {
    const m = flat();
    return [
      m.multiplySelf() === m,
      m.translateSelf() === m,
      m.invertSelf() === m,
      m.setMatrixValue("none") === m,
    ];
  });
  run("setMatrixValue", () => flat().setMatrixValue("translate(1px, 2px)"));
  run("setMatrixValue 3d", () =>
    flat().setMatrixValue("translate3d(1px, 2px, 3px)"),
  );
  run("setMatrixValue to 2d", () => general().setMatrixValue("scale(2)"));
  run("setMatrixValue empty", () => general().setMatrixValue(""));
  run("setMatrixValue bogus", () => flat().setMatrixValue("bogus"));
  run("setMatrixValue relative", () => flat().setMatrixValue("translate(1em)"));
  run("setMatrixValue none arg", () => flat().setMatrixValue());
  run("setMatrixValue number", () => flat().setMatrixValue(5));
  run("setMatrixValue bogus keeps", () => {
    const m = flat();
    try {
      m.setMatrixValue("bogus");
    } catch {}
    return m;
  });

  run("structuredClone", () => structuredClone(general().rotate(10)));
  run("structuredClone readonly", () => structuredClone(R(1, 2, 3, 4, 5, 6)));
  run("structuredClone 2d", () => structuredClone(flat()));
  run("instanceof", () => [
    flat() instanceof DOMMatrixReadOnly,
    R(1, 2, 3, 4, 5, 6) instanceof DOMMatrix,
    Object.prototype.toString.call(flat()),
    Object.prototype.toString.call(R(1, 2, 3, 4, 5, 6)),
  ]);
  run("readonly results", () => [
    R(1, 2, 3, 4, 5, 6).translate(1, 2).constructor.name,
    R(1, 2, 3, 4, 5, 6).inverse().constructor.name,
    DOMMatrixReadOnly.fromMatrix().constructor.name,
    DOMMatrixReadOnly.fromFloat64Array(new Float64Array(6)).constructor.name,
  ]);
  run("illegal invocation", () =>
    Object.getOwnPropertyDescriptor(DOMMatrixReadOnly.prototype, "a").get.call(
      {},
    ),
  );

  const I = () => new DOMMatrix();
  for (const [name, call] of [
    ["float translate", () => I().translate(0.1, 0.2)],
    ["float scale", () => I().scale(0.1)],
    ["axis scale", () => I().scale(-1)],
    ["full translate", () => M(1, 0, 0, 1, 0.1, 0.2).translate(0.3)],
    ["full inverse", () => M(0.1, 0, 0, 0.2, 0, 0).inverse()],
    ["axis inverse", () => I().translate(1, 2).inverse()],
    ["axis float inverse", () => I().scale(3).inverse()],
    ["planar inverse", () => M(3, 0, 0, 7, 1, 1).inverse()],
    [
      "3d identity inverse",
      () => M(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1).inverse(),
    ],
    ["tiny inverse", () => M(1e-20, 1e-21, 0, 1e-20, 0, 0).inverse()],
    ["axis tiny inverse", () => I().scale(1e-20).inverse()],
    ["axis flipX", () => I().flipX()],
    ["axis times axis", () => I().scale(-1, 1).multiply(I().scale(-1, 1))],
    ["axis times rotated", () => I().multiply(I().rotate(180))],
    ["rotated times axis", () => I().rotate(180).multiply(I())],
    ["planar times rotated", () => flat().multiply(I().rotate(180))],
    ["premultiply planar", () => flat().preMultiplySelf(M(-1, 0, 0, -1, 0, 0))],
    [
      "premultiply 3d planar",
      () =>
        flat().preMultiplySelf(
          M(-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
        ),
    ],
    ["planar float translate", () => flat().translate(0.1, 0.2)],
    ["planar scale -1", () => flat().scale(-1)],
    ["scale3d -1", () => I().scale3d(-1)],
    ["axis rotate z 180", () => I().rotateAxisAngle(0, 0, 1, 180)],
    ["axis rotate -z 180", () => I().rotateAxisAngle(0, 0, -1, 180)],
    ["axis rotate xyz 180", () => I().rotateAxisAngle(1, 1, 1, 180)],
    [
      "general inverse fractions",
      () =>
        M(
          0.3,
          0.7,
          1.1,
          0.2,
          0.9,
          0.4,
          0.6,
          0.5,
          0.8,
          0.1,
          0.35,
          0.45,
          0.25,
          0.65,
          0.15,
          0.95,
        ).inverse(),
    ],
    [
      "planar inverse fractions",
      () => M(0.3, 0.7, 0.9, 0.4, 0.25, 0.65).inverse(),
    ],
    ["float 3d scale", () => I().scale(0.1, 0.2, 0.3)],
    ["float 3d translate", () => flat().translate(0.1, 0.2, 0.3)],
    ["axis skew", () => I().skewX(10)],
    ["planar point", () => flat().transformPoint({ x: 0.1, y: 0.2 })],
    ["float overflow", () => I().translate(1e40, 0)],
    ["axis float accumulate", () => I().scale(0.1).scale(3)],
    ["axis float translate scaled", () => I().scale(0.1).translate(0.3)],
    ["axis float translate inverse", () => I().translate(0.3).inverse()],
    ["axis times full", () => I().translate(0.1).multiply(I())],
    ["axis premultiply full", () => I().translate(0.1).preMultiplySelf(flat())],
    ["string float", () => new DOMMatrix("translate(0.1px) scale(0.3)")],
    ["string float order", () => new DOMMatrix("scale(0.1) translate(1px)")],
    [
      "string doubles",
      () => new DOMMatrix("matrix(0.1, 0, 0, 0.2, 0.3, 0.4) translate(1px)"),
    ],
    ["string skew scale", () => new DOMMatrix("skewX(10deg) scale(-1)")],
    ["string scale skew", () => new DOMMatrix("scale(-1) skewX(10deg)")],
    [
      "string perspective",
      () => new DOMMatrix("perspective(30px) translate(1px)"),
    ],
    ["string perspective clamp", () => new DOMMatrix("perspective(0.1px)")],
    ["string perspective negative", () => new DOMMatrix("perspective(-1px)")],
    [
      "string rotate matrix",
      () => new DOMMatrix("rotate(30deg) matrix(1, 2, 3, 4, 5, 6)"),
    ],
    ["string 3d zero", () => new DOMMatrix("translate3d(1px, 2px, 0)")],
    ["string scale3d one", () => new DOMMatrix("scale3d(2, 3, 1)")],
    ["string translateZ zero", () => new DOMMatrix("translateZ(0)")],
    ["string rotateX zero", () => new DOMMatrix("rotateX(0deg)")],
    ["string spaces", () => new DOMMatrix("  ")],
    ["string none twice", () => new DOMMatrix("none none")],
    ["string none after", () => new DOMMatrix("translate(1px) none")],
    ["string exponent", () => new DOMMatrix("translate(0.1px, 1.5e1px)")],
    ["string upper", () => new DOMMatrix("TRANSLATE(1PX)")],
    ["string grad", () => new DOMMatrix("rotate(33.3grad)")],
    ["string turn", () => new DOMMatrix("rotate(0.1turn)")],
    ["string rad", () => new DOMMatrix("rotate(0.123rad)")],
    ["string skew rad", () => new DOMMatrix("skew(0.3rad)")],
    [
      "string units",
      () =>
        new DOMMatrix(
          "translate(2cm, 3mm) translate(7q, 9pt) translate(5pc, 0.3in)",
        ),
    ],
    ["string clamp scale", () => new DOMMatrix("scale(1e40)")],
    ["string clamp length", () => new DOMMatrix("translate(1e40px)")],
    ["string calc angle", () => new DOMMatrix("rotate(calc(10deg + 0.1rad))")],
    ["string calc number", () => new DOMMatrix("scale(calc(2 * 3))")],
    ["string calc units", () => new DOMMatrix("translate(calc(1in + 1px))")],
    ["string min", () => new DOMMatrix("translate(min(1px, 2px))")],
    ["string rem", () => new DOMMatrix("translate(1rem)")],
    ["string translateZ percent", () => new DOMMatrix("translateZ(50%)")],
    ["string empty args", () => new DOMMatrix("translate()")],
    [
      "string calc mismatch",
      () => new DOMMatrix("translate(calc(1px + 1deg))"),
    ],
    ["vector zero then scale", () => I().rotateFromVector(0, 0).scale(-1)],
    ["rotate zero then scale", () => I().rotate(0).scale(-1)],
    ["skew zero then scale", () => I().skewX(0).scale(-1)],
    [
      "axis angle zero then scale",
      () => I().rotateAxisAngle(0, 0, 1, 0).scale(-1),
    ],
    ["axis zero then scale", () => I().rotateAxisAngle(0, 0, 0, 30).scale(-1)],
    [
      "set fraction",
      () => {
        const m = I();
        m.a = 0.1;
        return m.scale(-1);
      },
    ],
    [
      "set e fraction",
      () => {
        const m = I();
        m.e = 0.1;
        return m;
      },
    ],
    ["fromFloat32Array none", () => DOMMatrix.fromFloat32Array()],
    ["clone point", () => structuredClone(new DOMPoint(1, 2, 3, 4))],
    ["clone readonly point", () => structuredClone(new DOMPointReadOnly(1, 2))],
    [
      "point transform readonly",
      () => new DOMPointReadOnly(1, 2).matrixTransform({ e: 3 }),
    ],
  ])
    run(name, call);

  const worker = new Worker(
    URL.createObjectURL(
      new Blob(
        [
          `const run = (call) => { try { return ["ok", String(call())]; } catch (error) { return [error.name, error.message]; } };
          postMessage([
            typeof WebKitCSSMatrix,
            run(() => new DOMMatrix().skewX(30).rotateAxisAngle(1, 0, 0, 30).toString()),
            run(() => new DOMMatrix("scale(2)")),
            run(() => new DOMMatrix("")),
            run(() => new DOMMatrix().setMatrixValue("scale(2)")),
            run(() => new DOMMatrixReadOnly("none")),
            run(() => new DOMMatrix().scale3d(2).toString()),
          ]);`,
        ],
        { type: "text/javascript" },
      ),
    ),
  );
  out.push([
    "worker",
    await new Promise((resolve) => {
      worker.onmessage = (event) => resolve(event.data);
      worker.onerror = (event) => resolve(["error", event.message]);
    }),
  ]);
  worker.terminate();
  return out;
})();
