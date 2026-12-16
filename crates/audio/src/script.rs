use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use web_audio_api::AudioParamDescriptor;
use web_audio_api::worklet::{AudioParamValues, AudioWorkletGlobalScope, AudioWorkletProcessor};

use crate::{Event, Events};

pub const PROCESS: u32 = 7;
pub const AUDIOPROCESS: u32 = 8;
pub const PROCESSORERROR: u32 = 9;

const QUANTUM: usize = 128;

#[derive(Default)]
pub struct Block {
    pub inputs: Vec<Vec<Vec<f32>>>,
    pub outputs: Vec<Vec<Vec<f32>>>,
    pub params: Vec<Vec<f32>>,
    pub keep: bool,
    pub failed: bool,
    pub pending: bool,
    pub fresh: bool,
}

pub struct Exchange {
    pub target: u32,
    block: Mutex<Block>,
    done: Condvar,
    sink: Mutex<Option<Events>>,
    owner: Option<Events>,
    closed: AtomicBool,
}

impl Exchange {
    pub fn new(target: u32, sink: Option<Events>, owner: Option<Events>) -> Arc<Self> {
        Arc::new(Self {
            target,
            block: Mutex::default(),
            done: Condvar::new(),
            sink: Mutex::new(sink),
            owner,
            closed: AtomicBool::new(false),
        })
    }

    pub fn lock(&self) -> MutexGuard<'_, Block> {
        self.block
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn attach(&self, sink: Option<Events>) {
        let detached = sink.is_none();
        *self
            .sink
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = sink;
        if detached {
            self.finish(true);
        } else {
            self.done.notify_all();
        }
    }

    fn is_attached(&self) -> bool {
        self.sink.lock().map(|sink| sink.is_some()).unwrap_or(false)
    }

    fn await_sink(&self, limit: Duration) {
        let deadline = Instant::now() + limit;
        let mut block = self.lock();
        while !self.is_attached() && !self.closed.load(Ordering::SeqCst) {
            let now = Instant::now();
            if now >= deadline {
                return;
            }
            let slice = (deadline - now).min(Duration::from_millis(10));
            block = self
                .done
                .wait_timeout(block, slice)
                .map_or_else(|poisoned| poisoned.into_inner().0, |result| result.0);
        }
    }

    pub fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        self.attach(None);
    }

    pub fn finish(&self, keep: bool) {
        let mut block = self.lock();
        block.keep = keep;
        block.pending = false;
        block.fresh = true;
        drop(block);
        self.done.notify_all();
    }

    fn post(&self, kind: u32, a: f64, b: f64) -> bool {
        let sink = self.sink.lock().ok().and_then(|sink| sink.clone());
        let Some(sink) = sink else { return false };
        sink(Event {
            target: self.target,
            kind,
            a,
            b,
        });
        true
    }

    fn wait<'a>(&'a self, mut block: MutexGuard<'a, Block>) -> MutexGuard<'a, Block> {
        while block.pending && !self.closed.load(Ordering::SeqCst) {
            block = self
                .done
                .wait(block)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
        block
    }
}

thread_local! {
    static DESCRIPTORS: RefCell<Vec<AudioParamDescriptor>> = const { RefCell::new(Vec::new()) };
}

pub fn with_descriptors<T>(descriptors: Vec<AudioParamDescriptor>, body: impl FnOnce() -> T) -> T {
    DESCRIPTORS.with(|slot| *slot.borrow_mut() = descriptors);
    let result = body();
    DESCRIPTORS.with(|slot| slot.borrow_mut().clear());
    result
}

pub struct Worklet {
    exchange: Arc<Exchange>,
    names: Vec<String>,
    offline: bool,
    alive: bool,
}

impl AudioWorkletProcessor for Worklet {
    type ProcessorOptions = (Arc<Exchange>, Vec<String>, bool);

    fn constructor((exchange, names, offline): Self::ProcessorOptions) -> Self {
        Self {
            exchange,
            names,
            offline,
            alive: true,
        }
    }

    fn parameter_descriptors() -> Vec<AudioParamDescriptor> {
        DESCRIPTORS.with(|slot| slot.borrow().clone())
    }

