import { fileURLToPath } from "node:url";

export const CLIENT_TYPES = fileURLToPath(
  new URL("../client.d.ts", import.meta.url),
);
