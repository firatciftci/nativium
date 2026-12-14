use std::ffi::c_void;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::thread;
use std::time::Duration;

use nativium_core::tracks::{
    FORMAT_I420, KIND_VIDEO, SnTrackSink, SnTrackSource, SnVideoFrame, sn_source_create,
    sn_source_push_video, sn_track_add_sink, sn_track_create, sn_track_remove_sink,
};

static LATE: AtomicU32 = AtomicU32::new(0);

struct Sink {
    released: AtomicBool,
}

extern "C" fn video(context: *mut c_void, _: *const SnVideoFrame) {
    let sink = unsafe { &*context.cast::<Sink>() };
    thread::sleep(Duration::from_micros(50));
    if sink.released.load(Ordering::SeqCst) {
        LATE.fetch_add(1, Ordering::SeqCst);
    }
}

extern "C" fn release(context: *mut c_void) {
    let sink = unsafe { &*context.cast::<Sink>() };
    sink.released.store(true, Ordering::SeqCst);
}

#[test]
fn a_removed_sink_gets_no_frame_after_its_release() {
    let source = sn_source_create(
        KIND_VIDEO,
        SnTrackSource {
            context: std::ptr::null_mut(),
            stop: None,
            release: None,
        },
    );
    let track = sn_track_create(source);
    let running = Arc::new(AtomicBool::new(true));
    let pusher = {
        let running = Arc::clone(&running);
        thread::spawn(move || {
            let pixels = [16u8; 16];
            let frame = SnVideoFrame {
                format: FORMAT_I420,
                width: 4,
                height: 4,
                rotation: 0,
                timestamp_us: 0,
                planes: [pixels.as_ptr(); 3],
                strides: [4, 2, 2],
                handle: std::ptr::null_mut(),
            };
            while running.load(Ordering::SeqCst) {
                unsafe { sn_source_push_video(source, &frame) };
            }
        })
    };
    let mut sinks = Vec::new();
    for _ in 0..400 {
        let sink = Box::new(Sink {
            released: AtomicBool::new(false),
        });
        let context = std::ptr::from_ref(sink.as_ref())
            .cast_mut()
            .cast::<c_void>();
        let id = sn_track_add_sink(
            track,
            SnTrackSink {
                context,
                video: Some(video),
                audio: None,
                event: None,
                release: Some(release),
            },
        );
        thread::sleep(Duration::from_micros(30));
        sn_track_remove_sink(track, id);
        sinks.push(sink);
    }
    running.store(false, Ordering::SeqCst);
    pusher.join().expect("pusher");
    assert_eq!(LATE.load(Ordering::SeqCst), 0);
}
