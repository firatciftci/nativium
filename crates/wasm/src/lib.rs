mod describe;
mod engine;
mod ffi;
mod legacy;
#[cfg(unix)]
pub mod linear;
mod messages;
mod native;
mod waiters;

use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use wasmtime::CallOutcome;
use wasmtime::{
    AnyRef, AsContext, AsContextMut, Caller, Error, ExnRef, ExnRefPre, ExnType, Extern, ExternRef,
    ExternType, Func, FuncType, Global, GlobalType, HeapTopType, HeapType, I31, Instance, Memory,
    MemoryType, Module, Mutability, OwnedRooted, Ref, RefType, ResourceLimiter, RootScope, Rooted,
    SharedMemory, Store, StoreContextMut, SuspendedCall, Table, TableType, Tag, TagType,
    ThrownException, Trap, Val, ValType,
};

pub use engine::{IOS_DEVICE, IOS_SIMULATOR, PRECOMPILED, key, precompile, precompile_native};
pub use ffi::*;

pub const STATUS_OK: u32 = 0;
pub const STATUS_THROWN: u32 = 1;
pub const STATUS_TRAP: u32 = 2;
pub const STATUS_ERROR: u32 = 3;
pub const STATUS_STACK: u32 = 4;
pub const STATUS_TYPE: u32 = 5;
pub const STATUS_EXCEPTION: u32 = 6;
pub const STATUS_JS: u32 = 7;
pub const STATUS_SUSPENDED: u32 = 8;

pub const SLOTS: usize = 8192;
pub const EPOCH_SLOT: usize = 0;
pub const STATUS_SLOT: usize = 1;
pub const FIRST_SLOT: u32 = 2;

pub const IMPORT_JS: u64 = 1;

const REALM_BIT: u32 = 1 << 31;

fn realm(handle: u32) -> usize {
    usize::from(handle & REALM_BIT != 0)
}

pub type ImportCallback = unsafe extern "C" fn(user: *mut c_void, import: u32, base: u32) -> u32;

#[derive(Debug)]
struct Thrown;

impl std::fmt::Display for Thrown {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("thrown")
    }
}

impl std::error::Error for Thrown {}

struct ExternId {
    id: u32,
    released: Arc<Mutex<Vec<u32>>>,
}

impl Drop for ExternId {
    fn drop(&mut self) {
        if let Ok(mut released) = self.released.lock() {
            released.push(self.id);
        }
    }
}

enum Object {
    Module(Module, Arc<[u8]>),
    Func(Func),
    Memory(Memory),
    SharedMemory(SharedMemory),
    Table(Table),
    Global(Global),
    Tag(Tag),
    Exception(OwnedRooted<ExnRef>, u32),
    Any(OwnedRooted<AnyRef>, u32),
}

impl Object {
    fn key(&self) -> Option<String> {
        match self {
            Object::Memory(memory) => Some(format!("{memory:?}")),
            Object::SharedMemory(memory) => Some(format!("shared {:p}", memory.data().as_ptr())),
            Object::Table(table) => Some(format!("{table:?}")),
            Object::Global(global) => Some(format!("{global:?}")),
            Object::Tag(tag) => Some(format!("{tag:?}")),
            Object::Exception(_, raw) => Some(format!("exception {raw}")),
            Object::Any(_, raw) => Some(format!("any {raw}")),
            Object::Module(..) | Object::Func(_) => None,
        }
    }
}

enum Shared {
    Module(Module, Arc<[u8]>),
    Memory(SharedMemory),
}

static REGISTRY: LazyLock<Mutex<HashMap<u64, Shared>>> = LazyLock::new(Default::default);
static NEXT_TOKEN: AtomicU64 = AtomicU64::new(1);

type Compiling = (Option<wasmtime::Result<Module>>, Arc<[u8]>);

static COMPILING: LazyLock<Mutex<HashMap<u64, Compiling>>> = LazyLock::new(Default::default);

struct State {
    scratch: *mut u64,
    top: u32,
    callback: Option<ImportCallback>,
    user: *mut c_void,
    released: Arc<Mutex<Vec<u32>>>,
    objects: Vec<Option<Object>>,
    free: Vec<u32>,
    funcs: HashMap<usize, u32>,
    externs: HashMap<String, u32>,
    active: *mut *mut c_void,
    js_tag: Option<Tag>,
    resumed: Option<(u32, u32)>,
    request: Option<(u32, u32)>,
    bit: u32,
    context: *mut Context,
    bridges: HashMap<u32, Func>,
    mirror: Option<Tag>,
    mirrored: HashMap<u32, u32>,
}

unsafe impl Send for State {}

pub fn pages(current: u64, length: u64) -> Option<u64> {
    let page = 1 << 16;
    (length.is_multiple_of(page) && length >= current).then(|| (length - current) / page)
}

fn shared_data(memory: &SharedMemory) -> *mut u8 {
    memory.data().as_ptr() as *mut u8
}

fn grow_shared(memory: &SharedMemory, delta: u64) -> wasmtime::Result<u64> {
    let old = memory.grow(delta)?;
    #[cfg(target_os = "ios")]
    linear::tracked_grow(shared_data(memory), memory.data_size());
    Ok(old)
}

pub fn shared_resize(memory: &SharedMemory, length: u64) -> bool {
    match pages(memory.data_size() as u64, length) {
        Some(0) => true,
        Some(delta) => grow_shared(memory, delta).is_ok(),
        None => false,
    }
}

impl ResourceLimiter for State {
    fn memory_growing(
        &mut self,
        _current: usize,
        _desired: usize,
        _maximum: Option<usize>,
    ) -> wasmtime::Result<bool> {
        unsafe { *self.scratch.add(EPOCH_SLOT) = (*self.scratch.add(EPOCH_SLOT)).wrapping_add(1) };
        Ok(true)
    }

    fn table_growing(
        &mut self,
        _current: usize,
        _desired: usize,
        _maximum: Option<usize>,
    ) -> wasmtime::Result<bool> {
        Ok(true)
    }
}

impl State {
    fn add(&mut self, object: Object) -> u32 {
        if let Some(index) = self.free.pop() {
            self.objects[index as usize] = Some(object);
            return index | self.bit;
        }
        self.objects.push(Some(object));
        (self.objects.len() - 1) as u32 | self.bit
    }

    fn shared(&mut self, object: Object) -> u32 {
        let Some(key) = object.key() else {
            return self.add(object);
        };
        if let Some(handle) = self.externs.get(&key) {
            return *handle;
        }
        let handle = self.add(object);
        self.externs.insert(key, handle);
        handle
    }

    fn object(&self, handle: u32) -> Option<&Object> {
        if handle & REALM_BIT != self.bit {
            return None;
        }
        self.objects
            .get((handle & !REALM_BIT) as usize)
            .and_then(Option::as_ref)
    }

    fn slot(&self, index: u32) -> u64 {
        unsafe { *self.scratch.add(index as usize) }
    }

    fn set_slot(&self, index: u32, bits: u64) {
        unsafe { *self.scratch.add(index as usize) = bits };
    }
}

