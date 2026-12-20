mod ffi;
mod script;
mod stream;

pub use stream::{SnMediaTracks, set_tracks};

use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::io::Cursor;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::task::{Context as TaskContext, Poll, Waker};
use std::time::{Duration, Instant};

use futures::executor::block_on;
use serde_json::Value;
use web_audio_api::context::{
    AudioContext, AudioContextLatencyCategory, AudioContextOptions, AudioContextState,
    BaseAudioContext, OfflineAudioContext,
};
use web_audio_api::node::{
    AnalyserNode, AnalyserOptions, AudioBufferSourceNode, AudioBufferSourceOptions,
    AudioDestinationNode, AudioNode, AudioNodeOptions, AudioScheduledSourceNode, BiquadFilterNode,
    BiquadFilterOptions, BiquadFilterType, ChannelCountMode, ChannelInterpretation,
    ChannelMergerNode, ChannelMergerOptions, ChannelSplitterNode, ChannelSplitterOptions,
    ConstantSourceNode, ConstantSourceOptions, ConvolverNode, ConvolverOptions, DelayNode,
    DelayOptions, DistanceModelType, DynamicsCompressorNode, DynamicsCompressorOptions, GainNode,
    GainOptions, IIRFilterNode, IIRFilterOptions, OscillatorNode, OscillatorOptions,
    OscillatorType, OverSampleType, PannerNode, PannerOptions, PanningModelType, StereoPannerNode,
    StereoPannerOptions, WaveShaperNode, WaveShaperOptions,
};
use web_audio_api::worklet::{AudioWorkletNode, AudioWorkletNodeOptions};
use web_audio_api::{
    AudioBuffer, AudioBufferOptions, AudioParam, AutomationRate, PeriodicWave, PeriodicWaveOptions,
};

pub const ENDED: u32 = 1;
pub const STATE: u32 = 2;
pub const DONE: u32 = 3;
pub const COMPLETE: u32 = 4;
pub const DECODED: u32 = 5;
pub const FAILED: u32 = 6;
pub use script::{AUDIOPROCESS, PROCESS, PROCESSORERROR};

#[derive(Clone, Copy, Debug)]
pub struct Event {
    pub target: u32,
    pub kind: u32,
    pub a: f64,
    pub b: f64,
}

pub type Events = Arc<dyn Fn(Event) + Send + Sync>;

#[derive(Clone)]
enum Context {
    Online(Arc<AudioContext>),
    Offline(Arc<OfflineAudioContext>),
}

struct Shaper {
    context: Context,
    input: GainNode,
    shaper: WaveShaperNode,
    output: GainNode,
}

fn gain_of(context: &Context) -> GainNode {
    match context {
        Context::Online(online) => GainNode::new(online.as_ref(), GainOptions::default()),
        Context::Offline(offline) => GainNode::new(offline.as_ref(), GainOptions::default()),
    }
}

fn shaper_of(context: &Context, options: WaveShaperOptions) -> WaveShaperNode {
    match context {
        Context::Online(online) => WaveShaperNode::new(online.as_ref(), options),
        Context::Offline(offline) => WaveShaperNode::new(offline.as_ref(), options),
    }
}

impl Shaper {
    fn new(context: Context, options: WaveShaperOptions) -> Self {
        let input = gain_of(&context);
        let shaper = shaper_of(&context, options);
        let output = gain_of(&context);
        input.connect(&shaper);
        shaper.connect(&output);
        Self {
            context,
            input,
            shaper,
            output,
        }
    }

    fn set_curve(&mut self, curve: Option<Vec<f32>>) {
        if self.shaper.curve().is_none() {
            if let Some(curve) = curve {
                self.shaper.set_curve(curve);
            }
            return;
        }
        let next = shaper_of(
            &self.context,
            WaveShaperOptions {
                curve,
                oversample: self.shaper.oversample(),
                audio_node_options: AudioNodeOptions {
                    channel_count: self.shaper.channel_count(),
                    channel_count_mode: self.shaper.channel_count_mode(),
                    channel_interpretation: self.shaper.channel_interpretation(),
                },
            },
        );
        self.input.disconnect_dest(&self.shaper);
        self.shaper.disconnect();
        self.input.connect(&next);
        next.connect(&self.output);
        self.shaper = next;
    }
}

enum Node {
    Analyser(AnalyserNode),
    BufferSource(AudioBufferSourceNode),
    Biquad(BiquadFilterNode),
    Constant(ConstantSourceNode),
    Convolver(ConvolverNode),
    Delay(DelayNode),
    Destination(AudioDestinationNode),
    Compressor(DynamicsCompressorNode),
    Gain(GainNode),
    Iir(IIRFilterNode),
    Merger(ChannelMergerNode),
    Oscillator(OscillatorNode),
    Panner(PannerNode),
    Splitter(ChannelSplitterNode),
    StereoPanner(StereoPannerNode),
    WaveShaper(Shaper),
    Worklet(AudioWorkletNode, Arc<script::Exchange>),
    Track(AudioWorkletNode, #[allow(dead_code)] stream::Link, u32),
}

#[allow(clippy::large_enum_variant)]
enum Object {
    Context(Context, Events),
    Node(Node),
    Param(AudioParam),
    Buffer(AudioBuffer),
    Wave(PeriodicWave),
    Listener(HashMap<&'static str, AudioParam>),
}

#[derive(Default)]
struct Registry {
    next: u32,
    objects: HashMap<u32, Object>,
    suspended: HashSet<u32>,
    owners: HashMap<u32, u32>,
}

impl Registry {
    fn insert(&mut self, object: Object) -> u32 {
        self.next += 1;
        self.objects.insert(self.next, object);
        self.next
    }

