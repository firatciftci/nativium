import { order } from "./order.ts";

order.push("slow start");
await Promise.resolve();
order.push("slow end");