fn func_handle(mut store: impl AsContextMut<Data = State>, func: Func) -> u32 {
    let key = func.to_raw(&mut store) as usize;
    let mut context = store.as_context_mut();
    let state = context.data_mut();
    if let Some(handle) = state.funcs.get(&key) {
        return *handle;
    }
    let handle = state.add(Object::Func(func));
    state.funcs.insert(key, handle);
    handle
}

fn write_val(mut store: impl AsContextMut<Data = State>, val: &Val) -> wasmtime::Result<u64> {
    Ok(match val {
        Val::I32(value) => u64::from(*value as u32),
        Val::I64(value) => *value as u64,
        Val::F32(bits) => u64::from(*bits),
        Val::F64(bits) => *bits,
        Val::ExternRef(Some(reference)) => match host_id(&store, reference)? {
            Some(id) => u64::from(id),
            None => {
                let any = AnyRef::convert_extern(&mut store, *reference)?;
                write_any(&mut store, &any)?
            }
        },
        Val::AnyRef(Some(any)) => write_any(&mut store, any)?,
        Val::FuncRef(Some(func)) => u64::from(func_handle(&mut store, *func)),
        _ => 0,
    })
}

const KIND_I31: u64 = 1 << 32;
const KIND_GC: u64 = 2 << 32;
const INCOMPATIBLE: &str = "type incompatibility when transforming from/to JS";

fn host_id(
    store: impl AsContext<Data = State>,
    reference: &Rooted<ExternRef>,
) -> wasmtime::Result<Option<u32>> {
    let data = reference.data(&store)?;
    Ok(data
        .and_then(|data| data.downcast_ref::<ExternId>())
        .map(|id| id.id))
}

fn extern_id(
    store: impl AsContext<Data = State>,
    reference: &Rooted<ExternRef>,
) -> wasmtime::Result<u64> {
    Ok(host_id(store, reference)?.map_or(0, u64::from))
}

fn write_any(
    mut store: impl AsContextMut<Data = State>,
    any: &Rooted<AnyRef>,
) -> wasmtime::Result<u64> {
    if let Some(value) = any.as_i31(&store)? {
        return Ok(KIND_I31 | u64::from(value.get_i32() as u32));
    }
    let external = ExternRef::convert_any(&mut store, *any)?;
    if let Some(id) = host_id(&store, &external)? {
        return Ok(u64::from(id));
    }
    let raw = any.to_raw(&mut store)?;
    let key = format!("any {raw}");
    if let Some(handle) = store.as_context().data().externs.get(&key) {
        return Ok(KIND_GC | u64::from(*handle));
    }
    let owned = any.to_owned_rooted(&mut store)?;
    let handle = store
        .as_context_mut()
        .data_mut()
        .shared(Object::Any(owned, raw));
    Ok(KIND_GC | u64::from(handle))
}

fn read_any(
    mut store: impl AsContextMut<Data = State>,
    bits: u64,
) -> wasmtime::Result<Rooted<AnyRef>> {
    let id = bits as u32;
    match bits >> 32 {
        1 => Ok(AnyRef::from_i31(&mut store, I31::wrapping_i32(id as i32))),
        2 => match store.as_context().data().object(id) {
            Some(Object::Any(owned, _)) => {
                let owned = owned.clone();
                Ok(owned.to_rooted(&mut store))
            }
            _ => Err(Error::msg(INCOMPATIBLE)),
        },
        _ => {
            let released = store.as_context().data().released.clone();
            let host = ExternRef::new(&mut store, ExternId { id, released })?;
            AnyRef::convert_extern(&mut store, host)
        }
    }
}

fn port(ty: &ValType) -> wasmtime::Result<ValType> {
    describe::parse_val_type(&describe::val_type(ty))
        .ok_or_else(|| Error::msg("a function with concrete reference types can't cross realms"))
}

fn peer(context: *mut Context, index: usize) -> wasmtime::Result<StoreContextMut<'static, State>> {
    let context = unsafe { &mut *context };
    let realm = context
        .realms
        .get_mut(index)
        .ok_or_else(|| Error::msg("not a function"))?;
    Ok(current(&mut realm.store, *realm.active))
}

enum Crossing {
    Error(Error),
    Js(u64),
    Original(u32),
    Foreign(u32),
}

fn mirrored(
    mut store: impl AsContextMut<Data = State>,
    tag: &Tag,
    exception: &Rooted<ExnRef>,
) -> Option<u32> {
    let mirror = store.as_context().data().mirror?;
    if !Tag::eq(tag, &mirror, &store) {
        return None;
    }
    let raw = exception.to_raw(&mut store).ok()?;
    store.as_context().data().mirrored.get(&raw).copied()
}

fn crossing(peer: &mut impl AsContextMut<Data = State>, error: Error) -> Crossing {
    if !error.is::<ThrownException>() {
        return Crossing::Error(error);
    }
    let mut store = RootScope::new(peer);
    let Some(exception) = store.as_context_mut().take_pending_exception() else {
        return Crossing::Error(Error::new(Thrown));
    };
    let Ok(tag) = exception.tag(&mut store) else {
        return Crossing::Error(Error::new(Thrown));
    };
    let js_tag = store.as_context().data().js_tag;
    if js_tag.is_some_and(|js_tag| Tag::eq(&tag, &js_tag, &store)) {
        let id = match exception.field(&mut store, 0) {
            Ok(Val::ExternRef(Some(reference))) => extern_id(&mut store, &reference).unwrap_or(0),
            _ => 0,
        };
        return Crossing::Js(id);
    }
    if let Some(original) = mirrored(&mut store, &tag, &exception) {
        return Crossing::Original(original);
    }
    Crossing::Foreign(exception_handle(&mut store, &exception))
}

fn mirror(caller: &mut Caller<'_, State>, handle: u32) -> wasmtime::Result<()> {
    let ty = TagType::new(FuncType::new(caller.engine(), [], []));
    let tag = match caller.data().mirror {
        Some(tag) => tag,
        None => {
            let tag = Tag::new(&mut *caller, &ty)?;
            caller.data_mut().mirror = Some(tag);
            tag
        }
    };
    let allocator = ExnRefPre::new(&mut *caller, ExnType::from_tag_type(&ty)?);
    let exception = ExnRef::new(&mut *caller, &allocator, &tag, &[])?;
    let raw = exception.to_raw(&mut *caller)?;
    caller.data_mut().mirrored.insert(raw, handle);
    caller.as_context_mut().throw(exception)
}

