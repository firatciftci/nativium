use std::path::PathBuf;
use std::process::Command;

fn node_include() -> PathBuf {
    if let Some(dir) = std::env::var_os("NODE_INCLUDE_DIR") {
        return PathBuf::from(dir);
    }
    let output = Command::new("node")
        .args([
            "-p",
            "require('path').resolve(process.execPath, '../../include/node')",
        ])
        .output()
        .expect("node runs");
    PathBuf::from(String::from_utf8(output.stdout).expect("utf-8 path").trim())
}

fn main() {
    napi_build::setup();
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rustc-cdylib-link-arg=-Wl,-install_name,@rpath/nativium.node");
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        return;
    }
    println!("cargo:rerun-if-changed=cpp");
    println!("cargo:rerun-if-env-changed=NODE_INCLUDE_DIR");
    cc::Build::new()
        .cpp(true)
        .std("c++20")
        .flag("-isystem")
        .flag(node_include())
        .file("cpp/nativium_v8.cpp")
        .compile("nativium_v8");
}
