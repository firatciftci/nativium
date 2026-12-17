import { buildAndroidDevApp } from "nativium/internal/android";
import { devShell } from "nativium/internal/build";
import { buildIosDevApp } from "nativium/internal/ios";
import path from "node:path";
import process from "node:process";

const args = process.argv.slice(2);
const target = args.find((arg) => arg !== "ios" && arg !== "android");
const root =
  target == null
    ? path.resolve(import.meta.dirname, "..")
    : path.resolve(target);
const platforms = args.filter((arg) => arg !== target);
const isAll = platforms.length === 0;
if (isAll || platforms.includes("android"))
  process.stdout.write(
    `${await buildAndroidDevApp(await devShell(root, "android"), ["arm64-v8a"])}\n`,
  );
if (isAll || platforms.includes("ios"))
  process.stdout.write(
    `${await buildIosDevApp(await devShell(root, "ios"))}\n`,
  );
