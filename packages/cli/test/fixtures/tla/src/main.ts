import { order } from "./order.ts";
import "./slow.ts";
import "./sibling.ts";

order.push("main");
const lazy = await import("./lazy.ts");
order.push(`lazy ${lazy.value}`);
const worker = new Worker(new URL("worker.ts", import.meta.url), {
  type: "module",
});
worker.addEventListener("message", (event) => {
  order.push(String(event.data));
});
