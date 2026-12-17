import { start } from "./app.ts";
import "./workers.ts";

const current = { stop: start(document.body) };

import.meta.hot?.accept("./app.ts", (next) => {
  const swap: unknown = next?.start;
  if (typeof swap !== "function") return;
  current.stop();
  current.stop = (swap as typeof start)(document.body);
});
