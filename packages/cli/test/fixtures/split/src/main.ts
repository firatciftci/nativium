import { label } from "./both.ts";
import { state } from "./state.ts";

state.count = 100;
const out = document.createElement("p");
out.title = label("main");
document.body.append(out);
Object.assign(globalThis, {
  splitLoad: async (name: "first" | "second") => {
    const module =
      name === "first"
        ? await import("./first.ts")
        : await import("./second.ts");
    out.textContent = module.text;
    return module.text;
  },
});
