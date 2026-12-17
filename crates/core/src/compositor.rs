use crate::animation::compositor::{GROUPS, Key, Span, TRANSFORM};
use crate::layout::Paint;
use crate::paint::{self, Matrix, Projective};
use crate::style::{ComputedStyle, Display};
use crate::tree::{HTML, NodeId};
use crate::{Core, stack};

const SAMPLES_PER_SECOND: f64 = 120.0;
const MAX_SAMPLES: usize = 1200;
const EDGE: f64 = 1e-3;

#[derive(Debug, Clone, PartialEq)]
pub struct Track {
    pub node: NodeId,
    pub property: u8,
    pub begin: f64,
    pub period: f64,
    pub repeat: f64,
    pub times: Vec<f32>,
    pub values: Vec<f32>,
    pub before: Vec<f32>,
    pub after: Vec<f32>,
}

impl Track {
    fn removal(node: NodeId, property: u8) -> Self {
        Self {
            node,
            property,
            begin: 0.0,
            period: 0.0,
            repeat: 0.0,
            times: Vec::new(),
            values: Vec::new(),
            before: Vec::new(),
            after: Vec::new(),
        }
    }

    pub fn stride(&self) -> usize {
        if self.property == TRANSFORM { 9 } else { 1 }
    }

    pub fn is_removal(&self) -> bool {
        self.times.is_empty()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Exported {
    key: Key,
    size: [f32; 2],
    offset: [f32; 2],
    perspective: Option<Matrix>,
    clock: f64,
}

struct Placement {
    size: [f32; 2],
    offset: [f32; 2],
    perspective: Option<Matrix>,
    motion: Option<Matrix>,
}

fn value_of(style: &ComputedStyle, property: u8, placement: &Placement) -> Vec<f32> {
    if property != TRANSFORM {
        return vec![style.opacity];
    }
    if !style.paint.has_transform() || style.display == Display::Inline {
        return paint::IDENTITY_PROJECTIVE.to_vec();
    }
    let local = paint::full_matrix(&style.paint, placement.size, placement.motion.as_ref());
    let placed = stack::placed(&local, placement.offset, placement.perspective.as_ref());
    let shifted: Projective = paint::project(
        &paint::shift(-placement.offset[0], -placement.offset[1]),
        &placed,
    );
    shifted.to_vec()
}

fn samples(
    span: &Span,
    mut value: impl FnMut(f64) -> Vec<f32>,
) -> (Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>) {
    let count = ((span.period / 1000.0 * SAMPLES_PER_SECOND).ceil() as usize).clamp(2, MAX_SAMPLES);
    let mut points: Vec<(f64, Vec<f32>)> = Vec::with_capacity(count + 1);
    for step in 0..count {
        let at = span.period * step as f64 / count as f64;
        points.push((at, value(span.begin + at)));
    }
    points.push((
        span.period,
        value(span.begin + span.period - EDGE.min(span.period / 2.0)),
    ));
    let mut times: Vec<f32> = Vec::with_capacity(points.len());
    let mut values: Vec<f32> = Vec::with_capacity(points.len() * points[0].1.len());
    for pair in points.windows(2) {
        let ((a_time, a), (b_time, b)) = (&pair[0], &pair[1]);
        times.push((a_time / span.period) as f32);
        values.extend_from_slice(a);
        if a == b {
            continue;
        }
        let middle = value(span.begin + (a_time + b_time) / 2.0);
        if middle != *a && middle != *b {
            continue;
        }
        let (mut low, mut high) = (*a_time, *b_time);
        let mut left = a.clone();
        let mut right = b.clone();
        while high - low > EDGE {
            let mid = (low + high) / 2.0;
            let sampled = value(span.begin + mid);
            if sampled == *a {
                low = mid;
                left = sampled;
            } else {
                high = mid;
                right = sampled;
            }
        }
        let jump = (high / span.period) as f32;
        times.push(jump);
        values.extend_from_slice(&left);
        times.push(jump);
        values.extend_from_slice(&right);
    }
    let (last_time, last) = points.last().expect("sampled");
    times.push((last_time / span.period) as f32);
    values.extend_from_slice(last);
    let before = value(span.begin - EDGE);
    let end = span.end();
    let after = if end.is_finite() {
        value(end + EDGE)
    } else {
        Vec::new()
    };
    (times, values, before, after)
}

impl Core {
    fn in_3d_context(&self, id: NodeId) -> bool {
        let preserves = |id: NodeId| {
            self.styles[id]
                .as_deref()
                .is_some_and(|style| style.paint.preserve_3d)
        };
        preserves(id) || self.tree.node(id).parent.is_some_and(preserves)
    }

    fn placement(&self, id: NodeId) -> Option<Placement> {
        let &index = self.render_index.get(&id)?;
        let node = &self.render[index];
        if node.node != id || node.style_of != id || node.paint != Paint::Box {
            return None;
        }
        if self
            .fragments(id)
            .iter()
            .filter(|fragment| fragment.paint == Paint::Box)
            .count()
            != 1
        {
            return None;
        }
        if self.tree.svg_root(id).is_some_and(|root| root != id) {
            return None;
        }
        Some(Placement {
            size: [node.frame.width, node.frame.height],
            offset: [node.frame.x, node.frame.y],
            perspective: self.perspective_of(index),
            motion: self.style(id).and_then(|style| self.motion(node, style)),
        })
    }

    pub fn compositor(&mut self) -> Vec<Track> {
        self.frame_update();
        let mut current: Vec<((NodeId, u8), Exported, Span)> = Vec::new();
        if !self.animation.frozen() {
            for id in self.animation.targets() {
                if self.styles[id].as_deref().is_some_and(|style| {
                    !style.paint.filters.is_empty() || !style.paint.backdrop.is_empty()
                }) {
                    continue;
                }
                let Some(placement) = self.placement(id) else {
                    continue;
                };
                for property in GROUPS {
                    if property == TRANSFORM && self.in_3d_context(id) {
                        continue;
                    }
                    let Some((span, key)) = self.animation.composited(id, property) else {
                        continue;
                    };
                    current.push((
                        (id, property),
                        Exported {
                            key,
                            size: placement.size,
                            offset: placement.offset,
                            perspective: placement.perspective,
                            clock: self.animation.clock_offset(),
                        },
                        span,
                    ));
                }
            }
        }
        let mut out = Vec::new();
        let stale: Vec<(NodeId, u8)> = self
            .exported
            .keys()
            .filter(|slot| !current.iter().any(|(other, _, _)| other == *slot))
            .copied()
            .collect();
        for (node, property) in stale {
            self.exported.remove(&(node, property));
            out.push(Track::removal(node, property));
        }
        for (slot, exported, span) in current {
            if self.exported.get(&slot) == Some(&exported) {
                continue;
            }
            if let Some(track) = self.track(slot, &exported, span) {
                out.push(track);
                self.exported.insert(slot, exported);
            } else if self.exported.remove(&slot).is_some() {
                out.push(Track::removal(slot.0, slot.1));
            }
        }
        out.sort_by_key(|track| (track.node, track.property));
        self.host_played = self
            .animation
            .targets()
            .into_iter()
            .filter(|&id| {
                self.animation
                    .plays_on_host(id, |group| self.exported.contains_key(&(id, group)))
            })
            .collect();
        out
    }

    fn track(
        &mut self,
        (id, property): (NodeId, u8),
        exported: &Exported,
        span: Span,
    ) -> Option<Track> {
        let motion = self.placement(id).and_then(|placement| placement.motion);
        let placement = Placement {
            size: exported.size,
            offset: exported.offset,
            perspective: exported.perspective,
            motion,
        };
        let parent = self.tree.node(id).parent.filter(|_| id != HTML);
        let initial;
        let parent_style = match parent {
            Some(parent) => self.styles[parent].as_deref()?,
            None => {
                initial = ComputedStyle::initial(&self.env);
                &initial
            }
        };
        let mut sampler = self.animation.sampler(id, parent_style)?;
        let (times, values, before, after) =
            samples(&span, |at| value_of(&sampler.at(at), property, &placement));
        let clock = exported.clock;
        Some(Track {
            node: id,
            property,
            begin: span.begin - clock,
            period: span.period,
            repeat: span.repeat,
            times,
            values,
            before,
            after,
        })
    }
}