    fn insert_from(&mut self, parent: u32, object: Object) -> u32 {
        let id = self.insert(object);
        if let Some(owner) = self.owners.get(&parent).copied() {
            self.owners.insert(id, owner);
        }
        id
    }
}

fn registry() -> MutexGuard<'static, Registry> {
    static REGISTRY: OnceLock<Mutex<Registry>> = OnceLock::new();
    REGISTRY
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn guard<T>(body: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    match catch_unwind(AssertUnwindSafe(body)) {
        Ok(result) => result,
        Err(panic) => Err(panic
            .downcast_ref::<String>()
            .cloned()
            .or_else(|| panic.downcast_ref::<&str>().map(|text| (*text).to_owned()))
            .unwrap_or_else(|| "audio engine panic".to_owned())),
    }
}

fn missing(id: u32) -> String {
    format!("no audio object {id}")
}

fn number(options: &Value, key: &str, fallback: f64) -> f64 {
    options.get(key).and_then(Value::as_f64).unwrap_or(fallback)
}

fn floats(options: &Value, key: &str) -> Option<Vec<f32>> {
    options.get(key).and_then(Value::as_array).map(|values| {
        values
            .iter()
            .map(|value| value.as_f64().unwrap_or(0.) as f32)
            .collect()
    })
}

fn doubles(options: &Value, key: &str) -> Vec<f64> {
    options
        .get(key)
        .and_then(Value::as_array)
        .map(|values| {
            values
                .iter()
                .map(|value| value.as_f64().unwrap_or(0.))
                .collect()
        })
        .unwrap_or_default()
}

fn count_mode(code: u32) -> ChannelCountMode {
    match code {
        1 => ChannelCountMode::ClampedMax,
        2 => ChannelCountMode::Explicit,
        _ => ChannelCountMode::Max,
    }
}

fn interpretation(code: u32) -> ChannelInterpretation {
    if code == 1 {
        ChannelInterpretation::Discrete
    } else {
        ChannelInterpretation::Speakers
    }
}

fn oscillator_type(code: u32) -> OscillatorType {
    match code {
        1 => OscillatorType::Square,
        2 => OscillatorType::Sawtooth,
        3 => OscillatorType::Triangle,
        4 => OscillatorType::Custom,
        _ => OscillatorType::Sine,
    }
}

fn biquad_type(code: u32) -> BiquadFilterType {
    match code {
        1 => BiquadFilterType::Highpass,
        2 => BiquadFilterType::Bandpass,
        3 => BiquadFilterType::Lowshelf,
        4 => BiquadFilterType::Highshelf,
        5 => BiquadFilterType::Peaking,
        6 => BiquadFilterType::Notch,
        7 => BiquadFilterType::Allpass,
        _ => BiquadFilterType::Lowpass,
    }
}

fn oversample(code: u32) -> OverSampleType {
    match code {
        1 => OverSampleType::X2,
        2 => OverSampleType::X4,
        _ => OverSampleType::None,
    }
}

fn panning_model(code: u32) -> PanningModelType {
    if code == 1 {
        PanningModelType::HRTF
    } else {
        PanningModelType::EqualPower
    }
}

fn distance_model(code: u32) -> DistanceModelType {
    match code {
        0 => DistanceModelType::Linear,
        2 => DistanceModelType::Exponential,
        _ => DistanceModelType::Inverse,
    }
}

fn state_code(state: AudioContextState) -> f64 {
    match state {
        AudioContextState::Suspended => 0.,
        AudioContextState::Running => 1.,
        AudioContextState::Closed => 2.,
    }
}

fn arg(args: &[f64], index: usize) -> f64 {
    args.get(index).copied().unwrap_or(0.)
}

fn whole(args: &[f64], index: usize) -> u32 {
    arg(args, index) as u32
}

impl Node {
    fn node(&self) -> &dyn AudioNode {
        match self {
            Node::Analyser(node) => node,
            Node::BufferSource(node) => node,
            Node::Biquad(node) => node,
            Node::Constant(node) => node,
            Node::Convolver(node) => node,
            Node::Delay(node) => node,
            Node::Destination(node) => node,
            Node::Compressor(node) => node,
            Node::Gain(node) => node,
            Node::Iir(node) => node,
            Node::Merger(node) => node,
            Node::Oscillator(node) => node,
            Node::Panner(node) => node,
            Node::Splitter(node) => node,
            Node::StereoPanner(node) => node,
            Node::WaveShaper(node) => &node.shaper,
            Node::Worklet(node, _) => node,
            Node::Track(node, _, _) => node,
        }
    }

    fn source(&self) -> &dyn AudioNode {
        match self {
            Node::WaveShaper(node) => &node.output,
            other => other.node(),
        }
    }

    fn sink(&self) -> &dyn AudioNode {
        match self {
            Node::WaveShaper(node) => &node.input,
            other => other.node(),
        }
    }

    fn start_at(&mut self, when: f64) {
        match self {
            Node::BufferSource(node) => node.start_at(when),
            Node::Constant(node) => node.start_at(when),
            Node::Oscillator(node) => node.start_at(when),
            _ => {}
        }
    }

    fn stop_at(&mut self, when: f64) {
        match self {
            Node::BufferSource(node) => node.stop_at(when),
            Node::Constant(node) => node.stop_at(when),
            Node::Oscillator(node) => node.stop_at(when),
            _ => {}
        }
    }

    fn on_ended(&self, callback: impl FnOnce() + Send + 'static) {
        match self {
            Node::BufferSource(node) => node.set_onended(move |_| callback()),
            Node::Constant(node) => node.set_onended(move |_| callback()),
            Node::Oscillator(node) => node.set_onended(move |_| callback()),
            _ => {}
        }
    }

