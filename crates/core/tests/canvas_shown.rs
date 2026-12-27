use nativium_core::canvas::op;
use nativium_core::ffi::{
    SnBytes, SnCanvasInfo, SnFont, SnMeasured, SnPathSink, SnStr, sn_canvas_info, sn_canvas_read,
    sn_canvas_run, sn_canvas_set_text,
};
use std::ffi::c_void;
use std::sync::mpsc::channel;
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::Duration;

const RED: [u8; 4] = [255, 0, 0, 255];
const GREEN: [u8; 4] = [0, 255, 0, 255];

static CANVAS: OnceLock<u32> = OnceLock::new();
static DURING: Mutex<Vec<Option<[u8; 4]>>> = Mutex::new(Vec::new());

fn shown(id: u32) -> Option<u64> {
    let mut info = SnCanvasInfo {
        width: 0,
        height: 0,
        version: 0,
    };
    unsafe { sn_canvas_info(id, &raw mut info) }.then_some(info.version)
}

fn on_screen(id: u32) -> Option<[u8; 4]> {
    let mut pixels = [0; 4];
    let version = unsafe { sn_canvas_read(id, pixels.as_mut_ptr(), pixels.len()) };
    (shown(id) == Some(version)).then_some(pixels)
}

extern "C" fn text_path(
    _: *mut c_void,
    _: SnStr,
    _: *const SnFont,
    _: bool,
    _: *mut SnPathSink,
) -> SnMeasured {
    let (seen, sees) = channel();
    let id = *CANVAS.get().unwrap();
    thread::spawn(move || seen.send(on_screen(id)));
    DURING
        .lock()
        .unwrap()
        .push(sees.recv_timeout(Duration::from_secs(5)).unwrap_or(None));
    unsafe { std::mem::zeroed() }
}

fn run(commands: &[f64]) -> Vec<u8> {
    let text = "busy";
    let strings = [SnStr {
        ptr: text.as_ptr(),
        len: text.len(),
    }];
    let result = unsafe {
        sn_canvas_run(
            std::ptr::null_mut(),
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
    unsafe { std::slice::from_raw_parts(result.ptr, result.len) }.to_vec()
}

fn create(side: f64) -> f64 {
    let created = run(&[f64::from(op::CREATE), side, side]);
    f64::from_le_bytes(created[..8].try_into().unwrap())
}

fn fill(id: f64, color: [u8; 4]) -> Vec<f64> {
    let [r, g, b, a] = color.map(|value| f64::from(value) / 255.0);
    vec![
        f64::from(op::TARGET),
        id,
        f64::from(op::STYLE),
        0.0,
        0.0,
        r,
        g,
        b,
        a,
        f64::from(op::FILL_RECT),
        0.0,
        0.0,
        1.0,
        1.0,
    ]
}

#[test]
fn a_canvas_on_screen_changes_only_when_its_script_is_done_and_is_read_without_waiting() {
    sn_canvas_set_text(text_path);
    let number = create(1.0);
    let id = number as u32;
    CANVAS.set(id).unwrap();

    let show = [f64::from(op::SHOW), number, 0.0];
    let mut commands = fill(number, RED);
    commands.extend(show);
    run(&commands);

    let mut commands = fill(number, GREEN);
    commands.extend([f64::from(op::MEASURE), 0.0]);
    run(&commands);
    assert_eq!(*DURING.lock().unwrap(), vec![Some(RED)]);

    run(&show);
    assert_eq!(on_screen(id), Some(GREEN));
    assert_eq!(on_screen(id), Some(GREEN));

    run(&[f64::from(op::DESTROY), number]);
    assert_eq!(on_screen(id), None);
}

#[test]
fn a_canvas_that_changed_its_size_is_read_only_into_a_buffer_of_the_new_size() {
    let number = create(2.0);
    let id = number as u32;
    let resize = |side| {
        run(&[
            f64::from(op::RESIZE),
            number,
            side,
            side,
            f64::from(op::SHOW),
            number,
            0.0,
        ]);
    };
    let read = |side: usize| {
        let mut pixels = vec![0; side * side * 4];
        unsafe { sn_canvas_read(id, pixels.as_mut_ptr(), pixels.len()) }
    };
    resize(4.0);
    let version = shown(id);
    assert_eq!(read(2), 0);
    run(&fill(number, RED));
    assert_eq!(Some(read(4)), version);
    resize(2.0);
    assert_eq!(read(4), 0);
    assert_eq!(Some(read(2)), shown(id));
}
