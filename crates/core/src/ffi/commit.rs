use std::sync::Arc;

use rustc_hash::FxHashMap as HashMap;

use super::{
    Frames, PaintBuffers, SN_EFFECT_TEXT, SnBorderImage, SnBytes, SnChanges, SnClip, SnColor,
    SnCore, SnFloats, SnIds, SnMask, SnNode, SnPaint, SnStop, SnStr, SnSvg, SnSvgCommand,
    SnSvgPath, SnTextPaint, SnTrack, SnTracks, TextBuffers, export_svg, padded, paint_of, shifted,
    svg_path, text_paint_of,
};
use crate::Core;
use crate::hits::Scene;
use crate::style::Profile;
use crate::tree::HTML;
use crate::values::Rgba;
use crate::vector::{Command, DisplayList, GroupFilter, MaskImage, span};
use crate::webkit_selection::Overlay;

#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub enum Reader {
    #[default]
    Off,
    Full,
    On,
}

struct PaintPart {
    _buffers: PaintBuffers,
    _urls: Vec<Box<str>>,
    filters: Vec<GroupFilter>,
    paint: SnPaint,
}

struct TextPart {
    _buffers: TextBuffers,
    paint: SnTextPaint,
}

struct SvgPart {
    _list: Box<DisplayList>,
    _commands: Vec<Command>,
    _commands_out: Vec<SnSvgCommand>,
    _clips: Vec<SnSvgPath>,
    _stops: Vec<SnStop>,
    svg: SnSvg,
}

struct ClipPart {
    _list: Box<DisplayList>,
    paths: Vec<SnSvgPath>,
    levels: Vec<usize>,
}

pub struct SnSnap(crate::snap::Data);

#[derive(PartialEq)]
pub struct SnPin {
    pin: crate::pin::Pin,
    base: [f32; 2],
}

#[derive(Default)]
pub struct Committed {
    nodes: HashMap<u32, Arc<SnNodeData>>,
    snaps: HashMap<u32, Arc<SnSnap>>,
    pins: HashMap<u32, Arc<SnPin>>,
    wants_hits: bool,
    scene: Option<Arc<Scene>>,
    requests: Vec<(u32, [f32; 2])>,
    reader: Reader,
    selection: Overlay,
}

pub struct SnNodeData {
    keys: [u64; 5],
    _strings: Vec<Box<str>>,
    attributes: Vec<(String, String)>,
    paint: Option<Arc<PaintPart>>,
    text: Option<Arc<TextPart>>,
    svg: Option<Arc<SvgPart>>,
    clip: Option<Arc<ClipPart>>,
    mask: Option<Arc<MaskImage>>,
    pieces: Arc<[f32]>,
}

pub struct SnSvgImage(SvgPart);

pub struct SnCommit {
    nodes: Vec<SnNode>,
    data: Vec<Arc<SnNodeData>>,
    removed: Vec<u32>,
    stale: Vec<u32>,
    wanted_images: String,
    _tracks: Vec<crate::compositor::Track>,
    sn_tracks: Vec<SnTrack>,
    a11y: Vec<u8>,
    a11y_full: bool,
    snaps: Vec<(u32, Option<Arc<SnSnap>>)>,
    pins: Vec<(u32, Option<Arc<SnPin>>)>,
    hits: Option<Arc<Scene>>,
    scrolls: Vec<(u32, [f32; 2])>,
    body: u32,
    viewport_fit: u8,
    keyboard_mode: u8,
    theme_color: SnColor,
    selection: Option<Overlay>,
}

unsafe impl Send for PaintPart {}
unsafe impl Sync for PaintPart {}
unsafe impl Send for TextPart {}
unsafe impl Sync for TextPart {}
unsafe impl Send for SvgPart {}
unsafe impl Sync for SvgPart {}
unsafe impl Send for ClipPart {}
unsafe impl Sync for ClipPart {}
unsafe impl Send for SnNodeData {}
unsafe impl Sync for SnNodeData {}
unsafe impl Send for SnCommit {}
unsafe impl Send for SnSvgImage {}
unsafe impl Send for SnSnap {}
unsafe impl Sync for SnSnap {}
unsafe impl Send for SnPin {}
unsafe impl Sync for SnPin {}

impl SnCommit {
    pub fn changed(&self) -> usize {
        self.nodes.len() + self.removed.len()
    }

    pub fn wanted_images(&self) -> impl Iterator<Item = &str> {
        self.wanted_images.split('\n').filter(|url| !url.is_empty())
    }
}

static EMPTY: std::sync::LazyLock<SnNodeData> = std::sync::LazyLock::new(|| SnNodeData {
    keys: [0; 5],
    _strings: Vec::new(),
    attributes: Vec::new(),
    paint: None,
    text: None,
    svg: None,
    clip: None,
    mask: None,
    pieces: Arc::from([]),
});

/// # Safety
/// `core` must be live. Returns the data last committed for `id`, borrowed from `core` until the
/// next commit, or null when `id` has never been committed. The `sn_node_data_*` readers answer
/// a null pointer as a node without data.
pub unsafe fn committed_data(core: *mut SnCore, id: u32) -> *const SnNodeData {
    let core = unsafe { &*core };
    core.committed
        .nodes
        .get(&id)
        .map_or(std::ptr::null(), Arc::as_ptr)
}