fn bridge(mut store: impl AsContextMut<Data = State>, handle: u32) -> wasmtime::Result<Func> {
    if let Some(func) = store.as_context().data().bridges.get(&handle) {
        return Ok(*func);
    }
    let context = store.as_context().data().context;
    let other = realm(handle);
    let (target, ty) = {
        let peer = peer(context, other)?;
        let Some(Object::Func(func)) = peer.data().object(handle) else {
            return Err(Error::msg("not a function"));
        };
        (*func, func.ty(&peer))
    };
    let params = ty
        .params()
        .map(|ty| port(&ty))
        .collect::<wasmtime::Result<Vec<_>>>()?;
    let results = ty
        .results()
        .map(|ty| port(&ty))
        .collect::<wasmtime::Result<Vec<_>>>()?;
    let local = FuncType::new(store.as_context().engine(), params, results.clone());
    let peer_params: Vec<ValType> = ty.params().collect();
    let func = Func::new(&mut store, local, move |mut caller, params, out| {
        let mut bits = Vec::with_capacity(params.len());
        for param in params {
            bits.push(write_val(&mut caller, param)?);
        }
        let top = caller.data().top;
        let mut peer = peer(caller.data().context, other)?;
        let previous = peer.data().top;
        peer.data_mut().top = top;
        let mut scope = RootScope::new(&mut peer);
        let mut args = Vec::with_capacity(bits.len());
        for (bits, ty) in bits.iter().zip(&peer_params) {
            args.push(read_val(&mut scope, ty, *bits)?);
        }
        let mut values = vec![Val::I32(0); out.len()];
        let outcome = target.call(&mut scope, &args, &mut values);
        let written = outcome.map(|()| {
            values
                .iter()
                .map(|value| write_val(&mut scope, value))
                .collect::<wasmtime::Result<Vec<_>>>()
        });
        let written = match written {
            Ok(written) => written,
            Err(error) => {
                let crossing = crossing(&mut scope, error);
                drop(scope);
                peer.data_mut().top = previous;
                return match crossing {
                    Crossing::Js(id) => throw_value(&mut caller, STATUS_JS, id),
                    Crossing::Original(handle) => {
                        throw_value(&mut caller, STATUS_EXCEPTION, u64::from(handle))
                    }
                    Crossing::Foreign(handle) => mirror(&mut caller, handle),
                    Crossing::Error(error) => Err(error),
                };
            }
        };
        drop(scope);
        peer.data_mut().top = previous;
        for ((slot, bits), ty) in out.iter_mut().zip(written?).zip(&results) {
            *slot = read_val(&mut caller, ty, bits)?;
        }
        Ok(())
    });
    let key = func.to_raw(&mut store) as usize;
    let mut context = store.as_context_mut();
    let state = context.data_mut();
    state.bridges.insert(handle, func);
    state.funcs.insert(key, handle);
    Ok(func)
}

fn read_ref(
    mut store: impl AsContextMut<Data = State>,
    ty: &RefType,
    bits: u64,
) -> wasmtime::Result<Ref> {
    let id = bits as u32;
    Ok(match ty.heap_type().top() {
        HeapTopType::Extern if bits == 0 => Ref::Extern(None),
        HeapTopType::Extern if bits >> 32 == 0 => {
            let released = store.as_context().data().released.clone();
            Ref::Extern(Some(ExternRef::new(&mut store, ExternId { id, released })?))
        }
        HeapTopType::Extern => {
            let any = read_any(&mut store, bits)?;
            Ref::Extern(Some(ExternRef::convert_any(&mut store, any)?))
        }
        HeapTopType::Any if bits == 0 => Ref::Any(None),
        HeapTopType::Any => {
            let any = read_any(&mut store, bits)?;
            if !any.matches_ty(&store, ty.heap_type())? {
                return Err(Error::msg(INCOMPATIBLE));
            }
            Ref::Any(Some(any))
        }
        HeapTopType::Func if id == 0 => Ref::Func(None),
        HeapTopType::Func => match store.as_context().data().object(id) {
            Some(Object::Func(func)) => {
                if let HeapType::ConcreteFunc(expected) = ty.heap_type()
                    && !func.matches_ty(&store, expected)
                {
                    return Err(Error::msg(INCOMPATIBLE));
                }
                Ref::Func(Some(*func))
            }
            None if realm(id) != realm(store.as_context().data().bit) => {
                let func = bridge(&mut store, id)?;
                if let HeapType::ConcreteFunc(_) = ty.heap_type() {
                    return Err(Error::msg(INCOMPATIBLE));
                }
                Ref::Func(Some(func))
            }
            _ => return Err(Error::msg("not a function")),
        },
        _ => Ref::Any(None),
    })
}

fn read_val(
    store: impl AsContextMut<Data = State>,
    ty: &ValType,
    bits: u64,
) -> wasmtime::Result<Val> {
    Ok(match ty {
        ValType::I32 => Val::I32(bits as u32 as i32),
        ValType::I64 => Val::I64(bits as i64),
        ValType::F32 => Val::F32(bits as u32),
        ValType::F64 => Val::F64(bits),
        ValType::V128 => Val::V128(0u128.into()),
        ValType::Ref(reference) => read_ref(store, reference, bits)?.into(),
    })
}

