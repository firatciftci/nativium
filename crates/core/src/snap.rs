use crate::tree::NodeId;
use crate::values::{self, Len, Units, serialize_number};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Axis {
    #[default]
    None,
    X,
    Y,
    Block,
    Inline,
    Both,
}

const AXES: [(&str, Axis); 6] = [
    ("none", Axis::None),
    ("x", Axis::X),
    ("y", Axis::Y),
    ("block", Axis::Block),
    ("inline", Axis::Inline),
    ("both", Axis::Both),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Align {
    #[default]
    None,
    Start,
    End,
    Center,
}

const ALIGNS: [(&str, Align); 4] = [
    ("none", Align::None),
    ("start", Align::Start),
    ("end", Align::End),
    ("center", Align::Center),
];

impl Align {
    fn flipped(self, flip: bool) -> Self {
        match self {
            Self::Start if flip => Self::End,
            Self::End if flip => Self::Start,
            other => other,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Snap {
    pub axis: Axis,
    pub mandatory: bool,
    pub align: [Align; 2],
    pub always: bool,
    pub padding: [Option<Len>; 4],
    pub margin: [f32; 4],
}

impl Snap {
    pub fn snaps(&self) -> bool {
        self.axis != Axis::None
    }

    pub fn is_area(&self) -> bool {
        self.align != [Align::None; 2]
    }

    pub fn physical_axes(&self) -> [bool; 2] {
        match self.axis {
            Axis::None => [false, false],
            Axis::X | Axis::Inline => [true, false],
            Axis::Y | Axis::Block => [false, true],
            Axis::Both => [true, true],
        }
    }

    pub fn physical_align(&self, flip_x: bool) -> [Align; 2] {
        let [block, inline] = self.align;
        [inline.flipped(flip_x), block]
    }
}

const SIDES: [&str; 4] = ["top", "right", "bottom", "left"];

fn side(name: &str, prefix: &str) -> Option<usize> {
    let rest = name.strip_prefix(prefix)?;
    SIDES.iter().position(|side| *side == rest)
}

pub fn is_longhand(name: &str) -> bool {
    matches!(
        name,
        "scroll-snap-type" | "scroll-snap-align" | "scroll-snap-stop"
    ) || side(name, "scroll-padding-").is_some()
        || side(name, "scroll-margin-").is_some()
}

fn keyword<T: Copy>(table: &[(&str, T)], word: &str) -> Option<T> {
    table
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(word))
        .map(|(_, value)| *value)
}

fn spelled<T: PartialEq>(table: &[(&'static str, T)], value: &T) -> &'static str {
    table
        .iter()
        .find(|(_, known)| known == value)
        .map_or("none", |(name, _)| *name)
}

pub fn set(snap: &mut Snap, name: &str, value: &str, units: &Units) -> bool {
    let words: Vec<&str> = value.split_ascii_whitespace().collect();
    if let Some(index) = side(name, "scroll-padding-") {
        let parsed = if value == "auto" {
            None
        } else {
            match values::length(value, units) {
                Some(len) if len.px >= 0.0 && len.pct >= 0.0 => Some(len),
                _ => return false,
            }
        };
        snap.padding[index] = parsed;
        return true;
    }
    if let Some(index) = side(name, "scroll-margin-") {
        let Some(len) = values::length(value, units).filter(|_| !value.contains('%')) else {
            return false;
        };
        snap.margin[index] = len.px;
        return true;
    }
    match name {
        "scroll-snap-type" => {
            let (axis, mandatory) = match words.as_slice() {
                [axis] => (keyword(&AXES, axis), Some(false)),
                [axis, strictness] => (
                    keyword(&AXES, axis).filter(|axis| *axis != Axis::None),
                    match strictness.to_ascii_lowercase().as_str() {
                        "mandatory" => Some(true),
                        "proximity" => Some(false),
                        _ => None,
                    },
                ),
                _ => (None, None),
            };
            let (Some(axis), Some(mandatory)) = (axis, mandatory) else {
                return false;
            };
            snap.axis = axis;
            snap.mandatory = mandatory && axis != Axis::None;
            true
        }
        "scroll-snap-align" => {
            let parsed: Option<Vec<Align>> =
                words.iter().map(|word| keyword(&ALIGNS, word)).collect();
            let align = match parsed.as_deref() {
                Some([one]) => [*one, *one],
                Some([block, inline]) => [*block, *inline],
                _ => return false,
            };
            snap.align = align;
            true
        }
        "scroll-snap-stop" => {
            snap.always = match value.to_ascii_lowercase().as_str() {
                "normal" => false,
                "always" => true,
                _ => return false,
            };
            true
        }
        _ => false,
    }
}

pub fn copy(snap: &mut Snap, name: &str, from: &Snap) {
    if let Some(index) = side(name, "scroll-padding-") {
        snap.padding[index] = from.padding[index];
    } else if let Some(index) = side(name, "scroll-margin-") {
        snap.margin[index] = from.margin[index];
    } else {
        match name {
            "scroll-snap-type" => {
                snap.axis = from.axis;
                snap.mandatory = from.mandatory;
            }
            "scroll-snap-align" => snap.align = from.align,
            "scroll-snap-stop" => snap.always = from.always,
            _ => {}
        }
    }
}

pub fn css_value(snap: &Snap, name: &str) -> Option<String> {
    if let Some(index) = side(name, "scroll-padding-") {
        return Some(snap.padding[index].map_or_else(|| "auto".to_owned(), Len::css));
    }
    if let Some(index) = side(name, "scroll-margin-") {
        return Some(format!("{}px", serialize_number(snap.margin[index])));
    }
    Some(match name {
        "scroll-snap-type" if snap.mandatory => format!("{} mandatory", name_of_axis(snap.axis)),
        "scroll-snap-type" => name_of_axis(snap.axis).to_owned(),
        "scroll-snap-align" => {
            let [block, inline] = snap.align.map(|align| spelled(&ALIGNS, &align));
            if block == inline {
                block.to_owned()
            } else {
                format!("{block} {inline}")
            }
        }
        "scroll-snap-stop" => if snap.always { "always" } else { "normal" }.to_owned(),
        _ => return None,
    })
}

fn name_of_axis(axis: Axis) -> &'static str {
    spelled(&AXES, &axis)
}

#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

type Range = (f32, f32);

impl Rect {
    fn start(&self, axis: usize) -> f32 {
        if axis == 0 { self.x } else { self.y }
    }

    fn size(&self, axis: usize) -> f32 {
        if axis == 0 { self.width } else { self.height }
    }

    fn end(&self, axis: usize) -> f32 {
        self.start(axis) + self.size(axis)
    }

    fn range(&self, axis: usize) -> Range {
        (self.start(axis), self.end(axis))
    }

    fn union(&self, other: &Self) -> Self {
        let x = self.x.min(other.x);
        let y = self.y.min(other.y);
        Self {
            x,
            y,
            width: self.end(0).max(other.end(0)) - x,
            height: self.end(1).max(other.end(1)) - y,
        }
    }
}

fn bounded(point: f32, range: Option<Range>) -> bool {
    range.is_some_and(|(start, end)| start <= point && point <= end)
}

fn contains(outer: Range, inner: Range) -> bool {
    outer.0 <= inner.0 && inner.1 <= outer.1
}

#[derive(Clone, Debug, PartialEq)]
pub struct Area {
    pub id: NodeId,
    pub rect: Rect,
    pub align: [Align; 2],
    pub always: bool,
    pub parent: Option<usize>,
    pub focus_within: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Container {
    pub axes: [bool; 2],
    pub mandatory: bool,
    pub rect: Rect,
    pub max: [f32; 2],
    pub areas: Vec<Area>,
    pub targeted: Option<NodeId>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Data {
    pub container: Container,
    pub min: [f32; 2],
    pub page: [f32; 2],
    pub targets: [Option<NodeId>; 2],
}

#[derive(Clone, Copy, Debug)]
pub enum Strategy {
    End {
        current: [f32; 2],
        scrolled: [bool; 2],
        prioritize: bool,
    },
    Direction {
        current: [f32; 2],
        step: [f32; 2],
        distance: bool,
        min: [f32; 2],
        max: [f32; 2],
        always_only: bool,
        fractional: bool,
    },
}

const PAGE_FRACTION: f32 = 0.875;
const PAGE_SNAP_FRACTION: f32 = 0.4;

impl Strategy {
    pub fn end(current: [f32; 2], scrolled: [bool; 2]) -> Self {
        Self::End {
            current,
            scrolled,
            prioritize: false,
        }
    }

    pub fn target(current: [f32; 2]) -> Self {
        Self::End {
            current,
            scrolled: [true, true],
            prioritize: true,
        }
    }

    pub fn direction(current: [f32; 2], step: [f32; 2], fractional: bool) -> Self {
        Self::Direction {
            current,
            step,
            distance: false,
            min: [0.0; 2],
            max: [0.0; 2],
            always_only: false,
            fractional,
        }
    }

    pub fn displacement(current: [f32; 2], step: [f32; 2], fractional: bool) -> Self {
        Self::Direction {
            current,
            step,
            distance: true,
            min: [0.0; 2],
            max: [f32::MAX; 2],
            always_only: false,
            fractional,
        }
    }

    pub fn page(current: [f32; 2], direction: [f32; 2], page: [f32; 2], fractional: bool) -> Self {
        let length = |size: f32| size.trunc().max(0.0);
        let step = |size: f32| {
            let size = length(size);
            (size * PAGE_FRACTION).trunc().max(1.0)
        };
        let least = |size: f32| (length(size) * PAGE_SNAP_FRACTION).trunc().max(1.0);
        let most = |size: f32| length(size).max(1.0);
        Self::Direction {
            current,
            step: [0, 1].map(|axis| direction[axis] * step(page[axis])),
            distance: true,
            min: [0, 1].map(|axis| direction[axis] * least(page[axis])),
            max: [0, 1].map(|axis| {
                if direction[axis] == 0.0 {
                    f32::MAX
                } else {
                    direction[axis] * most(page[axis])
                }
            }),
            always_only: false,
            fractional,
        }
    }

    fn current(&self) -> [f32; 2] {
        match *self {
            Self::End { current, .. } | Self::Direction { current, .. } => current,
        }
    }

    fn should_snap(&self, axis: usize) -> bool {
        match self {
            Self::End { scrolled, .. } => scrolled[axis],
            Self::Direction { step, .. } => step[axis] != 0.0,
        }
    }

    fn intended(&self) -> [f32; 2] {
        match *self {
            Self::End { current, .. } => current,
            Self::Direction { current, step, .. } => [current[0] + step[0], current[1] + step[1]],
        }
    }

    fn base(&self) -> [f32; 2] {
        match *self {
            Self::Direction {
                current,
                distance: false,
                ..
            } => current,
            _ => self.intended(),
        }
    }

    fn is_preferred(&self, axis: usize, position: f32) -> bool {
        match self {
            Self::End { .. } => true,
            Self::Direction {
                current, min, max, ..
            } => {
                let delta = (position - current[axis]).abs();
                delta >= min[axis].abs() && delta <= max[axis].abs()
            }
        }
    }

    fn is_valid_position(&self, axis: usize, position: f32) -> bool {
        match self {
            Self::End { scrolled, .. } => scrolled[axis],
            Self::Direction {
                current,
                step,
                fractional,
                ..
            } => {
                let mut delta = position - current[axis];
                if !fractional {
                    delta = if delta > 0.0 {
                        delta.floor()
                    } else {
                        delta.ceil()
                    };
                }
                (step[axis] > 0.0 && delta > 0.0) || (step[axis] < 0.0 && delta < 0.0)
            }
        }
    }

    fn is_valid_area(&self, axis: usize, area: &Area) -> bool {
        area.align[axis] != Align::None
            && match self {
                Self::End { .. } => true,
                Self::Direction { always_only, .. } => !always_only || area.always,
            }
    }

    fn has_direction(&self) -> bool {
        matches!(self, Self::Direction { .. })
    }

    fn prioritize(&self) -> bool {
        matches!(
            self,
            Self::End {
                prioritize: true,
                ..
            }
        )
    }

    fn fractional(&self) -> bool {
        matches!(
            self,
            Self::Direction {
                fractional: true,
                ..
            }
        )
    }

    fn pick_best(&self, closest: Option<Found>, covering: Option<Found>) -> Option<Found> {
        let (closest, covering) = match (closest, covering) {
            (closest, None) => return closest,
            (None, covering) => return covering,
            (Some(closest), Some(covering)) => (closest, covering),
        };
        match *self {
            Self::End { .. } => Some(covering),
            _ if closest.area == covering.area => Some(covering),
            Self::Direction {
                step,
                distance: false,
                ..
            } if ((step[0] > 0.0 || step[1] > 0.0) && closest.offset < covering.offset)
                || ((step[0] < 0.0 || step[1] < 0.0) && closest.offset > covering.offset) =>
            {
                Some(closest)
            }
            Self::Direction { .. } => Some(covering),
        }
    }
}

#[derive(Clone, Copy, Debug)]
struct Found {
    offset: f32,
    axis: usize,
    port: Range,
    max_visible: f32,
    rect: Option<Rect>,
    area: Option<usize>,
    covered: Option<Range>,
    alternative: Option<(usize, f32)>,
}

impl Found {
    fn visible(&self) -> Option<Range> {
        let Some(rect) = self.rect else {
            return Some((0.0, self.max_visible));
        };
        let (start, end) = rect.range(1 - self.axis);
        let low = (start - self.port.1).max(0.0);
        let high = (end - self.port.0).min(self.max_visible);
        (low <= high).then_some((low, high))
    }
}

fn mutual(a: &Found, b: &Found) -> bool {
    bounded(b.offset, a.visible()) && bounded(a.offset, b.visible())
}

#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct Landing {
    pub position: Option<[f32; 2]>,
    pub targets: [Option<NodeId>; 2],
}

struct Search {
    closest: Option<Found>,
    covering: Option<Found>,
    preferred: bool,
    smallest: f32,
}

impl Container {
    fn proximity(&self) -> [f32; 2] {
        if self.mandatory {
            [f32::MAX; 2]
        } else {
            [0, 1].map(|axis| crate::device::trunc_unit(self.rect.size(axis) / 3.0))
        }
    }

    fn id(&self, found: &Found) -> Option<NodeId> {
        found.area.map(|index| self.areas[index].id)
    }

    fn is_focused(&self, found: &Found) -> bool {
        found
            .area
            .is_some_and(|index| self.areas[index].focus_within)
    }

    fn is_targeted(&self, found: &Found) -> bool {
        self.targeted.is_some() && self.id(found) == self.targeted
    }

    pub fn find(&self, strategy: &Strategy, targets: [Option<NodeId>; 2]) -> Landing {
        let mut landing = Landing::default();
        let base = strategy.base();
        let snap = [0, 1].map(|axis| strategy.should_snap(axis) && self.axes[axis]);
        if !snap[0] && !snap[1] {
            landing.targets = [0, 1].map(|axis| targets[axis].filter(|_| self.axes[axis]));
            return landing;
        }
        let mut selected: [Option<Found>; 2] = [None, None];
        for axis in 0..2 {
            if !snap[axis] {
                continue;
            }
            let cross = 1 - axis;
            let initial = Found {
                offset: base[cross].clamp(0.0, self.max[cross]),
                axis: cross,
                port: self.rect.range(axis),
                max_visible: self.max[axis],
                rect: None,
                area: None,
                covered: None,
                alternative: None,
            };
            if strategy.prioritize()
                && let Some(target) = targets[axis]
            {
                selected[axis] = self.target_result(strategy, axis, &initial, target);
            }
            if selected[axis].is_none() {
                selected[axis] = self.closest_valid(axis, strategy, &initial);
            }
        }
        if selected.iter().all(Option::is_none) {
            if snap == [true, true]
                && !strategy.has_direction()
                && let Some(found) = self.mutual_snap(strategy)
            {
                return found;
            }
            return landing;
        }
        if snap == [true, true] {
            let follow_x = match selected {
                [Some(x), Some(y)] if mutual(&x, &y) => None,
                [Some(x), Some(y)] => Some(self.follow_x(strategy, &x, &y, targets)),
                [None, Some(_)] => Some(false),
                _ => Some(true),
            };
            match (follow_x, selected) {
                (Some(true), [Some(x), _]) => selected[1] = self.closest_valid(1, strategy, &x),
                (Some(false), [_, Some(y)]) => selected[0] = self.closest_valid(0, strategy, &y),
                _ => {}
            }
        }
        let current = strategy.current();
        if let [x, Some(y)] = &mut selected {
            self.select_alternative(y, x.as_ref(), current[0]);
        }
        if let [Some(x), y] = &mut selected {
            self.select_alternative(x, y.as_ref(), current[1]);
        }
        let mut position = current;
        for axis in 0..2 {
            if targets[axis].is_some_and(|id| self.areas.iter().any(|area| area.id == id)) {
                landing.targets[axis] = targets[axis];
            }
            if let Some(found) = &selected[axis] {
                position[axis] = found.offset;
                landing.targets[axis] = self.id(found);
            }
        }
        landing.position = Some(position);
        landing
    }

    fn follow_x(
        &self,
        strategy: &Strategy,
        x: &Found,
        y: &Found,
        targets: [Option<NodeId>; 2],
    ) -> bool {
        if strategy.prioritize() {
            if targets[0].is_none() || targets[1].is_none() {
                return targets[1].is_none();
            }
            if self.is_focused(x) || self.is_focused(y) {
                return self.is_focused(x);
            }
            return self.is_targeted(x);
        }
        let base = strategy.base();
        (x.offset - base[0]).abs() <= (y.offset - base[1]).abs()
    }

    fn mutual_snap(&self, strategy: &Strategy) -> Option<Landing> {
        let current = strategy.current();
        let intended = strategy.intended();
        let proximity = self.proximity();
        let mut smallest = [f32::MAX; 2];
        let mut best = None;
        for (index, area) in self.areas.iter().enumerate() {
            if !strategy.is_valid_area(0, area) || !strategy.is_valid_area(1, area) {
                continue;
            }
            let found = [0, 1].map(|axis| self.search_result(axis, index, intended[axis], true));
            let delta = [0, 1].map(|axis| found[axis].offset - current[axis]);
            if delta[0].abs() > proximity[0] || delta[1].abs() > proximity[1] {
                continue;
            }
            let distance = [0, 1].map(|axis| {
                let size = self.rect.size(axis);
                if delta[axis] < 0.0 {
                    -delta[axis]
                } else if delta[axis] > size {
                    delta[axis] - size
                } else {
                    0.0
                }
            });
            if distance[1] < smallest[1]
                || (distance[1] == smallest[1] && distance[0] < smallest[0])
            {
                smallest = distance;
                best = Some(Landing {
                    position: Some([found[0].offset, found[1].offset]),
                    targets: [self.id(&found[0]), self.id(&found[1])],
                });
            }
        }
        best
    }

    fn target_result(
        &self,
        strategy: &Strategy,
        axis: usize,
        cross: &Found,
        target: NodeId,
    ) -> Option<Found> {
        let index = self
            .areas
            .iter()
            .position(|area| area.id == target && strategy.is_valid_area(axis, area))?;
        let area = &self.areas[index];
        let aligned = self.search_result(axis, index, strategy.intended()[axis], true);
        if !self.can_cover(axis, area) {
            return Some(aligned);
        }
        self.search(axis, strategy, cross, true, Some(area.rect.range(axis)))
            .or(Some(aligned))
    }

    fn closest_valid(&self, axis: usize, strategy: &Strategy, cross: &Found) -> Option<Found> {
        let mut result = self.search(axis, strategy, cross, true, None);
        let current = strategy.current();
        if let (Some(found), Strategy::Direction { .. }) = (result, strategy) {
            let intended = strategy.intended();
            let must = Strategy::Direction {
                current,
                step: [intended[0] - current[0], intended[1] - current[1]],
                distance: false,
                min: [0.0; 2],
                max: [0.0; 2],
                always_only: true,
                fractional: strategy.fractional(),
            };
            result = match self.search(axis, &must, cross, false, None) {
                Some(stop)
                    if (stop.offset - current[axis]).abs()
                        < (found.offset - current[axis]).abs() =>
                {
                    Some(stop)
                }
                _ => Some(found),
            };
        }
        if result.is_some() || !self.mandatory || !strategy.has_direction() {
            return result;
        }
        let relaxed = Strategy::end(current, [0, 1].map(|axis| strategy.should_snap(axis)));
        self.search(axis, &relaxed, cross, true, None)
    }

    fn can_cover(&self, axis: usize, area: &Area) -> bool {
        area.rect.size(axis) >= self.rect.size(axis)
    }

    fn is_descendant(&self, index: usize, ancestor: Option<usize>) -> bool {
        let mut current = self.areas[index].parent;
        while let Some(parent) = current {
            if Some(parent) == ancestor {
                return true;
            }
            current = self.areas[parent].parent;
        }
        false
    }

    fn search(
        &self,
        axis: usize,
        strategy: &Strategy,
        cross: &Found,
        consider_covering: bool,
        active: Option<Range>,
    ) -> Option<Found> {
        let intended = strategy.intended()[axis];
        let proximity = self.proximity()[axis];
        let mut search = Search {
            closest: None,
            covering: None,
            preferred: false,
            smallest: proximity,
        };
        let cover = |search: &mut Search, found: Found| {
            if !mutual(&found, cross) {
                return;
            }
            let focused = self.is_focused(&found);
            match &mut search.covering {
                Some(existing) => {
                    if let (Some(rect), Some(other)) = (&mut existing.rect, found.rect) {
                        *rect = rect.union(&other);
                    }
                    if focused {
                        existing.area = found.area;
                    }
                }
                None => search.covering = Some(found),
            }
        };
        for (index, area) in self.areas.iter().enumerate() {
            if !strategy.is_valid_area(axis, area) {
                continue;
            }
            if let Some(range) = active {
                let (start, end) = area.rect.range(axis);
                if end < range.0 || start >= range.1 {
                    continue;
                }
            }
            let candidate = self.search_result(axis, index, intended, false);
            if candidate.covered.is_some() {
                if candidate.offset == intended {
                    if consider_covering {
                        cover(&mut search, candidate);
                    }
                } else {
                    self.evaluate(&mut search, axis, strategy, cross, candidate, index);
                }
                continue;
            }
            self.evaluate(&mut search, axis, strategy, cross, candidate, index);
            if consider_covering
                && self.can_cover(axis, area)
                && let Some(mut covering) = self.covering(index, axis, &candidate, intended)
            {
                covering.rect = Some(area.rect);
                if covering.offset == intended {
                    cover(&mut search, covering);
                } else {
                    self.evaluate(&mut search, axis, strategy, cross, covering, index);
                }
            }
        }
        strategy.pick_best(search.closest, search.covering)
    }

    fn evaluate(
        &self,
        search: &mut Search,
        axis: usize,
        strategy: &Strategy,
        cross: &Found,
        candidate: Found,
        index: usize,
    ) {
        if !mutual(&candidate, cross) || !strategy.is_valid_position(axis, candidate.offset) {
            return;
        }
        let distance = (candidate.offset - strategy.base()[axis]).abs();
        if distance > self.proximity()[axis] {
            return;
        }
        let preferred = strategy.is_preferred(axis, candidate.offset);
        if search.preferred && !preferred {
            return;
        }
        if distance > search.smallest && (search.preferred || !preferred) {
            return;
        }
        let focused = self.is_focused(&candidate);
        if distance < search.smallest || (preferred && (!search.preferred || focused)) {
            search.smallest = distance;
            search.closest = Some(candidate);
            search.preferred = preferred;
        } else if let Some(closest) = search.closest.as_mut().filter(|c| !self.is_focused(c)) {
            if self.is_targeted(closest) {
                return;
            }
            if self.is_targeted(&candidate)
                || (candidate.offset == closest.offset && self.is_descendant(index, closest.area))
            {
                search.smallest = distance;
                search.closest = Some(candidate);
                search.preferred = preferred;
            } else if self.axes == [true, true]
                && !self.areas[index].align.contains(&Align::None)
                && preferred == search.preferred
            {
                self.update_alternative(closest, index, strategy.base()[1 - axis]);
            }
        }
    }

    fn update_alternative(&self, current: &mut Found, index: usize, base: f32) {
        let cross = 1 - current.axis;
        if current.alternative.is_none()
            && let Some(area) = current.area
            && !self.areas[area].align.contains(&Align::None)
        {
            current.alternative = Some((area, self.search_result(cross, area, base, true).offset));
        }
        let offset = self.search_result(cross, index, base, true).offset;
        if let Some((alternative, existing)) = current.alternative {
            let distance = (base - offset).abs();
            let known = (base - existing).abs();
            if distance > known
                || (distance == known && !self.is_descendant(index, Some(alternative)))
            {
                return;
            }
        }
        current.alternative = Some((index, offset));
    }

    fn select_alternative(&self, selection: &mut Found, cross: Option<&Found>, current: f32) {
        let Some((area, offset)) = selection.alternative else {
            return;
        };
        let reference = cross.map_or_else(
            || current.clamp(0.0, self.max[1 - selection.axis]),
            |cross| cross.offset,
        );
        if (reference - offset).abs() <= 1.0 {
            selection.area = Some(area);
        }
    }

    fn search_result(
        &self,
        axis: usize,
        index: usize,
        intended: f32,
        include_covering: bool,
    ) -> Found {
        let area = &self.areas[index];
        let port = self.rect;
        let offset = match area.align[axis] {
            Align::Start | Align::None => area.rect.start(axis) - port.start(axis),
            Align::Center => {
                area.rect.start(axis) + area.rect.size(axis) / 2.0
                    - (port.start(axis) + port.size(axis) / 2.0)
            }
            Align::End => area.rect.end(axis) - port.end(axis),
        };
        let cross = 1 - axis;
        let result = Found {
            offset: offset.clamp(0.0, self.max[axis].max(0.0)),
            axis,
            port: port.range(cross),
            max_visible: self.max[cross],
            rect: Some(area.rect),
            area: Some(index),
            covered: None,
            alternative: None,
        };
        if self.can_cover(axis, area)
            && let Some(covering) = self.covering(index, axis, &result, intended)
            && let Some((start, end)) = covering.covered
        {
            let inside = start < result.offset && result.offset < end;
            if (include_covering && covering.offset == intended) || inside {
                return Found {
                    rect: Some(area.rect),
                    ..covering
                };
            }
        }
        result
    }

    fn covering(&self, index: usize, axis: usize, aligned: &Found, intended: f32) -> Option<Found> {
        let area = &self.areas[index];
        let cross = 1 - axis;
        let padding = self.rect.start(axis);
        let size = self.rect.size(axis);
        let area_range = area.rect.range(axis);
        let area_cross = area.rect.range(cross);
        let preferred = (intended + padding, intended + padding + size);
        let mut backward = area_range;
        let mut middle = area_range;
        let mut forward = area_range;
        let two_axes = self.axes == [true, true];
        let cross_size = self.rect.size(cross);
        for intruder in &self.areas {
            if intruder.align[axis] == Align::None {
                continue;
            }
            let range = intruder.rect.range(axis);
            let intruder_cross = intruder.rect.range(cross);
            let gap = (intruder_cross.0 - area_cross.1).max(area_cross.0 - intruder_cross.1);
            let disjoint = if two_axes {
                gap >= 0.0
            } else {
                gap >= cross_size
            };
            if range.0 >= area_range.1 || range.1 <= area_range.0 || disjoint {
                continue;
            }
            if range.0 <= area_range.0 && range.1 >= area_range.1 {
                continue;
            }
            if range.1 < preferred.0 {
                backward.0 = backward.0.max(range.1);
            } else {
                backward.1 = backward.1.min(range.0);
            }
            if range.0 > preferred.1 {
                forward.1 = forward.1.min(range.0);
            } else {
                forward.0 = forward.0.max(range.1);
            }
            if contains(range, preferred) || contains(preferred, range) {
                middle = (0.0, 0.0);
            } else if range.0 <= preferred.0 {
                middle.0 = middle.0.max(range.1);
            } else {
                middle.1 = middle.1.min(range.0);
            }
        }
        let dodge = |dodging: Range| -> Option<Found> {
            if dodging.0 >= dodging.1 {
                return None;
            }
            let low = dodging.0 - padding;
            let high = dodging.1 - padding - size;
            if high > low {
                return Some(Found {
                    offset: intended.clamp(low, high),
                    covered: Some((low, high)),
                    ..*aligned
                });
            }
            let offset = match area.align[axis] {
                Align::Center => f32::midpoint(low, high),
                Align::End => high,
                Align::Start | Align::None => low,
            };
            let low = area_range.0 - padding;
            let high = area_range.1 - padding - size;
            (high >= low).then(|| Found {
                offset: offset.clamp(low, high),
                ..*aligned
            })
        };
        if let Some(found) = dodge(middle) {
            return Some(found);
        }
        match (dodge(backward), dodge(forward)) {
            (Some(back), Some(front)) => Some(
                if (back.offset - intended).abs() < (front.offset - intended).abs() {
                    back
                } else {
                    front
                },
            ),
            (back, front) => back.or(front),
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub enum Request {
    End([bool; 2]),
    Target,
    Direction([f32; 2], bool),
    Displacement([f32; 2], bool),
    Page([f32; 2], bool),
}

impl Request {
    pub fn strategy(self, current: [f32; 2], page: [f32; 2]) -> Strategy {
        match self {
            Self::End(scrolled) => Strategy::end(current, scrolled),
            Self::Target => Strategy::target(current),
            Self::Direction(step, fractional) => Strategy::direction(current, step, fractional),
            Self::Displacement(step, fractional) => {
                Strategy::displacement(current, step, fractional)
            }
            Self::Page(direction, fractional) => {
                Strategy::page(current, direction, page, fractional)
            }
        }
    }
}

#[derive(Clone, Debug)]
pub struct Resnapped {
    pub id: NodeId,
    pub landing: Landing,
    pub deferred: bool,
    pub removed: bool,
}

#[derive(Clone, Debug, Default)]
pub struct State {
    pub container: Option<Container>,
    pub targets: [Option<NodeId>; 2],
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area(id: NodeId, y: f32, height: f32) -> Area {
        Area {
            id,
            rect: Rect {
                x: 0.0,
                y,
                width: 100.0,
                height,
            },
            align: [Align::None, Align::Start],
            always: false,
            parent: None,
            focus_within: false,
        }
    }

    fn column(heights: &[f32], mandatory: bool) -> Container {
        let mut y = 0.0;
        let mut areas = Vec::new();
        for (index, height) in heights.iter().enumerate() {
            areas.push(area(index as NodeId + 10, y, *height));
            y += height;
        }
        Container {
            axes: [false, true],
            mandatory,
            rect: Rect {
                x: 0.0,
                y: 0.0,
                width: 100.0,
                height: 100.0,
            },
            max: [0.0, y - 100.0],
            areas,
            targeted: None,
        }
    }

    fn land(container: &Container, strategy: Strategy) -> Option<[f32; 2]> {
        container.find(&strategy, [None, None]).position
    }

    fn pairs() -> Container {
        let mut container = column(&[70.0; 4], true);
        let mut areas = Vec::new();
        for (index, row) in container.areas.iter().enumerate() {
            for column in 0..2 {
                let mut area = row.clone();
                area.id = (index * 2 + column) as NodeId + 10;
                area.rect.x = column as f32 * 50.0;
                area.rect.width = 50.0;
                areas.push(area);
            }
        }
        container.areas = areas;
        container
    }

    #[test]
    fn aligned_areas_prefer_the_focused_then_the_targeted_one() {
        let mut container = pairs();
        let strategy = Strategy::end([0.0, 70.0], [false, true]);
        assert_eq!(container.find(&strategy, [None, None]).targets[1], Some(12));
        container.targeted = Some(13);
        assert_eq!(container.find(&strategy, [None, None]).targets[1], Some(13));
        container.areas[2].focus_within = true;
        assert_eq!(container.find(&strategy, [None, None]).targets[1], Some(12));
        container.targeted = None;
        container.areas[2].focus_within = false;
        container.areas[3].focus_within = true;
        assert_eq!(container.find(&strategy, [None, None]).targets[1], Some(13));
    }

    #[test]
    fn end_position_picks_the_nearest_area() {
        let container = column(&[60.0; 6], true);
        assert_eq!(
            land(&container, Strategy::end([0.0, 100.0], [false, true])),
            Some([0.0, 120.0])
        );
        assert_eq!(
            land(&container, Strategy::end([0.0, 80.0], [false, true])),
            Some([0.0, 60.0])
        );
        let found = container.find(&Strategy::end([0.0, 80.0], [false, true]), [None, None]);
        assert_eq!(found.targets, [None, Some(11)]);
        assert_eq!(
            land(&container, Strategy::end([0.0, 100.0], [true, false])),
            None
        );
    }

    #[test]
    fn proximity_snaps_only_within_a_third_of_the_snapport() {
        let container = column(&[90.0; 4], false);
        assert_eq!(
            land(&container, Strategy::end([0.0, 20.0], [false, true])),
            Some([0.0, 0.0])
        );
        assert_eq!(
            land(&container, Strategy::end([0.0, 45.0], [false, true])),
            None
        );
    }

    #[test]
    fn displacement_moves_forward_and_honors_snap_stop() {
        let mut container = column(&[60.0; 6], true);
        assert_eq!(
            land(
                &container,
                Strategy::displacement([0.0, 0.0], [0.0, 10.0], false)
            ),
            Some([0.0, 60.0])
        );
        assert_eq!(
            land(
                &container,
                Strategy::displacement([0.0, 0.0], [0.0, 170.0], false)
            ),
            Some([0.0, 180.0])
        );
        container.areas[1].always = true;
        assert_eq!(
            land(
                &container,
                Strategy::displacement([0.0, 0.0], [0.0, 170.0], false)
            ),
            Some([0.0, 60.0])
        );
        assert_eq!(
            land(&container, Strategy::end([0.0, 170.0], [false, true])),
            Some([0.0, 180.0])
        );
    }

    #[test]
    fn direction_falls_back_to_the_end_position_when_mandatory() {
        let container = column(&[60.0; 6], true);
        assert_eq!(
            land(
                &container,
                Strategy::direction([0.0, 260.0], [0.0, 40.0], false)
            ),
            Some([0.0, 260.0])
        );
        assert_eq!(
            land(
                &container,
                Strategy::direction([0.0, 120.0], [0.0, -40.0], false)
            ),
            Some([0.0, 60.0])
        );
    }

    #[test]
    fn a_large_area_covers_the_snapport_between_its_edges() {
        let container = column(&[50.0, 300.0, 50.0, 50.0], true);
        assert_eq!(
            land(&container, Strategy::end([0.0, 120.0], [false, true])),
            Some([0.0, 120.0])
        );
        assert_eq!(
            land(&container, Strategy::end([0.0, 290.0], [false, true])),
            Some([0.0, 250.0])
        );
        assert_eq!(
            land(
                &container,
                Strategy::displacement([0.0, 0.0], [0.0, 150.0], false)
            ),
            Some([0.0, 150.0])
        );
    }

    #[test]
    fn padding_shrinks_the_snapport() {
        let mut container = column(&[60.0; 6], true);
        container.rect.y = 20.0;
        container.rect.height = 80.0;
        assert_eq!(
            land(&container, Strategy::end([0.0, 50.0], [false, true])),
            Some([0.0, 40.0])
        );
    }

    #[test]
    fn layout_changes_keep_the_previous_target() {
        let container = column(&[60.0; 6], true);
        let found = container.find(&Strategy::target([0.0, 30.0]), [None, Some(12)]);
        assert_eq!(found.position, Some([0.0, 120.0]));
        assert_eq!(found.targets, [None, Some(12)]);
    }

    #[test]
    fn page_scrolls_prefer_most_of_a_page() {
        let container = column(&[30.0; 10], true);
        assert_eq!(
            land(
                &container,
                Strategy::page([0.0, 0.0], [0.0, 1.0], [100.0, 100.0], false)
            ),
            Some([0.0, 90.0])
        );
    }

    #[test]
    fn parses_and_serializes_like_chromium() {
        let units = Units::viewport([390.0, 844.0], 16.0);
        let mut snap = Snap::default();
        assert!(set(&mut snap, "scroll-snap-type", "both proximity", &units));
        assert_eq!(
            css_value(&snap, "scroll-snap-type").as_deref(),
            Some("both")
        );
        assert!(set(
            &mut snap,
            "scroll-snap-type",
            "inline mandatory",
            &units
        ));
        assert_eq!(
            css_value(&snap, "scroll-snap-type").as_deref(),
            Some("inline mandatory")
        );
        assert!(!set(&mut snap, "scroll-snap-type", "mandatory", &units));
        assert!(!set(
            &mut snap,
            "scroll-snap-type",
            "none mandatory",
            &units
        ));
        assert!(set(&mut snap, "scroll-snap-align", "center center", &units));
        assert_eq!(
            css_value(&snap, "scroll-snap-align").as_deref(),
            Some("center")
        );
        assert!(set(&mut snap, "scroll-snap-align", "none start", &units));
        assert_eq!(
            css_value(&snap, "scroll-snap-align").as_deref(),
            Some("none start")
        );
        assert!(!set(&mut snap, "scroll-snap-align", "left", &units));
        assert!(!set(&mut snap, "scroll-margin-top", "10%", &units));
        assert!(set(&mut snap, "scroll-margin-top", "-5px", &units));
        assert!(!set(&mut snap, "scroll-padding-top", "-5px", &units));
        assert!(set(&mut snap, "scroll-padding-top", "10%", &units));
        assert_eq!(
            css_value(&snap, "scroll-padding-top").as_deref(),
            Some("10%")
        );
    }
}
