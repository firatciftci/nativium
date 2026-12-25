import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { License } from "#core/native/output";

const LIST = path.join(import.meta.dirname, "licenses", "hermes.json");

type Listed = { hermes: Array<License>; toolchain: Array<License> };

export function hermesLicenses(commit: string): Listed {
  const listed = JSON.parse(readFileSync(LIST, "utf8")) as Listed;
  if (listed.hermes[0]?.version !== commit)
    throw new Error(
      `hermes.json lists the notices of Hermes ${listed.hermes[0]?.version ?? ""}, not ${commit}; write it again with node scripts/hermes.ts licenses`,
    );
  return listed;
}

function comment(file: string): string {
  const text = readFileSync(file, "utf8");
  const block = Array.from(
    text.matchAll(/\/\*[\s\S]*?\*\//g),
    ([found]) => found,
  ).find((found) => /copyright/i.test(found));
  if (block == null) throw new Error(`${file} has no license comment`);
  return block
    .replace(/^\/\*+-?/, "")
    .replace(/\**\/$/, "")
    .replaceAll(/^ ?\* ?/gm, "");
}

function lineComment(file: string, from: string, to: string): string {
  const text = readFileSync(file, "utf8");
  const start = text.indexOf(from);
  const end = text.indexOf(to, start);
  if (start === -1 || end === -1)
    throw new Error(`${file} has no license from "${from}" to "${to}"`);
  return text.slice(start, end).replaceAll(/^\/\/ {0,4}/gm, "");
}

function plain(html: string): string {
  return html
    .replace(/^[\s\S]*<body[^>]*>/, "")
    .replaceAll(/<[^>]+>/g, "")
    .replaceAll("&quot;", '"')
    .replaceAll("&copy;", "(c)")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

function trim(licenses: Array<License>): Array<License> {
  return licenses.map((license) => ({
    ...license,
    text: license.text.replaceAll(/[ \t\r]+$/gm, "").trim(),
  }));
}

export function writeHermesLicenses(source: string, commit: string): void {
  const read = (...file: Array<string>): string =>
    readFileSync(path.join(source, ...file), "utf8");
  const external = path.join(source, "external");
  const support = path.join(external, "llvh", "lib", "Support");
  const builtins = path.join(source, "lib", "InternalJavaScript");
  const boost = read(
    "external",
    "boost",
    "boost_1_86_0",
    "LICENSE_1_0.txt",
  ).trim();
  const zig = execFileSync("zig", ["env"], { encoding: "utf8" });
  const libraries = /lib_dir"?\s*[=:]\s*"([^"]+)"/.exec(zig)?.[1];
  if (libraries == null) throw new Error("zig env names no lib_dir");
  const version = execFileSync("zig", ["version"], { encoding: "utf8" }).trim();
  const listed: Listed = {
    hermes: [
      {
        name: "hermes",
        version: commit,
        identifier: "MIT",
        text: read("LICENSE"),
      },
      {
        name: "llvh",
        version: "",
        identifier: "Apache-2.0 WITH LLVM-exception",
        text: read("external", "llvh", "LICENSE.txt"),
      },
      {
        name: "llvh ConvertUTF",
        version: "",
        identifier: "Unicode-TOU",
        text: comment(path.join(support, "ConvertUTF.cpp")),
      },
      {
        name: "llvh regex",
        version: "",
        identifier: "BSD-3-Clause",
        text: comment(path.join(support, "regcomp.c")),
      },
      {
        name: "llvh strlcpy",
        version: "",
        identifier: "ISC",
        text: comment(path.join(support, "regstrlcpy.c")),
      },
      {
        name: "libc++ regex",
        version: "",
        identifier: "NCSA OR MIT",
        text: read("include", "hermes", "Regex", "LICENSE.TXT"),
      },
      {
        name: "dtoa",
        version: "",
        identifier: "dtoa",
        text: comment(path.join(external, "dtoa", "dtoa.c")),
      },
      {
        name: "dragonbox",
        version: "",
        identifier: "BSL-1.0",
        text: `Copyright 2020-2025 Junekey Jeon\n\n${boost}`,
      },
      {
        name: "fast_float",
        version: "8.1.0",
        identifier: "MIT",
        text: lineComment(
          path.join(external, "fast_float", "fast_float", "fast_float.h"),
          "//    MIT License",
          "// Apache License (Version 2.0) Notice",
        ),
      },
      { name: "boost", version: "1.86.0", identifier: "BSL-1.0", text: boost },
      {
        name: "zip and miniz",
        version: "",
        identifier: "Unlicense",
        text: read("external", "zip", "UNLICENSE"),
      },
      {
        name: "icu",
        version: "",
        identifier: "ICU",
        text: plain(read("external", "icu_decls", "license.html")),
      },
      {
        name: "es-iterator-helpers",
        version: "",
        identifier: "MIT",
        text: comment(path.join(builtins, "06-IteratorObject.js")),
      },
      {
        name: "math-sum-precise",
        version: "",
        identifier: "BSD-3-Clause",
        text: comment(path.join(builtins, "20-MathPrototypeSumPrecise.js")),
      },
    ],
    toolchain: [
      ["libc++", "Apache-2.0 WITH LLVM-exception", "libcxx/LICENSE.TXT"],
      ["libc++abi", "Apache-2.0 WITH LLVM-exception", "libcxxabi/LICENSE.TXT"],
      ["libunwind", "Apache-2.0 WITH LLVM-exception", "libunwind/LICENSE.TXT"],
      ["musl", "MIT", "libc/musl/COPYRIGHT"],
      ["mingw-w64", "ZPL-2.1", "libc/mingw/COPYING"],
    ].map(([name = "", identifier = "", file = ""]) => ({
      name,
      version: `zig ${version}`,
      identifier,
      text: readFileSync(path.join(libraries, file), "utf8"),
    })),
  };
  writeFileSync(
    LIST,
    `${JSON.stringify({ hermes: trim(listed.hermes), toolchain: trim(listed.toolchain) }, null, 2)}\n`,
  );
}
