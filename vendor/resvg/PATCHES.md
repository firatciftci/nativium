# Patches

This folder holds resvg 0.51.0 from crates.io (Apache-2.0 OR MIT, see LICENSE-APACHE and LICENSE-MIT), which Nativium's core uses through `[patch.crates-io]` in the workspace Cargo.toml. Drop the folder once a resvg release lets an embedder decode raster images itself.

- `src/image.rs`: raster images go through a decoder that the embedder sets with `set_raster_decoder`, instead of the `raster-images` feature and its GIF, WebP, and JPEG decoders. The core decodes them as it does every other image, with the platform's codecs on iOS and Android and with its own Rust decoders in the Node binding.
- This copy leaves out the command-line binary, its examples, the `pico-args` dependency, and the features the core doesn't use (`svgz`, `text`, `system-fonts`, and `memmap-fonts`).