fn keep(strings: &mut Vec<Box<str>>, text: SnStr) -> SnStr {
    if text.ptr.is_null() {
        return SnStr::EMPTY;
    }
    let owned: Box<str> = unsafe { text.to_string() }.into_boxed_str();
    let kept = SnStr::of(&owned);
    strings.push(owned);
    kept
}

fn paint_part(core: &mut Core, frames: &Frames, id: u32) -> PaintPart {
    let mut buffers = PaintBuffers::default();
    let shift = frames.subpixels.get(&id).copied().unwrap_or_default();
    let mut paint = paint_of(core, &mut buffers, id, shift, frames.size(id));
    let mut urls = Vec::new();
    for layer in &mut buffers.layers {
        layer.url = keep(&mut urls, layer.url);
    }
    paint.border_image.layer.url = keep(&mut urls, paint.border_image.layer.url);
    let filters = core
        .filter_steps(id)
        .map_or_else(Vec::new, |(steps, _)| steps.into_iter().cloned().collect());
    PaintPart {
        _buffers: buffers,
        _urls: urls,
        filters,
        paint,
    }
}

fn text_part(core: &mut Core, id: u32) -> TextPart {
    let mut buffers = TextBuffers::default();
    let paint = text_paint_of(core, &mut buffers, id);
    TextPart {
        _buffers: buffers,
        paint,
    }
}

fn svg_part(core: &mut Core, id: u32) -> SvgPart {
    core.frame_update();
    let key = core.svg_key(id);
    let (list, commands, origin) = match core.run_drawing(id) {
        Some((list, commands, origin)) => (Some(Box::new(list.clone())), commands, origin),
        None => {
            let list = core.drawing(id).map(|list| Box::new(list.clone()));
            let commands = list
                .as_ref()
                .map_or_else(Vec::new, |list| list.commands.clone());
            (list, commands, [0.0, 0.0])
        }
    };
    exported(list, commands, origin, key)
}

fn exported(
    list: Option<Box<DisplayList>>,
    commands: Vec<Command>,
    origin: [f32; 2],
    key: u64,
) -> SvgPart {
    let mut out = Vec::new();
    let mut clips = Vec::new();
    let mut stops = Vec::new();
    let svg = export_svg(
        list.as_deref(),
        &commands,
        origin,
        key,
        &mut out,
        &mut clips,
        &mut stops,
    );
    SvgPart {
        _list: list.unwrap_or_default(),
        _commands: commands,
        _commands_out: out,
        _clips: clips,
        _stops: stops,
        svg,
    }
}

fn clip_part(core: &mut Core, frames: &Frames, id: u32) -> ClipPart {
    core.frame_update();
    let shift = frames.subpixels.get(&id).copied().unwrap_or_default();
    let Some((list, levels)) = core.svg_clip(id) else {
        return ClipPart {
            _list: Box::default(),
            paths: Vec::new(),
            levels: Vec::new(),
        };
    };
    let list = Box::new(list.clone());
    let levels = levels.to_vec();
    let mut paths = Vec::new();
    let mut counts = Vec::new();
    for &level in &levels {
        counts.push(level.1);
        paths.extend(
            list.clips[span(level)]
                .iter()
                .map(|shape| shifted(svg_path(&list, shape), shift)),
        );
    }
    ClipPart {
        _list: list,
        paths,
        levels: counts,
    }
}

fn attributes_of(core: &Core, id: u32) -> Vec<(String, String)> {
    let Some(element) = core.tree().element(id) else {
        return Vec::new();
    };
    let mut attributes = element.attrs.clone();
    if element.tag == "textarea" && !element.svg && element.attr("value").is_none() {
        attributes.push(("value".to_string(), core.tree().child_text(id)));
    }
    attributes
}

fn reused<T: ?Sized>(
    previous: Option<&SnNodeData>,
    key: usize,
    value: u64,
    part: impl Fn(&SnNodeData) -> Option<Arc<T>>,
) -> Option<Arc<T>> {
    previous
        .filter(|previous| previous.keys[key] == value)
        .and_then(part)
}

fn own(node: &mut SnNode) -> Vec<Box<str>> {
    let mut strings = Vec::new();
    node.tag = keep(&mut strings, node.tag);
    node.text = keep(&mut strings, node.text);
    node.image = keep(&mut strings, node.image);
    node.font.family = keep(&mut strings, node.font.family);
    node.font.features = keep(&mut strings, node.font.features);
    node.placeholder_font.family = keep(&mut strings, node.placeholder_font.family);
    node.placeholder_font.features = keep(&mut strings, node.placeholder_font.features);
    strings
}

