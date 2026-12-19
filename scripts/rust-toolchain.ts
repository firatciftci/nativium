import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const file = path.join(process.cwd(), "rust-toolchain.toml");
const pinned = /^channel = "([^"]+)"/m.exec(readFileSync(file, "utf8"))?.[1];
const rustc = execFileSync("rustc", ["-V"], { encoding: "utf8" }).trim();
const active = execFileSync("rustup", ["show", "active-toolchain"], {
  encoding: "utf8",
}).trim();
const running = /^rustc (\S+)/.exec(rustc)?.[1];
if (running === pinned && active.endsWith(`(overridden by '${file}')`)) {
  process.stdout.write(`${rustc}\n`);
} else {
  process.stdout.write(
    `infrastructure failure: rustc ${running ?? "?"} runs this checkout from ${active}, but rust-toolchain.toml pins ${pinned ?? "?"}; unset RUSTUP_TOOLCHAIN and remove any rustup override for this folder (rustup override unset), then rerun\n`,
  );
  process.exitCode = 75;
}
