import { readFileSync } from "node:fs";

export function splitFragments(file: URL): Array<string> {
  const bytes = readFileSync(file);
  const parts: Array<string> = [];
  let start = 0;
  let at = 0;
  while (at + 8 <= bytes.length) {
    const size = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    if (type === "moof" && at > start) {
      parts.push(bytes.subarray(start, at).toString("base64"));
      start = at;
    }
    at += size;
  }
  parts.push(bytes.subarray(start).toString("base64"));
  return parts;
}