    fn param(&self, name: &str) -> Option<AudioParam> {
        let param = match (self, name) {
            (Node::BufferSource(node), "playbackRate") => node.playback_rate(),
            (Node::BufferSource(node), "detune") => node.detune(),
            (Node::Biquad(node), "frequency") => node.frequency(),
            (Node::Biquad(node), "detune") => node.detune(),
            (Node::Biquad(node), "Q") => node.q(),
            (Node::Biquad(node), "gain") => node.gain(),
            (Node::Constant(node), "offset") => node.offset(),
            (Node::Delay(node), "delayTime") => node.delay_time(),
            (Node::Compressor(node), "threshold") => node.threshold(),
            (Node::Compressor(node), "knee") => node.knee(),
            (Node::Compressor(node), "ratio") => node.ratio(),
            (Node::Compressor(node), "attack") => node.attack(),
            (Node::Compressor(node), "release") => node.release(),
            (Node::Gain(node), "gain") => node.gain(),
            (Node::Oscillator(node), "frequency") => node.frequency(),
            (Node::Oscillator(node), "detune") => node.detune(),
            (Node::Panner(node), "positionX") => node.position_x(),
            (Node::Panner(node), "positionY") => node.position_y(),
            (Node::Panner(node), "positionZ") => node.position_z(),
            (Node::Panner(node), "orientationX") => node.orientation_x(),
            (Node::Panner(node), "orientationY") => node.orientation_y(),
            (Node::Panner(node), "orientationZ") => node.orientation_z(),
            (Node::StereoPanner(node), "pan") => node.pan(),
            (Node::Worklet(node, _), name) => return node.parameters().get(name).cloned(),
            _ => return None,
        };
        Some(param.clone())
    }
}

fn node_options(options: &Value) -> AudioNodeOptions {
    AudioNodeOptions {
        channel_count: number(options, "channelCount", 2.) as usize,
        channel_count_mode: count_mode(number(options, "channelCountMode", 0.) as u32),
        channel_interpretation: interpretation(number(options, "channelInterpretation", 0.) as u32),
    }
}

fn buffer_of(objects: &HashMap<u32, Object>, options: &Value, key: &str) -> Option<AudioBuffer> {
    let id = number(options, key, 0.) as u32;
    match objects.get(&id) {
        Some(Object::Buffer(buffer)) => Some(buffer.clone()),
        _ => None,
    }
}

fn wave_of(objects: &HashMap<u32, Object>, id: u32) -> Option<PeriodicWave> {
    match objects.get(&id) {
        Some(Object::Wave(wave)) => Some(wave.clone()),
        _ => None,
    }
}

fn build<C: BaseAudioContext>(
    context: &C,
    shared: &Context,
    kind: &str,
    options: &Value,
    objects: &HashMap<u32, Object>,
    id: u32,
    events: &Events,
) -> Result<Object, String> {
    let channels = node_options(options);
    let node = match kind {
        "script" => {
            let inputs = number(options, "numberOfInputChannels", 2.) as usize;
            let exchange = script::Exchange::new(id, Some(Arc::clone(events)), None);
            let node = AudioWorkletNode::new::<script::Script>(
                context,
                AudioWorkletNodeOptions {
                    number_of_inputs: 1,
                    number_of_outputs: 1,
                    output_channel_count: vec![
                        number(options, "numberOfOutputChannels", 2.).max(1.) as usize,
                    ],
                    parameter_data: HashMap::new(),
                    processor_options: script::ScriptOptions {
                        exchange: Arc::clone(&exchange),
                        size: number(options, "bufferSize", 1024.) as usize,
                        offline: matches!(shared, Context::Offline(_)),
                        input_channels: inputs,
                        output_channels: number(options, "numberOfOutputChannels", 2.) as usize,
                    },
                    audio_node_options: AudioNodeOptions {
                        channel_count: inputs.max(1),
                        channel_count_mode: ChannelCountMode::Explicit,
                        channel_interpretation: ChannelInterpretation::Speakers,
                    },
                },
            );
            Node::Worklet(node, exchange)
        }
        "streamSource" => {
            let track = number(options, "track", 0.) as u32;
            let count = stream::track_channels(track)?;
            let (feed, link) = stream::listen(track, count, context.sample_rate())?;
            let node = AudioWorkletNode::new::<stream::TrackSource>(
                context,
                AudioWorkletNodeOptions {
                    number_of_inputs: 0,
                    number_of_outputs: 1,
                    output_channel_count: vec![count],
                    parameter_data: HashMap::new(),
                    processor_options: feed,
                    audio_node_options: channels,
                },
            );
            Node::Track(node, link, track)
        }
        "streamDestination" => {
            let count = channels.channel_count;
            let (source, track, link) = stream::publish(count, context.sample_rate())?;
            let node = AudioWorkletNode::new::<stream::TrackDestination>(
                context,
                AudioWorkletNodeOptions {
                    number_of_inputs: 1,
                    number_of_outputs: 0,
                    output_channel_count: Vec::new(),
                    parameter_data: HashMap::new(),
                    processor_options: source,
                    audio_node_options: channels,
                },
            );
            Node::Track(node, link, track)
        }
        "worklet" => {
            let descriptors = worklet_descriptors(options);
            let names = descriptors
                .iter()
                .map(|descriptor| descriptor.name.clone())
                .collect();
            let exchange = script::Exchange::new(id, None, Some(Arc::clone(events)));
            let data = options
                .get("parameterData")
                .and_then(Value::as_object)
                .map(|data| {
                    data.iter()
                        .filter_map(|(name, value)| Some((name.clone(), value.as_f64()?)))
                        .collect()
                })
                .unwrap_or_default();
            let node_options = AudioWorkletNodeOptions {
                number_of_inputs: number(options, "numberOfInputs", 1.) as usize,
                number_of_outputs: number(options, "numberOfOutputs", 1.) as usize,
                output_channel_count: options
                    .get("outputChannelCount")
                    .and_then(Value::as_array)
                    .map(|counts| {
                        counts
                            .iter()
                            .filter_map(Value::as_u64)
                            .map(|count| count as usize)
                            .collect()
                    })
                    .unwrap_or_default(),
                parameter_data: data,
                processor_options: (
                    Arc::clone(&exchange),
                    names,
                    matches!(shared, Context::Offline(_)),
                ),
                audio_node_options: channels,
            };
            let node = script::with_descriptors(descriptors, || {
                AudioWorkletNode::new::<script::Worklet>(context, node_options)
            });
            Node::Worklet(node, exchange)
        }
        "analyser" => Node::Analyser(AnalyserNode::new(
            context,
            AnalyserOptions {
                fft_size: number(options, "fftSize", 2048.) as usize,
                max_decibels: number(options, "maxDecibels", -30.),
                min_decibels: number(options, "minDecibels", -100.),
                smoothing_time_constant: number(options, "smoothingTimeConstant", 0.8),
                audio_node_options: channels,
            },
        )),
        "bufferSource" => Node::BufferSource(AudioBufferSourceNode::new(
            context,
            AudioBufferSourceOptions {
                buffer: buffer_of(objects, options, "buffer"),
                detune: number(options, "detune", 0.) as f32,
                loop_: options
                    .get("loop")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                loop_start: number(options, "loopStart", 0.),
                loop_end: number(options, "loopEnd", 0.),
                playback_rate: number(options, "playbackRate", 1.) as f32,
            },
        )),
        "biquad" => Node::Biquad(BiquadFilterNode::new(
            context,
            BiquadFilterOptions {
                q: number(options, "Q", 1.) as f32,
                detune: number(options, "detune", 0.) as f32,
                frequency: number(options, "frequency", 350.) as f32,
                gain: number(options, "gain", 0.) as f32,
                type_: biquad_type(number(options, "type", 0.) as u32),
                audio_node_options: channels,
            },
        )),
        "constant" => Node::Constant(ConstantSourceNode::new(
            context,
            ConstantSourceOptions {
                offset: number(options, "offset", 1.) as f32,
            },
        )),
        "convolver" => Node::Convolver(ConvolverNode::new(
            context,
            ConvolverOptions {
                buffer: buffer_of(objects, options, "buffer"),
                disable_normalization: options
                    .get("disableNormalization")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                audio_node_options: channels,
            },
        )),
        "delay" => Node::Delay(DelayNode::new(
            context,
            DelayOptions {
                max_delay_time: number(options, "maxDelayTime", 1.),
                delay_time: number(options, "delayTime", 0.),
                audio_node_options: channels,
            },
        )),
        "destination" => Node::Destination(context.destination()),
        "compressor" => Node::Compressor(DynamicsCompressorNode::new(
            context,
            DynamicsCompressorOptions {
                attack: number(options, "attack", 0.003) as f32,
                knee: number(options, "knee", 30.) as f32,
                ratio: number(options, "ratio", 12.) as f32,
                release: number(options, "release", 0.25) as f32,
                threshold: number(options, "threshold", -24.) as f32,
                audio_node_options: channels,
            },
        )),
        "gain" => Node::Gain(GainNode::new(
            context,
            GainOptions {
                gain: number(options, "gain", 1.) as f32,
                audio_node_options: channels,
            },
        )),
        "iir" => Node::Iir(IIRFilterNode::new(
            context,
            IIRFilterOptions {
                audio_node_options: channels,
                feedforward: doubles(options, "feedforward"),
                feedback: doubles(options, "feedback"),
            },
        )),
        "merger" => Node::Merger(ChannelMergerNode::new(
            context,
            ChannelMergerOptions {
                number_of_inputs: number(options, "numberOfInputs", 6.) as usize,
                audio_node_options: channels,
            },
        )),
        "oscillator" => Node::Oscillator(OscillatorNode::new(
            context,
            OscillatorOptions {
                type_: oscillator_type(number(options, "type", 0.) as u32),
                frequency: number(options, "frequency", 440.) as f32,
                detune: number(options, "detune", 0.) as f32,
                periodic_wave: wave_of(objects, number(options, "periodicWave", 0.) as u32),
                audio_node_options: channels,
            },
        )),
        "panner" => Node::Panner(PannerNode::new(
            context,
            PannerOptions {
                panning_model: panning_model(number(options, "panningModel", 0.) as u32),
                distance_model: distance_model(number(options, "distanceModel", 1.) as u32),
                position_x: number(options, "positionX", 0.) as f32,
                position_y: number(options, "positionY", 0.) as f32,
                position_z: number(options, "positionZ", 0.) as f32,
                orientation_x: number(options, "orientationX", 1.) as f32,
                orientation_y: number(options, "orientationY", 0.) as f32,
                orientation_z: number(options, "orientationZ", 0.) as f32,
                ref_distance: number(options, "refDistance", 1.),
                max_distance: number(options, "maxDistance", 10000.),
                rolloff_factor: number(options, "rolloffFactor", 1.),
                cone_inner_angle: number(options, "coneInnerAngle", 360.),
                cone_outer_angle: number(options, "coneOuterAngle", 360.),
                cone_outer_gain: number(options, "coneOuterGain", 0.),
                audio_node_options: channels,
            },
        )),
        "splitter" => Node::Splitter(ChannelSplitterNode::new(
            context,
            ChannelSplitterOptions {
                number_of_outputs: number(options, "numberOfOutputs", 6.) as usize,
                audio_node_options: channels,
            },
        )),
        "stereoPanner" => Node::StereoPanner(StereoPannerNode::new(
            context,
            StereoPannerOptions {
                pan: number(options, "pan", 0.) as f32,
                audio_node_options: channels,
            },
        )),
        "waveShaper" => Node::WaveShaper(Shaper::new(
            shared.clone(),
            WaveShaperOptions {
                curve: floats(options, "curve"),
                oversample: oversample(number(options, "oversample", 0.) as u32),
                audio_node_options: channels,
            },
        )),
        "wave" => {
            return Ok(Object::Wave(PeriodicWave::new(
                context,
                PeriodicWaveOptions {
                    real: floats(options, "real"),
                    imag: floats(options, "imag"),
                    disable_normalization: options
                        .get("disableNormalization")
                        .and_then(Value::as_bool)
                        .unwrap_or(false),
                },
            )));
        }
        "listener" => {
            let listener = context.listener();
            return Ok(Object::Listener(HashMap::from([
                ("positionX", listener.position_x().clone()),
                ("positionY", listener.position_y().clone()),
                ("positionZ", listener.position_z().clone()),
                ("forwardX", listener.forward_x().clone()),
                ("forwardY", listener.forward_y().clone()),
                ("forwardZ", listener.forward_z().clone()),
                ("upX", listener.up_x().clone()),
                ("upY", listener.up_y().clone()),
                ("upZ", listener.up_z().clone()),
            ])));
        }
        _ => return Err(format!("unknown audio node kind {kind}")),
    };
    if kind == "constant" || kind == "bufferSource" {
        apply_channels(node.node(), options);
    }
    Ok(Object::Node(node))
}

fn worklet_descriptors(options: &Value) -> Vec<web_audio_api::AudioParamDescriptor> {
    let Some(list) = options.get("parameters").and_then(Value::as_array) else {
        return Vec::new();
    };
    list.iter()
        .map(|item| web_audio_api::AudioParamDescriptor {
            name: item
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            automation_rate: if item.get("automationRate").and_then(Value::as_str) == Some("k-rate")
            {
                AutomationRate::K
            } else {
                AutomationRate::A
            },
            default_value: number(item, "defaultValue", 0.) as f32,
            min_value: number(item, "minValue", f64::from(f32::MIN)) as f32,
            max_value: number(item, "maxValue", f64::from(f32::MAX)) as f32,
        })
        .collect()
}

fn apply_channels(node: &dyn AudioNode, options: &Value) {
    if let Some(count) = options.get("channelCount").and_then(Value::as_f64)
        && count as usize != node.channel_count()
    {
        node.set_channel_count(count as usize);
    }
    if let Some(mode) = options.get("channelCountMode").and_then(Value::as_f64) {
        node.set_channel_count_mode(count_mode(mode as u32));
    }
    if let Some(value) = options.get("channelInterpretation").and_then(Value::as_f64) {
        node.set_channel_interpretation(interpretation(value as u32));
    }
}

fn post_ended(node: &Node, id: u32, events: &Events) {
    let events = Arc::clone(events);
    node.on_ended(move || {
        events(Event {
            target: id,
            kind: ENDED,
            a: 0.,
            b: 0.,
        })
    });
}

fn watch_state<C: BaseAudioContext>(context: &C, id: u32, events: &Events) {
    let events = Arc::clone(events);
    let state = context.base().clone();
    context.set_onstatechange(move |_| {
        events(Event {
            target: id,
            kind: STATE,
            a: state_code(state.state()),
            b: 0.,
        });
    });
}

pub fn context(options: &str, events: Events) -> Result<u32, String> {
    guard(|| {
        let options: Value = serde_json::from_str(options).map_err(|error| error.to_string())?;
        let latency = match options.get("latencyHint") {
            Some(Value::Number(seconds)) => {
                AudioContextLatencyCategory::Custom(seconds.as_f64().unwrap_or(0.01).max(0.001))
            }
            Some(Value::String(hint)) if hint == "balanced" => {
                AudioContextLatencyCategory::Balanced
            }
            Some(Value::String(hint)) if hint == "playback" => {
                AudioContextLatencyCategory::Playback
            }
            _ => AudioContextLatencyCategory::Interactive,
        };
        let context = AudioContext::try_new(AudioContextOptions {
            latency_hint: latency,
            sample_rate: options
                .get("sampleRate")
                .and_then(Value::as_f64)
                .map(|rate| rate as f32),
            sink_id: if cfg!(feature = "device") {
                String::new()
            } else {
                "none".to_owned()
            },
            ..AudioContextOptions::default()
        })
        .map_err(|error| error.to_string())?;
        let is_suspended = options.get("suspended").and_then(Value::as_bool) == Some(true);
        if is_suspended {
            context.suspend_sync();
        }
        let mut registry = registry();
        let id = registry.next + 1;
        if is_suspended {
            registry.suspended.insert(id);
        }
        watch_state(&context, id, &events);
        Ok(registry.insert(Object::Context(Context::Online(Arc::new(context)), events)))
    })
}

pub fn offline(
    channels: u32,
    length: u32,
    sample_rate: f32,
    events: Events,
) -> Result<u32, String> {
    guard(|| {
        let context = OfflineAudioContext::new(channels as usize, length as usize, sample_rate);
        let mut objects = registry();
        let id = objects.next + 1;
        watch_state(&context, id, &events);
        let complete = Arc::clone(&events);
        context.set_oncomplete(move |event| {
            let buffer = registry().insert_from(id, Object::Buffer(event.rendered_buffer));
            complete(Event {
                target: id,
                kind: COMPLETE,
                a: f64::from(buffer),
                b: 0.,
            });
        });
        Ok(objects.insert(Object::Context(Context::Offline(Arc::new(context)), events)))
    })
}

pub fn create(context: u32, kind: &str, options: &str) -> Result<u32, String> {
    guard(|| {
        let options: Value = serde_json::from_str(options).map_err(|error| error.to_string())?;
        let mut registry = registry();
        if kind == "buffer" {
            let buffer = AudioBuffer::new(AudioBufferOptions {
                number_of_channels: number(&options, "numberOfChannels", 1.) as usize,
                length: number(&options, "length", 1.) as usize,
                sample_rate: number(&options, "sampleRate", 44100.) as f32,
            });
            return Ok(registry.insert_from(context, Object::Buffer(buffer)));
        }
        let Some(Object::Context(found, events)) = registry.objects.get(&context) else {
            return Err(missing(context));
        };
        let events = Arc::clone(events);
        let id = registry.next + 1;
        let object = match found {
            Context::Online(online) => build(
                online.as_ref(),
                found,
                kind,
                &options,
                &registry.objects,
                id,
                &events,
            ),
            Context::Offline(offline) => build(
                offline.as_ref(),
                found,
                kind,
                &options,
                &registry.objects,
                id,
                &events,
            ),
        }?;
        let object = match object {
            Object::Node(node) => {
                post_ended(&node, id, &events);
                Object::Node(node)
            }
            other => other,
        };
        Ok(registry.insert_from(context, object))
    })
}

fn noop_waker() -> Waker {
    Waker::noop().clone()
}

fn spawn_registered<F>(future: F, done: impl FnOnce() + Send + 'static)
where
    F: Future<Output = ()> + Send + 'static,
{
    let mut future: Pin<Box<F>> = Box::pin(future);
    let waker = noop_waker();
    if let Poll::Ready(()) = future.as_mut().poll(&mut TaskContext::from_waker(&waker)) {
        done();
        return;
    }
    std::thread::spawn(move || {
        block_on(future);
        done();
    });
}

fn context_call(
    context: &Context,
    events: &Events,
    id: u32,
    method: &str,
    args: &[f64],
) -> Result<f64, String> {
    let request = arg(args, 0);
    let finish = {
        let events = Arc::clone(events);
        move || {
            events(Event {
                target: id,
                kind: DONE,
                a: request,
                b: 0.,
            })
        }
    };
    match (context, method) {
        (Context::Online(context), "currentTime") => Ok(context.current_time()),
        (Context::Offline(context), "currentTime") => Ok(context.current_time()),
        (Context::Online(context), "sampleRate") => Ok(f64::from(context.sample_rate())),
        (Context::Offline(context), "sampleRate") => Ok(f64::from(context.sample_rate())),
        (Context::Online(context), "state") => Ok(state_code(context.state())),
        (Context::Offline(context), "state") => Ok(state_code(context.state())),
        (Context::Online(context), "baseLatency") => Ok(context.base_latency()),
        (Context::Online(context), "outputLatency") => Ok(context.output_latency()),
        (Context::Online(context), "stats") => {
            let stats = context.playback_stats();
            Ok(match whole(args, 0) {
                0 => stats.underrun_duration(),
                1 => stats.underrun_events() as f64,
                2 => stats.total_duration(),
                3 => stats.average_latency(),
                4 => stats.minimum_latency(),
                5 => stats.maximum_latency(),
                _ => {
                    stats.reset_latency();
                    0.
                }
            })
        }
        (Context::Online(context), "maxChannelCount") => {
            Ok(context.destination().max_channel_count() as f64)
        }
        (Context::Offline(context), "maxChannelCount") => {
            Ok(context.destination().max_channel_count() as f64)
        }
        (Context::Online(context), "resume" | "suspend" | "close" | "setSinkId") => {
            let context = Arc::clone(context);
            let method = method.to_owned();
            let sink = if arg(args, 1) == 0. && cfg!(feature = "device") {
                ""
            } else {
                "none"
            };
            std::thread::spawn(move || {
                match method.as_str() {
                    "resume" => {
                        let mut registry = registry();
                        if registry.suspended.remove(&id) {
                            context.resume_sync();
                        } else {
                            drop(registry);
                            await_start(&context);
                        }
                    }
                    "suspend" => {
                        registry().suspended.insert(id);
                        context.suspend_sync();
                    }
                    "setSinkId" => {
                        let _ = context.set_sink_id_sync(sink.to_owned());
                    }
                    _ => context.close_sync(),
                }
                finish();
            });
            Ok(0.)
        }
        (Context::Offline(context), "startRendering") => {
            let context = Arc::clone(context);
            std::thread::spawn(move || {
                block_on(context.start_rendering());
            });
            Ok(0.)
        }
        (Context::Offline(context), "suspend") => {
            let context = Arc::clone(context);
            let time = arg(args, 1);
            spawn_registered(async move { context.suspend(time).await }, finish);
            Ok(0.)
        }
        (Context::Offline(context), "resume") => {
            let context = Arc::clone(context);
            spawn_registered(async move { context.resume().await }, finish);
            Ok(0.)
        }
        _ => Err(format!("unknown audio context method {method}")),
    }
}

fn await_start(context: &AudioContext) {
    let deadline = Instant::now() + Duration::from_secs(2);
    while context.state() == AudioContextState::Suspended && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(1));
    }
}

fn param_call(param: &AudioParam, method: &str, args: &[f64]) -> Result<f64, String> {
    let value = arg(args, 0) as f32;
    let time = arg(args, 1);
    match method {
        "value" => return Ok(f64::from(param.value())),
        "defaultValue" => return Ok(f64::from(param.default_value())),
        "minValue" => return Ok(f64::from(param.min_value())),
        "maxValue" => return Ok(f64::from(param.max_value())),
        "setValue" => {
            param.set_value(value);
        }
        "setValueAtTime" => {
            param.set_value_at_time(value, time);
        }
        "linearRampToValueAtTime" => {
            param.linear_ramp_to_value_at_time(value, time);
        }
        "exponentialRampToValueAtTime" => {
            param.exponential_ramp_to_value_at_time(value, time);
        }
        "setTargetAtTime" => {
            param.set_target_at_time(value, time, arg(args, 2));
        }
        "cancelScheduledValues" => {
            param.cancel_scheduled_values(arg(args, 0));
        }
        "cancelAndHoldAtTime" => {
            param.cancel_and_hold_at_time(arg(args, 0));
        }
        "setAutomationRate" => {
            param.set_automation_rate(if value == 1. {
                AutomationRate::K
            } else {
                AutomationRate::A
            });
        }
        _ => return Err(format!("unknown audio param method {method}")),
    }
    Ok(0.)
}

fn target_node(objects: &HashMap<u32, Object>, id: u32) -> Result<&dyn AudioNode, String> {
    match objects.get(&id) {
        Some(Object::Node(node)) => Ok(node.sink()),
        Some(Object::Param(param)) => Ok(param),
        _ => Err(missing(id)),
    }
}

fn node_call(
    objects: &mut HashMap<u32, Object>,
    id: u32,
    method: &str,
    args: &[f64],
) -> Result<f64, String> {
    let output = whole(args, 1) as usize;
    match method {
        "track" => {
            return match objects.get(&id) {
                Some(Object::Node(Node::Track(_, _, track))) => Ok(f64::from(*track)),
                _ => Err(missing(id)),
            };
        }
        "connect" => {
            let source = match objects.get(&id) {
                Some(Object::Node(node)) => node.source(),
                _ => return Err(missing(id)),
            };
            let target = target_node(objects, whole(args, 0))?;
            source.connect_from_output_to_input(target, output, whole(args, 2) as usize);
            return Ok(0.);
        }
        "disconnect" => {
            let source = match objects.get(&id) {
                Some(Object::Node(node)) => node.source(),
                _ => return Err(missing(id)),
            };
            match args.len() {
                0 => source.disconnect(),
                1 => source.disconnect_output(whole(args, 0) as usize),
                _ => {
                    let target = target_node(objects, whole(args, 1))?;
                    match args.len() {
                        2 => source.disconnect_dest(target),
                        3 => source.disconnect_dest_from_output(target, whole(args, 2) as usize),
                        _ => source.disconnect_dest_from_output_to_input(
                            target,
                            whole(args, 2) as usize,
                            whole(args, 3) as usize,
                        ),
                    }
                }
            }
            return Ok(0.);
        }
        _ => {}
    }
    let buffer = |objects: &HashMap<u32, Object>| match objects.get(&whole(args, 0)) {
        Some(Object::Buffer(buffer)) => Some(buffer.clone()),
        _ => None,
    };
    let found_buffer = buffer(objects);
    let wave = wave_of(objects, whole(args, 0));
    let Some(Object::Node(node)) = objects.get_mut(&id) else {
        return Err(missing(id));
    };
    let value = arg(args, 0);
    match method {
        "channelCount" => return Ok(node.node().channel_count() as f64),
        "numberOfInputs" => return Ok(node.node().number_of_inputs() as f64),
        "numberOfOutputs" => return Ok(node.node().number_of_outputs() as f64),
        "setChannelCount" => node.node().set_channel_count(value as usize),
        "setChannelCountMode" => node.node().set_channel_count_mode(count_mode(value as u32)),
        "setChannelInterpretation" => node
            .node()
            .set_channel_interpretation(interpretation(value as u32)),
        "start" => {
            if let Node::BufferSource(source) = node {
                let offset = match source
                    .buffer()
                    .map(|buffer| f64::from(buffer.sample_rate()))
                {
                    Some(rate) => (arg(args, 1) * rate).round() / rate,
                    None => arg(args, 1),
                };
                match args.len() {
                    0 | 1 => source.start_at(value),
                    2 => source.start_at_with_offset(value, offset),
                    _ => source.start_at_with_offset_and_duration(value, offset, arg(args, 2)),
                }
            } else {
                node.start_at(value);
            }
        }
        "stop" => node.stop_at(value),
        _ => match (node, method) {
            (Node::BufferSource(source), "setBuffer") => match found_buffer {
                Some(buffer) => source.set_buffer(buffer),
                None => source.clear_buffer(),
            },
            (Node::BufferSource(source), "setLoop") => source.set_loop(value != 0.),
            (Node::BufferSource(source), "setLoopStart") => source.set_loop_start(value),
            (Node::BufferSource(source), "setLoopEnd") => source.set_loop_end(value),
            (Node::Convolver(convolver), "setBuffer") => match found_buffer {
                Some(buffer) => convolver.set_buffer(buffer),
                None => convolver.clear_buffer(),
            },
            (Node::Convolver(convolver), "setNormalize") => convolver.set_normalize(value != 0.),
            (Node::Oscillator(oscillator), "setType") => {
                oscillator.set_type(oscillator_type(value as u32))
            }
            (Node::Oscillator(oscillator), "setPeriodicWave") => {
                if let Some(wave) = wave {
                    oscillator.set_periodic_wave(wave);
                }
            }
            (Node::Biquad(biquad), "setType") => biquad.set_type(biquad_type(value as u32)),
            (Node::Analyser(analyser), "setFftSize") => analyser.set_fft_size(value as usize),
            (Node::Analyser(analyser), "setMinDecibels") => analyser.set_min_decibels(value),
            (Node::Analyser(analyser), "setMaxDecibels") => analyser.set_max_decibels(value),
            (Node::Analyser(analyser), "setSmoothingTimeConstant") => {
                analyser.set_smoothing_time_constant(value)
            }
            (Node::Compressor(compressor), "reduction") => {
                return Ok(f64::from(compressor.reduction()));
            }
            (Node::WaveShaper(shaper), "setOversample") => {
                shaper.shaper.set_oversample(oversample(value as u32))
            }
            (Node::Panner(panner), "setPanningModel") => {
                panner.set_panning_model(panning_model(value as u32))
            }
            (Node::Panner(panner), "setDistanceModel") => {
                panner.set_distance_model(distance_model(value as u32))
            }
            (Node::Panner(panner), "setRefDistance") => panner.set_ref_distance(value),
            (Node::Panner(panner), "setMaxDistance") => panner.set_max_distance(value),
            (Node::Panner(panner), "setRolloffFactor") => panner.set_rolloff_factor(value),
            (Node::Panner(panner), "setConeInnerAngle") => panner.set_cone_inner_angle(value),
            (Node::Panner(panner), "setConeOuterAngle") => panner.set_cone_outer_angle(value),
            (Node::Panner(panner), "setConeOuterGain") => panner.set_cone_outer_gain(value),
            (_, method) => return Err(format!("unknown audio node method {method}")),
        },
    }
    Ok(0.)
}

pub fn call(id: u32, method: &str, args: &[f64]) -> Result<f64, String> {
    guard(|| {
        let mut registry = registry();
        if let Some(name) = method.strip_prefix("param:") {
            let param = match registry.objects.get(&id) {
                Some(Object::Node(node)) => node.param(name),
                Some(Object::Listener(params)) => params.get(name).cloned(),
                _ => None,
            }
            .ok_or_else(|| format!("no audio param {name}"))?;
            return Ok(f64::from(registry.insert_from(id, Object::Param(param))));
        }
        let Registry { objects, .. } = &mut *registry;
        match objects.get(&id) {
            Some(Object::Context(context, events)) => {
                context_call(context, events, id, method, args)
            }
            Some(Object::Param(param)) => param_call(param, method, args),
            Some(Object::Buffer(buffer)) => match method {
                "length" => Ok(buffer.length() as f64),
                "numberOfChannels" => Ok(buffer.number_of_channels() as f64),
                "sampleRate" => Ok(f64::from(buffer.sample_rate())),
                _ => Err(format!("unknown audio buffer method {method}")),
            },
            Some(Object::Node(_)) => node_call(objects, id, method, args),
            _ => Err(missing(id)),
        }
    })
}

pub fn write(id: u32, method: &str, args: &[f64], data: &[f32]) -> Result<(), String> {
    if method == "block" {
        return write_block(id, arg(args, 0) != 0., arg(args, 1) != 0., data);
    }
    guard(|| {
        let mut registry = registry();
        match (registry.objects.get_mut(&id), method) {
            (Some(Object::Buffer(buffer)), "channel") => {
                buffer.copy_to_channel_with_offset(
                    data,
                    whole(args, 0) as usize,
                    whole(args, 1) as usize,
                );
            }
            (Some(Object::Param(param)), "setValueCurveAtTime") => {
                param.set_value_curve_at_time(data, arg(args, 0), arg(args, 1));
            }
            (Some(Object::Node(Node::WaveShaper(shaper))), "curve") => {
                shaper.set_curve((!data.is_empty()).then(|| data.to_vec()));
            }
            _ => return Err(format!("unknown audio write {method}")),
        }
        Ok(())
    })
}

pub fn read_floats(id: u32, method: &str, args: &[f64], out: &mut [f32]) -> Result<(), String> {
    if method == "shape" || method == "block" {
        return read_block(id, method, out);
    }
    guard(|| {
        let mut registry = registry();
        match (registry.objects.get_mut(&id), method) {
            (Some(Object::Buffer(buffer)), "channel") => {
                buffer.copy_from_channel_with_offset(
                    out,
                    whole(args, 0) as usize,
                    whole(args, 1) as usize,
                );
            }
            (Some(Object::Node(Node::Analyser(analyser))), "frequency") => {
                analyser.get_float_frequency_data(out)
            }
            (Some(Object::Node(Node::Analyser(analyser))), "time") => {
                analyser.get_float_time_domain_data(out)
            }
            (Some(Object::Node(Node::Biquad(biquad))), "frequencyResponse") => {
                let count = out.len() / 3;
                let (frequencies, rest) = out.split_at_mut(count);
                let (magnitude, phase) = rest.split_at_mut(count);
                biquad.get_frequency_response(frequencies, magnitude, phase);
            }
            (Some(Object::Node(Node::Iir(iir))), "frequencyResponse") => {
                let count = out.len() / 3;
                let (frequencies, rest) = out.split_at_mut(count);
                let (magnitude, phase) = rest.split_at_mut(count);
                iir.get_frequency_response(frequencies, magnitude, phase);
            }
            _ => return Err(format!("unknown audio read {method}")),
        }
        Ok(())
    })
}

pub fn read_bytes(id: u32, method: &str, out: &mut [u8]) -> Result<(), String> {
    guard(|| {
        let mut registry = registry();
        match (registry.objects.get_mut(&id), method) {
            (Some(Object::Node(Node::Analyser(analyser))), "frequency") => {
                analyser.get_byte_frequency_data(out)
            }
            (Some(Object::Node(Node::Analyser(analyser))), "time") => {
                analyser.get_byte_time_domain_data(out)
            }
            _ => return Err(format!("unknown audio read {method}")),
        }
        Ok(())
    })
}

pub fn decode(context: u32, request: u32, bytes: Vec<u8>) -> Result<(), String> {
    guard(|| {
        let objects = registry();
        let Some(Object::Context(found, events)) = objects.objects.get(&context) else {
            return Err(missing(context));
        };
        let events = Arc::clone(events);
        let rate = match found {
            Context::Online(online) => online.sample_rate(),
            Context::Offline(offline) => offline.sample_rate(),
        };
        drop(objects);
        std::thread::spawn(move || {
            let decoded = catch_unwind(AssertUnwindSafe(|| {
                let scratch = OfflineAudioContext::new(1, 1, rate);
                scratch.decode_audio_data_sync(Cursor::new(bytes)).ok()
            }))
            .ok()
            .flatten();
            let event = match decoded {
                Some(buffer) => {
                    let id = registry().insert_from(context, Object::Buffer(buffer));
                    Event {
                        target: context,
                        kind: DECODED,
                        a: f64::from(request),
                        b: f64::from(id),
                    }
                }
                None => Event {
                    target: context,
                    kind: FAILED,
                    a: f64::from(request),
                    b: 0.,
                },
            };
            events(event);
        });
        Ok(())
    })
}

pub fn decode_pcm(bytes: Vec<u8>, rate: f32) -> Option<(u32, Vec<i16>)> {
    catch_unwind(AssertUnwindSafe(|| {
        let scratch = OfflineAudioContext::new(1, 1, rate);
        let buffer = scratch.decode_audio_data_sync(Cursor::new(bytes)).ok()?;
        let channels: Vec<&[f32]> = (0..buffer.number_of_channels())
            .map(|channel| buffer.get_channel_data(channel))
            .collect();
        let mut samples = Vec::with_capacity(buffer.length() * channels.len());
        for frame in 0..buffer.length() {
            for channel in &channels {
                samples.push((channel[frame].clamp(-1., 1.) * 32767.) as i16);
            }
        }
        Some((channels.len() as u32, samples))
    }))
    .ok()
    .flatten()
}

fn dispose(removed: Vec<Object>) {
    for object in &removed {
        match object {
            Object::Node(Node::Worklet(_, exchange)) => exchange.close(),
            Object::Context(Context::Online(context), _) => context.close_sync(),
            _ => {}
        }
    }
}

pub fn release(id: u32) {
    let removed = {
        let mut registry = registry();
        registry.owners.remove(&id);
        registry.objects.remove(&id)
    };
    if let Some(Object::Node(Node::Worklet(_, exchange))) = &removed {
        exchange.close();
    }
    drop(removed);
}

pub fn adopt(id: u32, owner: u32) {
    let mut registry = registry();
    if registry.objects.contains_key(&id) {
        registry.owners.insert(id, owner);
    }
}

pub fn release_owner(owner: u32) {
    let removed = {
        let mut registry = registry();
        let owned: Vec<u32> = registry
            .owners
            .iter()
            .filter(|(_, found)| **found == owner)
            .map(|(id, _)| *id)
            .collect();
        let mut removed = Vec::new();
        for id in owned {
            registry.owners.remove(&id);
            registry.suspended.remove(&id);
            if let Some(object) = registry.objects.remove(&id) {
                removed.push(object);
            }
        }
        removed
    };
    let _ = catch_unwind(AssertUnwindSafe(|| dispose(removed)));
}

pub fn live() -> u32 {
    registry().objects.len() as u32
}

fn exchange_of(id: u32) -> Result<Arc<script::Exchange>, String> {
    match registry().objects.get(&id) {
        Some(Object::Node(Node::Worklet(_, exchange))) => Ok(Arc::clone(exchange)),
        _ => Err(missing(id)),
    }
}

pub fn attach(id: u32, events: Option<Events>) -> Result<(), String> {
    guard(|| {
        exchange_of(id)?.attach(events);
        Ok(())
    })
}

fn block_shape(block: &script::Block) -> Vec<f32> {
    let mut shape = vec![block.inputs.len() as f32];
    shape.extend(block.inputs.iter().map(|input| input.len() as f32));
    shape.push(block.outputs.len() as f32);
    shape.extend(block.outputs.iter().map(|output| output.len() as f32));
    shape.push(block.params.len() as f32);
    shape.extend(block.params.iter().map(|param| param.len() as f32));
    shape.push(
        block
            .inputs
            .iter()
            .flatten()
            .map(Vec::len)
            .max()
            .unwrap_or(0) as f32,
    );
    shape.push(
        block
            .outputs
            .iter()
            .flatten()
            .map(Vec::len)
            .max()
            .unwrap_or(0) as f32,
    );
    shape
}

pub fn read_block(id: u32, method: &str, out: &mut [f32]) -> Result<(), String> {
    guard(|| {
        let exchange = exchange_of(id)?;
        let block = exchange.lock();
        let values: Vec<f32> = match method {
            "shape" => block_shape(&block),
            _ => block
                .inputs
                .iter()
                .flatten()
                .chain(&block.params)
                .flatten()
                .copied()
                .collect(),
        };
        let length = out.len().min(values.len());
        out[..length].copy_from_slice(&values[..length]);
        Ok(())
    })
}

pub fn write_block(id: u32, keep: bool, failed: bool, data: &[f32]) -> Result<(), String> {
    guard(|| {
        let exchange = exchange_of(id)?;
        let mut block = exchange.lock();
        let mut offset = 0;
        for channel in block.outputs.iter_mut().flatten() {
            let length = channel.len().min(data.len().saturating_sub(offset));
            channel[..length].copy_from_slice(&data[offset..offset + length]);
            offset += channel.len();
        }
        block.failed = failed;
        drop(block);
        exchange.finish(keep);
        Ok(())
    })
}