fn data_of(
    core: &mut Core,
    frames: &Frames,
    node: &SnNode,
    strings: Vec<Box<str>>,
    previous: Option<&SnNodeData>,
) -> SnNodeData {
    let id = node.id;
    let keys = [
        node.effects_key,
        node.svg,
        node.clip,
        node.mask,
        node.pieces,
    ];
    let paint = (node.effects & !SN_EFFECT_TEXT != 0).then(|| {
        reused(previous, 0, keys[0], |data| data.paint.clone())
            .unwrap_or_else(|| Arc::new(paint_part(core, frames, id)))
    });
    let text = (node.effects & SN_EFFECT_TEXT != 0).then(|| {
        reused(previous, 0, keys[0], |data| data.text.clone())
            .unwrap_or_else(|| Arc::new(text_part(core, id)))
    });
    let svg = (node.svg != 0).then(|| {
        reused(previous, 1, keys[1], |data| data.svg.clone())
            .unwrap_or_else(|| Arc::new(svg_part(core, id)))
    });
    let clip = (node.clip != 0).then(|| {
        reused(previous, 2, keys[2], |data| data.clip.clone())
            .unwrap_or_else(|| Arc::new(clip_part(core, frames, id)))
    });
    let mask = (node.mask != 0)
        .then(|| {
            reused(previous, 3, keys[3], |data| data.mask.clone()).or_else(|| {
                core.frame_update();
                core.svg_mask(id).cloned().map(Arc::new)
            })
        })
        .flatten();
    let pieces = if node.pieces == 0 {
        Arc::from([])
    } else {
        reused(previous, 4, keys[4], |data| Some(data.pieces.clone()))
            .unwrap_or_else(|| Arc::from(frames.pieces.get(&id).map_or(&[][..], Vec::as_slice)))
    };
    SnNodeData {
        keys,
        _strings: strings,
        attributes: attributes_of(core, id),
        paint,
        text,
        svg,
        clip,
        mask,
        pieces,
    }
}

fn reader(core: &mut Core, reader: &mut Reader, out: &mut SnCommit) {
    match *reader {
        Reader::Off => {}
        Reader::Full => {
            crate::a11y::wire::tree(core.accessibility(), &mut out.a11y);
            core.accessibility_changes();
            out.a11y_full = true;
            *reader = Reader::On;
        }
        Reader::On => {
            let diff = core.accessibility_changes();
            crate::a11y::wire::diff(core.accessibility(), &diff, &mut out.a11y);
        }
    }
}

fn snaps(
    core: &mut Core,
    committed: &mut HashMap<u32, Arc<SnSnap>>,
) -> Vec<(u32, Option<Arc<SnSnap>>)> {
    let mut out = Vec::new();
    let ids = core.snap_ids();
    for &id in &ids {
        match core.snap_data(id) {
            Some(data) => {
                if committed.get(&id).is_none_or(|previous| previous.0 != data) {
                    let snap = Arc::new(SnSnap(data));
                    committed.insert(id, snap.clone());
                    out.push((id, Some(snap)));
                }
            }
            None => {
                if committed.remove(&id).is_some() {
                    out.push((id, None));
                }
            }
        }
    }
    let gone: Vec<u32> = committed
        .keys()
        .filter(|id| !ids.contains(id))
        .copied()
        .collect();
    for id in gone {
        committed.remove(&id);
        out.push((id, None));
    }
    out.sort_unstable_by_key(|(id, _)| *id);
    out
}

fn pins(core: &Core, committed: &mut HashMap<u32, Arc<SnPin>>) -> Vec<(u32, Option<Arc<SnPin>>)> {
    let mut out = Vec::new();
    let mut live: Vec<u32> = Vec::new();
    for &id in core.pins.keys() {
        let Some(pin) = core
            .render_index
            .get(&id)
            .and_then(|&index| core.pin_of(index, true))
        else {
            continue;
        };
        live.push(id);
        let base = pin.at(|at| {
            let (x, y) = core.scroll_offset(pin.scrollers[at]);
            [x, y]
        });
        let next = SnPin { pin, base };
        if committed.get(&id).is_none_or(|previous| **previous != next) {
            let next = Arc::new(next);
            committed.insert(id, next.clone());
            out.push((id, Some(next)));
        }
    }
    let gone: Vec<u32> = committed
        .keys()
        .filter(|id| !live.contains(id))
        .copied()
        .collect();
    for id in gone {
        committed.remove(&id);
        out.push((id, None));
    }
    out.sort_unstable_by_key(|(id, _)| *id);
    out
}

