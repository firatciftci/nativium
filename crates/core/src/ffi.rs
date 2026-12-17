use std::ffi::c_void;

use crate::Core;
use crate::layout::{Control, Paint};
use crate::paint;
use crate::stack::{PaintTree, Slot};
use rustc_hash::{FxHashMap as HashMap, FxHashSet as HashSet};
use std::hash::{Hash, Hasher};

use crate::style::{
    BorderStyle, ComputedStyle, Display, Env, LineHeight, ObjectFit, Placeholder, TextAlign,
};
use crate::text::{Measured, TextMeasurer};
use crate::tree::State;
use crate::values::ColorValue;
use crate::values::Rgba;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnStr {
    pub ptr: *const u8,
    pub len: usize,
}

impl SnStr {
    fn of(text: &str) -> Self {
        Self {
            ptr: text.as_ptr(),
            len: text.len(),
        }
    }

    const EMPTY: Self = Self {
        ptr: std::ptr::null(),
        len: 0,
    };

    unsafe fn to_string(self) -> String {
        if self.ptr.is_null() {
            return String::new();
        }
        let bytes = unsafe { std::slice::from_raw_parts(self.ptr, self.len) };
        String::from_utf8_lossy(bytes).into_owned()
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnColor {
    pub r: f32,
    pub g: f32,
    pub b: f32,
    pub a: f32,
}

impl From<Rgba> for SnColor {
    fn from(rgba: Rgba) -> Self {
        let [r, g, b] = rgba.extended();
        Self { r, g, b, a: rgba.a }
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnFont {
    pub family: SnStr,
    pub size: f32,
    pub weight: u16,
    pub italic: bool,
    pub letter_spacing: f32,
    pub line_height: f32,
    pub numeric: u8,
    pub features: SnStr,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnMeasured {
    pub width: f32,
    pub ascent: f32,
    pub descent: f32,
    pub line_height: f32,
    pub x_height: f32,
    pub avg_char_width: f32,
    pub max_char_width: f32,
    pub vertical: f32,
    pub float_ascent: f32,
    pub underline_position: f32,
    pub underline_thickness: f32,
    pub cap_height: f32,
    pub used: [f32; 2],
    pub typo: [f32; 2],
}

pub type SnMeasure =
    extern "C" fn(context: *mut c_void, text: SnStr, font: *const SnFont) -> SnMeasured;

pub type SnCarets = Option<
    extern "C" fn(
        context: *mut c_void,
        text: SnStr,
        font: *const SnFont,
        rtl: bool,
        out: *mut f32,
        count: usize,
    ),
>;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnEnv {
    pub width: f32,
    pub height: f32,
    pub font_scale: f32,
    pub dark: bool,
    pub hover: bool,
    pub coarse_pointer: bool,
    pub reduced_motion: bool,
    pub more_contrast: bool,
    pub reduced_transparency: bool,
    pub safe_area: [f32; 4],
    pub scale: f32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnNode {
    pub id: u32,
    pub parent: u32,
    pub index: u32,
    pub tag: SnStr,
    pub disabled: bool,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub visible: bool,
    pub clips: bool,
    pub clip_content: bool,
    pub clip_inset: [f32; 4],
    pub clip_radii: [f32; 8],
    pub opacity: f32,
    pub background: SnColor,
    pub border_width: [f32; 4],
    pub border_color: [SnColor; 4],
    pub border_inner_color: [SnColor; 4],
    pub border_radius: [f32; 8],
    pub border_style: [u8; 4],
    pub padding: [f32; 4],
    pub text: SnStr,
    pub baseline: f32,
    pub rtl: bool,
    pub word_spacing: f32,
    pub color: SnColor,
    pub font: SnFont,
    pub text_align: u8,
    pub control: u8,
    pub checked: bool,
    pub indeterminate: bool,
    pub pressed: bool,
    pub focused: bool,
    pub readonly: bool,
    pub appearance: bool,
    pub accent: SnColor,
    pub placeholder_color: SnColor,
    pub placeholder_font: SnFont,
    pub caret_color: SnColor,
    pub dark: bool,
    pub scroll: u8,
    pub content_width: f32,
    pub content_height: f32,
    pub scroll_origin: [f32; 2],
    pub image: SnStr,
    pub image_rect: [f32; 4],
    pub transform: [f32; 6],
    pub perspective: [f32; 3],
    pub paint_order: i32,
    pub stacking: bool,
    pub pointer_events: bool,
    pub outline_width: f32,
    pub outline_style: u8,
    pub outline_color: SnColor,
    pub outline_shades: [SnColor; 2],
    pub outline_offset: f32,
    pub overscroll: [u8; 2],
    pub resizer: u8,
    pub effects: u8,
    pub effects_key: u64,
    pub blend: u8,
    pub svg: u64,
    pub layer_parent: u32,
    pub chain: u32,
    pub proxies: u8,
    pub pieces: u64,
    pub clip: u64,
    pub mask: u64,
    pub text_orientation: u8,
    pub pixelated: bool,
    pub image_orientation: u8,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnTextLine {
    pub kind: u8,
    pub over_text: bool,
    pub skip: u8,
    pub round: bool,
    pub color: SnColor,
    pub rect: [f32; 4],
    pub dash: [f32; 2],
    pub phase: f32,
    pub center: f32,
    pub band: [f32; 2],
    pub dilation: f32,
    pub thickness: f32,
}

#[repr(C)]
pub struct SnTextPaint {
    pub lines: *const SnTextLine,
    pub line_count: usize,
    pub shadows: *const SnShadow,
    pub shadow_count: usize,
    pub mark: SnStr,
    pub mark_color: SnColor,
    pub mark_size: f32,
    pub mark_y: f32,
    pub gaps: *const u32,
    pub gap_sizes: *const f32,
    pub gap_count: usize,
    pub stroke_width: f32,
    pub stroke_color: SnColor,
    pub highlights: *const SnTextSpan,
    pub highlight_count: usize,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnTextSpan {
    pub kind: u8,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub color: SnColor,
}

pub const SN_TICK_ACTIVE: u32 = 1;
pub const SN_TICK_EVENTS: u32 = 2;
pub const SN_TICK_CHANGED: u32 = 4;

pub const SN_SCROLL_NO_SCROLLBARS: u8 = 4;
pub const SN_EFFECT_SHADOWS: u8 = 1;
pub const SN_EFFECT_BACKGROUND_IMAGES: u8 = 2;
pub const SN_EFFECT_FILTERS: u8 = 4;
pub const SN_EFFECT_BACKDROP: u8 = 8;
pub const SN_EFFECT_TABLE: u8 = 16;
pub const SN_EFFECT_TEXT: u8 = 32;
pub const SN_EFFECT_BORDER_IMAGE: u8 = 64;

pub const SN_FILTER_SVG: u8 = 10;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnEdge {
    pub kind: u8,
    pub rect: [f32; 4],
    pub width: f32,
    pub intervals: [f32; 2],
    pub color: SnColor,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnShadow {
    pub x: f32,
    pub y: f32,
    pub blur: f32,
    pub spread: f32,
    pub color: SnColor,
    pub inset: bool,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnFilter {
    pub kind: u8,
    pub amount: f32,
    pub shadow: SnShadow,
    pub matrix: [f32; 20],
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnStop {
    pub color: SnColor,
    pub offset: f32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnLayer {
    pub kind: u8,
    pub url: SnStr,
    pub origin: [f32; 4],
    pub position: [f32; 4],
    pub size_mode: u8,
    pub size: [f32; 2],
    pub tile: [f32; 4],
    pub step: [f32; 2],
    pub repeat: [u8; 2],
    pub clip: u8,
    pub start: [f32; 2],
    pub end: [f32; 2],
    pub center: [f32; 2],
    pub radius: [f32; 2],
    pub angle: f32,
    pub stops: *const SnStop,
    pub stop_count: usize,
    pub resolution: f32,
    pub blend: u8,
    pub pixelated: bool,
    pub unoriented: bool,
}

impl SnLayer {
    const NONE: Self = Self {
        kind: 0,
        url: SnStr::EMPTY,
        origin: [0.0; 4],
        position: [0.0; 4],
        size_mode: 0,
        size: [-1.0; 2],
        tile: [0.0; 4],
        step: [0.0; 2],
        repeat: [0; 2],
        clip: 0,
        start: [0.0; 2],
        end: [0.0; 2],
        center: [0.0; 2],
        radius: [0.0; 2],
        angle: 0.0,
        stops: std::ptr::null(),
        stop_count: 0,
        resolution: 1.0,
        blend: 0,
        pixelated: false,
        unoriented: false,
    };
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnBorderImage {
    pub layer: SnLayer,
    pub area: [f32; 4],
    pub slice: [f32; 4],
    pub percent: [u8; 4],
    pub fill: bool,
    pub widths: [f32; 4],
    pub repeat: [u8; 2],
    pub scale: f32,
}

impl SnBorderImage {
    const NONE: Self = Self {
        layer: SnLayer::NONE,
        area: [0.0; 4],
        slice: [0.0; 4],
        percent: [0; 4],
        fill: false,
        widths: [0.0; 4],
        repeat: [0; 2],
        scale: 1.0,
    };
}

pub const MENU_LIST: u8 = 5;
pub const MENU_LIST_BUTTON: u8 = 6;

#[repr(C)]
pub struct SnPaint {
    pub shadows: *const SnShadow,
    pub shadow_count: usize,
    pub layers: *const SnLayer,
    pub layer_count: usize,
    pub filters: *const SnFilter,
    pub filter_count: usize,
    pub backdrop: *const SnFilter,
    pub backdrop_count: usize,
    pub area: [f32; 4],
    pub edges: *const SnEdge,
    pub edge_count: usize,
    pub holes: *const [f32; 4],
    pub hole_count: usize,
    pub clips: *const [f32; 4],
    pub clip_count: usize,
    pub border_image: SnBorderImage,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnFontSource {
    pub url: SnStr,
    pub format: SnStr,
    pub local: bool,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnFontFace {
    pub family: SnStr,
    pub sources: *const SnFontSource,
    pub source_count: usize,
    pub weight: [f32; 2],
    pub style: u8,
    pub oblique: [f32; 2],
    pub stretch: [f32; 2],
    pub ranges: *const u32,
    pub range_count: usize,
    pub display: u8,
}

#[repr(C)]
pub struct SnFontFaces {
    pub faces: *const SnFontFace,
    pub count: usize,
    pub generation: u32,
}

#[repr(C)]
pub struct SnChanges {
    pub nodes: *const SnNode,
    pub count: usize,
    pub removed: *const u32,
    pub removed_count: usize,
}

fn fingerprint(node: &SnNode) -> u64 {
    let mut hasher = rustc_hash::FxHasher::default();
    let floats = |hasher: &mut rustc_hash::FxHasher, values: &[f32]| {
        for value in values {
            value.to_bits().hash(hasher);
        }
    };
    let text = |hasher: &mut rustc_hash::FxHasher, value: SnStr| {
        if value.ptr.is_null() {
            hasher.write_u8(0);
        } else {
            hasher.write(unsafe { std::slice::from_raw_parts(value.ptr, value.len) });
            hasher.write_u8(0xff);
        }
    };
    let color = |hasher: &mut rustc_hash::FxHasher, value: SnColor| {
        floats(hasher, &[value.r, value.g, value.b, value.a]);
    };
    (
        node.parent,
        node.index,
        node.layer_parent,
        node.chain,
        node.proxies,
        node.pieces,
        node.clip,
        node.mask,
        node.text_orientation,
        node.pixelated,
        node.image_orientation,
    )
        .hash(&mut hasher);
    text(&mut hasher, node.tag);
    text(&mut hasher, node.text);
    text(&mut hasher, node.font.family);
    text(&mut hasher, node.font.features);
    text(&mut hasher, node.placeholder_font.family);
    text(&mut hasher, node.image);
    floats(
        &mut hasher,
        &[
            node.x,
            node.y,
            node.width,
            node.height,
            node.opacity,
            node.font.size,
            node.font.letter_spacing,
            node.font.line_height,
            node.placeholder_font.size,
            node.placeholder_font.letter_spacing,
            node.baseline,
            node.word_spacing,
            node.content_width,
            node.content_height,
        ],
    );
    for values in [node.border_width, node.padding, node.image_rect] {
        floats(&mut hasher, &values);
    }
    floats(&mut hasher, &node.border_radius);
    floats(&mut hasher, &node.transform);
    floats(&mut hasher, &node.perspective);
    floats(&mut hasher, &[node.outline_width, node.outline_offset]);
    (node.paint_order, node.stacking, node.effects_key, node.svg).hash(&mut hasher);
    (node.placeholder_font.weight, node.placeholder_font.italic).hash(&mut hasher);
    for value in [
        node.background,
        node.color,
        node.accent,
        node.placeholder_color,
        node.caret_color,
        node.outline_color,
    ]
    .into_iter()
    .chain(node.border_color)
    .chain(node.border_inner_color)
    .chain(node.outline_shades)
    {
        color(&mut hasher, value);
    }
    hasher.write(&[
        u8::from(node.disabled),
        u8::from(node.visible),
        u8::from(node.clips),
        u8::from(node.clip_content),
        u8::from(node.font.italic),
        node.font.numeric,
        u8::from(node.rtl),
        node.text_align,
        node.control,
        u8::from(node.checked),
        u8::from(node.indeterminate),
        u8::from(node.pressed),
        u8::from(node.focused),
        u8::from(node.readonly),
        u8::from(node.appearance),
        u8::from(node.dark),
        node.scroll,
        u8::from(node.pointer_events),
        node.outline_style,
        node.overscroll[0],
        node.overscroll[1],
        node.resizer,
        node.effects,
        node.blend,
    ]);
    hasher.write(&node.border_style);
    node.font.weight.hash(&mut hasher);
    hasher.finish()
}

fn image_rect(
    intrinsic: Option<crate::svg_image::Intrinsic>,
    node: &crate::layout::RenderNode,
    style: &ComputedStyle,
) -> [f32; 4] {
    let Some(intrinsic) = intrinsic else {
        return [0.0; 4];
    };
    let left = style.border(3) + node.padding[3];
    let top = style.border(0) + node.padding[0];
    let width = (node.frame.width - left - style.border(1) - node.padding[1]).max(0.0);
    let height = (node.frame.height - top - style.border(2) - node.padding[2]).max(0.0);
    let area = [width, height];
    let [drawn_width, drawn_height] = match style.object_fit {
        ObjectFit::Fill => area,
        ObjectFit::Contain => intrinsic.fit(area, false),
        ObjectFit::Cover => intrinsic.fit(area, true),
        ObjectFit::None => intrinsic.concrete([None, None], area),
        ObjectFit::ScaleDown => {
            let none = intrinsic.concrete([None, None], area);
            let contain = intrinsic.fit(area, false);
            if none[0] <= contain[0] && none[1] <= contain[1] {
                none
            } else {
                contain
            }
        }
    };
    let [x, y] = style.object_position;
    [
        left + x.resolve(width - drawn_width),
        top + y.resolve(height - drawn_height),
        drawn_width,
        drawn_height,
    ]
}

struct Callback {
    context: *mut c_void,
    measure: SnMeasure,
    carets: SnCarets,
}

fn font_of(style: &ComputedStyle) -> SnFont {
    SnFont {
        family: SnStr::of(&style.font_family),
        size: style.font_size,
        weight: style.font_weight.round() as u16,
        italic: style.italic,
        letter_spacing: style.letter_spacing,
        line_height: match style.line_height {
            LineHeight::Normal => -1.0,
            _ => style.used_line_height(0.0),
        },
        numeric: style.numeric,
        features: SnStr::of(&style.font_settings),
    }
}

fn placeholder_font(style: &ComputedStyle, placeholder: &Placeholder) -> SnFont {
    SnFont {
        family: SnStr::of(&placeholder.font_family),
        size: placeholder.font_size,
        weight: placeholder.font_weight.round() as u16,
        italic: placeholder.italic,
        letter_spacing: placeholder.letter_spacing,
        ..font_of(style)
    }
}

impl TextMeasurer for Callback {
    fn carets(&self, text: &str, style: &ComputedStyle, rtl: bool) -> Option<Vec<f32>> {
        let carets = self.carets?;
        let font = font_of(style);
        let mut out = vec![0.0; text.encode_utf16().count() + 1];
        carets(
            self.context,
            SnStr::of(text),
            &font,
            rtl,
            out.as_mut_ptr(),
            out.len(),
        );
        Some(out)
    }

    fn measure(&self, text: &str, style: &ComputedStyle) -> Measured {
        let font = font_of(style);
        let measured = (self.measure)(self.context, SnStr::of(text), &font);
        Measured {
            width: measured.width,
            ascent: measured.ascent,
            descent: measured.descent,
            line_height: measured.line_height,
            x_height: measured.x_height,
            avg_char_width: measured.avg_char_width,
            max_char_width: measured.max_char_width,
            vertical: measured.vertical,
            float_ascent: measured.float_ascent,
            underline_position: measured.underline_position,
            underline_thickness: measured.underline_thickness,
            cap_height: measured.cap_height,
            used: measured.used,
            typo: measured.typo,
        }
    }
}

pub const SN_SVG_FILL: u8 = 0;
pub const SN_SVG_STROKE: u8 = 1;
pub const SN_SVG_PUSH: u8 = 2;
pub const SN_SVG_POP: u8 = 3;
pub const SN_SVG_IMAGE: u8 = 4;
pub const SN_SVG_PICTURE: u8 = 5;
pub const SN_SVG_TEXT: u8 = 6;

pub const SN_SVG_PAINT_NONE: u8 = 0;
pub const SN_SVG_PAINT_COLOR: u8 = 1;
pub const SN_SVG_PAINT_LINEAR: u8 = 2;
pub const SN_SVG_PAINT_RADIAL: u8 = 3;
pub const SN_SVG_PAINT_PATTERN: u8 = 4;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnSvgPath {
    pub verbs: *const u8,
    pub verb_count: usize,
    pub points: *const f32,
    pub point_count: usize,
    pub transform: [f32; 6],
    pub rule: u8,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnSvgPaint {
    pub kind: u8,
    pub color: SnColor,
    pub start: [f32; 2],
    pub end: [f32; 2],
    pub radius: f32,
    pub start_radius: f32,
    pub transform: [f32; 6],
    pub spread: u8,
    pub stops: *const SnStop,
    pub stop_count: usize,
    pub pixels: *const u8,
    pub pixel_width: u32,
    pub pixel_height: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnSvgCommand {
    pub kind: u8,
    pub node: u32,
    pub path: SnSvgPath,
    pub paint: SnSvgPaint,
    pub width: f32,
    pub cap: u8,
    pub join: u8,
    pub miter: f32,
    pub dashes: *const f32,
    pub dash_count: usize,
    pub dash_offset: f32,
    pub opacity: f32,
    pub clips: *const SnSvgPath,
    pub clip_count: usize,
    pub rect: [f32; 4],
    pub pixels: *const u8,
    pub pixel_width: u32,
    pub pixel_height: u32,
    pub text: *const u8,
    pub text_len: usize,
    pub align: u8,
    pub slice: bool,
    pub font: SnFont,
    pub stroke_paint: SnSvgPaint,
}

#[repr(C)]
pub struct SnSvg {
    pub commands: *const SnSvgCommand,
    pub count: usize,
    pub key: u64,
}

pub struct SnCore {
    core: Core,
    svg_commands: Vec<SnSvgCommand>,
    svg_clips: Vec<SnSvgPath>,
    svg_stops: Vec<SnStop>,
    svg_image: crate::vector::DisplayList,
    clip_paths: Vec<SnSvgPath>,
    clip_levels: Vec<usize>,
    frames: Frames,
    screen_frames: Option<Frames>,
    value: String,
    ids: Vec<u32>,
    floats: Vec<f32>,
    margins: Vec<crate::page::Margin>,
    sn_margins: Vec<SnPageMargin>,
    faces: Vec<SnFontFace>,
    font_sources: Vec<SnFontSource>,
    font_ranges: Vec<u32>,
    paint: PaintBuffers,
    text: TextBuffers,
    font_data: Vec<u8>,
    bytes: Vec<u8>,
    tracks: Vec<crate::compositor::Track>,
    sn_tracks: Vec<SnTrack>,
}

#[repr(C)]
pub struct SnBytes {
    pub ptr: *const u8,
    pub len: usize,
}

#[repr(C)]
pub struct SnFloats {
    pub ptr: *const f32,
    pub len: usize,
}

#[repr(C)]
pub struct SnPageMargin {
    pub page: u32,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub baseline: f32,
    pub text: SnStr,
    pub font: SnFont,
    pub color: SnColor,
}

#[repr(C)]
pub struct SnPageMargins {
    pub ptr: *const SnPageMargin,
    pub len: usize,
}

/// # Safety
/// `core` must be live. When the BSP sort splits a plane of the node's 3D rendering context,
/// the result lists the context root's id (as float bits), then each of the node's fragments:
/// its position in the context's drawing order, its point count (0 when the fragment is the
/// whole node), and that many x and y pairs of a clip polygon in the node's own coordinates.
/// It stays valid until the next frame.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_pieces(core: *mut SnCore, id: u32) -> SnFloats {
    let core = unsafe { &*core };
    let pieces = core.frames.pieces.get(&id).map_or(&[][..], Vec::as_slice);
    SnFloats {
        ptr: pieces.as_ptr(),
        len: pieces.len(),
    }
}

/// # Safety
/// `core` must be live. The result stays valid until the next frame. Lists the elements captured
/// live by a running view transition whose rendering changed in the last frame.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_stale_captures(core: *mut SnCore) -> SnIds {
    let core = unsafe { &*core };
    SnIds {
        ptr: core.frames.stale.as_ptr(),
        len: core.frames.stale.len(),
        valid: true,
    }
}

#[repr(C)]
pub struct SnClip {
    pub paths: *const SnSvgPath,
    pub count: usize,
    pub levels: *const usize,
    pub level_count: usize,
}

/// # Safety
/// `core` must be live. The result stays valid until the next call on `core`. Describes the clip
/// of a node whose `clip` field isn't 0: `level_count` levels, where level `i` is the union of the
/// next `levels[i]` paths in `paths` and the node shows only where every level covers it. Each
/// path's transform maps its coordinates into the node's border box, and its `rule` is the
/// `clip-rule` that fills it.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_clip(core: *mut SnCore, id: u32) -> SnClip {
    let SnCore {
        core,
        frames,
        clip_paths,
        clip_levels,
        ..
    } = unsafe { &mut *core };
    core.frame_update();
    clip_paths.clear();
    clip_levels.clear();
    let shift = frames.subpixels.get(&id).copied().unwrap_or_default();
    if let Some((list, levels)) = core.svg_clip(id) {
        for &level in levels {
            clip_levels.push(level.1);
            clip_paths.extend(
                list.clips[crate::vector::span(level)]
                    .iter()
                    .map(|shape| shifted(svg_path(list, shape), shift)),
            );
        }
    }
    SnClip {
        paths: clip_paths.as_ptr(),
        count: clip_paths.len(),
        levels: clip_levels.as_ptr(),
        level_count: clip_levels.len(),
    }
}

pub(crate) fn shifted(mut path: SnSvgPath, [x, y]: [f32; 2]) -> SnSvgPath {
    path.transform[4] += x;
    path.transform[5] += y;
    path
}

#[repr(C)]
pub struct SnMask {
    pub alpha: *const u8,
    pub width: u32,
    pub height: u32,
    pub rect: [f32; 4],
}

/// # Safety
/// `core` must be live. The result stays valid until the next call on `core`. Describes the mask
/// of a node whose `mask` field isn't 0: `alpha` holds `width` by `height` coverage bytes, row by
/// row, stretched over `rect` (x, y, width, height in the node's border box). The node shows only
/// inside `rect`, with each pixel's alpha multiplied by the coverage there. `width` is 0 when the
/// node has no mask.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_mask(core: *mut SnCore, id: u32) -> SnMask {
    let core = unsafe { &mut (*core).core };
    core.frame_update();
    core.svg_mask(id).map_or(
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

#[repr(C)]
pub struct SnIds {
    pub ptr: *const u32,
    pub len: usize,
    pub valid: bool,
}

fn node_of(
    core: &Core,
    node: &crate::layout::RenderNode,
    style: &ComputedStyle,
    position: usize,
    placed: &Placement,
) -> SnNode {
    let slot = placed.slot;
    let snapped = placed.frame;
    let frame = node.frame;
    let transform = core.host_transform(position, &slot);
    let is_text = matches!(node.paint, Paint::Text { .. });
    let cut = match node.paint {
        Paint::Inline { cut } => cut,
        Paint::Box => core.box_cut(node.id),
        Paint::Text { .. } => 0,
    };
    let is_cut = |side: usize| crate::layout::side_cut(cut, side);
    let used = if node.paint == Paint::Box {
        core.used_border(node.node)
    } else {
        None
    };
    let track = matches!(
        style.display,
        Display::TableRow
            | Display::TableRowGroup
            | Display::TableHeaderGroup
            | Display::TableFooterGroup
            | Display::TableColumn
            | Display::TableColumnGroup
    );
    let border = |side: usize| {
        if let Some((widths, _)) = used {
            widths[side]
        } else if is_text
            || track
            || is_cut(side)
            || matches!(
                style.border_style[side],
                BorderStyle::None | BorderStyle::Hidden
            )
        {
            0.0
        } else {
            style.border_width[side]
        }
    };
    let transparent = SnColor {
        r: 0.0,
        g: 0.0,
        b: 0.0,
        a: 0.0,
    };
    let is_box = node.paint == Paint::Box;
    let control = if is_box {
        core.control(node.node)
    } else {
        None
    };
    let element = if is_text {
        None
    } else {
        core.tree().element(node.node)
    };
    let has = |name: &str| element.is_some_and(|element| element.attr(name).is_some());
    let menu = is_box
        && element.is_some_and(|element| {
            element.is_menu_list()
                || core.env().profile == crate::style::Profile::Android
                    && element.labeled_input() == Some(crate::tree::LabeledInput::Temporal)
        });
    let focused = element.is_some_and(|element| element.state.has(State::FOCUS));
    let pressed =
        control.is_some() && element.is_some_and(|element| element.state.has(State::ACTIVE));
    let checked = has("checked");
    let indeterminate = element.is_some_and(|element| element.state.has(State::INDETERMINATE));
    let readonly = has("readonly");
    let scroll = if is_box { core.scroll_axes(node) } else { 0 };
    let scroll = if scroll != 0 && style.paint.scrollbar_width == 2 {
        scroll | SN_SCROLL_NO_SCROLLBARS
    } else {
        scroll
    };
    let tag = if is_text { None } else { core.tag(node.node) };
    let disabled = tag.is_some() && core.is_disabled(node.node);
    let (text, baseline, rtl, word_spacing, letter_spacing, text_opacity, text_scale) =
        match &node.paint {
            Paint::Text {
                text,
                baseline,
                rtl,
                word_spacing,
                letter_spacing,
                opacity,
                scale,
                ..
            } => (
                Some(&**text),
                *baseline,
                *rtl,
                *word_spacing,
                *letter_spacing,
                *opacity,
                *scale,
            ),
            _ => (None, 0.0, false, 0.0, 0.0, 1.0, 1.0),
        };
    let intrinsic = element.and_then(|element| {
        element.intrinsic().or_else(|| {
            element
                .natural_size(style)
                .filter(|&(width, height)| width > 0.0 && height > 0.0)
                .map(|(width, height)| crate::svg_image::Intrinsic::sized(width, height))
        })
    });
    let image = element.and_then(|element| {
        if element.tag == "img"
            || crate::parts::Widget::of(element) == Some(crate::parts::Widget::Image)
            || crate::Core::is_transition_image(element)
        {
            element.attr("src")
        } else if crate::tree::shows_generated_image(element) {
            style.generated.image().map(|url| &**url)
        } else {
            None
        }
    });
    let economy = !style.print_exact && core.prints(node.node);
    let (mut effects, mut effects_key) = if is_text {
        text_effects(core, position, style)
    } else {
        effects_of(style)
    };
    if economy {
        effects &= !(SN_EFFECT_BACKGROUND_IMAGES | SN_EFFECT_BORDER_IMAGE);
    }
    if effects & SN_EFFECT_BACKGROUND_IMAGES != 0 {
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        (effects_key, frame.width.to_bits(), frame.height.to_bits()).hash(&mut hasher);
        if effects & SN_EFFECT_BORDER_IMAGE != 0 {
            placed.subpixel.map(f32::to_bits).hash(&mut hasher);
        }
        if style.paint.attachments.iter().any(|&kind| kind != 0) {
            let (x, y) = core.scroll_offset(node.node);
            let [left, top, ..] = core.viewport_origin(node.node);
            [left, top, x, y].map(f32::to_bits).hash(&mut hasher);
        }
        effects_key = hasher.finish();
    }
    let filter_key = core.html_filter_key(node.node);
    if filter_key != 0 {
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        (effects_key, filter_key).hash(&mut hasher);
        effects_key = hasher.finish();
    }
    if is_box && let Some(table) = core.table_paint(node.id) {
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        effects_key.hash(&mut hasher);
        format!("{table:?}").hash(&mut hasher);
        placed.subpixel.map(f32::to_bits).hash(&mut hasher);
        effects |= SN_EFFECT_TABLE;
        effects_key = hasher.finish();
    }
    let border_colors: [(Rgba, Rgba); 4] = std::array::from_fn(|side| {
        let base = match used {
            Some(_) => Rgba::TRANSPARENT,
            None => style.border_color[side].resolve(style.color),
        };
        let toward = |inset: bool| {
            let [dark, light] = paint::bevel(base);
            if (side == 0 || side == 3) == inset {
                dark
            } else {
                light
            }
        };
        let banded = crate::device::pixels(border(side)) >= 2.0;
        match style.border_style[side] {
            BorderStyle::Inset => (toward(true), toward(true)),
            BorderStyle::Outset => (toward(false), toward(false)),
            BorderStyle::Groove if banded => (toward(true), toward(false)),
            BorderStyle::Ridge if banded => (toward(false), toward(true)),
            _ => (base, base),
        }
    });
    let outline_color = style.paint.outline_color.resolve(style.color);
    let theme = if is_box && used.is_none() {
        core.theme(node.node, style, [frame.width, frame.height])
    } else {
        None
    };
    let ring = |side: usize| match theme {
        Some(theme) if theme.border.is_some() => border(side).min(crate::device::line_width(1.0)),
        _ => border(side),
    };
    let overflow_clip = is_box.then(|| core.overflow_clip(node, style)).flatten();
    let mut out = SnNode {
        id: node.id,
        parent: slot.parent.unwrap_or(u32::MAX),
        layer_parent: slot.target.unwrap_or(u32::MAX),
        chain: slot.chain.unwrap_or(u32::MAX),
        proxies: slot.proxies,
        pieces: 0,
        clip: match core.html_clip_key(node.id) {
            0 => 0,
            key => key
                .wrapping_add(
                    u64::from(placed.subpixel[0].to_bits()) << 32
                        | u64::from(placed.subpixel[1].to_bits()),
                )
                .max(1),
        },
        mask: core.html_mask_key(node.id),
        text_orientation: match node.paint {
            Paint::Text { orientation, .. } => orientation,
            _ => 0,
        },
        pixelated: style.svg.image_rendering >= 2,
        image_orientation: element.map_or(0, |element| element.unoriented(style)),
        index: 0,
        tag: tag.map_or(SnStr::EMPTY, SnStr::of),
        disabled,
        x: snapped[0],
        y: snapped[1],
        width: snapped[2],
        height: snapped[3],
        visible: style.visible && !node.hidden && !core.in_collapsed_cell(node),
        clips: overflow_clip.is_some(),
        clip_inset: overflow_clip.map_or([0.0; 4], |clip| clip.0),
        clip_radii: overflow_clip.map_or([0.0; 8], |clip| clip.1),
        clip_content: is_box
            && style.overflow_y != taffy::style::Overflow::Visible
            && core.clips_content(node.id),
        opacity: if slot.hidden || !is_text && core.transition_hides(node.node) {
            0.0
        } else if is_text {
            text_opacity
        } else {
            style.opacity
        },
        background: if is_text {
            transparent
        } else if let Some(theme) = theme {
            theme.fill.into()
        } else if economy {
            economy_background(core, node.node, style).into()
        } else {
            style.background_color.resolve(style.color).into()
        },
        border_width: std::array::from_fn(ring),
        border_color: std::array::from_fn(|side| match theme {
            Some(theme) => theme.border.unwrap_or(theme.fill).into(),
            None => border_colors[side].0.into(),
        }),
        border_inner_color: std::array::from_fn(|side| border_colors[side].1.into()),
        border_style: std::array::from_fn(|side| match style.border_style[side] {
            _ if theme.is_some() => 0,
            BorderStyle::Dashed => 1,
            BorderStyle::Dotted => 2,
            BorderStyle::Double if crate::device::pixels(border(side)) >= 3.0 => 3,
            BorderStyle::Groove | BorderStyle::Ridge
                if crate::device::pixels(border(side)) >= 2.0 =>
            {
                4
            }
            _ => 0,
        }),
        border_radius: if is_text {
            [0.0; 8]
        } else if let Some(theme) = theme {
            [theme.radius; 8]
        } else {
            corner_radii(style, frame.width, frame.height, |corner| {
                crate::layout::corner_cut(cut, corner)
            })
        },
        padding: if is_text {
            [0.0; 4]
        } else {
            std::array::from_fn(|side| {
                if is_cut(side) {
                    0.0
                } else {
                    node.padding[side] + border(side) - ring(side)
                }
            })
        },
        text: text.map_or(SnStr::EMPTY, SnStr::of),
        baseline,
        rtl: rtl || menu && style.rtl,
        word_spacing,
        color: if economy {
            economy_text(style.text.fill_color.resolve(style.color)).into()
        } else {
            style.text.fill_color.resolve(style.color).into()
        },
        font: SnFont {
            size: style.font_size * text_scale,
            letter_spacing: style.letter_spacing + letter_spacing,
            ..font_of(style)
        },
        text_align: match style.text_align {
            TextAlign::Center | TextAlign::WebkitCenter => 1,
            TextAlign::Right | TextAlign::WebkitRight | TextAlign::End => 2,
            TextAlign::Justify => 3,
            _ => 0,
        },
        control: control.map_or(
            match (menu, style.author_box) {
                (false, _) => 0,
                (true, false) => MENU_LIST,
                (true, true) => MENU_LIST_BUTTON,
            },
            Control::code,
        ),
        checked,
        indeterminate,
        pressed,
        focused,
        readonly,
        appearance: style.appearance
            && match control {
                Some(Control::Checkbox | Control::Radio) => true,
                Some(_) => theme.is_some(),
                None => menu,
            },
        accent: style
            .accent_color
            .map_or(transparent, |color| color.resolve(style.color).into()),
        placeholder_color: style.placeholder.as_ref().map_or(
            SnColor {
                r: 117.0 / 255.0,
                g: 117.0 / 255.0,
                b: 117.0 / 255.0,
                a: 1.0,
            },
            |placeholder| placeholder.color.into(),
        ),
        placeholder_font: style.placeholder.as_ref().map_or_else(
            || font_of(style),
            |placeholder| placeholder_font(style, placeholder),
        ),
        caret_color: style
            .caret_color
            .unwrap_or(ColorValue::Current)
            .resolve(style.color)
            .into(),
        dark: style.dark,
        scroll,
        content_width: node.content[0],
        content_height: node.content[1],
        scroll_origin: node.origin,
        image: image.map_or(SnStr::EMPTY, SnStr::of),
        image_rect: if image.is_some() {
            let mut rect = image_rect(intrinsic, node, style);
            if let Some(snapped) = element.and_then(|element| element.attr("snapped")) {
                for (slot, factor) in [2, 3].into_iter().zip(snapped.split(' ')) {
                    rect[slot] *= factor.parse::<f32>().unwrap_or(1.0);
                }
            }
            rect
        } else {
            [0.0; 4]
        },
        transform: paint::affine_part(&transform),
        perspective: [transform[2], transform[5], transform[8]],
        paint_order: slot.layer.order,
        stacking: slot.layer.stacking,
        pointer_events: style.pointer_events != 1,
        outline_width: if is_text || style.paint.outline_style == 0 {
            0.0
        } else {
            style.paint.outline_width
        },
        outline_style: match style.paint.outline_style {
            _ if is_text => 0,
            6 | 7 if crate::device::pixels(style.paint.outline_width) < 2.0 => 2,
            outline => outline,
        },
        outline_color: outline_color.into(),
        outline_shades: paint::bevel(outline_color).map(Into::into),
        outline_offset: style.paint.outline_offset,
        overscroll: style.paint.overscroll,
        resizer: if is_box { core.resizer(node.id) } else { 0 },
        effects,
        effects_key,
        blend: if is_text { 0 } else { style.paint.blend },
        svg: if is_text { 0 } else { core.svg_key(node.id) },
    };
    if let Some(member) = core.member(node.id) {
        svg_member(&mut out, member, slot.hidden, !node.hidden);
    }
    if is_box && core.print_root().is_some_and(|(host, _)| host == node.node) {
        bare_print_host(&mut out);
    }
    out
}

fn bare_print_host(out: &mut SnNode) {
    let transparent = Rgba::TRANSPARENT.into();
    out.opacity = 1.0;
    out.visible = true;
    out.background = transparent;
    out.border_width = [0.0; 4];
    out.border_color = [transparent; 4];
    out.border_inner_color = [transparent; 4];
    out.border_radius = [0.0; 8];
    out.border_style = [0; 4];
    out.outline_width = 0.0;
    out.clips = false;
    out.clip_content = false;
    out.scroll = 0;
    out.clip = 0;
    out.mask = 0;
    out.effects = 0;
    out.effects_key = 0;
    out.blend = 0;
    out.transform = paint::IDENTITY_AFFINE;
    out.perspective = [0.0, 0.0, 1.0];
}

fn svg_member(out: &mut SnNode, member: &crate::Member, hidden: bool, visible: bool) {
    let transparent = Rgba::TRANSPARENT.into();
    let (opacity, filter_key) = match &member.role {
        crate::Role::Foreign { opacity } => {
            out.opacity *= opacity;
            return;
        }
        crate::Role::Run { clips, opacity, .. } => {
            out.clips = *clips;
            out.tag = SnStr::EMPTY;
            (*opacity, 0)
        }
        crate::Role::Group {
            opacity,
            clip,
            mask_key,
            filter_key,
            ..
        } => {
            out.clips = false;
            out.clip = *clip;
            out.mask = *mask_key;
            (*opacity, *filter_key)
        }
    };
    out.opacity = if hidden { 0.0 } else { opacity };
    out.visible = visible;
    out.disabled = false;
    out.background = transparent;
    out.border_width = [0.0; 4];
    out.border_color = [transparent; 4];
    out.border_inner_color = [transparent; 4];
    out.border_radius = [0.0; 8];
    out.border_style = [0; 4];
    out.padding = [0.0; 4];
    out.control = 0;
    out.checked = false;
    out.pressed = false;
    out.focused = false;
    out.appearance = false;
    out.scroll = 0;
    out.image = SnStr::EMPTY;
    out.image_rect = [0.0; 4];
    out.transform = paint::IDENTITY_AFFINE;
    out.perspective = [0.0, 0.0, 1.0];
    out.outline_width = 0.0;
    out.outline_style = 0;
    out.effects = if filter_key == 0 {
        0
    } else {
        SN_EFFECT_FILTERS
    };
    out.effects_key = filter_key;
    out.blend = 0;
}

pub(crate) fn corner_radii(
    style: &ComputedStyle,
    width: f32,
    height: f32,
    is_cut: impl Fn(usize) -> bool,
) -> [f32; 8] {
    let mut radii = [0.0; 8];
    for (corner, [x, y]) in style.border_radius.iter().enumerate() {
        let (x, y) = (x.resolve(width).max(0.0), y.resolve(height).max(0.0));
        if !is_cut(corner) && x > 0.0 && y > 0.0 {
            radii[corner * 2] = x;
            radii[corner * 2 + 1] = y;
        }
    }
    let mut scale: f32 = 1.0;
    for (length, a, b) in [
        (width, radii[0], radii[2]),
        (height, radii[3], radii[5]),
        (width, radii[4], radii[6]),
        (height, radii[7], radii[1]),
    ] {
        if a + b > length {
            scale = scale.min(length / (a + b));
        }
    }
    if scale < 1.0 {
        for radius in &mut radii {
            *radius *= scale;
        }
    }
    radii
}

fn text_effects(core: &Core, position: usize, style: &ComputedStyle) -> (u8, u64) {
    let spaced = core
        .rendered()
        .get(position)
        .is_some_and(|node| matches!(&node.paint, Paint::Text { gaps, .. } if !gaps.is_empty()));
    if !spaced
        && !crate::decoration::is_decorated(style)
        && core.highlight_spans(position).is_empty()
    {
        return (0, 0);
    }
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    format!("{:?}", crate::decoration::text_paint(core, position)).hash(&mut hasher);
    (SN_EFFECT_TEXT, hasher.finish())
}

fn economy_background(core: &Core, id: crate::tree::NodeId, style: &ComputedStyle) -> Rgba {
    let painted =
        style.background_color.resolve(style.color).a > 0.0 || style.paint.has_background_image();
    let tree = core.tree();
    let root = id == crate::tree::HTML
        || tree.scope_of(id).is_some_and(|scope| {
            tree.is_frame_root(scope) && tree.document_element(scope) == Some(id)
        });
    if root || !painted {
        Rgba::TRANSPARENT
    } else {
        Rgba::rgb8(255, 255, 255)
    }
}

fn economy_text(color: Rgba) -> Rgba {
    let byte = |value: f32| (value.clamp(0.0, 1.0) * 255.0).round() as i32;
    let [r, g, b] = [byte(color.r), byte(color.g), byte(color.b)];
    if (255 - r).pow(2) + (255 - g).pow(2) + (255 - b).pow(2) > 65025 {
        return color;
    }
    if [r, g, b] == [255, 255, 255] {
        return Rgba {
            a: color.a,
            ..Rgba::rgb8(171, 171, 171)
        };
    }
    let channels = [r, g, b].map(|value| value as f32 / 255.0);
    let most = channels[0].max(channels[1]).max(channels[2]);
    let scale = if most == 0.0 {
        0.0
    } else {
        ((most - 0.33) / most).max(0.0)
    };
    let [r, g, b] = channels.map(|value| (scale * value * 255.999_98) as u8);
    Rgba {
        a: color.a,
        ..Rgba::rgb8(r, g, b)
    }
}

fn effects_of(style: &ComputedStyle) -> (u8, u64) {
    let paint = &style.paint;
    let effects = [
        (!paint.shadows.is_empty(), SN_EFFECT_SHADOWS),
        (
            paint.has_background_image() || paint.border_image.source != paint::Image::None,
            SN_EFFECT_BACKGROUND_IMAGES,
        ),
        (
            paint.border_image.source != paint::Image::None,
            SN_EFFECT_BORDER_IMAGE,
        ),
        (!paint.filters.is_empty(), SN_EFFECT_FILTERS),
        (!paint.backdrop.is_empty(), SN_EFFECT_BACKDROP),
    ]
    .into_iter()
    .filter(|(present, _)| *present)
    .fold(0, |bits, (_, bit)| bits | bit);
    if effects == 0 {
        return (0, 0);
    }
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    format!(
        "{:?}",
        (
            &paint.shadows,
            &paint.images,
            &paint.sizes,
            &paint.positions,
            &paint.repeats,
            &paint.clips,
            &paint.origins,
            &paint.attachments,
            &paint.filters,
            &paint.backdrop,
            &paint.border_image,
            (
                style.color,
                style.svg.image_rendering,
                style.svg.image_orientation,
            ),
        )
    )
    .hash(&mut hasher);
    (effects, hasher.finish())
}

fn shadow_of(shadow: &paint::Shadow, current: Rgba) -> SnShadow {
    SnShadow {
        x: shadow.x,
        y: shadow.y,
        blur: shadow.blur,
        spread: shadow.spread,
        color: shadow.color.resolve(current).into(),
        inset: shadow.inset,
    }
}

pub type SnMeasureView = Option<
    extern "C" fn(
        context: *mut c_void,
        node: u32,
        known_width: f32,
        known_height: f32,
        available_width: f32,
        available_height: f32,
        out: *mut f32,
    ) -> bool,
>;

/// Sets the function that measures native views during layout. `known_width` and
/// `known_height` are negative when unknown, and an available size is infinite for max-content.
/// The function writes the width and height to `out` and returns false when it has no view
/// for `node`, in which case the core uses the natural size.
///
/// # Safety
/// `core` must come from `sn_core_new`, and `measure` must stay callable with `context` until it
/// is replaced or the core is freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_set_view_measure(
    core: *mut SnCore,
    context: *mut c_void,
    measure: SnMeasureView,
) {
    let core = unsafe { &mut (*core).core };
    let context = context as usize;
    core.set_view_measure(measure.map(|measure| -> crate::ViewMeasure {
        Box::new(move |node, known, available| {
            let mut out = [0.0f32; 2];
            measure(
                context as *mut c_void,
                node,
                known[0].unwrap_or(-1.0),
                known[1].unwrap_or(-1.0),
                available[0],
                available[1],
                out.as_mut_ptr(),
            )
            .then_some(out)
        })
    }));
}

/// # Safety
/// `measure` and `carets` must stay callable with `context` for the lifetime of the returned core.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_new(
    context: *mut c_void,
    measure: SnMeasure,
    carets: SnCarets,
) -> *mut SnCore {
    Box::into_raw(Box::new(SnCore {
        core: Core::new(Box::new(Callback {
            context,
            measure,
            carets,
        })),
        svg_commands: Vec::new(),
        svg_clips: Vec::new(),
        svg_stops: Vec::new(),
        svg_image: crate::vector::DisplayList::default(),
        clip_paths: Vec::new(),
        clip_levels: Vec::new(),
        frames: Frames::default(),
        screen_frames: None,
        value: String::new(),
        ids: Vec::new(),
        floats: Vec::new(),
        margins: Vec::new(),
        sn_margins: Vec::new(),
        faces: Vec::new(),
        font_sources: Vec::new(),
        font_ranges: Vec::new(),
        paint: PaintBuffers::default(),
        text: TextBuffers::default(),
        font_data: Vec::new(),
        bytes: Vec::new(),
        tracks: Vec::new(),
        sn_tracks: Vec::new(),
    }))
}

/// # Safety
/// `core` must come from `sn_core_new` and not be used afterward.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_free(core: *mut SnCore) {
    if !core.is_null() {
        drop(unsafe { Box::from_raw(core) });
    }
}

/// # Safety
/// `core` must be live; `words` and `strings` must point to `word_count` and `string_count` items.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_apply(
    core: *mut SnCore,
    words: *const u32,
    word_count: usize,
    strings: *const SnStr,
    string_count: usize,
) -> bool {
    let core = unsafe { &mut *core };
    let words = if words.is_null() {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(words, word_count) }
    };
    let strings: Vec<String> = if strings.is_null() {
        Vec::new()
    } else {
        unsafe { std::slice::from_raw_parts(strings, string_count) }
            .iter()
            .map(|text| unsafe { text.to_string() })
            .collect()
    };
    core.core.apply(words, &strings).is_ok()
}

/// # Safety
/// `core` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_set_env(core: *mut SnCore, env: SnEnv) {
    let core = unsafe { &mut *core };
    core.core.set_env(Env {
        width: env.width,
        height: env.height,
        font_scale: env.font_scale,
        dark: env.dark,
        hover: env.hover,
        coarse_pointer: env.coarse_pointer,
        reduced_motion: env.reduced_motion,
        more_contrast: env.more_contrast,
        reduced_transparency: env.reduced_transparency,
        safe_area: env.safe_area,
        scale: env.scale,
        ..core.core.env()
    });
}

/// # Safety
/// `core` must be live. The result stays valid until the next call on `core`; copy any strings
/// a node points to before then.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_changes(core: *mut SnCore) -> SnChanges {
    let SnCore { core, frames, .. } = unsafe { &mut *core };
    frames.collect(core);
    SnChanges {
        nodes: frames.nodes.as_ptr(),
        count: frames.nodes.len(),
        removed: frames.removed.as_ptr(),
        removed_count: frames.removed.len(),
    }
}

#[derive(Debug, Clone, Copy)]
struct Sent {
    print: u64,
    index: u32,
    place: u64,
    size: [f32; 2],
    generation: u32,
}

fn place_of(placed: &Placement, ordinal: u32) -> u64 {
    let mut hasher = rustc_hash::FxHasher::default();
    let slot = &placed.slot;
    (
        placed.frame.map(f32::to_bits),
        placed.subpixel.map(f32::to_bits),
        slot.parent,
        slot.target,
        slot.chain,
        slot.proxies,
        ordinal,
        slot.layer.order,
        slot.hidden,
        slot.offset.map(f32::to_bits),
        slot.projection.map(|matrix| matrix.map(f32::to_bits)),
    )
        .hash(&mut hasher);
    hasher.finish()
}

#[derive(Clone, Copy)]
pub(crate) struct Placement {
    slot: Slot,
    pub frame: [f32; 4],
    pub subpixel: [f32; 2],
}

pub(crate) fn placements(core: &Core, tree: &PaintTree) -> Vec<Placement> {
    let rendered = core.rendered();
    let mut grids: Vec<[f32; 4]> = Vec::with_capacity(rendered.len());
    let mut out = Vec::with_capacity(rendered.len());
    for (position, node) in rendered.iter().enumerate() {
        let slot = tree.slot(core, position);
        let pin = core.pin(position, true);
        let [phase_x, phase_y, carry_x, carry_y] = tree.host_parents[position - tree.start]
            .and_then(|parent| grids.get(parent - tree.start))
            .copied()
            .unwrap_or_default();
        let [x, y] = [slot.offset[0] + pin[0], slot.offset[1] + pin[1]];
        let [width, height] = [node.frame.width, node.frame.height];
        let member = core.member(node.id);
        let transform =
            if member.is_none_or(|member| matches!(member.role, crate::Role::Foreign { .. })) {
                core.host_transform(position, &slot)
            } else {
                paint::IDENTITY_PROJECTIVE
            };
        let affine = slot.projection.is_none() && paint::is_affine(&transform);
        let axis_aligned = affine && transform[1] == 0.0 && transform[3] == 0.0;
        let translates = axis_aligned && transform[0] == 1.0 && transform[4] == 1.0;
        let inner = |carry: [f32; 2]| match () {
            _ if phase_x.is_nan() || !axis_aligned => [f32::NAN; 4],
            _ if translates => [0.0, 0.0, carry[0], carry[1]],
            _ => [
                transform[6] / transform[0],
                transform[7] / transform[4],
                0.0,
                0.0,
            ],
        };
        if member.is_some() {
            out.push(Placement {
                slot,
                frame: [x, y, width, height],
                subpixel: [0.0; 2],
            });
            grids.push(if translates && !phase_x.is_nan() {
                [
                    phase_x + x + transform[6],
                    phase_y + y + transform[7],
                    0.0,
                    0.0,
                ]
            } else {
                inner([0.0; 2])
            });
            continue;
        }
        if phase_x.is_nan() {
            out.push(Placement {
                slot,
                frame: [x, y, width, height],
                subpixel: [0.0; 2],
            });
            grids.push([f32::NAN; 4]);
            continue;
        }
        let [x, y] = [carry_x + x, carry_y + y];
        let edge = |phase: f32, value: f32| crate::device::snap(phase + value) - phase;
        let [left, top] = [edge(phase_x, x), edge(phase_y, y)];
        let [right, bottom] = [edge(phase_x, x + width), edge(phase_y, y + height)];
        out.push(Placement {
            slot,
            frame: [left, top, right - left, bottom - top],
            subpixel: [x - left, y - top],
        });
        grids.push(inner([x - left, y - top]));
    }
    out
}

fn keeps_subpixel(node: &SnNode) -> bool {
    node.clip != 0 || node.effects & (SN_EFFECT_TABLE | SN_EFFECT_BORDER_IMAGE) != 0
}

pub(crate) fn host_nodes(core: &Core) -> (Vec<SnNode>, HashMap<u32, [f32; 2]>) {
    let tree = core.shared_paint_tree(0..core.rendered().len());
    let ordinals = tree.ordinals();
    let placements = placements(core, &tree);
    let mut out = Vec::with_capacity(ordinals.len());
    let mut subpixels = HashMap::default();
    for (position, node) in core.rendered().iter().enumerate() {
        let Some(style) = core.style(node.style_of) else {
            continue;
        };
        let placed = placements[position];
        let mut converted = node_of(core, node, style, position, &placed);
        converted.index = ordinals[position];
        subpixels.insert(converted.id, placed.subpixel);
        out.push(converted);
    }
    (out, subpixels)
}

#[derive(Default)]
pub struct Frames {
    pub nodes: Vec<SnNode>,
    pub removed: Vec<u32>,
    pub pieces: HashMap<u32, Vec<f32>>,
    pub subpixels: HashMap<u32, [f32; 2]>,
    pub stale: Vec<u32>,
    pub sent: u32,
    owners: Vec<crate::tree::NodeId>,
    seen: HashMap<u32, Sent>,
    generation: u32,
    three_d: bool,
}

impl Frames {
    pub fn known(&self) -> Vec<(u32, u64, u32)> {
        let mut known: Vec<(u32, u64, u32)> = self
            .seen
            .iter()
            .map(|(&id, sent)| (id, sent.print, sent.index))
            .collect();
        known.sort_unstable();
        known
    }

    pub fn collect(&mut self, core: &mut Core) {
        self.nodes.clear();
        self.owners.clear();
        self.removed.clear();
        self.pieces.clear();
        self.stale.clear();
        if core.rendering_held() {
            return;
        }
        let changes = core.take_changes();
        let forced: HashSet<u32> = changes.attributes.iter().copied().collect();
        let tree = core.shared_paint_tree(0..core.rendered().len());
        let three_d = tree.is_3d();
        if changes.layout || self.seen.is_empty() || self.three_d || three_d {
            self.collect_all(core, &tree, &forced);
        } else {
            self.collect_changes(core, &tree, &changes, &forced);
        }
        self.three_d = three_d;
        self.sent += (self.nodes.len() + self.removed.len()) as u32;
        self.stale = core.stale_captures(&self.owners, !self.removed.is_empty());
    }

    fn send(&mut self, converted: SnNode, owner: crate::tree::NodeId, place: u64, forced: bool) {
        let print = fingerprint(&converted);
        if self.seen.get(&converted.id).map(|sent| sent.print) != Some(print) || forced {
            self.nodes.push(converted);
            self.owners.push(owner);
        }
        self.seen.insert(
            converted.id,
            Sent {
                print,
                index: converted.index,
                place,
                size: [converted.width, converted.height],
                generation: self.generation,
            },
        );
    }

    fn collect_all(&mut self, core: &Core, tree: &PaintTree, forced: &HashSet<u32>) {
        let rendered = core.rendered();
        let ordinals = tree.ordinals();
        self.generation = self.generation.wrapping_add(1);
        let generation = self.generation;
        self.subpixels.clear();
        let placements = placements(core, tree);
        for (position, node) in rendered.iter().enumerate() {
            let Some(style) = core.style(node.style_of) else {
                continue;
            };
            let placed = placements[position];
            let mut converted = node_of(core, node, style, position, &placed);
            converted.index = ordinals[position];
            if keeps_subpixel(&converted) {
                self.subpixels.insert(converted.id, placed.subpixel);
            }
            let pieces = tree.pieces(position);
            if !pieces.is_empty() {
                let mut hasher = rustc_hash::FxHasher::default();
                for value in pieces {
                    value.to_bits().hash(&mut hasher);
                }
                converted.pieces = hasher.finish().max(1);
                self.pieces.insert(node.id, pieces.to_vec());
            }
            let print = fingerprint(&converted);
            let sent = Sent {
                print,
                index: converted.index,
                place: place_of(&placed, converted.index),
                size: [converted.width, converted.height],
                generation,
            };
            let before = self.seen.insert(converted.id, sent);
            if before.is_none_or(|before| before.print != print || before.generation == generation)
                || forced.contains(&converted.id)
            {
                self.nodes.push(converted);
                self.owners.push(node.node);
            }
        }
        let removed = &mut self.removed;
        self.seen.retain(|&id, sent| {
            let kept = sent.generation == generation;
            if !kept {
                removed.push(id);
            }
            kept
        });
    }

    fn collect_changes(
        &mut self,
        core: &Core,
        paint: &PaintTree,
        changes: &crate::Changes,
        forced: &HashSet<u32>,
    ) {
        let tree = core.tree();
        let rendered = core.rendered();
        let ordinals = paint.ordinals();
        for &id in &changes.removed {
            if core.render_node(id).is_none() && self.seen.remove(&id).is_some() {
                self.subpixels.remove(&id);
                self.removed.push(id);
            }
        }
        let mut pending: Vec<(usize, bool)> = Vec::new();
        let candidates =
            changes
                .styles
                .iter()
                .chain(&changes.attributes)
                .flat_map(|&id| {
                    std::iter::once(id).chain(tree.children(id).filter(|&child| {
                        matches!(tree.node(child).kind, crate::tree::Kind::Text(_))
                    }))
                });
        let mut visited: HashSet<u32> = HashSet::default();
        for id in candidates.chain(changes.touched.iter().copied()) {
            if !visited.insert(id) {
                continue;
            }
            let Some(start) = core.render_position(id) else {
                continue;
            };
            for offset in 0..core.fragments(id).len() {
                pending.push((start + offset, forced.contains(&id)));
            }
        }
        for &id in changes.moved.iter().chain(&changes.inserted) {
            if let Some(position) = core.render_position(id) {
                let node = &rendered[position];
                pending.push((position, forced.contains(&node.node)));
                if core
                    .style(node.style_of)
                    .is_some_and(|style| style.paint.perspective.is_some())
                {
                    for child in core.render_children(id) {
                        if let Some(position) = core.render_position(child) {
                            pending.push((position, false));
                        }
                    }
                }
            }
        }
        let placements = placements(core, paint);
        let mut places: Vec<u64> = Vec::with_capacity(rendered.len());
        for (position, node) in rendered.iter().enumerate() {
            let place = place_of(&placements[position], ordinals[position]);
            if self.seen.get(&node.id).map(|sent| sent.place) != Some(place) {
                pending.push((position, false));
            }
            places.push(place);
        }
        pending.sort_unstable_by_key(|&(position, forced)| (position, !forced));
        pending.dedup_by_key(|&mut (position, _)| position);
        for (position, forced) in pending {
            let node = &rendered[position];
            let Some(style) = core.style(node.style_of) else {
                continue;
            };
            let placed = placements[position];
            let mut converted = node_of(core, node, style, position, &placed);
            if keeps_subpixel(&converted) {
                self.subpixels.insert(converted.id, placed.subpixel);
            } else {
                self.subpixels.remove(&converted.id);
            }
            let place = places[position];
            converted.index = ordinals[position];
            self.send(converted, node.node, place, forced);
        }
    }
}

#[repr(C)]
pub struct SnStats {
    pub restyled: u32,
    pub built: u32,
    pub laid_out: u32,
    pub measured: u32,
    pub reused: u32,
    pub placed: u32,
    pub full: u32,
    pub accessible: u32,
    pub sent: u32,
}

/// # Safety
/// `core` must be live. Returns the work counted since the previous call, then resets it.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_stats(core: *mut SnCore) -> SnStats {
    let SnCore { core, frames, .. } = unsafe { &mut *core };
    let stats = core.take_stats();
    SnStats {
        restyled: stats.restyled,
        built: stats.built,
        laid_out: stats.laid_out,
        measured: stats.measured,
        reused: stats.reused,
        placed: stats.placed,
        full: stats.full,
        accessible: stats.accessible,
        sent: std::mem::take(&mut frames.sent),
    }
}

/// # Safety
/// `core` must be live and `rect` must point to four writable floats.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_rect(core: *mut SnCore, id: u32, rect: *mut f32) -> bool {
    let core = unsafe { &mut *core };
    let Some(frame) = core.core.absolute_frame(id) else {
        return false;
    };
    let out = unsafe { std::slice::from_raw_parts_mut(rect, 4) };
    out.copy_from_slice(&[frame.x, frame.y, frame.width, frame.height]);
    true
}

/// # Safety
/// `core` must be live and `size` must point to four writable floats.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_scroll_size(core: *mut SnCore, id: u32, size: *mut f32) -> bool {
    let core = unsafe { &mut *core };
    let Some(content) = core.core.scroll_size(id) else {
        return false;
    };
    let out = unsafe { std::slice::from_raw_parts_mut(size, 4) };
    out.copy_from_slice(&content);
    true
}

/// # Safety
/// `core` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_hit_test(core: *mut SnCore, x: f32, y: f32) -> u32 {
    let core = unsafe { &mut *core };
    core.core.hit_test(x, y).unwrap_or(u32::MAX)
}

/// # Safety
/// `core` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_touch_action(core: *mut SnCore, id: u32) -> u8 {
    let core = unsafe { &mut *core };
    core.core.touch_action(id)
}

/// # Safety
/// `core` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_hit_test_surface(
    core: *mut SnCore,
    surface: u32,
    x: f32,
    y: f32,
) -> u32 {
    let core = unsafe { &mut *core };
    core.core
        .hit_test_surface(surface, x, y)
        .unwrap_or(u32::MAX)
}

/// # Safety
/// `core` must be live and `insets` must be null or point to four floats (top, right, bottom,
/// left). A negative `width` forgets the surface's size.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_set_surface(
    core: *mut SnCore,
    id: u32,
    width: f32,
    insets: *const f32,
) {
    let core = unsafe { &mut *core };
    let insets = if insets.is_null() {
        [0.0; 4]
    } else {
        let values = unsafe { std::slice::from_raw_parts(insets, 4) };
        [values[0], values[1], values[2], values[3]]
    };
    core.core.set_surface(
        id,
        (width >= 0.0).then_some(crate::Surface { width, insets }),
    );
}

/// # Safety
/// `core` must be live. Pass `u32::MAX` to release.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_press(core: *mut SnCore, id: u32) {
    let core = unsafe { &mut *core };
    core.core.press((id != u32::MAX).then_some(id));
}

