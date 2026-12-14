//! Core wasm calls that can suspend while releasing their store.
//!
//! A call started with [`Func::call_suspendable`] runs on its own fiber. A host
//! function it reaches can call [`Caller::suspend`], which suspends that fiber
//! and gives the store back to the embedder, so the embedder can keep calling
//! into the same store (and the same instances) before it resumes the call
//! with [`SuspendedCall::resume`]. This is what the WebAssembly JS Promise
//! Integration API needs.

use crate::fiber::{self, StoreFiber, StoreFiberYield};
use crate::prelude::*;
use crate::store::{StoreInner, StoreOpaque};
use crate::{AsContextMut, Caller, Func, StoreContextMut, Val};
use core::pin::pin;
use core::task::{Context, Poll, Waker};
use std::sync::{Arc, Mutex};

type Output = Arc<Mutex<Option<Result<Vec<Val>>>>>;

/// A call started with [`Func::call_suspendable`] that is suspended.
pub struct SuspendedCall {
    index: usize,
    output: Output,
}

/// The outcome of [`Func::call_suspendable`] or [`SuspendedCall::resume`].
pub enum CallOutcome {
    /// The call returned these results.
    Finished(Vec<Val>),
    /// A host function suspended the call with [`Caller::suspend`].
    Suspended(SuspendedCall),
}

fn drive(
    store: &mut StoreOpaque,
    fiber: StoreFiber<'static>,
) -> Result<Option<StoreFiber<'static>>> {
    let mut future = pin!(fiber::resolve_or_release(store, fiber));
    match future
        .as_mut()
        .poll(&mut Context::from_waker(Waker::noop()))
    {
        Poll::Ready(result) => result,
        Poll::Pending => bail!("a host function blocked a suspendable call on a pending future"),
    }
}

fn settle<T>(
    store: &mut StoreInner<T>,
    fiber: StoreFiber<'static>,
    output: Output,
) -> Result<CallOutcome> {
    let floor = store.raise_gc_lifo_floor();
    let driven = drive(store, fiber);
    store.restore_gc_lifo_floor(floor);
    match driven? {
        Some(fiber) => {
            let suspended = &mut store.fiber_async_state_mut().suspended;
            let index = match suspended.iter().position(Option::is_none) {
                Some(index) => {
                    suspended[index] = Some(fiber);
                    index
                }
                None => {
                    suspended.push(Some(fiber));
                    suspended.len() - 1
                }
            };
            Ok(CallOutcome::Suspended(SuspendedCall { index, output }))
        }
        None => {
            let result = output.lock().unwrap().take();
            result
                .unwrap_or_else(|| Err(format_err!("the suspendable call didn't finish")))
                .map(CallOutcome::Finished)
        }
    }
}

impl Func {
    /// Calls this function on a new fiber that a host function can suspend
    /// with [`Caller::suspend`].
    ///
    /// Unlike [`Func::call_async`], a suspended call doesn't hold on to the
    /// store: the store can be used for anything, including other calls,
    /// until the call is resumed with [`SuspendedCall::resume`].
    pub fn call_suspendable<T: 'static>(
        &self,
        mut store: impl AsContextMut<Data = T>,
        params: &[Val],
    ) -> Result<CallOutcome> {
        let mut store = store.as_context_mut();
        let ty = self.load_ty(store.0);
        let mut results = Vec::new();
        for ty in ty.results() {
            results.push(Val::default_for_ty(&ty).unwrap_or(Val::I32(0)));
        }
        self.call_impl_check_args(&mut store, params, &mut results)?;
        let output: Output = Arc::new(Mutex::new(None));
        let slot = output.clone();
        let func = *self;
        let params = params.to_vec();
        let fiber = unsafe {
            fiber::make_fiber_unchecked(store.0, move |inner: &mut StoreInner<T>| {
                let mut results = results;
                let result =
                    func.call_impl_do_call(&mut StoreContextMut(inner), &params, &mut results);
                *slot.lock().unwrap() = Some(result.map(|()| results));
                Ok(())
            })?
        };
        settle(store.0, fiber, output)
    }
}

impl SuspendedCall {
    /// Resumes this call, returning from the [`Caller::suspend`] that
    /// suspended it.
    pub fn resume<T: 'static>(self, mut store: impl AsContextMut<Data = T>) -> Result<CallOutcome> {
        let store = store.as_context_mut().0;
        let fiber = store
            .fiber_async_state_mut()
            .suspended
            .get_mut(self.index)
            .and_then(Option::take)
            .ok_or_else(|| format_err!("this call was already resumed"))?;
        settle(store, fiber, self.output)
    }
}

impl<T> Caller<'_, T> {
    /// Returns whether [`Caller::suspend`] can suspend the current call, which
    /// is true when it runs on a fiber that [`Func::call_suspendable`] started.
    pub fn can_suspend(&mut self) -> bool {
        self.store.0.fiber_async_state_mut().can_block()
    }

    /// Suspends the current call and releases the store until the embedder
    /// resumes the call with [`SuspendedCall::resume`].
    pub fn suspend(&mut self) -> Result<()> {
        if !self.can_suspend() {
            bail!("only a call started with `Func::call_suspendable` can suspend");
        }
        StoreContextMut(&mut *self.store.0)
            .with_blocking(|_, cx| cx.suspend(StoreFiberYield::ReleaseStore))
    }
}

impl StoreOpaque {
    pub(crate) fn dispose_suspended(&mut self) {
        let suspended = core::mem::take(&mut self.fiber_async_state_mut().suspended);
        for mut fiber in suspended.into_iter().flatten() {
            fiber.dispose(self);
        }
    }
}