pub fn commit(
    core: &mut Core,
    frames: &mut Frames,
    mut committed: Option<&mut Committed>,
    changes: bool,
    tracks: bool,
) -> SnCommit {
    let mut out = SnCommit {
        nodes: Vec::new(),
        data: Vec::new(),
        removed: Vec::new(),
        stale: Vec::new(),
        wanted_images: String::new(),
        _tracks: Vec::new(),
        sn_tracks: Vec::new(),
        a11y: Vec::new(),
        a11y_full: false,
        snaps: Vec::new(),
        pins: Vec::new(),
        hits: None,
        scrolls: Vec::new(),
        body: u32::MAX,
        viewport_fit: 0,
        keyboard_mode: 0,
        theme_color: Rgba::TRANSPARENT.into(),
        selection: None,
    };
    if changes {
        frames.collect(core);
        out.nodes = frames.nodes.clone();
        out.data.reserve(out.nodes.len());
        let owned: Vec<Vec<Box<str>>> = out.nodes.iter_mut().map(own).collect();
        for (node, strings) in out.nodes.iter().zip(owned) {
            let previous = committed
                .as_deref()
                .and_then(|committed| committed.nodes.get(&node.id).cloned());
            let data = Arc::new(data_of(core, frames, node, strings, previous.as_deref()));
            if let Some(committed) = committed.as_deref_mut() {
                committed.nodes.insert(node.id, data.clone());
            }
            out.data.push(data);
        }
        out.removed = frames.removed.clone();
        let moved = !out.nodes.is_empty() || !out.removed.is_empty();
        if let Some(committed) = committed.as_deref_mut() {
            for id in &out.removed {
                committed.nodes.remove(id);
            }
            if moved {
                out.snaps = snaps(core, &mut committed.snaps);
                out.pins = pins(core, &mut committed.pins);
            }
            if committed.wants_hits && !core.rendering_held() && !core.is_updating() {
                let scene = frames.hits(core, committed.scene.as_ref());
                if committed
                    .scene
                    .as_ref()
                    .is_none_or(|before| !Arc::ptr_eq(before, &scene))
                {
                    out.hits = Some(Arc::clone(&scene));
                    committed.scene = Some(scene);
                }
            }
            reader(core, &mut committed.reader, &mut out);
        }
        out.stale = frames.stale.clone();
        out.wanted_images = core.take_wanted_images().join("\n");
    }
    if tracks {
        out._tracks = core.compositor();
        out.sn_tracks = out
            ._tracks
            .iter()
            .map(|track| SnTrack {
                node: track.node,
                property: track.property,
                scroller: track.scroller,
                vertical: track.vertical,
                count: track.times.len() as u32,
                times: track.times.as_ptr(),
                values: track.values.as_ptr(),
                has_after: !track.after.is_empty(),
                before: padded(&track.before),
                after: padded(&track.after),
                begin: track.begin,
                period: track.period,
                repeat: track.repeat,
            })
            .collect();
    }
    if changes
        && core.env().profile == Profile::Ios
        && !core.rendering_held()
        && !core.is_updating()
        && let Some(committed) = committed
    {
        core.refresh_selection();
        if committed.selection != core.selection_overlay {
            committed.selection.clone_from(&core.selection_overlay);
            out.selection = Some(committed.selection.clone());
        }
    }
    out.body = core.tree().body().unwrap_or(u32::MAX);
    out.viewport_fit = core.viewport_meta().fit as u8;
    out.keyboard_mode = core.keyboard_mode() as u8;
    out.theme_color = core.theme_color().unwrap_or(Rgba::TRANSPARENT).into();
    out
}

/// # Safety
/// `core` must be live. Collects the frame's changes when `changes` is set and the compositor
/// tracks when `tracks` is set, into a commit that owns everything it points to. The commit
/// stays valid until `sn_commit_free`, whatever happens to `core` meanwhile.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_commit(
    core: *mut SnCore,
    changes: bool,
    tracks: bool,
) -> *mut SnCommit {
    let SnCore {
        core,
        frames,
        committed,
        ..
    } = unsafe { &mut *core };
    let mut out = commit(core, frames, Some(&mut *committed), changes, tracks);
    if changes && !core.is_updating() {
        out.scrolls = std::mem::take(&mut committed.requests);
    }
    Box::into_raw(Box::new(out))
}

/// # Safety
/// `core` must be live. Scrolls `id` to `x`, `y` for script at once, and asks the host to scroll
/// its view there when it applies the next commit.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_request_scroll(core: *mut SnCore, id: u32, x: f32, y: f32) {
    let SnCore {
        core, committed, ..
    } = unsafe { &mut *core };
    core.set_scroll(id, x, y);
    committed.requests.retain(|(other, _)| *other != id);
    committed.requests.push((id, [x, y]));
}

/// # Safety
/// `commit` must be live. Counts the scrolls that script asked for since the previous commit.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_scroll_count(commit: *const SnCommit) -> usize {
    unsafe { &*commit }.scrolls.len()
}

/// # Safety
/// `commit` must be live, `index` below `sn_commit_scroll_count`, and `id` and `out` writable
/// (`out` for two values). Writes the scroller's id and the offset script asked for.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_scroll(
    commit: *const SnCommit,
    index: usize,
    id: *mut u32,
    out: *mut f32,
) {
    let Some(&(scroller, offset)) = unsafe { &*commit }.scrolls.get(index) else {
        return;
    };
    unsafe {
        id.write(scroller);
        std::slice::from_raw_parts_mut(out, 2).copy_from_slice(&offset);
    }
}

/// # Safety
/// `core` must be live and printing. Commits the print layout as a separate tree for a host
/// that draws the pages apart from its screen views.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_print_commit(core: *mut SnCore) -> *mut SnCommit {
    let SnCore {
        core,
        frames,
        screen_frames,
        ..
    } = unsafe { &mut *core };
    if screen_frames.is_none() {
        *screen_frames = Some(std::mem::take(frames));
    }
    Box::into_raw(Box::new(commit(core, frames, None, true, false)))
}

/// # Safety
/// `commit` must come from `sn_core_commit` or `sn_core_print_commit` and not be used afterward.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_free(commit: *mut SnCommit) {
    if !commit.is_null() {
        drop(unsafe { Box::from_raw(commit) });
    }
}

/// # Safety
/// `commit` must be live. The nodes' strings stay valid while the commit or the node's data lives.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_changes(commit: *const SnCommit) -> SnChanges {
    let commit = unsafe { &*commit };
    SnChanges {
        nodes: commit.nodes.as_ptr(),
        count: commit.nodes.len(),
        removed: commit.removed.as_ptr(),
        removed_count: commit.removed.len(),
    }
}