fn current(store: &mut Store<State>, active: *mut c_void) -> StoreContextMut<'_, State> {
    if active.is_null() {
        store.as_context_mut()
    } else {
        unsafe { (*active.cast::<Caller<'_, State>>()).as_context_mut() }
    }
}

macro_rules! store {
    ($self:ident) => {{
        let realm = &mut $self.realms[$self.realm];
        current(&mut realm.store, *realm.active)
    }};
}

struct Realm {
    store: Store<State>,
    active: Box<*mut c_void>,
}

impl Realm {
    fn new(engine: &wasmtime::Engine, mut state: State) -> Realm {
        let mut active = Box::new(std::ptr::null_mut());
        state.active = &mut *active;
        let mut store = Store::new(engine, state);
        store.limiter(|state| state);
        Realm { store, active }
    }
}

pub struct Context {
    realms: Vec<Realm>,
    realm: usize,
    scratch: Box<[u64]>,
    text: String,
    suspended: Vec<Option<(usize, SuspendedCall)>>,
}

impl Context {
    pub fn new(callback: Option<ImportCallback>, user: *mut c_void) -> Box<Context> {
        let mut scratch = vec![0u64; SLOTS].into_boxed_slice();
        let state = State {
            scratch: scratch.as_mut_ptr(),
            top: FIRST_SLOT,
            callback,
            user,
            released: Arc::new(Mutex::new(Vec::new())),
            objects: vec![None],
            free: Vec::new(),
            funcs: HashMap::new(),
            externs: HashMap::new(),
            active: std::ptr::null_mut(),
            js_tag: None,
            resumed: None,
            request: None,
            bit: 0,
            context: std::ptr::null_mut(),
            bridges: HashMap::new(),
            mirror: None,
            mirrored: HashMap::new(),
        };
        let mut realms = Vec::with_capacity(2);
        realms.push(Realm::new(engine::engine(), state));
        let mut context = Box::new(Context {
            realms,
            realm: 0,
            scratch,
            text: String::new(),
            suspended: Vec::new(),
        });
        let pointer: *mut Context = &mut *context;
        context.realms[0].store.data_mut().context = pointer;
        context
    }

    fn native_realm(&mut self) {
        if self.realms.len() > 1 {
            return;
        }
        let first = self.realms[0].store.data();
        let state = State {
            scratch: first.scratch,
            top: FIRST_SLOT,
            callback: first.callback,
            user: first.user,
            released: first.released.clone(),
            objects: vec![None],
            free: Vec::new(),
            funcs: HashMap::new(),
            externs: HashMap::new(),
            active: std::ptr::null_mut(),
            js_tag: None,
            resumed: None,
            request: None,
            bit: REALM_BIT,
            context: first.context,
            bridges: HashMap::new(),
            mirror: None,
            mirrored: HashMap::new(),
        };
        self.realms.push(Realm::new(native::engine(), state));
    }

    pub fn scratch(&mut self) -> &mut [u64] {
        &mut self.scratch
    }

    pub fn text(&self) -> &str {
        &self.text
    }

    fn object(&mut self, handle: u32) -> Option<Object> {
        store!(self)
            .data()
            .object(handle)
            .map(|object| match object {
                Object::Module(module, bytes) => Object::Module(module.clone(), bytes.clone()),
                Object::Func(func) => Object::Func(*func),
                Object::Memory(memory) => Object::Memory(*memory),
                Object::SharedMemory(memory) => Object::SharedMemory(memory.clone()),
                Object::Table(table) => Object::Table(*table),
                Object::Global(global) => Object::Global(*global),
                Object::Tag(tag) => Object::Tag(*tag),
                Object::Exception(exception, raw) => Object::Exception(exception.clone(), *raw),
                Object::Any(any, raw) => Object::Any(any.clone(), *raw),
            })
    }

    fn add(&mut self, object: Object) -> u32 {
        store!(self).data_mut().add(object)
    }

    pub fn release(&mut self, handle: u32) {
        self.realm = realm(handle);
        let mut store = store!(self);
        let state = store.data_mut();
        let key = match state.object(handle) {
            None | Some(Object::Func(_)) => return,
            Some(object) => object.key(),
        };
        if let Some(key) = key {
            state.externs.remove(&key);
        }
        state.objects[(handle & !REALM_BIT) as usize] = None;
        state.free.push(handle & !REALM_BIT);
    }

    pub fn released(&mut self) -> Vec<u32> {
        self.realm = 0;
        store!(self)
            .data()
            .released
            .lock()
            .map(|mut list| std::mem::take(&mut *list))
            .unwrap_or_default()
    }

    fn fail(&mut self, status: u32, message: String) -> u32 {
        self.text = message;
        self.scratch[STATUS_SLOT] = u64::from(status);
        0
    }

    pub fn validate(&mut self, bytes: &[u8]) -> bool {
        self.realm = 0;
        engine::validate(bytes).is_ok()
    }

    pub fn compile(&mut self, bytes: &[u8]) -> u32 {
        self.realm = 0;
        match engine::compile(bytes) {
            Ok(module) => self.add(Object::Module(module, Arc::from(bytes))),
            Err(error) => self.fail(STATUS_ERROR, messages::compile_error(&error, bytes)),
        }
    }

    pub fn compile_start(&mut self, bytes: &[u8]) -> u64 {
        self.realm = 0;
        let job = NEXT_TOKEN.fetch_add(1, Ordering::Relaxed);
        let bytes: Arc<[u8]> = Arc::from(bytes);
        if let Ok(mut compiling) = COMPILING.lock() {
            compiling.insert(job, (None, bytes.clone()));
        }
        std::thread::spawn(move || {
            let result = engine::compile(&bytes);
            if let Ok(mut compiling) = COMPILING.lock()
                && let Some(entry) = compiling.get_mut(&job)
            {
                entry.0 = Some(result);
            }
        });
        job
    }

    pub fn array_length(&mut self, handle: u32) -> f64 {
        self.realm = realm(handle);
        let Some(Object::Any(owned, _)) = self.object(handle) else {
            return -1.0;
        };
        let mut store = RootScope::new(store!(self));
        let array = owned.to_rooted(&mut store).as_array(&store).ok().flatten();
        array
            .and_then(|array| array.len(&store).ok())
            .map_or(-1.0, f64::from)
    }

    pub fn array_copy(
        &mut self,
        handle: u32,
        start: u32,
        count: u32,
        base: u32,
        is_write: bool,
    ) -> bool {
        self.realm = realm(handle);
        let scratch = self.scratch.as_mut_ptr().cast::<u16>();
        let Some(Object::Any(owned, _)) = self.object(handle) else {
            return false;
        };
        let mut store = RootScope::new(store!(self));
        let Some(array) = owned.to_rooted(&mut store).as_array(&store).ok().flatten() else {
            return false;
        };
        for index in 0..count {
            let code = unsafe { scratch.add(base as usize * 4 + index as usize) };
            let done = if is_write {
                array.set(
                    &mut store,
                    start + index,
                    Val::I32(i32::from(unsafe { *code })),
                )
            } else {
                array.get(&mut store, start + index).map(|value| {
                    unsafe { *code = value.unwrap_i32() as u16 };
                })
            };
            if done.is_err() {
                return false;
            }
        }
        true
    }

    pub fn compile_poll(&mut self, job: u64) -> i64 {
        self.realm = 0;
        let finished = {
            let Ok(mut compiling) = COMPILING.lock() else {
                return i64::from(self.fail(STATUS_ERROR, "compile".into()));
            };
            match compiling.get(&job) {
                Some((None, _)) => return -1,
                Some(_) => compiling.remove(&job),
                None => None,
            }
        };
        let handle = match finished {
            Some((Some(Ok(module)), bytes)) => self.add(Object::Module(module, bytes)),
            Some((Some(Err(error)), bytes)) => {
                self.fail(STATUS_ERROR, messages::compile_error(&error, &bytes))
            }
            _ => self.fail(STATUS_ERROR, "compile".into()),
        };
        i64::from(handle)
    }

    pub fn describe(&mut self, handle: u32) -> bool {
        self.realm = realm(handle);
        let Some(Object::Module(module, bytes)) = self.object(handle) else {
            return false;
        };
        self.text = describe::module(&module, &bytes);
        true
    }

    pub fn custom_sections(&mut self, handle: u32, name: &str) -> bool {
        self.realm = realm(handle);
        let Some(Object::Module(_, bytes)) = self.object(handle) else {
            return false;
        };
        self.text = describe::custom_sections(&bytes, name);
        true
    }

    pub fn instantiate(&mut self, handle: u32, base: u32) -> bool {
        self.realm = realm(handle);
        let Some(Object::Module(module, bytes)) = self.object(handle) else {
            return self.fail(STATUS_ERROR, "not a module".into()) != 0;
        };
        let count = module.imports().len();
        let pairs: Vec<(u64, u32)> = (0..count)
            .map(|index| {
                let at = base as usize + index * 2;
                (self.scratch[at], self.scratch[at + 1] as u32)
            })
            .collect();
        let is_native = pairs
            .iter()
            .all(|&(kind, value)| kind == IMPORT_JS || realm(value) == 1 || self.crosses(value));
        let module = match is_native.then(|| native::module(&bytes)).flatten() {
            Some(native) => {
                self.native_realm();
                self.realm = 1;
                native
            }
            None => module,
        };
        let target = self.realm;
        let mut imports = Vec::new();
        for (index, import) in module.imports().enumerate() {
            let (kind, value) = pairs[index];
            let external = match (kind, import.ty()) {
                (IMPORT_JS, ExternType::Func(ty)) => {
                    Extern::Func(host_func(store!(self), ty, value))
                }
                _ => match self.object(value) {
                    Some(Object::Func(func)) => Extern::Func(func),
                    Some(Object::Memory(memory)) => Extern::Memory(memory),
                    Some(Object::SharedMemory(memory)) => Extern::SharedMemory(memory),
                    Some(Object::Table(table)) => Extern::Table(table),
                    Some(Object::Global(global)) => Extern::Global(global),
                    Some(Object::Tag(tag)) => Extern::Tag(tag),
                    _ if realm(value) != target && self.crosses(value) => {
                        let (is_func, shared) =
                            match self.realms[realm(value)].store.data().object(value) {
                                Some(Object::SharedMemory(memory)) => (false, Some(memory.clone())),
                                object => (matches!(object, Some(Object::Func(_))), None),
                            };
                        let mut store = store!(self);
                        if let Some(memory) = shared {
                            Extern::SharedMemory(memory)
                        } else if is_func {
                            match bridge(&mut store, value) {
                                Ok(func) => Extern::Func(func),
                                Err(error) => {
                                    return self.fail(STATUS_ERROR, error.to_string()) != 0;
                                }
                            }
                        } else {
                            match js_tag(&mut store) {
                                Ok(tag) => Extern::Tag(tag),
                                Err(error) => {
                                    return self.fail(STATUS_ERROR, error.to_string()) != 0;
                                }
                            }
                        }
                    }
                    _ if realm(value) != target => {
                        return self.fail(STATUS_ERROR, format!("import #{index} belongs to a bundled module, which can't share it with a module compiled at run time")) != 0;
                    }
                    _ => {
                        return self.fail(STATUS_ERROR, format!("import #{index} has no value"))
                            != 0;
                    }
                },
            };
            imports.push(external);
        }
        let mut store = store!(self);
        let previous = store.data().top;
        store.data_mut().top = base + imports.len() as u32 * 2;
        let instance = Instance::new(&mut store, &module, &imports);
        store.data_mut().top = previous;
        self.realm = target;
        let instance = match instance {
            Ok(instance) => instance,
            Err(error) => {
                let status = self.status(error, base);
                self.scratch[STATUS_SLOT] = u64::from(status);
                return false;
            }
        };
        let exports: Vec<Extern> = instance
            .exports(&mut store)
            .map(|export| export.into_extern())
            .collect();
        let mut handles = Vec::with_capacity(exports.len());
        for external in exports {
            handles.push(match external {
                Extern::Func(func) => func_handle(&mut store, func),
                Extern::Memory(memory) => store.data_mut().shared(Object::Memory(memory)),
                Extern::SharedMemory(memory) => {
                    store.data_mut().shared(Object::SharedMemory(memory))
                }
                Extern::Table(table) => store.data_mut().shared(Object::Table(table)),
                Extern::Global(global) => store.data_mut().shared(Object::Global(global)),
                Extern::Tag(tag) => store.data_mut().shared(Object::Tag(tag)),
            });
        }
        self.text = handles
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(",");
        true
    }

    pub fn func_type(&mut self, handle: u32) -> bool {
        self.realm = realm(handle);
        let Some(Object::Func(func)) = self.object(handle) else {
            return false;
        };
        self.text = describe::func_type(&func.ty(store!(self)));
        true
    }

    pub fn invoke(&mut self, handle: u32, base: u32) -> u32 {
        self.realm = realm(handle);
        self.call(handle, base, false)
    }

    pub fn invoke_suspendable(&mut self, handle: u32, base: u32) -> u32 {
        self.realm = realm(handle);
        self.call(handle, base, true)
    }

    fn call(&mut self, handle: u32, base: u32, suspendable: bool) -> u32 {
        let realm = self.realm;
        let Some(Object::Func(func)) = self.object(handle) else {
            self.text = "not a function".into();
            return STATUS_ERROR;
        };
        let step = {
            let mut store = RootScope::new(store!(self));
            let ty = func.ty(&store);
            let width = ty.params().len().max(ty.results().len()) as u32;
            if (base + width) as usize >= SLOTS {
                self.text = "Maximum call stack size exceeded".into();
                return STATUS_STACK;
            }
            let mut params = Vec::with_capacity(ty.params().len());
            for (index, param) in ty.params().enumerate() {
                match read_val(&mut store, &param, self.scratch[base as usize + index]) {
                    Ok(val) => params.push(val),
                    Err(error) => {
                        self.text = error.to_string();
                        return STATUS_TYPE;
                    }
                }
            }
            let previous = store.as_context().data().top;
            store.as_context_mut().data_mut().top = base + width;
            let outcome = if suspendable {
                func.call_suspendable(&mut store, &params)
            } else {
                let mut results = vec![Val::I32(0); ty.results().len()];
                func.call(&mut store, &params, &mut results)
                    .map(|()| CallOutcome::Finished(results))
            };
            store.as_context_mut().data_mut().top = previous;
            outcome.and_then(|outcome| step(&mut store, &mut self.scratch, outcome, base))
        };
        self.drive(step, base, realm)
    }

    pub fn resume(&mut self, id: u32, status: u32, base: u32, width: u32) -> u32 {
        let Some((realm, call)) = self.suspended.get_mut(id as usize).and_then(Option::take) else {
            self.text = "not a suspended call".into();
            return STATUS_ERROR;
        };
        self.realm = realm;
        if (base + width) as usize >= SLOTS {
            self.text = "Maximum call stack size exceeded".into();
            return STATUS_STACK;
        }
        let step = self.proceed(call, status, base, base);
        self.drive(step, base, realm)
    }

    fn proceed(
        &mut self,
        call: SuspendedCall,
        status: u32,
        at: u32,
        base: u32,
    ) -> wasmtime::Result<Step> {
        let mut store = RootScope::new(store!(self));
        let mut context = store.as_context_mut();
        let state = context.data_mut();
        let previous = state.top;
        state.resumed = Some((status, at));
        let outcome = call.resume(&mut store);
        store.as_context_mut().data_mut().top = previous;
        outcome.and_then(|outcome| step(&mut store, &mut self.scratch, outcome, base))
    }

    fn drive(&mut self, mut step: wasmtime::Result<Step>, base: u32, realm: usize) -> u32 {
        loop {
            self.realm = realm;
            let (call, import, at) = match step {
                Ok(Step::Done(status)) => return status,
                Ok(Step::Request(call, import, at)) => (call, import, at),
                Err(error) => return self.status(error, base),
            };
            let (callback, user) = {
                let store = store!(self);
                (store.data().callback, store.data().user)
            };
            let status = match callback {
                Some(callback) => unsafe { callback(user, import, at) },
                None => STATUS_THROWN,
            };
            if status == STATUS_SUSPENDED {
                let id = match self.suspended.iter().position(Option::is_none) {
                    Some(id) => {
                        self.suspended[id] = Some((realm, call));
                        id
                    }
                    None => {
                        self.suspended.push(Some((realm, call)));
                        self.suspended.len() - 1
                    }
                };
                self.scratch[base as usize] = id as u64;
                return STATUS_SUSPENDED;
            }
            self.realm = realm;
            step = self.proceed(call, status, at, base);
        }
    }

    fn crosses(&self, value: u32) -> bool {
        let state = self.realms[realm(value)].store.data();
        match state.object(value) {
            Some(Object::Func(_)) => true,
            Some(Object::SharedMemory(_)) => cfg!(target_os = "ios"),
            Some(Object::Tag(tag)) => state
                .js_tag
                .is_some_and(|js| Tag::eq(tag, &js, &self.realms[realm(value)].store)),
            _ => false,
        }
    }

    fn status(&mut self, error: Error, base: u32) -> u32 {
        if error.downcast_ref::<Thrown>().is_some() {
            return STATUS_THROWN;
        }
        if error.is::<ThrownException>() {
            let (status, value) = self.take_exception();
            self.scratch[base as usize] = value;
            return status;
        }
        if let Some(trap) = error.downcast_ref::<Trap>() {
            if *trap == Trap::StackOverflow {
                self.text = "Maximum call stack size exceeded".into();
                return STATUS_STACK;
            }
            self.text = if waiters::take_forbidden() {
                "Atomics.wait cannot be called in this context"
            } else {
                messages::trap(*trap)
            }
            .into();
            return STATUS_TRAP;
        }
        self.text = messages::link_error(&error);
        STATUS_ERROR
    }

    pub fn memory_new(
        &mut self,
        initial: u64,
        maximum: Option<u64>,
        index64: bool,
        shared: bool,
    ) -> u32 {
        self.realm = 0;
        if shared {
            let Some(maximum) = maximum else {
                return self.fail(STATUS_TYPE, "maximum".into());
            };
            return match self.new_shared(initial, maximum, index64) {
                Ok(memory) => store!(self).data_mut().shared(Object::SharedMemory(memory)),
                Err(error) => self.fail(STATUS_ERROR, error.to_string()),
            };
        }
        let ty = if index64 {
            MemoryType::new64(initial, maximum)
        } else {
            MemoryType::new(initial as u32, maximum.map(|max| max as u32))
        };
        let ty = match ty {
            Ok(ty) => ty,
            Err(error) => return self.fail(STATUS_ERROR, error.to_string()),
        };
        match Memory::new(store!(self), ty) {
            Ok(memory) => store!(self).data_mut().shared(Object::Memory(memory)),
            Err(error) => self.fail(STATUS_ERROR, error.to_string()),
        }
    }

    #[cfg(target_os = "ios")]
    fn new_shared(
        &mut self,
        initial: u64,
        maximum: u64,
        index64: bool,
    ) -> wasmtime::Result<SharedMemory> {
        let ty = MemoryType::builder()
            .shared(true)
            .memory64(index64)
            .min(initial)
            .max(Some(maximum))
            .build()?;
        let memory = SharedMemory::new(native::engine(), ty)?;
        linear::track(
            shared_data(&memory),
            (maximum as usize).saturating_mul(linear::PAGE),
            memory.data_size(),
        );
        Ok(memory)
    }

    #[cfg(not(target_os = "ios"))]
    fn new_shared(
        &mut self,
        initial: u64,
        maximum: u64,
        index64: bool,
    ) -> wasmtime::Result<SharedMemory> {
        let bytes = describe::shared_memory_module(initial, maximum, index64);
        let module = engine::compile(&bytes)?;
        let mut store = store!(self);
        let instance = Instance::new(&mut store, &module, &[])?;
        instance
            .get_shared_memory(&mut store, "m")
            .ok_or_else(|| wasmtime::format_err!("no shared memory"))
    }

    pub fn memory_data(&mut self, handle: u32) -> (*mut u8, usize) {
        self.realm = realm(handle);
        match self.object(handle) {
            Some(Object::Memory(memory)) => {
                let store = store!(self);
                (memory.data_ptr(&store), memory.data_size(&store))
            }
            Some(Object::SharedMemory(memory)) => {
                (memory.data().as_ptr() as *mut u8, memory.data_size())
            }
            _ => (std::ptr::null_mut(), 0),
        }
    }

    #[cfg(unix)]
    pub fn memory_region(&mut self, handle: u32) -> Option<Arc<linear::Region>> {
        self.realm = realm(handle);
        match self.object(handle) {
            Some(Object::Memory(memory)) => linear::region(memory.data_ptr(store!(self))),
            Some(Object::SharedMemory(memory)) => linear::region(shared_data(&memory)),
            _ => None,
        }
    }

    pub fn memory_resize(&mut self, handle: u32, length: u64) -> bool {
        self.realm = realm(handle);
        let (_, current) = self.memory_data(handle);
        match pages(current as u64, length) {
            Some(0) => true,
            Some(delta) => self.memory_grow(handle, delta) >= 0,
            None => false,
        }
    }

    pub fn memory_owner(&mut self, handle: u32) -> Option<SharedMemory> {
        self.realm = realm(handle);
        match self.object(handle) {
            Some(Object::SharedMemory(memory)) => Some(memory),
            _ => None,
        }
    }

    pub fn share(&mut self, handle: u32) -> u64 {
        self.realm = realm(handle);
        let object = match self.object(handle) {
            Some(Object::Module(module, bytes)) => Shared::Module(module, bytes),
            Some(Object::SharedMemory(memory)) => Shared::Memory(memory),
            _ => return 0,
        };
        let token = NEXT_TOKEN.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut registry) = REGISTRY.lock() {
            registry.insert(token, object);
            return token;
        }
        0
    }

    pub fn adopt(&mut self, token: u64) -> u32 {
        self.realm = 0;
        let object = REGISTRY
            .lock()
            .ok()
            .and_then(|mut registry| registry.remove(&token));
        match object {
            Some(Shared::Module(module, bytes)) => self.add(Object::Module(module, bytes)),
            Some(Shared::Memory(memory)) => {
                let object = Object::SharedMemory(memory);
                let mut store = store!(self);
                let state = store.data_mut();
                match object.key() {
                    Some(key) if state.externs.contains_key(&key) => state.add(object),
                    _ => state.shared(object),
                }
            }
            None => 0,
        }
    }

    pub fn memory_grow(&mut self, handle: u32, delta: u64) -> i64 {
        self.realm = realm(handle);
        match self.object(handle) {
            Some(Object::Memory(memory)) => memory
                .grow(store!(self), delta)
                .map_or(-1, |old| old as i64),
            Some(Object::SharedMemory(memory)) => {
                grow_shared(&memory, delta).map_or(-1, |old| old as i64)
            }
            _ => -1,
        }
    }

    pub fn memory_type(&mut self, handle: u32) -> bool {
        self.realm = realm(handle);
        let ty = match self.object(handle) {
            Some(Object::Memory(memory)) => memory.ty(store!(self)),
            Some(Object::SharedMemory(memory)) => memory.ty(),
            _ => return false,
        };
        self.text = describe::memory_type(&ty);
        true
    }

    pub fn global_new(&mut self, ty: &str, mutable: bool, base: u32) -> u32 {
        self.realm = 0;
        let Some(value_type) = describe::parse_val_type(ty) else {
            return self.fail(STATUS_TYPE, "type".into());
        };
        let mutability = if mutable {
            Mutability::Var
        } else {
            Mutability::Const
        };
        let mut store = store!(self);
        let created =
            read_val(&mut store, &value_type, self.scratch[base as usize]).and_then(|value| {
                Global::new(&mut store, GlobalType::new(value_type, mutability), value)
            });
        match created {
            Ok(global) => store.data_mut().shared(Object::Global(global)),
            Err(error) => self.fail(STATUS_TYPE, error.to_string()),
        }
    }

    pub fn global_type(&mut self, handle: u32) -> bool {
        self.realm = realm(handle);
        let Some(Object::Global(global)) = self.object(handle) else {
            return false;
        };
        self.text = describe::global_type(&global.ty(store!(self)));
        true
    }

    fn write_slot(&mut self, base: u32, value: &Val) -> u32 {
        match write_val(store!(self), value) {
            Ok(bits) => {
                self.scratch[base as usize] = bits;
                STATUS_OK
            }
            Err(error) => {
                self.text = error.to_string();
                STATUS_ERROR
            }
        }
    }

    pub fn global_get(&mut self, handle: u32, base: u32) -> u32 {
        self.realm = realm(handle);
        let Some(Object::Global(global)) = self.object(handle) else {
            return STATUS_ERROR;
        };
        let value = global.get(store!(self));
        self.write_slot(base, &value)
    }

    pub fn global_set(&mut self, handle: u32, base: u32) -> u32 {
        self.realm = realm(handle);
        let Some(Object::Global(global)) = self.object(handle) else {
            return STATUS_ERROR;
        };
        let mut store = store!(self);
        let ty = global.ty(&store);
        let outcome = read_val(&mut store, ty.content(), self.scratch[base as usize])
            .and_then(|value| global.set(&mut store, value));
        match outcome {
            Ok(()) => STATUS_OK,
            Err(error) => {
                self.text = error.to_string();
                STATUS_TYPE
            }
        }
    }

    pub fn table_new(
        &mut self,
        element: &str,
        initial: u64,
        maximum: Option<u64>,
        index64: bool,
        base: u32,
    ) -> u32 {
        self.realm = 0;
        let Some(ValType::Ref(element)) = describe::parse_val_type(element) else {
            return self.fail(STATUS_TYPE, "type".into());
        };
        let mut store = store!(self);
        let init = match read_ref(&mut store, &element, self.scratch[base as usize]) {
            Ok(init) => init,
            Err(error) => return self.fail(STATUS_TYPE, error.to_string()),
        };
        let ty = if index64 {
            TableType::new64(element, initial, maximum)
        } else {
            TableType::new(element, initial as u32, maximum.map(|max| max as u32))
        };
        let created = ty.and_then(|ty| Table::new(&mut store, ty, init));
        match created {
            Ok(table) => store.data_mut().shared(Object::Table(table)),
            Err(error) => self.fail(STATUS_ERROR, error.to_string()),
        }
    }

    fn table(&mut self, handle: u32) -> Option<Table> {
        match self.object(handle) {
            Some(Object::Table(table)) => Some(table),
            _ => None,
        }
    }

    pub fn table_type(&mut self, handle: u32) -> bool {
        self.realm = realm(handle);
        let Some(table) = self.table(handle) else {
            return false;
        };
        self.text = describe::table_type(&table.ty(store!(self)));
        true
    }

    pub fn table_size(&mut self, handle: u32) -> u64 {
        self.realm = realm(handle);
        match self.table(handle) {
            Some(table) => table.size(store!(self)),
            None => 0,
        }
    }

    pub fn table_get(&mut self, handle: u32, index: u64, base: u32) -> u32 {
        self.realm = realm(handle);
        let Some(table) = self.table(handle) else {
            return STATUS_ERROR;
        };
        let Some(reference) = table.get(store!(self), index) else {
            return STATUS_TRAP;
        };
        self.write_slot(base, &reference.into())
    }

    pub fn table_set(&mut self, handle: u32, index: u64, base: u32) -> u32 {
        self.realm = realm(handle);
        let Some(table) = self.table(handle) else {
            return STATUS_ERROR;
        };
        let mut store = store!(self);
        let ty = table.ty(&store);
        if index >= table.size(&store) {
            return STATUS_TRAP;
        }
        let outcome = read_ref(&mut store, ty.element(), self.scratch[base as usize])
            .and_then(|reference| table.set(&mut store, index, reference));
        match outcome {
            Ok(()) => STATUS_OK,
            Err(error) => {
                self.text = error.to_string();
                STATUS_TYPE
            }
        }
    }

    pub fn table_grow(&mut self, handle: u32, delta: u64, base: u32) -> i64 {
        self.realm = realm(handle);
        let Some(table) = self.table(handle) else {
            return -1;
        };
        let mut store = store!(self);
        let ty = table.ty(&store);
        let Ok(init) = read_ref(&mut store, ty.element(), self.scratch[base as usize]) else {
            return -1;
        };
        table
            .grow(&mut store, delta, init)
            .map_or(-1, |old| old as i64)
    }
}

