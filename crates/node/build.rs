use std::path::{Path, PathBuf};
use std::process::Command;

const FETCH: &str = r#"
const [url, file, name, sums] = process.argv.slice(1);
const { createHash } = require("node:crypto");
const { writeFileSync } = require("node:fs");
(async () => {
  const want = (await (await fetch(sums)).text())
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .find(([, entry]) => entry === name)?.[0];
  if (want == null) throw new Error(`${name} isn't listed in ${sums}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const got = createHash("sha256").update(bytes).digest("hex");
  if (got !== want) throw new Error(`${name}: SHA-256 ${got}, SHASUMS256.txt says ${want}`);
  writeFileSync(file, bytes);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
"#;

fn node(args: &[&str]) -> String {
    let output = Command::new("node").args(args).output().expect("node runs");
    assert!(
        output.status.success(),
        "node failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout)
        .expect("utf-8 output")
        .trim()
        .to_owned()
}

fn fetch(version: &str, name: &str, file: &Path) {
    if file.exists() {
        return;
    }
    let dist = format!("https://nodejs.org/dist/{version}");
    let partial = file.with_extension("partial");
    node(&[
        "-e",
        FETCH,
        &format!("{dist}/{name}"),
        partial.to_str().expect("utf-8 path"),
        name,
        &format!("{dist}/SHASUMS256.txt"),
    ]);
    std::fs::rename(&partial, file).expect("rename download");
}

fn windows_node(out: &Path) -> PathBuf {
    let version = node(&["-p", "process.version"]);
    let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("x86_64") => "x64",
        Ok("aarch64") => "arm64",
        other => panic!("no node.lib for {other:?}"),
    };
    let dir = out.join(format!("node-{version}-{arch}"));
    std::fs::create_dir_all(&dir).expect("create node dir");
    fetch(
        &version,
        &format!("win-{arch}/node.lib"),
        &dir.join("node.lib"),
    );
    let headers = format!("node-{version}-headers.tar.gz");
    let include = dir.join(format!("node-{version}/include/node"));
    if !include.exists() {
        fetch(&version, &headers, &dir.join(&headers));
        let status = Command::new("tar")
            .arg("-xzf")
            .arg(&headers)
            .current_dir(&dir)
            .status()
            .expect("tar runs");
        assert!(status.success(), "tar failed on {headers}");
    }
    println!("cargo:rustc-link-search=native={}", dir.display());
    println!("cargo:rustc-link-lib=dylib=node");
    include
}

fn node_include() -> PathBuf {
    if let Some(dir) = std::env::var_os("NODE_INCLUDE_DIR") {
        return PathBuf::from(dir);
    }
    PathBuf::from(node(&[
        "-p",
        "require('path').resolve(process.execPath, '../../include/node')",
    ]))
}

fn main() {
    napi_build::setup();
    println!("cargo:rerun-if-changed=cpp");
    println!("cargo:rerun-if-env-changed=NODE_INCLUDE_DIR");
    let mut build = cc::Build::new();
    build.cpp(true).std("c++20").file("cpp/nativium_v8.cpp");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("OUT_DIR"));
        build
            .include(windows_node(&out))
            .flag("/Zc:__cplusplus")
            .define("NOMINMAX", None);
    } else {
        build.flag("-isystem").flag(node_include());
    }
    build.compile("nativium_v8");
}