/// # Safety
/// `commit` must be live and `index` below the change count. Returns the committed data of the
/// changed node at `index`, which the caller owns until `sn_node_data_release`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_node_data(
    commit: *const SnCommit,
    index: usize,
) -> *const SnNodeData {
    let commit = unsafe { &*commit };
    commit
        .data
        .get(index)
        .map_or(std::ptr::null(), |data| Arc::into_raw(data.clone()))
}

/// # Safety
/// `commit` must be live. Lists the elements captured live by a running view transition whose
/// rendering changed in this commit.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_stale_captures(commit: *const SnCommit) -> SnIds {
    let commit = unsafe { &*commit };
    SnIds {
        ptr: commit.stale.as_ptr(),
        len: commit.stale.len(),
        valid: true,
    }
}

/// # Safety
/// `commit` must be live. Lists, one per line and as written, the image URLs that CSS masks wait
/// on and that the host has not been asked for yet; the host answers each with `sn_core_set_image`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_wanted_images(commit: *const SnCommit) -> SnStr {
    let commit = unsafe { &*commit };
    SnStr::of(&commit.wanted_images)
}

/// # Safety
/// `commit` must be live. Times and values are in the host's media clock, in milliseconds; a
/// track with `count` 0 removes the node's host animation for that property.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_tracks(commit: *const SnCommit) -> SnTracks {
    let commit = unsafe { &*commit };
    SnTracks {
        tracks: commit.sn_tracks.as_ptr(),
        count: commit.sn_tracks.len(),
    }
}

/// # Safety
/// `commit` must be live. Holds the accessibility tree's changes since the previous commit while
/// the reader is on (`sn_core_set_reader`), or the whole tree when `sn_commit_a11y_full` is true,
/// in the wire format of `a11y::wire`. Empty while the reader is off.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_a11y(commit: *const SnCommit) -> SnBytes {
    let commit = unsafe { &*commit };
    SnBytes {
        ptr: commit.a11y.as_ptr(),
        len: commit.a11y.len(),
    }
}

/// # Safety
/// `commit` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_a11y_full(commit: *const SnCommit) -> bool {
    unsafe { &*commit }.a11y_full
}

/// # Safety
/// `commit` must be live. The page's body, whose background goes to the canvas when the root element
/// has none, or `u32::MAX` when the page has no body.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_body(commit: *const SnCommit) -> u32 {
    unsafe { &*commit }.body
}

/// # Safety
/// `commit` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_viewport_fit(commit: *const SnCommit) -> u8 {
    unsafe { &*commit }.viewport_fit
}

/// # Safety
/// `commit` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_keyboard_mode(commit: *const SnCommit) -> u8 {
    unsafe { &*commit }.keyboard_mode
}

/// # Safety
/// `commit` must be live. Transparent when the page sets no theme color.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_theme_color(commit: *const SnCommit) -> SnColor {
    unsafe { &*commit }.theme_color
}

#[repr(C)]
pub struct SnSelection {
    pub changed: bool,
    pub container: u32,
    pub scrollers: [u32; 2],
    pub rects: *const [f32; 4],
    pub count: usize,
}

/// # Safety
/// `commit` must be live. Lists the highlight that the host draws over the page, as x, y, width,
/// and height from the corner of `container` at scroll offset 0, or from the document's corner when
/// that is the root element, 0. `scrollers` are the innermost ones around the selection's start and
/// end below `container`, `UINT32_MAX` for none. Nothing `changed` on Android, whose highlight is
/// part of the text's paint.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_selection(commit: *const SnCommit) -> SnSelection {
    let selection = unsafe { &*commit }.selection.as_ref();
    let rects = selection.map_or(&[][..], |overlay| &overlay.rects);
    SnSelection {
        changed: selection.is_some(),
        container: selection.map_or(HTML, |overlay| overlay.container),
        scrollers: selection.map_or([crate::op::NONE; 2], |overlay| overlay.scrollers),
        rects: if rects.is_empty() {
            std::ptr::null()
        } else {
            rects.as_ptr()
        },
        count: rects.len(),
    }
}

/// # Safety
/// `core` must be live. Turning the reader on makes the next commit carry the whole accessibility
/// tree and every later commit carry its changes; turning it off stops both.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_set_reader(core: *mut SnCore, on: bool) {
    let reader = unsafe { &mut (*core).committed.reader };
    *reader = match (on, *reader) {
        (false, _) => Reader::Off,
        (true, Reader::Off) => Reader::Full,
        (true, state) => state,
    };
}

/// # Safety
/// `commit` must be live. Counts the scroll snap containers whose snap data changed in this commit.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_snap_count(commit: *const SnCommit) -> usize {
    unsafe { &*commit }.snaps.len()
}

/// # Safety
/// `commit` must be live, `index` below `sn_commit_snap_count`, and `id` writable. Writes the
/// scroller's id to `id` and returns its snap data, which the caller owns until
/// `sn_snap_release`, or null when the scroller stopped snapping.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_snap(
    commit: *const SnCommit,
    index: usize,
    id: *mut u32,
) -> *const SnSnap {
    let Some((scroller, snap)) = unsafe { &*commit }.snaps.get(index) else {
        return std::ptr::null();
    };
    unsafe { id.write(*scroller) };
    snap.as_ref()
        .map_or(std::ptr::null(), |snap| Arc::into_raw(snap.clone()))
}

