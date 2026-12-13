# Patches

This folder holds Taffy 0.16.1 from crates.io (MIT, see LICENSE), which Nativium's core uses through `[patch.crates-io]` in the workspace Cargo.toml. Each change below names its source. Drop a change once a Taffy release includes it; drop the folder once none are left.

- `src/lib.rs`: the README doctest module is removed, so the copy needs no README.
