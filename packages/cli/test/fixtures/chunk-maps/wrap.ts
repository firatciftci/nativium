import type { Rolldown } from "vite";
import { wrapChunk } from "@nativium/vite/internal/chunks";
import process from "node:process";

const LINE =
  'export const part = { name: "a part of a large chunk", total: 1 };';
const count = Math.ceil(24_000_000 / (LINE.length + 1));
const code = `${LINE}\n`.repeat(count);
const mappings = "AAAA,aAAa,CAAC,IAAI,GAAG,EAAE,IAAI,CAAC;".repeat(count);
const chunk = {
  type: "chunk",
  fileName: "main.js",
  code,
  map: { mappings },
} as Rolldown.OutputChunk;
const map = {
  type: "asset",
  source: JSON.stringify({ sourcesContent: [code], mappings }),
} as Rolldown.OutputAsset;

wrapChunk({ "main.js.map": map }, chunk, "before\n", "\nafter");
process.stdout.write(
  JSON.stringify([
    chunk.code.length,
    Math.round(process.resourceUsage().maxRSS / 1024),
  ]),
);
