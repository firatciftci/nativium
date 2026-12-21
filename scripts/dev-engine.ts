import { devEngine } from "nativium/internal/engine";
import process from "node:process";

const [folder] = process.argv.slice(2);
if (folder == null)
  throw new Error("usage: node scripts/dev-engine.ts <folder>");
process.stdout.write(await devEngine(folder));