impl Context {
    fn take_exception(&mut self) -> (u32, u64) {
        let mut store = RootScope::new(store!(self));
        let Some(exception) = store.as_context_mut().take_pending_exception() else {
            return (STATUS_THROWN, 0);
        };
        let tag = exception.tag(&mut store).ok();
        let js_tag = store.as_context().data().js_tag;
        if let (Some(tag), Some(js_tag)) = (tag, js_tag)
            && Tag::eq(&tag, &js_tag, &store)
        {
            let id = match exception.field(&mut store, 0) {
                Ok(Val::ExternRef(Some(reference))) => {
                    extern_id(&mut store, &reference).unwrap_or(0)
                }
                _ => 0,
            };
            return (STATUS_JS, id);
        }
        if let Some(tag) = tag
            && let Some(original) = mirrored(&mut store, &tag, &exception)
        {
            return (STATUS_EXCEPTION, u64::from(original));
        }
        (
            STATUS_EXCEPTION,
            u64::from(exception_handle(&mut store, &exception)),
        )
    }

    pub fn js_tag(&mut self) -> u32 {
        self.realm = 0;
        let mut store = store!(self);
        let tag = match store.data().js_tag {
            Some(tag) => tag,
            None => {
                let Ok(tag) = js_tag(&mut store) else {
                    return 0;
                };
                tag
            }
        };
        store.data_mut().shared(Object::Tag(tag))
    }

