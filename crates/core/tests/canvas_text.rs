use nativium_core::canvas::op;
use nativium_core::ffi::{
    SnBytes, SnFont, SnMeasured, SnPathSink, SnStr, sn_canvas_run, sn_canvas_set_text,
    sn_core_free, sn_core_new,
};
use std::ffi::c_void;
use std::sync::Mutex;

static CONTEXTS: Mutex<Vec<usize>> = Mutex::new(Vec::new());

extern "C" fn measure(_: *mut c_void, _: SnStr, font: *const SnFont) -> SnMeasured {
    let size = unsafe { &*font }.size;
    SnMeasured {
        width: size,
        ascent: size * 0.8,
        descent: size * 0.2,
        line_height: size,
        x_height: size * 0.8,
        avg_char_width: size,
        max_char_width: size,
        vertical: 0.0,
        float_ascent: 0.0,
        underline_position: 0.0,
        underline_thickness: 0.0,
        cap_height: 0.0,
        used: [0.0, 0.0],
        typo: [0.0; 2],
    }
}

extern "C" fn text_path(
    context: *mut c_void,
    text: SnStr,
    font: *const SnFont,
    _: bool,
    _: *mut SnPathSink,
) -> SnMeasured {
    CONTEXTS.lock().unwrap().push(context as usize);
    let mut measured = measure(context, text, font);
    measured.width = context as usize as f32;
    measured
}

fn run(core: *mut nativium_core::ffi::SnCore, commands: &[f64], strings: &[&str]) -> Vec<f64> {
    let strings: Vec<SnStr> = strings
        .iter()
        .map(|text| SnStr {
            ptr: text.as_ptr(),
            len: text.len(),
        })
        .collect();
    let result = unsafe {
        sn_canvas_run(
            core,
            commands.as_ptr(),
            commands.len(),
            strings.as_ptr(),
            strings.len(),
            SnBytes {
                ptr: std::ptr::null(),
                len: 0,
            },
        )
    };
    let bytes = unsafe { std::slice::from_raw_parts(result.ptr, result.len) };
    bytes
        .as_chunks::<8>()
        .0
        .iter()
        .map(|chunk| f64::from_le_bytes(*chunk))
        .collect()
}

fn width(core: *mut nativium_core::ffi::SnCore) -> f64 {
    let id = run(core, &[f64::from(op::CREATE), 10.0, 10.0], &[])[0];
    run(
        core,
        &[
            f64::from(op::TARGET),
            id,
            f64::from(op::FONT),
            0.0,
            10.0,
            0.0,
            100.0,
            f64::from(op::MEASURE),
            1.0,
        ],
        &["20px sans-serif", "abc"],
    )[0]
}

#[test]
fn each_core_shapes_canvas_text_with_its_own_fonts() {
    sn_canvas_set_text(text_path);
    let first = unsafe { sn_core_new(7 as *mut c_void, measure, None) };
    let second = unsafe { sn_core_new(9 as *mut c_void, measure, None) };
    assert_eq!(width(first), 7.0);
    assert_eq!(width(second), 9.0);
    assert_eq!(width(first), 7.0);
    assert_eq!(width(std::ptr::null_mut()), 0.0);
    assert_eq!(*CONTEXTS.lock().unwrap(), vec![7, 9, 0]);
    unsafe {
        sn_core_free(first);
        sn_core_free(second);
    }
}
