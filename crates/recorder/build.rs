use std::path::PathBuf;

fn slice(target: &str) -> Option<&'static str> {
    Some(match target {
        "aarch64-apple-darwin" => "darwin-arm64",
        "aarch64-apple-ios" => "ios-arm64",
        "aarch64-apple-ios-sim" => "iossim-arm64",
        "aarch64-linux-android" => "android-arm64-v8a",
        "x86_64-linux-android" => "android-x86_64",
        "x86_64-unknown-linux-gnu" => "linux-x64",
        "aarch64-unknown-linux-gnu" => "linux-arm64",
        _ => return None,
    })
}

fn main() {
    println!("cargo:rerun-if-changed=cpp/codecs.c");
    println!("cargo:rerun-if-env-changed=NATIVIUM_CODECS");
    let target = std::env::var("TARGET").unwrap_or_default();
    let root = std::env::var_os("NATIVIUM_CODECS")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME").map(|home| {
                PathBuf::from(home).join(".cache/nativium/codecs/vpx1.17.0-opus1.6.1-aom3.15.3-3")
            })
        });
    let Some(directory) = root
        .zip(slice(&target))
        .map(|(root, slice)| root.join(slice))
    else {
        return;
    };
    let lib = directory.join("lib");
    let has_vpx = lib.join("libvpx.a").exists();
    let has_opus = lib.join("libopus.a").exists() && !target.contains("apple-ios");
    let has_aom = lib.join("libaom.a").exists();
    println!("cargo:rerun-if-changed={}", lib.display());
    if !has_vpx && !has_opus && !has_aom {
        return;
    }
    let mut build = cc::Build::new();
    build
        .file("cpp/codecs.c")
        .include(directory.join("include"))
        .include(directory.join("include/opus"));
    if has_vpx {
        build.define("SN_HAS_VPX", None);
        println!("cargo:rustc-cfg=has_vpx");
    }
    if has_opus {
        build.define("SN_HAS_OPUS", None);
        println!("cargo:rustc-cfg=has_opus");
    }
    if has_aom {
        build.define("SN_HAS_AOM", None);
        println!("cargo:rustc-cfg=has_aom");
    }
    build.compile("nativium_recorder_codecs");
    println!("cargo:rustc-link-search=native={}", lib.display());
    if has_vpx {
        println!("cargo:rustc-link-lib=static=vpx");
    }
    if has_opus {
        println!("cargo:rustc-link-lib=static=opus");
    }
    if has_aom {
        println!("cargo:rustc-link-lib=static=aom");
    }
}
