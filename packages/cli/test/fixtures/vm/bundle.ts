import process from "node:process";
import { bundleApp } from "nativium/internal/build";

const [app = "", outDir = ""] = process.argv.slice(2);
const { bundle } = await bundleApp(app, { outDir, hasBytecode: false });
process.stdout.write(`vm bundle ${bundle}\n`);