    pub fn tag_new(&mut self, params: &str) -> u32 {
        self.realm = 0;
        let mut types = Vec::new();
        for name in params.split(',').filter(|name| !name.is_empty()) {
            let Some(ty) = describe::parse_val_type(name) else {
                return self.fail(STATUS_TYPE, "type".into());
            };
            types.push(ty);
        }
        let mut store = store!(self);
        let ty = TagType::new(FuncType::new(store.engine(), types, []));
        match Tag::new(&mut store, &ty) {
            Ok(tag) => store.data_mut().shared(Object::Tag(tag)),
            Err(error) => self.fail(STATUS_ERROR, error.to_string()),
        }
    }

    pub fn tag_type(&mut self, handle: u32) -> bool {
        self.realm = realm(handle);
        let Some(Object::Tag(tag)) = self.object(handle) else {
            return false;
        };
        self.text = describe::func_type(tag.ty(store!(self)).ty());
        true
    }

    pub fn exception_new(&mut self, handle: u32, base: u32) -> u32 {
        self.realm = realm(handle);
        let Some(Object::Tag(tag)) = self.object(handle) else {
            return self.fail(STATUS_ERROR, "not a tag".into());
        };
        let created = {
            let mut store = RootScope::new(store!(self));
            new_exception(&mut store, &tag, &self.scratch[base as usize..])
                .map(|exception| exception_handle(&mut store, &exception))
        };
        created.unwrap_or_else(|error| self.fail(STATUS_TYPE, error.to_string()))
    }