/// # Safety
/// `core` must be live and `property` valid. The result stays valid until the next call on `core`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_computed(core: *mut SnCore, id: u32, property: SnStr) -> SnStr {
    let core = unsafe { &mut *core };
    let property = unsafe { property.to_string() };
    core.value = core.core.css_value(id, &property).unwrap_or_default();
    SnStr::of(&core.value)
}

/// # Safety
/// `core` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_tick(core: *mut SnCore, now: f64) -> u32 {
    let core = unsafe { &mut *core };
    core.core.tick(now)
}

/// # Safety
/// `core` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_tick_scrolled(core: *mut SnCore, now: f64) -> u32 {
    let core = unsafe { &mut *core };
    core.core.tick_scrolled(now)
}

#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct SnTrack {
    pub node: u32,
    pub property: u8,
    pub count: u32,
    pub times: *const f32,
    pub values: *const f32,
    pub has_after: bool,
    pub before: [f32; 9],
    pub after: [f32; 9],
    pub begin: f64,
    pub period: f64,
    pub repeat: f64,
}

#[repr(C)]
pub struct SnTracks {
    pub tracks: *const SnTrack,
    pub count: usize,
}

fn padded(values: &[f32]) -> [f32; 9] {
    let mut out = [0.0; 9];
    for (slot, value) in out.iter_mut().zip(values) {
        *slot = *value;
    }
    out
}

