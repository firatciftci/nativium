import { order } from "./order.ts";

order.push("lazy start");
await Promise.resolve();
export const value = 4;
order.push("lazy end");
