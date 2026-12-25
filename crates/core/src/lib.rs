pub mod a11y;
mod anchor;
pub mod anchored;
pub mod animation;
mod apple;
mod bsp;
pub mod canvas;
pub mod capability;
pub mod codec;
pub mod compositor;
pub mod computed;
pub mod container;
pub mod contour;
pub mod csp;
pub mod css;
pub mod cssom;
pub mod decoration;
pub mod device;
pub mod ffi;
pub mod font;
pub mod generated;
pub mod glyph;
pub mod grid;
mod initial;
mod invalidation;
pub mod keepalive;
pub mod layout;
mod letter;
mod line;
pub mod local_fonts;
mod markup;
pub mod mask;
pub mod motion;
pub mod motion_path;
pub mod multicol;
mod offset;
pub mod page;
pub mod paint;
pub mod palette;
pub mod parts;
pub mod pin;
pub mod ports;
mod pseudo;
mod reconcile;
pub mod reference;
pub mod resizer;
pub mod script_fonts;
mod scroll_markers;
pub mod select;
mod selection;
pub mod shape;
pub mod snap;
pub mod stack;
pub mod style;
pub mod svg;
mod svg_geometry;
pub mod svg_image;
mod svg_path;
pub mod svg_text;
pub mod tap;
pub mod text;
pub mod theme;
pub mod timeline;
pub mod timing;
pub mod tracks;
pub mod tree;
pub mod typography;
pub mod values;
pub mod variant;
pub mod vars;
pub mod vector;
mod view_transition;
pub mod viewport;
mod web_fonts;

use std::rc::Rc;

use layout::{Frame, Layout, LayoutState, RenderNode, SurfaceSpec};
use style::{ComputedStyle, Display, Env, Reach, Styler};
use taffy::style::Overflow;
use text::TextMeasurer;
use tree::{Element, HTML, Kind, Namespace, NodeId, State, Tree};

pub mod op {
    pub const CREATE_ELEMENT: u32 = 1;
    pub const CREATE_TEXT: u32 = 2;
    pub const CREATE_COMMENT: u32 = 3;
    pub const CREATE_FRAGMENT: u32 = 4;
    pub const INSERT: u32 = 5;
    pub const REMOVE: u32 = 6;
    pub const SET_TEXT: u32 = 7;
    pub const SET_ATTR: u32 = 8;
    pub const REMOVE_ATTR: u32 = 9;
    pub const SET_STATE: u32 = 10;
    pub const ADD_SHEET: u32 = 11;
    pub const REMOVE_SHEET: u32 = 12;
    pub const DESTROY: u32 = 13;
    pub const SET_NATURAL_SIZE: u32 = 14;
    pub const SET_BASE_URL: u32 = 15;
    pub const SET_TITLE: u32 = 16;
    pub const SET_LABEL: u32 = 17;
    pub const ADD_SCOPED_SHEET: u32 = 18;
    pub const ATTACH_SHADOW: u32 = 19;
    pub const ASSIGN_SLOT: u32 = 20;
    pub const SET_CUSTOM_STATES: u32 = 21;
    pub const SET_DEFAULT_ARIA: u32 = 22;
    pub const SET_TOP_LAYER: u32 = 23;
    pub const CREATE_ELEMENT_NS: u32 = 24;
    pub const SET_INTRINSIC_SIZE: u32 = 25;
    pub const ATTACH_FRAME: u32 = 26;
    pub const SET_ARIA_ELEMENTS: u32 = 27;
    pub const SET_ORIENTATION: u32 = 28;
    pub const RECONCILE: u32 = 29;
    pub const NONE: u32 = u32::MAX;
}

pub const SURFACE: &str = "data-nativium-surface";
pub const NATIVE_VIEW: &str = "data-nativium-view";

pub type ViewMeasure = Box<dyn Fn(NodeId, [Option<f32>; 2], [f32; 2], f32) -> Option<[f32; 2]>>;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Surface {
    pub width: f32,
    pub insets: [f32; 4],
}

const CONTAINER_PASSES: usize = 4;
const SYSTEM_SHEET: u32 = u32::MAX - 2;
const SHARED_STYLES: usize = 16;
pub(crate) const RESTYLE_SELF: u8 = 1;
const RESTYLE_SUBTREE: u8 = 2;
const RESTYLE_DESCENDANTS: u8 = 4;
const RESTYLE_ANIMATION: u8 = 8;

const PSEUDO_STATES: [(u32, &str); 4] = [
    (State::HOVER, "hover"),
    (State::ACTIVE, "active"),
    (State::FOCUS, "focus"),
    (State::FOCUS_VISIBLE, "focus-visible"),
];

const STATE_ATTRIBUTES: &[&str] = &[
    "disabled",
    "checked",
    "placeholder",
    "value",
    "href",
    "type",
    "readonly",
    "contenteditable",
    "required",
    "open",
    "dir",
    "lang",
    "cellpadding",
    "border",
    "multiple",
    "size",
    "label",
    "selected",
    "form",
];

fn arity(code: u32) -> Option<usize> {
    Some(match code {
        op::CREATE_COMMENT
        | op::CREATE_FRAGMENT
        | op::REMOVE
        | op::REMOVE_SHEET
        | op::DESTROY
        | op::SET_BASE_URL
        | op::SET_TOP_LAYER
        | op::SET_TITLE => 1,
        op::CREATE_ELEMENT
        | op::CREATE_TEXT
        | op::SET_TEXT
        | op::REMOVE_ATTR
        | op::SET_STATE
        | op::SET_LABEL
        | op::ADD_SHEET
        | op::ATTACH_SHADOW
        | op::ATTACH_FRAME
        | op::ASSIGN_SLOT
        | op::SET_CUSTOM_STATES
        | op::SET_DEFAULT_ARIA
        | op::SET_ORIENTATION => 2,
        op::INSERT
        | op::SET_ATTR
        | op::SET_NATURAL_SIZE
        | op::ADD_SCOPED_SHEET
        | op::CREATE_ELEMENT_NS => 3,
        op::SET_ARIA_ELEMENTS => 3,
        op::SET_INTRINSIC_SIZE => 4,
        _ => return None,
    })
}

