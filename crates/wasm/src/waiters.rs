use std::cell::Cell;
use std::sync::{Once, OnceLock};
use std::time::Duration;
use wasmtime::{AtomicsHooks, Trap, WaitResult};

pub type Wait =
    unsafe extern "C" fn(address: *mut u8, expected: u64, is64: bool, timeout: f64) -> i32;
pub type Notify = unsafe extern "C" fn(address: *mut u8, count: u32) -> i64;

static WAITERS: OnceLock<(Wait, Notify)> = OnceLock::new();
static HOOKS: Once = Once::new();

thread_local! {
    static CAN_BLOCK: Cell<bool> = const { Cell::new(true) };
    static FORBIDDEN: Cell<bool> = const { Cell::new(false) };
}

pub fn set_waiters(wait: Wait, notify: Notify) {
    let _ = WAITERS.set((wait, notify));
}

pub fn install(can_block: bool) {
    CAN_BLOCK.with(|cell| cell.set(can_block));
    HOOKS.call_once(|| wasmtime::set_atomics_hooks(AtomicsHooks { wait, notify }));
}

pub fn take_forbidden() -> bool {
    FORBIDDEN.with(|cell| cell.replace(false))
}

fn wait(
    address: *mut u8,
    expected: u64,
    is64: bool,
    timeout: Option<Duration>,
) -> Option<Result<WaitResult, Trap>> {
    if !CAN_BLOCK.with(Cell::get) {
        FORBIDDEN.with(|cell| cell.set(true));
        return Some(Err(Trap::AtomicWaitNonSharedMemory));
    }
    let (wait, _) = WAITERS.get()?;
    let millis = timeout.map_or(f64::INFINITY, |timeout| timeout.as_secs_f64() * 1000.0);
    match unsafe { wait(address, expected, is64, millis) } {
        0 => Some(Ok(WaitResult::Ok)),
        1 => Some(Ok(WaitResult::Mismatch)),
        2 => Some(Ok(WaitResult::TimedOut)),
        _ => None,
    }
}

fn notify(address: *mut u8, count: u32) -> Option<u32> {
    let (_, notify) = WAITERS.get()?;
    u32::try_from(unsafe { notify(address, count) }).ok()
}