/// # Safety
/// `snap` must come from `sn_commit_snap` and not be used afterward.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_snap_release(snap: *const SnSnap) {
    if !snap.is_null() {
        drop(unsafe { Arc::from_raw(snap) });
    }
}

/// # Safety
/// `snap` must be live, and `targets` and `out` must each point to two writable values. Picks
/// where a scroll released at `x`, `y` with a fling of `dx`, `dy` comes to rest, as
/// `sn_core_snap` did on the live core, writes it to `out`, and writes the snapped areas' ids
/// to `targets` (`u32::MAX` for none) for `sn_core_snapped`. Returns false when nothing snaps.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_snap_land(
    snap: *const SnSnap,
    x: f32,
    y: f32,
    dx: f32,
    dy: f32,
    targets: *mut u32,
    out: *mut f32,
) -> bool {
    let snap = &unsafe { &*snap }.0;
    let request = if [dx, dy] == [0.0, 0.0] {
        crate::snap::Request::End([true, true])
    } else {
        crate::snap::Request::Displacement([dx, dy], true)
    };
    let current = [x - snap.min[0], y - snap.min[1]];
    let landing = snap
        .container
        .find(&request.strategy(current, snap.page), snap.targets);
    let Some([left, top]) = landing.position else {
        return false;
    };
    let ids = landing.targets.map(|target| target.unwrap_or(u32::MAX));
    unsafe {
        std::slice::from_raw_parts_mut(targets, 2).copy_from_slice(&ids);
        std::slice::from_raw_parts_mut(out, 2)
            .copy_from_slice(&[left + snap.min[0], top + snap.min[1]]);
    }
    true
}

/// # Safety
/// `core` must be live and `targets` must point to two values. Records the areas a scroll the
/// host snapped came to rest on (`u32::MAX` for none), so later layout changes resnap to them.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_snapped(core: *mut SnCore, id: u32, targets: *const u32) {
    let targets = unsafe { std::slice::from_raw_parts(targets, 2) };
    let targets = [0, 1].map(|axis| Some(targets[axis]).filter(|&target| target != u32::MAX));
    unsafe { &mut (*core).core }.snapped(id, targets);
}

/// # Safety
/// `commit` must be live. Counts the fixed, sticky, and anchored boxes whose pin changed in this
/// commit.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_pin_count(commit: *const SnCommit) -> usize {
    unsafe { &*commit }.pins.len()
}

/// # Safety
/// `commit` must be live, `index` below `sn_commit_pin_count`, and `id` writable. Writes the
/// box's id to `id` and returns its pin, which the caller owns until `sn_pin_release`, or null
/// when the box stopped following scrolls.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_pin(
    commit: *const SnCommit,
    index: usize,
    id: *mut u32,
) -> *const SnPin {
    let Some((node, pin)) = unsafe { &*commit }.pins.get(index) else {
        return std::ptr::null();
    };
    unsafe { id.write(*node) };
    pin.as_ref()
        .map_or(std::ptr::null(), |pin| Arc::into_raw(pin.clone()))
}

/// # Safety
/// `pin` must come from `sn_commit_pin` and not be used afterward.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_pin_release(pin: *const SnPin) {
    if !pin.is_null() {
        drop(unsafe { Arc::from_raw(pin) });
    }
}

/// # Safety
/// `pin` must be live. Lists the scrollers whose offsets move the box, in the order
/// `sn_pin_shift` takes them.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_pin_scrollers(pin: *const SnPin) -> SnIds {
    let scrollers = &unsafe { &*pin }.pin.scrollers;
    SnIds {
        ptr: scrollers.as_ptr(),
        len: scrollers.len(),
        valid: true,
    }
}

/// # Safety
/// `pin` must be live, `offsets` must hold an x and a y for each of `sn_pin_scrollers`, and
/// `out` must point to two writable values. Writes how far the box moves from where the commit
/// placed it when its scrollers sit at `offsets`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_pin_shift(pin: *const SnPin, offsets: *const f32, out: *mut f32) {
    let SnPin { pin, base } = unsafe { &*pin };
    let offsets = unsafe { std::slice::from_raw_parts(offsets, pin.scrollers.len() * 2) };
    let [x, y] = pin.at(|at| [offsets[at * 2], offsets[at * 2 + 1]]);
    unsafe { std::slice::from_raw_parts_mut(out, 2).copy_from_slice(&[x - base[0], y - base[1]]) };
}

/// # Safety
/// `core` must be live. Draws the `svg` element `id` into a `width` by `height` box, whether or
/// not it is rendered, into an image the caller owns until `sn_svg_image_free`. The image has no
/// commands when `id` is not an `svg` element.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_svg_image(
    core: *mut SnCore,
    id: u32,
    width: f32,
    height: f32,
) -> *mut SnSvgImage {
    let core = unsafe { &mut (*core).core };
    let list = core.svg_image(id, [width, height]).map(Box::new);
    let key = u64::from(list.is_some());
    let commands = list
        .as_ref()
        .map_or_else(Vec::new, |list| list.commands.clone());
    Box::into_raw(Box::new(SnSvgImage(exported(
        list,
        commands,
        [0.0, 0.0],
        key,
    ))))
}

/// # Safety
/// `image` must be live. Commands are in paint order, in the box the image was drawn into.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_svg_image_svg(image: *const SnSvgImage) -> SnSvg {
    SnSvg {
        ..unsafe { &*image }.0.svg
    }
}