/// # Safety
/// `core` must be live. Times and values are in the host's media clock, in milliseconds; a track
/// with `count` 0 removes the node's host animation for that property. The result stays valid
/// until the next call on `core`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_tracks(core: *mut SnCore) -> SnTracks {
    let SnCore {
        core,
        tracks,
        sn_tracks,
        ..
    } = unsafe { &mut *core };
    *tracks = core.compositor();
    sn_tracks.clear();
    for track in tracks.iter() {
        sn_tracks.push(SnTrack {
            node: track.node,
            property: track.property,
            count: track.times.len() as u32,
            times: track.times.as_ptr(),
            values: track.values.as_ptr(),
            has_after: !track.after.is_empty(),
            before: padded(&track.before),
            after: padded(&track.after),
            begin: track.begin,
            period: track.period,
            repeat: track.repeat,
        });
    }
    SnTracks {
        tracks: sn_tracks.as_ptr(),
        count: sn_tracks.len(),
    }
}

/// # Safety
/// `core` must be live. Times are in the host's clock, in milliseconds.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_task(core: *mut SnCore, start: f64, end: f64, rendering: bool) {
    let core = unsafe { &mut *core };
    core.core.task_timed(start, end, rendering);
}

/// # Safety
/// `core` must be live and `url` valid. The time is in the host's clock, in milliseconds.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_background(
    core: *mut SnCore,
    id: u32,
    url: SnStr,
    width: f32,
    height: f32,
    time: f64,
) {
    let core = unsafe { &mut *core };
    let url = unsafe { url.to_string() };
    core.core.background_painted(id, url, [width, height], time);
}