    fn process<'a, 'b>(
        &mut self,
        inputs: &'b [&'a [&'a [f32]]],
        outputs: &'b mut [&'a mut [&'a mut [f32]]],
        params: AudioParamValues<'b>,
        scope: &'b AudioWorkletGlobalScope,
    ) -> bool {
        if !self.alive {
            return false;
        }
        let exchange = Arc::clone(&self.exchange);
        if self.offline {
            exchange.await_sink(Duration::from_secs(30));
        }
        let mut block = exchange.lock();
        block.inputs = inputs
            .iter()
            .map(|input| input.iter().map(|channel| channel.to_vec()).collect())
            .collect();
        block.outputs = outputs
            .iter()
            .map(|output| vec![vec![0.; QUANTUM]; output.len()])
            .collect();
        block.params = self
            .names
            .iter()
            .map(|name| params.get(name).to_vec())
            .collect();
        block.pending = true;
        block.keep = false;
        if !exchange.post(PROCESS, scope.current_time, scope.current_frame as f64) {
            block.pending = false;
            return true;
        }
        let mut block = exchange.wait(block);
        if block.failed {
            block.failed = false;
            if let Some(owner) = &exchange.owner {
                owner(Event {
                    target: exchange.target,
                    kind: PROCESSORERROR,
                    a: 0.,
                    b: 0.,
                });
            }
        }
        for (output, given) in outputs.iter_mut().zip(&block.outputs) {
            for (channel, samples) in output.iter_mut().zip(given) {
                let length = channel.len().min(samples.len());
                channel[..length].copy_from_slice(&samples[..length]);
            }
        }
        self.alive = block.keep;
        block.keep
    }
}

pub struct Script {
    exchange: Arc<Exchange>,
    size: usize,
    offline: bool,
    inputs: [Vec<Vec<f32>>; 2],
    outputs: [Vec<Vec<f32>>; 2],
    index: usize,
    position: usize,
}

pub struct ScriptOptions {
    pub exchange: Arc<Exchange>,
    pub size: usize,
    pub offline: bool,
    pub input_channels: usize,
    pub output_channels: usize,
}

impl AudioWorkletProcessor for Script {
    type ProcessorOptions = ScriptOptions;

    fn constructor(options: ScriptOptions) -> Self {
        let inputs = vec![vec![0.; options.size]; options.input_channels];
        let outputs = vec![vec![0.; options.size]; options.output_channels];
        Self {
            exchange: options.exchange,
            size: options.size,
            offline: options.offline,
            inputs: [inputs.clone(), inputs],
            outputs: [outputs.clone(), outputs],
            index: 0,
            position: 0,
        }
    }

    fn process<'a, 'b>(
        &mut self,
        inputs: &'b [&'a [&'a [f32]]],
        outputs: &'b mut [&'a mut [&'a mut [f32]]],
        _params: AudioParamValues<'b>,
        scope: &'b AudioWorkletGlobalScope,
    ) -> bool {
        let start = self.position;
        let input = inputs.first().copied().unwrap_or(&[]);
        for (channel, buffer) in self.inputs[self.index].iter_mut().enumerate() {
            let target = &mut buffer[start..start + QUANTUM];
            match input.get(channel) {
                Some(samples) => target.copy_from_slice(&samples[..QUANTUM]),
                None => target.fill(0.),
            }
        }
        if let Some(output) = outputs.first_mut() {
            for (channel, samples) in output.iter_mut().enumerate() {
                match self.outputs[self.index].get(channel) {
                    Some(buffer) => samples.copy_from_slice(&buffer[start..start + QUANTUM]),
                    None => samples.fill(0.),
                }
            }
        }
        self.position += QUANTUM;
        if self.position < self.size {
            return true;
        }
        self.position = 0;
        self.dispatch(scope);
        self.index ^= 1;
        true
    }
}

impl Script {
    fn dispatch(&mut self, scope: &AudioWorkletGlobalScope) {
        let exchange = Arc::clone(&self.exchange);
        let mut block = exchange.lock();
        if block.fresh && !self.offline {
            let previous = self.index ^ 1;
            let given = block.outputs.first().map(Vec::as_slice).unwrap_or_default();
            copy_channels(&mut self.outputs[previous], given);
        }
        block.inputs = vec![self.inputs[self.index].clone()];
        block.outputs = vec![vec![vec![0.; self.size]; self.outputs[self.index].len()]];
        block.fresh = false;
        block.pending = true;
        let end = scope.current_frame + self.size as u64;
        let time = end as f64 / f64::from(scope.sample_rate);
        if !exchange.post(AUDIOPROCESS, time, scope.current_time) {
            block.pending = false;
            return;
        }
        if !self.offline {
            return;
        }
        let block = exchange.wait(block);
        let given = block.outputs.first().map(Vec::as_slice).unwrap_or_default();
        copy_channels(&mut self.outputs[self.index], given);
    }
}

fn copy_channels(targets: &mut [Vec<f32>], given: &[Vec<f32>]) {
    for (target, samples) in targets.iter_mut().zip(given) {
        let length = target.len().min(samples.len());
        target[..length].copy_from_slice(&samples[..length]);
    }
}