/// # Safety
/// `image` must come from `sn_core_svg_image` and not be used afterward.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_svg_image_free(image: *mut SnSvgImage) {
    if !image.is_null() {
        drop(unsafe { Box::from_raw(image) });
    }
}

/// # Safety
/// `data` must come from `sn_commit_node_data` and not be used afterward.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_node_data_release(data: *const SnNodeData) {
    if !data.is_null() {
        drop(unsafe { Arc::from_raw(data) });
    }
}

/// # Safety
/// `data` must be live or null. Layers are listed topmost first; rects are relative to the node's border
/// box. Empty unless the node's `effects` include a box effect.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_node_data_paint(data: *const SnNodeData) -> SnPaint {
    let data = unsafe { data.as_ref() }.unwrap_or(&EMPTY);
    data.paint.as_ref().map_or(
        SnPaint {
            shadows: std::ptr::NonNull::dangling().as_ptr(),
            shadow_count: 0,
            layers: std::ptr::NonNull::dangling().as_ptr(),
            layer_count: 0,
            filters: std::ptr::NonNull::dangling().as_ptr(),
            filter_count: 0,
            backdrop: std::ptr::NonNull::dangling().as_ptr(),
            backdrop_count: 0,
            area: [0.0; 4],
            edges: std::ptr::NonNull::dangling().as_ptr(),
            edge_count: 0,
            holes: std::ptr::NonNull::dangling().as_ptr(),
            hole_count: 0,
            clips: std::ptr::NonNull::dangling().as_ptr(),
            clip_count: 0,
            border_image: SnBorderImage::NONE,
        },
        |part| SnPaint { ..part.paint },
    )
}

/// # Safety
/// `data` must be live or null, and `pixels` must hold `width * height` premultiplied RGBA pixels
/// covering the area at `x`, `y` of size `w` by `h` in the node's own coordinates. Runs the
/// node's SVG filter step `index` over the pixels in place and returns false when it has none.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn sn_node_data_svg_filter(
    data: *const SnNodeData,
    index: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    width: u32,
    height: u32,
    pixels: *mut u8,
) -> bool {
    let data = unsafe { data.as_ref() }.unwrap_or(&EMPTY);
    let Some(filter) = data
        .paint
        .as_ref()
        .and_then(|part| part.filters.get(index as usize))
    else {
        return false;
    };
    if pixels.is_null() {
        return false;
    }
    let pixels =
        unsafe { std::slice::from_raw_parts_mut(pixels, width as usize * height as usize * 4) };
    filter.apply([x, y, w, h], width, height, pixels)
}

/// # Safety
/// `data` must be live or null. Describes the decoration lines, shadows, and emphasis marks of a text
/// node whose `effects` include `SN_EFFECT_TEXT`, in the node's coordinates. Shadows are listed
/// topmost first.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_node_data_text_paint(data: *const SnNodeData) -> SnTextPaint {
    let data = unsafe { data.as_ref() }.unwrap_or(&EMPTY);
    data.text.as_ref().map_or(
        SnTextPaint {
            lines: std::ptr::NonNull::dangling().as_ptr(),
            line_count: 0,
            shadows: std::ptr::NonNull::dangling().as_ptr(),
            shadow_count: 0,
            mark: SnStr::EMPTY,
            mark_color: Rgba::TRANSPARENT.into(),
            mark_size: 0.0,
            mark_y: 0.0,
            gaps: std::ptr::NonNull::dangling().as_ptr(),
            gap_sizes: std::ptr::NonNull::dangling().as_ptr(),
            gap_count: 0,
            stroke_width: 0.0,
            stroke_color: crate::values::Rgba::TRANSPARENT.into(),
            highlights: std::ptr::NonNull::dangling().as_ptr(),
            highlight_count: 0,
        },
        |part| SnTextPaint { ..part.paint },
    )
}

/// # Safety
/// `data` must be live or null. Commands are in paint order; every path transform maps path coordinates
/// into the node's border box. See the `SnSvgCommand` fields for each command kind. `key` matches
/// the node's `svg` field, and is 0 when the node draws no SVG.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_node_data_svg(data: *const SnNodeData) -> SnSvg {
    let data = unsafe { data.as_ref() }.unwrap_or(&EMPTY);
    data.svg.as_ref().map_or(
        SnSvg {
            commands: std::ptr::NonNull::dangling().as_ptr(),
            count: 0,
            key: 0,
        },
        |part| SnSvg { ..part.svg },
    )
}

/// # Safety
/// `data` must be live or null. Describes the clip of a node whose `clip` field isn't 0: `level_count`
/// levels, where level `i` is the union of the next `levels[i]` paths in `paths` and the node
/// shows only where every level covers it. Each path's transform maps its coordinates into the
/// node's border box, and its `rule` is the `clip-rule` that fills it.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_node_data_clip(data: *const SnNodeData) -> SnClip {
    let data = unsafe { data.as_ref() }.unwrap_or(&EMPTY);
    let (paths, levels) = data.clip.as_ref().map_or((&[][..], &[][..]), |part| {
        (part.paths.as_slice(), part.levels.as_slice())
    });
    SnClip {
        paths: paths.as_ptr(),
        count: paths.len(),
        levels: levels.as_ptr(),
        level_count: levels.len(),
    }
}