fn stale(code: u32, id: NodeId) {
    if cfg!(debug_assertions) {
        eprintln!("nativium: skipped op {code} on unknown node {id}");
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Exact {
    above: [f64; 2],
    top: Option<usize>,
}

#[derive(Default)]
pub struct Changes {
    pub layout: bool,
    pub moved: Vec<NodeId>,
    pub touched: Vec<NodeId>,
    pub inserted: Vec<NodeId>,
    pub removed: Vec<NodeId>,
    pub reparented: Vec<NodeId>,
    pub styles: Vec<NodeId>,
    pub attributes: Vec<NodeId>,
}

#[derive(Default)]
struct Synced {
    layout: bool,
    moved: usize,
    styles: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpError {
    Truncated,
    Unknown,
    MissingString(u32),
    MissingNode(u32),
    Hierarchy,
}

impl std::fmt::Display for OpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Truncated => write!(f, "the batch ends inside it"),
            Self::Unknown => write!(f, "the engine doesn't know it"),
            Self::MissingString(index) => write!(f, "string {index} isn't in the batch"),
            Self::MissingNode(id) => write!(f, "node {id} doesn't exist"),
            Self::Hierarchy => write!(f, "the node can't go there"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rejection {
    pub code: u32,
    pub args: Vec<u32>,
    pub at: usize,
    pub reason: OpError,
}

struct HtmlClip {
    markup: String,
    clip: vector::Clip,
    key: u64,
}

#[derive(Debug, PartialEq)]
struct MaskSignature {
    mask: Rc<mask::Mask>,
    areas: [([f32; 4], [[f32; 2]; 4]); 3],
    bounds: [f32; 4],
    scale: f32,
    sources: String,
}

struct HtmlMask {
    signature: MaskSignature,
    image: vector::MaskImage,
    key: u64,
}

struct HtmlFilter {
    signature: String,
    steps: Option<Vec<vector::GroupFilter>>,
    size: [f32; 2],
    key: u64,
}

type Decoded = Option<Rc<mask::Picture>>;

struct Drawing {
    key: u64,
    offset: [f32; 2],
    size: [f32; 2],
    markup: vector::Markup,
    list: std::cell::OnceCell<vector::DisplayList>,
    members: Vec<(NodeId, Member)>,
    ids: rustc_hash::FxHashMap<(NodeId, u8, u32), NodeId>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Role {
    Run {
        pieces: Vec<std::ops::Range<usize>>,
        key: u64,
        clips: bool,
        opacity: f32,
    },
    Group {
        opacity: f32,
        clips: Vec<(usize, usize)>,
        clip: u64,
        mask: Option<usize>,
        mask_key: u64,
        filter: Option<usize>,
        filter_key: u64,
    },
    Foreign {
        opacity: f32,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub struct Member {
    pub role: Role,
    pub svg: NodeId,
    pub parent: NodeId,
    pub node: NodeId,
    pub frame: Frame,
}

struct Planner<'a> {
    layout: &'a mut LayoutState,
    list: &'a vector::DisplayList,
    svg: NodeId,
    key: u64,
    content: [f32; 4],
    clips: bool,
    previous: rustc_hash::FxHashMap<(NodeId, u8, u32), NodeId>,
    ids: rustc_hash::FxHashMap<(NodeId, u8, u32), NodeId>,
    seen: rustc_hash::FxHashMap<(NodeId, u8), u32>,
    out: Vec<(NodeId, Member)>,
}

impl Planner<'_> {
    fn id(&mut self, leaf: NodeId, kind: u8) -> NodeId {
        let ordinal = self.seen.entry((leaf, kind)).or_insert(0);
        let key = (leaf, kind, *ordinal);
        *ordinal += 1;
        let id = self
            .previous
            .remove(&key)
            .unwrap_or_else(|| self.layout.synthetic());
        self.ids.insert(key, id);
        id
    }

    fn leaf(&self, segment: &vector::Segment) -> Option<NodeId> {
        match segment {
            vector::Segment::Run { pieces, .. } => pieces
                .iter()
                .flat_map(|piece| &self.list.commands[piece.clone()])
                .find_map(|command| match command {
                    vector::Command::Fill { node, .. }
                    | vector::Command::Stroke { node, .. }
                    | vector::Command::Image { node, .. }
                    | vector::Command::Picture { node, .. }
                    | vector::Command::Text { node, .. }
                    | vector::Command::Shape {
                        node,
                        painted: true,
                        ..
                    } => Some(*node),
                    _ => None,
                })
                .filter(|&node| node != u32::MAX),
            vector::Segment::Group { children, .. } => {
                children.iter().find_map(|child| self.leaf(child))
            }
            vector::Segment::Foreign { node, .. } => Some(*node),
        }
    }

    fn bounds(&self, pieces: &[std::ops::Range<usize>]) -> Option<Frame> {
        let mut found: Option<Frame> = None;
        for command in pieces
            .iter()
            .flat_map(|piece| &self.list.commands[piece.clone()])
        {
            if let Some([x, y, width, height]) = self.list.painted(command) {
                let frame = Frame {
                    x: x - 1.0,
                    y: y - 1.0,
                    width: width + 2.0,
                    height: height + 2.0,
                };
                found = Some(found.map_or(frame, |previous| previous.union(frame)));
            }
        }
        let frame = found?;
        if !self.clips {
            return Some(frame);
        }
        let [x, y, width, height] = self.content;
        let left = frame.x.max(x);
        let top = frame.y.max(y);
        let right = (frame.x + frame.width).min(x + width);
        let bottom = (frame.y + frame.height).min(y + height);
        (right > left && bottom > top).then_some(Frame {
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
        })
    }

    fn walk(&mut self, segments: &[vector::Segment], parent: NodeId) {
        for segment in segments {
            match segment {
                vector::Segment::Run { pieces, opacity } => {
                    let (Some(leaf), Some(frame)) = (self.leaf(segment), self.bounds(pieces))
                    else {
                        continue;
                    };
                    let id = self.id(leaf, 0);
                    let mut hasher = std::collections::hash_map::DefaultHasher::new();
                    std::hash::Hash::hash(&(self.key, id, pieces), &mut hasher);
                    std::hash::Hash::hash(
                        &[frame.x, frame.y, frame.width, frame.height].map(f32::to_bits),
                        &mut hasher,
                    );
                    self.out.push((
                        id,
                        Member {
                            role: Role::Run {
                                pieces: pieces.clone(),
                                key: std::hash::Hasher::finish(&hasher).max(1),
                                clips: self.clips,
                                opacity: *opacity,
                            },
                            svg: self.svg,
                            parent,
                            node: leaf,
                            frame,
                        },
                    ));
                }
                vector::Segment::Group {
                    node,
                    effect,
                    children,
                } => {
                    let Some(leaf) = self.leaf(segment) else {
                        continue;
                    };
                    let (id, node) = if *node == u32::MAX {
                        (self.id(leaf, 1), leaf)
                    } else {
                        (*node, *node)
                    };
                    self.out.push((
                        id,
                        Member {
                            role: Role::Group {
                                opacity: effect.opacity,
                                clips: effect.clips.clone(),
                                clip: self.list.clip_key(&effect.clips),
                                mask: effect.mask,
                                mask_key: effect.mask.map_or(0, |mask| self.list.masks[mask].key()),
                                filter: effect.filter,
                                filter_key: effect
                                    .filter
                                    .map_or(0, |filter| self.list.filters[filter].key),
                            },
                            svg: self.svg,
                            parent,
                            node,
                            frame: Frame::default(),
                        },
                    ));
                    self.walk(children, id);
                }
                vector::Segment::Foreign { node, opacity } => self.out.push((
                    *node,
                    Member {
                        role: Role::Foreign { opacity: *opacity },
                        svg: self.svg,
                        parent,
                        node: *node,
                        frame: Frame::default(),
                    },
                )),
            }
        }
    }
}

fn run_commands(
    list: &vector::DisplayList,
    pieces: &[std::ops::Range<usize>],
) -> Vec<vector::Command> {
    pieces
        .iter()
        .flat_map(|piece| list.commands[piece.clone()].iter().cloned())
        .collect()
}

type DeviceFrames = rustc_hash::FxHashMap<NodeId, ([f32; 2], [f32; 2])>;

pub struct Core {
    tree: Tree,
    styler: Styler,
    env: Env,
    styles: tree::NodeVec<Option<Rc<ComputedStyle>>>,
    shared_styles: Vec<Rc<ComputedStyle>>,
    restyle: tree::NodeVec<u8>,
    full_restyle: bool,
    touched: Vec<NodeId>,
    slots: rustc_hash::FxHashMap<NodeId, Vec<NodeId>>,
    active: Vec<NodeId>,
    focused: Vec<NodeId>,
    anchors: rustc_hash::FxHashMap<NodeId, anchor::Anchor>,
    anchor_disabled: rustc_hash::FxHashSet<NodeId>,
    anchored: Vec<(NodeId, f32, f32)>,
    autos: rustc_hash::FxHashSet<NodeId>,
    letter_blocks: rustc_hash::FxHashSet<NodeId>,
    letter_specified: rustc_hash::FxHashMap<NodeId, ComputedStyle>,
    letters: rustc_hash::FxHashMap<NodeId, letter::Letter>,
    line_blocks: rustc_hash::FxHashMap<NodeId, ComputedStyle>,
    lines_stale: bool,
    relevant: rustc_hash::FxHashSet<NodeId>,
    determined: rustc_hash::FxHashSet<NodeId>,
    skips: Vec<(NodeId, bool)>,
    shape_access: rustc_hash::FxHashMap<Rc<str>, Option<bool>>,
    shape_asks: Vec<Rc<str>>,
    layout: LayoutState,
    changes: Changes,
    highlights: Vec<(u32, NodeId, u32, u32)>,
    selection: Vec<(NodeId, u32, u32, u8)>,
    selection_colors: [[[Option<values::Rgba>; 2]; 2]; 2],
    render: Vec<RenderNode>,
    render_index: rustc_hash::FxHashMap<NodeId, usize>,
    main_len: usize,
    surface_nodes: Vec<(NodeId, Vec<RenderNode>)>,
    surfaces: rustc_hash::FxHashMap<NodeId, Surface>,
    font_status: rustc_hash::FxHashMap<String, u8>,
    font_times: rustc_hash::FxHashMap<String, (f64, Option<f64>)>,
    font_gates: rustc_hash::FxHashMap<String, font::Gate>,
    fonts_reported: bool,
    font_due: Option<f64>,
    updating: bool,
    fonts_invalid: bool,
    skipped_update: bool,
    dirty: bool,
    unlinked: Vec<NodeId>,
    rejected: Vec<Rejection>,
    reconciled: usize,
    timelines_moved: bool,
    pins_scrolled: bool,
    pub(crate) trees_built: std::cell::Cell<u32>,
    pins: rustc_hash::FxHashMap<NodeId, [f32; 2]>,
    pins_stale: bool,
    attached: Vec<NodeId>,
    attached_scrolled: bool,
    veiled: bool,
    synced: Synced,
    measurer: Box<dyn TextMeasurer>,
    views: Option<ViewMeasure>,
    rlh: f32,
    scroll: rustc_hash::FxHashMap<NodeId, (f32, f32)>,
    snapping: rustc_hash::FxHashMap<NodeId, snap::State>,
    snap_containers: rustc_hash::FxHashSet<NodeId>,
    snap_target: Option<NodeId>,
    containers: rustc_hash::FxHashMap<NodeId, [f32; 2]>,
    deferred: Vec<NodeId>,
    frame_envs: rustc_hash::FxHashMap<NodeId, Env>,
    base_url: Option<url::Url>,
    title: String,
    drawings: rustc_hash::FxHashMap<NodeId, Drawing>,
    html_clips: rustc_hash::FxHashMap<NodeId, HtmlClip>,
    html_masks: rustc_hash::FxHashMap<NodeId, HtmlMask>,
    html_filters: rustc_hash::FxHashMap<NodeId, HtmlFilter>,
    images: rustc_hash::FxHashMap<Rc<str>, Decoded>,
    wanted_images: Vec<Rc<str>>,
    pending_images: rustc_hash::FxHashSet<Rc<str>>,
    image_users: rustc_hash::FxHashMap<Rc<str>, rustc_hash::FxHashSet<NodeId>>,
    fonts_scanned: u64,
    image_generation: u64,
    drawing_generation: u64,
    font_swaps: u64,
    images_changed: bool,
    timing: timing::Timing,
    foreign: rustc_hash::FxHashMap<NodeId, paint::Affine>,
    members: rustc_hash::FxHashMap<NodeId, Member>,
    split: bool,
    restructure: bool,
    redraw: rustc_hash::FxHashSet<NodeId>,
    ids_changed: bool,
    metas_changed: bool,
    theme_color: Option<values::Rgba>,
    viewport_meta: viewport::Meta,
    overlays_content: bool,
    a11y: a11y::Accessibility,
    animation: animation::Engine,
    screen: Option<Env>,
    print_scope: Option<(NodeId, Env)>,
    exported: rustc_hash::FxHashMap<(NodeId, u8), compositor::Exported>,
    host_played: rustc_hash::FxHashSet<NodeId>,
    host_sampled: f64,
    framing: bool,
    ordered: rustc_hash::FxHashSet<NodeId>,
    numbering: bool,
    scroll_markers: scroll_markers::ScrollMarkers,
    transitions: view_transition::Transitions,
    spinners: rustc_hash::FxHashMap<NodeId, (f64, u32)>,
    resizing: Option<resizer::Drag>,
    hits: std::cell::RefCell<rustc_hash::FxHashMap<NodeId, Rc<HitPlan>>>,
    trees: std::cell::RefCell<rustc_hash::FxHashMap<(usize, usize), Rc<stack::PaintTree>>>,
    paint_changed: bool,
    scrolls: u64,
    initial_style: Option<(style::Env, Rc<ComputedStyle>)>,
}

struct HitPlan {
    tree: Rc<stack::PaintTree>,
    placements: Vec<paint::Projective>,
    reach: Vec<Option<[f32; 4]>>,
}

impl Core {
    pub fn set_view_measure(&mut self, views: Option<ViewMeasure>) {
        self.views = views;
        self.layout.reset(true);
    }

    pub fn new(measurer: Box<dyn TextMeasurer>) -> Self {
        Self {
            tree: Tree::new(),
            styler: Styler::new(),
            env: Env::default(),
            styles: tree::NodeVec::new(),
            shared_styles: Vec::new(),
            restyle: tree::NodeVec::new(),
            touched: Vec::new(),
            slots: rustc_hash::FxHashMap::default(),
            full_restyle: true,
            active: Vec::new(),
            focused: Vec::new(),
            anchors: rustc_hash::FxHashMap::default(),
            anchor_disabled: rustc_hash::FxHashSet::default(),
            anchored: Vec::new(),
            autos: rustc_hash::FxHashSet::default(),
            letter_blocks: rustc_hash::FxHashSet::default(),
            letter_specified: rustc_hash::FxHashMap::default(),
            line_blocks: rustc_hash::FxHashMap::default(),
            lines_stale: false,
            letters: rustc_hash::FxHashMap::default(),
            relevant: rustc_hash::FxHashSet::default(),
            determined: rustc_hash::FxHashSet::default(),
            skips: Vec::new(),
            shape_access: rustc_hash::FxHashMap::default(),
            shape_asks: Vec::new(),
            layout: LayoutState::default(),
            changes: Changes {
                layout: true,
                ..Changes::default()
            },
            highlights: Vec::new(),
            selection: Vec::new(),
            selection_colors: [[[None; 2]; 2]; 2],
            render: Vec::new(),
            render_index: rustc_hash::FxHashMap::default(),
            main_len: 0,
            surface_nodes: Vec::new(),
            surfaces: rustc_hash::FxHashMap::default(),
            font_status: rustc_hash::FxHashMap::default(),
            font_times: rustc_hash::FxHashMap::default(),
            font_gates: rustc_hash::FxHashMap::default(),
            fonts_reported: false,
            font_due: None,
            updating: false,
            fonts_invalid: false,
            skipped_update: false,
            dirty: true,
            timelines_moved: false,
            pins_scrolled: false,
            trees_built: std::cell::Cell::default(),
            pins: rustc_hash::FxHashMap::default(),
            pins_stale: true,
            attached: Vec::new(),
            attached_scrolled: false,
            veiled: false,
            synced: Synced::default(),
            measurer,
            views: None,
            rlh: 16.0,
            scroll: rustc_hash::FxHashMap::default(),
            snapping: rustc_hash::FxHashMap::default(),
            snap_containers: rustc_hash::FxHashSet::default(),
            snap_target: None,
            containers: rustc_hash::FxHashMap::default(),
            deferred: Vec::new(),
            frame_envs: rustc_hash::FxHashMap::default(),
            base_url: None,
            unlinked: Vec::new(),
            rejected: Vec::new(),
            reconciled: 0,
            title: String::new(),
            drawings: rustc_hash::FxHashMap::default(),
            html_clips: rustc_hash::FxHashMap::default(),
            html_masks: rustc_hash::FxHashMap::default(),
            html_filters: rustc_hash::FxHashMap::default(),
            images: rustc_hash::FxHashMap::default(),
            wanted_images: Vec::new(),
            pending_images: rustc_hash::FxHashSet::default(),
            image_users: rustc_hash::FxHashMap::default(),
            fonts_scanned: 0,
            image_generation: 0,
            drawing_generation: 0,
            font_swaps: 0,
            images_changed: false,
            timing: timing::Timing::default(),
            foreign: rustc_hash::FxHashMap::default(),
            members: rustc_hash::FxHashMap::default(),
            split: false,
            restructure: false,
            redraw: rustc_hash::FxHashSet::default(),
            ids_changed: false,
            metas_changed: false,
            theme_color: None,
            viewport_meta: viewport::Meta::default(),
            overlays_content: false,
            a11y: a11y::Accessibility::default(),
            animation: animation::Engine::default(),
            screen: None,
            print_scope: None,
            exported: rustc_hash::FxHashMap::default(),
            host_played: rustc_hash::FxHashSet::default(),
            host_sampled: 0.0,
            framing: false,
            ordered: rustc_hash::FxHashSet::default(),
            numbering: false,
            scroll_markers: scroll_markers::ScrollMarkers::default(),
            transitions: view_transition::Transitions::default(),
            spinners: rustc_hash::FxHashMap::default(),
            resizing: None,
            hits: std::cell::RefCell::default(),
            trees: std::cell::RefCell::default(),
            paint_changed: true,
            scrolls: 0,
            initial_style: None,
        }
    }

    fn subtree(&self, id: NodeId) -> Vec<NodeId> {
        let mut out = Vec::new();
        let mut stack = vec![id];
        while let Some(current) = stack.pop() {
            if self.tree.get(current).is_none() {
                continue;
            }
            out.push(current);
            stack.extend(self.tree.children(current));
        }
        out
    }

    fn animation_changed(&mut self, id: NodeId) {
        if self.tree.element(id).is_none() {
            return;
        }
        if tree::is_pseudo(id) && self.transition_label(id).is_some() {
            self.dirty = true;
            return;
        }
        let bits = if self.animation.has_base(id) {
            RESTYLE_ANIMATION
        } else {
            RESTYLE_SELF
        };
        self.invalidate(id, bits);
        self.dirty = true;
    }

    pub fn tick(&mut self, now: f64) -> u32 {
        self.frame_update();
        let mut moved = std::mem::take(&mut self.timelines_moved);
        self.animation.observe(now);
        self.timing.stamp(self.animation.time());
        moved |= self.spin();
        if self
            .font_due
            .is_some_and(|deadline| self.animation.time() >= deadline)
            && self.update_font_gates()
        {
            moved = true;
        }
        let timed = if self.timing.pending() {
            ffi::SN_TICK_EVENTS
        } else {
            0
        };
        if !self.animation.has_any() {
            if moved {
                self.update();
            }
            let active =
                if self.font_due.is_some() || !self.spinners.is_empty() || self.timing.waiting() {
                    ffi::SN_TICK_ACTIVE
                } else {
                    0
                };
            return timed | active | if moved { ffi::SN_TICK_CHANGED } else { 0 };
        }
        let outcome = self.animation.tick(now);
        let changed = moved || !outcome.changed.is_empty() || !outcome.moved.is_empty();
        for id in outcome.changed {
            self.host_played.remove(&id);
            self.animation_changed(id);
        }
        for id in outcome.moved {
            if !self.host_played.contains(&id) {
                self.animation_changed(id);
            }
        }
        let mut flags = timed;
        if self.animation.animating_except(&self.host_played)
            || !self.spinners.is_empty()
            || self.timing.waiting()
        {
            flags |= ffi::SN_TICK_ACTIVE;
        }
        if outcome.events {
            flags |= ffi::SN_TICK_EVENTS;
        }
        if changed {
            flags |= ffi::SN_TICK_CHANGED;
        }
        flags
    }

    pub fn animating(&self) -> bool {
        self.timing.pending()
            || self.timing.waiting()
            || self.timing.is_stale()
            || self.font_due.is_some()
            || !self.spinners.is_empty()
            || self.animation.animating_except(&self.host_played)
            || self.animation.has_events()
            || (self.dirty && self.animation.has_timelines())
    }

    pub fn animation_request(&mut self, request: &str) -> String {
        let parsed: serde_json::Value = serde_json::from_str(request).unwrap_or_default();
        if let Some(answer) = cssom::request(&parsed) {
            return answer.to_string();
        }
        if parsed.get("op").and_then(serde_json::Value::as_str) == Some("pending")
            && !self.may_snap()
        {
            return serde_json::Value::Null.to_string();
        }
        self.update();
        let ops: Vec<serde_json::Value> = match parsed {
            serde_json::Value::Array(list) => list,
            single => vec![single],
        };
        let is_batch = ops.len() != 1;
        let mut results = Vec::with_capacity(ops.len());
        for op in &ops {
            if let Some(name) = op
                .get("op")
                .and_then(serde_json::Value::as_str)
                .filter(|name| name.starts_with("transition"))
            {
                results.push(self.transition_request(name, op));
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("viewport") {
                if let Some(overlays) = op.get("overlays").and_then(serde_json::Value::as_bool) {
                    let rect = op
                        .get("keyboard")
                        .and_then(serde_json::Value::as_array)
                        .map_or([0.0; 4], |rect| {
                            std::array::from_fn(|i| {
                                rect.get(i)
                                    .and_then(serde_json::Value::as_f64)
                                    .unwrap_or(0.0) as f32
                            })
                        });
                    self.set_keyboard(overlays, rect);
                }
                results.push(serde_json::json!({
                    "fit": self.viewport_meta.fit.name(),
                    "widget": self.viewport_meta.widget.name(),
                    "keyboard": self.keyboard_mode().name(),
                }));
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("supports") {
                let text = |key: &str| op.get(key).and_then(serde_json::Value::as_str);
                results.push(serde_json::json!(match (text("name"), text("value")) {
                    (Some(name), Some(value)) => style::supports_declaration(name, value),
                    _ => css::supports_text(
                        text("condition").unwrap_or(""),
                        &style::supports_declaration
                    ),
                }));
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("hits") {
                let number = |key: &str| {
                    op.get(key)
                        .and_then(serde_json::Value::as_f64)
                        .unwrap_or(f64::NAN) as f32
                };
                results.push(serde_json::json!(
                    self.hit_test_all(number("x"), number("y"))
                ));
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("performance") {
                results.push(self.timing_request(op));
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("timeline") {
                results.push(self.timeline_state(op));
                continue;
            }
            if let Some(kind @ ("snap" | "resnap" | "snapped" | "pending" | "snapTarget")) =
                op.get("op").and_then(serde_json::Value::as_str)
            {
                results.push(self.snap_request(kind, op));
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("settled") {
                results.push(serde_json::json!({
                    "anchored": self.take_anchored()
                        .into_iter()
                        .map(|(id, x, y)| serde_json::json!({"id": id, "x": x, "y": y}))
                        .collect::<Vec<_>>(),
                    "shapes": std::mem::take(&mut self.shape_asks).iter().map(|url| &**url).collect::<Vec<_>>(),
                    "skips": self.take_skips(),
                }));
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("skips") {
                results.push(self.take_skips());
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("letters") {
                let mut letters: Vec<_> = self
                    .letters
                    .values()
                    .map(|letter| [letter.text, letter.units, letter.pseudo])
                    .collect();
                letters.sort_unstable();
                results.push(serde_json::json!(letters));
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("pseudo") {
                let id = op.get("id").and_then(serde_json::Value::as_u64);
                let tag = op.get("tag").and_then(serde_json::Value::as_str);
                let found = id
                    .zip(tag)
                    .and_then(|(id, tag)| self.pseudo_node(id as NodeId, tag));
                results.push(serde_json::json!(found));
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("scrollPseudo") {
                let number = |key: &str| {
                    op.get(key)
                        .and_then(serde_json::Value::as_f64)
                        .unwrap_or(f64::NAN) as f32
                };
                let node = op
                    .get("node")
                    .and_then(serde_json::Value::as_u64)
                    .and_then(|node| NodeId::try_from(node).ok());
                results.push(match node {
                    Some(node) => self.describe_scroll_pseudo(node),
                    None => self.scroll_pseudo_at(number("x"), number("y")),
                });
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("scrollFocus") {
                let node = op
                    .get("node")
                    .and_then(serde_json::Value::as_u64)
                    .and_then(|node| NodeId::try_from(node).ok());
                let bits = op
                    .get("bits")
                    .and_then(serde_json::Value::as_u64)
                    .and_then(|bits| u32::try_from(bits).ok())
                    .unwrap_or(0);
                self.focus_scroll_pseudo(node, bits);
                results.push(serde_json::Value::Null);
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("scrollPinTarget") {
                if let Some(target) = op
                    .get("target")
                    .and_then(serde_json::Value::as_u64)
                    .and_then(|target| NodeId::try_from(target).ok())
                {
                    self.pin_target(target);
                }
                results.push(serde_json::Value::Null);
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("scrollPinWithin") {
                let id = |key: &str| {
                    op.get(key)
                        .and_then(serde_json::Value::as_u64)
                        .and_then(|id| NodeId::try_from(id).ok())
                };
                if let (Some(scroller), Some(target)) = (id("scroller"), id("target")) {
                    self.pin_within(scroller, target);
                }
                results.push(serde_json::Value::Null);
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("scrollPin") {
                if let Some(node) = op
                    .get("node")
                    .and_then(serde_json::Value::as_u64)
                    .and_then(|node| NodeId::try_from(node).ok())
                {
                    self.pin_marker(node);
                }
                results.push(serde_json::Value::Null);
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("skipped") {
                let skipped = op
                    .get("id")
                    .and_then(serde_json::Value::as_u64)
                    .and_then(|id| self.style(id as NodeId))
                    .is_some_and(|style| style.skipped);
                results.push(serde_json::json!(skipped));
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("shapeAccess") {
                if let Some(url) = op.get("url").and_then(serde_json::Value::as_str) {
                    let allowed =
                        op.get("allowed").and_then(serde_json::Value::as_bool) == Some(true);
                    self.set_shape_access(url, allowed);
                }
                results.push(serde_json::Value::Null);
                continue;
            }
            if op.get("op").and_then(serde_json::Value::as_str) == Some("tick") {
                let time = op
                    .get("time")
                    .and_then(serde_json::Value::as_f64)
                    .unwrap_or(self.animation.now);
                self.animation.freeze(Some(time), 0.0);
                let mut flags = self.tick(time);
                self.update();
                if self.timing.observed_at != Some(time) {
                    self.timing.observed_at = Some(time);
                    self.observe_timing();
                    self.timing.stamp_paint(self.animation.time());
                }
                if self.timing.pending() {
                    flags |= ffi::SN_TICK_EVENTS;
                }
                results.push(serde_json::json!({"flags": flags}));
                continue;
            }
            results.push(self.animation.request(op, &self.tree));
        }
        for id in self.animation.take_touched() {
            self.animation_changed(id);
        }
        let out = if is_batch {
            serde_json::Value::Array(results)
        } else {
            results.pop().unwrap_or_default()
        };
        out.to_string()
    }

    fn snap_request(&mut self, kind: &str, op: &serde_json::Value) -> serde_json::Value {
        let number = |key: &str| {
            op.get(key)
                .and_then(serde_json::Value::as_f64)
                .unwrap_or_default() as f32
        };
        let id = op
            .get("id")
            .and_then(serde_json::Value::as_u64)
            .and_then(|id| u32::try_from(id).ok())
            .unwrap_or(u32::MAX);
        let landing = |id: NodeId, landing: &snap::Landing| {
            let mut out = serde_json::json!({
                "id": id,
                "inline": landing.targets[0],
                "block": landing.targets[1],
            });
            if let Some([x, y]) = landing.position {
                out["x"] = serde_json::json!(x);
                out["y"] = serde_json::json!(y);
            }
            out
        };
        let flag = |key: &str| {
            op.get(key)
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(true)
        };
        match kind {
            "resnap" => serde_json::Value::Array(
                self.resnap()
                    .iter()
                    .map(|snapped| {
                        let mut out = landing(snapped.id, &snapped.landing);
                        out["deferred"] = serde_json::json!(snapped.deferred);
                        out["removed"] = serde_json::json!(snapped.removed);
                        out
                    })
                    .collect(),
            ),
            "snapped" => self
                .snapping
                .get(&id)
                .map_or(serde_json::Value::Null, |state| {
                    serde_json::json!({
                        "inline": state.targets[0],
                        "block": state.targets[1],
                    })
                }),
            "pending" => self
                .pending(id, [number("left"), number("top")], [flag("x"), flag("y")])
                .map_or(serde_json::Value::Null, |found| landing(id, &found)),
            "snapTarget" => {
                let target = op
                    .get("target")
                    .and_then(serde_json::Value::as_u64)
                    .and_then(|id| u32::try_from(id).ok());
                self.set_target(target);
                serde_json::Value::Null
            }
            _ => {
                let step = [number("dx"), number("dy")];
                let request = match op.get("kind").and_then(serde_json::Value::as_str) {
                    Some("displacement") => snap::Request::Displacement(step, false),
                    Some("direction") => snap::Request::Direction(step, false),
                    Some("page") => snap::Request::Page(step, false),
                    _ => snap::Request::End([flag("x"), flag("y")]),
                };
                self.snap(id, [number("left"), number("top")], request)
                    .map_or(serde_json::Value::Null, |found| landing(id, &found))
            }
        }
    }

    fn has_ids(&self, id: NodeId) -> bool {
        self.subtree(id).iter().any(|&node| {
            self.tree
                .element(node)
                .is_some_and(|element| element.id.is_some())
        })
    }

    fn has_metas(&self, id: NodeId) -> bool {
        self.subtree(id).iter().any(|&node| self.is_meta(node))
    }

    fn is_meta(&self, id: NodeId) -> bool {
        self.tree
            .element(id)
            .is_some_and(|element| element.tag == "meta" && element.namespace == Namespace::Html)
    }

    fn scan_metas(&mut self) -> bool {
        let mut schemes = Vec::new();
        let mut theme = None;
        let mut meta = viewport::Meta::default();
        let mut stack = vec![HTML];
        while let Some(id) = stack.pop() {
            let Some(element) = self.tree.element(id) else {
                continue;
            };
            if self.is_meta(id)
                && let Some(name) = element.attr("name")
                && let Some(content) = element.attr("content")
            {
                if name.eq_ignore_ascii_case("color-scheme") {
                    schemes.push(content);
                } else if name.eq_ignore_ascii_case("viewport") {
                    meta = viewport::parse(content);
                } else if name.eq_ignore_ascii_case("theme-color")
                    && theme.is_none()
                    && element
                        .attr("media")
                        .is_none_or(|media| style::media_matches(media, &self.env))
                {
                    theme = match values::color(content, values::Rgba::BLACK, false) {
                        Some(values::ColorValue::Rgba(color)) => Some(color),
                        _ => None,
                    };
                }
            }
            let children: Vec<NodeId> = self.tree.dom_element_children(id).collect();
            stack.extend(children.into_iter().rev());
        }
        self.theme_color = theme;
        self.viewport_meta = meta;
        let fit_changed = self.env.fit != meta.fit;
        self.env.fit = meta.fit;
        self.styler.set_page_scheme(schemes) || fit_changed
    }

    pub fn viewport_meta(&self) -> viewport::Meta {
        self.viewport_meta
    }

    pub fn keyboard_mode(&self) -> viewport::Widget {
        if self.overlays_content {
            viewport::Widget::OverlaysContent
        } else {
            self.viewport_meta.widget
        }
    }

    pub fn set_keyboard(&mut self, overlays_content: bool, rect: [f32; 4]) {
        self.overlays_content = overlays_content;
        if self.env.keyboard == rect {
            return;
        }
        self.env.keyboard = rect;
        self.full_restyle = true;
        self.layout.invalidate(&self.tree, HTML);
        self.dirty = true;
    }

    pub fn theme_color(&self) -> Option<values::Rgba> {
        self.theme_color.filter(|color| color.a >= 1.0)
    }

    fn vector_changed(&mut self, id: NodeId) {
        if let Some(root) = self.tree.get(id).and_then(|_| self.tree.svg_root(id)) {
            self.redraw.insert(root);
        }
    }

    pub fn pseudo_node(&mut self, id: NodeId, tag: &str) -> Option<NodeId> {
        self.update();
        let element = self.tree.element(id)?;
        if parts::Widget::of(element).is_some()
            || (!element.svg && matches!(element.tag.as_str(), "select" | "optgroup"))
        {
            return None;
        }
        let input = element.labeled_input();
        if tag == tree::FIRST_LETTER {
            return self.letter_of(id);
        }
        if tag.starts_with("::view-transition") {
            return self.transition_pseudo(id, tag);
        }
        if let Some(index) = tag
            .strip_prefix(tree::Pseudo::ColumnMarker.tag())
            .and_then(|rest| rest.strip_prefix('#')?.parse::<usize>().ok())
        {
            return self
                .tree
                .pseudos(id, tree::Pseudo::ColumnMarker)
                .get(index)
                .copied();
        }
        let pseudo = match (input, tag) {
            (Some(tree::LabeledInput::File), "::file-selector-button") => tree::Pseudo::Before,
            (Some(_), _) => return None,
            _ => match tree::Pseudo::of_tag(tag) {
                Some(pseudo) => pseudo,
                None => scroll_markers::button_of_tag(self.style(id)?, tag)?,
            },
        };
        self.tree.pseudo(id, pseudo)
    }

    pub fn tree(&self) -> &Tree {
        &self.tree
    }

    pub fn title(&self) -> &str {
        &self.title
    }

    pub fn base_url(&self) -> Option<&url::Url> {
        self.base_url.as_ref()
    }

    pub(crate) fn is_readable(&self, url: &str) -> bool {
        let Some(base) = &self.base_url else {
            return true;
        };
        url::Url::options()
            .base_url(Some(base))
            .parse(url)
            .is_ok_and(|url| {
                matches!(url.scheme(), "data" | "blob") || url.origin() == base.origin()
            })
    }

    pub fn set_env(&mut self, env: Env) {
        let old = std::mem::replace(&mut self.env, env);
        device::set_env(&env);
        let frames = self
            .frame_envs
            .iter()
            .map(|(&root, &frame)| {
                let kept = Env {
                    width: frame.width,
                    height: frame.height,
                    mode: frame.mode,
                    ..env
                };
                (root, if frame.print { frame } else { kept })
            })
            .collect();
        self.set_frame_envs(frames);
        self.metas_changed = true;
        if old.scale != env.scale {
            self.drawings.clear();
            self.drawing_generation += 1;
            self.reset_fonts();
        }
        let resized = Env {
            width: old.width,
            height: old.height,
            ..env
        } == old;
        if !resized || self.viewport_sensitive(&old) {
            self.full_restyle = true;
            self.a11y.invalidate();
        } else if self.uses_query_units() {
            self.restyle_outside_size_containers();
        }
        self.layout.invalidate(&self.tree, HTML);
        self.dirty = true;
    }

    pub fn set_apple_color(&mut self, name: &str, values: [u32; 4]) {
        if apple::set_host_color(name, values) {
            self.full_restyle = true;
            self.dirty = true;
        }
    }

    pub fn set_system_sheet(&mut self, css: &str) {
        self.styler
            .set_agent_sheet(SYSTEM_SHEET, (!css.is_empty()).then_some(css));
        self.full_restyle = true;
        self.layout.invalidate(&self.tree, HTML);
        self.dirty = true;
    }

    fn uses_query_units(&self) -> bool {
        self.styler.dependencies().query_units
            || (0..self.tree.capacity() as NodeId).any(|id| {
                self.tree
                    .element(id)
                    .is_some_and(|element| style::uses_query_units(&element.style_attr))
            })
    }

    fn may_snap(&self) -> bool {
        self.styler.dependencies().snaps
            || (0..self.tree.capacity() as NodeId).any(|id| {
                self.tree
                    .element(id)
                    .is_some_and(|element| style::declares_snap_inline(&element.style_attr))
            })
    }

    fn restyle_outside_size_containers(&mut self) {
        let mut stack = vec![HTML];
        while let Some(id) = stack.pop() {
            self.invalidate(id, RESTYLE_SELF);
            if self
                .style(id)
                .is_none_or(|style| style.container_type != container::SIZE)
            {
                stack.extend(
                    self.tree
                        .children(id)
                        .filter(|&child| self.tree.element(child).is_some()),
                );
            }
        }
    }

    fn viewport_sensitive(&self, old: &Env) -> bool {
        self.styler.viewport_sensitive(old, &self.env)
            || (0..self.tree.capacity() as NodeId).any(|id| {
                self.tree
                    .element(id)
                    .is_some_and(|element| style::uses_viewport(&element.style_attr))
            })
    }

    pub fn invalidate_fonts(&mut self) {
        crate::canvas::text::fonts_changed();
        if self.updating {
            self.fonts_invalid = true;
            return;
        }
        self.redraw_text();
        self.reset_fonts();
        self.full_restyle |= self.styler.uses_font_units();
        self.dirty = true;
    }

    fn reset_fonts(&mut self) {
        self.styler.forget_font_units();
        self.layout.reset(false);
    }

    fn redraw_text(&mut self) {
        self.font_swaps += 1;
        self.drawings.clear();
        self.drawing_generation += 1;
    }

    pub fn set_surface(&mut self, id: NodeId, surface: Option<Surface>) {
        if self.surfaces.get(&id) == surface.as_ref() {
            return;
        }
        match surface {
            Some(surface) => self.surfaces.insert(id, surface),
            None => self.surfaces.remove(&id),
        };
        if self.tree.get(id).is_some() {
            self.invalidate(id, RESTYLE_SUBTREE);
            self.layout.invalidate(&self.tree, id);
        }
        self.dirty = true;
    }

    pub fn surface_roots(&self) -> Vec<NodeId> {
        let mut roots: Vec<NodeId> = self
            .layout
            .surfaces
            .iter()
            .copied()
            .filter(|&id| self.tree.element(id).is_some() && self.tree.is_attached(id))
            .collect();
        roots.sort_unstable();
        roots
    }

    fn surface_changed(&mut self, id: NodeId) {
        let is_surface = self
            .tree
            .element(id)
            .is_some_and(|element| element.attr(SURFACE).is_some());
        if is_surface != self.layout.surfaces.contains(&id) {
            let parent = if self.layout.top_layer.contains(&id) {
                Some(HTML)
            } else {
                self.tree.node(id).parent
            };
            if let Some(parent) = parent {
                self.layout.invalidate(&self.tree, parent);
            }
            if is_surface {
                self.layout.surfaces.insert(id);
            } else {
                self.layout.surfaces.remove(&id);
            }
            self.invalidate(id, RESTYLE_SUBTREE);
        }
        self.layout.invalidate(&self.tree, id);
    }

    fn frame_env(&self, root: NodeId) -> Env {
        self.frame_envs.get(&root).copied().unwrap_or(Env {
            width: 300.0,
            height: 150.0,
            mode: self.tree.document_mode(root),
            ..self.env
        })
    }

    fn sync_frames(&mut self) -> bool {
        if !self.tree.has_frames() && self.frame_envs.is_empty() {
            return false;
        }
        let is_closing = |root: NodeId| {
            self.tree.get(root).is_some_and(|node| node.host.is_some())
                && !self.tree.is_composed_ancestor(HTML, root)
        };
        let mut envs: rustc_hash::FxHashMap<NodeId, Env> = self
            .frame_envs
            .iter()
            .filter(|&(&root, _)| is_closing(root))
            .map(|(&root, &env)| (root, env))
            .collect();
        for node in &self.render {
            if node.id != node.style_of {
                continue;
            }
            let (Some(root), Some(style)) = (
                self.tree
                    .element(node.id)
                    .and_then(|element| element.shadow)
                    .filter(|&root| self.tree.is_frame_root(root)),
                self.style(node.id),
            ) else {
                continue;
            };
            let inner = |size: f32, a: usize, b: usize| {
                (size - style.border(a) - style.border(b) - node.padding[a] - node.padding[b])
                    .max(0.0)
            };
            envs.insert(
                root,
                Env {
                    width: inner(node.frame.width, 1, 3),
                    height: inner(node.frame.height, 0, 2),
                    mode: self.tree.document_mode(root),
                    ..self.env
                },
            );
        }
        if let Some((root, env)) = self.print_scope {
            envs.insert(root, env);
        }
        self.set_frame_envs(envs)
    }

    fn set_frame_envs(&mut self, envs: rustc_hash::FxHashMap<NodeId, Env>) -> bool {
        if envs == self.frame_envs {
            return false;
        }
        self.styler
            .set_scope_envs(envs.iter().map(|(&root, &env)| (root, env)).collect());
        self.frame_envs = envs;
        self.full_restyle = true;
        true
    }

    fn surface_env(&self, surface: NodeId) -> Env {
        Env {
            safe_area: self
                .surfaces
                .get(&surface)
                .map_or([0.0; 4], |surface| surface.insets),
            fit: viewport::Fit::Cover,
            ..self.env
        }
    }

    fn invalidate(&mut self, id: NodeId, bits: u8) {
        if self.full_restyle || self.tree.get(id).is_none() {
            return;
        }
        self.restyle.ensure(&self.tree, 0);
        self.restyle[id] |= bits;
        if bits & (RESTYLE_SELF | RESTYLE_SUBTREE) != 0 && self.styler.dependencies().relative {
            self.touched.push(id);
        }
        let mut current = self.tree.node(id).parent;
        while let Some(parent) = current {
            let flags = &mut self.restyle[parent];
            if *flags & RESTYLE_DESCENDANTS != 0 {
                break;
            }
            *flags |= RESTYLE_DESCENDANTS;
            current = self.tree.node(parent).parent;
        }
    }

    fn children_changed(&mut self, parent: NodeId) {
        self.numbering = true;
        self.invalidate(parent, RESTYLE_SELF);
        self.content_changed(parent);
    }

    fn content_changed(&mut self, parent: NodeId) {
        if self
            .tree
            .element(parent)
            .is_some_and(|element| element.tag == "textarea" && !element.svg)
        {
            self.changes.attributes.push(parent);
        }
        let default_buttons = self.styler.dependencies().default_buttons;
        let mut current = Some(parent);
        while let Some(id) = current {
            if auto_direction(&self.tree, id).is_some()
                || self.tree.element(id).is_some_and(|element| {
                    !element.svg
                        && (element.tag == "select" || default_buttons && element.tag == "form")
                })
            {
                self.invalidate(id, RESTYLE_SUBTREE);
            }
            current = self.tree.get(id).and_then(|node| node.parent);
        }
    }

    fn focus_moved(&mut self, moved: &[NodeId]) {
        if !self.styler.dependencies().focus_within {
            return;
        }
        let holds_focus = self.focused.iter().any(|&focused| {
            std::iter::successors(Some(focused), |&id| {
                self.tree.get(id).and_then(|node| node.parent)
            })
            .any(|id| moved.contains(&id))
        });
        if holds_focus {
            for &id in moved {
                let ancestors: Vec<NodeId> =
                    std::iter::successors(self.tree.node(id).parent, |&id| {
                        self.tree.node(id).parent
                    })
                    .collect();
                self.ancestors_changed(&ancestors);
            }
        }
    }

    fn sibling_bits(&self) -> u8 {
        if self.styler.dependencies().sibling_descendants {
            RESTYLE_SUBTREE
        } else {
            RESTYLE_SELF
        }
    }

    fn element_siblings(&self, id: NodeId, reach: Reach, forward: bool) -> Vec<NodeId> {
        let step = |id: NodeId| {
            let links = self.tree.node(id).dom;
            if forward { links.next } else { links.prev }
        };
        let siblings = std::iter::successors(step(id), |&id| step(id))
            .filter(|&id| self.tree.element(id).is_some());
        match reach {
            Reach::None => Vec::new(),
            Reach::Adjacent => siblings.take(1).collect(),
            Reach::All => siblings.collect(),
        }
    }

    fn position_changed(&mut self, id: NodeId) {
        let Some(parent) = self.tree.node(id).dom.parent else {
            return;
        };
        let positional = self.tree.node(parent).positional.get();
        let is_edge = |forward: bool| {
            positional & tree::POSITIONAL_EDGE != 0
                && self
                    .element_siblings(id, Reach::Adjacent, !forward)
                    .is_empty()
        };
        let reach = |flag: u8, forward: bool| {
            if positional & (tree::POSITIONAL_ALL | flag) != 0 {
                Reach::All
            } else if is_edge(forward) {
                Reach::Adjacent
            } else {
                Reach::None
            }
        };
        let following = reach(tree::POSITIONAL_LATER, true);
        let preceding = reach(0, false);
        let bits = self.sibling_bits();
        for sibling in self
            .element_siblings(id, following, true)
            .into_iter()
            .chain(self.element_siblings(id, preceding, false))
        {
            self.invalidate(sibling, bits);
        }
    }

    fn set_target(&mut self, target: Option<NodeId>) {
        let before = std::mem::replace(&mut self.snap_target, target);
        if before == target {
            return;
        }
        for (id, on) in [(before, false), (target, true)] {
            let Some(id) = id else { continue };
            let Some(element) = self.tree.element_mut(id) else {
                continue;
            };
            let before = element.state.0;
            element.state.0 = if on {
                before | State::TARGET
            } else {
                before & !State::TARGET
            };
            if element.state.0 != before {
                self.states_changed(id, State::TARGET);
                self.dirty = true;
            }
        }
    }

    fn states_changed(&mut self, id: NodeId, changed: u32) {
        let known = PSEUDO_STATES.iter().fold(0, |bits, (bit, _)| bits | bit);
        let is_option = self
            .tree
            .element(id)
            .is_some_and(|element| element.tag == "option");
        if changed & !known != 0 || is_option {
            self.state_changed(id);
            return;
        }
        for (bit, name) in PSEUDO_STATES {
            if changed & bit != 0 {
                self.pseudo_restyle(id, name);
            }
        }
        if changed & State::FOCUS != 0 && self.styler.dependencies().focus_within {
            let ancestors: Vec<NodeId> =
                std::iter::successors(self.tree.node(id).parent, |&id| self.tree.node(id).parent)
                    .collect();
            for ancestor in ancestors {
                self.pseudo_restyle(ancestor, "focus-within");
            }
        }
    }

    fn pseudo_restyle(&mut self, id: NodeId, name: &str) {
        let found = self
            .styler
            .invalidation()
            .pseudo(name)
            .map(|(scope, targets)| (scope, targets.clone()));
        let (scope, targets) = found.unwrap_or_default();
        self.scope_restyle(id, scope, &targets);
    }

    fn attribute_restyle(&mut self, id: NodeId, name: &str, before: &[String]) {
        let map = self.styler.invalidation();
        let mut scope = invalidation::Scope::default();
        let mut targets = invalidation::Targets::default();
        let mut add = |found: Option<(invalidation::Scope, &invalidation::Targets)>| {
            if let Some((found, found_targets)) = found {
                scope.merge(found);
                targets.merge(found_targets);
            }
        };
        add(map.attribute(name));
        let after = self.keys(id, name);
        let lookup = |key: &str| match name {
            "class" => map.class(key),
            "id" => map.id(key),
            _ => None,
        };
        for key in before.iter().filter(|key| !after.contains(key)) {
            add(lookup(key));
        }
        for key in after.iter().filter(|key| !before.contains(key)) {
            add(lookup(key));
        }
        self.scope_restyle(id, scope, &targets);
    }

    fn scope_restyle(
        &mut self,
        id: NodeId,
        scope: invalidation::Scope,
        targets: &invalidation::Targets,
    ) {
        if scope.descendants && (targets.whole || self.tree.mode_of(id) == style::Mode::Quirks) {
            self.invalidate(id, RESTYLE_SUBTREE);
        } else {
            self.invalidate(id, RESTYLE_SELF);
            if scope.descendants {
                self.invalidate_targets(id, targets);
            }
        }
        if scope.children && !scope.descendants {
            let children: Vec<NodeId> = self.tree.element_children(id).collect();
            for child in children {
                self.invalidate(child, RESTYLE_SELF);
            }
        }
        let bits = if scope.sibling_descendants {
            RESTYLE_SUBTREE
        } else {
            RESTYLE_SELF
        };
        let mut siblings = self.element_siblings(id, scope.siblings, true);
        if scope.preceding {
            siblings.extend(self.element_siblings(id, Reach::All, false));
        }
        for sibling in siblings {
            self.invalidate(sibling, bits);
        }
    }

    fn invalidate_targets(&mut self, id: NodeId, targets: &invalidation::Targets) {
        let mut stack: Vec<NodeId> = self.tree.element_children(id).collect();
        while let Some(node) = stack.pop() {
            let Some(element) = self.tree.element(node) else {
                continue;
            };
            if targets.subtree.matches(element) {
                self.invalidate(node, RESTYLE_SUBTREE);
                continue;
            }
            let own = targets.own.matches(element);
            let parent = targets.children.matches(element);
            let children: Vec<NodeId> = self.tree.element_children(node).collect();
            if own {
                self.invalidate(node, RESTYLE_SELF);
            }
            if parent {
                for &child in &children {
                    self.invalidate(child, RESTYLE_SELF);
                }
            }
            stack.extend(children);
        }
    }

    fn element_changed(&mut self, id: NodeId) {
        self.invalidate(id, RESTYLE_SUBTREE);
        let bits = self.sibling_bits();
        for sibling in self.element_siblings(id, self.styler.dependencies().siblings, true) {
            self.invalidate(sibling, bits);
        }
    }

    pub fn env(&self) -> Env {
        self.env
    }

    pub fn enter(&self) {
        device::set_env(&self.env);
    }

    pub fn apply(&mut self, words: &[u32], strings: &[String]) -> Result<(), Vec<Rejection>> {
        let mut rejected = Vec::new();
        let mut reconcile =
            (words.first() == Some(&op::RECONCILE)).then(|| self.start_reconcile(&words[1..]));
        let mut at = usize::from(reconcile.is_some());
        while at < words.len() {
            let code = words[at];
            let rest = &words[at + 1..];
            let (args, result) = match arity(code) {
                None => (rest, Err(OpError::Unknown)),
                Some(arity) => match rest.get(..arity) {
                    None => (rest, Err(OpError::Truncated)),
                    Some(args)
                        if reconcile
                            .as_mut()
                            .is_some_and(|state| self.is_current(state, code, args, strings)) =>
                    {
                        (args, Ok(()))
                    }
                    Some(args) => (args, self.apply_op(code, args, strings)),
                },
            };
            if let Err(reason) = result {
                rejected.push(Rejection {
                    code,
                    args: args.iter().take(4).copied().collect(),
                    at,
                    reason,
                });
                if matches!(reason, OpError::Unknown | OpError::Truncated) {
                    break;
                }
            }
            at += 1 + args.len();
        }
        if let Some(mut state) = reconcile {
            self.finish_reconcile(&mut state, strings);
            self.reconciled = state.changes;
        }
        for [slot, node] in self.reflow() {
            rejected.push(Rejection {
                code: op::ASSIGN_SLOT,
                args: vec![slot, node],
                at,
                reason: OpError::Hierarchy,
            });
        }
        self.relative_changed();
        self.dirty = true;
        if rejected.is_empty() {
            return Ok(());
        }
        self.rejected.clone_from(&rejected);
        Err(rejected)
    }

    fn apply_op(&mut self, code: u32, args: &[u32], strings: &[String]) -> Result<(), OpError> {
        let text = |index: u32| {
            strings
                .get(index as usize)
                .ok_or(OpError::MissingString(index))
        };
        match code {
            op::SET_TEXT
            | op::SET_ATTR
            | op::REMOVE_ATTR
            | op::SET_STATE
            | op::SET_NATURAL_SIZE
            | op::SET_INTRINSIC_SIZE
            | op::SET_ORIENTATION
            | op::SET_CUSTOM_STATES
            | op::SET_DEFAULT_ARIA
            | op::SET_ARIA_ELEMENTS
            | op::SET_LABEL
            | op::ASSIGN_SLOT
                if self.tree.get(args[0]).is_none() =>
            {
                stale(code, args[0]);
            }
            op::DESTROY if self.tree.get(args[0]).is_none() => {}
            op::CREATE_ELEMENT => self.tree.create(
                args[0],
                Kind::Element(Box::new(Element::new(text(args[1])?))),
            ),
            op::CREATE_ELEMENT_NS => {
                let namespace = self.tree.namespace(text(args[2])?);
                self.tree.create(
                    args[0],
                    Kind::Element(Box::new(Element::in_namespace(text(args[1])?, namespace))),
                );
            }
            op::CREATE_TEXT => self
                .tree
                .create(args[0], Kind::Text(text(args[1])?.clone())),
            op::CREATE_COMMENT => self.tree.create(args[0], Kind::Comment),
            op::CREATE_FRAGMENT => self.tree.create(args[0], Kind::Fragment),
            op::INSERT => {
                let anchor = (args[2] != op::NONE).then_some(args[2]);
                for id in [Some(args[0]), Some(args[1]), anchor].into_iter().flatten() {
                    if self.tree.get(id).is_none() {
                        return Err(OpError::MissingNode(id));
                    }
                }
                let target = self.tree.flat_target(args[0]).unwrap_or(args[0]);
                let slotted = self.tree.slotted_through(args[1], target);
                if self.tree.is_composed_ancestor(args[1], args[0])
                    || slotted.is_none() && self.tree.is_flat_ancestor(args[1], target)
                    || self.tree.is_shadow_root(args[1])
                    || anchor.is_some_and(|anchor| {
                        anchor == args[1] || self.tree.dom_parent(anchor) != Some(args[0])
                    })
                {
                    return Err(OpError::Hierarchy);
                }
                if let Some(id) = slotted {
                    if let Some(slot) = self.tree.node(id).slot {
                        self.flat_changed(slot);
                    }
                    self.tree.leave_slot(id);
                    self.unlinked.push(id);
                }
                self.vector_changed(args[0]);
                self.vector_changed(args[1]);
                let moved: Vec<NodeId> = if self.tree.is_fragment(args[1]) {
                    self.tree.dom_children(args[1]).collect()
                } else {
                    vec![args[1]]
                };
                let mut left = Vec::new();
                for &id in &moved {
                    self.ids_changed |= self.has_ids(id);
                    self.metas_changed |= self.has_metas(id);
                    if let Some(parent) = self.tree.node(id).parent {
                        self.layout.invalidate(&self.tree, parent);
                        self.position_changed(id);
                        self.a11y.mark(&self.tree, parent, false);
                        left.push(parent);
                    }
                    left.extend(self.tree.dom_parent(id));
                    if self
                        .subtree(id)
                        .iter()
                        .any(|node| self.render_index.contains_key(node))
                    {
                        self.layout.restructure();
                    }
                }
                self.focus_moved(&moved);
                self.tree.insert(args[0], args[1], anchor);
                let target = self.tree.flat_target(args[0]);
                if let Some(target) = target {
                    self.layout.invalidate(&self.tree, target);
                } else {
                    self.unlinked.extend(&moved);
                }
                for &id in &moved {
                    self.invalidate(id, RESTYLE_SUBTREE);
                    self.position_changed(id);
                    self.a11y.mark(&self.tree, id, true);
                    self.a11y.inserted(&self.tree, id);
                }
                self.focus_moved(&moved);
                self.children_changed(args[0]);
                left.dedup();
                for parent in left {
                    if parent != args[0] {
                        self.children_changed(parent);
                        self.a11y.siblings_changed(&self.tree, parent);
                    }
                }
                if let Some(target) = target {
                    self.a11y.siblings_changed(&self.tree, target);
                }
            }
            op::REMOVE if self.tree.get(args[0]).is_none() => {
                return Err(OpError::MissingNode(args[0]));
            }
            op::REMOVE => self.remove(args[0]),
            op::SET_TEXT => {
                if let Some(node) = self.tree.get_mut(args[0]) {
                    node.kind = Kind::Text(text(args[1])?.clone());
                }
                self.a11y.mark(&self.tree, args[0], false);
                if let Some(parent) = self.tree.get(args[0]).and_then(|node| node.parent) {
                    self.vector_changed(parent);
                    self.invalidate(parent, RESTYLE_SELF);
                    self.content_changed(parent);
                    self.layout.invalidate(&self.tree, parent);
                }
            }
            op::SET_ATTR => {
                let (name, value) = (text(args[1])?, text(args[2])?);
                let resolved = self
                    .base_url
                    .as_ref()
                    .filter(|_| name == "style")
                    .and_then(|base| css::absolutize(value, base));
                let before = self.keys(args[0], name);
                if let Some(element) = self.tree.element_mut(args[0]) {
                    element.set_attr(name, resolved.as_deref().unwrap_or(value));
                }
                if name == SURFACE {
                    self.surface_changed(args[0]);
                }
                self.ids_changed |= name == "id";
                self.attribute_changed(args[0], name, &before);
            }
            op::REMOVE_ATTR => self.remove_attribute(args[0], text(args[1])?),
            op::SET_STATE => {
                let mut changed = u32::MAX;
                if let Some(element) = self.tree.element_mut(args[0]) {
                    let owned = reconcile::OWNED_STATES;
                    let before = element.state.0;
                    element.state = State((element.state.0 & owned) | (args[1] & !owned));
                    changed = before ^ element.state.0;
                    self.focused.retain(|&id| id != args[0]);
                    if element.state.has(State::FOCUS) {
                        self.focused.push(args[0]);
                    }
                }
                if changed & State::CLICK_LISTENER != 0 {
                    self.a11y.mark(&self.tree, args[0], true);
                }
                self.states_changed(args[0], changed);
                self.theme_changed(args[0]);
            }
            op::SET_NATURAL_SIZE => {
                let mut is_image = false;
                if let Some(element) = self.tree.element_mut(args[0]) {
                    let was_broken = element.broken;
                    element.broken = args[1] == u32::MAX && args[2] == u32::MAX;
                    element.natural =
                        (!element.broken && (args[1] > 0 || args[2] > 0)).then(|| {
                            Box::new(tree::Natural {
                                size: (args[1] as f32, args[2] as f32),
                                intrinsic: None,
                                orientation: 0,
                            })
                        });
                    is_image =
                        was_broken || parts::Widget::of(element) == Some(parts::Widget::Image);
                }
                if is_image {
                    self.invalidate(args[0], RESTYLE_SELF);
                }
                self.changes.attributes.push(args[0]);
                self.layout.invalidate(&self.tree, args[0]);
            }
            op::SET_ORIENTATION => {
                if let Some(natural) = self
                    .tree
                    .element_mut(args[0])
                    .and_then(|element| element.natural.as_mut())
                {
                    natural.orientation = u8::try_from(args[1]).unwrap_or(0);
                }
                self.changes.attributes.push(args[0]);
                self.layout.invalidate(&self.tree, args[0]);
            }
            op::SET_INTRINSIC_SIZE => {
                let length = |bits: u32| Some(f32::from_bits(bits)).filter(|value| *value >= 0.0);
                if let Some(natural) = self
                    .tree
                    .element_mut(args[0])
                    .and_then(|element| element.natural.as_mut())
                {
                    natural.intrinsic = Some(svg_image::Intrinsic {
                        width: length(args[1]),
                        height: length(args[2]),
                        ratio: length(args[3]).filter(|ratio| *ratio > 0.0),
                    });
                }
                self.changes.attributes.push(args[0]);
                self.layout.invalidate(&self.tree, args[0]);
            }
            op::SET_LABEL => {
                let label = text(args[1])?;
                if let Some(element) = self.tree.element_mut(args[0]) {
                    element.label = (!label.is_empty()).then(|| label.as_str().into());
                }
                self.invalidate(args[0], RESTYLE_SELF);
                self.a11y.mark(&self.tree, args[0], false);
                self.layout.invalidate(&self.tree, args[0]);
            }
            op::SET_BASE_URL => {
                self.base_url = url::Url::parse(text(args[0])?).ok();
                self.a11y.invalidate();
            }
            op::SET_TITLE => {
                text(args[0])?.clone_into(&mut self.title);
                self.a11y.mark(&self.tree, HTML, false);
            }
            op::ADD_SHEET => {
                let sheet = text(args[1])?;
                let resolved = self
                    .base_url
                    .as_ref()
                    .and_then(|base| css::absolutize(sheet, base));
                self.styler
                    .add_sheet(args[0], resolved.as_deref().unwrap_or(sheet));
                self.full_restyle = true;
                self.a11y.invalidate();
            }
            op::ADD_SCOPED_SHEET => {
                let sheet = text(args[1])?;
                let resolved = self
                    .base_url
                    .as_ref()
                    .and_then(|base| css::absolutize(sheet, base));
                self.styler.add_scoped_sheet(
                    args[0],
                    resolved.as_deref().unwrap_or(sheet),
                    (args[2] != op::NONE).then_some(args[2]),
                );
                self.full_restyle = true;
                self.a11y.invalidate();
            }
            op::ATTACH_SHADOW => {
                if self.tree.get(args[0]).is_none() {
                    return Err(OpError::MissingNode(args[0]));
                }
                self.tree.attach_shadow(args[0], args[1]);
            }
            op::ATTACH_FRAME => {
                if self.tree.get(args[0]).is_none() {
                    return Err(OpError::MissingNode(args[0]));
                }
                let root = (args[1] != op::NONE).then_some(args[1]);
                if root.is_some_and(|root| self.tree.is_composed_ancestor(root, args[0])) {
                    return Err(OpError::Hierarchy);
                }
                self.tree.attach_frame(args[0], root);
            }
            op::ASSIGN_SLOT => {
                let nodes = self.slots.entry(args[0]).or_default();
                if args[1] != op::NONE {
                    nodes.push(args[1]);
                }
            }
            op::SET_CUSTOM_STATES => {
                let states = text(args[1])?
                    .split_ascii_whitespace()
                    .map(str::to_owned)
                    .collect();
                if let Some(element) = self.tree.element_mut(args[0]) {
                    element.states = states;
                }
                self.state_changed(args[0]);
            }
            op::SET_TOP_LAYER => {
                let mut top_layer: Vec<NodeId> = Vec::new();
                let mut anchors: Vec<(NodeId, Option<NodeId>)> = Vec::new();
                for token in text(args[0])?.split_ascii_whitespace() {
                    let (id, anchor) = token.split_once(':').unwrap_or((token, ""));
                    let Ok(id) = id.parse() else {
                        continue;
                    };
                    top_layer.push(id);
                    anchors.push((id, anchor.parse().ok()));
                }
                let mut changed: Vec<NodeId> = Vec::new();
                for id in self.layout.top_layer.clone() {
                    if !top_layer.contains(&id) && self.layout.set_implicit_anchor(id, None) {
                        changed.push(id);
                    }
                }
                for (id, anchor) in anchors {
                    if self.layout.set_implicit_anchor(id, anchor) {
                        changed.push(id);
                    }
                }
                for id in changed {
                    self.layout.invalidate(&self.tree, id);
                }
                if top_layer != self.layout.top_layer {
                    let moved: Vec<NodeId> = self
                        .layout
                        .top_layer
                        .iter()
                        .chain(&top_layer)
                        .filter_map(|&id| self.tree.get(id).and_then(|node| node.parent))
                        .chain([tree::HTML])
                        .collect();
                    self.layout.top_layer = top_layer;
                    for id in moved {
                        self.layout.invalidate(&self.tree, id);
                    }
                    self.a11y.mark(&self.tree, tree::HTML, true);
                }
            }
            op::SET_DEFAULT_ARIA => {
                let defaults: Vec<(String, String)> = text(args[1])?
                    .lines()
                    .filter_map(|line| line.split_once('='))
                    .map(|(name, value)| (name.to_owned(), value.to_owned()))
                    .collect();
                if let Some(element) = self.tree.element_mut(args[0]) {
                    element.aria_defaults = (!defaults.is_empty()).then(|| Box::new(defaults));
                }
                self.a11y.relink();
                self.a11y.mark(&self.tree, args[0], true);
            }
            op::SET_ARIA_ELEMENTS => {
                let lists: Vec<(String, Vec<NodeId>)> = text(args[2])?
                    .lines()
                    .filter_map(|line| line.split_once('='))
                    .map(|(name, ids)| {
                        let targets = ids
                            .split_ascii_whitespace()
                            .filter_map(|id| id.parse().ok())
                            .collect();
                        (name.to_owned(), targets)
                    })
                    .collect();
                if let Some(element) = self.tree.element_mut(args[0]) {
                    let mut elements = element.aria_elements.take().unwrap_or_default();
                    if args[1] == 0 {
                        elements.explicit = lists;
                    } else {
                        elements.defaults = lists;
                    }
                    element.aria_elements = (!elements.explicit.is_empty()
                        || !elements.defaults.is_empty())
                    .then_some(elements);
                }
                self.a11y.relink();
                self.a11y.mark(&self.tree, args[0], true);
            }
            op::REMOVE_SHEET => {
                self.styler.remove_sheet(args[0]);
                self.full_restyle = true;
                self.a11y.invalidate();
            }
            op::DESTROY => self.destroy(args[0]),
            _ => return Err(OpError::Unknown),
        }
        Ok(())
    }

    fn destroy(&mut self, id: NodeId) {
        self.scrolls = self.scrolls.wrapping_add(1);
        self.scroll.remove(&id);
        self.a11y.detach(&self.tree, id);
        if let Some(parent) = self.tree.node(id).parent {
            self.vector_changed(parent);
            self.layout.invalidate(&self.tree, parent);
            self.position_changed(id);
            self.focus_moved(&[id]);
            self.tree.detach(id);
            self.children_changed(parent);
            self.a11y.mark(&self.tree, parent, false);
        }
        let subtree = self.subtree(id);
        let animated = self.animation.has_any();
        for &node in &subtree {
            if animated {
                self.animation.forget(node);
            }
            if let Some(style) = self.styles.get_mut(node) {
                *style = None;
            }
        }
        self.layout.forget(subtree);
        self.tree.destroy(id);
        self.focused.retain(|&id| self.tree.get(id).is_some());
        self.snap_target = self.snap_target.filter(|&id| self.tree.get(id).is_some());
        self.active.retain(|&id| self.tree.get(id).is_some());
        if !self.layout.surfaces.is_empty() {
            let tree = &self.tree;
            self.layout.surfaces.retain(|&id| tree.get(id).is_some());
        }
    }

    fn remove(&mut self, id: NodeId) {
        if self.animation.has_any() {
            let removed = self.subtree(id);
            self.animation.detach(&removed);
        }
        self.vector_changed(id);
        self.ids_changed |= self.has_ids(id);
        self.metas_changed |= self.has_metas(id);
        let parent = self.tree.node(id).parent;
        let dom_parent = self.tree.dom_parent(id);
        if let Some(parent) = parent {
            self.layout.invalidate(&self.tree, parent);
        }
        self.position_changed(id);
        self.focus_moved(&[id]);
        self.a11y.detach(&self.tree, id);
        self.layout.forget(self.subtree(id));
        self.tree.detach(id);
        if let Some(dom_parent) = dom_parent {
            self.children_changed(dom_parent);
        }
        if let Some(parent) = parent {
            self.children_changed(parent);
            self.a11y.mark(&self.tree, parent, false);
            self.a11y.siblings_changed(&self.tree, parent);
        }
    }

    fn remove_attribute(&mut self, id: NodeId, name: &str) {
        let before = self.keys(id, name);
        if let Some(element) = self.tree.element_mut(id) {
            element.remove_attr(name);
        }
        if name == SURFACE {
            self.surface_changed(id);
        }
        self.ids_changed |= name == "id";
        self.attribute_changed(id, name, &before);
    }

    fn box_parent(&self, id: NodeId) -> Option<NodeId> {
        let mut current = self.tree.node(id).parent;
        while let Some(parent) = current {
            if self
                .styles
                .get(parent)
                .and_then(Option::as_ref)
                .is_none_or(|style| style.display != style::Display::Contents)
            {
                return Some(parent);
            }
            current = self.tree.node(parent).parent;
        }
        None
    }

    fn reflow(&mut self) -> Vec<[NodeId; 2]> {
        let mut rejected = Vec::new();
        for (slot, mut nodes) in std::mem::take(&mut self.slots) {
            if self.tree.get(slot).is_none() {
                continue;
            }
            nodes.retain(|&node| {
                let is_cycle = self.tree.is_composed_ancestor(node, slot);
                if is_cycle {
                    rejected.push([slot, node]);
                }
                !is_cycle && self.tree.get(node).is_some()
            });
            self.tree.assign(slot, nodes);
        }
        let mut unlinked = std::mem::take(&mut self.unlinked);
        let mut changed = self.tree.take_reflow();
        for id in changed.clone() {
            unlinked.extend(self.tree.children(id));
            changed.extend(self.tree.reflat(id));
        }
        for id in changed {
            self.flat_changed(id);
        }
        unlinked.retain(|&id| self.tree.get(id).is_some_and(|node| node.parent.is_none()));
        let mut lifted = false;
        while let Some(id) = unlinked.pop() {
            lifted |= self.layout.is_lifted(&self.tree, id);
            if let Some(style) = self.styles.get_mut(id)
                && style.take().is_some()
            {
                unlinked.extend(self.tree.children(id));
            }
        }
        if lifted {
            self.layout.invalidate(&self.tree, tree::HTML);
        }
        rejected
    }

    fn flat_changed(&mut self, id: NodeId) {
        self.vector_changed(id);
        self.layout.restructure();
        self.layout.invalidate(&self.tree, id);
        self.invalidate(id, RESTYLE_SUBTREE);
        self.children_changed(id);
        self.a11y.invalidate();
    }

    fn relative_changed(&mut self) {
        let touched = std::mem::take(&mut self.touched);
        if self.full_restyle {
            return;
        }
        let mut anchors = Vec::new();
        let mut seen = rustc_hash::FxHashSet::default();
        for id in touched {
            let mut current = Some(id);
            while let Some(node) = current {
                let Some(entry) = self.tree.get(node) else {
                    break;
                };
                if !seen.insert(node) {
                    break;
                }
                current = entry.dom.parent;
                let mut sibling = Some(node);
                while let Some(candidate) = sibling {
                    let Some(entry) = self.tree.get(candidate) else {
                        break;
                    };
                    let flags = entry.anchors.get();
                    if flags != 0 {
                        anchors.push((candidate, flags));
                    }
                    sibling = entry.dom.prev;
                }
            }
        }
        for (anchor, flags) in anchors {
            if flags & tree::ANCHORS_HAS_NON_SUBJECT == 0 {
                self.invalidate(anchor, RESTYLE_SELF);
                continue;
            }
            self.invalidate(anchor, RESTYLE_SUBTREE);
            for sibling in self.element_siblings(anchor, Reach::All, true) {
                self.invalidate(sibling, RESTYLE_SUBTREE);
            }
        }
        self.touched.clear();
    }

    fn keys(&self, id: NodeId, name: &str) -> Vec<String> {
        let Some(element) = self.tree.element(id) else {
            return Vec::new();
        };
        match name {
            "class" => element.classes.clone(),
            "id" => element.id.iter().cloned().collect(),
            _ => Vec::new(),
        }
    }

    fn attribute_changed(&mut self, id: NodeId, name: &str, before: &[String]) {
        if STATE_ATTRIBUTES.contains(&name) {
            self.element_changed(id);
            if matches!(name, "type" | "form") && self.styler.dependencies().default_buttons {
                self.content_changed(id);
            }
            if self
                .tree
                .element(id)
                .is_some_and(|element| matches!(element.tag.as_str(), "option" | "optgroup"))
            {
                self.content_changed(id);
            }
        } else {
            self.attribute_restyle(id, name, before);
        }
        if parts::Widget::reads(name) && self.tree.element(id).and_then(parts::Widget::of).is_some()
        {
            self.invalidate(id, RESTYLE_SELF);
        }
        if matches!(name, "id" | "for") {
            self.a11y.relink();
        }
        if matches!(name, "name" | "content" | "media") && self.is_meta(id) {
            self.metas_changed = true;
            self.dirty = true;
        }
        if !matches!(name, "class" | "style") && !name.starts_with("data-") {
            let subtree = matches!(
                name,
                "aria-hidden" | "inert" | "role" | "disabled" | "aria-disabled" | "open" | "alt"
            );
            self.a11y.mark(&self.tree, id, subtree);
        }
        self.changes.attributes.push(id);
        self.vector_changed(id);
        if self.tree.element(id).is_some_and(|element| {
            matches!(
                element.tag.as_str(),
                "img"
                    | "input"
                    | "textarea"
                    | "svg"
                    | "details"
                    | "ol"
                    | "li"
                    | "td"
                    | "th"
                    | "col"
                    | "colgroup"
            )
        }) {
            self.layout.invalidate(&self.tree, id);
        }
    }

    fn placed(&mut self, id: NodeId, perspective: bool) {
        if perspective {
            let children: Vec<NodeId> = self.tree.element_children(id).collect();
            self.changes.styles.extend(children);
        }
        if let Some(limit) = self.a11y.move_limit() {
            if self.a11y.moved.len() >= limit {
                self.a11y.moved.clear();
                self.a11y.geometry = true;
            } else {
                self.a11y.moved.push((id, a11y::Move::Subtree));
            }
        }
    }

    fn state_changed(&mut self, id: NodeId) {
        self.element_changed(id);
        if self
            .tree
            .element(id)
            .is_some_and(|element| element.tag == "option")
        {
            self.content_changed(id);
        }
        let ancestors: Vec<NodeId> =
            std::iter::successors(self.tree.node(id).parent, |&id| self.tree.node(id).parent)
                .collect();
        self.ancestors_changed(&ancestors);
    }

    fn ancestors_changed(&mut self, ancestors: &[NodeId]) {
        let bits = if self.styler.dependencies().ancestor_states {
            RESTYLE_SUBTREE
        } else {
            RESTYLE_SELF
        };
        for &ancestor in ancestors {
            self.invalidate(ancestor, bits);
        }
    }

    fn initial_style(&mut self) -> Rc<ComputedStyle> {
        match &self.initial_style {
            Some((env, style)) if *env == self.env => Rc::clone(style),
            _ => {
                let style = Rc::new(ComputedStyle::initial(&self.env));
                self.initial_style = Some((self.env, Rc::clone(&style)));
                style
            }
        }
    }

    fn initial_line(&self) -> f32 {
        style::line_unit(&ComputedStyle::initial(&self.env), self.measurer.as_ref())
    }

    fn restyle(&mut self, defer: bool) {
        self.styles.ensure(&self.tree, None);
        self.restyle.ensure(&self.tree, 0);
        if std::mem::take(&mut self.metas_changed) && self.scan_metas() {
            self.full_restyle = true;
            self.a11y.invalidate();
        }
        let full = std::mem::take(&mut self.full_restyle);
        if full {
            self.styler.prepare(&self.env);
        }
        self.styler.begin_restyle();
        self.animation.register(self.styler.registered());
        let initial = self.initial_style();
        let mut main_rem = self.styles[HTML]
            .as_deref()
            .map_or(self.env.medium(), |style| style.font_size);
        let mut initial_line = None;
        let has_surfaces = !self.layout.surfaces.is_empty();
        let mut stack = vec![(
            HTML,
            full,
            false,
            false,
            op::NONE,
            None::<Rc<style::ChangedVars>>,
            main_rem,
            op::NONE,
            None::<style::Independent>,
        )];
        while let Some((
            id,
            forced,
            reset,
            parent_hidden,
            surface,
            inherited,
            rem,
            frame,
            independent,
        )) = stack.pop()
        {
            let is_root = id == HTML || self.tree.is_document_root(id);
            let frame = match self.tree.node(id).parent {
                Some(host) if is_root && id != HTML => self
                    .tree
                    .element(host)
                    .and_then(|element| element.shadow)
                    .unwrap_or(frame),
                _ => frame,
            };
            let surface = if has_surfaces && self.layout.surfaces.contains(&id) {
                id
            } else {
                surface
            };
            let flags = std::mem::take(&mut self.restyle[id]);
            let mut force_children = forced || flags & RESTYLE_SUBTREE != 0;
            let mut reset_children = false;
            let mut changed_vars: Option<Rc<style::ChangedVars>> = None;
            let mut needs_compute = force_children
                || flags & RESTYLE_SELF != 0
                || (reset && self.animation.has_base(id))
                || self.styles[id]
                    .as_deref()
                    .is_none_or(|style| reset && style.explicit_inherit);
            if let Some(inherited) = inherited.as_ref().filter(|_| !needs_compute) {
                match self.inherit_vars(id, inherited) {
                    Some(change) => {
                        changed_vars = change;
                        if let Some(change) = changed_vars.clone() {
                            self.inherit_generated(id, &change, rem, &initial);
                        }
                    }
                    None => needs_compute = true,
                }
            }
            let mut inherited_only = None;
            let mut independent_children = None;
            if let Some(change) = independent.filter(|_| !needs_compute) {
                match self.inherit_independent(id, change) {
                    Some(Some(style)) => inherited_only = Some(style),
                    Some(None) => {}
                    None => needs_compute = true,
                }
            }
            if needs_compute || flags & RESTYLE_ANIMATION != 0 || inherited_only.is_some() {
                if inherited_only.is_none() {
                    self.layout.stats.restyled += 1;
                }
                let parent = self.tree.node(id).parent.filter(|_| !is_root);
                let parent_style = match parent {
                    Some(parent) => self.styles[parent].as_deref().expect("parent styled"),
                    None => &initial,
                };
                let resampled = if needs_compute || inherited_only.is_some() {
                    None
                } else {
                    self.animation.resample(id, parent_style)
                };
                let is_resample = resampled.is_some();
                let style = match inherited_only.take().or(resampled) {
                    Some(style) => style,
                    None => {
                        let env = if frame != op::NONE {
                            self.frame_env(frame)
                        } else if surface == op::NONE {
                            self.env
                        } else {
                            self.surface_env(surface)
                        };
                        let viewport = [env.width, env.height];
                        let lookup = container::Lookup {
                            tree: &self.tree,
                            styles: &self.styles,
                            sizes: &self.containers,
                            rem: if parent.is_some() {
                                rem
                            } else {
                                self.env.medium()
                            },
                            rlh: if parent.is_some() {
                                self.rlh
                            } else {
                                *initial_line.get_or_insert_with(|| {
                                    style::line_unit(&initial, self.measurer.as_ref())
                                })
                            },
                            viewport,
                            measurer: self.measurer.as_ref(),
                        };
                        let (base, important) =
                            self.styler
                                .compute(&lookup, id, parent_style, &initial, &env, None);
                        let styler = &self.styler;
                        let units = |base: &ComputedStyle| {
                            let measurer = self.measurer.as_ref();
                            let lh = style::line_unit(base, measurer);
                            let [ex, ch] = styler.font_units(base, measurer);
                            values::Units {
                                zoom: base.effective_zoom,
                                medium: self.env.medium() * base.effective_zoom,
                                em: base.font_size,
                                rem: if is_root { base.font_size } else { rem },
                                vw: viewport[0],
                                vh: viewport[1],
                                cqw: viewport[0],
                                cqh: viewport[1],
                                lh,
                                rlh: if id == HTML { lh } else { self.rlh },
                                ex,
                                ch,
                            }
                        };
                        let previous = self.styles[id]
                            .as_deref()
                            .filter(|previous| previous.display != style::Display::None);
                        let starting = (previous.is_none()
                            && base.display != style::Display::None
                            && !parent_hidden)
                            .then(|| {
                                styler.compute_starting(&lookup, id, parent_style, &initial, &env)
                            })
                            .flatten();
                        let keyframes = |name: &str| styler.keyframes(name).cloned();
                        let recompute = |overrides: &rustc_hash::FxHashMap<String, String>| {
                            styler.compute_animated(
                                &lookup,
                                id,
                                parent_style,
                                &initial,
                                &env,
                                overrides,
                            )
                        };
                        let mut animated = self.animation.style(
                            id,
                            base,
                            important,
                            starting.as_ref().or(previous),
                            parent_style,
                            &units,
                            parent_hidden,
                            &keyframes,
                            &recompute,
                        );
                        if self
                            .tree
                            .element(id)
                            .is_some_and(|element| matches!(&*element.tag, "input" | "textarea"))
                        {
                            let (placeholder, _) = styler.compute(
                                &lookup,
                                id,
                                &animated,
                                &initial,
                                &env,
                                Some(&select::PseudoElement::Placeholder(false)),
                            );
                            animated.placeholder =
                                Some(std::rc::Rc::new(style::Placeholder::of(&placeholder)));
                        }
                        if !styler.custom_highlight_names().is_empty() {
                            animated.custom_highlights =
                                custom_highlights(styler, &lookup, id, &animated, &initial, &env);
                        }
                        if styler.has_highlights()
                            && let Some([color, background]) = styler.highlight(
                                &lookup,
                                id,
                                &animated,
                                &initial,
                                &env,
                                select::PseudoElement::Selection,
                            )
                        {
                            let [inherited_color, inherited_background] = animated
                                .highlight
                                .as_deref()
                                .copied()
                                .unwrap_or([None, None]);
                            animated.highlight = Some(std::rc::Rc::new([
                                color.or(inherited_color),
                                background.or(inherited_background),
                            ]));
                        }
                        animated
                    }
                };
                let mut style = self.gate_fonts(style);
                if let Some(element) = self.tree.element(id) {
                    parts::reset_fallback(element, &mut style);
                    if capability::is_capability(element) {
                        capability::adjust(&mut style, &initial);
                    }
                }
                style.transition_scope = self.is_transition_scope(id);
                style.view_transition_scope |= style.transition_scope;
                style.skipped = match style.content_visibility {
                    container::HIDDEN => true,
                    container::AUTO => {
                        for value in &mut style.contain_intrinsic {
                            value.auto = true;
                        }
                        self.autos.insert(id);
                        !self.relevant.contains(&id)
                    }
                    _ => {
                        if self.autos.remove(&id) {
                            self.relevant.remove(&id);
                            self.determined.remove(&id);
                        }
                        false
                    }
                };
                if is_root && style.font_size != rem {
                    if id == HTML {
                        main_rem = style.font_size;
                    }
                    force_children = true;
                }
                if id == HTML {
                    let line = style::line_unit(&style, self.measurer.as_ref());
                    if line != self.rlh {
                        self.rlh = line;
                        force_children = true;
                    }
                }
                if self.tree.element(id).is_some_and(|element| element.svg)
                    && self.styles[id].as_deref() != Some(&style)
                    && let Some(root) = self.tree.svg_root(id)
                {
                    self.redraw.insert(root);
                }
                if let Some(previous) = self.styles[id].as_deref() {
                    if *previous != style {
                        if !is_resample || self.animation.inherits(id) {
                            if !self.children_inherit(previous, &style, &initial) {
                                reset_children = true;
                            } else if force_children {
                                force_children = true;
                            } else {
                                let independent = style::Independent::between(previous, &style);
                                let normalized = independent.map(|change| change.applied(previous));
                                match style::VarsChange::between(
                                    normalized.as_ref().unwrap_or(previous),
                                    &style,
                                    &initial,
                                    self.styler.registered(),
                                ) {
                                    style::VarsChange::Full => force_children = true,
                                    style::VarsChange::Unchanged => reset_children = true,
                                    style::VarsChange::Changed(change)
                                        if change.reads(self.styler.highlight_refs()) =>
                                    {
                                        force_children = true;
                                    }
                                    style::VarsChange::Changed(change) => {
                                        reset_children = change.resets();
                                        changed_vars = Some(change);
                                    }
                                }
                                independent_children = independent.filter(|_| !force_children);
                            }
                        }
                        self.changes.styles.push(id);
                        if !self.paint_changed && !style::repaints_only(previous, &style) {
                            self.paint_changed = true;
                        }
                        if anchor::disables(previous, &style) {
                            self.anchor_disabled.insert(id);
                        }
                        if anchor::moves_out_of_flow(previous, &style)
                            && let Some(scroller) =
                                std::iter::successors(self.tree.node(id).parent, |&node| {
                                    self.tree.node(node).parent
                                })
                                .find(|&node| node == HTML || self.is_scroll_container(node))
                        {
                            self.anchor_disabled.insert(scroller);
                        }
                        if previous.overflow_anchor != style.overflow_anchor {
                            self.anchors.clear();
                        }
                        if previous.display != style.display
                            || previous.visible != style.visible
                            || previous.skipped != style.skipped
                            || previous.overflow_x != style.overflow_x
                            || previous.overflow_y != style.overflow_y
                            || previous.position != style.position
                        {
                            self.a11y.mark(&self.tree, id, true);
                            if let Some(parent) = self.tree.node(id).parent {
                                self.a11y.mark(&self.tree, parent, false);
                            }
                        }
                        let placement = (!previous.paint.places_like(&style.paint)).then(|| {
                            previous.paint.perspective != style.paint.perspective
                                || previous.paint.perspective_origin
                                    != style.paint.perspective_origin
                        });
                        if layout::affects_layout(previous, &style)
                            || (placement.is_some() && !is_resample)
                        {
                            self.layout.invalidate(&self.tree, id);
                        }
                        if layout::changes_box(previous, &style) {
                            self.layout.restructure();
                            if let Some(parent) = self.tree.node(id).parent {
                                self.layout.invalidate(&self.tree, parent);
                            }
                        }
                        if let Some(perspective) = placement {
                            self.placed(id, perspective);
                        }
                    }
                } else {
                    force_children = true;
                    self.layout.invalidate(&self.tree, id);
                }
                if self.styles[id]
                    .as_deref()
                    .is_none_or(|previous| previous.generated != style.generated)
                {
                    self.numbering = true;
                }
                if style.snap.snaps() {
                    self.snap_containers.insert(id);
                } else {
                    self.snap_containers.remove(&id);
                }
                if style.scroll_target_group {
                    self.scroll_markers.target_groups.insert(id);
                }
                if self.styles[id]
                    .as_deref()
                    .map_or(&[0][..], |previous| &previous.paint.attachments)
                    != style.paint.attachments
                {
                    self.pins_stale = true;
                }
                if let Some(previous) = &self.styles[id]
                    && previous.vars == style.vars
                {
                    style.vars = previous.vars.clone();
                }
                style.settle_flow();
                self.styles[id] = Some(self.share_style(style));
                if self.tree.element(id).is_some() {
                    self.generate(id, rem, &initial);
                    self.track_letter(id, rem, &initial);
                    self.track_line(id, rem, &initial);
                }
            }
            let hidden = parent_hidden
                || self.styles[id]
                    .as_deref()
                    .is_some_and(|style| style.display == style::Display::None);
            let deferred = defer
                && !self.containers.contains_key(&id)
                && self.styles[id]
                    .as_deref()
                    .is_some_and(|style| style.container_type == container::SIZE);
            if deferred {
                self.deferred.push(id);
            } else if force_children
                || reset_children
                || changed_vars.is_some()
                || independent_children.is_some()
                || flags & RESTYLE_DESCENDANTS != 0
            {
                let rem = if is_root {
                    self.styles[id]
                        .as_deref()
                        .map_or(rem, |style| style.font_size)
                } else {
                    rem
                };
                stack.extend(self.tree.element_children(id).map(|child| {
                    (
                        child,
                        force_children,
                        reset_children,
                        hidden,
                        surface,
                        changed_vars.clone(),
                        rem,
                        frame,
                        independent_children,
                    )
                }));
            }
        }
        self.number();
        self.sync_letters(main_rem, &initial);
        self.sync_lines(main_rem, &initial);
    }

    fn inherit_independent(
        &self,
        id: NodeId,
        change: style::Independent,
    ) -> Option<Option<ComputedStyle>> {
        let element = self.tree.element(id)?;
        let previous = self.styles[id].as_deref()?;
        if matches!(&*element.tag, "input" | "textarea")
            || previous.explicit_inherit
            || self.animation.has_base(id)
            || previous.motion.may_animate_independent()
        {
            return None;
        }
        let mut style = previous.clone();
        Some(change.inherit(&mut style).then_some(style))
    }

    fn share_style(&mut self, style: ComputedStyle) -> Rc<ComputedStyle> {
        if let Some(index) = self
            .shared_styles
            .iter()
            .position(|shared| **shared == style)
        {
            let shared = self.shared_styles.remove(index);
            self.shared_styles.push(shared.clone());
            return shared;
        }
        if self.shared_styles.len() == SHARED_STYLES {
            self.shared_styles.remove(0);
        }
        let style = Rc::new(style);
        self.shared_styles.push(style.clone());
        style
    }

    fn inherit_vars(
        &mut self,
        id: NodeId,
        inherited: &style::ChangedVars,
    ) -> Option<Option<Rc<style::ChangedVars>>> {
        if self
            .tree
            .element(id)
            .is_none_or(|element| matches!(&*element.tag, "input" | "textarea"))
            || !self.animation.inherit_vars(id, inherited)
        {
            return None;
        }
        inherited.inherit(Rc::make_mut(self.styles[id].as_mut()?))
    }

    fn children_inherit(
        &self,
        previous: &ComputedStyle,
        style: &ComputedStyle,
        initial: &ComputedStyle,
    ) -> bool {
        self.animation.has_any()
            || self.styler.dependencies().containers
            || previous.display != style.display
            || ComputedStyle::inheriting(previous, initial)
                != ComputedStyle::inheriting(style, initial)
    }

    pub fn next_due(&self) -> Option<f64> {
        if self.host_played.is_empty() {
            return None;
        }
        self.animation
            .next_due(&self.host_played)
            .map(|due| due - self.animation.clock_offset())
    }

    pub fn observe(&mut self, now: f64) {
        if !self.host_played.is_empty() {
            self.animation.observe(now);
        }
    }

    pub fn is_updating(&self) -> bool {
        self.updating
    }

    pub fn frame_update(&mut self) {
        let framing = std::mem::replace(&mut self.framing, true);
        self.update();
        self.framing = framing;
    }

    pub fn update(&mut self) {
        if self.updating {
            self.skipped_update = true;
            return;
        }
        self.updating = true;
        self.run_update();
        self.updating = false;
        if std::mem::take(&mut self.fonts_invalid) {
            self.invalidate_fonts();
        }
        if std::mem::take(&mut self.skipped_update) {
            self.dirty = true;
        }
    }

    fn run_update(&mut self) {
        device::set_env(&self.env);
        if !self.framing
            && !self.host_played.is_empty()
            && self.animation.time() != self.host_sampled
        {
            self.host_sampled = self.animation.time();
            let played: Vec<NodeId> = self.host_played.iter().copied().collect();
            for id in played {
                self.animation_changed(id);
            }
        }
        if std::mem::take(&mut self.fonts_reported) {
            self.update_font_gates();
        }
        if !self.dirty {
            if std::mem::take(&mut self.pins_scrolled) {
                self.sync_pins();
                if !self.refit_anchored() {
                    self.veil_anchored();
                    return;
                }
                self.dirty = true;
            } else {
                return;
            }
        }
        self.pins_scrolled = false;
        self.sync_timelines();
        let mut anchoring = None;
        for pass in 0..CONTAINER_PASSES {
            self.restyle(pass == 0 && self.styler.dependencies().containers);
            self.sync_transition();
            self.sync_hoist();
            if self.layout.needs_layout() {
                self.paint_changed = true;
                if anchoring.is_none() {
                    anchoring = Some(self.note_anchors());
                }
                let specs: Vec<SurfaceSpec> = self
                    .surface_roots()
                    .into_iter()
                    .map(|id| SurfaceSpec {
                        id,
                        width: self
                            .surfaces
                            .get(&id)
                            .map_or(self.env.width, |surface| surface.width),
                        fit: self
                            .tree
                            .element(id)
                            .and_then(|element| element.attr(SURFACE))
                            == Some("fit"),
                    })
                    .collect();
                self.unsplit();
                let tail = self.render.split_off(self.main_len);
                let laid = Layout::new(
                    &self.tree,
                    &self.styles,
                    &mut self.layout,
                    self.measurer.as_ref(),
                    self.views.as_ref(),
                    self.env.profile,
                )
                .run(
                    self.env.width,
                    self.env.height,
                    &specs,
                    Some((&mut self.render, &self.render_index)),
                );
                if laid.main.is_none() {
                    self.main_len = self.render.len();
                    self.render.extend(tail);
                    for id in &laid.removed {
                        self.render_index.remove(id);
                    }
                    if let Some(start) = laid.spliced {
                        for (index, node) in self.render.iter().enumerate().skip(start) {
                            self.render_index.insert(node.id, index);
                        }
                    }
                }
                for url in self.layout.wanted_shape_images() {
                    if !self.shape_allowed(&url, true) {
                        continue;
                    }
                    if let Some(picture) = self.image(&url) {
                        for id in self.layout.shape_image(&url, Some(picture)) {
                            self.layout.invalidate(&self.tree, id);
                        }
                    }
                }
                let structural = laid.main.is_some() || !laid.surfaces.is_empty();
                if structural {
                    self.changes.layout = true;
                    self.synced.layout = false;
                    self.a11y.geometry = true;
                    for list in [
                        &mut self.changes.moved,
                        &mut self.changes.touched,
                        &mut self.changes.inserted,
                        &mut self.changes.reparented,
                    ] {
                        list.clear();
                    }
                    self.synced.moved = 0;
                } else {
                    if let Some(limit) = self.a11y.move_limit() {
                        let shifted: rustc_hash::FxHashSet<NodeId> =
                            laid.shifted.iter().copied().collect();
                        for &id in laid.moved.iter().chain(&laid.inserted) {
                            if self.a11y.moved.len() >= limit {
                                self.a11y.moved.clear();
                                self.a11y.geometry = true;
                                break;
                            }
                            if let Some(node) = self.render_node(id) {
                                let node = node.node;
                                let kind = if self.style(node).is_some_and(|style| {
                                    style.paint.has_transform() || style.paint.perspective.is_some()
                                }) {
                                    a11y::Move::Subtree
                                } else if shifted.contains(&node) {
                                    a11y::Move::Shift
                                } else {
                                    a11y::Move::Own
                                };
                                self.a11y.moved.push((node, kind));
                            }
                        }
                    }
                    if !self.changes.layout {
                        self.changes.moved.extend_from_slice(&laid.moved);
                        self.changes.touched.extend_from_slice(&laid.touched);
                        self.changes.inserted.extend_from_slice(&laid.inserted);
                        self.changes.reparented.extend_from_slice(&laid.reparented);
                    } else if !laid.moved.is_empty()
                        || !laid.touched.is_empty()
                        || !laid.inserted.is_empty()
                        || !laid.reparented.is_empty()
                    {
                        self.synced.layout = false;
                    }
                    self.changes.removed.extend_from_slice(&laid.removed);
                    if self.changes.moved.len() + self.changes.inserted.len()
                        > self.render.len() + 64
                    {
                        self.changes.layout = true;
                        self.synced.layout = false;
                        for list in [
                            &mut self.changes.moved,
                            &mut self.changes.touched,
                            &mut self.changes.inserted,
                            &mut self.changes.reparented,
                        ] {
                            list.clear();
                        }
                        self.synced.moved = 0;
                    }
                }
                self.merge(laid, &specs);
                self.pins_stale = true;
            }
            let containers = self.sync_containers();
            let frames = self.sync_frames();
            let relevance = self.sync_relevance();
            let states = self.sync_scroll_states();
            let columns = self.sync_column_markers();
            let refit = self.refit_anchored();
            if !self.sync_timelines()
                && !containers
                && !frames
                && !relevance
                && !states
                && !columns
                && !refit
            {
                break;
            }
        }
        if let Some(pending) = anchoring {
            self.adjust_anchors(pending);
        }
        self.clamp_scrolls();
        self.hide_skipped();
        self.sync_pins();
        self.veil_anchored();
        self.sync_drawings();
        self.sync_clips();
        self.sync_filters();
        let painted = self.sync_masks();
        let ids_changed = std::mem::take(&mut self.ids_changed);
        let rebuilt = (!self.split || std::mem::take(&mut self.restructure)) && self.resplit();
        if self.changes.layout && self.changes.styles.len() > self.render.len() + 64 {
            self.changes.styles.clear();
        }
        self.synced = Synced {
            layout: self.changes.layout,
            moved: self.changes.moved.len(),
            styles: self.changes.styles.len(),
        };
        self.tree.recycle();
        self.hits.get_mut().clear();
        let changed = std::mem::take(&mut self.paint_changed)
            || ids_changed
            || rebuilt
            || self.has_view_transitions();
        if changed {
            self.trees.get_mut().clear();
        } else {
            debug_assert!(self.trees.borrow().iter().all(|(&(start, end), tree)| {
                format!("{tree:?}") == format!("{:?}", self.paint_tree(start..end))
            }));
        }
        if let Some(tree) = painted.filter(|_| !rebuilt) {
            self.trees.get_mut().insert((0, self.render.len()), tree);
        }
        self.dirty = false;
    }

    fn fresh_layout(&self) -> bool {
        self.changes.layout && !self.synced.layout
    }

    fn fresh_styles(&self) -> &[NodeId] {
        &self.changes.styles[self.synced.styles.min(self.changes.styles.len())..]
    }

    fn sync_pins(&mut self) {
        if std::mem::take(&mut self.pins_stale) {
            let mut pins = rustc_hash::FxHashMap::default();
            for node in &self.render[..self.main_len] {
                if node.id == node.style_of
                    && (self.style(node.id).is_some_and(|style| {
                        matches!(
                            style.position,
                            style::Position::Fixed | style::Position::Sticky
                        )
                    }) || self
                        .layout
                        .anchored(node.id)
                        .is_some_and(|anchored| anchored.anchor.is_some()))
                {
                    pins.insert(
                        node.id,
                        self.pins.get(&node.id).copied().unwrap_or_default(),
                    );
                }
            }
            self.pins = pins;
            self.attached = self.render[..self.main_len]
                .iter()
                .filter(|node| {
                    node.id == node.style_of
                        && self.style(node.id).is_some_and(|style| {
                            style.paint.attachments.iter().any(|&kind| kind != 0)
                        })
                })
                .map(|node| node.id)
                .collect();
        }
        let mut moved = false;
        if std::mem::take(&mut self.attached_scrolled) {
            self.changes.touched.extend_from_slice(&self.attached);
            moved = true;
        }
        self.pins.retain(|&id, _| self.tree.get(id).is_some());
        let ids: Vec<NodeId> = self.pins.keys().copied().collect();
        for id in ids {
            let pin = self
                .render_index
                .get(&id)
                .map_or([0.0, 0.0], |&index| self.pin(index, false));
            if self.pins.insert(id, pin) != Some(pin) {
                self.changes.touched.push(id);
                moved = true;
            }
        }
        self.timelines_moved |= moved;
    }

    fn refit_anchored(&mut self) -> bool {
        let mut stale = Vec::new();
        for (id, anchored) in self.layout.anchored_all() {
            if !anchored.checks {
                continue;
            }
            let Some((delta, _)) = self.anchor_scroll(id) else {
                continue;
            };
            if delta == [0.0, 0.0] {
                continue;
            }
            let fits = (0..2).all(|axis| {
                let [low, high, start, end] = anchored.bounds[axis];
                start - delta[axis] >= low - 0.01 && end - delta[axis] <= high + 0.01
            });
            if !anchored.fits || !fits {
                stale.push(id);
            }
        }
        for &id in &stale {
            self.layout.invalidate(&self.tree, id);
        }
        !stale.is_empty()
    }

    fn veil_anchored(&mut self) {
        let mut roots = rustc_hash::FxHashSet::default();
        for (id, anchored) in self.layout.anchored_all() {
            if anchored.hidden
                || self.style(id).is_some_and(|style| {
                    style.anchoring.visibility() & anchored::ANCHORS_VISIBLE != 0
                }) && self.anchor_scroll(id).is_some_and(|(_, clipped)| clipped)
            {
                roots.insert(id);
            }
        }
        if roots.is_empty() && !self.veiled {
            return;
        }
        let mut changed = false;
        self.veiled = false;
        for index in 0..self.main_len {
            let mut current = Some(self.render[index].node);
            let mut veil = false;
            while let Some(id) = current.filter(|_| !roots.is_empty()) {
                if roots.contains(&id) {
                    veil = true;
                    break;
                }
                current = self.tree.flat_parent(id);
            }
            let node = &mut self.render[index];
            if veil && !node.hidden {
                node.hidden = true;
                node.veiled = true;
            } else if !veil && node.veiled {
                node.hidden = false;
                node.veiled = false;
            } else {
                self.veiled |= node.veiled;
                continue;
            }
            self.veiled |= node.veiled;
            self.changes.touched.push(node.node);
            changed = true;
        }
        if changed {
            self.hits.get_mut().clear();
        }
    }

    fn anchor_chain(&self, id: NodeId) -> Option<([f32; 2], layout::Frame, Vec<NodeId>)> {
        let anchored = self.layout.anchored(id)?;
        let anchor = anchored.anchor?;
        let fixed = self
            .style(id)
            .is_some_and(|style| style.position == style::Position::Fixed);
        let origin = self.layout_origin(anchor)?;
        let frame = self.render_node(anchor)?.frame;
        let mut chain = Vec::new();
        let mut current = self.tree.flat_parent(anchor);
        while let Some(ancestor) = current {
            if Some(ancestor) == anchored.container || ancestor == HTML && !fixed {
                break;
            }
            chain.push(ancestor);
            current = self.tree.flat_parent(ancestor);
        }
        Some((origin, frame, chain))
    }

    fn anchor_scroll(&self, id: NodeId) -> Option<([f32; 2], bool)> {
        let anchored = self.layout.anchored(id)?;
        let (origin, frame, chain) = self.anchor_chain(id)?;
        let mut shift = [0.0, 0.0];
        let mut hidden = false;
        for ancestor in chain {
            let (sx, sy) = self.scroll_offset(ancestor);
            if ancestor != HTML
                && self.style(ancestor).is_some_and(|style| {
                    style.overflow_x != Overflow::Visible || style.overflow_y != Overflow::Visible
                })
                && let Some([x, y, width, height]) = self.padding_box(ancestor)
            {
                let left = origin[0] - shift[0] - sx;
                let top = origin[1] - shift[1] - sy;
                if left + frame.width <= x
                    || left >= x + width
                    || top + frame.height <= y
                    || top >= y + height
                {
                    hidden = true;
                }
            }
            shift = [shift[0] + sx, shift[1] + sy];
        }
        let delta: [f32; 2] = std::array::from_fn(|axis| {
            if anchored.follows[axis] {
                shift[axis] - anchored.shift[axis]
            } else {
                0.0
            }
        });
        Some((delta, hidden))
    }

    pub(crate) fn pin(&self, index: usize, painted: bool) -> [f32; 2] {
        self.pin_of(index, painted).map_or([0.0, 0.0], |pin| {
            pin.at(|at| {
                let (x, y) = self.scroll_offset(pin.scrollers[at]);
                [x, y]
            })
        })
    }

    pub(crate) fn pin_of(&self, index: usize, painted: bool) -> Option<pin::Pin> {
        let node = self.render[..self.main_len].get(index)?;
        if node.id != node.style_of {
            return None;
        }
        let mut out = pin::Pin::default();
        match self.style(node.id).map(|style| style.position) {
            Some(style::Position::Fixed) => self.fixed_pin(node, painted, &mut out),
            Some(style::Position::Sticky) => self.sticky_pin(node, &mut out),
            _ => {}
        }
        if let Some(anchored) = self.layout.anchored(node.id)
            && let Some((_, _, chain)) = self.anchor_chain(node.id)
        {
            out.follows = Some((anchored.follows, anchored.shift));
            out.scrollers.extend(chain);
        }
        (out.fixed > 0 || out.sticky.is_some() || out.follows.is_some()).then_some(out)
    }

    fn fixed_pin(&self, node: &RenderNode, painted: bool, out: &mut pin::Pin) {
        let mut chain = Vec::new();
        let mut anchored = !painted;
        let mut current = node.parent;
        while let Some(id) = current {
            let Some(ancestor) = self.render_node(id) else {
                break;
            };
            if self.style(id).is_some_and(|style| {
                layout::holds_fixed(style)
                    || container::used_contain(style, false)
                        & (container::CONTAIN_LAYOUT | container::CONTAIN_PAINT)
                        != 0
            }) {
                return;
            }
            anchored |= self.layer(ancestor).stacking;
            if anchored {
                chain.push(id);
            }
            current = ancestor.parent;
        }
        out.fixed = chain.len();
        out.scrollers = chain;
    }

    fn sticky_pin(&self, node: &RenderNode, out: &mut pin::Pin) {
        let Some(style) = self.style(node.id) else {
            return;
        };
        let scroller = self.scroll_container(node.id);
        let (Some(origin), Some(scroller_node)) =
            (self.layout_origin(node.id), self.render_node(scroller))
        else {
            return;
        };
        let size = self.client_size(scroller_node);
        let port = if scroller == HTML {
            [0.0, 0.0]
        } else {
            let Some([x, y, _, _]) = self.padding_box(scroller) else {
                return;
            };
            [x, y]
        };
        let Some(parent) = self.tree.get(node.id).and_then(|node| node.parent) else {
            return;
        };
        let (Some(block), Some(parent_node)) = (self.padding_box(parent), self.render_node(parent))
        else {
            return;
        };
        let extent = if parent == scroller {
            [
                block[2].max(parent_node.content[0]),
                block[3].max(parent_node.content[1]),
            ]
        } else {
            [block[2], block[3]]
        };
        let padding = parent_node.padding;
        let axis = |axis: usize| {
            let (start_side, end_side) = if axis == 1 { (0, 2) } else { (3, 1) };
            pin::StickyAxis {
                position: origin[axis],
                length: if axis == 1 {
                    node.frame.height
                } else {
                    node.frame.width
                },
                block_start: block[axis] + padding[start_side],
                block_end: block[axis] + extent[axis] - padding[end_side],
                port: port[axis],
                pad_start: scroller_node.padding[start_side],
                pad_end: scroller_node.padding[end_side],
                size: size[axis],
                start: style.inset[start_side].map(|inset| inset.resolve(size[axis])),
                end: style.inset[end_side].map(|inset| inset.resolve(size[axis])),
            }
        };
        out.sticky = Some([axis(0), axis(1)]);
        out.scrollers.push(scroller);
    }

    fn merge(&mut self, laid: layout::Laid, specs: &[SurfaceSpec]) {
        if laid.main.is_none() && laid.surfaces.is_empty() {
            return;
        }
        match laid.main {
            Some(main) => {
                self.main_len = main.len();
                self.render = main;
            }
            None => self.render.truncate(self.main_len),
        }
        self.surface_nodes
            .retain(|(id, _)| specs.iter().any(|spec| spec.id == *id));
        for (id, nodes) in laid.surfaces {
            match self
                .surface_nodes
                .iter_mut()
                .find(|(other, _)| *other == id)
            {
                Some(entry) => entry.1 = nodes,
                None => self.surface_nodes.push((id, nodes)),
            }
        }
        self.surface_nodes.sort_unstable_by_key(|(id, _)| *id);
        for (_, nodes) in &self.surface_nodes {
            self.render.extend(nodes.iter().cloned());
        }
        self.render_index.clear();
        for (index, node) in self.render.iter().enumerate() {
            self.render_index.entry(node.id).or_insert(index);
        }
    }

    fn range_of(&self, root: NodeId) -> Option<std::ops::Range<usize>> {
        if root == HTML {
            return Some(0..self.main_len);
        }
        let mut start = self.main_len;
        for (id, nodes) in &self.surface_nodes {
            if *id == root {
                return Some(start..start + nodes.len());
            }
            start += nodes.len();
        }
        None
    }

    fn sync_drawings(&mut self) {
        let mut forced = std::mem::take(&mut self.redraw);
        if self.ids_changed {
            forced.extend(self.drawings.keys().copied());
        }
        let mut roots: Vec<NodeId> = forced.iter().copied().collect();
        let is_svg = |tree: &tree::Tree, id: NodeId| {
            tree.element(id)
                .is_some_and(|element| element.svg && element.tag == "svg")
        };
        if self.fresh_layout() {
            let stale: Vec<NodeId> = self
                .drawings
                .keys()
                .copied()
                .filter(|&id| {
                    !self.render_index.contains_key(&id)
                        || !(is_svg(&self.tree, id) || self.glyph(id).is_some())
                })
                .collect();
            for id in stale {
                self.drawings.remove(&id);
                self.drawing_generation += 1;
                self.changes.styles.push(id);
            }
            roots.extend(
                self.render
                    .iter()
                    .filter(|node| {
                        node.id == node.style_of
                            && matches!(
                                node.paint,
                                layout::Paint::Box | layout::Paint::Inline { .. }
                            )
                    })
                    .map(|node| node.id)
                    .filter(|&id| is_svg(&self.tree, id) || self.glyph(id).is_some()),
            );
        } else {
            roots.extend(
                self.changes.moved[self.synced.moved.min(self.changes.moved.len())..]
                    .iter()
                    .copied()
                    .filter(|&id| self.tree.get(id).is_some() && is_svg(&self.tree, id)),
            );
            roots.extend(
                self.fresh_styles()
                    .iter()
                    .copied()
                    .filter(|&id| self.tree.get(id).is_some() && self.glyph(id).is_some()),
            );
        }
        roots.sort_unstable();
        roots.dedup();
        let mut device_frames = None;
        for id in roots {
            let glyph = self
                .glyph(id)
                .map(|(glyph, color)| (self.place_glyph(id, glyph, &mut device_frames), color));
            let (Some(node), Some(style)) = (self.render_node(id), self.style(id)) else {
                continue;
            };
            if glyph.is_none() && !is_svg(&self.tree, id) {
                continue;
            }
            let left = style.border(3) + node.padding[3];
            let top = style.border(0) + node.padding[0];
            let size = [
                (node.frame.width - left - style.border(1) - node.padding[1]).max(0.0),
                (node.frame.height - top - style.border(2) - node.padding[2]).max(0.0),
            ];
            let offset = [left, top];
            let clips = crate::container::clips(style) || style.overflow_y != Overflow::Visible;
            let previous = self.drawings.get(&id);
            if glyph.is_none()
                && !forced.contains(&id)
                && previous.is_some_and(|drawing| drawing.size == size && drawing.offset == offset)
            {
                continue;
            }
            let mut markup = match glyph {
                Some((glyph, color)) => vector::Markup {
                    text: glyph::markup(glyph, size, color),
                    ..vector::Markup::default()
                },
                None => vector::markup(&self.tree, &self.styles, id, size, self.measurer.as_ref()),
            };
            self.resolve_sources(&mut markup);
            let previous = self.drawings.get(&id);
            if previous.is_some_and(|drawing| drawing.markup == markup && drawing.offset == offset)
            {
                continue;
            }
            let mut hasher = std::collections::hash_map::DefaultHasher::new();
            std::hash::Hash::hash(&markup.text, &mut hasher);
            std::hash::Hash::hash(&offset.map(f32::to_bits), &mut hasher);
            std::hash::Hash::hash(&self.env.scale.to_bits(), &mut hasher);
            std::hash::Hash::hash(&self.font_swaps, &mut hasher);
            let key = std::hash::Hasher::finish(&hasher).max(1);
            let list = std::cell::OnceCell::new();
            if !markup.foreign.is_empty() {
                let _ = list.set(vector::build(&markup, offset, self.env.scale));
            }
            let tree = &self.tree;
            self.foreign.retain(|&object, _| {
                tree.get(object).is_some() && tree.svg_root(object) != Some(id)
            });
            for &object in &markup.foreign {
                let placed = list.get().and_then(|list| {
                    list.foreign
                        .iter()
                        .find(|(node, _)| *node == object)
                        .map(|(_, transform)| *transform)
                });
                self.foreign.insert(object, placed.unwrap_or([0.0; 6]));
                self.changes.styles.push(object);
            }
            let previous = self
                .drawings
                .get_mut(&id)
                .map(|drawing| {
                    self.restructure |= !drawing.members.is_empty();
                    std::mem::take(&mut drawing.ids)
                })
                .unwrap_or_default();
            let (members, ids) = match list.get() {
                Some(built)
                    if built
                        .commands
                        .iter()
                        .any(|command| matches!(command, vector::Command::Foreign { .. })) =>
                {
                    let mut planner = Planner {
                        layout: &mut self.layout,
                        list: built,
                        svg: id,
                        key,
                        content: [offset[0], offset[1], size[0], size[1]],
                        clips,
                        previous,
                        ids: rustc_hash::FxHashMap::default(),
                        seen: rustc_hash::FxHashMap::default(),
                        out: Vec::new(),
                    };
                    planner.walk(&vector::split(built), id);
                    (planner.out, planner.ids)
                }
                _ => (Vec::new(), rustc_hash::FxHashMap::default()),
            };
            self.restructure |= !members.is_empty();
            self.drawing_generation += 1;
            self.drawings.insert(
                id,
                Drawing {
                    key,
                    offset,
                    size,
                    markup,
                    list,
                    members,
                    ids,
                },
            );
            self.changes.styles.push(id);
        }
    }

    fn rebuild_render(&mut self, main: Vec<RenderNode>) {
        self.main_len = main.len();
        self.render = main;
        for (_, nodes) in &self.surface_nodes {
            self.render.extend(nodes.iter().cloned());
        }
        self.render_index.clear();
        for (index, node) in self.render.iter().enumerate() {
            self.render_index.entry(node.id).or_insert(index);
        }
    }

    fn unsplit(&mut self) -> rustc_hash::FxHashMap<NodeId, Member> {
        if !std::mem::take(&mut self.split) {
            return rustc_hash::FxHashMap::default();
        }
        let members = std::mem::take(&mut self.members);
        let restore = |nodes: &mut Vec<RenderNode>| {
            nodes.retain(|node| {
                members
                    .get(&node.id)
                    .is_none_or(|member| matches!(member.role, Role::Foreign { .. }))
            });
            for node in nodes.iter_mut() {
                if let Some(member) = members.get(&node.id) {
                    node.parent = Some(member.svg);
                }
            }
        };
        let mut main = self.render[..self.main_len].to_vec();
        restore(&mut main);
        for (_, nodes) in &mut self.surface_nodes {
            restore(nodes);
        }
        self.rebuild_render(main);
        members
    }

    fn resplit(&mut self) -> bool {
        let was_split = self.split;
        let previous = self.unsplit();
        if self
            .drawings
            .values()
            .all(|drawing| drawing.members.is_empty())
        {
            if !previous.is_empty() {
                self.changes.layout = true;
            }
            return was_split;
        }
        let mut members = rustc_hash::FxHashMap::default();
        let main = self.split_nodes(&self.render[..self.main_len], &mut members);
        let surfaces: Vec<Vec<RenderNode>> = self
            .surface_nodes
            .iter()
            .map(|(_, nodes)| self.split_nodes(nodes, &mut members))
            .collect();
        for ((_, nodes), split) in self.surface_nodes.iter_mut().zip(surfaces) {
            *nodes = split;
        }
        if members != previous {
            self.changes.layout = true;
        }
        self.members = members;
        self.paint_changed = true;
        self.split = true;
        self.rebuild_render(main);
        true
    }

    fn split_nodes(
        &self,
        nodes: &[RenderNode],
        members: &mut rustc_hash::FxHashMap<NodeId, Member>,
    ) -> Vec<RenderNode> {
        let mut out = Vec::with_capacity(nodes.len());
        let mut index = 0;
        while index < nodes.len() {
            let svg = &nodes[index];
            out.push(svg.clone());
            index += 1;
            let Some(drawing) = self
                .drawings
                .get(&svg.id)
                .filter(|drawing| svg.id == svg.style_of && !drawing.members.is_empty())
            else {
                continue;
            };
            let mut inside = rustc_hash::FxHashSet::default();
            inside.insert(svg.id);
            let mut blocks: Vec<(NodeId, Vec<RenderNode>)> = Vec::new();
            while let Some(node) = nodes
                .get(index)
                .filter(|node| node.parent.is_some_and(|parent| inside.contains(&parent)))
            {
                inside.insert(node.id);
                match blocks.last_mut() {
                    Some((_, block)) if node.parent != Some(svg.id) => block.push(node.clone()),
                    _ => blocks.push((node.id, vec![node.clone()])),
                }
                index += 1;
            }
            for (id, member) in &drawing.members {
                let mut member = member.clone();
                match member.role {
                    Role::Foreign { .. } => {
                        let Some(at) = blocks.iter().position(|(block, _)| block == id) else {
                            continue;
                        };
                        let (_, mut block) = blocks.remove(at);
                        block[0].parent = Some(member.parent);
                        out.extend(block);
                    }
                    Role::Group { .. } | Role::Run { .. } => {
                        if matches!(member.role, Role::Group { .. }) {
                            member.frame = Frame {
                                width: svg.frame.width,
                                height: svg.frame.height,
                                ..Frame::default()
                            };
                        }
                        let frame = member.frame;
                        out.push(RenderNode {
                            id: *id,
                            node: member.node,
                            parent: Some(member.parent),
                            frame,
                            style_of: member.node,
                            margin: [0.0; 4],
                            padding: [0.0; 4],
                            content: [frame.width, frame.height],
                            origin: [0.0; 2],
                            paint: layout::Paint::Box,
                            hidden: svg.hidden,
                            veiled: false,
                        });
                    }
                }
                members.insert(*id, member);
            }
            for (_, block) in blocks {
                out.extend(block);
            }
        }
        out
    }

    pub fn member(&self, id: NodeId) -> Option<&Member> {
        self.members.get(&id)
    }

    pub(crate) fn is_svg_part(&self, id: NodeId) -> bool {
        self.members
            .get(&id)
            .is_some_and(|member| !matches!(member.role, Role::Foreign { .. }))
    }

    pub fn svg_key(&self, id: NodeId) -> u64 {
        match self.members.get(&id) {
            Some(Member {
                role: Role::Run { key, .. },
                ..
            }) => *key,
            Some(_) => 0,
            None => self
                .drawings
                .get(&id)
                .filter(|drawing| drawing.members.is_empty())
                .map_or(0, |drawing| drawing.key),
        }
    }

    pub fn run_drawing(
        &mut self,
        id: NodeId,
    ) -> Option<(&vector::DisplayList, Vec<vector::Command>, [f32; 2])> {
        self.update();
        let member = self.members.get(&id)?;
        let Role::Run { pieces, .. } = &member.role else {
            return None;
        };
        let list = self.drawn(member.svg)?;
        Some((
            list,
            run_commands(list, pieces),
            [member.frame.x, member.frame.y],
        ))
    }

    pub fn svg_clip(&self, id: NodeId) -> Option<(&vector::DisplayList, &[(usize, usize)])> {
        if let Some(html) = self.html_clips.get(&id) {
            return Some((&html.clip.list, &html.clip.levels));
        }
        let member = self.members.get(&id)?;
        let Role::Group { clips, .. } = &member.role else {
            return None;
        };
        Some((self.drawn(member.svg)?, clips))
    }

    pub(crate) fn html_clip_key(&self, id: NodeId) -> u64 {
        self.html_clips.get(&id).map_or(0, |clip| clip.key)
    }

    fn sync_clips(&mut self) {
        let moved = self.fresh_layout() || self.ids_changed || self.paint_changed;
        if !moved && self.fresh_styles().is_empty() {
            return;
        }
        let changed: rustc_hash::FxHashSet<NodeId> = if moved {
            rustc_hash::FxHashSet::default()
        } else {
            self.fresh_styles().iter().copied().collect()
        };
        let mut seen = rustc_hash::FxHashSet::default();
        for index in 0..self.main_len {
            let node = &self.render[index];
            if node.id != node.style_of || node.paint != layout::Paint::Box {
                continue;
            }
            let Some(style) = self.style(node.id) else {
                continue;
            };
            let svg = &style.svg;
            let rect = style.clip_rect();
            if svg.clip_path.is_none() && svg.clip_shape.is_none() && rect.is_none() {
                continue;
            }
            if !moved && svg.clip_path.is_none() && !changed.contains(&node.id) {
                seen.insert(node.id);
                continue;
            }
            if self
                .tree
                .element(node.id)
                .is_some_and(|element| element.svg && element.tag != "svg")
            {
                continue;
            }
            let (width, height) = (node.frame.width, node.frame.height);
            let source = match (&svg.clip_path, &svg.clip_shape) {
                (Some(url), _) => {
                    let id = url.strip_prefix('#').unwrap_or(url);
                    let Some(owner) = self.svg_owner(node.id, "clipPath", id) else {
                        continue;
                    };
                    vector::ClipSource::Url { owner, id }
                }
                (None, Some(clip)) => {
                    let (area, radii) = self.reference_box(node, style, clip.reference);
                    vector::ClipSource::Shape(clip.shape.as_ref().map_or_else(
                        || format!("<path d=\"{}\"/>", shape::rounded(area, radii)),
                        |shape| shape.element(area),
                    ))
                }
                (None, None) => {
                    let Some([top, right, bottom, left]) = rect else {
                        continue;
                    };
                    let origin = self
                        .absolute(index, false)
                        .map_or([0.0; 2], |frame| [frame.x, frame.y]);
                    let scale = self.env.scale.max(1.0);
                    let snap = |value: f32, axis: usize| {
                        ((origin[axis] + value) * scale).round() / scale - origin[axis]
                    };
                    let left = snap(left.unwrap_or(0.0), 0);
                    let top = snap(top.unwrap_or(0.0), 1);
                    let right = snap(right.unwrap_or(width), 0).max(left);
                    let bottom = snap(bottom.unwrap_or(height), 1).max(top);
                    vector::ClipSource::Shape(format!(
                        "<rect x=\"{left}\" y=\"{top}\" width=\"{}\" height=\"{}\"/>",
                        right - left,
                        bottom - top
                    ))
                }
            };
            let id = node.id;
            seen.insert(id);
            let Some((markup, built)) = vector::clip(
                &self.tree,
                &self.styles,
                self.measurer.as_ref(),
                &source,
                [width, height],
                self.env.scale,
                self.html_clips.get(&id).map(|clip| clip.markup.as_str()),
            ) else {
                continue;
            };
            match built {
                Some(clip) => {
                    let mut hasher = std::collections::hash_map::DefaultHasher::new();
                    std::hash::Hash::hash(&markup, &mut hasher);
                    let key = std::hash::Hasher::finish(&hasher).max(1);
                    self.html_clips.insert(id, HtmlClip { markup, clip, key });
                }
                None => {
                    self.html_clips.remove(&id);
                }
            }
            self.changes.styles.push(id);
        }
        let stale: Vec<NodeId> = self
            .html_clips
            .keys()
            .copied()
            .filter(|id| !seen.contains(id))
            .collect();
        for id in stale {
            self.html_clips.remove(&id);
            if self.tree.get(id).is_some() {
                self.changes.styles.push(id);
            }
        }
    }

    pub(crate) fn html_filter_key(&self, id: NodeId) -> u64 {
        self.html_filters.get(&id).map_or(0, |filter| filter.key)
    }

    fn sync_filters(&mut self) {
        if !self.fresh_layout() && self.fresh_styles().is_empty() && !self.ids_changed {
            return;
        }
        let mut seen = rustc_hash::FxHashSet::default();
        for index in 0..self.main_len {
            let node = &self.render[index];
            if node.id != node.style_of || node.paint != layout::Paint::Box {
                continue;
            }
            let Some(style) = self.style(node.id) else {
                continue;
            };
            if !style
                .paint
                .filters
                .iter()
                .any(|filter| filter.url.is_some())
                || self
                    .tree
                    .element(node.id)
                    .is_some_and(|element| element.svg && element.tag != "svg")
            {
                continue;
            }
            let id = node.id;
            let size = [node.frame.width, node.frame.height];
            let markups: Vec<Option<String>> = style
                .paint
                .filters
                .iter()
                .filter_map(|filter| filter.url.as_deref())
                .map(|url| {
                    let name = url.strip_prefix('#')?;
                    let owner = self.svg_owner(id, "filter", name)?;
                    Some(vector::reference_markup(
                        &self.tree,
                        &self.styles,
                        self.measurer.as_ref(),
                        owner,
                        ("filter", name),
                        size,
                    ))
                })
                .collect();
            let signature = format!("{markups:?}{size:?}");
            seen.insert(id);
            if self
                .html_filters
                .get(&id)
                .is_some_and(|filter| filter.signature == signature)
            {
                continue;
            }
            let steps = markups
                .iter()
                .map(|markup| vector::filter_content(markup.as_deref()?))
                .collect();
            let mut hasher = std::collections::hash_map::DefaultHasher::new();
            std::hash::Hash::hash(&signature, &mut hasher);
            let key = std::hash::Hasher::finish(&hasher).max(1);
            self.html_filters.insert(
                id,
                HtmlFilter {
                    signature,
                    steps,
                    size,
                    key,
                },
            );
            self.changes.styles.push(id);
        }
        self.html_filters.retain(|id, _| seen.contains(id));
    }

    pub(crate) fn html_mask_key(&self, id: NodeId) -> u64 {
        self.html_masks.get(&id).map_or(0, |mask| mask.key)
    }

    pub fn take_wanted_images(&mut self) -> Vec<Rc<str>> {
        std::mem::take(&mut self.wanted_images)
    }

    pub fn requeue_pending_images(&mut self) {
        self.wanted_images
            .extend(self.pending_images.iter().cloned());
    }

    pub fn effective_zoom(&self, id: NodeId) -> f32 {
        self.style(id).map_or(1.0, |style| style.effective_zoom)
    }

    pub fn replaced_images(&self) -> Vec<(NodeId, Rc<str>)> {
        (0..self.tree.capacity() as NodeId)
            .filter_map(|id| {
                let element = self.tree.element(id)?;
                if !tree::shows_generated_image(element) {
                    return None;
                }
                Some((id, self.style(id)?.generated.image()?.clone()))
            })
            .collect()
    }

    pub fn set_image(&mut self, url: &str, image: Option<tiny_skia::Pixmap>) {
        self.set_picture(url, image.map(|image| mask::Picture::Raster(image, 1)));
    }

    pub fn set_picture(&mut self, url: &str, picture: Option<mask::Picture>) {
        let Some(slot) = self.images.get_mut(url) else {
            return;
        };
        *slot = picture.map(Rc::new);
        let picture = slot.clone();
        self.pending_images.remove(url);
        for id in self.image_users.remove(url).unwrap_or_default() {
            if self.tree.is_attached(id) {
                self.invalidate(id, RESTYLE_SELF);
            }
        }
        if self.shape_allowed(&Rc::from(url), false) {
            for id in self.layout.shape_image(url, picture) {
                self.layout.invalidate(&self.tree, id);
            }
        }
        self.images_changed = true;
        self.dirty = true;
        self.image_generation += 1;
        for (&root, drawing) in &self.drawings {
            if drawing.markup.sources.wanted.iter().any(|href| href == url) {
                self.redraw.insert(root);
            }
        }
    }

    fn resolve_sources(&mut self, markup: &mut vector::Markup) {
        if markup.sources.wanted.is_empty() {
            return;
        }
        markup.sources.generation = self.image_generation;
        for href in markup.sources.wanted.clone() {
            if let Some(picture) = self.image(&Rc::from(href.as_str())) {
                markup.sources.insert(&href, &picture);
            }
        }
    }

    fn shape_allowed(&mut self, url: &Rc<str>, ask: bool) -> bool {
        if url
            .get(..5)
            .is_some_and(|scheme| scheme.eq_ignore_ascii_case("data:"))
        {
            return true;
        }
        match self.shape_access.get(url) {
            Some(access) => *access == Some(true),
            None => {
                if ask {
                    self.shape_access.insert(url.clone(), None);
                    self.shape_asks.push(url.clone());
                }
                false
            }
        }
    }

    pub fn set_shape_access(&mut self, url: &str, allowed: bool) {
        let Some(access) = self.shape_access.get_mut(url) else {
            return;
        };
        *access = Some(allowed);
        if allowed {
            let picture = self.images.get(url).cloned().flatten();
            for id in self.layout.shape_image(url, picture) {
                self.layout.invalidate(&self.tree, id);
            }
            self.dirty = true;
        }
    }

    fn image(&mut self, url: &Rc<str>) -> Decoded {
        if let Some(found) = self.images.get(url) {
            return found.clone();
        }
        let decoded = if url
            .get(..5)
            .is_some_and(|scheme| scheme.eq_ignore_ascii_case("data:"))
        {
            canvas::image::data_url(url)
                .and_then(|data| mask::Picture::decode(&data))
                .map(Rc::new)
        } else {
            self.wanted_images.push(url.clone());
            self.pending_images.insert(url.clone());
            None
        };
        self.images.insert(url.clone(), decoded.clone());
        decoded
    }

    fn sync_masks(&mut self) -> Option<Rc<stack::PaintTree>> {
        let images = std::mem::take(&mut self.images_changed);
        let moved = self.fresh_layout() || images || self.ids_changed || self.paint_changed;
        if !moved && self.fresh_styles().is_empty() {
            return None;
        }
        let indices: Vec<usize> = if moved {
            (0..self.main_len).collect()
        } else {
            let mut indices: Vec<usize> = self
                .fresh_styles()
                .iter()
                .filter_map(|id| self.render_index.get(id).copied())
                .filter(|&index| index < self.main_len)
                .collect();
            indices.sort_unstable();
            indices.dedup();
            indices
        };
        let mut seen = rustc_hash::FxHashSet::default();
        let mut device_frames = None;
        for index in indices {
            let node = &self.render[index];
            if node.id != node.style_of || node.paint != layout::Paint::Box {
                continue;
            }
            let Some(style) = self.style(node.id) else {
                continue;
            };
            let Some(mask) = style.svg.mask.clone().filter(|mask| mask.is_active()) else {
                continue;
            };
            if self
                .tree
                .element(node.id)
                .is_some_and(|element| element.svg && element.tag != "svg")
            {
                continue;
            }
            let id = node.id;
            let current = style.color;
            let size = [node.frame.width, node.frame.height];
            let areas = [0, 1, 2].map(|reference| self.reference_box(node, style, reference));
            let kept = self
                .html_masks
                .get(&id)
                .filter(|_| !moved)
                .map(|mask| mask.signature.bounds);
            let bounds = kept.unwrap_or_else(|| {
                let (_, frames) = device_frames.get_or_insert_with(|| {
                    let tree = Rc::new(self.paint_tree(0..self.render.len()));
                    let frames = self.device_frames(&tree);
                    (tree, frames)
                });
                let ([dx, dy], snapped) = frames.get(&id).copied().unwrap_or(([0.0; 2], size));
                [-dx, -dy, snapped[0], snapped[1]]
            });
            let unoriented = style.svg.image_orientation == 1;
            let mut sources = String::new();
            let mut decoded = Vec::new();
            for image in &mask.images {
                decoded.push(match image {
                    paint::Image::Url(url) if url.starts_with('#') => {
                        let markup = self.svg_owner(id, "mask", &url[1..]).map(|owner| {
                            vector::reference_markup(
                                &self.tree,
                                &self.styles,
                                self.measurer.as_ref(),
                                owner,
                                ("mask", &url[1..]),
                                size,
                            )
                        });
                        sources.push_str(markup.as_deref().unwrap_or_default());
                        Err(markup)
                    }
                    paint::Image::Url(url) => {
                        let image = self.image(url);
                        let turned = unoriented && self.is_readable(url);
                        sources.push(match (image.is_some(), turned) {
                            (false, _) => '0',
                            (true, false) => '1',
                            (true, true) => '2',
                        });
                        Ok(image.map(|image| (image, turned)))
                    }
                    _ => Ok(None),
                });
            }
            seen.insert(id);
            let signature = MaskSignature {
                mask: mask.clone(),
                areas,
                bounds,
                scale: self.env.scale,
                sources,
            };
            if self
                .html_masks
                .get(&id)
                .is_some_and(|mask| mask.signature == signature)
            {
                continue;
            }
            let (width, height, placement) = mask::pixels(bounds, self.env.scale);
            let sources = decoded
                .iter()
                .map(|source| match source {
                    Ok(Some((image, turned))) => mask::Source::Image(image, *turned),
                    Err(Some(markup)) => vector::mask_content(markup, width, height, placement)
                        .map_or(mask::Source::None, |(content, kind)| {
                            mask::Source::Content(content, kind)
                        }),
                    _ => mask::Source::None,
                })
                .collect();
            match mask::render(&mask, &areas, bounds, self.env.scale, sources, current) {
                Some(mut image) => {
                    image.rect = [0.0, 0.0, bounds[2], bounds[3]];
                    let mut hasher = std::collections::hash_map::DefaultHasher::new();
                    std::hash::Hash::hash(&format!("{signature:?}"), &mut hasher);
                    let key = std::hash::Hasher::finish(&hasher).max(1);
                    self.html_masks.insert(
                        id,
                        HtmlMask {
                            signature,
                            image,
                            key,
                        },
                    );
                }
                None => {
                    self.html_masks.remove(&id);
                }
            }
            self.changes.styles.push(id);
        }
        let stale: Vec<NodeId> = if moved {
            self.html_masks
                .keys()
                .copied()
                .filter(|id| !seen.contains(id))
                .collect()
        } else {
            Vec::new()
        };
        for id in stale {
            self.html_masks.remove(&id);
            if self.tree.get(id).is_some() {
                self.changes.styles.push(id);
            }
        }
        device_frames.map(|(tree, _)| tree)
    }

    fn device_frames(&self, tree: &stack::PaintTree) -> DeviceFrames {
        self.render
            .iter()
            .zip(ffi::placements(self, tree))
            .map(|(node, placed)| {
                (
                    node.id,
                    (placed.subpixel, [placed.frame[2], placed.frame[3]]),
                )
            })
            .collect()
    }

    fn svg_owner(&self, from: NodeId, tag: &str, id: &str) -> Option<NodeId> {
        let target = vector::first_by_id(&self.tree, from, id)?;
        self.tree
            .element(target)
            .is_some_and(|element| element.svg && element.tag == tag)
            .then(|| self.tree.svg_root(target))?
    }

    fn reference_box(
        &self,
        node: &RenderNode,
        style: &ComputedStyle,
        reference: u8,
    ) -> ([f32; 4], [[f32; 2]; 4]) {
        let (width, height) = (node.frame.width, node.frame.height);
        let radii = ffi::corner_radii(style, width, height, |_| false);
        let corners: [[f32; 2]; 4] = std::array::from_fn(|at| [radii[at * 2], radii[at * 2 + 1]]);
        let border: [f32; 4] = std::array::from_fn(|side| style.border(side));
        let edges: [f32; 4] = match shape::BOXES[usize::from(reference)] {
            "padding-box" => border,
            "content-box" | "fill-box" => {
                std::array::from_fn(|side| border[side] + node.padding[side])
            }
            "margin-box" => node.margin.map(|margin| -margin),
            _ => [0.0; 4],
        };
        let [top, right, bottom, left] = edges;
        let sides = [[left, top], [right, top], [right, bottom], [left, bottom]];
        let corners = std::array::from_fn(|at| {
            let [rx, ry] = corners[at];
            let [dx, dy] = sides[at];
            if rx <= 0.0 || ry <= 0.0 {
                [0.0, 0.0]
            } else {
                [(rx - dx).max(0.0), (ry - dy).max(0.0)]
            }
        });
        (
            [
                left,
                top,
                (width - left - right).max(0.0),
                (height - top - bottom).max(0.0),
            ],
            corners,
        )
    }

    pub fn svg_mask(&self, id: NodeId) -> Option<&vector::MaskImage> {
        if let Some(html) = self.html_masks.get(&id) {
            return Some(&html.image);
        }
        let member = self.members.get(&id)?;
        let Role::Group {
            mask: Some(mask), ..
        } = &member.role
        else {
            return None;
        };
        self.drawn(member.svg)?.masks.get(*mask)
    }

    pub(crate) fn filter_steps(&self, id: NodeId) -> Option<(Vec<&vector::GroupFilter>, [f32; 2])> {
        if let Some(html) = self.html_filters.get(&id) {
            return Some((html.steps.as_ref()?.iter().collect(), html.size));
        }
        let member = self.members.get(&id)?;
        let Role::Group {
            filter: Some(filter),
            ..
        } = &member.role
        else {
            return None;
        };
        let filter = self.drawn(member.svg)?.filters.get(*filter)?;
        Some((vec![filter], [member.frame.width, member.frame.height]))
    }

    pub fn svg_filter(
        &self,
        id: NodeId,
        index: usize,
        rect: [f32; 4],
        width: u32,
        height: u32,
        pixels: &mut [u8],
    ) -> bool {
        self.filter_steps(id)
            .and_then(|(steps, _)| steps.get(index).copied())
            .is_some_and(|filter| filter.apply(rect, width, height, pixels))
    }

    fn drawn(&self, svg: NodeId) -> Option<&vector::DisplayList> {
        let drawing = self.drawings.get(&svg)?;
        Some(
            drawing
                .list
                .get_or_init(|| vector::build(&drawing.markup, drawing.offset, self.env.scale)),
        )
    }

    fn glyph(&self, id: NodeId) -> Option<(glyph::Glyph, values::Rgba)> {
        if !tree::is_pseudo(id) {
            return None;
        }
        let style = self.style(id)?;
        let element = self.tree.element(id)?;
        match element.tag.as_str() {
            "::marker" => {
                let symbol = style.generated.symbol()?;
                let node = self.render_node(id)?;
                let text = self
                    .tree
                    .children(id)
                    .flat_map(|child| self.fragments(child))
                    .find_map(|fragment| match fragment.paint {
                        layout::Paint::Text { baseline, .. } => {
                            let [x, y] = if fragment.parent == Some(id) {
                                [fragment.frame.x, fragment.frame.y]
                            } else {
                                [
                                    fragment.frame.x - node.frame.x,
                                    fragment.frame.y - node.frame.y,
                                ]
                            };
                            Some([x, y, fragment.frame.width, y + baseline])
                        }
                        _ => None,
                    });
                if !generated::is_disclosure(symbol) {
                    let kind = match symbol {
                        "circle" => glyph::Symbol::Circle,
                        "square" => glyph::Symbol::Square,
                        _ => glyph::Symbol::Disc,
                    };
                    return Some((
                        glyph::Glyph::Symbol {
                            kind,
                            rect: text?,
                            stroke: 0.0,
                        },
                        style.color,
                    ));
                }
                let side = generated::symbol_size(symbol, style.font_size, 0.0);
                let baseline = text.map_or(node.frame.height, |[.., baseline]| baseline);
                Some((
                    glyph::Glyph::Disclosure {
                        is_open: symbol == "disclosure-open",
                        rtl: style.rtl,
                        top: baseline - side - style.border(0) - node.padding[0],
                        side,
                    },
                    style.color,
                ))
            }
            _ => None,
        }
    }

    fn place_glyph(
        &mut self,
        id: NodeId,
        glyph: glyph::Glyph,
        frames: &mut Option<DeviceFrames>,
    ) -> glyph::Glyph {
        let glyph::Glyph::Symbol {
            kind,
            rect: [x, y, width, baseline],
            ..
        } = glyph
        else {
            return glyph;
        };
        let (Some(style), Some(node)) = (self.style(id).cloned(), self.render_node(id)) else {
            return glyph;
        };
        let inset = [
            style.border(3) + node.padding[3],
            style.border(0) + node.padding[0],
        ];
        let ascent = self.layout.ascent(&style, self.measurer.as_ref());
        let scale = self.env.scale;
        let rounded = (ascent * scale).round();
        let third = (rounded * 2.0 / 3.0).floor();
        let side = ((third + 1.0) / 2.0).floor() / scale;
        let drop = (3.0 * (rounded - third) / 2.0).floor() / scale;
        let [dx, dy] = frames
            .get_or_insert_with(|| self.device_frames(&self.paint_tree(0..self.render.len())))
            .get(&id)
            .map_or([0.0; 2], |frame| frame.0);
        let snap = crate::device::snap;
        let [left, top] = match layout::writing::Mode::of(&style) {
            layout::writing::Mode::Horizontal => [
                snap(dx + x) + 1.0 / scale,
                snap(dy + baseline - rounded / scale) + drop,
            ],
            layout::writing::Mode::SidewaysLr => [snap(dx + x) + drop, snap(dy + y) - 1.0 / scale],
            _ => [
                snap(dx + x + width) - drop - side,
                snap(dy + y) + 1.0 / scale,
            ],
        };
        glyph::Glyph::Symbol {
            kind,
            rect: [left - inset[0], top - inset[1], side, side],
            stroke: 1.0 / scale,
        }
    }

    pub fn drawing_key(&self, id: NodeId) -> u64 {
        self.drawings.get(&id).map_or(0, |drawing| drawing.key)
    }

    pub fn svg_generation(&mut self) -> u64 {
        self.update();
        self.drawing_generation
    }

    pub fn svg_chars(&mut self, id: NodeId) -> Vec<Option<[f32; 11]>> {
        self.update();
        let mut root = id;
        while let Some(element) = self.tree.element(root).filter(|element| element.svg) {
            match element.tag.as_str() {
                "text" => break,
                "tspan" | "textPath" | "a" => {}
                _ => return Vec::new(),
            }
            let Some(parent) = self.tree.node(root).parent else {
                return Vec::new();
            };
            root = parent;
        }
        let (chars, ranges) = svg_text::addressable(&self.tree, &self.styles, root);
        let Some(&(_, start, end)) = ranges.iter().find(|(node, ..)| *node == id) else {
            return Vec::new();
        };
        let mut slots: Vec<Option<[f32; 11]>> = vec![None; chars.len()];
        let drawing = self
            .tree
            .svg_root(root)
            .and_then(|svg| self.drawings.get(&svg));
        let runs = drawing
            .into_iter()
            .flat_map(|drawing| drawing.markup.runs.values())
            .filter(|run| ranges.iter().any(|(node, ..)| *node == run.owner));
        for run in runs {
            let frame = &run.frame;
            let text: Vec<char> = run.text.chars().collect();
            let mut offsets = vec![0.0; text.len() + 1];
            offsets[text.len()] = frame.advance;
            if let Some(style) = self.style(run.owner).filter(|_| text.len() > 1) {
                let extra = run.letter_spacing - frame.letter_spacing;
                let mut prefix = String::new();
                for index in 1..text.len() {
                    prefix.push(text[index - 1]);
                    offsets[index] =
                        self.measurer.measure(&prefix, style).width + extra * index as f32;
                }
            }
            for (index, &ch) in text.iter().enumerate() {
                let Some(slot) = slots.get_mut(frame.start + index) else {
                    continue;
                };
                let [a, b, c, d, e, f] = frame.transform;
                let turn = if svg_text::is_upright(ch) {
                    0.0
                } else {
                    frame.sideways
                };
                *slot = Some([
                    a,
                    b,
                    c,
                    d,
                    e,
                    f,
                    offsets[index],
                    offsets[index + 1],
                    frame.cell[0],
                    frame.cell[1],
                    frame.angle + turn,
                ]);
            }
        }
        let mut out = Vec::new();
        for (ch, slot) in chars[start..end].iter().zip(&slots[start..end]) {
            out.push(*slot);
            if ch.len_utf16() > 1 {
                out.push(slot.map(|mut slot| {
                    slot[6] = slot[7];
                    slot
                }));
            }
        }
        out
    }

    pub fn svg_image(&mut self, id: NodeId, size: [f32; 2]) -> Option<vector::DisplayList> {
        self.update();
        self.tree
            .element(id)
            .filter(|element| element.svg && element.tag == "svg" && self.styles[id].is_some())?;
        let mut markup = vector::markup(&self.tree, &self.styles, id, size, self.measurer.as_ref());
        self.resolve_sources(&mut markup);
        Some(vector::build(&markup, [0.0, 0.0], self.env.scale))
    }

    pub fn drawing(&mut self, id: NodeId) -> Option<&vector::DisplayList> {
        self.update();
        self.drawings
            .get(&id)
            .is_some_and(|drawing| !vector::empty_viewport(drawing.size))
            .then(|| self.drawn(id))?
    }

    pub fn svg_geometry(&mut self, id: NodeId) -> Option<&vector::DisplayList> {
        self.update();
        self.drawn(id)
    }

    fn sync_relevance(&mut self) -> bool {
        let nodes = if self.paint_changed {
            &self.render[..self.main_len]
        } else {
            &[]
        };
        for node in nodes {
            if node.id != node.style_of || node.paint != layout::Paint::Box {
                continue;
            }
            let Some(style) = self.style(node.id).filter(|style| {
                !style.skipped
                    && (style.contain_intrinsic[0].auto || style.contain_intrinsic[1].auto)
            }) else {
                continue;
            };
            let inner = |size: f32, a: usize, b: usize| {
                (size - style.border(a) - style.border(b) - node.padding[a] - node.padding[b])
                    .max(0.0)
            };
            self.layout.remembered.insert(
                node.id,
                [
                    inner(node.frame.width, 1, 3),
                    inner(node.frame.height, 0, 2),
                ],
            );
        }
        if self.autos.is_empty() {
            return false;
        }
        let margin = [self.env.width * 1.5, self.env.height * 1.5];
        let near = |index: usize| {
            let Some(frame) = self.absolute(index, true) else {
                return false;
            };
            let mut clip = [
                -margin[0],
                -margin[1],
                self.env.width + margin[0],
                self.env.height + margin[1],
            ];
            let mut current = self.render[index].parent;
            while let Some(parent) = current {
                let Some(&at) = self.render_index.get(&parent) else {
                    break;
                };
                current = self.render[at].parent;
                let viewport = parent == HTML
                    || self
                        .tree
                        .element(parent)
                        .is_some_and(|element| element.tag == "body");
                let Some(style) = self.style(parent).filter(|_| !viewport) else {
                    continue;
                };
                let axes = [
                    style.overflow_x != Overflow::Visible,
                    style.overflow_y != Overflow::Visible,
                ];
                if axes == [false, false] {
                    continue;
                }
                let Some(outer) = self.absolute(at, true) else {
                    continue;
                };
                let edges = [
                    outer.x + style.border(3),
                    outer.y + style.border(0),
                    outer.x + outer.width - style.border(1),
                    outer.y + outer.height - style.border(2),
                ];
                for axis in 0..2 {
                    if axes[axis] {
                        clip[axis] = clip[axis].max(edges[axis] - margin[axis]);
                        clip[axis + 2] = clip[axis + 2].min(edges[axis + 2] + margin[axis]);
                    }
                }
            }
            frame.x <= clip[2]
                && frame.x + frame.width >= clip[0]
                && frame.y <= clip[3]
                && frame.y + frame.height >= clip[1]
        };
        fn within(tree: &Tree, inner: NodeId, outer: NodeId) -> bool {
            std::iter::successors(Some(inner), |&id| tree.get(id).and_then(|node| node.parent))
                .any(|id| id == outer)
        }
        let mut autos: Vec<NodeId> = self.autos.iter().copied().collect();
        autos.sort_unstable();
        let mut states = Vec::new();
        for id in autos {
            if self.tree.get(id).is_none() {
                states.push((id, None));
                continue;
            }
            let Some(&index) = self.render_index.get(&id) else {
                continue;
            };
            let relevant = near(index)
                || self
                    .focused
                    .iter()
                    .any(|&focused| within(&self.tree, focused, id))
                || self
                    .layout
                    .top_layer
                    .iter()
                    .any(|&top| within(&self.tree, top, id));
            states.push((id, Some(relevant)));
        }
        let mut changed = false;
        for (id, state) in states {
            let Some(relevant) = state else {
                self.autos.remove(&id);
                self.relevant.remove(&id);
                self.determined.remove(&id);
                continue;
            };
            let first = self.determined.insert(id);
            if relevant == self.relevant.contains(&id) {
                if first {
                    self.skips.push((id, !relevant));
                }
                continue;
            }
            if relevant {
                self.relevant.insert(id);
            } else {
                self.relevant.remove(&id);
            }
            self.skips.push((id, !relevant));
            self.invalidate(id, RESTYLE_SELF);
            changed = true;
        }
        changed
    }

    fn take_skips(&mut self) -> serde_json::Value {
        serde_json::json!({
            "watching": !self.autos.is_empty(),
            "changes": std::mem::take(&mut self.skips),
        })
    }

    fn hide_skipped(&mut self) {
        for index in 0..self.main_len {
            let node = &self.render[index];
            let text = matches!(node.paint, layout::Paint::Text { .. });
            if self
                .style(node.style_of)
                .is_some_and(|style| style.unrendered || (text && style.skipped))
            {
                self.render[index].hidden = true;
            }
        }
    }

    fn sync_containers(&mut self) -> bool {
        if !self.paint_changed && self.deferred.is_empty() {
            return false;
        }
        let mut sizes = rustc_hash::FxHashMap::default();
        for node in &self.render {
            let Some(style) = self.style(node.id).filter(|style| {
                node.id == node.style_of && style.container_type != container::NORMAL
            }) else {
                continue;
            };
            let inner = |size: f32, a: usize, b: usize| {
                (size - style.border(a) - style.border(b) - node.padding[a] - node.padding[b])
                    .max(0.0)
            };
            sizes.insert(
                node.id,
                [
                    inner(node.frame.width, 1, 3),
                    inner(node.frame.height, 0, 2),
                ],
            );
        }
        let deferred = std::mem::take(&mut self.deferred);
        if sizes == self.containers && deferred.is_empty() {
            return false;
        }
        let mut changed: Vec<NodeId> = sizes
            .iter()
            .filter(|(id, size)| self.containers.get(id) != Some(size))
            .map(|(id, _)| *id)
            .collect();
        changed.extend(deferred);
        self.containers = sizes;
        if !self.styler.dependencies().containers && !self.uses_query_units() {
            return false;
        }
        for id in &changed {
            self.invalidate(*id, RESTYLE_SUBTREE);
        }
        !changed.is_empty()
    }

    fn observe_timing(&mut self) {
        if !self.timing.enabled
            || !(self.changes.layout
                || !self.changes.moved.is_empty()
                || !self.changes.inserted.is_empty()
                || self.timing.is_stale())
        {
            return;
        }
        let placed = self.timing_places();
        let tree = &self.tree;
        let is_timed = |id: NodeId| {
            tree.element(id)
                .is_some_and(|element| element.attr("elementtiming").is_some())
        };
        let viewport = [self.env.width.round(), self.env.height.round()];
        self.timing.observe(&placed, viewport, &is_timed);
    }

    pub fn take_changes(&mut self) -> Changes {
        self.frame_update();
        for _ in 0..3 {
            if !self.dirty {
                break;
            }
            self.frame_update();
        }
        if self.changes.layout
            || !self.changes.moved.is_empty()
            || !self.changes.inserted.is_empty()
        {
            self.timing.invalidate();
        }
        let mut changes = std::mem::take(&mut self.changes);
        self.synced = Synced::default();
        let tree = &self.tree;
        changes.styles.retain(|&id| tree.get(id).is_some());
        changes.attributes.retain(|&id| tree.get(id).is_some());
        changes
    }

    pub fn render_children(&self, parent: NodeId) -> Vec<NodeId> {
        let Some(&start) = self.render_index.get(&parent) else {
            return Vec::new();
        };
        let mut inside: tree::NodeVec<bool> = tree::NodeVec::new();
        inside.ensure(&self.tree, false);
        let mut out = Vec::new();
        for node in &self.render[start..] {
            if node.node != parent {
                match node.parent {
                    Some(owner) if inside.get(owner).copied().unwrap_or(false) => {}
                    _ => break,
                }
                if node.parent == Some(parent) {
                    out.push(node.id);
                }
            }
            if let Some(flag) = inside.get_mut(node.node) {
                *flag = true;
            }
        }
        out
    }

    pub fn render_node(&self, id: NodeId) -> Option<&RenderNode> {
        self.render.get(*self.render_index.get(&id)?)
    }

    pub fn render_position(&self, id: NodeId) -> Option<usize> {
        self.render_index.get(&id).copied()
    }

    pub fn fragments(&self, node: NodeId) -> &[RenderNode] {
        let Some(&start) = self
            .render_index
            .get(&node)
            .filter(|_| !self.is_svg_part(node))
        else {
            return &[];
        };
        let end = self.render[start..]
            .iter()
            .position(|fragment| fragment.node != node)
            .map_or(self.render.len(), |count| start + count);
        &self.render[start..end]
    }

    fn union(&self, node: NodeId) -> Option<RenderNode> {
        let fragments = self.fragments(node);
        let first = fragments.first()?;
        let mut union = first.clone();
        for fragment in &fragments[1..] {
            if fragment.paint.class() == first.paint.class() {
                union.frame = union.frame.union(fragment.frame);
            }
        }
        Some(union)
    }

    pub fn render_nodes(&mut self) -> &[RenderNode] {
        self.update();
        &self.render
    }

    pub fn css_value(&mut self, id: NodeId, name: &str) -> Option<String> {
        self.update();
        device::set_env(&self.env);
        let zoom = self.style(id).map_or(1.0, |style| style.effective_zoom);
        let value = |core: &mut Self| {
            if let Some((pseudo, name)) = name.split_once(' ') {
                core.boxless_pseudo_value(id, pseudo, name)
            } else {
                core.css_longhand_value(id, name)
            }
        };
        if zoom == 1.0 || svg::is_longhand(name) {
            value(self)
        } else {
            values::precisely(|| value(self)).map(|value| values::unzoom(&value, zoom))
        }
    }

    fn css_longhand_value(&mut self, id: NodeId, name: &str) -> Option<String> {
        self.computed_value(id, name).or_else(|| {
            let color = self.style(id)?.color;
            initial::value(name).map(|value| {
                if name == "column-rule-width" {
                    format!("{}px", values::serialize_number(device::line_width(3.0)))
                } else if value == "currentcolor" {
                    color.to_css()
                } else {
                    value.to_owned()
                }
            })
        })
    }

    fn computed_value(&mut self, id: NodeId, name: &str) -> Option<String> {
        if let Some(target) = style::alias(name) {
            return self.computed_value(id, target);
        }
        if let Some(physical) = style::logical(name) {
            let style = self.style(id)?;
            let physical = style::orient(&physical, layout::writing::Mode::of(style), style.rtl);
            return self.computed_value(id, &physical);
        }
        if matches!(name, "min-width" | "max-width")
            && self.tree.element(id).is_some_and(capability::is_capability)
        {
            return capability::serialize_width(self.style(id)?, name == "min-width");
        }
        if computed::is_shorthand(name) {
            let style = self.style(id)?.clone();
            return computed::shorthand(name, &style, |longhand| {
                self.css_longhand_value(id, longhand)
            });
        }
        if let Some(specified) = self.letter_specified.get(&id).filter(|_| {
            matches!(
                name,
                "font-size"
                    | "line-height"
                    | "vertical-align"
                    | "text-indent"
                    | "float"
                    | "display"
                    | "box-sizing"
            )
        }) {
            return specified.css_value(name);
        }
        let style = self.styles.get(id).and_then(Option::as_deref)?;
        let px = |value: f32| format!("{}px", values::serialize_number(value));
        if let Some(anchored) = self.layout.anchored(id) {
            if let Some(placement) = &anchored.placement
                && matches!(name, "position-area" | "position-anchor")
            {
                let anchoring = anchored::Anchoring {
                    anchor: placement.anchor.clone(),
                    area: placement.area.clone(),
                    ..anchored::Anchoring::default()
                };
                return anchored::css_value(&anchoring, name);
            }
            if let Some(side) = ["margin-top", "margin-right", "margin-bottom", "margin-left"]
                .iter()
                .position(|known| *known == name)
                && let Some(node) = self.render_node(id)
            {
                return Some(px(node.margin[side]));
            }
        }
        if let Some(anchored) = self.layout.anchored(id)
            && let Some(value) = match name {
                "min-width" => anchored.min[0],
                "min-height" => anchored.min[1],
                "max-width" => anchored.max[0],
                "max-height" => anchored.max[1],
                _ => None,
            }
        {
            return Some(px(value));
        }
        if let Some(vertical) = match name {
            "min-width" => Some(false),
            "min-height" => Some(true),
            _ => None,
        } && (if vertical {
            style.min_height
        } else {
            style.min_width
        })
        .is_none()
            && style.content_size(name).is_none()
        {
            let item = !matches!(
                style.position,
                style::Position::Absolute | style::Position::Fixed
            ) && !matches!(
                style.display,
                style::Display::None | style::Display::Contents
            ) && self
                .box_parent(id)
                .and_then(|parent| self.style(parent))
                .is_some_and(|parent| {
                    matches!(
                        parent.display,
                        style::Display::Flex
                            | style::Display::InlineFlex
                            | style::Display::Grid
                            | style::Display::InlineGrid
                    )
                });
            return Some(if item { "auto".to_owned() } else { px(0.0) });
        }
        if let Some(side) = style::side_index(name)
            && let Some(used) = self.used_inset(id, style, side)
        {
            return Some(px(device::trunc_unit(used)));
        }
        let side = |prefix: &str| match name.strip_prefix(prefix)? {
            "top" => Some(0),
            "right" => Some(1),
            "bottom" => Some(2),
            "left" => Some(3),
            _ => None,
        };
        if let Some(columns) = match name {
            "grid-template-columns" => Some(true),
            "grid-template-rows" => Some(false),
            _ => None,
        } && matches!(
            style.display,
            style::Display::Grid | style::Display::InlineGrid
        ) && let Some(taffy::DetailedLayoutInfo::Grid(info)) = self.layout.detailed(id)
        {
            return Some(if columns {
                grid::used_tracks(&info.columns, &[])
            } else {
                grid::used_tracks(&info.rows, self.layout.grown(id))
            });
        }
        let used = match (side("margin-"), side("padding-")) {
            (Some(i), _) if style.margin[i].is_none_or(|len| len.pct != 0.0) => Some((i, true)),
            (_, Some(i)) if style.padding[i].pct != 0.0 => Some((i, false)),
            _ => None,
        };
        if let Some((i, is_margin)) = used
            && style.display != style::Display::None
            && let Some(node) = self.render_node(id)
        {
            let value = if is_margin {
                node.margin[i]
            } else {
                node.padding[i]
            };
            return Some(format!("{}px", values::serialize_number(value)));
        }
        if let Some(vertical) = match name {
            "width" => Some(false),
            "height" => Some(true),
            _ => None,
        } && !matches!(
            style.display,
            style::Display::None | style::Display::Contents
        ) && (!matches!(
            style.display,
            style::Display::Inline | style::Display::Ruby | style::Display::RubyText
        ) || self.is_atomic_inline(id))
            && let Some(node) = self.render_node(id)
            && let Some(frame) = self.unfragmented(id)
        {
            let [start, end] = if vertical { [0, 2] } else { [3, 1] };
            let collapsed = self.used_border(id).map(|(widths, _)| *widths);
            let border = |i: usize| {
                if let Some(widths) = collapsed {
                    widths[i]
                } else if matches!(
                    style.border_style[i],
                    style::BorderStyle::None | style::BorderStyle::Hidden
                ) {
                    0.0
                } else {
                    style.border_width[i]
                }
            };
            let outer = if vertical { frame.height } else { frame.width };
            let used = match style.box_sizing {
                taffy::BoxSizing::BorderBox => outer,
                taffy::BoxSizing::ContentBox => {
                    outer - node.padding[start] - node.padding[end] - border(start) - border(end)
                }
            };
            return Some(px(device::round_unit(used.max(0.0))));
        }
        if matches!(
            name,
            "transform" | "transform-origin" | "perspective-origin"
        ) && let Some(frame) = self.unfragmented(id)
        {
            let atomic = !matches!(
                style.display,
                style::Display::Inline | style::Display::Ruby | style::Display::RubyText
            ) || self.is_atomic_inline(id);
            let size = if atomic {
                [
                    device::unit_span(frame.x, frame.width),
                    device::unit_span(frame.y, frame.height),
                ]
            } else {
                [0.0, 0.0]
            };
            return Some(match name {
                "transform" => paint::transform_css(&style.paint, size),
                "perspective-origin" => paint::perspective_origin_css(&style.paint, size),
                _ => paint::origin_css(&style.paint, size),
            });
        }
        if let Some(vertical) = match name {
            "width" | "inline-size" => Some(false),
            "height" | "block-size" => Some(true),
            _ => None,
        } && let Some(tag) = self.tag(id)
            && svg::maps(tag, "width")
            && let Some(root) = self.tree.svg_root(id).filter(|&root| root != id)
            && let Some(len) = if vertical { style.height } else { style.width }
            && len.pct != 0.0
            && let Some(viewport) = self
                .drawings
                .get(&root)
                .and_then(|drawing| drawing.markup.viewports.get(&id))
        {
            return Some(format!(
                "{}px",
                values::serialize_number(len.resolve(viewport[usize::from(vertical)]))
            ));
        }
        if name == "transform-origin"
            && let Some(root) = self.tree.svg_root(id).filter(|&root| root != id)
            && let Some(&[_, _, width, height]) = self
                .drawings
                .get(&root)
                .and_then(|drawing| drawing.markup.boxes.get(&id))
        {
            return Some(paint::origin_css(&style.paint, [width, height]));
        }
        if name == "perspective-origin"
            && !matches!(
                self.tag(id),
                Some(
                    "stop"
                        | "title"
                        | "desc"
                        | "metadata"
                        | "style"
                        | "script"
                        | "foreignObject"
                        | "animate"
                        | "animateMotion"
                        | "animateTransform"
                        | "set"
                        | "mpath"
                        | "view"
                        | "feDistantLight"
                        | "fePointLight"
                        | "feSpotLight"
                        | "feFuncR"
                        | "feFuncG"
                        | "feFuncB"
                        | "feFuncA"
                        | "feMergeNode"
                )
            )
            && self.tag(id).is_some_and(|tag| {
                let in_filter = self
                    .tree
                    .node(id)
                    .parent
                    .and_then(|parent| self.tag(parent))
                    == Some("filter");
                tag.starts_with("fe") == in_filter
            })
            && self.tree.svg_root(id).is_some_and(|root| root != id)
            && std::iter::successors(Some(id), |&node| self.tree.node(node).parent).all(|node| {
                self.style(node)
                    .is_none_or(|style| style.display != Display::None)
            })
        {
            let size = self.svg_layout_size(id).unwrap_or_default();
            return Some(paint::perspective_origin_css(&style.paint, size));
        }
        style.css_value(name)
    }

    fn is_atomic_inline(&self, id: NodeId) -> bool {
        self.control(id).is_some()
            || matches!(
                self.tag(id),
                Some("img" | "button" | "select" | "svg" | "iframe" | "canvas" | "video")
            )
            || self
                .tree
                .element(id)
                .is_some_and(tree::shows_generated_image)
                && self
                    .style(id)
                    .is_some_and(|style| style.generated.image().is_some())
    }

    fn svg_layout_size(&self, id: NodeId) -> Option<[f32; 2]> {
        if self.tag(id) != Some("text") {
            return None;
        }
        let root = self.tree.svg_root(id)?;
        let drawing = self.drawings.get(&root)?;
        let mut found: Option<Frame> = None;
        for run in drawing.markup.runs.values() {
            let mut current = Some(run.owner);
            while let Some(ancestor) =
                current.filter(|&ancestor| ancestor != id && ancestor != root)
            {
                current = self.tree.get(ancestor).and_then(|node| node.parent);
            }
            if current != Some(id) {
                continue;
            }
            let [x, y, width, height] = run.bounds();
            let frame = Frame {
                x,
                y,
                width,
                height,
            };
            found = Some(found.map_or(frame, |found| found.union(frame)));
        }
        let scale = device::scale();
        found.map(|frame| {
            [
                (frame.x + frame.width) / scale,
                (frame.y + frame.height) / scale,
            ]
        })
    }

    fn layout_origin(&self, id: NodeId) -> Option<[f32; 2]> {
        let mut node = self.render_node(id)?;
        let mut origin = [node.frame.x, node.frame.y];
        while let Some(parent) = node.parent {
            node = self.render_node(parent)?;
            origin[0] += node.frame.x;
            origin[1] += node.frame.y;
        }
        Some(origin)
    }

    fn flow_padding_box(&self, id: NodeId) -> Option<[f32; 4]> {
        let style = self.style(id)?;
        let [x, y, width, height] = self.layout.flow_frame(id)?;
        Some([
            x + style.border(3),
            y + style.border(0),
            width - style.border(1) - style.border(3),
            height - style.border(0) - style.border(2),
        ])
    }

    fn padding_box(&self, id: NodeId) -> Option<[f32; 4]> {
        let style = self.style(id)?;
        let frame = self.render_node(id)?.frame;
        let [x, y] = self.layout_origin(id)?;
        Some([
            x + style.border(3),
            y + style.border(0),
            frame.width - style.border(1) - style.border(3),
            frame.height - style.border(0) - style.border(2),
        ])
    }

    fn ancestors(&self, id: NodeId) -> impl Iterator<Item = NodeId> + '_ {
        std::iter::successors(self.tree.node(id).parent, |&parent| {
            self.tree.node(parent).parent
        })
    }

    fn is_height_definite(&self, id: NodeId) -> bool {
        use style::Position;
        let Some(style) = self.style(id) else {
            return true;
        };
        match style.height {
            Some(len) if len.pct == 0.0 => true,
            Some(_) if matches!(style.position, Position::Absolute | Position::Fixed) => true,
            Some(_) => self
                .tree
                .node(id)
                .parent
                .is_none_or(|parent| self.is_height_definite(parent)),
            None => {
                matches!(style.position, Position::Absolute | Position::Fixed)
                    && style.inset[0].is_some()
                    && style.inset[2].is_some()
            }
        }
    }

    fn used_inset(&self, id: NodeId, style: &ComputedStyle, side: usize) -> Option<f32> {
        use style::{Display, Position};
        if matches!(style.display, Display::None | Display::Contents)
            || style.position == Position::Static
        {
            return None;
        }
        let node = self.render_node(id)?;
        let vertical = side.is_multiple_of(2);
        let axis = usize::from(vertical);
        let viewport = [0.0, 0.0, self.env.width, self.env.height];
        match style.position {
            Position::Relative => {
                let parent = self.ancestors(id).find(|&ancestor| {
                    self.style(ancestor).is_some_and(|style| {
                        !matches!(style.display, Display::Inline | Display::Contents)
                    })
                })?;
                let parent_node = self.render_node(parent)?;
                let parent_style = self.style(parent)?;
                let definite = !vertical || self.is_height_definite(parent);
                let [start, end] = if vertical { [0, 2] } else { [3, 1] };
                let size = if vertical {
                    parent_node.frame.height
                } else {
                    parent_node.frame.width
                };
                let basis = size
                    - parent_node.padding[start]
                    - parent_node.padding[end]
                    - parent_style.border(start)
                    - parent_style.border(end);
                let usable =
                    |len: Option<values::Len>| len.filter(|len| definite || len.pct == 0.0);
                Some(
                    match (
                        usable(style.inset[side]),
                        usable(style.inset[(side + 2) % 4]),
                    ) {
                        (Some(len), _) => len.resolve(basis),
                        (None, Some(opposite)) => -opposite.resolve(basis),
                        (None, None) => 0.0,
                    },
                )
            }
            Position::Sticky => {
                let len = style.inset[side].filter(|len| len.pct != 0.0)?;
                let scrollport = self
                    .ancestors(id)
                    .find(|&ancestor| {
                        self.style(ancestor).is_some_and(|style| {
                            style.overflow_x != Overflow::Visible
                                || style.overflow_y != Overflow::Visible
                        })
                    })
                    .and_then(|ancestor| self.padding_box(ancestor))
                    .unwrap_or(viewport);
                Some(len.resolve(scrollport[2 + axis]))
            }
            _ => {
                if let Some(anchored) = self.layout.anchored(id) {
                    return Some(anchored.inset[side]);
                }
                let fixed = style.position == Position::Fixed;
                let lifted = self.layout.is_lifted(&self.tree, id);
                let block = self
                    .ancestors(id)
                    .filter(|_| !lifted)
                    .find(|&ancestor| {
                        self.style(ancestor).is_some_and(|style| {
                            container::used_contain(style, false)
                                & (container::CONTAIN_LAYOUT | container::CONTAIN_PAINT)
                                != 0
                                || layout::holds_fixed(style)
                                || !fixed && style.position != Position::Static
                        })
                    })
                    .and_then(|ancestor| {
                        self.flow_padding_box(ancestor)
                            .or_else(|| self.padding_box(ancestor))
                    })
                    .unwrap_or(viewport);
                if let Some(len) = style.inset[side] {
                    return Some(len.resolve(block[2 + axis]));
                }
                let margin = node.margin;
                let ([x, y], frame) = match self.layout.flow_frame(id) {
                    Some([x, y, width, height]) => (
                        [x, y],
                        Frame {
                            x,
                            y,
                            width,
                            height,
                        },
                    ),
                    None => (self.layout_origin(id)?, node.frame),
                };
                Some(match side {
                    0 => y - margin[0] - block[1],
                    1 => block[0] + block[2] - (x + frame.width + margin[1]),
                    2 => block[1] + block[3] - (y + frame.height + margin[2]),
                    _ => x - margin[3] - block[0],
                })
            }
        }
    }

    pub fn begin_print(&mut self, paper: page::Paper, scope: Option<NodeId>) {
        let scope = scope.filter(|&root| self.tree.is_frame_root(root));
        let screen = *self.screen.get_or_insert(self.env);
        let [width, height] = page::PageBox {
            size: paper.size,
            margins: paper.margins,
        }
        .content();
        let mut env = Env {
            print: true,
            dark: false,
            width,
            height,
            mode: scope.map_or(screen.mode, |root| self.tree.document_mode(root)),
            ..screen
        };
        self.restyle_for_print(scope, env);
        let html = scope.map_or(Some(HTML), |root| self.tree.document_element(root));
        let (em, rtl) = html
            .and_then(|html| self.style(html))
            .map_or((16.0, false), |style| (style.font_size, style.rtl));
        let mut names: Vec<Option<Rc<str>>> = vec![None];
        for (rule, _) in self.styler.page_rules(&env, scope) {
            for name in rule
                .selectors
                .iter()
                .filter_map(|selector| selector.name.as_deref())
            {
                if !names.iter().any(|known| known.as_deref() == Some(name)) {
                    names.push(Some(Rc::from(name)));
                }
            }
        }
        let named = names
            .into_iter()
            .map(|name| {
                let boxes = [0, 1, 2].map(|index| {
                    let context = page::Context {
                        index,
                        rtl,
                        name: name.as_deref(),
                    };
                    self.styler.page_box(&env, &context, paper, em, scope)
                });
                (name, boxes)
            })
            .collect();
        let pages = page::Pages { named };
        [env.width, env.height] = pages.at(0, None).content();
        self.layout.pages = Some(pages);
        self.layout.page_scope = scope.and_then(|root| self.tree.host_of(root));
        self.restyle_for_print(scope, env);
    }

    fn restyle_for_print(&mut self, scope: Option<NodeId>, env: Env) {
        match scope {
            None => self.restyle_quietly(env),
            Some(root) => {
                self.print_scope = Some((root, env));
                if let Some(host) = self.tree.host_of(root) {
                    self.layout.invalidate(&self.tree, host);
                }
                self.dirty = true;
                self.animation.quiet = true;
                self.update();
                self.animation.quiet = false;
            }
        }
    }

    pub fn prints(&self, id: NodeId) -> bool {
        let Some((root, _)) = self.print_scope else {
            return self.env.print;
        };
        let mut scope = self.tree.scope_of(id);
        while let Some(at) = scope {
            if at == root {
                return true;
            }
            scope = self
                .tree
                .host_of(at)
                .and_then(|host| self.tree.scope_of(host));
        }
        false
    }

    pub fn print_root(&self) -> Option<(NodeId, [f32; 2])> {
        let host = self.layout.page_scope?;
        let node = self.render.iter().find(|node| node.id == host)?;
        let style = self.style(host)?;
        Some((
            host,
            [
                -style.border(3) - node.padding[3],
                -style.border(0) - node.padding[0],
            ],
        ))
    }

    pub fn page_geometry(&self) -> Vec<[f32; 7]> {
        let Some(pages) = &self.layout.pages else {
            return Vec::new();
        };
        let mut top = 0.0;
        (0..self.layout.page_count)
            .map(|index| {
                let page = pages.at(index, self.layout.page_name(index));
                let [mt, mr, mb, ml] = page.margins;
                let entry = [top, page.size[0], page.size[1], mt, mr, mb, ml];
                top += page.size[1];
                entry
            })
            .collect()
    }

    pub fn page_repeats(&self) -> Vec<NodeId> {
        self.layout.page_repeats()
    }

    pub fn page_margins(&self) -> Vec<page::Margin> {
        let geometry = self.page_geometry();
        let scope = self.print_scope.map(|(root, _)| root);
        let env = self.print_scope.map_or(self.env, |(_, env)| env);
        let html = scope.map_or(Some(HTML), |root| self.tree.document_element(root));
        let Some(root) = html.and_then(|html| self.style(html)) else {
            return Vec::new();
        };
        let initial = ComputedStyle::initial(&env);
        let lookup = container::Lookup {
            tree: &self.tree,
            styles: &self.styles,
            sizes: &self.containers,
            rem: root.font_size,
            rlh: self.rlh,
            viewport: [env.width, env.height],
            measurer: self.measurer.as_ref(),
        };
        let total = geometry.len();
        let mut out = Vec::new();
        for (index, [_, width, height, mt, mr, mb, ml]) in geometry.into_iter().enumerate() {
            let context = page::Context {
                index,
                rtl: root.rtl,
                name: self.layout.page_name(index),
            };
            let boxes = self
                .styler
                .margin_boxes(&lookup, &env, &context, scope, root, &initial);
            out.extend(page::place_margins(
                boxes,
                index,
                total,
                [width, height],
                [mt, mr, mb, ml],
                self.measurer.as_ref(),
            ));
        }
        out
    }

    pub fn page_count(&self) -> usize {
        self.layout.page_count
    }

    pub fn end_print(&mut self) {
        if let Some(screen) = self.screen.take() {
            self.layout.end_pages();
            if let Some(host) = self
                .print_scope
                .take()
                .and_then(|(root, _)| self.tree.host_of(root))
            {
                self.layout.invalidate(&self.tree, host);
            }
            self.restyle_quietly(screen);
        }
    }

    fn restyle_quietly(&mut self, env: Env) {
        self.set_env(env);
        self.animation.quiet = true;
        self.update();
        self.animation.quiet = false;
    }

    pub fn rendered(&self) -> &[RenderNode] {
        &self.render
    }

    pub fn style(&self, id: NodeId) -> Option<&ComputedStyle> {
        self.styles.get(id).and_then(Option::as_deref)
    }

    pub fn computed(&mut self, id: NodeId) -> Option<&ComputedStyle> {
        self.update();
        self.styles.get(id).and_then(Option::as_deref)
    }

    pub fn frame(&mut self, id: NodeId) -> Option<Frame> {
        self.update();
        self.union(id).map(|node| node.frame)
    }

    pub fn tag(&self, id: NodeId) -> Option<&str> {
        self.tree.element(id).map(|element| element.tag.as_str())
    }

    pub fn is_disabled(&self, id: NodeId) -> bool {
        self.tree.get(id).is_some() && self.tree.is_disabled(id)
    }

    pub fn press(&mut self, id: Option<NodeId>) {
        let previous = std::mem::take(&mut self.active);
        for &node in &previous {
            if let Some(element) = self.tree.element_mut(node) {
                element.state = State(element.state.0 & !State::ACTIVE);
            }
        }
        let target = id.filter(|&id| self.tree.get(id).is_some() && !self.is_disabled(id));
        let mut current = target;
        while let Some(node) = current {
            if let Some(element) = self.tree.element_mut(node) {
                element.state = State(element.state.0 | State::ACTIVE);
                self.active.push(node);
            }
            current = self.tree.node(node).parent;
        }
        let chain = std::mem::take(&mut self.active);
        for nodes in [&previous, &chain] {
            if let Some((&target, ancestors)) = nodes.split_first() {
                self.element_changed(target);
                self.ancestors_changed(ancestors);
                let controls: Vec<NodeId> = nodes
                    .iter()
                    .copied()
                    .filter(|&node| self.control(node).is_some())
                    .collect();
                self.changes.attributes.extend(controls);
                for &node in nodes {
                    self.theme_changed(node);
                }
            }
        }
        self.active = chain;
        self.dirty = true;
    }

    pub fn set_scroll(&mut self, id: NodeId, x: f32, y: f32) -> bool {
        self.a11y.scrolled(id);
        let changed = self.scroll_offset(id) != (x, y);
        if changed {
            self.hits.get_mut().clear();
            self.timing.invalidate();
            self.anchors.remove(&id);
            self.scroll_markers.pinned.clear();
        }
        let restyles = changed
            && (self.animation.has_timelines()
                || !self.autos.is_empty()
                || self.scroll_markers.hoisted > 0
                || !self.scroll_markers.target_groups.is_empty());
        let attached = changed && !self.attached.is_empty();
        self.attached_scrolled |= attached;
        self.dirty |= restyles;
        self.pins_scrolled |= changed && !self.pins.is_empty() || attached;
        let moves = restyles || attached;
        self.scrolls = self.scrolls.wrapping_add(1);
        if x == 0.0 && y == 0.0 {
            self.scroll.remove(&id);
            self.layout.scrolled.remove(&id);
        } else {
            self.scroll.insert(id, (x, y));
            self.layout.scrolled.insert(id, (x, y));
        }
        moves
    }

    pub(crate) fn scroll_generation(&self) -> u64 {
        self.scrolls
    }

    pub fn scroll_offset(&self, id: NodeId) -> (f32, f32) {
        self.scroll.get(&id).copied().unwrap_or((0.0, 0.0))
    }

    fn sync_timelines(&mut self) -> bool {
        if !self.animation.has_timelines() || self.render.is_empty() {
            return false;
        }
        let mut moved = false;
        for (i, target, source, start, end) in self.animation.timelines() {
            let time = self.timeline_time(target, &source, start, end);
            let detached = time.is_none() && self.detached_timeline(target, &source);
            if self.animation.set_scroll_time(i, time, detached) {
                moved = true;
                self.animation_changed(target);
            }
        }
        self.timelines_moved |= moved;
        moved
    }

    fn scroll_container(&self, id: NodeId) -> NodeId {
        let mut current = self.tree.get(id).and_then(|node| node.parent);
        while let Some(node) = current {
            if node == HTML {
                break;
            }
            if self.is_scroll_container(node) {
                return node;
            }
            current = self.tree.node(node).parent;
        }
        HTML
    }

    fn frame_overflow(&self, host: NodeId) -> Option<(Overflow, Overflow)> {
        let root = self
            .tree
            .element(host)?
            .shadow
            .filter(|&root| self.tree.is_frame_root(root))?;
        let html = self
            .tree
            .element_children(root)
            .chain(self.tree.element_children(host))
            .find(|&child| self.tag(child) == Some("html"))?;
        let of = |id: NodeId| {
            self.style(id)
                .map_or((Overflow::Visible, Overflow::Visible), |style| {
                    (style.overflow_x, style.overflow_y)
                })
        };
        let overflow = of(html);
        if overflow != (Overflow::Visible, Overflow::Visible) {
            return Some(overflow);
        }
        Some(
            self.tree
                .element_children(html)
                .find(|&child| self.tag(child) == Some("body"))
                .map_or(overflow, of),
        )
    }

    pub(crate) fn viewport_origin(&self, id: NodeId) -> [f32; 4] {
        let [x, y] = self
            .render_index
            .get(&id)
            .and_then(|&index| self.matrix(index, true))
            .map_or([0.0, 0.0], |matrix| {
                let [x, y, ..] = paint::extent(&matrix, 0.0, 0.0);
                [x, y]
            });
        [-x, -y, self.env.width, self.env.height]
    }

    pub(crate) fn is_scroll_container(&self, node: NodeId) -> bool {
        if self.frame_overflow(node).is_some() {
            return true;
        }
        let scrolls = |overflow: Overflow| matches!(overflow, Overflow::Hidden | Overflow::Scroll);
        self.style(node).is_some_and(|style| {
            (scrolls(style.overflow_x) || scrolls(style.overflow_y))
                && !(node == tree::BODY
                    && (style.overflow_x, style.overflow_y) == self.viewport_overflow())
        })
    }

    pub(crate) fn port(&self, scroller: NodeId, vertical: bool) -> Option<timeline::Port> {
        let axis = usize::from(vertical);
        let node = self.fragments(scroller).first()?;
        let size = self.client_size(node)[axis];
        let (x, y) = self.scroll_offset(scroller);
        Some(timeline::Port {
            offset: if vertical { y } else { x }.abs(),
            max: Self::max_scroll(node.content[axis], size),
            size,
        })
    }

    pub(crate) fn client_size(&self, node: &RenderNode) -> [f32; 2] {
        if node.id == HTML {
            return [self.env.width, self.env.height];
        }
        let border = |side| self.style(node.id).map_or(0.0, |style| style.border(side));
        [
            node.frame.width - border(3) - border(1),
            node.frame.height - border(0) - border(2),
        ]
    }

    pub fn scroll_range(&self, node: &RenderNode) -> [f32; 4] {
        let [width, height] = self.client_size(node);
        let [x, y] = node.origin.map(device::floor);
        [
            0.0 - x,
            0.0 - y,
            Self::max_scroll(node.content[0], width) - x,
            Self::max_scroll(node.content[1], height) - y,
        ]
    }

    fn max_scroll(content: f32, size: f32) -> f32 {
        (device::round(content) - device::round(size)).max(0.0)
    }

    fn snap_container(&mut self, id: NodeId) -> Option<(snap::Container, [f32; 2], [f32; 2])> {
        let style = self.style(id)?;
        if !style.snap.snaps() {
            return None;
        }
        let axes = style.snap.physical_axes();
        let mandatory = style.snap.mandatory;
        let padding = style.snap.padding;
        let rtl = style.rtl;
        let border = [style.border(3), style.border(0)];
        let node = self.fragments(id).first()?.clone();
        let [width, height] = self.client_size(&node);
        let [min_x, min_y, max_x, max_y] = self.scroll_range(&node);
        let (offset_x, offset_y) = self.scroll_offset(id);
        let corner = if id == HTML {
            [0.0, 0.0]
        } else {
            let frame = self.absolute_frame(id)?;
            [frame.x, frame.y]
        };
        let outer = if id == HTML { width } else { node.frame.width };
        let inset = |side: usize, basis: f32| padding[side].map_or(0.0, |len| len.resolve(basis));
        let (top, right, bottom, left) = (
            inset(0, height),
            inset(1, width),
            inset(2, height),
            inset(3, width),
        );
        let origin = if id == HTML { [0.0, 0.0] } else { border };
        let rect = snap::Rect {
            x: origin[0] + left,
            y: origin[1] + top,
            width: width - left - right,
            height: height - top - bottom,
        };
        let shift = [offset_x - min_x - corner[0], offset_y - min_y - corner[1]];
        let mut found: Vec<(NodeId, Option<usize>)> = Vec::new();
        let mut stack: Vec<(NodeId, Option<usize>)> = self
            .tree
            .element_children(id)
            .map(|child| (child, None))
            .collect();
        stack.reverse();
        while let Some((node, parent)) = stack.pop() {
            let Some(style) = self.style(node) else {
                continue;
            };
            if style.display == style::Display::None {
                continue;
            }
            let mut inner = parent;
            if style.snap.is_area() {
                found.push((node, parent));
                inner = Some(found.len() - 1);
            }
            if self.is_scroll_container(node) {
                continue;
            }
            let start = stack.len();
            stack.extend(self.tree.element_children(node).map(|child| (child, inner)));
            stack[start..].reverse();
        }
        let mut areas = Vec::with_capacity(found.len());
        if let Some(column) = self
            .scroll_markers
            .columns
            .get(&id)
            .filter(|snap| snap.is_area())
            .cloned()
        {
            let [top, right, bottom, left] = column.margin;
            let (align, always) = (column.physical_align(rtl), column.always);
            let boxes = self.layout.column_boxes(id).to_vec();
            for (index, [x, y, width, height]) in boxes.into_iter().enumerate() {
                let target = match self.scroll_markers.column_targets.get(&(id, index)) {
                    Some(&target) => target,
                    None => {
                        let target = self.layout.synthetic();
                        self.scroll_markers
                            .column_targets
                            .insert((id, index), target);
                        target
                    }
                };
                areas.push(snap::Area {
                    id: target,
                    rect: snap::Rect {
                        x: x - min_x - left,
                        y: y - min_y - top,
                        width: width + left + right,
                        height: height + top + bottom,
                    },
                    align,
                    always,
                    parent: None,
                    focus_within: false,
                });
            }
        }
        let mut indices = Vec::with_capacity(found.len());
        for (node, parent) in found {
            let Some(frame) = self.absolute_frame(node) else {
                indices.push(None);
                continue;
            };
            let Some(style) = self.style(node) else {
                indices.push(None);
                continue;
            };
            let [top, right, bottom, left] = style.snap.margin;
            let exact = device::round_unit;
            let [x, y] = [exact(frame.x + shift[0]), exact(frame.y + shift[1])];
            let rect = snap::Rect {
                x: x - left,
                y: y - top,
                width: exact(frame.x + frame.width + shift[0]) - x + left + right,
                height: exact(frame.y + frame.height + shift[1]) - y + top + bottom,
            };
            let flip = if rect.width > outer { style.rtl } else { rtl };
            indices.push(Some(areas.len()));
            areas.push(snap::Area {
                id: node,
                rect,
                align: style.snap.physical_align(flip),
                always: style.snap.always,
                parent: parent.and_then(|parent| indices[parent]),
                focus_within: self
                    .focused
                    .iter()
                    .any(|&focused| self.is_inclusive_ancestor(node, focused)),
            });
        }
        let targeted = std::iter::successors(self.snap_target, |&id| {
            self.tree.get(id).and_then(|node| node.parent)
        })
        .take_while(|&ancestor| ancestor != id)
        .find(|ancestor| areas.iter().any(|area| area.id == *ancestor));
        Some((
            snap::Container {
                axes,
                mandatory,
                rect,
                max: [max_x - min_x, max_y - min_y],
                areas,
                targeted,
            },
            [min_x, min_y],
            [width, height],
        ))
    }

    fn is_inclusive_ancestor(&self, ancestor: NodeId, node: NodeId) -> bool {
        std::iter::successors(Some(node), |&id| {
            self.tree.get(id).and_then(|node| node.parent)
        })
        .any(|id| id == ancestor)
    }

    fn find_snap(
        &mut self,
        id: NodeId,
        offset: [f32; 2],
        request: snap::Request,
    ) -> Option<(snap::Landing, snap::Container)> {
        self.update();
        let (container, min, page) = self.snap_container(id)?;
        let current = [offset[0] - min[0], offset[1] - min[1]];
        let strategy = request.strategy(current, page);
        let targets = self
            .snapping
            .get(&id)
            .map(|state| state.targets)
            .unwrap_or_default();
        let mut landing = container.find(&strategy, targets);
        landing.position = landing
            .position
            .map(|position| [position[0] + min[0], position[1] + min[1]]);
        Some((landing, container))
    }

    pub fn snap(
        &mut self,
        id: NodeId,
        offset: [f32; 2],
        request: snap::Request,
    ) -> Option<snap::Landing> {
        let (landing, container) = self.find_snap(id, offset, request)?;
        let state = self.snapping.entry(id).or_default();
        state.targets = landing.targets;
        state.container = Some(container);
        Some(landing)
    }

    pub fn pending(
        &mut self,
        id: NodeId,
        offset: [f32; 2],
        scrolled: [bool; 2],
    ) -> Option<snap::Landing> {
        self.find_snap(id, offset, snap::Request::End(scrolled))
            .map(|(landing, _)| landing)
    }

    pub fn snap_ids(&self) -> Vec<NodeId> {
        let mut ids: Vec<NodeId> = self.snap_containers.iter().copied().collect();
        ids.sort_unstable();
        ids
    }

    pub fn snap_data(&mut self, id: NodeId) -> Option<snap::Data> {
        self.update();
        let (container, min, page) = self.snap_container(id)?;
        let targets = self
            .snapping
            .get(&id)
            .map(|state| state.targets)
            .unwrap_or_default();
        Some(snap::Data {
            container,
            min,
            page,
            targets,
        })
    }

    pub fn snapped(&mut self, id: NodeId, targets: [Option<NodeId>; 2]) {
        self.update();
        let container = self.snap_container(id).map(|(container, ..)| container);
        let state = self.snapping.entry(id).or_default();
        state.targets = targets;
        if container.is_some() {
            state.container = container;
        }
    }

    pub fn snap_release(
        &mut self,
        id: NodeId,
        offset: [f32; 2],
        fling: [f32; 2],
    ) -> Option<[f32; 2]> {
        let request = if fling == [0.0, 0.0] {
            snap::Request::End([true, true])
        } else {
            snap::Request::Displacement(fling, true)
        };
        self.snap(id, offset, request)?.position
    }

    pub fn resnap(&mut self) -> Vec<snap::Resnapped> {
        self.update();
        let mut ids: Vec<NodeId> = self
            .snap_containers
            .iter()
            .chain(self.snapping.keys())
            .copied()
            .collect();
        ids.sort_unstable();
        ids.dedup();
        let mut out = Vec::new();
        for id in ids {
            let Some((container, min, _)) = self.snap_container(id) else {
                if self.snapping.remove(&id).is_some() {
                    out.push(snap::Resnapped {
                        id,
                        landing: snap::Landing::default(),
                        deferred: false,
                        removed: true,
                    });
                }
                continue;
            };
            let state = self.snapping.entry(id).or_default();
            if state.container.as_ref() == Some(&container) {
                continue;
            }
            let previous = state.targets;
            let resized = state
                .container
                .as_ref()
                .is_some_and(|old| old.max != container.max);
            let (x, y) = self.scroll.get(&id).copied().unwrap_or_default();
            let current = [x - min[0], y - min[1]];
            let mut landing = if container.areas.is_empty() {
                snap::Landing::default()
            } else {
                container.find(&snap::Strategy::target(current), previous)
            };
            landing.position = landing
                .position
                .map(|position| [position[0] + min[0], position[1] + min[1]]);
            let lost = previous.iter().flatten().any(|&target| {
                !container.areas.iter().any(|area| area.id == target)
                    && self.fragments(target).is_empty()
            });
            let deferred = resized && (landing.targets == previous || lost);
            let state = self.snapping.entry(id).or_default();
            state.targets = landing.targets;
            state.container = Some(container);
            out.push(snap::Resnapped {
                id,
                landing,
                deferred,
                removed: false,
            });
        }
        out
    }

    fn subject(&self, id: NodeId, scroller: NodeId, vertical: bool) -> Option<timeline::Subject> {
        let first = self.fragments(id).first()?;
        let mut index = *self.render_index.get(&first.id)?;
        let mut start = 0.0;
        loop {
            let node = &self.render[index];
            if node.node == scroller {
                start += node.origin[usize::from(vertical)];
                break;
            }
            start += if vertical { node.frame.y } else { node.frame.x };
            index = self.parent_index(index)?;
        }
        if scroller != HTML {
            let style = self.style(scroller)?;
            start -= style.border(if vertical { 0 } else { 3 });
        }
        Some(timeline::Subject {
            start,
            size: if vertical {
                first.frame.height
            } else {
                first.frame.width
            },
        })
    }

    fn timeline_state(&self, request: &serde_json::Value) -> serde_json::Value {
        let node = |key: &str| {
            request
                .get(key)
                .and_then(serde_json::Value::as_u64)
                .and_then(|id| u32::try_from(id).ok())
                .filter(|&id| self.tree.element(id).is_some())
        };
        let axis = request
            .get("axis")
            .and_then(serde_json::Value::as_str)
            .and_then(timeline::Axis::parse)
            .unwrap_or(timeline::Axis::Block);
        let vertical = axis.vertical();
        let percent = |port: &timeline::Port, range: [f32; 2]| {
            let length = f64::from(range[1] - range[0]);
            (length > 0.0).then(|| f64::from(port.offset - range[0]) / length * 100.0)
        };
        if request.get("type").and_then(serde_json::Value::as_str) == Some("view") {
            let Some(subject_id) = node("subject") else {
                return serde_json::json!({"time": null, "source": null, "start": 0, "end": 0});
            };
            let inset = request
                .get("inset")
                .and_then(serde_json::Value::as_str)
                .and_then(timeline::read_inset)
                .unwrap_or([None, None]);
            let scroller = self.scroll_container(subject_id);
            let port = self.port(scroller, vertical);
            let subject = self.subject(subject_id, scroller, vertical);
            let range = port
                .as_ref()
                .zip(subject.as_ref())
                .and_then(|(port, subject)| timeline::full_range(port, Some((subject, inset))));
            return serde_json::json!({
                "time": port.as_ref().zip(range).and_then(|(port, range)| percent(port, range)),
                "source": scroller,
                "start": range.map_or(0.0, |range| range[0]),
                "end": range.map_or(0.0, |range| range[1]),
            });
        }
        let time = node("source")
            .and_then(|scroller| self.port(scroller, vertical))
            .and_then(|port| {
                timeline::full_range(&port, None).and_then(|range| percent(&port, range))
            });
        serde_json::json!({"time": time})
    }

    fn timeline_time(
        &self,
        target: NodeId,
        source: &timeline::Source,
        start: timeline::Edge,
        end: timeline::Edge,
    ) -> Option<timeline::Progress> {
        self.timeline_drive(target, source, start, end, None)
            .map(|(progress, _, _)| progress)
    }

    pub(crate) fn timeline_drive(
        &self,
        target: NodeId,
        source: &timeline::Source,
        start: timeline::Edge,
        end: timeline::Edge,
        at: Option<(NodeId, f32)>,
    ) -> Option<(timeline::Progress, NodeId, bool)> {
        let port = |scroller: NodeId, vertical: bool| {
            let mut port = self.port(scroller, vertical)?;
            if let Some((id, offset)) = at
                && id == scroller
            {
                port.offset = offset;
            }
            Some(port)
        };
        let view = |subject_id: NodeId, axis: timeline::Axis, inset| {
            let scroller = self.scroll_container(subject_id);
            let vertical = axis.vertical();
            let subject = self.subject(subject_id, scroller, vertical)?;
            timeline::progress(
                &port(scroller, vertical)?,
                Some((&subject, inset)),
                start,
                end,
            )
            .map(|progress| (progress, scroller, vertical))
        };
        let scroll = |scroller: NodeId, axis: timeline::Axis| {
            let vertical = axis.vertical();
            timeline::progress(&port(scroller, vertical)?, None, start, end)
                .map(|progress| (progress, scroller, vertical))
        };
        match source {
            timeline::Source::Auto | timeline::Source::None => None,
            timeline::Source::Scroll(which, axis) => scroll(
                match which {
                    timeline::Scroller::Nearest => self.scroll_container(target),
                    timeline::Scroller::Root => HTML,
                    timeline::Scroller::Own => target,
                    timeline::Scroller::Node(node) => *node,
                },
                *axis,
            ),
            timeline::Source::View(axis, inset) => view(target, *axis, *inset),
            timeline::Source::ViewOf(subject, axis, inset) => view(*subject, *axis, *inset),
            timeline::Source::Named(name) => {
                let mut current = Some(target);
                while let Some(node) = current {
                    if let Some(style) = self.style(node) {
                        let columns = &style.motion.0;
                        let column =
                            |name: &str| &columns[motion::index(name).expect("timeline longhand")];
                        let pick = |list: &[String], at: usize| {
                            list.get(at % list.len().max(1))
                                .cloned()
                                .unwrap_or_default()
                        };
                        if let Some(at) = column("scroll-timeline-name")
                            .iter()
                            .position(|n| n == name)
                        {
                            return scroll(
                                node,
                                timeline::parse_axis(&pick(column("scroll-timeline-axis"), at)),
                            );
                        }
                        if let Some(at) =
                            column("view-timeline-name").iter().position(|n| n == name)
                        {
                            return view(
                                node,
                                timeline::parse_axis(&pick(column("view-timeline-axis"), at)),
                                timeline::parse_inset(&pick(column("view-timeline-inset"), at)),
                            );
                        }
                        if style
                            .timeline_scope
                            .as_deref()
                            .is_some_and(|names| names.iter().any(|scoped| **scoped == **name))
                        {
                            let found = self.scoped_timelines(node, name);
                            let [found] = found.as_slice() else {
                                return None;
                            };
                            current = Some(*found);
                            continue;
                        }
                    }
                    current = self.tree.node(node).parent;
                }
                None
            }
        }
    }

    fn detached_timeline(&self, target: NodeId, source: &timeline::Source) -> bool {
        let timeline::Source::Named(name) = source else {
            return *source == timeline::Source::None;
        };
        let mut current = Some(target);
        while let Some(node) = current {
            if let Some(style) = self.style(node) {
                let columns = &style.motion.0;
                let declares = ["scroll-timeline-name", "view-timeline-name"]
                    .iter()
                    .any(|list| {
                        columns[motion::index(list).expect("timeline longhand")]
                            .iter()
                            .any(|declared| declared == name)
                    });
                let scoped = style
                    .timeline_scope
                    .as_deref()
                    .is_some_and(|names| names.iter().any(|scoped| **scoped == **name));
                if declares || scoped {
                    return false;
                }
            }
            current = self.tree.node(node).parent;
        }
        true
    }

    fn scoped_timelines(&self, scope: NodeId, name: &str) -> Vec<NodeId> {
        let mut found = Vec::new();
        let mut stack: Vec<NodeId> = Vec::new();
        let mut child = self.tree.node(scope).first_child;
        while let Some(id) = child {
            stack.push(id);
            child = self.tree.node(id).next;
        }
        while let Some(id) = stack.pop() {
            if let Some(style) = self.style(id) {
                let columns = &style.motion.0;
                let declares = ["scroll-timeline-name", "view-timeline-name"]
                    .iter()
                    .any(|list| {
                        columns[motion::index(list).expect("timeline longhand")]
                            .iter()
                            .any(|declared| declared == name)
                    });
                if declares {
                    found.push(id);
                }
            }
            let mut child = self.tree.node(id).first_child;
            while let Some(next) = child {
                stack.push(next);
                child = self.tree.node(next).next;
            }
        }
        found
    }

    fn child_shift(&self, parent: NodeId) -> (f32, f32) {
        if parent == HTML {
            (0.0, 0.0)
        } else {
            self.scroll_offset(parent)
        }
    }

    fn viewport_overflow(&self) -> (Overflow, Overflow) {
        let of = |id: NodeId| {
            self.style(id)
                .map_or((Overflow::Visible, Overflow::Visible), |style| {
                    (style.overflow_x, style.overflow_y)
                })
        };
        let root = of(HTML);
        if root == (Overflow::Visible, Overflow::Visible) {
            of(tree::BODY)
        } else {
            root
        }
    }

    pub fn scroll_axes(&self, node: &RenderNode) -> u8 {
        let id = node.id;
        let scrolls = |overflow: Overflow| overflow == Overflow::Scroll;
        if id == HTML {
            let (x, y) = self.viewport_overflow();
            let open =
                |overflow: Overflow| matches!(overflow, Overflow::Visible | Overflow::Scroll);
            let horizontal = open(x) && node.content[0] > self.env.width + 0.5;
            let vertical = open(y) && node.content[1] > self.env.height + 0.5;
            return u8::from(horizontal) | (u8::from(vertical) << 1);
        }
        let Some(style) = self.style(id) else {
            return 0;
        };
        if let Some((x, y)) = self.frame_overflow(id) {
            let open =
                |overflow: Overflow| matches!(overflow, Overflow::Visible | Overflow::Scroll);
            let fixed = self
                .tree
                .element(id)
                .and_then(|element| element.attr("scrolling"))
                .is_some_and(|value| value.eq_ignore_ascii_case("no"));
            let width = node.frame.width - style.border(1) - style.border(3);
            let height = node.frame.height - style.border(0) - style.border(2);
            let horizontal = !fixed && open(x) && node.content[0] > width + 0.5;
            let vertical = !fixed && open(y) && node.content[1] > height + 0.5;
            return u8::from(horizontal) | (u8::from(vertical) << 1);
        }
        if id == tree::BODY
            && self.style(HTML).is_some_and(|html| {
                (html.overflow_x, html.overflow_y) == (Overflow::Visible, Overflow::Visible)
            })
        {
            return 0;
        }
        u8::from(scrolls(style.overflow_x)) | (u8::from(scrolls(style.overflow_y)) << 1)
    }

    pub fn control(&self, id: NodeId) -> Option<layout::Control> {
        layout::Control::of(&self.tree, id)
    }

    pub fn font_faces(&self) -> impl Iterator<Item = &font::FontFace> {
        self.styler.font_faces()
    }

    pub fn font_status(&self, face: &font::FontFace) -> u8 {
        let has_data = face
            .sources
            .first()
            .is_some_and(|source| crate::script_fonts::data(&source.url).is_some());
        if has_data {
            return 2;
        }
        self.font_status.get(&face.key()).copied().unwrap_or(0)
    }

    pub fn set_font_status(&mut self, index: usize, status: u8) {
        let Some(key) = self.styler.font_faces().nth(index).map(font::FontFace::key) else {
            return;
        };
        let now = self.animation.time();
        match status {
            1 => {
                self.font_times.insert(key.clone(), (now, None));
            }
            2 => {
                let entry = self.font_times.entry(key.clone()).or_insert((now, None));
                entry.1.get_or_insert(now);
            }
            _ => {}
        }
        self.font_status.insert(key, status.min(3));
        self.fonts_reported = true;
    }

    fn face_gate(&self, face: &font::FontFace, now: f64) -> (font::Gate, Option<f64>) {
        let key = face.key();
        let (block, swap) = font::periods(face.display);
        let (start, loaded) = self.font_times.get(&key).copied().unwrap_or((now, None));
        match self.font_status(face) {
            0 => (font::Gate::Swap, None),
            1 if now - start < block => (font::Gate::Blocked, Some(start + block)),
            1 if now - start < block + swap => (
                font::Gate::Swap,
                (block + swap).is_finite().then_some(start + block + swap),
            ),
            2 if loaded.is_none_or(|at| at - start <= block + swap) => (font::Gate::Usable, None),
            _ => (font::Gate::Dropped, None),
        }
    }

    fn update_font_gates(&mut self) -> bool {
        let now = self.animation.time();
        let mut gates: rustc_hash::FxHashMap<String, font::Gate> = rustc_hash::FxHashMap::default();
        let mut due: Option<f64> = None;
        for face in self.styler.font_faces() {
            let (gate, deadline) = self.face_gate(face, now);
            if let Some(deadline) = deadline {
                due = Some(due.map_or(deadline, |due| due.min(deadline)));
            }
            let slot = gates.entry(font::unquoted(&face.family)).or_insert(gate);
            *slot = match (*slot, gate) {
                (font::Gate::Usable, _) | (_, font::Gate::Usable) => font::Gate::Usable,
                (font::Gate::Blocked, _) | (_, font::Gate::Blocked) => font::Gate::Blocked,
                (font::Gate::Swap, _) | (_, font::Gate::Swap) => font::Gate::Swap,
                _ => font::Gate::Dropped,
            };
        }
        self.font_due = due;
        if gates == self.font_gates {
            return false;
        }
        self.font_gates = gates;
        self.redraw_text();
        self.invalidate(HTML, RESTYLE_SUBTREE);
        self.reset_fonts();
        self.dirty = true;
        true
    }

    fn gate_fonts(&self, mut style: ComputedStyle) -> ComputedStyle {
        if self.font_gates.is_empty() {
            return style;
        }
        let declared = style
            .declared_family
            .clone()
            .unwrap_or_else(|| style.font_family.clone());
        let mut kept: Vec<&str> = Vec::new();
        let mut blocked = false;
        let mut settled = false;
        for family in values::split_top_level(&declared, ',') {
            let gate = self.font_gates.get(&font::unquoted(family)).copied();
            if !settled {
                match gate {
                    Some(font::Gate::Dropped) => continue,
                    Some(font::Gate::Blocked) => {
                        blocked = true;
                        settled = true;
                    }
                    _ => settled = true,
                }
            } else if gate == Some(font::Gate::Dropped) {
                continue;
            }
            kept.push(family.trim());
        }
        let used: std::rc::Rc<str> = std::rc::Rc::from(kept.join(", "));
        style.font_blocked = blocked;
        if *used == *declared {
            style.declared_family = None;
            style.font_family = declared;
        } else {
            style.declared_family = Some(declared);
            style.font_family = used;
        }
        style
    }

    pub fn fonts_report(&self) -> String {
        const STATUS: [&str; 4] = ["unloaded", "loading", "loaded", "error"];
        let faces: Vec<serde_json::Value> = self
            .styler
            .font_faces()
            .map(|face| {
                let mut described = face.describe();
                described["key"] = face.key().into();
                described["status"] = STATUS[usize::from(self.font_status(face))].into();
                if let Some(source) = face.sources.iter().find(|source| !source.local) {
                    described["url"] = source.url.as_str().into();
                }
                if let Some((start, end)) = self.font_times.get(&face.key()) {
                    described["start"] = (*start).into();
                    described["end"] = end.unwrap_or(*start).into();
                }
                described
            })
            .collect();
        serde_json::Value::Array(faces).to_string()
    }

    pub fn font_generation(&self) -> u32 {
        self.styler.font_generation()
    }

    pub fn keyframes(&self, name: &str) -> Option<&motion::Keyframes> {
        self.styler.keyframes(name)
    }

    pub fn query(&self, scope: NodeId, selector: &str) -> Option<Vec<NodeId>> {
        self.tree.get(scope)?;
        select::query(&self.tree, scope, selector)
    }

    pub fn matches(&self, id: NodeId, selector: &str, scope: NodeId) -> Option<bool> {
        self.tree.get(id)?;
        self.tree.get(scope)?;
        select::matches(&self.tree, id, selector, scope)
    }

    pub fn attribute(&self, id: NodeId, name: &str) -> Option<std::borrow::Cow<'_, str>> {
        let element = self.tree.element(id)?;
        match element.attr(name) {
            Some(value) => Some(value.into()),
            None if name == "value" && element.tag == "textarea" && !element.svg => {
                Some(self.tree.child_text(id).into())
            }
            None => None,
        }
    }

    pub fn local_transform(&self, node: &RenderNode) -> Option<paint::Matrix> {
        if node.id != node.style_of || node.paint != layout::Paint::Box || self.is_svg_part(node.id)
        {
            return None;
        }
        if let Some(&[a, b, c, d, e, f]) = self.foreign.get(&node.id) {
            let mut matrix = paint::IDENTITY;
            [
                matrix[0], matrix[1], matrix[4], matrix[5], matrix[12], matrix[13],
            ] = [a, b, c, d, e, f].map(f64::from);
            return Some(matrix);
        }
        let style = self.style(node.id)?;
        if !style.paint.has_transform() || style.display == style::Display::Inline {
            return None;
        }
        let size = [node.frame.width, node.frame.height];
        let motion = self.motion(node, style);
        Some(paint::full_matrix(&style.paint, size, motion.as_ref()))
    }

    fn shift_of(&self, parent: Option<NodeId>, id: NodeId, scrolled: bool) -> (f32, f32) {
        match parent {
            _ if !scrolled => (0.0, 0.0),
            Some(parent) => self.child_shift(parent),
            None if id == HTML => self.scroll_offset(HTML),
            None => (0.0, 0.0),
        }
    }

    fn step(&self, index: usize, scrolled: bool) -> paint::Projective {
        let node = &self.render[index];
        let (sx, sy) = self.shift_of(node.parent, node.id, scrolled);
        let [px, py] = if scrolled {
            self.pin(index, false)
        } else {
            [0.0, 0.0]
        };
        self.local(
            index,
            [node.frame.x - sx + px, node.frame.y - sy + py],
            stack::Space::Layout,
        )
    }

    fn hit_lines(&self, node: &RenderNode) -> impl Iterator<Item = [f32; 4]> + '_ {
        let group = tree::is_pseudo(node.id)
            && self
                .tree
                .element(node.id)
                .is_some_and(|element| element.tag == tree::Pseudo::ScrollMarkerGroup.tag());
        let width = node.frame.width;
        let size = [node.frame.width, node.frame.height];
        let mode = self
            .style(node.id)
            .map_or(layout::writing::Mode::Horizontal, layout::writing::Mode::of);
        self.layout.line_boxes(node.id).iter().map(move |&line| {
            let [x, y, w, h] = mode.place(line, size);
            if group {
                [x.min(0.0), y, (x + w).max(width), y + h]
            } else {
                [x, y, x + w, y + h]
            }
        })
    }

    fn parent_index(&self, index: usize) -> Option<usize> {
        self.render[index]
            .parent
            .and_then(|parent| self.render_index.get(&parent).copied())
            .filter(|&parent| parent < index)
    }

    fn placement_at(&self, index: usize) -> paint::Projective {
        let mut chain = vec![index];
        let mut current = index;
        while let Some(parent) = self.parent_index(current) {
            chain.push(parent);
            current = parent;
        }
        let mut placement = paint::IDENTITY_PROJECTIVE;
        for &link in chain.iter().rev() {
            placement = paint::project(&placement, &self.step(link, false));
        }
        placement
    }

    pub fn used_border(&self, id: NodeId) -> Option<&([f32; 4], [values::Rgba; 4])> {
        self.layout.used_border(id)
    }

    fn unfragmented(&self, id: NodeId) -> Option<Frame> {
        let fragments = self.fragments(id);
        let mut frame = fragments.first()?.frame;
        if fragments[0].paint == layout::Paint::Box {
            frame.height = fragments
                .iter()
                .filter(|fragment| fragment.paint == layout::Paint::Box)
                .map(|fragment| fragment.frame.height)
                .sum();
        }
        Some(frame)
    }

    pub fn box_cut(&self, id: NodeId) -> u8 {
        self.layout.cut(id)
    }

    pub fn table_paint(&self, id: NodeId) -> Option<&layout::TablePaint> {
        self.layout.table_paint(id)
    }

    pub fn in_collapsed_cell(&self, node: &RenderNode) -> bool {
        if !self.layout.has_collapsed() {
            return false;
        }
        let mut current = Some(self.tree.unproxied(node.style_of));
        while let Some(id) = current {
            if self.layout.is_collapsed(id) {
                return node.id != id;
            }
            if self
                .style(id)
                .is_some_and(|style| style.position != style::Position::Static)
            {
                return false;
            }
            current = self.tree.get(id).and_then(|item| item.parent);
        }
        false
    }

    fn in_viewport(&self, x: f32, y: f32) -> bool {
        let within = |at: f32, extent: f32| at.round() >= 0.0 && at.round() < extent.floor();
        within(x, self.env.width) && within(y, self.env.height)
    }

    pub fn hit_test(&mut self, x: f32, y: f32) -> Option<NodeId> {
        self.update();
        if !self.in_viewport(x, y) {
            return None;
        }
        self.hit_test_in(HTML, x, y).or(Some(HTML))
    }

    pub fn hit_test_all(&mut self, x: f32, y: f32) -> Vec<NodeId> {
        self.update();
        if !self.in_viewport(x, y) {
            return Vec::new();
        }
        let mut sink = Some(Vec::new());
        self.hit_walk(HTML, x, y, &mut sink);
        let mut found: Vec<NodeId> = Vec::new();
        for id in sink.unwrap_or_default() {
            let id = self.tree.originating(id);
            if !found.contains(&id) {
                found.push(id);
            }
        }
        if !found.contains(&HTML) {
            found.push(HTML);
        }
        found
    }

    pub fn touch_action(&mut self, id: NodeId) -> u8 {
        self.update();
        let mut action = style::TOUCH_AUTO;
        let mut current = Some(id);
        while let Some(node) = current {
            if let Some(style) = self.style(node) {
                action &= style.touch_action;
                if node != HTML
                    && node != tree::BODY
                    && (style.overflow_x == Overflow::Scroll
                        || style.overflow_y == Overflow::Scroll)
                {
                    break;
                }
            }
            current = self.tree.get(node).and_then(|node| node.parent);
        }
        action
    }

    pub fn hit_test_surface(&mut self, surface: NodeId, x: f32, y: f32) -> Option<NodeId> {
        self.update();
        self.hit_test_in(surface, x, y)
    }

    pub fn resizer(&self, id: NodeId) -> u8 {
        if id == HTML
            || id == tree::BODY
                && self.style(HTML).is_some_and(|html| {
                    (html.overflow_x, html.overflow_y) == (Overflow::Visible, Overflow::Visible)
                })
        {
            return 0;
        }
        self.style(id).map_or(0, |style| {
            resizer::flags(style, self.tag(id) == Some("iframe"))
        })
    }

    fn resizer_hit(&mut self, surface: Option<NodeId>, x: f32, y: f32) -> Option<resizer::Drag> {
        let hit = match surface {
            Some(surface) => self.hit_test_surface(surface, x, y),
            None => self.hit_test(x, y),
        }?;
        let owner =
            std::iter::successors(Some(hit), |&id| self.render_node(id)?.parent).find(|&id| {
                id == HTML
                    || self.style(id).is_some_and(|style| {
                        style.position != style::Position::Static
                            || style.overflow_x != Overflow::Visible
                            || style.overflow_y != Overflow::Visible
                            || style.paint.has_transform()
                            || style.opacity < 1.0
                    })
            })?;
        let flags = self.resizer(owner);
        let index = *self.render_index.get(&owner)?;
        let size = [
            self.render[index].frame.width,
            self.render[index].frame.height,
        ];
        let borders =
            [0, 1, 2, 3].map(|side| self.style(owner).map_or(0.0, |style| style.border(side)));
        let placement = self.matrix(index, true)?;
        let (lx, ly) = paint::unproject(&placement, x.floor(), y.floor())?;
        (flags != 0 && resizer::touches(flags, size, borders, [lx, ly]))
            .then(|| resizer::Drag::new(owner, flags, placement, [x, y], size))
    }

    pub fn resizer_at(&mut self, surface: Option<NodeId>, x: f32, y: f32) -> Option<NodeId> {
        self.resizer_hit(surface, x, y).map(|drag| drag.id)
    }

    pub fn resize_begin(&mut self, surface: Option<NodeId>, x: f32, y: f32) -> Option<NodeId> {
        self.resizing = self.resizer_hit(surface, x, y);
        self.resizing.as_ref().map(|drag| drag.id)
    }

    pub fn resize_move(&mut self, x: f32, y: f32) -> [Option<f32>; 2] {
        self.update();
        let Some(drag) = &self.resizing else {
            return [None; 2];
        };
        let (Some(node), Some(style)) = (self.render_node(drag.id), self.style(drag.id)) else {
            return [None; 2];
        };
        let extra = if style.box_sizing == taffy::style::BoxSizing::BorderBox {
            [0.0; 2]
        } else {
            [
                style.border(1) + style.border(3) + node.padding[1] + node.padding[3],
                style.border(0) + style.border(2) + node.padding[0] + node.padding[2],
            ]
        };
        drag.sizes([x, y], [node.frame.width, node.frame.height], extra)
    }

    fn hit_test_in(&self, root: NodeId, x: f32, y: f32) -> Option<NodeId> {
        self.hit_walk(root, x, y, &mut None)
            .map(|id| self.tree.originating(id))
    }

    fn report(sink: &mut Option<Vec<NodeId>>, hit: NodeId) -> Option<NodeId> {
        match sink {
            Some(list) => {
                list.push(hit);
                None
            }
            None => Some(hit),
        }
    }

    fn hit_walk(
        &self,
        root: NodeId,
        x: f32,
        y: f32,
        sink: &mut Option<Vec<NodeId>>,
    ) -> Option<NodeId> {
        let (x, y) = (device::layout_unit(x), device::layout_unit(y));
        let cached = self.hits.borrow().get(&root).cloned();
        let plan = match cached {
            Some(plan) => plan,
            None => {
                let plan = Rc::new(self.hit_plan(root)?);
                self.hits.borrow_mut().insert(root, Rc::clone(&plan));
                plan
            }
        };
        plan.tree
            .roots
            .iter()
            .rev()
            .find_map(|&root| self.hit_node(&plan, root, x, y, sink))
    }

    pub(crate) fn shared_paint_tree(&self, range: std::ops::Range<usize>) -> Rc<stack::PaintTree> {
        if self.dirty {
            return Rc::new(self.paint_tree(range));
        }
        let key = (range.start, range.end);
        if let Some(tree) = self.trees.borrow().get(&key) {
            return Rc::clone(tree);
        }
        let tree = Rc::new(self.paint_tree(range));
        self.trees.borrow_mut().insert(key, Rc::clone(&tree));
        tree
    }

    fn hit_plan(&self, root: NodeId) -> Option<HitPlan> {
        let range = self.range_of(root)?;
        let tree = self.shared_paint_tree(range.clone());
        let mut placements = vec![paint::IDENTITY_PROJECTIVE; range.len()];
        for index in range.clone() {
            let node = &self.render[index];
            let reference = tree.reference(index);
            let (sx, sy) = self.shift_of(
                reference.map(|parent| self.render[parent].id),
                node.id,
                true,
            );
            let [ox, oy] = tree.step(index);
            let [px, py] = self.pin(index, true);
            let step = match tree.local(index) {
                Some(local) => *local,
                None => self.local(index, [ox - sx + px, oy - sy + py], stack::Space::Hit),
            };
            placements[index - range.start] = match reference {
                Some(parent) => paint::project(&placements[parent - range.start], &step),
                None => step,
            };
        }
        let mut reach: Vec<Option<[f32; 4]>> = vec![None; range.len()];
        for index in range.clone().rev() {
            let node = &self.render[index];
            let placement = &placements[index - range.start];
            if !paint::is_affine(placement)
                || tree.plane(index).is_some()
                || self.members.contains_key(&node.id)
                || self.drawings.contains_key(&node.id)
            {
                continue;
            }
            let affine = paint::affine_part(placement);
            let mut area = [
                f32::INFINITY,
                f32::INFINITY,
                f32::NEG_INFINITY,
                f32::NEG_INFINITY,
            ];
            let boxes = self.hit_lines(node);
            for [left, top, right, bottom] in
                std::iter::once([0.0, 0.0, node.frame.width, node.frame.height]).chain(boxes)
            {
                for (cx, cy) in [(left, top), (right, top), (left, bottom), (right, bottom)] {
                    let (px, py) = paint::apply(&affine, cx, cy);
                    area = [
                        area[0].min(px),
                        area[1].min(py),
                        area[2].max(px),
                        area[3].max(py),
                    ];
                }
            }
            let mut is_bounded = true;
            for &child in tree.children(index) {
                let Some(inner) = reach[child - range.start] else {
                    is_bounded = false;
                    break;
                };
                area = [
                    area[0].min(inner[0]),
                    area[1].min(inner[1]),
                    area[2].max(inner[2]),
                    area[3].max(inner[3]),
                ];
            }
            reach[index - range.start] = is_bounded.then_some(area);
        }
        Some(HitPlan {
            tree,
            placements,
            reach,
        })
    }

    fn hit_node(
        &self,
        plan: &HitPlan,
        index: usize,
        x: f32,
        y: f32,
        sink: &mut Option<Vec<NodeId>>,
    ) -> Option<NodeId> {
        let HitPlan {
            tree,
            placements,
            reach,
        } = plan;
        let side = device::scale().recip();
        if reach[index - tree.start].is_some_and(|[left, top, right, bottom]| {
            x + side < left - 1.0 || x > right + 1.0 || y + side < top - 1.0 || y > bottom + 1.0
        }) {
            return None;
        }
        let node = &self.render[index];
        if tree.is_hidden(index)
            || node.id == node.node
                && self
                    .tree
                    .element(node.node)
                    .is_some_and(|element| element.attr("inert").is_some())
        {
            return None;
        }
        if tree.clip(index).is_some() {
            let mut clipper = tree.clip(index);
            while let Some(at) = clipper {
                if !self.clips_point(
                    at,
                    &placements[at - tree.start],
                    tree.layer(at).stacking,
                    x,
                    y,
                ) {
                    return None;
                }
                clipper = tree.chain(at);
            }
        }
        let style = self.style(node.style_of);
        let (lx, ly) =
            paint::unproject(&placements[index - tree.start], x, y).unwrap_or((f32::NAN, f32::NAN));
        let (width, height) = (node.frame.width, node.frame.height);
        let placement = &placements[index - tree.start];
        let probe = Self::probe(placement, x, y);
        if node.id == node.style_of
            && (self
                .html_clips
                .get(&node.id)
                .is_some_and(|html| !html.clip.list.within_box(&html.clip.levels, lx, ly))
                || self.html_masks.contains_key(&node.id)
                    && !Self::overlaps(probe, [0.0, 0.0, width, height]))
        {
            return None;
        }
        let bounds = if matches!(node.paint, layout::Paint::Text { .. }) {
            Self::text_bounds(placement, width, height)
        } else {
            [0.0, 0.0, width, height]
        };
        let cut = match node.paint {
            layout::Paint::Box => self.layout.cut(node.id),
            _ => 0,
        };
        let inside = Self::overlaps(probe, bounds)
            && style.is_none_or(|style| {
                node.id != node.style_of && cut == 0 || {
                    let radii = ffi::corner_radii(style, width, height, |corner| {
                        layout::corner_cut(cut, corner)
                    });
                    if contour::is_round(style.paint.corner_shape) {
                        Self::within_rounded(probe, [width, height], [0.0; 4], radii)
                    } else {
                        Self::overlaps(probe, [0.0, 0.0, width, height])
                            && contour::intersects(
                                [0.0, 0.0, width, height],
                                radii,
                                style.paint.corner_shape,
                                [0.0; 4],
                                probe,
                            )
                    }
                }
            });
        let member = self.members.get(&node.id);
        let clipped = node.id == node.style_of
            && node.id != HTML
            && node.id != tree::BODY
            && style.is_some_and(|style| {
                let probe = Self::clip_probe(placement, tree.layer(index).stacking, x, y);
                self.clips_node(node, style, probe)
            })
            || matches!(member, Some(Member { role: Role::Group { clips, .. }, svg, node: owner, .. })
            if !self.drawn(*svg).is_some_and(|list| {
                if *owner != node.id
                    && self.tree.element(*owner).is_some_and(|element| element.tag == "foreignObject")
                {
                    list.within_box(clips, lx, ly)
                } else {
                    list.within(clips, lx, ly)
                }
            }));
        let inside = inside
            || !clipped
                && (node.id == node.style_of || cut != 0)
                && self.hit_lines(node).any(|line| Self::overlaps(probe, line));
        if let Some(Member {
            role: Role::Run { pieces, .. },
            svg,
            frame,
            ..
        }) = member
        {
            if !inside || node.hidden {
                return None;
            }
            let list = self.drawn(*svg)?;
            return list
                .hit(
                    &run_commands(list, pieces),
                    lx + frame.x,
                    ly + frame.y,
                    |shape| self.hit_rule(shape),
                )
                .and_then(|hit| Self::report(sink, hit));
        }
        let children = if clipped { &[] } else { tree.children(index) };
        let split = children.partition_point(|&child| tree.layer(child).order < 0);
        let (below, above) = children.split_at(split);
        let search = |list: &[usize], sink: &mut Option<Vec<NodeId>>| {
            let mut end = list.len();
            while end > 0 {
                let key = tree.key(list[end - 1]);
                let begin = list[..end]
                    .iter()
                    .rposition(|&child| tree.key(child) != key)
                    .map_or(0, |at| at + 1);
                let run = &list[begin..end];
                end = begin;
                if run.len() > 1 && run.iter().any(|&child| tree.plane(child).is_some()) {
                    let depth = |child: usize| {
                        tree.plane(child).map_or(0.0, |plane| {
                            let (lx, ly) = paint::unproject(&placements[child - tree.start], x, y)
                                .unwrap_or((0.0, 0.0));
                            let (lx, ly) = (f64::from(lx), f64::from(ly));
                            let z = plane[2] * lx + plane[6] * ly + plane[14];
                            let w = plane[3] * lx + plane[7] * ly + plane[15];
                            if w > 1e-9 { z / w } else { f64::NEG_INFINITY }
                        })
                    };
                    if sink.is_some() {
                        let mut order: Vec<(f64, usize)> = run
                            .iter()
                            .rev()
                            .map(|&child| (depth(child), child))
                            .collect();
                        order.sort_by(|left, right| right.0.total_cmp(&left.0));
                        for (_, child) in order {
                            self.hit_node(plan, child, x, y, sink);
                        }
                        continue;
                    }
                    let mut best: Option<(f64, NodeId)> = None;
                    for &child in run.iter().rev() {
                        let Some(hit) = self.hit_node(plan, child, x, y, sink) else {
                            continue;
                        };
                        let depth = depth(child);
                        if best.is_none_or(|(top, _)| depth > top) {
                            best = Some((depth, hit));
                        }
                    }
                    if let Some((_, hit)) = best {
                        return Some(hit);
                    }
                    continue;
                }
                if let Some(hit) = run
                    .iter()
                    .rev()
                    .find_map(|&child| self.hit_node(plan, child, x, y, sink))
                {
                    return Some(hit);
                }
            }
            None
        };
        if let Some(hit) = search(above, sink) {
            return Some(hit);
        }
        let stacking = tree.layer(index).stacking;
        if stacking && let Some(hit) = search(below, sink) {
            return Some(hit);
        }
        if !clipped
            && !node.hidden
            && member.is_none()
            && let Some(drawing) = self.drawings.get(&node.id)
            && drawing.members.is_empty()
            && let Some(list) = self.drawn(node.id)
            && let Some(shape) = list.hit(&list.commands, lx, ly, |shape| self.hit_rule(shape))
            && let Some(hit) = Self::report(sink, shape)
        {
            return Some(hit);
        }
        let holds_block = matches!(
            node.paint,
            layout::Paint::Inline { cut } if cut & layout::BLOCK_LINE != 0
        );
        if inside
            && (!node.hidden || holds_block)
            && !matches!(
                member,
                Some(Member {
                    role: Role::Group { .. },
                    ..
                })
            )
            && style.is_some_and(|style| {
                style.visible
                    && style.pointer_events != 1
                    && !(node.node == node.style_of
                        && matches!(
                            style.display,
                            Display::TableRowGroup
                                | Display::TableHeaderGroup
                                | Display::TableFooterGroup
                                | Display::TableRow
                                | Display::TableColumn
                                | Display::TableColumnGroup
                        ))
            })
            && !self.is_blocked(self.tree.unproxied(node.style_of))
        {
            let styled = self.tree.unproxied(node.style_of);
            let slotted = node.node != node.style_of
                && self
                    .tree
                    .get(node.node)
                    .is_some_and(|text| text.slot.is_some());
            let hit = if slotted {
                self.tree.dom_parent(node.node).unwrap_or(styled)
            } else {
                styled
            };
            if let Some(hit) = Self::report(sink, hit) {
                return Some(hit);
            }
        }
        if stacking { None } else { search(below, sink) }
    }

    fn hit_rule(&self, shape: NodeId) -> Option<vector::HitRule> {
        let style = self.style(shape)?;
        if self.is_blocked(shape) {
            return None;
        }
        let tag = self.tree.element(shape).map(|element| element.tag.as_str());
        let geometry = !matches!(tag, Some("image" | "text" | "tspan" | "textPath"));
        let (visible, painted, fill, stroke, bbox) = match (style.pointer_events, geometry) {
            (0 | 2, _) => (true, true, true, true, false),
            (5, _) | (3 | 4, false) => (true, false, true, true, false),
            (3, true) => (true, false, true, false, false),
            (4, true) => (true, false, false, true, false),
            (6, _) => (false, true, true, true, false),
            (9, _) | (7 | 8, false) => (false, false, true, true, false),
            (7, true) => (false, false, true, false, false),
            (8, true) => (false, false, false, true, false),
            (10, _) => (false, false, false, false, true),
            _ => return None,
        };
        if visible && !style.visible {
            return None;
        }
        let fill = fill && (!painted || !matches!(style.svg.fill, svg::SvgPaint::None));
        let stroke = stroke && (!painted || !matches!(style.svg.stroke, svg::SvgPaint::None));
        let rule = match tag {
            Some("image") => vector::HitRule {
                fill: true,
                bbox,
                ..vector::HitRule::default()
            },
            _ if !geometry => vector::HitRule {
                fill: fill || stroke,
                bbox,
                ..vector::HitRule::default()
            },
            _ => vector::HitRule {
                fill,
                stroke,
                bbox,
                even_odd: style.svg.fill_rule == 1,
            },
        };
        (rule.fill || rule.stroke || rule.bbox).then_some(rule)
    }

    fn probe(placement: &paint::Projective, x: f32, y: f32) -> [f32; 4] {
        let side = device::scale().recip();
        let mut bounds = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
        for (cx, cy) in [(x, y), (x + side, y), (x, y + side), (x + side, y + side)] {
            let Some((lx, ly)) = paint::unproject(placement, cx, cy) else {
                return [f32::NAN; 4];
            };
            bounds = [
                bounds[0].min(lx),
                bounds[1].min(ly),
                bounds[2].max(lx),
                bounds[3].max(ly),
            ];
        }
        [
            device::floor_unit(bounds[0]),
            device::floor_unit(bounds[1]),
            -device::floor_unit(-bounds[2]),
            -device::floor_unit(-bounds[3]),
        ]
    }

    fn clip_probe(placement: &paint::Projective, stacking: bool, x: f32, y: f32) -> [f32; 4] {
        let mut probe = Self::probe(placement, x, y);
        if stacking && paint::is_affine(placement) {
            let shift = [6, 7].map(|at| device::round(placement[at]) - placement[at]);
            for (at, value) in probe.iter_mut().enumerate() {
                *value -= shift[at % 2];
            }
        }
        probe
    }

    fn text_bounds(placement: &paint::Projective, width: f32, height: f32) -> [f32; 4] {
        if placement[..6] != [1.0, 0.0, 0.0, 0.0, 1.0, 0.0] || placement[8] != 1.0 {
            return [0.0, 0.0, width, height];
        }
        let [x, y] = [placement[6], placement[7]];
        [
            (device::round(x) - x).max(0.0),
            (device::round(y) - y).max(0.0),
            (device::round(x + width) - x).min(width),
            device::round(y + height) - y,
        ]
    }

    fn overlaps(probe: [f32; 4], rect: [f32; 4]) -> bool {
        let unit = |value: f32| (value * device::units()).round();
        let [x0, y0, x1, y1] = probe.map(unit);
        let [left, top, right, bottom] = rect.map(unit);
        left < right && top < bottom && x0 < right && x1 > left && y0 < bottom && y1 > top
    }

    fn within_rounded(probe: [f32; 4], size: [f32; 2], edges: [f32; 4], radii: [f32; 8]) -> bool {
        let (left, top) = (edges[3], edges[0]);
        let (right, bottom) = (size[0] - edges[1], size[1] - edges[2]);
        if !Self::overlaps(probe, [left, top, right, bottom]) {
            return false;
        }
        let corners = [
            (left, top, radii[0], radii[1], 1.0, 1.0),
            (right, top, radii[2], radii[3], -1.0, 1.0),
            (right, bottom, radii[4], radii[5], -1.0, -1.0),
            (left, bottom, radii[6], radii[7], 1.0, -1.0),
        ];
        corners.iter().all(|&(cx, cy, rx, ry, sx, sy)| {
            if rx <= 0.0 || ry <= 0.0 {
                return true;
            }
            let (ox, oy) = (cx + sx * rx, cy + sy * ry);
            let lx = ox.clamp(probe[0], probe[2]);
            let ly = oy.clamp(probe[1], probe[3]);
            let (dx, dy) = ((lx - ox) * sx, (ly - oy) * sy);
            if dx >= 0.0 || dy >= 0.0 {
                return true;
            }
            (dx / rx).powi(2) + (dy / ry).powi(2) <= 1.0
        })
    }

    pub(crate) fn overflow_clip(
        &self,
        node: &RenderNode,
        style: &ComputedStyle,
    ) -> Option<([f32; 4], [f32; 8])> {
        let axes = container::clip_axes(style);
        if axes == [false, false] {
            return None;
        }
        let scroller = [style.overflow_x, style.overflow_y]
            .iter()
            .any(|overflow| matches!(overflow, Overflow::Hidden | Overflow::Scroll));
        let applies = !scroller
            && (container::used_contain(style, false) & container::CONTAIN_PAINT != 0
                || style.overflow_x == Overflow::Clip && style.overflow_y == Overflow::Clip);
        let content = style.overflow_y != Overflow::Visible && self.clips_content(node.id);
        let (reference, margin) = if applies {
            style.paint.clip_margin
        } else {
            (u8::from(content), 0.0)
        };
        let edges: [f32; 4] = std::array::from_fn(|side| match reference {
            2 => 0.0,
            1 => style.border(side) + node.padding[side],
            _ => style.border(side),
        });
        let mut inset = edges.map(|edge| edge - margin);
        if axes != [true, true] {
            let open = if axes[0] { [0, 2] } else { [1, 3] };
            for side in open {
                inset[side] = -container::UNCLIPPED;
            }
            return Some((inset, [0.0; 8]));
        }
        let outer = ffi::corner_radii(style, node.frame.width, node.frame.height, |_| false);
        let sides = [3, 0, 1, 0, 1, 2, 3, 2];
        let mut radii: [f32; 8] = std::array::from_fn(|k| (outer[k] - edges[sides[k]]).max(0.0));
        let edge = [
            node.frame.width - edges[1] - edges[3],
            node.frame.height - edges[0] - edges[2],
        ];
        for corner in 0..4 {
            let pair = [radii[corner * 2], radii[corner * 2 + 1]];
            if pair.contains(&0.0) {
                continue;
            }
            let coverage = 2.0 * (pair[0] / edge[0]).min(pair[1] / edge[1]);
            for radius in &mut radii[corner * 2..corner * 2 + 2] {
                *radius = if margin < 0.0 {
                    (*radius + margin).max(0.0)
                } else if *radius > margin || coverage > 1.0 {
                    *radius + margin
                } else {
                    let ratio = *radius / margin;
                    *radius + margin * (1.0 - (1.0 - ratio).powi(3) * (1.0 - coverage.powi(3)))
                };
            }
        }
        Some((inset, radii))
    }

    fn clips_point(
        &self,
        index: usize,
        placement: &paint::Projective,
        stacking: bool,
        x: f32,
        y: f32,
    ) -> bool {
        let node = &self.render[index];
        let Some(style) = self.style(node.style_of) else {
            return true;
        };
        let probe = Self::clip_probe(placement, stacking, x, y);
        !self.clips_node(node, style, probe)
    }

    fn clips_node(&self, node: &RenderNode, style: &ComputedStyle, probe: [f32; 4]) -> bool {
        let (width, height) = (node.frame.width, node.frame.height);
        let clipped = style.clip_rect().is_some_and(|[top, right, bottom, left]| {
            !Self::overlaps(
                probe,
                [
                    left.unwrap_or(0.0),
                    top.unwrap_or(0.0),
                    right.unwrap_or(width),
                    bottom.unwrap_or(height),
                ],
            )
        });
        clipped
            || self
                .overflow_clip(node, style)
                .is_some_and(|(inset, radii)| {
                    if contour::is_round(style.paint.corner_shape)
                        || radii.iter().all(|&radius| radius <= 0.0)
                    {
                        !Self::within_rounded(probe, [width, height], inset, radii)
                    } else {
                        !contour::intersects(
                            [0.0, 0.0, width, height],
                            ffi::corner_radii(style, width, height, |_| false),
                            style.paint.corner_shape,
                            inset,
                            probe,
                        )
                    }
                })
    }

    pub(crate) fn clips_content(&self, id: NodeId) -> bool {
        if self.frame_overflow(id).is_some() {
            return true;
        }
        self.drawings.contains_key(&id)
            && self
                .tree
                .element(id)
                .is_some_and(|element| element.svg && element.tag == "svg")
    }

    pub fn top_layer_len(&self) -> usize {
        self.layout.top_layer.len()
    }

    pub fn top_layer_rank(&self, id: NodeId) -> Option<usize> {
        self.layout.top_layer.iter().position(|&open| open == id)
    }

    fn top_modal(&self) -> Option<NodeId> {
        self.layout.top_layer.iter().rev().copied().find(|&open| {
            self.tree
                .element(open)
                .is_some_and(|element| element.state.has(tree::State::MODAL))
        })
    }

    pub fn is_blocked(&self, id: NodeId) -> bool {
        let Some(modal) = self.top_modal() else {
            return false;
        };
        let start = self.tree.originating(id);
        !std::iter::successors(Some(start), |&current| self.tree.flat_parent(current))
            .any(|current| current == modal)
    }

    pub fn holds_modal(&self, id: NodeId) -> bool {
        self.top_modal().is_some_and(|modal| {
            std::iter::successors(Some(modal), |&current| self.tree.flat_parent(current))
                .any(|current| current == id)
        })
    }

    fn timing_request(&mut self, op: &serde_json::Value) -> serde_json::Value {
        let number = |key: &str| op.get(key).and_then(serde_json::Value::as_f64);
        if let Some(enabled) = op.get("enable").and_then(serde_json::Value::as_bool) {
            self.timing.enabled = enabled;
            self.timing.lcp = enabled;
        }
        if let Some(node) = number("image") {
            let url = op
                .get("url")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .to_string();
            let natural = [
                number("width").unwrap_or(0.0) as f32,
                number("height").unwrap_or(0.0) as f32,
            ];
            self.timing.watch_image(node as NodeId, url, natural);
            if let Some(time) = number("time") {
                self.timing.settle(time);
            }
            self.dirty = true;
        }
        if let Some(lcp) = op.get("lcp").and_then(serde_json::Value::as_bool) {
            self.timing.lcp = lcp;
        }
        if let Some(since) = op.get("since") {
            self.timing.since = since.as_f64().map(|since| since as NodeId);
        }
        serde_json::Value::Array(self.timing.take())
    }

    pub fn task_timed(&mut self, start: f64, end: f64, rendering: bool) {
        let offset = self.animation.clock_offset();
        let has_render = rendering || self.dirty || self.animation.animating();
        self.timing.task(start + offset, end + offset, has_render);
    }

    pub fn background_painted(&mut self, id: NodeId, url: String, natural: [f32; 2], time: f64) {
        let offset = self.animation.clock_offset();
        self.timing
            .watch_background(id, url, natural, time + offset);
    }

    pub fn frame_timed(&mut self, start: f64, end: f64) -> bool {
        let offset = self.animation.clock_offset();
        self.frame_update();
        self.observe_timing();
        self.timing.task(start + offset, end + offset, true);
        self.timing.stamp_shifts(end + offset);
        self.timing.frame(start + offset, end + offset);
        self.timing.pending()
    }

    fn timing_places(&self) -> Vec<timing::Placed> {
        let mut layout: Vec<[f32; 2]> = Vec::with_capacity(self.render.len());
        let mut maps: Vec<paint::Projective> = Vec::with_capacity(self.render.len());
        let mut blocks: Vec<Option<(NodeId, usize)>> = Vec::with_capacity(self.render.len());
        let mut clear: Vec<bool> = Vec::with_capacity(self.render.len());
        let mut clips: Vec<timing::Rect> = Vec::with_capacity(self.render.len());
        let mut parents: Vec<Option<usize>> = Vec::with_capacity(self.render.len());
        let mut spaces: Vec<Option<NodeId>> = Vec::with_capacity(self.render.len());
        let mut scrollers: Vec<NodeId> = Vec::with_capacity(self.render.len());
        let mut contents: Vec<Option<(timing::Rect, [bool; 2])>> =
            Vec::with_capacity(self.render.len());
        let mut out: Vec<timing::Placed> = Vec::with_capacity(self.render.len());
        for (index, node) in self.render.iter().enumerate() {
            let parent = self.parent_index(index);
            let (base, outer, block, faded, clip) = parent.map_or(
                (
                    [0.0; 2],
                    paint::IDENTITY_PROJECTIVE,
                    None,
                    false,
                    timing::UNCLIPPED,
                ),
                |parent| {
                    (
                        layout[parent],
                        maps[parent],
                        blocks[parent],
                        clear[parent],
                        clips[parent],
                    )
                },
            );
            let is_text = matches!(node.paint, layout::Paint::Text { .. });
            let is_inline = matches!(node.paint, layout::Paint::Inline { .. });
            let faded = faded
                || (!is_text
                    && self
                        .style(node.node)
                        .is_some_and(|style| style.opacity <= 0.0));
            let (sx, sy) = self.shift_of(node.parent, node.id, true);
            let clip = [clip[0] + sx, clip[1] + sy, clip[2], clip[3]];
            let here = [base[0] + node.frame.x, base[1] + node.frame.y];
            let map = paint::project(&outer, &self.step(index, true));
            clear.push(faded);
            layout.push(here);
            maps.push(map);
            blocks.push(if is_text || is_inline {
                block
            } else {
                Some((node.node, index))
            });
            let content = self
                .style(node.node)
                .filter(|_| !is_text && !is_inline)
                .map(|style| {
                    let propagated = node.node == HTML
                        || node.node == tree::BODY
                            && (style.overflow_x, style.overflow_y) == self.viewport_overflow();
                    let clips = |overflow: taffy::Overflow| {
                        overflow != taffy::Overflow::Visible && !propagated
                    };
                    let paint =
                        container::used_contain(style, false) & container::CONTAIN_PAINT != 0;
                    let [top, right, bottom, left] = self
                        .used_border(node.node)
                        .map_or([0.0; 4], |(width, _)| *width);
                    (
                        [
                            here[0] + left,
                            here[1] + top,
                            node.frame.width - left - right,
                            node.frame.height - top - bottom,
                        ],
                        [
                            paint || clips(style.overflow_x),
                            paint || clips(style.overflow_y),
                        ],
                    )
                });
            clips.push(content.map_or(clip, |(inner, axes)| timing::clip_axes(clip, inner, axes)));
            contents.push(content);
            parents.push(parent);
            let space = if self
                .style(node.node)
                .is_some_and(|style| style.position == style::Position::Fixed)
            {
                Some(node.node)
            } else {
                parent.and_then(|parent| spaces[parent])
            };
            spaces.push(space);
            let scroller = parent.map_or(HTML, |parent| {
                let owner = self.render[parent].node;
                if self.is_scroll_container(owner) {
                    owner
                } else {
                    scrollers[parent]
                }
            });
            scrollers.push(scroller);
            let style = self.style(node.style_of);
            out.push(timing::Placed {
                node: node.node,
                kind: if is_text {
                    timing::Kind::Text
                } else {
                    timing::Kind::Box
                },
                layout: [here[0], here[1], node.frame.width, node.frame.height],
                overflow: [here[0], here[1], node.frame.width, node.frame.height],
                map,
                clip,
                rtl: style.is_some_and(|style| style.rtl),
                owner: self.tree.originating(node.node),
                space,
                scroller,
                tracked: !node.hidden && !is_inline && style.is_none_or(|style| style.visible),
                transparent: faded,
                aggregator: if is_text {
                    block.map(|(block, _)| block)
                } else {
                    None
                },
            });
        }
        let mut has_children = vec![false; out.len()];
        for parent in parents.iter().flatten() {
            has_children[*parent] = true;
        }
        for (index, item) in out.iter_mut().enumerate() {
            if item.kind == timing::Kind::Text || has_children[index] {
                continue;
            }
            let replaced = self.tree.element(item.node).is_some_and(|element| {
                matches!(
                    element.tag.as_ref(),
                    "img"
                        | "video"
                        | "canvas"
                        | "iframe"
                        | "svg"
                        | "input"
                        | "textarea"
                        | "select"
                        | "button"
                        | "object"
                        | "embed"
                )
            });
            let painted = self.style(item.node).is_some_and(|style| {
                style.generated.image().is_some()
                    || style.background_color.resolve(style.color).a > 0.0
                    || style
                        .paint
                        .images
                        .iter()
                        .any(|image| !matches!(image, paint::Image::None))
            }) || self
                .used_border(item.node)
                .is_some_and(|(width, _)| width.iter().any(|side| *side > 0.0));
            item.tracked &= replaced || painted;
        }
        for index in (0..out.len()).rev() {
            let Some(parent) = parents[index] else {
                continue;
            };
            if self.render[index].hidden {
                continue;
            }
            let overflow = match contents[parent] {
                Some((_, [true, true])) => continue,
                Some((inner, axes)) => timing::clip_axes(timing::UNCLIPPED, inner, axes),
                None => timing::UNCLIPPED,
            };
            let child = timing::intersect(out[index].overflow, overflow);
            if !timing::is_empty(child) {
                out[parent].overflow = timing::bounds(out[parent].overflow, child);
            }
        }
        for (index, block) in blocks.iter().enumerate() {
            let (Some((_, block)), timing::Kind::Text) = (block, out[index].kind) else {
                continue;
            };
            let [left, _, width, _] = out[*block].overflow;
            let [x, y, w, h] = out[index].layout;
            out[index].overflow = if out[index].rtl {
                [left, y, x + w - left, h]
            } else {
                [x, y, left + width - x, h]
            };
        }
        out
    }

    pub fn absolute_frame(&mut self, id: NodeId) -> Option<Frame> {
        self.update();
        self.frame_now(id)
    }

    pub(crate) fn frame_now(&self, id: NodeId) -> Option<Frame> {
        let fragments = self.fragments(id);
        let Some(first) = fragments.first() else {
            let shape = self.svg_child_frame(id)?;
            let root = self.tree.svg_root(id)?;
            let origin = self.layout_frame(root)?;
            let page = self.frame_now(root)?;
            return Some(Frame {
                x: page.x + shape.x - origin.x,
                y: page.y + shape.y - origin.y,
                ..shape
            });
        };
        let class = first.paint.class();
        let start = self.render_index[&id];
        (start..start + fragments.len())
            .filter(|&index| self.render[index].paint.class() == class)
            .filter_map(|index| self.client(id, index))
            .reduce(|(a, exact), (b, also)| (Frame::bounding(a, b), exact && also))
            .map(|(frame, exact)| if exact { client_frame(frame) } else { frame })
    }

    fn client(&self, id: NodeId, index: usize) -> Option<(Frame, bool)> {
        let (frame, exact) = self.absolute_exact(index, true)?;
        let column = self
            .styles
            .get(id)
            .and_then(Option::as_ref)
            .is_some_and(|style| {
                matches!(
                    style.display,
                    style::Display::TableColumn | style::Display::TableColumnGroup
                )
            });
        Some((
            if column && frame.width == 0.0 {
                Frame {
                    height: 0.0,
                    ..frame
                }
            } else {
                frame
            },
            exact,
        ))
    }

    fn is_inline_box(&self, id: NodeId) -> bool {
        self.style(id)
            .is_some_and(|style| style.display == Display::Inline && !self.is_atomic_inline(id))
    }

    pub fn client_box(&mut self, id: NodeId) -> Option<[f32; 2]> {
        self.update();
        if self.is_inline_box(id) {
            return None;
        }
        Some(self.client_size(self.fragments(id).first()?))
    }

    pub fn scroll_size(&mut self, id: NodeId) -> Option<[f32; 4]> {
        self.update();
        if self.is_inline_box(id) {
            return None;
        }
        self.fragments(id).first().map(|node| {
            let [width, height] = node.content;
            let [x, y] = node.origin;
            [width, height, x, y]
        })
    }

    pub(crate) fn exact_offsets(&self) -> Vec<Exact> {
        let mut out: Vec<Exact> = Vec::with_capacity(self.render.len());
        for index in 0..self.render.len() {
            let inherited = self.parent_index(index).map_or(
                Exact {
                    above: [0.0, 0.0],
                    top: None,
                },
                |parent| out[parent],
            );
            out.push(self.exact_step(index, inherited));
        }
        out
    }

    fn exact_step(&self, index: usize, inherited: Exact) -> Exact {
        if inherited.top.is_some() {
            return inherited;
        }
        let node = &self.render[index];
        if self.local_transform(node).is_some() {
            return Exact {
                above: inherited.above,
                top: Some(index),
            };
        }
        Exact {
            above: [
                inherited.above[0] + f64::from(node.frame.x),
                inherited.above[1] + f64::from(node.frame.y),
            ],
            top: None,
        }
    }

    fn exact_at(&self, index: usize) -> Exact {
        let mut chain = vec![index];
        while let Some(parent) = self.parent_index(chain[chain.len() - 1]) {
            chain.push(parent);
        }
        let mut exact = Exact {
            above: [0.0, 0.0],
            top: None,
        };
        for &link in chain.iter().rev() {
            exact = self.exact_step(link, exact);
        }
        exact
    }

    pub(crate) fn exact_frame(
        &self,
        id: NodeId,
        cache: Option<&[Exact]>,
    ) -> Option<([f64; 4], bool)> {
        let fragments = self.fragments(id);
        let class = fragments.first()?.paint.class();
        let start = self.render_index[&id];
        let mut out: Option<[f64; 4]> = None;
        let mut rigid = true;
        for index in (start..start + fragments.len())
            .filter(|&index| self.render[index].paint.class() == class)
        {
            let exact = cache.map_or_else(|| self.exact_at(index), |cache| cache[index]);
            let frame = self.render[index].frame;
            let [x, y] = exact.above;
            let rect = match exact.top {
                None => [
                    x,
                    y,
                    x + f64::from(frame.width),
                    y + f64::from(frame.height),
                ],
                Some(top) => {
                    rigid = false;
                    let mut chain = vec![index];
                    while chain[chain.len() - 1] != top {
                        let Some(parent) = self.parent_index(chain[chain.len() - 1]) else {
                            break;
                        };
                        chain.push(parent);
                    }
                    let mut matrix = paint::IDENTITY_PROJECTIVE;
                    for &link in chain.iter().rev() {
                        matrix = paint::project(&matrix, &self.step(link, false));
                    }
                    let [left, upper, width, height] =
                        paint::extent(&matrix, frame.width, frame.height);
                    let [left, upper] = [x + f64::from(left), y + f64::from(upper)];
                    [
                        left,
                        upper,
                        left + f64::from(width),
                        upper + f64::from(height),
                    ]
                }
            };
            out = Some(out.map_or(rect, |other| {
                [
                    other[0].min(rect[0]),
                    other[1].min(rect[1]),
                    other[2].max(rect[2]),
                    other[3].max(rect[3]),
                ]
            }));
        }
        out.map(|rect| (rect, rigid))
    }

    pub fn layout_frame(&self, id: NodeId) -> Option<Frame> {
        let fragments = self.fragments(id);
        let class = fragments.first()?.paint.class();
        let start = self.render_index[&id];
        (start..start + fragments.len())
            .filter(|&index| self.render[index].paint.class() == class)
            .map(|index| {
                let frame = &self.render[index].frame;
                let placement = self.placement_at(index);
                let [x, y, width, height] = paint::extent(&placement, frame.width, frame.height);
                Frame {
                    x,
                    y,
                    width,
                    height,
                }
            })
            .reduce(Frame::union)
    }

    pub fn svg_child_frame(&self, id: NodeId) -> Option<Frame> {
        self.tree
            .element(id)
            .filter(|element| element.svg && element.tag != "svg")?;
        let root = self.tree.svg_root(id)?;
        let origin = self.layout_frame(root)?;
        let list = self.drawn(root)?;
        let mut boxes: Vec<([f32; 4], paint::Affine)> = Vec::new();
        for command in &list.commands {
            let (node, bounds, transform) = match command {
                vector::Command::Fill { node, shape, .. }
                | vector::Command::Stroke { node, shape, .. }
                | vector::Command::Shape { node, shape, .. } => {
                    (node, list.bounds(shape), &shape.transform)
                }
                vector::Command::Picture {
                    node,
                    rect,
                    transform,
                    ..
                } => (node, Some(*rect), transform),
                vector::Command::Text {
                    node,
                    run,
                    transform,
                    ..
                } => (node, Some(list.runs[*run].cells()), transform),
                _ => continue,
            };
            let mut current = Some(*node);
            while let Some(ancestor) =
                current.filter(|&ancestor| ancestor != id && ancestor != root)
            {
                current = self.tree.get(ancestor).and_then(|node| node.parent);
            }
            if current != Some(id) {
                continue;
            }
            let Some(rect) = bounds else {
                continue;
            };
            match boxes.last_mut() {
                Some((last, shared))
                    if matches!(command, vector::Command::Text { .. })
                        && shared
                            .iter()
                            .zip(transform)
                            .all(|(a, b)| (a - b).abs() <= 1e-3) =>
                {
                    let left = last[0].min(rect[0]);
                    let top = last[1].min(rect[1]);
                    *last = [
                        left,
                        top,
                        (last[0] + last[2]).max(rect[0] + rect[2]) - left,
                        (last[1] + last[3]).max(rect[1] + rect[3]) - top,
                    ];
                }
                _ => boxes.push((rect, *transform)),
            }
        }
        let mut found: Option<Frame> = None;
        for ([x, y, width, height], transform) in boxes {
            let corners = [
                (x, y),
                (x + width, y),
                (x, y + height),
                (x + width, y + height),
            ]
            .map(|(x, y)| paint::apply(&transform, x, y));
            let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
            for (x, y) in corners {
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x);
                y1 = y1.max(y);
            }
            let frame = Frame {
                x: origin.x + x0,
                y: origin.y + y0,
                width: x1 - x0,
                height: y1 - y0,
            };
            found = Some(found.map_or(frame, |previous| previous.union(frame)));
        }
        found
    }

    pub fn accessibility(&mut self) -> &a11y::Accessibility {
        self.update();
        let mut accessibility = std::mem::take(&mut self.a11y);
        accessibility.refresh(self);
        self.a11y = accessibility;
        &self.a11y
    }

    pub fn rebuild_accessibility(&mut self) {
        self.a11y.invalidate();
    }

    pub fn accessibility_changes(&mut self) -> a11y::Diff {
        self.accessibility();
        self.a11y.take_changes()
    }

    pub fn take_stats(&mut self) -> layout::Stats {
        let mut stats = self.layout.take_stats();
        stats.accessible += std::mem::take(&mut self.a11y.placed);
        stats.painted += self.trees_built.take();
        stats
    }

    pub fn focus_order(&mut self) -> Vec<NodeId> {
        self.update();
        a11y::Accessibility::focus_order(self)
    }

    pub(crate) fn edge_frames(&self, id: NodeId) -> Option<(Frame, Frame)> {
        let start = *self.render_index.get(&id)?;
        let count = self.fragments(id).len();
        Some((
            self.absolute(start, false)?,
            self.absolute(start + count.checked_sub(1)?, false)?,
        ))
    }

    pub fn absolute_fragments(&mut self, id: NodeId) -> Vec<Frame> {
        self.update();
        let mut out = match self.letter_split(id) {
            Some((letter, _)) => self.placed_fragments(letter),
            None => Vec::new(),
        };
        out.extend(self.placed_fragments(id));
        out
    }

    fn placed_fragments(&self, id: NodeId) -> Vec<Frame> {
        if self
            .tree
            .get(id)
            .is_some_and(|node| matches!(node.kind, Kind::Text(_)))
            && std::iter::successors(self.tree.node(id).parent, |&id| self.tree.node(id).parent)
                .take(3)
                .any(|id| {
                    self.tree
                        .element(id)
                        .is_some_and(|element| element.tag == "select" && !element.svg)
                })
        {
            return Vec::new();
        }
        let fragments = self.fragments(id);
        let Some(class) = fragments.first().map(|fragment| fragment.paint.class()) else {
            return Vec::new();
        };
        let start = self.render_index[&id];
        (start..start + fragments.len())
            .filter(|&index| self.render[index].paint.class() == class)
            .filter_map(|index| self.client(id, index))
            .map(|(frame, exact)| if exact { client_quad(frame) } else { frame })
            .collect()
    }

    fn matrix(&self, mut index: usize, scrolled: bool) -> Option<paint::Projective> {
        let mut matrix = self.step(index, scrolled);
        while let Some(parent) = self.render[index].parent {
            index = *self.render_index.get(&parent)?;
            matrix = paint::project(&self.step(index, scrolled), &matrix);
        }
        Some(matrix)
    }

    pub(crate) fn absolute_at(&self, index: usize) -> Option<Frame> {
        self.absolute(index, false)
    }

    pub(crate) fn font_metrics(&self, style: &ComputedStyle) -> text::Measured {
        self.measurer.measure("", style)
    }

    fn absolute(&self, index: usize, scrolled: bool) -> Option<Frame> {
        let (frame, exact) = self.absolute_exact(index, scrolled)?;
        Some(if exact { client_frame(frame) } else { frame })
    }

    fn absolute_exact(&self, index: usize, scrolled: bool) -> Option<(Frame, bool)> {
        let frame = &self.render[index].frame;
        let matrix = self.matrix(index, scrolled)?;
        let [x, y, width, height] = paint::extent(&matrix, frame.width, frame.height);
        Some((
            Frame {
                x,
                y,
                width,
                height,
            },
            paint::is_translation(&matrix),
        ))
    }

    pub fn media_matches(&self, query: &str, scope: NodeId) -> bool {
        if scope == op::NONE {
            style::media_matches(query, &self.env)
        } else {
            let env = self.frame_envs.get(&scope).copied().unwrap_or(Env {
                width: 300.0,
                height: 150.0,
                ..self.env
            });
            style::media_matches(query, &env)
        }
    }
}

fn client_frame(frame: Frame) -> Frame {
    Frame {
        x: device::client(frame.x),
        y: device::client(frame.y),
        width: device::client(frame.width),
        height: device::client(frame.height),
    }
}

fn client_quad(frame: Frame) -> Frame {
    let x = device::client(frame.x);
    let y = device::client(frame.y);
    Frame {
        x,
        y,
        width: device::client(frame.x + frame.width) - x,
        height: device::client(frame.y + frame.height) - y,
    }
}

pub fn auto_direction(tree: &Tree, id: NodeId) -> Option<bool> {
    let element = tree.element(id)?;
    let auto = match element.attr("dir").map(str::to_ascii_lowercase).as_deref() {
        Some("auto") => true,
        Some("ltr" | "rtl") => false,
        _ => element.tag == "bdi",
    };
    auto.then(|| first_strong(tree, id).unwrap_or(false))
}

fn first_strong(tree: &Tree, id: NodeId) -> Option<bool> {
    for child in tree.children(id) {
        match &tree.node(child).kind {
            Kind::Text(text) => {
                for ch in text.chars() {
                    match unicode_bidi::bidi_class(ch) {
                        unicode_bidi::BidiClass::L => return Some(false),
                        unicode_bidi::BidiClass::R | unicode_bidi::BidiClass::AL => {
                            return Some(true);
                        }
                        _ => {}
                    }
                }
            }
            Kind::Element(element) => {
                let skipped = matches!(
                    element.tag.as_str(),
                    "bdi" | "script" | "style" | "textarea"
                ) || element.attr("dir").is_some_and(|dir| {
                    ["ltr", "rtl", "auto"]
                        .iter()
                        .any(|valid| dir.eq_ignore_ascii_case(valid))
                });
                if !skipped && let Some(rtl) = first_strong(tree, child) {
                    return Some(rtl);
                }
            }
            Kind::Comment | Kind::Fragment => {}
        }
    }
    None
}

fn custom_highlights(
    styler: &Styler,
    lookup: &container::Lookup,
    id: NodeId,
    style: &ComputedStyle,
    initial: &ComputedStyle,
    env: &Env,
) -> Option<Rc<[style::CustomHighlight]>> {
    let mut merged: Vec<style::CustomHighlight> = style
        .custom_highlights
        .as_deref()
        .unwrap_or_default()
        .to_vec();
    for &name in styler.custom_highlight_names() {
        let Some([color, background]) = styler.highlight(
            lookup,
            id,
            style,
            initial,
            env,
            select::PseudoElement::Highlight(name),
        ) else {
            continue;
        };
        match merged.iter_mut().find(|(known, _)| *known == name) {
            Some((_, colors)) => {
                *colors = [color.or(colors[0]), background.or(colors[1])];
            }
            None => merged.push((name, [color, background])),
        }
    }
    (!merged.is_empty()).then(|| merged.into())
}