    pub fn exception_tag(&mut self, handle: u32) -> u32 {
        self.realm = realm(handle);
        let Some(Object::Exception(exception, _)) = self.object(handle) else {
            return 0;
        };
        let mut store = RootScope::new(store!(self));
        let rooted = exception.to_rooted(&mut store);
        match rooted.tag(&mut store) {
            Ok(tag) => store.as_context_mut().data_mut().shared(Object::Tag(tag)),
            Err(_) => 0,
        }
    }

    pub fn exception_get(&mut self, handle: u32, index: u32, base: u32) -> u32 {
        self.realm = realm(handle);
        let Some(Object::Exception(exception, _)) = self.object(handle) else {
            return STATUS_ERROR;
        };
        let value = {
            let mut store = RootScope::new(store!(self));
            let rooted = exception.to_rooted(&mut store);
            rooted
                .field(&mut store, index as usize)
                .and_then(|value| write_val(&mut store, &value))
        };
        match value {
            Ok(bits) => {
                self.scratch[base as usize] = bits;
                STATUS_OK
            }
            Err(error) => {
                self.text = error.to_string();
                STATUS_ERROR
            }
        }
    }
}

fn js_tag(mut store: impl AsContextMut<Data = State>) -> wasmtime::Result<Tag> {
    let ty = TagType::new(FuncType::new(
        store.as_context().engine(),
        [ValType::EXTERNREF],
        [],
    ));
    let tag = Tag::new(&mut store, &ty)?;
    store.as_context_mut().data_mut().js_tag = Some(tag);
    Ok(tag)
}