/// # Safety
/// `core` must be live. Times are in the host's clock, in milliseconds.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_frame(core: *mut SnCore, start: f64, end: f64) -> u32 {
    let core = unsafe { &mut *core };
    if core.core.frame_timed(start, end) {
        SN_TICK_EVENTS
    } else {
        0
    }
}

/// # Safety
/// `core` must be live. Returns the host time, in milliseconds, at which an animation the host
/// plays reaches its next event, or infinity when none will.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_next_due(core: *mut SnCore) -> f64 {
    let core = unsafe { &*core };
    core.core.next_due().unwrap_or(f64::INFINITY)
}

/// # Safety
/// `core` must be live. Moves the animation clock to the host time `now`, in milliseconds,
/// without ticking, so reads see the animations the host plays where they are.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_observe(core: *mut SnCore, now: f64) {
    let core = unsafe { &mut *core };
    core.core.observe(now);
}

/// # Safety
/// `core` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_animating(core: *mut SnCore) -> bool {
    let core = unsafe { &*core };
    core.core.animating()
}

/// # Safety
/// `core` must be live and `request` valid. The result stays valid until the next call on
/// `core`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_animations(core: *mut SnCore, request: SnStr) -> SnStr {
    let core = unsafe { &mut *core };
    let request = unsafe { request.to_string() };
    core.value = core.core.animation_request(&request);
    SnStr::of(&core.value)
}

/// # Safety
/// `core` must be live and `request` valid. The result stays valid until the next call on
/// `core`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_text(core: *mut SnCore, request: SnStr) -> SnStr {
    let core = unsafe { &mut *core };
    let request = unsafe { request.to_string() };
    core.value = core.core.text_request(&request);
    SnStr::of(&core.value)
}

/// # Safety
/// `core` must be live, `text` valid, and `args` must point to `arg_count` floats. The result
/// stays valid until the next call on `core`; its pointer is null when the query has no answer.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_svg_query(
    core: *mut SnCore,
    id: u32,
    op: u32,
    text: SnStr,
    args: *const f32,
    arg_count: usize,
) -> SnFloats {
    let core = unsafe { &mut *core };
    let text = unsafe { text.to_string() };
    let args = if args.is_null() {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(args, arg_count) }
    };
    match core.core.svg_query(id, op, &text, args) {
        Some(values) => {
            core.floats = values;
            SnFloats {
                ptr: core.floats.as_ptr(),
                len: core.floats.len(),
            }
        }
        None => SnFloats {
            ptr: std::ptr::null(),
            len: 0,
        },
    }
}

/// # Safety
/// `core` must be live and `selector` valid. The result stays valid until the next call on
/// `core`; `valid` is false when the selector does not parse.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_query(core: *mut SnCore, scope: u32, selector: SnStr) -> SnIds {
    let core = unsafe { &mut *core };
    let selector = unsafe { selector.to_string() };
    let found = core.core.query(scope, &selector);
    let valid = found.is_some();
    core.ids = found.unwrap_or_default();
    SnIds {
        ptr: core.ids.as_ptr(),
        len: core.ids.len(),
        valid,
    }
}

/// # Safety
/// `core` must be live and `selector` valid. Returns 1 when `id` matches with `scope` as the
/// `:scope` element, 0 when it does not, and -1 when the selector does not parse or a node is
/// unknown.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_matches(
    core: *mut SnCore,
    id: u32,
    selector: SnStr,
    scope: u32,
) -> i32 {
    let core = unsafe { &*core };
    let selector = unsafe { selector.to_string() };
    match core.core.matches(id, &selector, scope) {
        Some(true) => 1,
        Some(false) => 0,
        None => -1,
    }
}

/// # Safety
/// `core` must be live. Returns the computed background color of `id` whether or not it is
/// rendered, transparent when `id` has no style.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_background_color(core: *mut SnCore, id: u32) -> SnColor {
    let core = unsafe { &mut *core };
    core.core
        .computed(id)
        .map_or(Rgba::TRANSPARENT, |style| {
            style.background_color.resolve(style.color)
        })
        .into()
}

/// # Safety
/// `core` must be live. The color is transparent when the document has no opaque theme color.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_theme_color(core: *mut SnCore) -> SnColor {
    let core = unsafe { &mut *core };
    core.core.theme_color().unwrap_or(Rgba::TRANSPARENT).into()
}

