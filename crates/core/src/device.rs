use std::cell::Cell;

thread_local! {
    static SCALE: Cell<f32> = const { Cell::new(1.0) };
    static WHOLE_LINES: Cell<bool> = const { Cell::new(false) };
}

pub fn set_env(env: &crate::style::Env) {
    let scale = env.scale;
    SCALE.set(if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    });
    taffy::util::set_layout_units(units());
    WHOLE_LINES.set(env.profile == crate::style::Profile::Ios);
    crate::apple::set_env(env);
}

pub fn with_scale<T>(scale: f32, body: impl FnOnce() -> T) -> T {
    let before = SCALE.replace(scale);
    let value = body();
    SCALE.set(before);
    value
}

pub fn whole_lines() -> bool {
    WHOLE_LINES.get()
}

pub fn scale() -> f32 {
    SCALE.get()
}

pub fn units() -> f32 {
    64.0 * scale()
}

const EPSILON: f32 = 1e-3;
const UNIT_EPSILON: f32 = 0.02;

fn slack(value: f32) -> f32 {
    (value.abs() * 4.0 * f32::EPSILON).max(0.002)
}

pub fn trunc_unit(px: f32) -> f32 {
    let value = px * units();
    (value + slack(value).copysign(px)).trunc() / units()
}

pub fn scale_unit(px: f32, factor: f32) -> f32 {
    let units = units();
    let layout = (px * units).round() / 64.0;
    (layout * factor * 64.0).trunc() / units
}

pub fn unit_span(start: f32, size: f32) -> f32 {
    let units = f64::from(units());
    let edge = |px: f32| (f64::from(px) * units + f64::from(UNIT_EPSILON.copysign(px))).trunc();
    ((edge(start + size) - edge(start)) / units) as f32
}

pub fn floor_unit(px: f32) -> f32 {
    let units = units();
    (px * units + UNIT_EPSILON).floor() / units
}

pub fn round_unit(px: f32) -> f32 {
    let units = units();
    (px * units).round() / units
}

pub fn ceil_unit(px: f64) -> f32 {
    let units = f64::from(units());
    let value = px * units;
    ((value - value.abs() * F32_SPAN).ceil() / units) as f32
}

const F32_SPAN: f64 = 1.0 / (1u64 << 23) as f64;

pub fn trunc(px: f32) -> f32 {
    let scale = scale();
    (px * scale + EPSILON.copysign(px)).trunc() / scale
}

pub fn floor(px: f32) -> f32 {
    let scale = scale();
    (px * scale + EPSILON).floor() / scale
}

pub fn round(px: f32) -> f32 {
    let scale = scale();
    (px * scale).round() / scale
}

pub fn pixels(px: f32) -> f32 {
    (px * scale() + EPSILON).floor()
}

pub fn snap(px: f32) -> f32 {
    let scale = scale();
    (((px * scale * 64.0).round() / 64.0) + 0.5).floor() / scale
}

pub fn ceil(px: f32) -> f32 {
    let scale = scale();
    (px * scale - 1e-3).ceil() / scale
}

pub fn line_width(px: f32) -> f32 {
    let scale = scale();
    let device = px * scale;
    if device <= 0.0 {
        0.0
    } else if device < 1.0 {
        1.0 / scale
    } else {
        (device + EPSILON).floor() / scale
    }
}

pub fn layout_unit(px: f32) -> f32 {
    (px * scale() * 64.0).trunc() / units()
}

pub fn client(px: f32) -> f32 {
    let scale = scale();
    let device = ((f64::from(px) * f64::from(scale) * 64.0).round() / 64.0) as f32;
    if scale == 1.0 {
        device
    } else {
        device * (1.0 / scale)
    }
}