/// # Safety
/// `data` must be live or null. Describes the mask of a node whose `mask` field isn't 0: `alpha` holds
/// `width` by `height` coverage bytes, row by row, stretched over `rect` (x, y, width, height in
/// the node's border box). `width` is 0 when the node has no mask.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_node_data_mask(data: *const SnNodeData) -> SnMask {
    let data = unsafe { data.as_ref() }.unwrap_or(&EMPTY);
    data.mask.as_ref().map_or(
        SnMask {
            alpha: std::ptr::null(),
            width: 0,
            height: 0,
            rect: [0.0; 4],
        },
        |mask| SnMask {
            alpha: mask.alpha.as_ptr(),
            width: mask.width,
            height: mask.height,
            rect: mask.rect,
        },
    )
}

/// # Safety
/// `data` must be live or null. When the BSP sort splits a plane of the node's 3D rendering context, the
/// result lists the context root's id (as float bits), then each of the node's fragments: its
/// position in the context's drawing order, its point count (0 when the fragment is the whole
/// node), and that many x and y pairs of a clip polygon in the node's own coordinates.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_node_data_pieces(data: *const SnNodeData) -> SnFloats {
    let data = unsafe { data.as_ref() }.unwrap_or(&EMPTY);
    SnFloats {
        ptr: data.pieces.as_ptr(),
        len: data.pieces.len(),
    }
}

/// # Safety
/// `data` must be live and `name` valid. The value is the attribute as committed; its `ptr` is
/// null when the attribute is absent.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_node_data_attribute(data: *const SnNodeData, name: SnStr) -> SnStr {
    let data = unsafe { data.as_ref() }.unwrap_or(&EMPTY);
    let name = unsafe { name.to_string() };
    data.attributes
        .iter()
        .find(|(key, _)| *key == name)
        .map_or(SnStr::EMPTY, |(_, value)| SnStr::of(value))
}

/// # Safety
/// `core` must be live. From now on, each commit carries what a hit test needs, when it changed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_want_hits(core: *mut SnCore) {
    let core = unsafe { &mut *core };
    core.committed.wants_hits = true;
}

pub struct SnHits(Arc<Scene>);

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SnHit {
    pub target: u32,
    pub resizer: u32,
    pub touch_action: u8,
}

/// # Safety
/// `commit` must be live. Returns the page as hit tests see it, for the caller to free with
/// `sn_hits_free`, or null when it's the same as in the commit before.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_commit_hits(commit: *const SnCommit) -> *mut SnHits {
    let commit = unsafe { &*commit };
    commit.hits.as_ref().map_or(std::ptr::null_mut(), |scene| {
        Box::into_raw(Box::new(SnHits(Arc::clone(scene))))
    })
}

/// # Safety
/// `hits` must be null or come from `sn_commit_hits`, and must not be used afterward.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_hits_free(hits: *mut SnHits) {
    if !hits.is_null() {
        drop(unsafe { Box::from_raw(hits) });
    }
}

/// What the UI thread shows now. `offsets` holds a pair of floats for each of `scrollers`: how far
/// it's scrolled, with any scroller left out at 0. `transforms` holds nine floats for each of
/// `played`: the value of the transform track that the UI thread plays on it.
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct SnShown {
    pub scrollers: *const u32,
    pub offsets: *const f32,
    pub scroller_count: usize,
    pub played: *const u32,
    pub transforms: *const f32,
    pub played_count: usize,
}

unsafe fn by_id<const N: usize>(
    ids: *const u32,
    values: *const f32,
    count: usize,
) -> HashMap<u32, [f32; N]> {
    if count == 0 {
        return HashMap::default();
    }
    let ids = unsafe { std::slice::from_raw_parts(ids, count) };
    let values = unsafe { std::slice::from_raw_parts(values.cast::<[f32; N]>(), count) };
    ids.iter().copied().zip(values.iter().copied()).collect()
}

/// # Safety
/// `hits` must be live, and the lists of `shown` must be as long as it says. Finds what is at `x`,
/// `y` in `surface`, or in the page when `surface` is `u32::MAX`. The target is `u32::MAX` when
/// nothing is, and so is the resizer when no resize handle is.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_hits_at(
    hits: *const SnHits,
    surface: u32,
    x: f32,
    y: f32,
    shown: SnShown,
) -> SnHit {
    let SnHits(scene) = unsafe { &*hits };
    let scrolled = unsafe { by_id::<2>(shown.scrollers, shown.offsets, shown.scroller_count) };
    let played = unsafe { by_id::<9>(shown.played, shown.transforms, shown.played_count) };
    let is_page = surface == u32::MAX;
    scene
        .place(
            if is_page { HTML } else { surface },
            |id| scrolled.get(&id).copied().unwrap_or_default(),
            |id| played.get(&id).copied(),
        )
        .and_then(|placed| {
            let walk = placed.walk(None);
            let hit = if is_page {
                walk.hit_page(x, y)
            } else {
                walk.hit(x, y)
            }?;
            Some(SnHit {
                target: hit.target,
                resizer: walk.resizer(hit, x, y).unwrap_or(u32::MAX),
                touch_action: hit.touch,
            })
        })
        .unwrap_or(SnHit {
            target: u32::MAX,
            resizer: u32::MAX,
            touch_action: crate::style::TOUCH_AUTO,
        })
}
