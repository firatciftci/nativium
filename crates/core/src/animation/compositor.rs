use super::timing::{Direction, Timing};
use super::{Animation, Base, Engine, Pending};
use crate::style::ComputedStyle;
use crate::timeline::Progress;
use crate::tree::NodeId;

pub const TRANSFORM: u8 = 0;
pub const OPACITY: u8 = 1;
pub const GROUPS: [u8; 2] = [TRANSFORM, OPACITY];
const SPREAD_LIMIT: f64 = 10_000.0;

pub fn group(property: &str) -> Option<u8> {
    match property {
        "transform" | "translate" | "rotate" | "scale" => Some(TRANSFORM),
        "opacity" => Some(OPACITY),
        _ => None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Span {
    pub begin: f64,
    pub period: f64,
    pub repeat: f64,
}

impl Span {
    pub fn end(&self) -> f64 {
        if self.repeat.is_infinite() {
            f64::INFINITY
        } else {
            self.begin + self.period * self.repeat
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
struct Entry {
    id: u32,
    revision: u32,
    start: Option<f64>,
    hold: Option<f64>,
    rate: f64,
    pending: Pending,
    timing: Timing,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Key(Vec<Entry>);

fn moving(a: &Animation) -> bool {
    a.pending == Pending::None && a.start_time.is_some() && a.hold_time.is_none() && a.rate != 0.0
}

fn window(a: &Animation) -> Option<(f64, f64)> {
    let timing = &a.timing;
    let end = timing.end_time();
    let low = timing.delay.min(end).max(0.0);
    let high = (timing.delay + timing.active_duration()).min(end).max(0.0);
    if high <= low {
        return None;
    }
    let start = a.start_time?;
    let (x, y) = (start + low / a.rate, start + high / a.rate);
    Some((x.min(y), x.max(y))).filter(|(begin, _)| begin.is_finite())
}

fn period(timing: &Timing) -> f64 {
    match timing.direction {
        Direction::Alternate | Direction::AlternateReverse => timing.duration * 2.0,
        Direction::Normal | Direction::Reverse => timing.duration,
    }
}

pub struct Sampler<'a> {
    engine: &'a mut Engine,
    id: NodeId,
    base: Base,
    parent: &'a ComputedStyle,
}

impl Sampler<'_> {
    pub fn scrolled(&mut self, now: f64, progress: &[(usize, Option<Progress>)]) -> ComputedStyle {
        for &(i, at) in progress {
            if let Some(scroll) = self.engine.animations[i].scroll.as_mut() {
                scroll.progress = at;
            }
        }
        self.at(now)
    }

    pub fn at(&mut self, now: f64) -> ComputedStyle {
        let mut out = self.base.style.clone();
        self.engine
            .apply(self.id, &mut out, &self.base, self.parent, false, now);
        self.engine
            .apply(self.id, &mut out, &self.base, self.parent, true, now);
        out
    }
}

impl Engine {
    pub fn frozen(&self) -> bool {
        self.frozen.is_some()
    }

    pub fn clock_offset(&self) -> f64 {
        self.offset
    }

    pub fn targets(&self) -> Vec<NodeId> {
        let mut out: Vec<NodeId> = Vec::new();
        for target in self.animations.iter().filter_map(|a| a.target) {
            if !out.contains(&target) {
                out.push(target);
            }
        }
        out
    }

    pub fn composited(&self, id: NodeId, group_id: u8) -> Option<(Span, Key)> {
        if self.animates_custom(id) {
            return None;
        }
        let mut entries = Vec::new();
        let mut moving_now: Vec<&Animation> = Vec::new();
        for a in self
            .animations
            .iter()
            .filter(|a| a.target == Some(id) && !a.removed)
        {
            if !a.resolved {
                return None;
            }
            if !a.properties().any(|name| group(name) == Some(group_id)) {
                continue;
            }
            if a.scroll.is_some() {
                return None;
            }
            if moving(a) {
                if !a.properties().all(|name| group(name).is_some()) {
                    return None;
                }
                moving_now.push(a);
            }
            entries.push(Entry {
                id: a.id,
                revision: a.revision,
                start: a.start_time,
                hold: a.hold_time,
                rate: a.rate,
                pending: a.pending,
                timing: a.timing.clone(),
            });
        }
        let first = *moving_now.first()?;
        let shared = moving_now.iter().all(|a| {
            a.start_time == first.start_time && a.rate == first.rate && a.timing == first.timing
        });
        let span = if shared {
            let (begin, end) = window(first)?;
            let length = period(&first.timing) / first.rate.abs();
            if length.is_nan() || length <= 0.0 {
                return None;
            }
            let repeat = (end - begin) / length;
            if repeat <= 1.0 {
                Span {
                    begin,
                    period: end - begin,
                    repeat: 1.0,
                }
            } else {
                Span {
                    begin,
                    period: length,
                    repeat,
                }
            }
        } else {
            let mut begin = f64::INFINITY;
            let mut end = f64::NEG_INFINITY;
            for a in &moving_now {
                let (low, high) = window(a)?;
                begin = begin.min(low);
                end = end.max(high);
            }
            if !(end - begin).is_finite() || end - begin > SPREAD_LIMIT {
                return None;
            }
            Span {
                begin,
                period: end - begin,
                repeat: 1.0,
            }
        };
        Some((span, Key(entries)))
    }

    pub fn scroll_composited(&self, id: NodeId, group_id: u8) -> Option<(Vec<usize>, Key)> {
        if self.animates_custom(id) {
            return None;
        }
        let mut indices = Vec::new();
        let mut entries = Vec::new();
        for (i, a) in self
            .animations
            .iter()
            .enumerate()
            .filter(|(_, a)| a.target == Some(id) && !a.removed)
        {
            if !a.properties().any(|name| group(name) == Some(group_id)) {
                continue;
            }
            let scroll = a.scroll.as_ref()?;
            if !a.resolved
                || a.pending != Pending::None
                || a.start_time.is_none()
                || a.hold_time.is_some()
                || scroll.progress.is_none()
                || !a.properties().all(|name| group(name).is_some())
            {
                return None;
            }
            indices.push(i);
            entries.push(Entry {
                id: a.id,
                revision: a.revision,
                start: a.start_time,
                hold: a.hold_time,
                rate: a.rate,
                pending: a.pending,
                timing: a.timing.clone(),
            });
        }
        (!indices.is_empty()).then_some((indices, Key(entries)))
    }

    pub fn scroll_progress(&self, i: usize) -> Option<Progress> {
        self.animations[i].scroll.as_ref()?.progress
    }

    pub fn plays_on_host(&self, id: NodeId, exported: impl Fn(u8) -> bool) -> bool {
        let mut any = false;
        for a in self
            .animations
            .iter()
            .filter(|a| a.target == Some(id) && !a.removed)
        {
            if !moving(a) {
                continue;
            }
            if a.rate < 0.0 || a.scroll.is_some() {
                return false;
            }
            if !a
                .properties()
                .all(|name| group(name).is_some_and(&exported))
            {
                return false;
            }
            any = true;
        }
        any
    }

    pub fn next_due(&self, ids: &rustc_hash::FxHashSet<NodeId>) -> Option<f64> {
        let now = self.time();
        let mut due: Option<f64> = None;
        for a in self.animations.iter().filter(|a| {
            !a.removed && moving(a) && a.target.is_some_and(|target| ids.contains(&target))
        }) {
            let Some(start) = a.start_time else { continue };
            let timing = &a.timing;
            let local = (now - start) * a.rate;
            let end = timing.end_time();
            let boundary = if local < timing.delay {
                timing.delay
            } else if matches!(a.kind, super::Kind::Css { .. }) && timing.duration > 0.0 {
                let position = (local - timing.delay) / timing.duration + timing.iteration_start;
                timing.delay + (position.floor() + 1.0 - timing.iteration_start) * timing.duration
            } else {
                end
            }
            .min(end);
            if boundary.is_finite() && boundary >= local {
                let at = start + boundary / a.rate;
                due = Some(due.map_or(at, |due: f64| due.min(at)));
            }
        }
        due
    }

    pub fn sampler<'a>(&'a mut self, id: NodeId, parent: &'a ComputedStyle) -> Option<Sampler<'a>> {
        let base = self.bases.get(&id)?.clone();
        Some(Sampler {
            engine: self,
            id,
            base,
            parent,
        })
    }
}