/// # Safety
/// `core` must be live and `name` valid. The result stays valid until the next call on `core`;
/// its `ptr` is null when the attribute is absent.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_attribute(core: *mut SnCore, id: u32, name: SnStr) -> SnStr {
    let core = unsafe { &mut *core };
    let name = unsafe { name.to_string() };
    match core.core.attribute(id, &name) {
        Some(value) => {
            core.value = value.into_owned();
            SnStr::of(&core.value)
        }
        None => SnStr::EMPTY,
    }
}

/// # Safety
/// `core` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_resizer_at(
    core: *mut SnCore,
    surface: u32,
    x: f32,
    y: f32,
) -> u32 {
    let core = unsafe { &mut *core };
    core.core
        .resizer_at((surface != u32::MAX).then_some(surface), x, y)
        .unwrap_or(u32::MAX)
}

/// # Safety
/// `core` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_resize_begin(
    core: *mut SnCore,
    surface: u32,
    x: f32,
    y: f32,
) -> u32 {
    let core = unsafe { &mut *core };
    core.core
        .resize_begin((surface != u32::MAX).then_some(surface), x, y)
        .unwrap_or(u32::MAX)
}

/// # Safety
/// `core` must be live and `out` must hold two floats.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_resize_move(
    core: *mut SnCore,
    x: f32,
    y: f32,
    out: *mut f32,
) -> bool {
    let core = unsafe { &mut *core };
    let sizes = core.core.resize_move(x, y);
    let out = unsafe { std::slice::from_raw_parts_mut(out, 2) };
    out.copy_from_slice(&sizes.map(|size| size.unwrap_or(f32::NAN)));
    sizes.iter().any(Option::is_some)
}

/// # Safety
/// `core` must be live and `out` must hold two floats.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_snap(
    core: *mut SnCore,
    id: u32,
    x: f32,
    y: f32,
    dx: f32,
    dy: f32,
    out: *mut f32,
) -> bool {
    let core = unsafe { &mut *core };
    let Some([left, top]) = core.core.snap_release(id, [x, y], [dx, dy]) else {
        return false;
    };
    let out = unsafe { std::slice::from_raw_parts_mut(out, 2) };
    out.copy_from_slice(&[left, top]);
    true
}

/// # Safety
/// `core` must be live. Returns true when scroll-driven animations follow the new offset, so the
/// host should tick and render before the frame commits.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_set_scroll(core: *mut SnCore, id: u32, x: f32, y: f32) -> bool {
    let core = unsafe { &mut *core };
    core.core.set_scroll(id, x, y)
}

/// # Safety
/// `core` must be live and `query` valid.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_media_matches(
    core: *mut SnCore,
    query: SnStr,
    scope: u32,
) -> bool {
    let core = unsafe { &mut *core };
    let query = unsafe { query.to_string() };
    core.core.media_matches(&query, scope)
}

/// # Safety
/// `core` must be live. The result stays valid until the next call on `core`. Each face's
/// `ranges` holds `range_count` pairs of inclusive code point bounds; URLs are as written.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_font_faces(core: *mut SnCore) -> SnFontFaces {
    let SnCore {
        core,
        faces,
        font_sources,
        font_ranges,
        ..
    } = unsafe { &mut *core };
    faces.clear();
    font_sources.clear();
    font_ranges.clear();
    for face in core.font_faces() {
        font_sources.extend(face.sources.iter().map(|source| SnFontSource {
            url: SnStr::of(&source.url),
            format: SnStr::of(&source.format),
            local: source.local,
        }));
        font_ranges.extend(face.ranges.iter().flatten());
    }
    let (mut source_at, mut range_at) = (0, 0);
    for face in core.font_faces() {
        faces.push(SnFontFace {
            family: SnStr::of(&face.family),
            sources: font_sources[source_at..].as_ptr(),
            source_count: face.sources.len(),
            weight: face.weight,
            style: face.style,
            oblique: face.oblique,
            stretch: face.stretch,
            ranges: font_ranges[range_at..].as_ptr(),
            range_count: face.ranges.len(),
            display: face.display,
        });
        source_at += face.sources.len();
        range_at += face.ranges.len() * 2;
    }
    SnFontFaces {
        faces: faces.as_ptr(),
        count: faces.len(),
        generation: core.font_generation(),
    }
}

/// # Safety
/// `core` must be live. The result is JSON and stays valid until the next call on `core`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_fonts(core: *mut SnCore) -> SnStr {
    let core = unsafe { &mut *core };
    core.value = core.core.fonts_report();
    SnStr::of(&core.value)
}

/// # Safety
/// `core` must be live. `status` is 0 (unloaded), 1 (loading), 2 (loaded), or 3 (error) for the
/// face at `index` in `sn_core_font_faces` order.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_set_font_status(core: *mut SnCore, index: u32, status: u8) {
    let core = unsafe { &mut *core };
    core.core.set_font_status(index as usize, status);
}

/// # Safety
/// `core` must be live. The result stays valid until the next call on `core`. It lists, one per
/// line and as written, the image URLs that CSS masks wait on and that the host has not been asked
/// for yet; the host answers each with `sn_core_set_image`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_wanted_images(core: *mut SnCore) -> SnStr {
    let core = unsafe { &mut *core };
    core.value = core.core.take_wanted_images().join("\n");
    SnStr::of(&core.value)
}

/// # Safety
/// `core` must be live, `url` valid, and `pixels` must point to `width * height` premultiplied
/// RGBA pixels, or be null when the image failed to load.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_set_image(
    core: *mut SnCore,
    url: SnStr,
    width: u32,
    height: u32,
    pixels: *const u8,
) {
    let core = unsafe { &mut *core };
    let url = unsafe { url.to_string() };
    let image = (!pixels.is_null())
        .then(|| {
            let len = width as usize * height as usize * 4;
            let data = unsafe { std::slice::from_raw_parts(pixels, len) }.to_vec();
            tiny_skia::Pixmap::from_vec(data, tiny_skia::IntSize::from_wh(width, height)?)
        })
        .flatten();
    core.core.set_image(&url, image);
}

/// # Safety
/// `core` must be live, `url` valid, and `data` must point to `len` readable bytes of an encoded
/// image, or be null when the image failed to load.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_set_image_data(
    core: *mut SnCore,
    url: SnStr,
    data: *const u8,
    len: usize,
) {
    let core = unsafe { &mut *core };
    let url = unsafe { url.to_string() };
    let picture = (!data.is_null())
        .then(|| crate::mask::Picture::decode(unsafe { std::slice::from_raw_parts(data, len) }))
        .flatten();
    core.core.set_picture(&url, picture);
}

/// # Safety
/// `core` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_invalidate_fonts(core: *mut SnCore) {
    let core = unsafe { &mut *core };
    core.core.invalidate_fonts();
}

/// # Safety
/// `core` must be live and `data` must point to `len` readable bytes. The result stays valid
/// until the next call on `core`. WOFF and WOFF2 data come back as an OpenType font; other data
/// comes back unchanged; data that fails to decode comes back empty.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_decode_font(
    core: *mut SnCore,
    data: *const u8,
    len: usize,
) -> SnStr {
    let core = unsafe { &mut *core };
    let bytes = if data.is_null() || len == 0 {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(data, len) }
    };
    core.font_data = match bytes.get(..4) {
        Some(b"wOFF") => wuff::decompress_woff1(bytes).unwrap_or_default(),
        Some(b"wOF2") => wuff::decompress_woff2(bytes).unwrap_or_default(),
        _ => bytes.to_vec(),
    };
    SnStr {
        ptr: core.font_data.as_ptr(),
        len: core.font_data.len(),
    }
}

/// # Safety
/// `url` must be valid and `out` must point to `capacity` writable bytes, or be null. Returns the
/// size of the font a script added under `url` (a `nativium-font:` URL), copying it into `out`
/// when it fits; 0 means there is no such font or its data has not arrived yet.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_font_data(url: SnStr, out: *mut u8, capacity: usize) -> usize {
    let url = unsafe { url.to_string() };
    let Some(data) = crate::script_fonts::data(&url) else {
        return 0;
    };
    if !out.is_null() && capacity >= data.len() {
        unsafe { std::ptr::copy_nonoverlapping(data.as_ptr(), out, data.len()) };
    }
    data.len()
}

pub type SnLocalFontLookup = unsafe extern "C" fn(name: SnStr) -> bool;

/// # Safety
/// `lookup` must be safe to call from any thread for the life of the process. It answers whether
/// a system font has `name` as its full name or PostScript name, ignoring case.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_set_local_fonts(lookup: SnLocalFontLookup) {
    crate::local_fonts::install(Box::new(move |name| unsafe { lookup(SnStr::of(name)) }));
}

/// # Safety
/// `name` must be valid, and `out` must point to `capacity` writable bytes or be null. Finds the
/// system font file whose full name or PostScript name is `name`, ignoring case, as `local()`
/// matches it; returns the path's length (0 when there is none), copies the path into `out` when
/// it fits, and writes the face's index in the file to `face`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_local_font(
    name: SnStr,
    out: *mut u8,
    capacity: usize,
    face: *mut u32,
) -> usize {
    let name = unsafe { name.to_string() };
    let Some((path, index)) = crate::local_fonts::find(&name) else {
        return 0;
    };
    if !face.is_null() {
        unsafe { *face = index };
    }
    if !out.is_null() && capacity >= path.len() {
        unsafe { std::ptr::copy_nonoverlapping(path.as_ptr(), out, path.len()) };
    }
    path.len()
}

/// # Safety
/// `core` must be live and `data` must point to `len` readable bytes of an OpenType font. The
/// result lists the covered code points as inclusive start and end pairs and stays valid until
/// the next call on `core`; `valid` is false when the font has no usable `cmap`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_font_coverage(
    core: *mut SnCore,
    data: *const u8,
    len: usize,
) -> SnIds {
    let core = unsafe { &mut *core };
    let bytes = if data.is_null() || len == 0 {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(data, len) }
    };
    let ranges = crate::font::coverage(bytes);
    let valid = ranges.is_some();
    core.ids = ranges.unwrap_or_default().into_iter().flatten().collect();
    SnIds {
        ptr: core.ids.as_ptr(),
        len: core.ids.len(),
        valid,
    }
}

/// # Safety
/// `core` must be live and `pixels` must hold `width * height` premultiplied RGBA pixels.
/// The pixels cover the area at `x`, `y` of size `w` by `h`, in the node's own coordinates.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn sn_core_svg_filter(
    core: *mut SnCore,
    id: u32,
    index: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    width: u32,
    height: u32,
    pixels: *mut u8,
) -> bool {
    if pixels.is_null() {
        return false;
    }
    let core = unsafe { &(*core).core };
    let pixels =
        unsafe { std::slice::from_raw_parts_mut(pixels, width as usize * height as usize * 4) };
    core.svg_filter(id, index as usize, [x, y, w, h], width, height, pixels)
}

/// # Safety
/// `core` must be live. The result stays valid until the next call on `core`. Layers are
/// listed topmost first; rects are relative to the node's border box.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_paint(core: *mut SnCore, id: u32) -> SnPaint {
    let SnCore {
        core,
        paint,
        frames,
        ..
    } = unsafe { &mut *core };
    let shift = frames.subpixels.get(&id).copied().unwrap_or_default();
    let size = frames.seen.get(&id).map(|sent| sent.size);
    paint_of(core, paint, id, shift, size)
}

#[derive(Default)]
pub(crate) struct TextBuffers {
    lines: Vec<SnTextLine>,
    shadows: Vec<SnShadow>,
    mark: String,
    gaps: Vec<u32>,
    gap_sizes: Vec<f32>,
    highlights: Vec<SnTextSpan>,
}

/// # Safety
/// `core` must be live. The result stays valid until the next call on `core`. Describes the
/// decoration lines, shadows, and emphasis marks of a text node whose `effects` include
/// `SN_EFFECT_TEXT`, in the node's coordinates. Shadows are listed topmost first.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_text_paint(core: *mut SnCore, id: u32) -> SnTextPaint {
    let SnCore { core, text, .. } = unsafe { &mut *core };
    core.frame_update();
    let paint = core
        .render_position(id)
        .and_then(|position| crate::decoration::text_paint(core, position))
        .unwrap_or(crate::decoration::TextPaint {
            lines: Vec::new(),
            shadows: Vec::new(),
            mark: None,
            mark_color: Rgba::TRANSPARENT,
            mark_size: 0.0,
            mark_y: 0.0,
            gaps: Vec::new(),
            stroke_width: 0.0,
            stroke_color: Rgba::TRANSPARENT,
            highlights: Vec::new(),
        });
    text.highlights = paint
        .highlights
        .iter()
        .map(|span| SnTextSpan {
            kind: span.kind,
            x: span.x,
            y: span.y,
            width: span.width,
            height: span.height,
            color: span.color.into(),
        })
        .collect();
    text.lines = paint
        .lines
        .iter()
        .map(|line| SnTextLine {
            kind: line.kind,
            over_text: line.over_text,
            skip: line.skip,
            round: line.round,
            color: line.color.into(),
            rect: line.rect,
            dash: line.dash,
            phase: line.phase,
            center: line.center,
            band: line.band,
            dilation: line.dilation,
            thickness: line.thickness,
        })
        .collect();
    text.shadows = paint
        .shadows
        .iter()
        .map(|shadow| SnShadow {
            x: shadow.x,
            y: shadow.y,
            blur: shadow.blur,
            spread: 0.0,
            color: shadow.color.into(),
            inset: false,
        })
        .collect();
    text.mark = paint.mark.unwrap_or_default();
    text.gaps.clear();
    text.gap_sizes.clear();
    if let Some(Paint::Text { text: content, .. }) = core
        .render_position(id)
        .and_then(|position| core.rendered().get(position))
        .map(|node| &node.paint)
    {
        text.gaps.extend(
            paint
                .gaps
                .iter()
                .map(|&(at, _)| content[..at as usize].encode_utf16().count() as u32),
        );
        text.gap_sizes
            .extend(paint.gaps.iter().map(|&(_, gap)| gap));
    }
    SnTextPaint {
        lines: text.lines.as_ptr(),
        line_count: text.lines.len(),
        shadows: text.shadows.as_ptr(),
        shadow_count: text.shadows.len(),
        mark: SnStr::of(&text.mark),
        mark_color: paint.mark_color.into(),
        mark_size: paint.mark_size,
        mark_y: paint.mark_y,
        gaps: text.gaps.as_ptr(),
        gap_sizes: text.gap_sizes.as_ptr(),
        gap_count: text.gaps.len(),
        stroke_width: paint.stroke_width,
        stroke_color: paint.stroke_color.into(),
        highlights: text.highlights.as_ptr(),
        highlight_count: text.highlights.len(),
    }
}

#[derive(Default)]
pub(crate) struct PaintBuffers {
    shadows: Vec<SnShadow>,
    layers: Vec<SnLayer>,
    stops: Vec<SnStop>,
    filters: Vec<SnFilter>,
    edges: Vec<SnEdge>,
    shapes: Vec<crate::layout::EdgeShape>,
    holes: Vec<[f32; 4]>,
    clips: Vec<[f32; 4]>,
}

pub(crate) fn table_shapes(
    table: &crate::layout::TablePaint,
    shift: [f32; 2],
    shapes: &mut Vec<crate::layout::EdgeShape>,
    holes: &mut Vec<[f32; 4]>,
    clips: &mut Vec<[f32; 4]>,
) {
    for edge in &table.edges {
        edge.shapes(shift, shapes);
    }
    holes.extend(
        table
            .holes
            .iter()
            .map(|&hole| crate::layout::snap_rect(hole, shift)),
    );
    clips.extend(
        table
            .clips
            .iter()
            .map(|&clip| crate::layout::snap_rect(clip, shift)),
    );
}

