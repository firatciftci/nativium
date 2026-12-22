pub mod compositor;
pub mod easing;
pub mod rpc;
pub mod timing;
pub mod transform;
pub mod value;

use rustc_hash::FxHashMap as HashMap;

use crate::motion::{self, Keyframes};
use crate::style::{self, ComputedStyle, Display};
use crate::timeline::{self, Edge, Progress, Source};
use crate::tree::NodeId;
use crate::values::Units;
use easing::Easing;
use timing::{Composite, Direction, Fill, Phase, Timing};
use value::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pending {
    None,
    Play,
    Pause,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlayState {
    Idle,
    Running,
    Paused,
    Finished,
}

impl PlayState {
    pub fn css(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Finished => "finished",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Frame {
    pub offset: Option<f64>,
    pub easing: Easing,
    pub easing_css: String,
    pub composite: String,
    pub values: Vec<(String, String)>,
}

#[derive(Debug, Clone)]
struct Stop {
    offset: f64,
    value: Option<Value>,
    easing: Easing,
    composite: Composite,
}

#[derive(Debug, Clone)]
struct Track {
    name: String,
    stops: Vec<Stop>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Scroll {
    pub source: Source,
    pub start: Edge,
    pub end: Edge,
    pub progress: Option<Progress>,
    pub specified: Option<(Timing, bool)>,
    pub detached: bool,
    pub instant: bool,
}

pub fn progress_timing(specified: &Timing, is_auto: bool) -> Timing {
    if is_auto {
        let iterations = if specified.iterations.is_finite() && specified.iterations > 0.0 {
            specified.iterations
        } else {
            1.0
        };
        return Timing {
            delay: 0.0,
            end_delay: 0.0,
            duration: 100.0 / iterations,
            ..specified.clone()
        };
    }
    let total = specified.delay + specified.duration * specified.iterations + specified.end_delay;
    let scale = if total.is_finite() && total > 0.0 {
        100.0 / total
    } else {
        0.0
    };
    Timing {
        delay: specified.delay * scale,
        end_delay: specified.end_delay * scale,
        duration: specified.duration * scale,
        ..specified.clone()
    }
}

#[derive(Debug, Clone)]
pub struct Transition {
    pub property: String,
    pub from: Value,
    pub to: Value,
    pub reversing_from: Value,
    pub shortening: f64,
    pub easing: Easing,
}

#[derive(Debug, Clone)]
pub enum Kind {
    Script,
    Smil,
    Css {
        name: String,
        index: usize,
        easing: Easing,
    },
    Transition(Box<Transition>),
}

#[derive(Debug, Clone)]
pub struct Animation {
    pub id: u32,
    pub kind: Kind,
    pub target: Option<NodeId>,
    pub timing: Timing,
    pub frames: Vec<Frame>,
    pub composite: Composite,
    pub scroll: Option<Scroll>,
    tracks: Vec<Track>,
    resolved: bool,
    revision: u32,
    pub start_time: Option<f64>,
    pub hold_time: Option<f64>,
    pub rate: f64,
    pub pending_rate: Option<f64>,
    pub pending: Pending,
    previous_time: Option<f64>,
    notified: bool,
    pub sequence: u64,
    last_phase: Option<Phase>,
    last_iteration: Option<f64>,
    css_paused: bool,
    overridden: bool,
    pub removed: bool,
    pub persisted: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Event {
    pub id: u32,
    pub kind: &'static str,
    pub target: Option<NodeId>,
    pub name: String,
    pub elapsed: f64,
    pub current_time: Option<f64>,
    pub timeline_time: f64,
    time: f64,
    order: (u8, u64),
}

#[derive(Debug, Clone)]
struct Base {
    style: ComputedStyle,
    important: Vec<String>,
    units: Units,
}

#[derive(Default)]
pub struct Tick {
    pub changed: Vec<NodeId>,
    pub moved: Vec<NodeId>,
    pub active: bool,
    pub events: bool,
}

#[derive(Default)]
pub struct Engine {
    pub now: f64,
    frozen: Option<f64>,
    offset: f64,
    animations: Vec<Animation>,
    next_id: u32,
    next_sequence: u64,
    events: Vec<Event>,
    bases: HashMap<NodeId, Base>,
    touched: Vec<NodeId>,
    pub reduced: bool,
    pub quiet: bool,
    registry: HashMap<String, String>,
}

fn seconds(text: &str) -> f64 {
    text.strip_suffix("ms")
        .and_then(|ms| ms.parse::<f64>().ok())
        .or_else(|| {
            text.strip_suffix('s')
                .and_then(|s| s.parse::<f64>().ok())
                .map(|s| s * 1000.0)
        })
        .unwrap_or(0.0)
}

fn column<'a>(motion: &'a motion::Motion, name: &str, index: usize) -> &'a str {
    let list = &motion.0[motion::index(name).expect("motion longhand")];
    list.get(index % list.len().max(1))
        .map_or("", String::as_str)
}

fn transition_properties(list: &[String]) -> Vec<(String, usize)> {
    let mut out: Vec<(String, usize)> = Vec::new();
    let mut slots: rustc_hash::FxHashMap<String, usize> = rustc_hash::FxHashMap::default();
    for (index, name) in list.iter().enumerate() {
        let names: Vec<String> = match name.as_str() {
            "none" => continue,
            "all" => value::ANIMATABLE.iter().map(|&n| n.to_owned()).collect(),
            other => {
                let longhands = style::expand(other, "initial");
                if longhands.is_empty() {
                    vec![other.to_owned()]
                } else {
                    longhands.into_iter().map(|(n, _)| n).collect()
                }
            }
        };
        for name in names {
            match slots.get(&name) {
                Some(&slot) => out[slot].1 = index,
                None => {
                    slots.insert(name.clone(), out.len());
                    out.push((name, index));
                }
            }
        }
    }
    out
}

fn sample_track(
    name: &str,
    stops: &[Stop],
    p: f64,
    underlying: &dyn Fn() -> Option<Value>,
) -> Option<Value> {
    let value = |stop: &Stop| match (&stop.value, stop.composite) {
        (None, _) => underlying(),
        (Some(value), Composite::Replace) => Some(value.clone()),
        (Some(value), composite) => Some(underlying().map_or_else(
            || value.clone(),
            |under| value::composite(&under, value, composite == Composite::Accumulate),
        )),
    };
    let first = stops.first()?;
    if stops.len() == 1 {
        return value(first);
    }
    let zeros = stops.iter().filter(|s| s.offset == 0.0).count();
    let ones = stops.iter().filter(|s| s.offset == 1.0).count();
    if p < 0.0 && zeros > 1 {
        return value(first);
    }
    if p >= 1.0 && ones > 1 {
        return value(stops.iter().rev().find(|s| s.offset == 1.0)?);
    }
    let start = if p < 0.0 {
        0
    } else if p >= 1.0 {
        stops.len() - 2
    } else {
        stops
            .iter()
            .rposition(|s| s.offset <= p && s.offset < 1.0)
            .unwrap_or(0)
            .min(stops.len() - 2)
    };
    let (a, b) = (&stops[start], &stops[start + 1]);
    if b.offset == a.offset {
        return value(if p < a.offset { a } else { b });
    }
    let local = a
        .easing
        .apply((p - a.offset) / (b.offset - a.offset), false);
    let (from, to) = (value(a)?, value(b)?);
    Some(value::blend(name, &from, &to, local))
}

fn spaced(frames: &[Frame]) -> Vec<f64> {
    let count = frames.len();
    let mut offsets: Vec<Option<f64>> = frames.iter().map(|frame| frame.offset).collect();
    if count > 1 && offsets[0].is_none() {
        offsets[0] = Some(0.0);
    }
    if let Some(last) = offsets.last_mut()
        && last.is_none()
    {
        *last = Some(1.0);
    }
    let mut out = vec![0.0; count];
    let mut i = 0;
    while i < count {
        match offsets[i] {
            Some(offset) => {
                out[i] = offset;
                i += 1;
            }
            None => {
                let start = i - 1;
                let end = (i..count)
                    .find(|&j| offsets[j].is_some())
                    .unwrap_or(count - 1);
                let (a, b) = (out[start], offsets[end].unwrap_or(1.0));
                for (j, slot) in out.iter_mut().enumerate().take(end).skip(i) {
                    *slot = a + (b - a) * (j - start) as f64 / (end - start) as f64;
                }
                i = end;
            }
        }
    }
    out
}

impl Animation {
    fn new(
        id: u32,
        kind: Kind,
        target: Option<NodeId>,
        timing: Timing,
        frames: Vec<Frame>,
        sequence: u64,
    ) -> Self {
        Self {
            id,
            kind,
            target,
            timing,
            frames,
            composite: Composite::Replace,
            scroll: None,
            tracks: Vec::new(),
            resolved: false,
            revision: 0,
            start_time: None,
            hold_time: None,
            rate: 1.0,
            pending_rate: None,
            pending: Pending::None,
            previous_time: None,
            notified: false,
            sequence,
            last_phase: None,
            last_iteration: None,
            css_paused: false,
            overridden: false,
            removed: false,
            persisted: false,
        }
    }

    pub fn effective_rate(&self) -> f64 {
        self.pending_rate.unwrap_or(self.rate)
    }

    pub fn current_time(&self, now: f64) -> Option<f64> {
        if let Some(scroll) = &self.scroll
            && scroll.progress.is_none()
        {
            if scroll.detached {
                return Some(if scroll.instant { self.end() } else { 0.0 });
            }
            if self.pending == Pending::Play {
                return None;
            }
        }
        self.hold_time.or_else(|| self.unheld_time(now))
    }

    fn unheld_time(&self, now: f64) -> Option<f64> {
        if let Some(scroll) = &self.scroll {
            return self
                .start_time
                .and(scroll.progress.map(Progress::local))
                .map(|time| if self.rate < 0.0 { 100.0 - time } else { time });
        }
        self.start_time.map(|start| (now - start) * self.rate)
    }

    pub fn end(&self) -> f64 {
        self.timing.end_time()
    }

    pub fn play_state(&self, now: f64) -> PlayState {
        let current = self.current_time(now);
        if current.is_none() && self.start_time.is_none() && self.pending == Pending::None {
            return PlayState::Idle;
        }
        if self.pending == Pending::Pause
            || (self.start_time.is_none() && self.pending != Pending::Play)
        {
            return PlayState::Paused;
        }
        if let Some(time) = current {
            let rate = self.effective_rate();
            if (rate > 0.0 && time >= self.end()) || (rate < 0.0 && time <= 0.0) {
                return PlayState::Finished;
            }
        }
        PlayState::Running
    }

    pub fn sample(&self, now: f64) -> Option<timing::Sample> {
        self.timing.sample(self.current_time(now), self.rate < 0.0)
    }

    fn transition(&self) -> Option<&Transition> {
        match &self.kind {
            Kind::Transition(transition) => Some(transition),
            _ => None,
        }
    }

    pub fn name(&self) -> &str {
        match &self.kind {
            Kind::Script | Kind::Smil => "",
            Kind::Css { name, .. } => name,
            Kind::Transition(transition) => &transition.property,
        }
    }

    fn resolve(
        &mut self,
        base: &ComputedStyle,
        parent: &ComputedStyle,
        units: &Units,
        registry: &HashMap<String, String>,
    ) {
        self.resolved = true;
        self.revision = self.revision.wrapping_add(1);
        if let Some(transition) = self.transition() {
            self.tracks = vec![Track {
                name: transition.property.clone(),
                stops: vec![
                    Stop {
                        offset: 0.0,
                        value: Some(transition.from.clone()),
                        easing: transition.easing.clone(),
                        composite: Composite::Replace,
                    },
                    Stop {
                        offset: 1.0,
                        value: Some(transition.to.clone()),
                        easing: Easing::Linear,
                        composite: Composite::Replace,
                    },
                ],
            }];
            return;
        }
        let is_css = matches!(self.kind, Kind::Css { .. });
        let offsets = spaced(&self.frames);
        let mut scratch = base.clone();
        let mut tracks: Vec<Track> = Vec::new();
        for (frame, offset) in self.frames.iter().zip(offsets) {
            for (name, raw) in &frame.values {
                let Some(raw) = style::substitute(raw, &base.vars, 0) else {
                    continue;
                };
                for (longhand, text) in style::valid_longhands(name, raw.trim()) {
                    if motion::index(&longhand).is_some() {
                        continue;
                    }
                    let parsed = if longhand.starts_with("--") {
                        let syntax = registry.get(&longhand).map(String::as_str);
                        syntax
                            .map_or_else(
                                || Some(text.trim().to_owned()),
                                |syntax| style::registered_value(syntax, &text, units, base.color),
                            )
                            .map(|text| Value::Custom(text, value::Custom::of(syntax)))
                    } else {
                        value::parse(&mut scratch, &longhand, &text, parent, units)
                    };
                    let Some(parsed) = parsed else {
                        continue;
                    };
                    let stop = Stop {
                        offset,
                        value: Some(parsed),
                        easing: frame.easing.clone(),
                        composite: Composite::parse(&frame.composite).unwrap_or(self.composite),
                    };
                    match tracks.iter_mut().find(|track| track.name == longhand) {
                        Some(track) => match track.stops.last_mut() {
                            Some(last) if is_css && last.offset == offset => *last = stop,
                            _ => track.stops.push(stop),
                        },
                        None => tracks.push(Track {
                            name: longhand,
                            stops: vec![stop],
                        }),
                    }
                }
            }
        }
        let implicit = match &self.kind {
            Kind::Css { easing, .. } => easing.clone(),
            _ => Easing::Linear,
        };
        for track in &mut tracks {
            if track.stops.first().is_some_and(|stop| stop.offset != 0.0) {
                track.stops.insert(
                    0,
                    Stop {
                        offset: 0.0,
                        value: None,
                        easing: implicit.clone(),
                        composite: Composite::Replace,
                    },
                );
            }
            if track.stops.last().is_some_and(|stop| stop.offset != 1.0) {
                track.stops.push(Stop {
                    offset: 1.0,
                    value: None,
                    easing: Easing::Linear,
                    composite: Composite::Replace,
                });
            }
        }
        self.tracks = tracks;
    }

    pub fn properties(&self) -> impl Iterator<Item = &str> {
        self.tracks.iter().map(|track| track.name.as_str())
    }
}

pub fn css_timing(motion: &motion::Motion, index: usize) -> (Timing, Easing, bool) {
    let iterations = match column(motion, "animation-iteration-count", index) {
        "infinite" => f64::INFINITY,
        count => count.parse().unwrap_or(1.0),
    };
    let fill = match column(motion, "animation-fill-mode", index) {
        "forwards" => Fill::Forwards,
        "backwards" => Fill::Backwards,
        "both" => Fill::Both,
        _ => Fill::None,
    };
    let timing = Timing {
        delay: seconds(column(motion, "animation-delay", index)),
        duration: seconds(column(motion, "animation-duration", index)).max(0.0),
        iterations,
        fill,
        direction: Direction::parse(column(motion, "animation-direction", index))
            .unwrap_or(Direction::Normal),
        ..Timing::default()
    };
    let easing =
        Easing::parse(column(motion, "animation-timing-function", index)).unwrap_or(Easing::Linear);
    let paused = column(motion, "animation-play-state", index) == "paused";
    (timing, easing, paused)
}

fn css_frames(keyframes: &Keyframes, easing: &Easing, easing_css: &str) -> Vec<Frame> {
    let mut frames: Vec<Frame> = Vec::new();
    for (offsets, declarations) in &keyframes.frames {
        let own = declarations
            .iter()
            .rev()
            .find(|d| d.name == "animation-timing-function")
            .and_then(|d| Some((Easing::parse(&d.value)?, motion::easing(d.value.trim())?)));
        let values: Vec<(String, String)> = declarations
            .iter()
            .filter(|d| !d.important && d.name != "animation-timing-function")
            .map(|d| (d.name.clone(), d.value.clone()))
            .collect();
        for &offset in offsets {
            let (easing, easing_css) = own
                .clone()
                .unwrap_or_else(|| (easing.clone(), easing_css.to_owned()));
            frames.push(Frame {
                offset: Some(f64::from(offset)),
                easing,
                easing_css,
                composite: "auto".to_owned(),
                values: values.clone(),
            });
        }
    }
    frames.sort_by(|a, b| {
        a.offset
            .partial_cmp(&b.offset)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    frames
}

impl Engine {
    pub fn time(&self) -> f64 {
        self.frozen.unwrap_or(self.now)
    }

    pub fn freeze(&mut self, time: Option<f64>, offset: f64) {
        self.frozen = time;
        self.offset = offset;
        if let Some(time) = time {
            self.now = time;
        }
    }

    pub fn catch_up(&mut self, raw: f64) {
        const FRAME: f64 = 1000.0 / 60.0;
        let gap = raw + self.offset - self.now;
        if self.frozen.is_none() && gap >= FRAME {
            self.now += (gap / FRAME).floor() * FRAME;
        }
    }

    pub fn observe(&mut self, now: f64) {
        if self.frozen.is_none() && now + self.offset > self.now {
            self.now = now + self.offset;
        }
    }

    pub fn animating(&self) -> bool {
        self.animating_except(&rustc_hash::FxHashSet::default())
    }

    pub fn animating_except(&self, played: &rustc_hash::FxHashSet<NodeId>) -> bool {
        let now = self.time();
        self.animations.iter().any(|a| {
            a.pending != Pending::None
                || (a.play_state(now) == PlayState::Running
                    && a.target.is_some_and(|target| !played.contains(&target))
                    && a.scroll.is_none())
        })
    }

    pub fn has_any(&self) -> bool {
        !self.animations.is_empty()
    }

    pub fn take_touched(&mut self) -> Vec<NodeId> {
        std::mem::take(&mut self.touched)
    }

    pub fn has_base(&self, id: NodeId) -> bool {
        self.bases.contains_key(&id)
    }

    pub fn inherit_vars(&mut self, id: NodeId, changed: &crate::style::ChangedVars) -> bool {
        let texts = self
            .animations
            .iter()
            .filter(|a| a.target == Some(id))
            .flat_map(|a| {
                a.properties().chain(
                    a.frames
                        .iter()
                        .flat_map(|frame| frame.values.iter().map(|(_, value)| value.as_str())),
                )
            });
        if changed.mentioned(texts) {
            return false;
        }
        self.bases
            .get_mut(&id)
            .is_none_or(|base| changed.inherit(&mut base.style).is_some())
    }

    pub fn animations(&self) -> &[Animation] {
        &self.animations
    }

    pub fn index(&self, id: u32) -> Option<usize> {
        self.animations.iter().position(|a| a.id == id)
    }

    fn touch(&mut self, i: usize) {
        if let Some(target) = self.animations[i].target
            && !self.touched.contains(&target)
        {
            self.touched.push(target);
        }
    }

    fn queue(&mut self, i: usize, kind: &'static str, elapsed: f64, offset: f64) {
        let now = self.time();
        let a = &self.animations[i];
        let order = match a.kind {
            Kind::Transition(_) => (0, a.sequence),
            Kind::Css { index, .. } => (1, a.target.map_or(0, u64::from) << 16 | index as u64),
            Kind::Script => (2, a.sequence),
            Kind::Smil => return,
        };
        let time = a
            .start_time
            .map_or(now, |start| start + offset / a.rate.abs().max(1e-9));
        self.events.push(Event {
            id: a.id,
            kind,
            target: a.target,
            name: a.name().to_owned(),
            elapsed,
            current_time: a.current_time(now),
            timeline_time: now,
            time,
            order,
        });
    }

    pub fn take_events(&mut self) -> Vec<Event> {
        let mut events = std::mem::take(&mut self.events);
        events.sort_by(|a, b| {
            a.time
                .partial_cmp(&b.time)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then(a.order.cmp(&b.order))
        });
        events
    }

    pub fn has_events(&self) -> bool {
        !self.events.is_empty()
    }

    fn create(
        &mut self,
        kind: Kind,
        target: Option<NodeId>,
        timing: Timing,
        frames: Vec<Frame>,
    ) -> usize {
        self.next_id += 1;
        self.next_sequence += 1;
        self.animations.push(Animation::new(
            self.next_id,
            kind,
            target,
            timing,
            frames,
            self.next_sequence,
        ));
        self.animations.len() - 1
    }

    pub fn animate(
        &mut self,
        target: Option<NodeId>,
        timing: Timing,
        frames: Vec<Frame>,
        play: bool,
    ) -> u32 {
        let i = self.create(Kind::Script, target, timing, frames);
        if play {
            let _ = self.play(i, true);
        }
        self.animations[i].id
    }

    pub fn detach_effect(&mut self, i: usize) {
        self.touch(i);
        let a = &mut self.animations[i];
        a.target = None;
        a.frames.clear();
        a.tracks.clear();
        a.resolved = false;
    }

    fn update_finished(&mut self, i: usize, did_seek: bool) {
        self.settle_finished(i, did_seek);
        self.touch(i);
    }

    fn settle_finished(&mut self, i: usize, did_seek: bool) {
        let now = self.time();
        let a = &mut self.animations[i];
        let unconstrained = if did_seek {
            a.current_time(now)
        } else {
            a.unheld_time(now)
        };
        if let (Some(time), Some(_)) = (unconstrained, a.start_time)
            && a.pending == Pending::None
        {
            let end = a.end();
            if a.rate > 0.0 && time >= end {
                a.hold_time = Some(if did_seek {
                    time
                } else {
                    a.previous_time.map_or(end, |previous| previous.max(end))
                });
            } else if a.rate < 0.0 && time <= 0.0 {
                a.hold_time = Some(if did_seek {
                    time
                } else {
                    a.previous_time.map_or(0.0, |previous| previous.min(0.0))
                });
            } else if a.rate != 0.0
                && let Some(hold) = a.hold_time
            {
                if did_seek {
                    a.start_time = Some(now - hold / a.rate);
                }
                a.hold_time = None;
            }
        }
        a.previous_time = a.current_time(now);
        let finished = a.play_state(now) == PlayState::Finished;
        if finished && !a.notified {
            a.notified = true;
            let current = a.current_time(now).unwrap_or(0.0);
            self.queue(i, "finish", 0.0, current);
        } else if !finished {
            self.animations[i].notified = false;
        }
    }

    fn apply_pending_rate(a: &mut Animation) {
        if let Some(rate) = a.pending_rate.take() {
            a.rate = rate;
        }
    }

    fn set_current_silently(&mut self, i: usize, time: f64) {
        let now = self.time();
        let a = &mut self.animations[i];
        if a.hold_time.is_some() || a.start_time.is_none() || a.rate == 0.0 {
            a.hold_time = Some(time);
        } else {
            a.start_time = Some(now - time / a.rate);
        }
        a.previous_time = None;
    }

    fn ready(&mut self, i: usize) {
        self.animations[i].pending = Pending::None;
        self.queue(i, "ready", 0.0, 0.0);
    }

    pub fn play(&mut self, i: usize, auto_rewind: bool) -> Result<(), &'static str> {
        let now = self.time();
        let a = &mut self.animations[i];
        if matches!(a.kind, Kind::Css { .. }) {
            a.overridden = true;
        }
        let aborted_pause = a.pending == Pending::Pause;
        let current = a.current_time(now);
        let end = a.end();
        let rate = a.effective_rate();
        let seek = if rate > 0.0 && auto_rewind && current.is_none_or(|t| t < 0.0 || t >= end) {
            Some(0.0)
        } else if rate < 0.0 && auto_rewind && current.is_none_or(|t| t <= 0.0 || t > end) {
            if end.is_infinite() {
                return Err(
                    "InvalidStateError: Cannot play reversed Animation with infinite target effect end.",
                );
            }
            Some(end)
        } else if rate == 0.0 && current.is_none() {
            Some(0.0)
        } else {
            None
        };
        if let Some(time) = seek {
            a.hold_time = Some(time);
        }
        let had_pending = a.pending != Pending::None;
        a.pending = Pending::None;
        if a.hold_time.is_none() && seek.is_none() && !aborted_pause && a.pending_rate.is_none() {
            if had_pending {
                a.pending = Pending::Play;
            }
            return Ok(());
        }
        if a.hold_time.is_some() {
            a.start_time = None;
        }
        a.pending = Pending::Play;
        self.update_finished(i, false);
        Ok(())
    }

    pub fn pause(&mut self, i: usize) -> Result<(), &'static str> {
        let now = self.time();
        let a = &mut self.animations[i];
        if matches!(a.kind, Kind::Css { .. }) {
            a.overridden = true;
        }
        if a.pending == Pending::Pause || a.play_state(now) == PlayState::Paused {
            return Ok(());
        }
        if a.current_time(now).is_none() {
            let seek = if a.effective_rate() >= 0.0 {
                0.0
            } else {
                if a.end().is_infinite() {
                    return Err(
                        "InvalidStateError: Cannot play reversed Animation with infinite target effect end.",
                    );
                }
                a.end()
            };
            a.hold_time = Some(seek);
        }
        a.pending = Pending::Pause;
        self.update_finished(i, false);
        Ok(())
    }

    pub fn finish(&mut self, i: usize) -> Result<(), &'static str> {
        let now = self.time();
        let a = &mut self.animations[i];
        let rate = a.effective_rate();
        if rate == 0.0 {
            return Err("InvalidStateError: Cannot finish Animation with a playbackRate of 0.");
        }
        if rate > 0.0 && a.end().is_infinite() {
            return Err(
                "InvalidStateError: Cannot finish Animation with an infinite target effect end.",
            );
        }
        Self::apply_pending_rate(a);
        let limit = if a.rate > 0.0 { a.end() } else { 0.0 };
        self.set_current_silently(i, limit);
        let a = &mut self.animations[i];
        if a.start_time.is_none() {
            a.start_time = Some(now - limit / a.rate);
        }
        if a.pending == Pending::Pause && a.start_time.is_some() {
            a.hold_time = None;
            self.ready(i);
        } else if a.pending == Pending::Play && a.start_time.is_some() {
            self.ready(i);
        }
        self.update_finished(i, true);
        Ok(())
    }

    pub fn cancel(&mut self, i: usize) {
        let now = self.time();
        if self.animations[i].play_state(now) != PlayState::Idle {
            self.css_cancel_event(i);
            let a = &mut self.animations[i];
            if a.pending != Pending::None {
                a.pending = Pending::None;
                Self::apply_pending_rate(a);
                self.queue(i, "abort", 0.0, 0.0);
            }
            self.queue(i, "cancel", 0.0, 0.0);
        }
        let a = &mut self.animations[i];
        a.hold_time = None;
        a.start_time = None;
        a.notified = false;
        a.last_phase = None;
        a.last_iteration = None;
        self.touch(i);
    }

    fn css_cancel_event(&mut self, i: usize) {
        let now = self.time();
        let a = &self.animations[i];
        let kind = match a.kind {
            Kind::Css { .. } => "animationcancel",
            Kind::Transition(_) => "transitioncancel",
            Kind::Script | Kind::Smil => return,
        };
        if !matches!(a.last_phase, Some(Phase::Before | Phase::Active)) {
            return;
        }
        let active = a.current_time(now).map_or(0.0, |t| {
            (t - a.timing.delay).clamp(0.0, a.timing.active_duration())
        });
        self.queue(i, kind, active / 1000.0, active);
    }

    pub fn seek(&mut self, i: usize, time: Option<f64>) -> Result<(), &'static str> {
        let Some(time) = time else {
            let a = &self.animations[i];
            return if a.current_time(self.time()).is_some() {
                Err("TypeError: currentTime may not be changed from resolved to unresolved")
            } else {
                Ok(())
            };
        };
        self.set_current_silently(i, time);
        let a = &mut self.animations[i];
        if a.pending == Pending::Pause {
            a.hold_time = Some(time);
            Self::apply_pending_rate(a);
            a.start_time = None;
            self.ready(i);
        }
        self.update_finished(i, true);
        Ok(())
    }

    pub fn set_start_time(&mut self, i: usize, start: Option<f64>) {
        let now = self.time();
        let a = &mut self.animations[i];
        let previous = a.current_time(now);
        Self::apply_pending_rate(a);
        a.start_time = start;
        if start.is_some() {
            if a.rate != 0.0 {
                a.hold_time = None;
            }
        } else {
            a.hold_time = previous;
        }
        if a.pending != Pending::None {
            self.ready(i);
        }
        self.update_finished(i, true);
    }

    pub fn set_rate(&mut self, i: usize, rate: f64) {
        let now = self.time();
        let a = &mut self.animations[i];
        a.pending_rate = None;
        let previous = a.current_time(now);
        a.rate = rate;
        if let Some(previous) = previous {
            let _ = self.seek(i, Some(previous));
        }
        self.touch(i);
    }

    pub fn update_rate(&mut self, i: usize, rate: f64) {
        let now = self.time();
        let state = self.animations[i].play_state(now);
        let a = &mut self.animations[i];
        a.pending_rate = Some(rate);
        if a.pending != Pending::None {
            return;
        }
        match state {
            PlayState::Idle | PlayState::Paused => Self::apply_pending_rate(a),
            PlayState::Finished => {
                let unconstrained = a.start_time.map(|start| (now - start) * a.rate);
                let start = match unconstrained {
                    Some(time) if rate != 0.0 => now - time / rate,
                    _ => now,
                };
                Self::apply_pending_rate(a);
                a.start_time = Some(start);
                self.update_finished(i, false);
            }
            PlayState::Running => {
                let _ = self.play(i, false);
            }
        }
        self.touch(i);
    }

    pub fn reverse(&mut self, i: usize) -> Result<(), &'static str> {
        let a = &mut self.animations[i];
        let original = a.pending_rate;
        a.pending_rate = Some(-a.effective_rate());
        let result = self.play(i, true);
        if result.is_err() {
            self.animations[i].pending_rate = original;
        }
        result
    }

    pub fn set_timing(&mut self, i: usize, timing: Timing) {
        let a = &mut self.animations[i];
        if matches!(a.kind, Kind::Css { .. }) {
            a.overridden = true;
        }
        a.timing = match a
            .scroll
            .as_mut()
            .and_then(|scroll| scroll.specified.as_mut())
        {
            Some((specified, is_auto)) => {
                *specified = timing;
                progress_timing(specified, *is_auto)
            }
            None => timing,
        };
        self.update_finished(i, false);
    }

    pub fn set_composite(&mut self, i: usize, composite: Composite) {
        let a = &mut self.animations[i];
        a.composite = composite;
        a.resolved = false;
        self.touch(i);
    }

    pub fn set_frames(&mut self, i: usize, frames: Vec<Frame>) {
        let a = &mut self.animations[i];
        a.frames = frames;
        a.resolved = false;
        self.touch(i);
    }

    pub fn remove_animation(&mut self, i: usize) {
        self.touch(i);
        self.animations.remove(i);
    }

    pub fn forget(&mut self, id: NodeId) {
        self.animations.retain(|a| a.target != Some(id));
        self.bases.remove(&id);
        self.touched.retain(|&t| t != id);
    }

    pub fn detach(&mut self, ids: &[NodeId]) {
        let now = self.time();
        let mut doomed = Vec::new();
        for (i, a) in self.animations.iter().enumerate() {
            if !matches!(a.kind, Kind::Script)
                && a.target.is_some_and(|t| ids.contains(&t))
                && a.play_state(now) != PlayState::Idle
            {
                doomed.push(i);
            }
        }
        for &i in doomed.iter().rev() {
            self.animations.remove(i);
        }
        for id in ids {
            if !self.animations.iter().any(|a| a.target == Some(*id)) {
                self.bases.remove(id);
            }
        }
    }

    fn order_for(&self, id: NodeId, transitions: bool) -> Vec<usize> {
        let mut order: Vec<(u8, u64, usize)> = self
            .animations
            .iter()
            .enumerate()
            .filter(|(_, a)| a.target == Some(id) && !a.removed)
            .filter(|(_, a)| matches!(a.kind, Kind::Transition(_)) == transitions)
            .map(|(i, a)| match a.kind {
                Kind::Smil => (0, a.sequence, i),
                Kind::Css { index, .. } => (1, index as u64, i),
                _ => (2, a.sequence, i),
            })
            .collect();
        order.sort_unstable();
        order.into_iter().map(|(_, _, i)| i).collect()
    }

    fn apply(
        &mut self,
        id: NodeId,
        style: &mut ComputedStyle,
        base: &Base,
        parent: &ComputedStyle,
        transitions: bool,
        now: f64,
    ) {
        for i in self.order_for(id, transitions) {
            if !self.animations[i].resolved {
                self.animations[i].resolve(&base.style, parent, &base.units, &self.registry);
            }
            let a = &self.animations[i];
            let Some(progress) = a.sample(now).and_then(|sample| sample.transformed) else {
                continue;
            };
            for track in &a.tracks {
                if !transitions && base.important.contains(&track.name) {
                    continue;
                }
                let snapshot = &*style;
                let underlying = || value::read(snapshot, &track.name);
                if let Some(result) = sample_track(&track.name, &track.stops, progress, &underlying)
                {
                    value::write(style, &track.name, &result, parent, &base.units);
                }
            }
        }
    }

    fn update_css_animations(
        &mut self,
        id: NodeId,
        style: &ComputedStyle,
        hidden: bool,
        keyframes: &dyn Fn(&str) -> Option<Keyframes>,
    ) {
        let motion = &style.motion;
        let names: &[String] = if hidden {
            &[]
        } else {
            &motion.0[motion::index("animation-name").expect("animation-name")]
        };
        let mut existing: Vec<usize> = self
            .animations
            .iter()
            .enumerate()
            .filter(|(_, a)| a.target == Some(id) && matches!(a.kind, Kind::Css { .. }))
            .map(|(i, _)| i)
            .collect();
        existing.sort_by_key(|&i| match self.animations[i].kind {
            Kind::Css { index, .. } => index,
            _ => 0,
        });
        let mut used = vec![false; existing.len()];
        for (index, name) in names.iter().enumerate() {
            if name == "none" {
                continue;
            }
            let Some(rule) = keyframes(name) else {
                continue;
            };
            let (timing, easing, paused) = css_timing(motion, index);
            let easing_css = column(motion, "animation-timing-function", index).to_owned();
            let frames = css_frames(&rule, &easing, &easing_css);
            let composite = Composite::parse(column(motion, "animation-composition", index))
                .unwrap_or_default();
            let scroll = timeline::parse_source(column(motion, "animation-timeline", index))
                .filter(|source| *source != Source::Auto)
                .map(|source| Scroll {
                    source,
                    start: timeline::parse_edge(column(motion, "animation-range-start", index))
                        .unwrap_or(Edge {
                            range: None,
                            offset: None,
                        }),
                    end: timeline::parse_edge(column(motion, "animation-range-end", index))
                        .unwrap_or(Edge {
                            range: None,
                            offset: None,
                        }),
                    progress: None,
                    specified: None,
                    detached: false,
                    instant: timing.duration == 0.0,
                });
            let timing = if scroll.is_some() {
                let iterations = if timing.iterations.is_finite() && timing.iterations > 0.0 {
                    timing.iterations
                } else {
                    1.0
                };
                Timing {
                    delay: 0.0,
                    end_delay: 0.0,
                    duration: 100.0 / iterations,
                    ..timing
                }
            } else {
                timing
            };
            let found = existing.iter().enumerate().position(|(slot, &i)| {
                !used[slot]
                    && matches!(&self.animations[i].kind, Kind::Css { name: n, .. } if n == name)
            });
            match found {
                Some(slot) => {
                    used[slot] = true;
                    let i = existing[slot];
                    let a = &mut self.animations[i];
                    a.kind = Kind::Css {
                        name: name.clone(),
                        index,
                        easing,
                    };
                    let mut timing = timing;
                    timing.easing = Easing::Linear;
                    if a.frames != frames || a.composite != composite {
                        a.frames = frames;
                        a.composite = composite;
                        a.resolved = false;
                    }
                    let same = |a: &Option<Scroll>, b: &Option<Scroll>| match (a, b) {
                        (Some(x), Some(y)) => {
                            x.source == y.source && x.start == y.start && x.end == y.end
                        }
                        (None, None) => true,
                        _ => false,
                    };
                    if !same(&a.scroll, &scroll) {
                        a.scroll = scroll;
                    }
                    let timing_changed = !a.overridden && a.timing != timing;
                    if timing_changed {
                        a.timing = timing;
                    }
                    let was_paused = a.css_paused;
                    a.css_paused = paused;
                    let overridden = a.overridden;
                    if timing_changed {
                        self.update_finished(i, false);
                    }
                    if !overridden && paused && !was_paused {
                        let _ = self.pause(i);
                        self.animations[i].overridden = false;
                    } else if !overridden && !paused && was_paused {
                        let _ = self.play(i, false);
                        self.animations[i].overridden = false;
                    }
                }
                None => {
                    let mut timing = timing;
                    timing.easing = Easing::Linear;
                    let i = self.create(
                        Kind::Css {
                            name: name.clone(),
                            index,
                            easing,
                        },
                        Some(id),
                        timing,
                        frames,
                    );
                    let _ = self.play(i, true);
                    if paused {
                        let _ = self.pause(i);
                    }
                    let a = &mut self.animations[i];
                    a.css_paused = paused;
                    a.overridden = false;
                    a.composite = composite;
                    a.scroll = scroll;
                }
            }
        }
        let mut doomed: Vec<usize> = existing
            .iter()
            .zip(&used)
            .filter(|(_, used)| !**used)
            .map(|(&i, _)| i)
            .collect();
        doomed.sort_unstable();
        for &i in doomed.iter().rev() {
            self.cancel(i);
            self.animations.remove(i);
        }
    }

    fn running_transition(&self, id: NodeId, property: &str) -> Option<usize> {
        self.animations.iter().position(|a| {
            a.target == Some(id) && a.transition().is_some_and(|t| t.property == property)
        })
    }

    fn update_transitions(
        &mut self,
        id: NodeId,
        before: Option<&ComputedStyle>,
        after: &ComputedStyle,
        hidden: bool,
    ) {
        if before == Some(after)
            && !self
                .animations
                .iter()
                .any(|a| a.target == Some(id) && a.transition().is_some())
        {
            return;
        }
        let now = self.time();
        let motion = after.motion.clone();
        let list = &motion.0[motion::index("transition-property").expect("transition-property")];
        let matching = if hidden || before.is_none() {
            Vec::new()
        } else {
            transition_properties(list)
        };
        let stale: Vec<usize> = self
            .animations
            .iter()
            .enumerate()
            .filter(|(_, a)| {
                a.target == Some(id)
                    && a.transition()
                        .is_some_and(|t| !matching.iter().any(|(name, _)| *name == t.property))
            })
            .map(|(i, _)| i)
            .collect();
        for &i in stale.iter().rev() {
            self.cancel(i);
            self.animations.remove(i);
        }
        let Some(before) = before else {
            return;
        };
        let kind = value::Custom::of(None);
        for (property, index) in matching {
            let kind = if property.starts_with("--") {
                value::Custom::of(self.registry.get(&property).map(String::as_str))
            } else {
                kind
            };
            let typed = |value: Value| match value {
                Value::Custom(text, _) => Value::Custom(text, kind),
                other => other,
            };
            let (Some(from), Some(to)) = (
                value::read(before, &property).map(typed),
                value::read(after, &property).map(typed),
            ) else {
                continue;
            };
            let duration = seconds(column(&motion, "transition-duration", index)).max(0.0);
            let delay = seconds(column(&motion, "transition-delay", index));
            let discrete = column(&motion, "transition-behavior", index) == "allow-discrete";
            let combined = duration + delay;
            let interpolable = |a: &Value, b: &Value| {
                discrete || value::interpolate(&property, a, b, 0.5).is_some()
            };
            let running = self.running_transition(id, &property);
            let mut shortening = 1.0;
            let mut reversing_from = from.clone();
            let (mut duration, mut delay) = (duration, delay);
            if let Some(i) = running {
                let a = &self.animations[i];
                let transition = a.transition().expect("transition");
                if transition.to == to {
                    continue;
                }
                let reversing = transition.reversing_from == to;
                let progress = a
                    .sample(now)
                    .and_then(|sample| sample.transformed)
                    .unwrap_or(0.0);
                if reversing {
                    shortening = (progress * transition.shortening + 1.0 - transition.shortening)
                        .abs()
                        .clamp(0.0, 1.0);
                    reversing_from = transition.to.clone();
                    duration *= shortening;
                    if delay < 0.0 {
                        delay *= shortening;
                    }
                }
                self.cancel(i);
                self.animations.remove(i);
            } else if from == to {
                continue;
            }
            if combined <= 0.0 || from == to || !interpolable(&from, &to) {
                continue;
            }
            let easing = Easing::parse(column(&motion, "transition-timing-function", index))
                .unwrap_or_else(Easing::ease);
            let timing = Timing {
                delay,
                duration,
                fill: Fill::Backwards,
                ..Timing::default()
            };
            let i = self.create(
                Kind::Transition(Box::new(Transition {
                    property: property.clone(),
                    from,
                    to,
                    reversing_from,
                    shortening,
                    easing,
                })),
                Some(id),
                timing,
                Vec::new(),
            );
            let _ = self.play(i, true);
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn style(
        &mut self,
        id: NodeId,
        base: ComputedStyle,
        important: Vec<String>,
        previous: Option<&ComputedStyle>,
        parent: &ComputedStyle,
        units: &dyn Fn(&ComputedStyle) -> Units,
        parent_hidden: bool,
        keyframes: &dyn Fn(&str) -> Option<Keyframes>,
        recompute: &dyn Fn(&HashMap<String, String>) -> ComputedStyle,
    ) -> ComputedStyle {
        let motion = &base.motion.0;
        let idle_motion = motion[motion::index("animation-name").expect("animation-name")]
            .iter()
            .all(|name| name == "none")
            && motion[motion::index("transition-duration").expect("transition-duration")]
                .iter()
                .zip(
                    motion[motion::index("transition-delay").expect("transition-delay")]
                        .iter()
                        .cycle(),
                )
                .all(|(duration, delay)| seconds(duration).max(0.0) + seconds(delay) <= 0.0);
        if idle_motion && !self.animations.iter().any(|a| a.target == Some(id)) {
            self.bases.remove(&id);
            return base;
        }
        let units = units(&base);
        let now = self.time();
        let before = previous
            .filter(|style| style.display != Display::None)
            .cloned();
        self.update_css_animations(
            id,
            &base,
            parent_hidden || base.display == Display::None,
            keyframes,
        );
        for a in self.animations.iter_mut().filter(|a| a.target == Some(id)) {
            a.resolved = false;
        }
        let stored = Base {
            style: base,
            important,
            units,
        };
        let mut after = stored.style.clone();
        self.apply(id, &mut after, &stored, parent, false, now);
        if !self.quiet {
            self.update_transitions(id, before.as_ref(), &after, parent_hidden);
        }
        let mut out = after;
        self.apply(id, &mut out, &stored, parent, true, now);
        if parent_hidden || out.display == Display::None {
            let doomed: Vec<usize> = self
                .animations
                .iter()
                .enumerate()
                .filter(|(_, a)| {
                    a.target == Some(id) && !matches!(a.kind, Kind::Script | Kind::Smil)
                })
                .map(|(i, _)| i)
                .collect();
            if !doomed.is_empty() {
                for &i in doomed.iter().rev() {
                    self.cancel(i);
                    self.animations.remove(i);
                }
                out = stored.style.clone();
                self.apply(id, &mut out, &stored, parent, false, now);
            }
        }
        if self.animates_custom(id) {
            let overrides: HashMap<String, String> = out
                .vars
                .iter()
                .filter(|(name, value)| stored.style.vars.get(name) != Some(*value))
                .map(|(name, value)| (name.clone(), value.clone()))
                .collect();
            if !overrides.is_empty() {
                out = recompute(&overrides);
                self.apply(id, &mut out, &stored, parent, false, now);
                self.apply(id, &mut out, &stored, parent, true, now);
            }
        }
        let stacks = self.stacks(id, now);
        if out.paint.animated != stacks {
            std::rc::Rc::make_mut(&mut out.paint).animated = stacks;
        }
        if self.animations.iter().any(|a| a.target == Some(id)) {
            self.bases.insert(id, stored);
        } else {
            self.bases.remove(&id);
        }
        out
    }

    pub fn has_timelines(&self) -> bool {
        self.animations.iter().any(|a| a.scroll.is_some())
    }

    pub fn timelines(&self) -> Vec<(usize, NodeId, Source, Edge, Edge)> {
        self.animations
            .iter()
            .enumerate()
            .filter_map(|(i, a)| {
                let scroll = a.scroll.as_ref()?;
                Some((
                    i,
                    a.target?,
                    scroll.source.clone(),
                    scroll.start,
                    scroll.end,
                ))
            })
            .collect()
    }

    pub fn set_scroll_time(
        &mut self,
        i: usize,
        progress: Option<Progress>,
        detached: bool,
    ) -> bool {
        let now = self.time();
        let before = self.animations[i].sample(now);
        let Some(scroll) = self.animations[i].scroll.as_mut() else {
            return false;
        };
        if scroll.progress == progress && scroll.detached == detached {
            return false;
        }
        scroll.progress = progress;
        scroll.detached = detached;
        if self.animations[i].sample(now) == before {
            return false;
        }
        self.touch(i);
        true
    }

    pub fn attach_timeline(
        &mut self,
        i: usize,
        source: Source,
        start: Edge,
        end: Edge,
        specified: Timing,
        is_auto: bool,
    ) {
        let a = &mut self.animations[i];
        a.timing = progress_timing(&specified, is_auto);
        a.scroll = Some(Scroll {
            source,
            start,
            end,
            progress: None,
            specified: Some((specified, is_auto)),
            detached: false,
            instant: false,
        });
        self.touch(i);
        self.update_finished(i, false);
    }

    pub fn register(&mut self, registered: &HashMap<String, crate::css::Registration>) {
        if self.registry.len() != registered.len()
            || registered
                .iter()
                .any(|(name, r)| self.registry.get(name) != Some(&r.syntax))
        {
            self.registry = registered
                .iter()
                .map(|(name, r)| (name.clone(), r.syntax.clone()))
                .collect();
        }
    }

    fn animates_custom(&self, id: NodeId) -> bool {
        self.animations
            .iter()
            .filter(|a| a.target == Some(id))
            .any(|a| a.properties().any(|name| name.starts_with("--")))
    }

    pub fn resample(&mut self, id: NodeId, parent: &ComputedStyle) -> Option<ComputedStyle> {
        if self.animates_custom(id) {
            return None;
        }
        let now = self.time();
        let base = self.bases.get(&id)?.clone();
        let mut out = base.style.clone();
        self.apply(id, &mut out, &base, parent, false, now);
        self.apply(id, &mut out, &base, parent, true, now);
        let stacks = self.stacks(id, now);
        if out.paint.animated != stacks {
            std::rc::Rc::make_mut(&mut out.paint).animated = stacks;
        }
        if !self.animations.iter().any(|a| a.target == Some(id)) {
            self.bases.remove(&id);
        }
        Some(out)
    }

    fn stacks(&self, id: NodeId, now: f64) -> bool {
        self.animations
            .iter()
            .filter(|a| a.target == Some(id) && !a.removed)
            .filter(|a| {
                a.sample(now).is_some_and(|sample| {
                    sample.transformed.is_some()
                        || matches!(sample.phase, Phase::Before | Phase::Active)
                })
            })
            .any(|a| a.properties().any(crate::stack::creates_stacking))
    }

    pub fn inherits(&self, id: NodeId) -> bool {
        self.animations
            .iter()
            .filter(|a| a.target == Some(id))
            .any(|a| a.properties().any(value::inherited))
    }

    fn css_events(&mut self, i: usize) {
        let now = self.time();
        let a = &self.animations[i];
        let (start, end, iteration_event) = match a.kind {
            Kind::Css { .. } => ("animationstart", "animationend", Some("animationiteration")),
            Kind::Transition(_) => ("transitionstart", "transitionend", None),
            Kind::Script | Kind::Smil => return,
        };
        let sample = a.sample(now);
        let phase = sample.map(|sample| sample.phase);
        let iteration = sample.and_then(|sample| sample.iteration);
        let previous = a.last_phase;
        let timing = &a.timing;
        let active = timing.active_duration();
        let interval_start = (-timing.delay).min(active).max(0.0);
        let interval_end = (timing.end_time() - timing.delay).min(active).max(0.0);
        let iteration_elapsed = iteration.map_or(0.0, |n| {
            (n - timing.iteration_start).max(0.0) * timing.duration
        });
        let is_transition = matches!(a.kind, Kind::Transition(_));
        let mut out: Vec<(&'static str, f64)> = Vec::new();
        if is_transition && previous.is_none() && phase.is_some() {
            out.push(("transitionrun", interval_start));
        }
        match (previous, phase) {
            (None | Some(Phase::Before), Some(Phase::Active)) => out.push((start, interval_start)),
            (None | Some(Phase::Before), Some(Phase::After)) => {
                out.push((start, interval_start));
                out.push((end, interval_end));
            }
            (Some(Phase::Active), Some(Phase::Before)) => out.push((end, interval_start)),
            (Some(Phase::Active), Some(Phase::After)) => out.push((end, interval_end)),
            (Some(Phase::After), Some(Phase::Active)) => out.push((start, interval_end)),
            (Some(Phase::After), Some(Phase::Before)) => {
                out.push((start, interval_end));
                out.push((end, interval_start));
            }
            (Some(Phase::Active), Some(Phase::Active)) => {
                if let Some(kind) = iteration_event
                    && a.last_iteration != iteration
                {
                    out.push((kind, iteration_elapsed));
                }
            }
            _ => {}
        }
        let a = &mut self.animations[i];
        if phase.is_some() {
            a.last_phase = phase;
            a.last_iteration = iteration;
        }
        for (kind, elapsed) in out {
            self.queue(i, kind, elapsed / 1000.0, elapsed);
        }
    }

    fn remove_replaced(&mut self) {
        let now = self.time();
        let replaceable = |a: &Animation| {
            matches!(a.kind, Kind::Script)
                && !a.removed
                && !a.persisted
                && a.target.is_some()
                && a.play_state(now) == PlayState::Finished
                && a.sample(now)
                    .is_some_and(|sample| sample.transformed.is_some())
        };
        let mut doomed = Vec::new();
        for (i, a) in self.animations.iter().enumerate() {
            if !replaceable(a) || a.tracks.is_empty() {
                continue;
            }
            let covered = a.properties().all(|property| {
                self.animations.iter().any(|other| {
                    other.sequence > a.sequence
                        && other.target == a.target
                        && replaceable(other)
                        && other.properties().any(|p| p == property)
                })
            });
            if covered {
                doomed.push(i);
            }
        }
        for i in doomed {
            self.animations[i].removed = true;
            self.queue(i, "remove", 0.0, 0.0);
            self.touch(i);
        }
    }

    pub fn tick(&mut self, now: f64) -> Tick {
        self.observe(now);
        let now = self.time();
        let mut changed: Vec<NodeId> = Vec::new();
        let mut moved: Vec<NodeId> = Vec::new();
        for i in 0..self.animations.len() {
            let before = self.animations[i].play_state(now);
            match self.animations[i].pending {
                Pending::Play => {
                    let a = &mut self.animations[i];
                    if let Some(hold) = a.hold_time {
                        Self::apply_pending_rate(a);
                        if a.rate == 0.0 {
                            a.start_time = Some(now);
                        } else {
                            a.start_time = Some(now - hold / a.rate);
                            a.hold_time = None;
                        }
                    } else if let (Some(start), Some(rate)) = (a.start_time, a.pending_rate) {
                        let current = (now - start) * a.rate;
                        a.rate = rate;
                        a.pending_rate = None;
                        if rate == 0.0 {
                            a.hold_time = Some(current);
                        } else {
                            a.start_time = Some(now - current / rate);
                        }
                    }
                    self.ready(i);
                }
                Pending::Pause => {
                    let a = &mut self.animations[i];
                    if let (Some(start), None) = (a.start_time, a.hold_time) {
                        a.hold_time = Some((now - start) * a.rate);
                    }
                    Self::apply_pending_rate(a);
                    a.start_time = None;
                    self.ready(i);
                }
                Pending::None => {}
            }
            let held = (self.animations[i].start_time, self.animations[i].hold_time);
            self.settle_finished(i, false);
            self.css_events(i);
            let after = self.animations[i].play_state(now);
            if after != before
                || (self.animations[i].start_time, self.animations[i].hold_time) != held
            {
                self.touch(i);
            }
            let a = &self.animations[i];
            if let Some(target) = a.target {
                if after != before {
                    if !changed.contains(&target) {
                        changed.push(target);
                    }
                } else if before == PlayState::Running
                    && a.scroll.is_none()
                    && !moved.contains(&target)
                {
                    moved.push(target);
                }
            }
        }
        self.remove_replaced();
        let finished: Vec<usize> = self
            .animations
            .iter()
            .enumerate()
            .filter(|(_, a)| {
                matches!(a.kind, Kind::Transition(_)) && a.play_state(now) == PlayState::Finished
            })
            .map(|(i, _)| i)
            .collect();
        for &i in finished.iter().rev() {
            self.remove_animation(i);
        }
        for id in self.take_touched() {
            if !changed.contains(&id) {
                changed.push(id);
            }
        }
        moved.retain(|id| !changed.contains(id));
        Tick {
            changed,
            moved,
            active: self.animating(),
            events: self.has_events(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_offsets_are_spaced_evenly() {
        let frame = |offset: Option<f64>| Frame {
            offset,
            easing: Easing::Linear,
            easing_css: "linear".to_owned(),
            composite: "auto".to_owned(),
            values: Vec::new(),
        };
        let frames = vec![
            frame(None),
            frame(None),
            frame(Some(0.8)),
            frame(None),
            frame(None),
        ];
        let offsets = spaced(&frames);
        assert_eq!(offsets.len(), 5);
        assert!((offsets[1] - 0.4).abs() < 1e-9);
        assert!((offsets[3] - 0.9).abs() < 1e-9);
        assert_eq!(offsets[4], 1.0);
        assert_eq!(spaced(&[frame(None)]), vec![1.0]);
    }

    #[test]
    fn tracks_sample_between_stops() {
        let stop = |offset: f64, value: Option<f32>| Stop {
            offset,
            value: value.map(Value::Number),
            easing: Easing::Linear,
            composite: Composite::Replace,
        };
        let stops = vec![stop(0.0, None), stop(0.5, Some(1.0)), stop(1.0, Some(0.0))];
        let underlying = || Some(Value::Number(0.5));
        assert_eq!(
            sample_track("opacity", &stops, 0.25, &underlying),
            Some(Value::Number(0.75))
        );
        assert_eq!(
            sample_track("opacity", &stops, 0.75, &underlying),
            Some(Value::Number(0.5))
        );
        assert_eq!(
            sample_track("opacity", &stops, 1.0, &underlying),
            Some(Value::Number(0.0))
        );
        let held = vec![
            stop(0.0, Some(0.0)),
            stop(0.5, Some(0.2)),
            stop(0.5, Some(0.8)),
            stop(1.0, Some(1.0)),
        ];
        assert_eq!(
            sample_track("opacity", &held, 0.5, &underlying),
            Some(Value::Number(0.8))
        );
    }
}
