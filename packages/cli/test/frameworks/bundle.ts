import process from "node:process";
import { bundleApp } from "nativium/internal/build";

const [root = "", outDir = ""] = process.argv.slice(2);
const app = await bundleApp(root, { outDir });
process.stdout.write(`\n${JSON.stringify(app.bundle)}\n`);