pub(crate) fn paint_of(
    core: &mut Core,
    buffers: &mut PaintBuffers,
    id: u32,
    shift: [f32; 2],
    snapped: Option<[f32; 2]>,
) -> SnPaint {
    let PaintBuffers {
        shadows,
        layers,
        stops,
        filters,
        edges,
        shapes,
        holes,
        clips,
    } = buffers;
    shadows.clear();
    layers.clear();
    stops.clear();
    filters.clear();
    edges.clear();
    shapes.clear();
    holes.clear();
    clips.clear();
    let empty = SnPaint {
        shadows: shadows.as_ptr(),
        shadow_count: 0,
        layers: layers.as_ptr(),
        layer_count: 0,
        filters: filters.as_ptr(),
        filter_count: 0,
        backdrop: filters.as_ptr(),
        backdrop_count: 0,
        area: [0.0; 4],
        edges: edges.as_ptr(),
        edge_count: 0,
        holes: std::ptr::null(),
        hole_count: 0,
        clips: std::ptr::null(),
        clip_count: 0,
        border_image: SnBorderImage::NONE,
    };
    let Some(mut frame) = core.frame(id).or_else(|| {
        (id & crate::layout::SYNTHETIC != 0 || core.member(id).is_some())
            .then(|| core.render_node(id))
            .flatten()
            .map(|node| node.frame)
    }) else {
        return empty;
    };
    let layout = [frame.width, frame.height];
    if let Some([width, height]) = snapped {
        frame.width = width;
        frame.height = height;
    }
    let mut area = [0.0; 4];
    if let Some(table) = core.table_paint(id) {
        if let Some(grid) = table.area {
            area = grid;
            frame.width = grid[2];
            frame.height = grid[3];
        }
        table_shapes(table, shift, shapes, holes, clips);
        edges.extend(shapes.iter().map(|edge| SnEdge {
            kind: edge.kind,
            rect: edge.rect,
            width: edge.width,
            intervals: edge.intervals,
            color: edge.color.into(),
        }));
    }
    let (holes, hole_count) = (holes.as_ptr(), holes.len());
    let (clips, clip_count) = (clips.as_ptr(), clips.len());
    let Some(node) = core.render_node(id) else {
        return empty;
    };
    let padding = node.padding;
    let Some(style) = core.style(node.style_of) else {
        return empty;
    };
    let current = style.color;
    let paint = &style.paint;
    shadows.extend(
        paint
            .shadows
            .iter()
            .map(|shadow| shadow_of(shadow, current)),
    );
    let no_shadow = SnShadow {
        x: 0.0,
        y: 0.0,
        blur: 0.0,
        spread: 0.0,
        color: Rgba::TRANSPARENT.into(),
        inset: false,
    };
    let to_host = |filter: &paint::Filter| SnFilter {
        kind: filter.kind,
        amount: filter.amount,
        shadow: filter
            .shadow
            .map_or(no_shadow, |shadow| shadow_of(&shadow, current)),
        matrix: paint::filter_matrix(filter).unwrap_or(paint::IDENTITY_COLORS),
    };
    let svg_step = |filter: &crate::vector::GroupFilter, size| SnFilter {
        kind: SN_FILTER_SVG,
        amount: filter.reach(size),
        shadow: no_shadow,
        matrix: paint::IDENTITY_COLORS,
    };
    match core.filter_steps(id) {
        Some((steps, size)) if core.member(id).is_some() => {
            filters.extend(steps.into_iter().map(|step| svg_step(step, size)));
        }
        Some((steps, size)) => {
            let mut steps = steps.into_iter();
            filters.extend(paint.filters.iter().filter_map(|filter| match filter.url {
                Some(_) => steps.next().map(|step| svg_step(step, size)),
                None => Some(to_host(filter)),
            }));
        }
        None if paint.filters.iter().any(|filter| filter.url.is_some()) => {}
        None => filters.extend(paint.filters.iter().map(to_host)),
    }
    let filter_count = filters.len();
    filters.extend(paint.backdrop.iter().map(to_host));
    let border = [0, 1, 2, 3].map(|side| style.border(side));
    let boxes = [
        [0.0, 0.0, frame.width, frame.height],
        [
            border[3],
            border[0],
            frame.width - border[1] - border[3],
            frame.height - border[0] - border[2],
        ],
        [
            border[3] + padding[3],
            border[0] + padding[0],
            frame.width - border[1] - border[3] - padding[1] - padding[3],
            frame.height - border[0] - border[2] - padding[0] - padding[2],
        ],
    ];
    let cycle = |count: usize, at: usize| at % count.max(1);
    let mut ranges = Vec::new();
    let shown = if !style.print_exact && core.prints(id) {
        0
    } else {
        paint.images.len()
    };
    let scroller = core.is_scroll_container(node.node);
    for (at, image) in paint.images.iter().take(shown).enumerate() {
        let origin_box = usize::from(paint.origins[cycle(paint.origins.len(), at)].min(2));
        let mut origin = boxes[origin_box];
        let mut clip = paint.clips[cycle(paint.clips.len(), at)];
        match paint.attachments[cycle(paint.attachments.len(), at)] {
            paint::FIXED => origin = core.viewport_origin(node.node),
            paint::LOCAL if scroller => {
                let (x, y) = core.scroll_offset(node.node);
                let [left, top, width, height] = boxes[1];
                let area = [
                    left + node.origin[0] - x,
                    top + node.origin[1] - y,
                    width.max(node.content[0]),
                    height.max(node.content[1]),
                ];
                let inset = match origin_box {
                    0 => [-border[0], -border[1], -border[2], -border[3]],
                    1 => [0.0; 4],
                    _ => padding,
                };
                origin = [
                    area[0] + inset[3],
                    area[1] + inset[0],
                    area[2] - inset[1] - inset[3],
                    area[3] - inset[0] - inset[2],
                ];
                if clip == 0 {
                    clip = 1;
                }
            }
            _ => {}
        }
        let [x, y] = paint.positions[cycle(paint.positions.len(), at)];
        let size = paint.sizes[cycle(paint.sizes.len(), at)];
        let (size_mode, fit, explicit) = match size {
            paint::Size::Cover => (1, Some(true), [None, None]),
            paint::Size::Contain => (2, Some(false), [None, None]),
            paint::Size::Explicit(w, h) => (0, None, [w, h]),
        };
        let explicit = [0, 1].map(|axis| explicit[axis].map(|len| len.resolve(origin[2 + axis])));
        let repeat = paint.repeats[cycle(paint.repeats.len(), at)];
        let (tile, step) = paint::tile(origin, [x, y], explicit, fit, repeat, None);
        let start = stops.len();
        let mut layer = SnLayer {
            origin,
            position: [x.px, x.pct, y.px, y.pct],
            size_mode,
            size: explicit.map(|value| value.unwrap_or(-1.0)),
            tile,
            step,
            repeat,
            clip,
            blend: paint.blends[cycle(paint.blends.len(), at)],
            pixelated: style.svg.image_rendering >= 2,
            ..SnLayer::NONE
        };
        match image {
            paint::Image::None => {
                layer.origin = [0.0; 4];
                layer.size = [-1.0; 2];
                layer.tile = [0.0; 4];
                layer.step = [0.0; 2];
            }
            paint::Image::Url(url) => {
                layer.kind = 1;
                layer.url = SnStr::of(url);
                layer.unoriented = style.svg.image_orientation == 1 && core.is_readable(url);
            }
            paint::Image::Set(set) => {
                layer.kind = 1;
                layer.url = SnStr::of(&set.url);
                layer.resolution = set.resolution;
                layer.unoriented = style.svg.image_orientation == 1 && core.is_readable(&set.url);
            }
            paint::Image::Gradient(gradient) => {
                let placed = paint::place_gradient(gradient, [tile[2], tile[3]], current);
                layer.kind = placed.kind;
                layer.start = placed.start;
                layer.end = placed.end;
                layer.center = placed.center;
                layer.radius = placed.radius;
                layer.angle = placed.angle;
                stops.extend(placed.stops.into_iter().map(|(color, offset)| SnStop {
                    color: color.into(),
                    offset,
                }));
            }
        }
        ranges.push((start, stops.len() - start));
        layers.push(layer);
    }
    let image = &paint.border_image;
    let mut border_image = SnBorderImage::NONE;
    let border_stops = stops.len();
    if shown > 0 && image.source != paint::Image::None {
        let outset =
            [0, 1, 2, 3].map(|side| image.outset[side].resolve(border[side], 0.0).unwrap_or(0.0));
        let edge = |value: f32, axis: usize| crate::device::snap(value + shift[axis]);
        let [left, top] = [edge(-outset[3], 0), edge(-outset[0], 1)];
        let area = [
            left,
            top,
            edge(layout[0] + outset[1], 0) - left,
            edge(layout[1] + outset[2], 1) - top,
        ];
        let size = [area[2], area[3]];
        let gradient = matches!(image.source, paint::Image::Gradient(_));
        border_image = SnBorderImage {
            area,
            slice: image.slice.map(|(value, _)| value),
            percent: image.slice.map(|(_, pct)| u8::from(pct)),
            fill: image.fill,
            widths: [0, 1, 2, 3].map(|side| {
                let basis = size[usize::from(side % 2 == 0)];
                match image.width[side].resolve(border[side], basis) {
                    Some(width) => width,
                    None if gradient => border[side],
                    None => -1.0,
                }
            }),
            repeat: image.repeat,
            scale: crate::device::scale(),
            layer: SnLayer {
                tile: [0.0, 0.0, size[0], size[1]],
                step: size,
                pixelated: style.svg.image_rendering >= 2,
                ..SnLayer::NONE
            },
        };
        let layer = &mut border_image.layer;
        match &image.source {
            paint::Image::None => {}
            paint::Image::Url(url) => {
                layer.kind = 1;
                layer.url = SnStr::of(url);
                layer.unoriented = style.svg.image_orientation == 1 && core.is_readable(url);
            }
            paint::Image::Set(set) => {
                layer.kind = 1;
                layer.url = SnStr::of(&set.url);
                layer.resolution = set.resolution;
                layer.unoriented = style.svg.image_orientation == 1 && core.is_readable(&set.url);
            }
            paint::Image::Gradient(gradient) => {
                let placed = paint::place_gradient(gradient, size, current);
                layer.kind = placed.kind;
                layer.start = placed.start;
                layer.end = placed.end;
                layer.center = placed.center;
                layer.radius = placed.radius;
                layer.angle = placed.angle;
                stops.extend(placed.stops.into_iter().map(|(color, offset)| SnStop {
                    color: color.into(),
                    offset,
                }));
            }
        }
    }
    for (layer, (start, count)) in layers.iter_mut().zip(ranges) {
        layer.stops = stops[start..].as_ptr();
        layer.stop_count = count;
    }
    border_image.layer.stops = stops[border_stops..].as_ptr();
    border_image.layer.stop_count = stops.len() - border_stops;
    SnPaint {
        shadows: shadows.as_ptr(),
        shadow_count: shadows.len(),
        layers: layers.as_ptr(),
        layer_count: layers.len(),
        filters: filters.as_ptr(),
        filter_count,
        backdrop: filters[filter_count..].as_ptr(),
        backdrop_count: filters.len() - filter_count,
        area,
        edges: edges.as_ptr(),
        edge_count: edges.len(),
        holes,
        hole_count,
        clips,
        clip_count,
        border_image,
    }
}

/// # Safety
/// `image` must point to a border image from `sn_core_paint`, and `out` to room for nine
/// pieces of 14 floats: the source rect in the image's natural units, the destination rect,
/// the tile size, the first tile's origin, and the step between tiles. `width` and `height`
/// are the image's natural size. Returns the number of pieces written.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_border_image_pieces(
    image: *const SnBorderImage,
    width: f32,
    height: f32,
    out: *mut f32,
) -> usize {
    let image = unsafe { &*image };
    let size = [height, width, height, width];
    let slice: [f32; 4] = std::array::from_fn(|side| {
        let value = if image.percent[side] != 0 {
            image.slice[side] / 100.0 * size[side]
        } else {
            image.slice[side]
        };
        value.min(size[side])
    });
    let scale = if image.scale > 0.0 { image.scale } else { 1.0 };
    let widths: [f32; 4] = std::array::from_fn(|side| {
        let width = if image.widths[side] < 0.0 {
            slice[side]
        } else {
            image.widths[side]
        };
        width * scale
    });
    let area = image.area.map(|value| (value * scale).round());
    let pieces = paint::border_image_pieces(
        [width, height],
        slice,
        image.fill,
        paint::snap_edge_widths(widths, area),
        area,
        image.repeat,
    );
    let out = unsafe { std::slice::from_raw_parts_mut(out, 9 * 14) };
    for (piece, chunk) in pieces.iter().zip(out.chunks_mut(14)) {
        chunk[..4].copy_from_slice(&piece.source);
        let device = [
            piece.dest.as_slice(),
            &piece.tile,
            &piece.start,
            &piece.step,
        ]
        .concat();
        for (to, value) in chunk[4..].iter_mut().zip(device) {
            *to = value / scale;
        }
    }
    pieces.len()
}

/// # Safety
/// `layer` must point to a layer from `sn_core_paint`, and `out` to six writable floats: the
/// anchor tile's rect, then the step between tiles on each axis, which is 0 when the axis does
/// not repeat. `width` and `height` are the image's natural size, negative where it has none,
/// and `ratio` its natural aspect ratio, or 0 when it has none.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_layer_tile(
    layer: *const SnLayer,
    width: f32,
    height: f32,
    ratio: f32,
    out: *mut f32,
) {
    let layer = unsafe { &*layer };
    let [x_px, x_pct, y_px, y_pct] = layer.position;
    let fit = match layer.size_mode {
        1 => Some(true),
        2 => Some(false),
        _ => None,
    };
    let (tile, step) = paint::tile(
        layer.origin,
        [
            crate::values::Len {
                px: x_px,
                pct: x_pct,
                expr: 0,
            },
            crate::values::Len {
                px: y_px,
                pct: y_pct,
                expr: 0,
            },
        ],
        layer.size.map(|value| (value >= 0.0).then_some(value)),
        fit,
        layer.repeat,
        Some(crate::svg_image::Intrinsic {
            width: (width >= 0.0).then_some(width / layer.resolution),
            height: (height >= 0.0).then_some(height / layer.resolution),
            ratio: (ratio > 0.0).then_some(ratio),
        }),
    );
    let out = unsafe { std::slice::from_raw_parts_mut(out, 6) };
    out[..4].copy_from_slice(&tile);
    out[4..].copy_from_slice(&step);
}

pub(crate) fn svg_path(
    list: &crate::vector::DisplayList,
    shape: &crate::vector::Shape,
) -> SnSvgPath {
    let verbs = list.verbs(shape);
    let points = list.points(shape);
    SnSvgPath {
        verbs: verbs.as_ptr(),
        verb_count: verbs.len(),
        points: points.as_ptr(),
        point_count: points.len() / 2,
        transform: shape.transform,
        rule: shape.rule,
    }
}

fn svg_paint(
    paint: Option<&crate::vector::Paint>,
    stops: &[SnStop],
    bitmaps: &[crate::vector::Bitmap],
) -> SnSvgPaint {
    use crate::vector::{Paint, span};
    let mut out = SnSvgPaint {
        kind: SN_SVG_PAINT_NONE,
        color: Rgba::TRANSPARENT.into(),
        start: [0.0; 2],
        end: [0.0; 2],
        radius: 0.0,
        start_radius: 0.0,
        transform: paint::IDENTITY_AFFINE,
        spread: 0,
        stops: stops.as_ptr(),
        stop_count: 0,
        pixels: std::ptr::null(),
        pixel_width: 0,
        pixel_height: 0,
    };
    match paint {
        None => {}
        Some(Paint::Color(color)) => {
            out.kind = SN_SVG_PAINT_COLOR;
            out.color = (*color).into();
        }
        Some(Paint::Linear {
            start,
            end,
            transform,
            spread,
            stops: range,
        }) => {
            out.kind = SN_SVG_PAINT_LINEAR;
            out.start = *start;
            out.end = *end;
            out.transform = *transform;
            out.spread = *spread;
            out.stops = stops[span(*range)].as_ptr();
            out.stop_count = range.1;
        }
        Some(Paint::Radial {
            focal,
            center,
            radius,
            focal_radius,
            transform,
            spread,
            stops: range,
        }) => {
            out.kind = SN_SVG_PAINT_RADIAL;
            out.start = *focal;
            out.end = *center;
            out.radius = *radius;
            out.start_radius = *focal_radius;
            out.transform = *transform;
            out.spread = *spread;
            out.stops = stops[span(*range)].as_ptr();
            out.stop_count = range.1;
        }
        Some(Paint::Pattern { tile, transform }) => {
            let tile = &bitmaps[*tile];
            out.kind = SN_SVG_PAINT_PATTERN;
            out.transform = *transform;
            out.pixels = tile.pixels.as_ptr();
            out.pixel_width = tile.width;
            out.pixel_height = tile.height;
        }
    }
    out
}

/// # Safety
/// `policy`, `directive`, and `url` must be valid. Checks `url` against a load policy snapshot
/// (the document URL on the first line, then one `E` or `R` line per policy with a directive name
/// and its effective sources) and returns 1 when an enforced policy blocks the load, plus 2 when any
/// policy is violated, so the host can report it later outside layout.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_csp_check(policy: SnStr, directive: SnStr, url: SnStr) -> u32 {
    let policy = unsafe { policy.to_string() };
    let directive = unsafe { directive.to_string() };
    let url = unsafe { url.to_string() };
    crate::csp::check(&policy, &directive, &url)
}

/// # Safety
/// `program` must be valid, `table` must point to `len` readable bytes, and `out` to `capacity`
/// writable colors. Resolves a font palette program from the `*` font settings entry against the
/// font's CPAL table and writes the palette's colors as 0xRRGGBBAA. Returns the number of colors,
/// or 0 when the table can't be read or the colors don't fit.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_font_palette(
    program: SnStr,
    table: *const u8,
    len: usize,
    out: *mut u32,
    capacity: usize,
) -> usize {
    if table.is_null() || out.is_null() {
        return 0;
    }
    let program = unsafe { program.to_string() };
    let table = unsafe { std::slice::from_raw_parts(table, len) };
    let Some(colors) = crate::palette::colors(&program, table) else {
        return 0;
    };
    if colors.len() > capacity {
        return 0;
    }
    unsafe { std::ptr::copy_nonoverlapping(colors.as_ptr(), out, colors.len()) };
    colors.len()
}

/// The dashes or dots of a rounded dashed or dotted border, laid along its center path the way
/// Skia measures and dashes it. `kind` is 0 when the border draws solid, 1 for dashes, and 2 for
/// dots. `data` holds `len` floats: each piece is a point count followed by that many x, y pairs,
/// a polyline for a dash or a single center for a dot. It stays valid until the next call on the
/// same thread.
#[repr(C)]
pub struct SnRoundedDashes {
    pub kind: u8,
    pub data: *const f32,
    pub len: usize,
}

