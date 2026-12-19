import { readFileSync } from "node:fs";
import process from "node:process";

const pinned = readFileSync(".node-version", "utf8").trim();
const running = process.versions.node;
if (running === pinned) {
  process.stdout.write(`Node.js ${running}\n`);
} else {
  process.stdout.write(
    `infrastructure failure: Node.js ${running} runs this checkout, but .node-version pins ${pinned}; put Node.js ${pinned} first on PATH, then rerun\n`,
  );
  process.exitCode = 75;
}
