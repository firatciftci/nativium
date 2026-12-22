use std::alloc::{GlobalAlloc, Layout, System};
use std::ffi::c_void;
use std::hint::black_box;
use std::sync::Barrier;
use std::sync::atomic::{AtomicUsize, Ordering};

use nativium_core::ffi::{
    SnBytes, SnDelivery, SnStr, sn_ports_attach, sn_ports_channel, sn_ports_detach, sn_ports_next,
    sn_ports_post, sn_ports_start,
};

const LARGE: usize = 64 << 20;

struct CountsLarge;

static LARGE_LIVE: AtomicUsize = AtomicUsize::new(0);

unsafe impl GlobalAlloc for CountsLarge {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if layout.size() >= LARGE {
            LARGE_LIVE.fetch_add(1, Ordering::SeqCst);
        }
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        if layout.size() >= LARGE {
            LARGE_LIVE.fetch_sub(1, Ordering::SeqCst);
        }
        unsafe { System.dealloc(ptr, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: CountsLarge = CountsLarge;

const JSON: &str = r#"{"type":"message"}"#;

unsafe extern "C" fn wake(_: *mut c_void) {}

fn bytes(data: &[u8]) -> SnBytes {
    SnBytes {
        ptr: data.as_ptr(),
        len: data.len(),
    }
}

fn worker_with_message(page: u32, data: &[u8]) -> u32 {
    let worker = unsafe { sn_ports_attach(wake, std::ptr::null_mut(), page) };
    let mut ports = [0; 2];
    unsafe { sn_ports_channel(page, ports.as_mut_ptr()) };
    let [near, far] = ports;
    assert!(nativium_core::ffi::sn_ports_transfer(page, far, worker));
    sn_ports_start(worker, far);
    let json = SnStr {
        ptr: JSON.as_ptr(),
        len: JSON.len(),
    };
    assert!(unsafe { sn_ports_post(page, near, json, bytes(data), std::ptr::null(), 0) });
    worker
}

fn next(worker: u32) -> Option<SnDelivery> {
    let mut delivery = SnDelivery {
        port: 0,
        json: SnStr {
            ptr: std::ptr::null(),
            len: 0,
        },
        data: SnBytes {
            ptr: std::ptr::null(),
            len: 0,
        },
        ports: std::ptr::null(),
        count: 0,
    };
    unsafe { sn_ports_next(worker, &mut delivery) }.then_some(delivery)
}

fn copied(delivery: &SnDelivery) -> (Vec<u8>, Vec<u8>) {
    unsafe {
        (
            std::slice::from_raw_parts(delivery.json.ptr, delivery.json.len).to_vec(),
            std::slice::from_raw_parts(delivery.data.ptr, delivery.data.len).to_vec(),
        )
    }
}

#[test]
fn a_delivered_message_outlives_a_detach_on_another_thread() {
    let page = unsafe { sn_ports_attach(wake, std::ptr::null_mut(), 0) };
    let data = vec![7; 4096];
    let worker = worker_with_message(page, &data);
    let delivery = next(worker).expect("a message");
    std::thread::spawn(move || sn_ports_detach(worker))
        .join()
        .expect("detached");
    let reused: Vec<Vec<u8>> = (0..64).map(|_| black_box(vec![9; 4096])).collect();
    assert_eq!(copied(&delivery), (JSON.as_bytes().to_vec(), data));
    drop(reused);
    assert!(next(worker).is_none());
    sn_ports_detach(page);
}

#[test]
fn a_worker_reads_its_message_while_another_thread_terminates_it() {
    let page = unsafe { sn_ports_attach(wake, std::ptr::null_mut(), 0) };
    let data = vec![7; 4096];
    for _ in 0..2000 {
        let worker = worker_with_message(page, &data);
        let start = Barrier::new(2);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                start.wait();
                if let Some(delivery) = next(worker) {
                    assert_eq!(copied(&delivery), (JSON.as_bytes().to_vec(), data.clone()));
                }
            });
            start.wait();
            sn_ports_detach(worker);
        });
    }
    sn_ports_detach(page);
}

#[test]
fn a_large_message_is_freed_by_an_empty_queue_a_detach_and_a_thread_that_ends() {
    let page = unsafe { sn_ports_attach(wake, std::ptr::null_mut(), 0) };
    let data = vec![7; LARGE];

    let worker = worker_with_message(page, &data);
    assert!(next(worker).is_some());
    assert_eq!(LARGE_LIVE.load(Ordering::SeqCst), 2);
    assert!(next(worker).is_none());
    assert_eq!(LARGE_LIVE.load(Ordering::SeqCst), 1);
    sn_ports_detach(worker);

    let worker = worker_with_message(page, &data);
    assert!(next(worker).is_some());
    sn_ports_detach(worker);
    assert_eq!(LARGE_LIVE.load(Ordering::SeqCst), 1);

    let worker = worker_with_message(page, &data);
    std::thread::spawn(move || {
        assert!(next(worker).is_some());
        std::thread::spawn(move || sn_ports_detach(worker))
            .join()
            .expect("detached");
        assert_eq!(LARGE_LIVE.load(Ordering::SeqCst), 2);
    })
    .join()
    .expect("read");
    assert_eq!(LARGE_LIVE.load(Ordering::SeqCst), 1);
    sn_ports_detach(page);
}