thread_local! {
    static ROUNDED_DASHES: std::cell::RefCell<Vec<f32>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// # Safety
/// `rect` must point to four floats (x, y, width, height of the border's center path) and `radii`
/// to eight (the path's corner radii, x then y, from the top left clockwise), in units that
/// `scale` turns into device pixels. `thickness` is the side's border width in the same units.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_rounded_dashes(
    dotted: bool,
    thickness: f32,
    rect: *const f32,
    radii: *const f32,
    scale: f32,
) -> SnRoundedDashes {
    let rect = unsafe { std::ptr::read(rect.cast::<[f32; 4]>()) };
    let radii = unsafe { std::ptr::read(radii.cast::<[f32; 8]>()) };
    let Some(dashes) = paint::rounded_dashes(dotted, thickness, rect, radii, scale) else {
        return SnRoundedDashes {
            kind: 0,
            data: std::ptr::null(),
            len: 0,
        };
    };
    ROUNDED_DASHES.with_borrow_mut(|data| {
        data.clear();
        for piece in &dashes.pieces {
            data.push(piece.len() as f32);
            data.extend(piece.iter().flatten());
        }
        SnRoundedDashes {
            kind: if dashes.round { 2 } else { 1 },
            data: data.as_ptr(),
            len: data.len(),
        }
    })
}

/// # Safety
/// `widths` and `colors` must point to four values each and `styles` to four bytes, in top,
/// right, bottom, left order; `colors` are ARGB and `styles` use the render node's border style
/// codes. Returns whether Chromium clips the straight dashed or dotted `side` to its corner
/// miters, which it does only where an adjacent side differs in color or style.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_dashed_side_clips(
    side: u8,
    widths: *const f32,
    styles: *const u8,
    colors: *const u32,
) -> bool {
    let four = |pointer: *const f32| unsafe { std::ptr::read(pointer.cast::<[f32; 4]>()) };
    paint::dashed_side_clips(
        usize::from(side),
        four(widths),
        unsafe { std::ptr::read(styles.cast::<[u8; 4]>()) },
        unsafe { std::ptr::read(colors.cast::<[u32; 4]>()) },
    )
}

/// A straight dashed or dotted border side as Chromium strokes it: a line from `from` to `to`,
/// `width` wide, dashed by `intervals` with butt caps (`kind` 1), round caps (`kind` 2), or solid
/// (`kind` 0), plus up to two filled `dots` (x, y, width, height) that pin dots to the ends.
#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct SnBorderLine {
    pub from: [f32; 2],
    pub to: [f32; 2],
    pub width: f32,
    pub intervals: [f32; 2],
    pub kind: u8,
    pub dot_count: u8,
    pub dots: [[f32; 4]; 2],
}

/// # Safety
/// `out` must point to a writable `SnBorderLine`. `rect` is the side's strip of the border box
/// (left, top, right, bottom) in units that `scale` turns into device pixels; the result is in
/// the same units. Returns false when the side draws nothing.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_border_line(
    dotted: bool,
    rect: *const f32,
    horizontal: bool,
    scale: f32,
    out: *mut SnBorderLine,
) -> bool {
    let rect = unsafe { std::slice::from_raw_parts(rect, 4) };
    let Some(line) = paint::border_line(
        dotted,
        [rect[0], rect[1], rect[2], rect[3]],
        horizontal,
        scale,
    ) else {
        return false;
    };
    let mut result = SnBorderLine {
        from: line.from,
        to: line.to,
        width: line.width,
        intervals: line.dash.map_or([0.0; 2], |dash| dash.intervals),
        kind: line.dash.map_or(0, |dash| if dash.round { 2 } else { 1 }),
        dot_count: line.dots.len() as u8,
        ..SnBorderLine::default()
    };
    for (slot, dot) in result.dots.iter_mut().zip(line.dots) {
        *slot = dot;
    }
    unsafe { out.write(result) };
    true
}

/// # Safety
/// `core` must be live. The result stays valid until the next call on `core`. Commands are in
/// paint order; every path transform maps path coordinates into the node's border box. An image
/// command draws `pixels`, premultiplied RGBA rows of `pixel_width` by `pixel_height`, into `rect`
/// (x, y, width, height in the border box). A picture command draws the image at the URL in `text`
/// into `rect` through `path.transform`, fitted by `align` (0 for `none`, then `xMinYMin` through
/// `xMaxYMax` row by row) and `slice`. A text command draws the string in `text` in `font` through
/// `path.transform`, with its baseline starting at `rect[0]`, `rect[1]`, filled with `paint` and
/// stroked `width` wide with `stroke_paint`, each in `path.transform` coordinates like a shape's
/// paint, and skipped when its kind is none. A pattern paint tiles `pixels`, premultiplied RGBA rows
/// of `pixel_width` by `pixel_height`, with `transform` mapping tile pixels into the paint's
/// coordinates; the tile already holds the paint's opacity. `key` matches the node's `svg` field, and is 0 when the node draws no SVG.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_svg(core: *mut SnCore, id: u32) -> SnSvg {
    let SnCore {
        core,
        svg_commands,
        svg_clips,
        svg_stops,
        ..
    } = unsafe { &mut *core };
    core.frame_update();
    let key = core.svg_key(id);
    if let Some((list, commands, origin)) = core.run_drawing(id) {
        return export_svg(
            Some(list),
            &commands,
            origin,
            key,
            svg_commands,
            svg_clips,
            svg_stops,
        );
    }
    let list = core.drawing(id);
    let commands = list.map_or(&[][..], |list| &list.commands);
    export_svg(
        list,
        commands,
        [0.0, 0.0],
        key,
        svg_commands,
        svg_clips,
        svg_stops,
    )
}

/// # Safety
/// `core` must be live. The result stays valid until the next call on `core`. Draws the `svg`
/// element `id` into a `width` by `height` box, whether or not it is rendered, so that a host
/// can turn it into an image. `count` is 0 when `id` is not an `svg` element.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_svg_image(
    core: *mut SnCore,
    id: u32,
    width: f32,
    height: f32,
) -> SnSvg {
    let SnCore {
        core,
        svg_commands,
        svg_clips,
        svg_stops,
        svg_image,
        ..
    } = unsafe { &mut *core };
    let list = core.svg_image(id, [width, height]);
    let key = u64::from(list.is_some());
    *svg_image = list.unwrap_or_default();
    export_svg(
        Some(svg_image),
        &svg_image.commands,
        [0.0, 0.0],
        key,
        svg_commands,
        svg_clips,
        svg_stops,
    )
}

pub(crate) fn export_svg(
    list: Option<&crate::vector::DisplayList>,
    commands: &[crate::vector::Command],
    origin: [f32; 2],
    key: u64,
    svg_commands: &mut Vec<SnSvgCommand>,
    svg_clips: &mut Vec<SnSvgPath>,
    svg_stops: &mut Vec<SnStop>,
) -> SnSvg {
    use crate::vector::{Command, concat, span};
    svg_commands.clear();
    svg_clips.clear();
    svg_stops.clear();
    let Some(list) = list else {
        return SnSvg {
            commands: svg_commands.as_ptr(),
            count: 0,
            key: 0,
        };
    };
    let shift = [1.0, 0.0, 0.0, 1.0, -origin[0], -origin[1]];
    let moved = |transform: &paint::Affine| concat(&shift, transform);
    svg_stops.extend(list.stops.iter().map(|(color, offset)| SnStop {
        color: (*color).into(),
        offset: *offset,
    }));
    svg_clips.extend(list.clips.iter().map(|shape| SnSvgPath {
        transform: moved(&shape.transform),
        ..svg_path(list, shape)
    }));
    let empty_path = SnSvgPath {
        verbs: list.verbs.as_ptr(),
        verb_count: 0,
        points: list.points.as_ptr(),
        point_count: 0,
        transform: shift,
        rule: 0,
    };
    let blank = SnSvgCommand {
        kind: SN_SVG_POP,
        node: u32::MAX,
        path: empty_path,
        paint: svg_paint(None, svg_stops, &list.bitmaps),
        width: 0.0,
        cap: 0,
        join: 0,
        miter: 4.0,
        dashes: list.dashes.as_ptr(),
        dash_count: 0,
        dash_offset: 0.0,
        opacity: 1.0,
        clips: svg_clips.as_ptr(),
        clip_count: 0,
        rect: [0.0; 4],
        pixels: std::ptr::null(),
        pixel_width: 0,
        pixel_height: 0,
        text: std::ptr::null(),
        text_len: 0,
        align: 0,
        slice: false,
        font: SnFont {
            family: SnStr::of(""),
            size: 0.0,
            weight: 400,
            italic: false,
            letter_spacing: 0.0,
            line_height: -1.0,
            numeric: 0,
            features: SnStr::of(""),
        },
        stroke_paint: svg_paint(None, svg_stops, &list.bitmaps),
    };
    let push = |opacity: f32, clips: (usize, usize)| SnSvgCommand {
        kind: SN_SVG_PUSH,
        opacity,
        clips: svg_clips[span(clips)].as_ptr(),
        clip_count: clips.1,
        ..blank
    };
    let mut groups: Vec<usize> = Vec::new();
    for command in commands {
        let mut out = blank;
        match command {
            Command::Fill { node, shape, paint } => {
                out.kind = SN_SVG_FILL;
                out.node = *node;
                out.path = svg_path(list, shape);
                out.path.transform = moved(&shape.transform);
                out.paint = svg_paint(Some(paint), svg_stops, &list.bitmaps);
            }
            Command::Stroke {
                node,
                shape,
                paint,
                stroke,
            } => {
                let dashes = &list.dashes[span(stroke.dashes)];
                out.kind = SN_SVG_STROKE;
                out.node = *node;
                out.path = svg_path(list, shape);
                out.path.transform = moved(&shape.transform);
                out.paint = svg_paint(Some(paint), svg_stops, &list.bitmaps);
                out.width = stroke.width;
                out.cap = stroke.cap;
                out.join = stroke.join;
                out.miter = stroke.miter;
                out.dashes = dashes.as_ptr();
                out.dash_count = dashes.len();
                out.dash_offset = stroke.offset;
            }
            Command::Push { opacity, clips } => out = push(*opacity, *clips),
            Command::Pop => {}
            Command::Group { effect, .. } => {
                for &clips in &effect.clips {
                    svg_commands.push(push(1.0, clips));
                }
                let faded = effect.opacity < 1.0;
                if faded {
                    svg_commands.push(push(effect.opacity, (list.clips.len(), 0)));
                }
                groups.push(effect.clips.len() + usize::from(faded));
                continue;
            }
            Command::End => {
                for _ in 0..groups.pop().unwrap_or(0) {
                    svg_commands.push(blank);
                }
                continue;
            }
            Command::Image { node, rect, bitmap } => {
                let bitmap = &list.bitmaps[*bitmap];
                out.kind = SN_SVG_IMAGE;
                out.node = *node;
                out.rect = [rect[0] - origin[0], rect[1] - origin[1], rect[2], rect[3]];
                out.pixels = bitmap.pixels.as_ptr();
                out.pixel_width = bitmap.width;
                out.pixel_height = bitmap.height;
            }
            Command::Shape { .. } | Command::Foreign { .. } => continue,
            Command::Text {
                fill: None,
                stroke: None,
                ..
            } => continue,
            Command::Text {
                node,
                run,
                transform,
                fill,
                stroke,
            } => {
                let run = &list.runs[*run];
                out.kind = SN_SVG_TEXT;
                out.node = *node;
                out.rect = [run.x, run.y, run.width, run.ascent + run.descent];
                out.path.transform = moved(
                    &run.paint
                        .or(run.local)
                        .map_or(*transform, |local| concat(transform, &local)),
                );
                out.text = run.text.as_ptr();
                out.text_len = run.text.len();
                out.font.family = SnStr::of(&run.family);
                out.font.size = run.size;
                out.font.weight = run.weight;
                out.font.italic = run.italic;
                out.font.letter_spacing = run.letter_spacing;
                out.font.features = SnStr::of(&run.features);
                out.paint = svg_paint(fill.as_ref(), svg_stops, &list.bitmaps);
                if let Some((paint, width)) = stroke {
                    out.stroke_paint = svg_paint(Some(paint), svg_stops, &list.bitmaps);
                    out.width = *width;
                }
            }
            Command::Picture {
                node,
                rect,
                transform,
                picture,
            } => {
                let picture = &list.pictures[*picture];
                out.kind = SN_SVG_PICTURE;
                out.node = *node;
                out.rect = *rect;
                out.path.transform = moved(transform);
                out.text = picture.href.as_ptr();
                out.text_len = picture.href.len();
                out.align = picture.align;
                out.slice = picture.slice;
                out.path.rule = if picture.pixelated {
                    crate::vector::ALIASED
                } else {
                    0
                };
            }
        }
        svg_commands.push(out);
    }
    SnSvg {
        commands: svg_commands.as_ptr(),
        count: svg_commands.len(),
        key,
    }
}

/// # Safety
/// `core` must be live. The result stays valid until the next call on `core`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_a11y_tree(core: *mut SnCore) -> SnBytes {
    let core = unsafe { &mut *core };
    let accessibility = core.core.accessibility();
    crate::a11y::wire::tree(accessibility, &mut core.bytes);
    SnBytes {
        ptr: core.bytes.as_ptr(),
        len: core.bytes.len(),
    }
}

/// # Safety
/// `core` must be live. The result stays valid until the next call on `core`. The first call
/// returns every node; later calls return the nodes added or changed and the IDs removed since.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_a11y_changes(core: *mut SnCore) -> SnBytes {
    let core = unsafe { &mut *core };
    let diff = core.core.accessibility_changes();
    crate::a11y::wire::diff(core.core.accessibility(), &diff, &mut core.bytes);
    SnBytes {
        ptr: core.bytes.as_ptr(),
        len: core.bytes.len(),
    }
}

/// # Safety
/// `core` must be live. The result stays valid until the next call on `core`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_a11y_focus_order(core: *mut SnCore) -> SnIds {
    let core = unsafe { &mut *core };
    core.ids = core.core.focus_order();
    SnIds {
        ptr: core.ids.as_ptr(),
        len: core.ids.len(),
        valid: true,
    }
}

