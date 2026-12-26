import "./look.css";

Object.assign(globalThis, {
  fail(name) {
    if (name === "") throw new Error("thrown in the entry");
    return name;
  },
  async failLater() {
    const { fail } = await import("./lazy.js");
    return fail("");
  },
});
