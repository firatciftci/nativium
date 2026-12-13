# Patches

This folder holds Taffy 0.16.1 from crates.io (MIT, see LICENSE), which Nativium's core uses through `[patch.crates-io]` in the workspace Cargo.toml. Each change below names its source. Drop a change once a Taffy release includes it; drop the folder once none are left.

- `src/lib.rs`: the README doctest module is removed, so the copy needs no README.
- Fixes from Taffy's main branch after 0.16.1 (#1446, #1447, #1454, #1455, #1457, #1458, and #1459). These keep measured flex sizes consistent between measuring and layout and unify leaf aspect-ratio sizing. They also measure wrapped stretch items against definite cross space, resolve indefinite calc() bases against zero, and check the laid-out width of tables and replaced boxes when fitting them beside floats. A stretched cross size isn't clamped by min/max sizes transferred through the aspect ratio, and the intrinsic main size keeps zero grow factors and min/max bounds.
- `src/compute/flexbox.rs`: when the flex factors sum to less than 1, the initial free space is scaled by that sum, without subtracting the gaps a second time (DioxusLabs/taffy#1466).
- `src/compute/flexbox.rs`: the space that cross-axis auto margins share is clamped at zero, as Chromium does.