/// # Safety
/// `core` must be live and `key` must point to `len` readable bytes. Returns the ID of the next
/// (or previous) node in tree order that matches the element type `key` (one of
/// `sn_core_a11y_find_keys`), or 0 when none does.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_a11y_find(
    core: *mut SnCore,
    start: u32,
    key: SnStr,
    forwards: bool,
) -> u32 {
    let core = unsafe { &mut *core };
    let key = unsafe { key.to_string() };
    core.core
        .accessibility()
        .find(start, &key.to_ascii_uppercase(), forwards)
        .unwrap_or(0)
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_core_a11y_find_keys() -> SnStr {
    SnStr::of(crate::a11y::search::KEYS)
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_core_a11y_role_name(role: u8) -> SnStr {
    SnStr::of(crate::a11y::wire::role_name(role))
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_broken_image() -> SnStr {
    SnStr::of(crate::parts::BROKEN_IMAGE)
}

pub type SnWake = unsafe extern "C" fn(context: *mut c_void);

#[repr(C)]
pub struct SnDelivery {
    pub port: u32,
    pub json: SnStr,
    pub data: SnBytes,
    pub ports: *const u32,
    pub count: usize,
}

struct WakeContext(usize);

static DELIVERED: std::sync::Mutex<Option<HashMap<u32, crate::ports::Message>>> =
    std::sync::Mutex::new(None);

/// # Safety
/// `wake` must stay callable with `context`, from any thread, until `sn_ports_detach`
/// returns for the returned runtime or for `parent`, which detaches its children too. It runs while the router is locked, so it must only
/// schedule work and never call back into `sn_ports_*`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_ports_attach(wake: SnWake, context: *mut c_void, parent: u32) -> u32 {
    let context = WakeContext(context as usize);
    crate::ports::with(|router| {
        router.attach(
            Box::new(move || unsafe { wake(context.0 as *mut c_void) }),
            (parent != 0).then_some(parent),
        )
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_char_upright(ch: u32) -> bool {
    char::from_u32(ch).is_some_and(crate::svg_text::is_upright)
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_ports_wake(runtime: u32) {
    crate::ports::with(|router| router.wake(runtime));
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_ports_detach(runtime: u32) {
    crate::ports::with(|router| router.detach(runtime));
    if let Ok(mut delivered) = DELIVERED.lock()
        && let Some(map) = delivered.as_mut()
    {
        map.remove(&runtime);
    }
}

/// # Safety
/// `out` must point to two writable `u32`s.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_ports_channel(runtime: u32, out: *mut u32) {
    let (first, second) = crate::ports::with(|router| router.channel(runtime));
    unsafe {
        *out = first;
        *out.add(1) = second;
    }
}

/// # Safety
/// `name` must be valid.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_ports_join(runtime: u32, name: SnStr) -> u32 {
    let name = unsafe { name.to_string() };
    crate::ports::with(|router| router.join(runtime, &name))
}

/// # Safety
/// `json` and `data` must be valid, and `ports` must point to `count` ids.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_ports_post(
    runtime: u32,
    port: u32,
    json: SnStr,
    data: SnBytes,
    ports: *const u32,
    count: usize,
) -> bool {
    let json = unsafe { json.to_string() };
    let data = if data.ptr.is_null() {
        Vec::new()
    } else {
        unsafe { std::slice::from_raw_parts(data.ptr, data.len) }.to_vec()
    };
    let ports = if ports.is_null() {
        Vec::new()
    } else {
        unsafe { std::slice::from_raw_parts(ports, count) }.to_vec()
    };
    crate::ports::with(|router| router.post(runtime, port, json, data, ports))
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_ports_start(runtime: u32, port: u32) {
    crate::ports::with(|router| router.start(runtime, port));
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_ports_close(runtime: u32, port: u32) {
    crate::ports::with(|router| router.close(runtime, port));
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_ports_transfer(from: u32, port: u32, to: u32) -> bool {
    crate::ports::with(|router| router.transfer(from, port, to))
}

/// # Safety
/// `out` must be writable. What it points to stays valid until the next `sn_ports_next` or
/// `sn_ports_detach` for `runtime`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_ports_next(runtime: u32, out: *mut SnDelivery) -> bool {
    let Some(message) = crate::ports::with(|router| router.next(runtime)) else {
        return false;
    };
    let Ok(mut delivered) = DELIVERED.lock() else {
        return false;
    };
    let map = delivered.get_or_insert_with(HashMap::default);
    map.insert(runtime, message);
    let Some(message) = map.get(&runtime) else {
        return false;
    };
    unsafe {
        *out = SnDelivery {
            port: message.port,
            json: SnStr::of(&message.json),
            data: SnBytes {
                ptr: message.data.as_ptr(),
                len: message.data.len(),
            },
            ports: message.ports.as_ptr(),
            count: message.ports.len(),
        };
    }
    true
}

#[repr(C)]
pub struct SnBlob {
    pub kind: SnStr,
    pub data: SnBytes,
}

thread_local! {
    static READ_BLOB: std::cell::RefCell<Option<crate::ports::Blob>> = const { std::cell::RefCell::new(None) };
}

/// # Safety
/// `url`, `kind`, and `data` must be valid.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_blobs_register(
    runtime: u32,
    url: SnStr,
    kind: SnStr,
    data: SnBytes,
) -> bool {
    let url = unsafe { url.to_string() };
    let kind = unsafe { kind.to_string() };
    let bytes = if data.ptr.is_null() {
        Vec::new()
    } else {
        unsafe { std::slice::from_raw_parts(data.ptr, data.len) }.to_vec()
    };
    crate::ports::with(|router| router.register_blob(runtime, &url, kind, bytes))
}

/// # Safety
/// `url` must be valid.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_blobs_revoke(url: SnStr) {
    let url = unsafe { url.to_string() };
    crate::ports::with(|router| router.revoke_blob(&url));
}

/// # Safety
/// `url` must be valid and `out` writable. What `out` points to stays valid until the next
/// `sn_blobs_read` on the same thread.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_blobs_read(url: SnStr, out: *mut SnBlob) -> bool {
    let url = unsafe { url.to_string() };
    let found = crate::ports::with(|router| router.blob(&url));
    READ_BLOB.with(|slot| {
        let mut slot = slot.borrow_mut();
        *slot = found;
        let Some(blob) = slot.as_ref() else {
            return false;
        };
        unsafe {
            *out = SnBlob {
                kind: SnStr::of(&blob.kind),
                data: SnBytes {
                    ptr: blob.bytes.as_ptr(),
                    len: blob.bytes.len(),
                },
            };
        }
        true
    })
}

pub struct SnPathSink {
    builder: tiny_skia::PathBuilder,
}

pub type SnTextPath = extern "C" fn(
    context: *mut c_void,
    text: SnStr,
    font: *const SnFont,
    rtl: bool,
    sink: *mut SnPathSink,
) -> SnMeasured;

struct HostGlyphs {
    context: usize,
    callback: SnTextPath,
}

impl crate::canvas::text::GlyphSource for HostGlyphs {
    fn run(&self, request: &crate::canvas::text::TextRequest) -> crate::canvas::text::GlyphRun {
        let family = crate::canvas::text::host_family(request.font);
        let mut features = Vec::new();
        if !request.kerning {
            features.push("kern=0".to_owned());
        }
        if request.font.caps != 0 {
            features.push(format!("^{}", request.font.caps));
        }
        if request.font.stretch != 100.0 {
            features.push(format!(
                "wdth:{}",
                crate::values::serialize_number(request.font.stretch)
            ));
        }
        let features = features.join(",");
        let font = SnFont {
            family: SnStr::of(&family),
            size: request.font.size,
            weight: request.font.weight,
            italic: request.font.italic || request.font.oblique,
            letter_spacing: request.letter_spacing,
            line_height: -1.0,
            numeric: 0,
            features: SnStr::of(&features),
        };
        let mut sink = SnPathSink {
            builder: tiny_skia::PathBuilder::new(),
        };
        let measured = (self.callback)(
            self.context as *mut c_void,
            SnStr::of(request.text),
            &font,
            request.rtl,
            &mut sink,
        );
        crate::canvas::text::GlyphRun {
            advance: measured.width,
            path: sink.builder.finish(),
            ascent: measured.ascent,
            descent: measured.descent,
        }
    }
}

#[repr(C)]
pub struct SnCanvasInfo {
    pub width: u32,
    pub height: u32,
    pub version: u64,
}

thread_local! {
    static CANVAS_RESULT: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_canvas_set_text(callback: SnTextPath, context: *mut c_void) {
    crate::canvas::text::set_source(std::sync::Arc::new(HostGlyphs {
        context: context as usize,
        callback,
    }));
}

/// # Safety
/// `codec`'s callbacks must be safe to call from any thread for the life of the process.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_canvas_set_codec(codec: crate::canvas::codec::SnImageCodec) {
    crate::canvas::codec::install(codec);
}

/// # Safety
/// `sink` must be the sink passed to an image codec callback, and `data` must point to `len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_image_sink_fill(
    sink: *mut crate::canvas::codec::SnImageSink,
    width: u32,
    height: u32,
    data: *const u8,
    len: usize,
) {
    let (Some(sink), false) = (unsafe { sink.as_mut() }, data.is_null()) else {
        return;
    };
    crate::canvas::codec::fill(sink, width, height, unsafe {
        std::slice::from_raw_parts(data, len)
    });
}

/// # Safety
/// `commands` must point to `count` numbers, `strings` to `string_count` strings, and `data` must be valid.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_canvas_run(
    commands: *const f64,
    count: usize,
    strings: *const SnStr,
    string_count: usize,
    data: SnBytes,
) -> SnBytes {
    let commands = if commands.is_null() {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(commands, count) }
    };
    let owned: Vec<String> = if strings.is_null() {
        Vec::new()
    } else {
        unsafe { std::slice::from_raw_parts(strings, string_count) }
            .iter()
            .map(|text| unsafe { text.to_string() })
            .collect()
    };
    let borrowed: Vec<&str> = owned.iter().map(String::as_str).collect();
    let data = if data.ptr.is_null() {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(data.ptr, data.len) }
    };
    let result = crate::canvas::run(commands, &borrowed, data);
    CANVAS_RESULT.with(|slot| {
        let mut slot = slot.borrow_mut();
        *slot = result;
        SnBytes {
            ptr: slot.as_ptr(),
            len: slot.len(),
        }
    })
}

/// # Safety
/// `out` must be null or point to writable memory for one `SnCanvasInfo`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_canvas_info(id: u32, out: *mut SnCanvasInfo) -> bool {
    let Some(info) = crate::canvas::info(id) else {
        return false;
    };
    if !out.is_null() {
        unsafe {
            *out = SnCanvasInfo {
                width: info.width,
                height: info.height,
                version: info.version,
            };
        }
    }
    true
}

/// # Safety
/// `target` must point to `len` writable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_canvas_read(id: u32, target: *mut u8, len: usize) -> u64 {
    if target.is_null() {
        return 0;
    }
    let target = unsafe { std::slice::from_raw_parts_mut(target, len) };
    crate::canvas::read(id, target).map_or(0, |info| info.version)
}

/// # Safety
/// `pixels` must point to `height` rows of `stride` bytes of premultiplied RGBA.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_canvas_put_image(
    id: u32,
    width: u32,
    height: u32,
    pixels: *const u8,
    stride: usize,
) -> u32 {
    if pixels.is_null() {
        return 0;
    }
    let bytes = unsafe { std::slice::from_raw_parts(pixels, stride * height as usize) };
    crate::canvas::put_image(id, width, height, bytes, stride)
}

#[repr(C)]
pub struct SnImageSize {
    pub natural_width: f32,
    pub natural_height: f32,
    pub width: f32,
    pub height: f32,
    pub ratio: f32,
}

fn bytes_of<'a>(data: *const u8, len: usize) -> &'a [u8] {
    if data.is_null() || len == 0 {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(data, len) }
    }
}

/// # Safety
/// `data` must point to `len` readable bytes and `out` to one writable `SnImageSize`. Returns
/// false when `data` isn't an SVG document. `natural_width` and `natural_height` are what
/// `naturalWidth` and `naturalHeight` report; `width` and `height` are the document's own size,
/// or -1 where it has none, and `ratio` its aspect ratio, or 0 when it has none.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_svg_size(data: *const u8, len: usize, out: *mut SnImageSize) -> bool {
    let Some(intrinsic) = crate::svg_image::intrinsic(bytes_of(data, len)) else {
        return false;
    };
    let [natural_width, natural_height] = intrinsic.natural();
    if !out.is_null() {
        unsafe {
            *out = SnImageSize {
                natural_width,
                natural_height,
                width: intrinsic.width.unwrap_or(-1.0),
                height: intrinsic.height.unwrap_or(-1.0),
                ratio: intrinsic.ratio.unwrap_or(0.0),
            };
        }
    }
    true
}

/// # Safety
/// `data` must point to `len` readable bytes and `target` to `pixel_width * pixel_height * 4`
/// writable bytes. Draws the SVG document in `data` as an image whose concrete object size is
/// `width` by `height`, into `pixel_width` by `pixel_height` premultiplied RGBA pixels. Returns
/// false when `data` isn't an SVG document.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_svg_render(
    data: *const u8,
    len: usize,
    width: f32,
    height: f32,
    pixel_width: u32,
    pixel_height: u32,
    target: *mut u8,
) -> bool {
    if target.is_null() {
        return false;
    }
    let Some(pixmap) = crate::svg_image::render(
        bytes_of(data, len),
        [width, height],
        [pixel_width, pixel_height],
    ) else {
        return false;
    };
    let target = unsafe { std::slice::from_raw_parts_mut(target, pixmap.data().len()) };
    target.copy_from_slice(pixmap.data());
    true
}

/// # Safety
/// `sink` must be the sink that the core passed to the text callback.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_path_move(sink: *mut SnPathSink, x: f32, y: f32) {
    if let Some(sink) = unsafe { sink.as_mut() } {
        sink.builder.move_to(x, y);
    }
}

/// # Safety
/// `sink` must be the sink that the core passed to the text callback.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_path_line(sink: *mut SnPathSink, x: f32, y: f32) {
    if let Some(sink) = unsafe { sink.as_mut() } {
        sink.builder.line_to(x, y);
    }
}

/// # Safety
/// `sink` must be the sink that the core passed to the text callback.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_path_quad(sink: *mut SnPathSink, cx: f32, cy: f32, x: f32, y: f32) {
    if let Some(sink) = unsafe { sink.as_mut() } {
        sink.builder.quad_to(cx, cy, x, y);
    }
}

/// # Safety
/// `sink` must be the sink that the core passed to the text callback.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_path_cubic(
    sink: *mut SnPathSink,
    c1x: f32,
    c1y: f32,
    c2x: f32,
    c2y: f32,
    x: f32,
    y: f32,
) {
    if let Some(sink) = unsafe { sink.as_mut() } {
        sink.builder.cubic_to(c1x, c1y, c2x, c2y, x, y);
    }
}

/// # Safety
/// `sink` must be the sink that the core passed to the text callback.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_path_close(sink: *mut SnPathSink) {
    if let Some(sink) = unsafe { sink.as_mut() } {
        sink.builder.close();
    }
}

pub struct SnCodec(crate::codec::Codec, &'static str);

#[unsafe(no_mangle)]
pub extern "C" fn sn_codec_new(format: u32, decompress: bool) -> *mut SnCodec {
    let format = match format {
        0 => crate::codec::Format::Gzip,
        1 => crate::codec::Format::Deflate,
        _ => crate::codec::Format::DeflateRaw,
    };
    let codec = crate::codec::Codec::new(format, decompress);
    Box::into_raw(Box::new(SnCodec(codec, "")))
}

/// # Safety
/// `codec` comes from `sn_codec_new`, and `input` points to `length` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_codec_push(
    codec: *mut SnCodec,
    input: *const u8,
    length: usize,
    finish: bool,
) -> usize {
    let codec = unsafe { &mut *codec };
    let input = if length == 0 {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(input, length) }
    };
    match codec.0.push(input, finish) {
        Ok(()) => codec.0.output.len(),
        Err(error) => {
            codec.1 = error.0;
            usize::MAX
        }
    }
}

/// # Safety
/// `codec` comes from `sn_codec_new`; the bytes stay valid until the next push.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_codec_output(codec: *const SnCodec) -> *const u8 {
    unsafe { &*codec }.0.output.as_ptr()
}

/// # Safety
/// `codec` comes from `sn_codec_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_codec_error(codec: *const SnCodec) -> SnStr {
    SnStr::of(unsafe { &*codec }.1)
}

/// # Safety
/// `codec` comes from `sn_codec_new` and isn't used afterward.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_codec_free(codec: *mut SnCodec) {
    drop(unsafe { Box::from_raw(codec) });
}

/// # Safety
/// `core` must be live. Lays the document out for print on paper of `width` by `height` with
/// `margins` (top, right, bottom, left), until `sn_core_end_print`. `scope` is a frame's root
/// to print only that frame, or `u32::MAX` for the whole document.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_begin_print(
    core: *mut SnCore,
    width: f32,
    height: f32,
    margins: *const f32,
    scope: u32,
) {
    let core = unsafe { &mut *core };
    let margins = unsafe { std::slice::from_raw_parts(margins, 4) };
    core.core.begin_print(
        crate::page::Paper {
            size: [width, height],
            margins: [margins[0], margins[1], margins[2], margins[3]],
        },
        (scope != u32::MAX).then_some(scope),
    );
}

#[repr(C)]
pub struct SnPrintRoot {
    pub node: u32,
    pub x: f32,
    pub y: f32,
}

/// # Safety
/// `core` must be live and printing. When only a frame prints, the node of that frame's root
/// element, which the host draws alone, and where that node's origin sits in the stacked print
/// layout. Otherwise `node` is `u32::MAX` and the host draws the whole tree.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_print_root(core: *mut SnCore) -> SnPrintRoot {
    let core = unsafe { &mut *core };
    core.core.update();
    match core.core.print_root() {
        Some((node, [x, y])) => SnPrintRoot { node, x, y },
        None => SnPrintRoot {
            node: u32::MAX,
            x: 0.0,
            y: 0.0,
        },
    }
}

/// # Safety
/// `core` must be live and printing. The whole print tree, as if to an empty renderer, for a
/// host that draws the pages apart from its screen views. Until `sn_core_end_print`,
/// `sn_core_pieces` answers for this tree. Valid until the next call on `core`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_print_changes(core: *mut SnCore) -> SnChanges {
    let SnCore {
        core,
        frames,
        screen_frames,
        ..
    } = unsafe { &mut *core };
    if screen_frames.is_none() {
        *screen_frames = Some(std::mem::take(frames));
    }
    frames.collect(core);
    SnChanges {
        nodes: frames.nodes.as_ptr(),
        count: frames.nodes.len(),
        removed: frames.removed.as_ptr(),
        removed_count: frames.removed.len(),
    }
}

/// # Safety
/// `core` must be live. Seven floats per page: its top in the stacked print layout, its width
/// and height, and its top, right, bottom, and left margins. Valid until the next call on `core`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_page_geometry(core: *mut SnCore) -> SnFloats {
    let core = unsafe { &mut *core };
    core.floats = core.core.page_geometry().into_iter().flatten().collect();
    SnFloats {
        ptr: core.floats.as_ptr(),
        len: core.floats.len(),
    }
}

/// # Safety
/// `core` must be live. The nodes that repeat on every page. Valid until the next call on `core`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_page_repeats(core: *mut SnCore) -> SnIds {
    let core = unsafe { &mut *core };
    core.ids = core.core.page_repeats();
    SnIds {
        ptr: core.ids.as_ptr(),
        len: core.ids.len(),
        valid: true,
    }
}

/// # Safety
/// `core` must be live. The text of each page's margin boxes, placed in page coordinates. Valid
/// until the next call on `core`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_page_margins(core: *mut SnCore) -> SnPageMargins {
    let core = unsafe { &mut *core };
    core.margins = core.core.page_margins();
    core.sn_margins = core
        .margins
        .iter()
        .map(|margin| {
            let color = margin.style.text.fill_color.resolve(margin.style.color);
            SnPageMargin {
                page: margin.page as u32,
                x: margin.x,
                y: margin.y,
                width: margin.width,
                height: margin.height,
                baseline: margin.baseline,
                text: SnStr::of(&margin.text),
                font: font_of(&margin.style),
                color: if margin.style.print_exact {
                    color
                } else {
                    economy_text(color)
                }
                .into(),
            }
        })
        .collect();
    SnPageMargins {
        ptr: core.sn_margins.as_ptr(),
        len: core.sn_margins.len(),
    }
}

/// # Safety
/// `core` must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_core_end_print(core: *mut SnCore) {
    let core = unsafe { &mut *core };
    if let Some(frames) = core.screen_frames.take() {
        core.frames = frames;
    }
    core.core.end_print();
}
