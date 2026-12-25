const DARWIN = "libnativium_node.dylib";
const LINUX = "libnativium_node.so";
const WINDOWS = "nativium_node.dll";
export const TARGETS: Record<
  string,
  { triple: string; library: string; libc?: "gnu" | "musl" }
> = {
  "darwin-arm64": { triple: "aarch64-apple-darwin", library: DARWIN },
  "darwin-x64": { triple: "x86_64-apple-darwin", library: DARWIN },
  "linux-x64-gnu": {
    triple: "x86_64-unknown-linux-gnu",
    library: LINUX,
    libc: "gnu",
  },
  "linux-arm64-gnu": {
    triple: "aarch64-unknown-linux-gnu",
    library: LINUX,
    libc: "gnu",
  },
  "linux-x64-musl": {
    triple: "x86_64-unknown-linux-musl",
    library: LINUX,
    libc: "musl",
  },
  "linux-arm64-musl": {
    triple: "aarch64-unknown-linux-musl",
    library: LINUX,
    libc: "musl",
  },
  "win32-x64-msvc": { triple: "x86_64-pc-windows-msvc", library: WINDOWS },
  "win32-arm64-msvc": { triple: "aarch64-pc-windows-msvc", library: WINDOWS },
};
