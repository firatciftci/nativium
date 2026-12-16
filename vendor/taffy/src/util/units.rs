//! Layout units: lengths resolve to whole 1/64ths of a device pixel, like Chromium's `LayoutUnit`

#[cfg(feature = "std")]
std::thread_local! {
    static UNITS: core::cell::Cell<f32> = const { core::cell::Cell::new(64.0) };
}

/// Sets how many layout units make one CSS pixel on this thread: 64 times the device scale
pub fn set_layout_units(units: f32) {
    #[cfg(feature = "std")]
    UNITS.set(units);
    #[cfg(not(feature = "std"))]
    let _ = units;
}

/// How many layout units make one CSS pixel on this thread
pub fn layout_units() -> f32 {
    #[cfg(feature = "std")]
    return UNITS.get();
    #[cfg(not(feature = "std"))]
    64.0
}

/// A percentage of a basis, truncated to layout units as Chromium's `MinimumValueForLength` does
pub fn percent(basis: f32, fraction: f32) -> f32 {
    let units = layout_units();
    let device = (basis * units).round() / 64.0;
    let value = device * (fraction * 100.0) / 100.0;
    (value * 64.0).trunc() / units
}