fn new_exception(
    mut store: impl AsContextMut<Data = State>,
    tag: &Tag,
    slots: &[u64],
) -> wasmtime::Result<Rooted<ExnRef>> {
    let ty = tag.ty(&store);
    let mut fields = Vec::new();
    for (index, param) in ty.ty().params().enumerate() {
        let bits = slots.get(index).copied().unwrap_or(0);
        fields.push(read_val(&mut store, &param, bits)?);
    }
    let allocator = ExnRefPre::new(&mut store, ExnType::from_tag_type(&ty)?);
    ExnRef::new(&mut store, &allocator, tag, &fields)
}

fn exception_handle(mut store: impl AsContextMut<Data = State>, exception: &Rooted<ExnRef>) -> u32 {
    let Ok(raw) = exception.to_raw(&mut store) else {
        return 0;
    };
    let key = format!("exception {raw}");
    if let Some(handle) = store.as_context().data().externs.get(&key) {
        return *handle;
    }
    let Ok(owned) = exception.to_owned_rooted(&mut store) else {
        return 0;
    };
    store
        .as_context_mut()
        .data_mut()
        .shared(Object::Exception(owned, raw))
}

fn throw_value(caller: &mut Caller<'_, State>, status: u32, bits: u64) -> wasmtime::Result<()> {
    let exception = match status {
        STATUS_EXCEPTION => match caller.data().object(bits as u32) {
            Some(Object::Exception(exception, _)) => exception.clone().to_rooted(&mut *caller),
            _ => return Err(Error::new(Thrown)),
        },
        STATUS_JS => {
            let tag = match caller.data().js_tag {
                Some(tag) => tag,
                None => js_tag(&mut *caller)?,
            };
            new_exception(&mut *caller, &tag, &[bits])?
        }
        _ => return Err(Error::new(Thrown)),
    };
    caller.as_context_mut().throw(exception)
}

enum Step {
    Done(u32),
    Request(SuspendedCall, u32, u32),
}

fn step(
    mut store: impl AsContextMut<Data = State>,
    scratch: &mut [u64],
    outcome: CallOutcome,
    base: u32,
) -> wasmtime::Result<Step> {
    match outcome {
        CallOutcome::Finished(results) => {
            for (index, result) in results.iter().enumerate() {
                scratch[base as usize + index] = write_val(&mut store, result)?;
            }
            Ok(Step::Done(STATUS_OK))
        }
        CallOutcome::Suspended(call) => {
            let (import, at) = store
                .as_context_mut()
                .data_mut()
                .request
                .take()
                .ok_or_else(|| Error::msg("a suspended call made no request"))?;
            Ok(Step::Request(call, import, at))
        }
    }
}

fn host_func(store: impl AsContextMut<Data = State>, ty: FuncType, import: u32) -> Func {
    let results_types: Vec<ValType> = ty.results().collect();
    Func::new(store, ty, move |mut caller, params, results| {
        let base = caller.data().top;
        let width = params.len().max(results.len()) as u32;
        if (base + width) as usize >= SLOTS {
            return Err(Error::new(Trap::StackOverflow));
        }
        for (index, param) in params.iter().enumerate() {
            let bits = write_val(&mut caller, param)?;
            caller.data().set_slot(base + index as u32, bits);
        }
        caller.data_mut().top = base + width;
        let (status, base) = if caller.can_suspend() {
            caller.data_mut().request = Some((import, base));
            caller.suspend()?;
            caller
                .data_mut()
                .resumed
                .take()
                .unwrap_or((STATUS_THROWN, base))
        } else {
            let state = caller.data_mut();
            let (callback, user, active) = (state.callback, state.user, state.active);
            let previous = unsafe { *active };
            unsafe { *active = (&raw mut caller).cast() };
            let status = match callback {
                Some(callback) => unsafe { callback(user, import, base) },
                None => STATUS_THROWN,
            };
            unsafe { *active = previous };
            (status, base)
        };
        caller.data_mut().top = base;
        if status != STATUS_OK {
            let bits = caller.data().slot(base);
            return throw_value(&mut caller, status, bits);
        }
        for (index, ty) in results_types.iter().enumerate() {
            let bits = caller.data().slot(base + index as u32);
            results[index] = read_val(&mut caller, ty, bits)?;
        }
        Ok(())
    })
}
