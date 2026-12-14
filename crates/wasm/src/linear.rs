use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use wasmtime::{LinearMemory, MemoryCreator, MemoryRequest, Result, bail};

pub const PAGE: usize = 1 << 16;
const GROWTH: usize = 16 << 20;
const MOST_RESERVED: usize = 16 << 30;

pub trait Backing: Send {
    fn raw(&self) -> *mut c_void;
    fn data(&self) -> *mut u8;
    fn resize(&mut self, length: usize) -> bool;
}

pub type Allocate = fn(length: usize, maximum: usize, shared: bool) -> Option<Box<dyn Backing>>;

static ALLOCATE: OnceLock<Allocate> = OnceLock::new();

pub fn set_allocator(allocate: Allocate) {
    let _ = ALLOCATE.set(allocate);
}

pub fn has_allocator() -> bool {
    ALLOCATE.get().is_some()
}

pub struct Region {
    pub length: Arc<AtomicU32>,
    pub maximum: usize,
    pub backing: usize,
}

static REGIONS: LazyLock<Mutex<HashMap<usize, Arc<Region>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn region(data: *mut u8) -> Option<Arc<Region>> {
    REGIONS.lock().ok()?.get(&(data as usize)).cloned()
}

#[cfg(target_os = "ios")]
pub fn track(data: *mut u8, maximum: usize, size: usize) {
    let length = Arc::new(AtomicU32::new(0));
    store_length(&length, size);
    let region = Arc::new(Region {
        length,
        maximum,
        backing: 0,
    });
    if let Ok(mut regions) = REGIONS.lock() {
        regions.insert(data as usize, region);
    }
}

#[cfg(target_os = "ios")]
pub fn tracked_grow(data: *mut u8, size: usize) {
    if let Some(region) = region(data) {
        region
            .length
            .fetch_max(u32::try_from(size).unwrap_or(u32::MAX), Ordering::AcqRel);
    }
}

fn store_length(length: &AtomicU32, size: usize) {
    length.store(u32::try_from(size).unwrap_or(u32::MAX), Ordering::Release);
}

enum Storage {
    Mapped {
        base: *mut u8,
        reserved: usize,
        mapped: usize,
    },
    Backed(Box<dyn Backing>),
}

struct Linear {
    storage: Storage,
    size: usize,
    guard: usize,
    region: Option<Arc<Region>>,
}

unsafe impl Send for Linear {}
unsafe impl Sync for Linear {}

fn map(reserved: usize, guard: usize, size: usize) -> Result<(*mut u8, usize)> {
    let mapped = reserved.max(size) + guard;
    let base = unsafe {
        libc::mmap(
            std::ptr::null_mut(),
            mapped,
            libc::PROT_NONE,
            libc::MAP_PRIVATE | libc::MAP_ANON,
            -1,
            0,
        )
    };
    if base == libc::MAP_FAILED {
        bail!("could not reserve {mapped} bytes");
    }
    let base = base.cast::<u8>();
    if size > 0
        && unsafe { libc::mprotect(base.cast(), size, libc::PROT_READ | libc::PROT_WRITE) } != 0
    {
        unsafe { libc::munmap(base.cast(), mapped) };
        bail!("could not commit {size} bytes");
    }
    Ok((base, mapped))
}

impl Linear {
    fn base(&self) -> *mut u8 {
        match &self.storage {
            Storage::Mapped { base, .. } => *base,
            Storage::Backed(backing) => backing.data(),
        }
    }

    fn register(&self) {
        if let (Some(region), Ok(mut regions)) = (&self.region, REGIONS.lock()) {
            regions.insert(self.base() as usize, region.clone());
        }
    }

    fn unregister(&self) {
        if let (Some(_), Ok(mut regions)) = (&self.region, REGIONS.lock()) {
            regions.remove(&(self.base() as usize));
        }
    }
}

impl Drop for Linear {
    fn drop(&mut self) {
        self.unregister();
        if let Storage::Mapped { base, mapped, .. } = self.storage {
            unsafe { libc::munmap(base.cast(), mapped) };
        }
    }
}

unsafe impl LinearMemory for Linear {
    fn byte_size(&self) -> usize {
        self.size
    }

    fn byte_capacity(&self) -> usize {
        match &self.storage {
            Storage::Mapped { reserved, .. } => *reserved,
            Storage::Backed(_) => self
                .region
                .as_ref()
                .map_or(self.size, |region| region.maximum),
        }
    }

    fn grow_to(&mut self, new_size: usize) -> Result<()> {
        match &mut self.storage {
            Storage::Backed(backing) => {
                if !backing.resize(new_size) {
                    bail!("could not grow to {new_size} bytes");
                }
            }
            Storage::Mapped {
                base,
                reserved,
                mapped,
            } if new_size <= *reserved => {
                let start = unsafe { base.add(self.size) };
                let grown = new_size - self.size;
                if grown > 0
                    && unsafe {
                        libc::mprotect(start.cast(), grown, libc::PROT_READ | libc::PROT_WRITE)
                    } != 0
                {
                    bail!("could not commit {grown} bytes");
                }
                let _ = mapped;
            }
            Storage::Mapped {
                base,
                reserved,
                mapped,
            } => {
                let next_reserved = new_size + GROWTH;
                let (next, next_mapped) = map(next_reserved, self.guard, new_size)?;
                unsafe { std::ptr::copy_nonoverlapping(*base, next, self.size) };
                unsafe { libc::munmap((*base).cast(), *mapped) };
                *base = next;
                *reserved = next_reserved;
                *mapped = next_mapped;
            }
        }
        self.size = new_size;
        if let Some(region) = &self.region {
            store_length(&region.length, new_size);
        }
        Ok(())
    }

    fn as_ptr(&self) -> *mut u8 {
        self.base()
    }
}

pub struct Creator;

unsafe impl MemoryCreator for Creator {
    fn new_memory(&self, request: &MemoryRequest<'_>) -> Result<Box<dyn LinearMemory>> {
        let minimum = request.minimum();
        let ty = request.ty();
        let maximum = ty
            .maximum()
            .and_then(|pages| usize::try_from(pages).ok())
            .and_then(|pages| pages.checked_mul(PAGE))
            .filter(|maximum| *maximum <= MOST_RESERVED);
        let resizable = maximum;
        let guard = request.guard_size_in_bytes();
        let backing = match (resizable, ALLOCATE.get()) {
            (Some(maximum), Some(allocate)) => match allocate(minimum, maximum, ty.is_shared()) {
                Some(backing) => Some(backing),
                None => bail!("could not allocate {maximum} bytes"),
            },
            _ => None,
        };
        let storage = match backing {
            Some(backing) => Storage::Backed(backing),
            None => {
                let reserved = match maximum {
                    Some(maximum) => maximum.max(request.reserved_size_in_bytes()),
                    None if request.reserved_size_in_bytes() > 0 => {
                        request.reserved_size_in_bytes()
                    }
                    None => minimum + GROWTH,
                };
                let (base, mapped) = map(reserved, guard, minimum)?;
                Storage::Mapped {
                    base,
                    reserved,
                    mapped,
                }
            }
        };
        let linear = Linear {
            region: resizable.map(|maximum| {
                let length = Arc::new(AtomicU32::new(0));
                store_length(&length, minimum);
                Arc::new(Region {
                    length,
                    maximum,
                    backing: match &storage {
                        Storage::Backed(backing) => backing.raw() as usize,
                        Storage::Mapped { .. } => 0,
                    },
                })
            }),
            storage,
            size: minimum,
            guard,
        };
        linear.register();
        Ok(Box::new(linear))
    }
}
