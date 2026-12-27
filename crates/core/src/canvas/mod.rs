pub mod codec;
pub mod image;
pub mod path;
pub mod text;

use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};

use tiny_skia::{
    BlendMode, Color, FillRule, FilterQuality, GradientStop, IntSize, LineCap, LineJoin,
    LinearGradient, Mask, Paint, Path, PathBuilder, Pattern, Pixmap, PixmapMut, PixmapPaint, Point,
    PremultipliedColorU8, RadialGradient, Rect, Shader, SpreadMode, Stroke, StrokeDash,
    SweepGradient, Transform,
};

use crate::paint::Filter;
use path::CanvasPath;
use text::{FontSpec, GlyphRun, TextRequest};

pub mod op {
    pub const TARGET: u32 = 1;
    pub const SAVE: u32 = 2;
    pub const RESTORE: u32 = 3;
    pub const RESET: u32 = 4;
    pub const TRANSFORM: u32 = 5;
    pub const ALPHA: u32 = 6;
    pub const COMPOSITE: u32 = 7;
    pub const STYLE: u32 = 8;
    pub const LINE_WIDTH: u32 = 9;
    pub const LINE_CAP: u32 = 10;
    pub const LINE_JOIN: u32 = 11;
    pub const MITER: u32 = 12;
    pub const DASH: u32 = 13;
    pub const DASH_OFFSET: u32 = 14;
    pub const SHADOW: u32 = 15;
    pub const FONT: u32 = 16;
    pub const TEXT: u32 = 17;
    pub const SMOOTHING: u32 = 18;
    pub const FILTER: u32 = 19;
    pub const BEGIN: u32 = 20;
    pub const MOVE: u32 = 21;
    pub const LINE: u32 = 22;
    pub const QUAD: u32 = 23;
    pub const CUBIC: u32 = 24;
    pub const ARC: u32 = 25;
    pub const ARC_TO: u32 = 26;
    pub const ELLIPSE: u32 = 27;
    pub const RECT: u32 = 28;
    pub const ROUND_RECT: u32 = 29;
    pub const CLOSE: u32 = 30;
    pub const SCRATCH: u32 = 31;
    pub const SCRATCH_END: u32 = 32;
    pub const PATH_MATRIX: u32 = 33;
    pub const PATH_DATA: u32 = 34;
    pub const FILL: u32 = 40;
    pub const STROKE: u32 = 41;
    pub const CLIP: u32 = 42;
    pub const FILL_RECT: u32 = 43;
    pub const STROKE_RECT: u32 = 44;
    pub const CLEAR_RECT: u32 = 45;
    pub const FILL_TEXT: u32 = 46;
    pub const STROKE_TEXT: u32 = 47;
    pub const DRAW_IMAGE: u32 = 48;
    pub const DRAW_CANVAS: u32 = 49;
    pub const PUT_IMAGE_DATA: u32 = 50;
    pub const RESIZE: u32 = 51;
    pub const DESTROY: u32 = 52;
    pub const RELEASE: u32 = 53;
    pub const SHOW: u32 = 54;
    pub const CREATE: u32 = 60;
    pub const GET_IMAGE_DATA: u32 = 61;
    pub const MEASURE: u32 = 62;
    pub const PARSE_FONT: u32 = 63;
    pub const IN_PATH: u32 = 64;
    pub const IN_STROKE: u32 = 65;
    pub const ENCODE: u32 = 66;
    pub const DECODE: u32 = 67;
    pub const SNAPSHOT: u32 = 68;
    pub const IMAGE_SNAPSHOT: u32 = 69;
    pub const IMAGE_FROM_DATA: u32 = 70;
    pub const PARSE_COLOR: u32 = 72;
    pub const PARSE_FILTER: u32 = 73;
    pub const FONT_STORE: u32 = 80;
    pub const FONT_CHECK: u32 = 81;
    pub const FONT_RESERVE: u32 = 82;
    pub const FONT_RELEASE: u32 = 83;
    pub const FONT_LOCAL: u32 = 84;
}

const COMPOSITES: [BlendMode; 26] = [
    BlendMode::SourceOver,
    BlendMode::SourceIn,
    BlendMode::SourceOut,
    BlendMode::SourceAtop,
    BlendMode::DestinationOver,
    BlendMode::DestinationIn,
    BlendMode::DestinationOut,
    BlendMode::DestinationAtop,
    BlendMode::Plus,
    BlendMode::Source,
    BlendMode::Xor,
    BlendMode::Multiply,
    BlendMode::Screen,
    BlendMode::Overlay,
    BlendMode::Darken,
    BlendMode::Lighten,
    BlendMode::ColorDodge,
    BlendMode::ColorBurn,
    BlendMode::HardLight,
    BlendMode::SoftLight,
    BlendMode::Difference,
    BlendMode::Exclusion,
    BlendMode::Hue,
    BlendMode::Saturation,
    BlendMode::Color,
    BlendMode::Luminosity,
];

type Draw<'a> = dyn Fn(&mut PixmapMut, BlendMode, f32, Option<&Mask>) + 'a;

const MAX_SIDE: u32 = 16_384;
const MAX_AREA: u64 = 268_435_456;
const RUN_CACHE: usize = 1024;

fn is_unbounded(op: u8) -> bool {
    matches!(op, 1 | 2 | 5 | 7 | 9)
}

#[derive(Clone)]
enum Style {
    Color(Color),
    Linear(Point, Point, Vec<GradientStop>),
    Radial(Point, f32, Point, f32, Vec<GradientStop>),
    Conic(f32, Point, Vec<GradientStop>),
    Pattern(Arc<Pixmap>, u8, Transform),
}

#[derive(Clone)]
struct State {
    transform: Transform,
    fill: Style,
    stroke: Style,
    alpha: f32,
    op: u8,
    line_width: f32,
    cap: LineCap,
    join: LineJoin,
    miter: f32,
    dash: Vec<f32>,
    dash_offset: f32,
    shadow: [f32; 7],
    font: FontSpec,
    align: u8,
    baseline: u8,
    rtl: bool,
    letter_spacing: f32,
    word_spacing: f32,
    kerning: bool,
    smoothing: bool,
    quality: u8,
    filters: Vec<Filter>,
    clip: Option<Arc<Mask>>,
}

impl Default for State {
    fn default() -> Self {
        Self {
            transform: Transform::identity(),
            fill: Style::Color(Color::BLACK),
            stroke: Style::Color(Color::BLACK),
            alpha: 1.0,
            op: 0,
            line_width: 1.0,
            cap: LineCap::Butt,
            join: LineJoin::Miter,
            miter: 10.0,
            dash: Vec::new(),
            dash_offset: 0.0,
            shadow: [0.0; 7],
            font: FontSpec::default(),
            align: 0,
            baseline: 0,
            rtl: false,
            letter_spacing: 0.0,
            word_spacing: 0.0,
            kerning: true,
            smoothing: true,
            quality: 0,
            filters: Vec::new(),
            clip: None,
        }
    }
}

impl State {
    fn quality(&self) -> FilterQuality {
        match (self.smoothing, self.quality) {
            (false, _) => FilterQuality::Nearest,
            (true, 2) => FilterQuality::Bicubic,
            _ => FilterQuality::Bilinear,
        }
    }

    fn stroke(&self) -> Stroke {
        let dash = if self.dash.is_empty() {
            None
        } else {
            StrokeDash::new(self.dash.clone(), self.dash_offset)
        };
        Stroke {
            width: self.line_width,
            miter_limit: self.miter,
            line_cap: self.cap,
            line_join: self.join,
            dash,
        }
    }

    fn has_shadow(&self) -> bool {
        self.shadow[6] > 0.0
            && (self.shadow[0] != 0.0 || self.shadow[1] != 0.0 || self.shadow[2] > 0.0)
    }
}

pub struct Canvas {
    pixmap: Option<Arc<Pixmap>>,
    width: u32,
    height: u32,
    state: State,
    stack: Vec<State>,
    path: CanvasPath,
    scratch: CanvasPath,
    scratching: bool,
    pub version: u64,
}

fn allocate(width: u32, height: u32) -> Option<Pixmap> {
    if width == 0
        || height == 0
        || width > MAX_SIDE
        || height > MAX_SIDE
        || u64::from(width) * u64::from(height) > MAX_AREA
    {
        return None;
    }
    Pixmap::new(width, height)
}

fn shader(style: &Style, alpha: f32, quality: FilterQuality) -> Option<Shader<'_>> {
    let mut shader = match style {
        Style::Color(color) => {
            let mut color = *color;
            color.apply_opacity(alpha);
            return Some(Shader::SolidColor(color));
        }
        Style::Linear(start, end, stops) => {
            if stops.is_empty() || start == end {
                return None;
            }
            LinearGradient::new(
                *start,
                *end,
                stops.clone(),
                SpreadMode::Pad,
                Transform::identity(),
            )?
        }
        Style::Radial(start, r0, end, r1, stops) => {
            if stops.is_empty() || (start == end && r0 == r1) {
                return None;
            }
            RadialGradient::new(
                *start,
                *r0,
                *end,
                *r1,
                stops.clone(),
                SpreadMode::Pad,
                Transform::identity(),
            )?
        }
        Style::Conic(angle, center, stops) => {
            if stops.is_empty() {
                return None;
            }
            SweepGradient::new(
                *center,
                0.0,
                360.0,
                stops.clone(),
                SpreadMode::Pad,
                Transform::from_rotate_at(angle.to_degrees(), center.x, center.y),
            )?
        }
        Style::Pattern(image, _, transform) => Pattern::new(
            image.as_ref().as_ref(),
            SpreadMode::Repeat,
            quality,
            1.0,
            *transform,
        ),
    };
    shader.apply_opacity(alpha);
    Some(shader)
}

fn merge(clip: Option<&Mask>, extent: Option<&Mask>) -> Option<Mask> {
    let (clip, extent) = (clip?, extent?);
    let mut out = clip.clone();
    for (value, other) in out.data_mut().iter_mut().zip(extent.data()) {
        *value = ((u16::from(*value) * u16::from(*other) + 127) / 255) as u8;
    }
    Some(out)
}

fn color_at(values: &[f64]) -> Color {
    let channel = |index: usize| values.get(index).copied().unwrap_or(0.0).clamp(0.0, 1.0) as f32;
    Color::from_rgba(channel(0), channel(1), channel(2), channel(3)).unwrap_or(Color::BLACK)
}

impl Canvas {
    fn new(width: u32, height: u32) -> Self {
        Self {
            pixmap: allocate(width, height).map(Arc::new),
            width,
            height,
            state: State::default(),
            stack: Vec::new(),
            path: CanvasPath::default(),
            scratch: CanvasPath::default(),
            scratching: false,
            version: 1,
        }
    }

    fn reset(&mut self, width: u32, height: u32) {
        let version = self.version + 1;
        *self = Self::new(width, height);
        self.version = version;
    }

    fn building(&mut self) -> &mut CanvasPath {
        if self.scratching {
            &mut self.scratch
        } else {
            &mut self.path
        }
    }

    fn user_path(&self, scratch: bool) -> Option<Path> {
        if scratch {
            return self.scratch.path();
        }
        let inverse = self.state.transform.invert()?;
        self.path.path()?.transform(inverse)
    }

    fn device_path(&self, scratch: bool) -> Option<Path> {
        if scratch {
            self.scratch.path()?.transform(self.state.transform)
        } else {
            self.path.path()
        }
    }

    fn pattern_extent(&self, style: &Style) -> Option<Mask> {
        let Style::Pattern(image, repeat, transform) = style else {
            return None;
        };
        if *repeat == 0 {
            return None;
        }
        let far = 1.0e7;
        let (width, height) = (image.width() as f32, image.height() as f32);
        let rect = match repeat {
            1 => Rect::from_ltrb(-far, 0.0, far, height),
            2 => Rect::from_ltrb(0.0, -far, width, far),
            _ => Rect::from_ltrb(0.0, 0.0, width, height),
        }?;
        let mut mask = Mask::new(self.width, self.height)?;
        mask.fill_path(
            &PathBuilder::from_rect(rect),
            FillRule::Winding,
            true,
            self.state.transform.pre_concat(*transform),
        );
        Some(mask)
    }

    fn shadow_of(&self, layer: &Pixmap) -> Option<Pixmap> {
        let [dx, dy, blur, r, g, b, a] = self.state.shadow;
        let mut tinted = image::tint(layer, [r, g, b, a])?;
        image::blur(&mut tinted, blur / 2.0);
        image::shift(&tinted, dx, dy)
    }

    fn composite(&mut self, draw: &Draw) {
        self.version += 1;
        let state = &self.state;
        let blend = COMPOSITES[usize::from(state.op)];
        if !state.has_shadow() && state.filters.is_empty() && !is_unbounded(state.op) {
            if let Some(pixmap) = self.pixmap.as_mut().map(Arc::make_mut) {
                draw(
                    &mut pixmap.as_mut(),
                    blend,
                    state.alpha,
                    state.clip.as_deref(),
                );
            }
            return;
        }
        let Some(mut layer) = Pixmap::new(self.width.max(1), self.height.max(1)) else {
            return;
        };
        draw(&mut layer.as_mut(), BlendMode::SourceOver, 1.0, None);
        image::apply_filters(&mut layer, &state.filters);
        let shadow = if state.has_shadow() {
            self.shadow_of(&layer)
        } else {
            None
        };
        let state = &self.state;
        let Some(pixmap) = self.pixmap.as_mut().map(Arc::make_mut) else {
            return;
        };
        let paint = PixmapPaint {
            opacity: state.alpha,
            blend_mode: blend,
            quality: FilterQuality::Nearest,
        };
        let clip = state.clip.as_deref();
        if let Some(shadow) = shadow {
            pixmap.draw_pixmap(0, 0, shadow.as_ref(), &paint, Transform::identity(), clip);
        }
        pixmap.draw_pixmap(0, 0, layer.as_ref(), &paint, Transform::identity(), clip);
    }

    fn fill_user(&mut self, user: Path, rule: FillRule, stroke_style: bool) {
        let style = if stroke_style {
            self.state.stroke.clone()
        } else {
            self.state.fill.clone()
        };
        let extent = self.pattern_extent(&style);
        let transform = self.state.transform;
        let quality = self.state.quality();
        self.composite(&|target, blend, alpha, clip| {
            let Some(shader) = shader(&style, alpha, quality) else {
                return;
            };
            let paint = Paint {
                shader,
                blend_mode: blend,
                ..Paint::default()
            };
            let merged = merge(clip, extent.as_ref());
            target.fill_path(
                &user,
                &paint,
                rule,
                transform,
                merged.as_ref().or(extent.as_ref()).or(clip),
            );
        });
    }

    fn stroke_user(&mut self, user: Path) {
        let style = self.state.stroke.clone();
        let extent = self.pattern_extent(&style);
        let transform = self.state.transform;
        let quality = self.state.quality();
        let stroke = self.state.stroke();
        self.composite(&|target, blend, alpha, clip| {
            let Some(shader) = shader(&style, alpha, quality) else {
                return;
            };
            let paint = Paint {
                shader,
                blend_mode: blend,
                ..Paint::default()
            };
            let merged = merge(clip, extent.as_ref());
            target.stroke_path(
                &user,
                &paint,
                &stroke,
                transform,
                merged.as_ref().or(extent.as_ref()).or(clip),
            );
        });
    }

    fn clear_rect(&mut self, rect: Rect) {
        self.version += 1;
        let transform = self.state.transform;
        let clip = self.state.clip.clone();
        let Some(pixmap) = self.pixmap.as_mut().map(Arc::make_mut) else {
            return;
        };
        let paint = Paint {
            shader: Shader::SolidColor(Color::TRANSPARENT),
            blend_mode: BlendMode::Clear,
            ..Paint::default()
        };
        pixmap.fill_path(
            &PathBuilder::from_rect(rect),
            &paint,
            FillRule::Winding,
            transform,
            clip.as_deref(),
        );
    }

    fn clip(&mut self, user: Option<Path>, rule: FillRule) {
        let Some(mut mask) = self
            .state
            .clip
            .as_deref()
            .cloned()
            .or_else(|| Mask::new(self.width.max(1), self.height.max(1)))
        else {
            return;
        };
        let transform = self.state.transform;
        match (&user, self.state.clip.is_some()) {
            (Some(path), true) => mask.intersect_path(path, rule, false, transform),
            (Some(path), false) => mask.fill_path(path, rule, false, transform),
            (None, _) => mask.clear(),
        }
        self.state.clip = Some(Arc::new(mask));
    }

    fn draw_image(&mut self, image: Arc<Pixmap>, source: [f32; 4], target: [f32; 4]) {
        let [mut sx, mut sy, mut sw, mut sh] = source;
        let [mut dx, mut dy, mut dw, mut dh] = target;
        if sw < 0.0 {
            sx += sw;
            sw = -sw;
        }
        if sh < 0.0 {
            sy += sh;
            sh = -sh;
        }
        if dw < 0.0 {
            dx += dw;
            dw = -dw;
        }
        if dh < 0.0 {
            dy += dh;
            dh = -dh;
        }
        if sw == 0.0 || sh == 0.0 || dw == 0.0 || dh == 0.0 {
            return;
        }
        let (scale_x, scale_y) = (dw / sw, dh / sh);
        let (width, height) = (image.width() as f32, image.height() as f32);
        let left = sx.max(0.0);
        let top = sy.max(0.0);
        let right = (sx + sw).min(width);
        let bottom = (sy + sh).min(height);
        if right <= left || bottom <= top {
            return;
        }
        let pattern = Transform::from_row(
            scale_x,
            0.0,
            0.0,
            scale_y,
            dx - sx * scale_x,
            dy - sy * scale_y,
        );
        let Some(rect) = Rect::from_ltrb(
            dx + (left - sx) * scale_x,
            dy + (top - sy) * scale_y,
            dx + (right - sx) * scale_x,
            dy + (bottom - sy) * scale_y,
        ) else {
            return;
        };
        let path = PathBuilder::from_rect(rect);
        let transform = self.state.transform;
        let quality = self.state.quality();
        self.composite(&|target, blend, alpha, clip| {
            let paint = Paint {
                shader: Pattern::new(
                    image.as_ref().as_ref(),
                    SpreadMode::Pad,
                    quality,
                    alpha,
                    pattern,
                ),
                blend_mode: blend,
                ..Paint::default()
            };
            target.fill_path(&path, &paint, FillRule::Winding, transform, clip);
        });
    }

    fn put_image_data(&mut self, data: &[u8], values: &[f64]) {
        let [width, height, dx, dy, dirty_x, dirty_y, dirty_w, dirty_h] =
            std::array::from_fn(|index| values.get(index).copied().unwrap_or(0.0));
        let (mut left, mut top, mut right, mut bottom) =
            (dirty_x, dirty_y, dirty_x + dirty_w, dirty_y + dirty_h);
        if left > right {
            std::mem::swap(&mut left, &mut right);
        }
        if top > bottom {
            std::mem::swap(&mut top, &mut bottom);
        }
        let left = left.max(0.0).floor() as i64;
        let top = top.max(0.0).floor() as i64;
        let right = right.min(width).ceil() as i64;
        let bottom = bottom.min(height).ceil() as i64;
        let (dx, dy) = (dx.trunc() as i64, dy.trunc() as i64);
        let (canvas_width, canvas_height) = (i64::from(self.width), i64::from(self.height));
        let row_width = width as i64;
        self.version += 1;
        let Some(pixmap) = self.pixmap.as_mut().map(Arc::make_mut) else {
            return;
        };
        let pixels = pixmap.pixels_mut();
        for y in top..bottom {
            let ty = y + dy;
            if ty < 0 || ty >= canvas_height {
                continue;
            }
            for x in left..right {
                let tx = x + dx;
                if tx < 0 || tx >= canvas_width {
                    continue;
                }
                let from = ((y * row_width + x) * 4) as usize;
                let Some(source) = data.get(from..from + 4) else {
                    continue;
                };
                let alpha = u16::from(source[3]);
                let scale = |channel: u8| ((u16::from(channel) * alpha + 127) / 255) as u8;
                pixels[(ty * canvas_width + tx) as usize] = PremultipliedColorU8::from_rgba(
                    scale(source[0]),
                    scale(source[1]),
                    scale(source[2]),
                    source[3],
                )
                .unwrap_or(PremultipliedColorU8::TRANSPARENT);
            }
        }
    }

    fn get_image_data(&self, values: &[f64]) -> Vec<u8> {
        let [sx, sy, sw, sh] =
            std::array::from_fn(|index| values.get(index).copied().unwrap_or(0.0) as i64);
        let (width, height) = (sw.unsigned_abs() as usize, sh.unsigned_abs() as usize);
        let (left, top) = (sx.min(sx + sw), sy.min(sy + sh));
        let mut out = vec![0_u8; width * height * 4];
        let Some(pixmap) = self.pixmap.as_ref() else {
            return out;
        };
        let pixels = pixmap.pixels();
        let (canvas_width, canvas_height) = (i64::from(self.width), i64::from(self.height));
        for row in 0..height as i64 {
            let y = top + row;
            if y < 0 || y >= canvas_height {
                continue;
            }
            for column in 0..width as i64 {
                let x = left + column;
                if x < 0 || x >= canvas_width {
                    continue;
                }
                let at = ((row * width as i64 + column) * 4) as usize;
                out[at..at + 4].copy_from_slice(&image::unpremultiply(
                    pixels[(y * canvas_width + x) as usize],
                ));
            }
        }
        out
    }

    fn info(&self) -> Info {
        Info {
            width: self.width,
            height: self.height,
            version: self.version,
        }
    }

    fn snapshot(&self, values: &[f64]) -> Option<Pixmap> {
        snapshot_of(self.pixmap.as_ref()?, values)
    }
}

fn snapshot_of(source: &Pixmap, values: &[f64]) -> Option<Pixmap> {
    let [sx, sy, sw, sh, dw, dh, flip, quality] =
        std::array::from_fn(|index| values.get(index).copied().unwrap_or(0.0) as f32);
    let mut out = allocate(dw.round() as u32, dh.round() as u32)?;
    if sw == 0.0 || sh == 0.0 {
        return Some(out);
    }
    let (scale_x, scale_y) = (dw / sw, dh / sh);
    let mut transform =
        Transform::from_row(scale_x, 0.0, 0.0, scale_y, -sx * scale_x, -sy * scale_y);
    if flip != 0.0 {
        transform = Transform::from_row(1.0, 0.0, 0.0, -1.0, 0.0, dh).pre_concat(transform);
    }
    let quality = match quality as u8 {
        0 => FilterQuality::Nearest,
        3 => FilterQuality::Bicubic,
        _ => FilterQuality::Bilinear,
    };
    out.draw_pixmap(
        0,
        0,
        source.as_ref(),
        &PixmapPaint {
            quality,
            blend_mode: BlendMode::Source,
            ..PixmapPaint::default()
        },
        transform,
        None,
    );
    Some(out)
}

struct Registry {
    canvases: HashMap<u32, Canvas>,
    images: HashMap<u32, Arc<Pixmap>>,
    runs: HashMap<String, Arc<GlyphRun>>,
    fonts: u64,
    next: u32,
}

static REGISTRY: Mutex<Option<Registry>> = Mutex::new(None);

fn with<R>(body: impl FnOnce(&mut Registry) -> R) -> R {
    let mut guard = REGISTRY
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let registry = guard.get_or_insert_with(|| Registry {
        canvases: HashMap::new(),
        images: HashMap::new(),
        runs: HashMap::new(),
        fonts: 0,
        next: 0,
    });
    body(registry)
}

fn number(out: &mut Vec<u8>, value: f64) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn rule(value: f64) -> FillRule {
    if value == 1.0 {
        FillRule::EvenOdd
    } else {
        FillRule::Winding
    }
}

fn normalized_rect(x: f32, y: f32, width: f32, height: f32) -> Option<Rect> {
    Rect::from_ltrb(
        x.min(x + width),
        y.min(y + height),
        x.max(x + width),
        y.max(y + height),
    )
}

impl Registry {
    fn store(&mut self, pixmap: Pixmap) -> u32 {
        self.next += 1;
        self.images.insert(self.next, Arc::new(pixmap));
        self.next
    }

    fn run(&mut self, state: &State, text: &str) -> Arc<GlyphRun> {
        let key = format!(
            "{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}",
            text::context(),
            state.font.family,
            state.font.size,
            state.font.weight,
            state.font.italic || state.font.oblique,
            state.font.caps,
            state.font.stretch,
            state.letter_spacing,
            state.word_spacing,
            state.kerning,
            state.rtl,
            text
        );
        let fonts = text::font_generation();
        if fonts != self.fonts {
            self.fonts = fonts;
            self.runs.clear();
        }
        if let Some(found) = self.runs.get(&key) {
            return found.clone();
        }
        let run = Arc::new(text::source().run(&TextRequest {
            text,
            font: &state.font,
            letter_spacing: state.letter_spacing,
            word_spacing: state.word_spacing,
            kerning: state.kerning,
            rtl: state.rtl,
        }));
        if self.runs.len() >= RUN_CACHE {
            self.runs.clear();
        }
        self.runs.insert(key, run.clone());
        run
    }

    fn text(&mut self, id: u32, text: &str, x: f32, y: f32, max_width: f32, stroke: bool) {
        let text: String = text
            .chars()
            .map(|c| {
                if matches!(c, '\t' | '\n' | '\x0c' | '\r') {
                    ' '
                } else {
                    c
                }
            })
            .collect();
        let Some(state) = self.canvases.get(&id).map(|canvas| canvas.state.clone()) else {
            return;
        };
        let run = self.run(&state, &text);
        let Some(glyphs) = run.path.clone() else {
            if let Some(canvas) = self.canvases.get_mut(&id) {
                canvas.version += 1;
            }
            return;
        };
        let scale = if max_width.is_finite() && run.advance > max_width {
            max_width / run.advance
        } else {
            1.0
        };
        let dx = x - text::align_offset(state.align, state.rtl, run.advance * scale);
        let dy = y + text::baseline_offset(state.baseline, run.ascent, run.descent);
        let Some(user) = glyphs.transform(Transform::from_row(scale, 0.0, 0.0, 1.0, dx, dy)) else {
            return;
        };
        let Some(canvas) = self.canvases.get_mut(&id) else {
            return;
        };
        if stroke {
            canvas.stroke_user(user);
        } else {
            canvas.fill_user(user, FillRule::Winding, false);
        }
    }

    fn measure(&mut self, id: u32, text: &str, out: &mut Vec<u8>) {
        let state = self
            .canvases
            .get(&id)
            .map_or_else(State::default, |canvas| canvas.state.clone());
        let run = self.run(&state, text);
        let width = run.advance;
        let dx = text::align_offset(state.align, state.rtl, width);
        let baseline = text::baseline_offset(state.baseline, run.ascent, run.descent);
        let bounds = run.path.as_ref().map_or([0.0; 4], |path| {
            let rect = path.bounds();
            [rect.left(), rect.top(), rect.right(), rect.bottom()]
        });
        for value in [
            width,
            -bounds[0] + dx,
            bounds[2] - dx,
            run.ascent - baseline,
            run.descent + baseline,
            -bounds[1] - baseline,
            bounds[3] + baseline,
            run.ascent - baseline,
            run.descent + baseline,
            run.ascent * 0.8 - baseline,
            -baseline,
            -run.descent - baseline,
        ] {
            number(out, f64::from(value));
        }
    }

    fn snapshot_image(&mut self, values: &[f64]) -> Option<Pixmap> {
        let image = self.images.get(&(values.first().copied()? as u32))?.clone();
        snapshot_of(&image, values.get(1..)?)
    }
}

fn style_from(values: &[f64], registry: &Registry) -> (usize, Option<Style>) {
    let kind = values.first().copied().unwrap_or(0.0) as u32;
    let stops = |at: usize| -> (usize, Vec<GradientStop>) {
        let count = values.get(at).copied().unwrap_or(0.0) as usize;
        let mut stops = Vec::with_capacity(count);
        for index in 0..count {
            let base = at + 1 + index * 5;
            let Some(slice) = values.get(base..base + 5) else {
                break;
            };
            stops.push(GradientStop::new(slice[0] as f32, color_at(&slice[1..])));
        }
        (at + 1 + count * 5, stops)
    };
    let value = |index: usize| values.get(index).copied().unwrap_or(0.0) as f32;
    match kind {
        0 => (
            5,
            Some(Style::Color(color_at(&values[1..values.len().min(5)]))),
        ),
        1 => {
            let (used, stops) = stops(5);
            (
                used,
                Some(Style::Linear(
                    Point::from_xy(value(1), value(2)),
                    Point::from_xy(value(3), value(4)),
                    stops,
                )),
            )
        }
        2 => {
            let (used, stops) = stops(7);
            (
                used,
                Some(Style::Radial(
                    Point::from_xy(value(1), value(2)),
                    value(3),
                    Point::from_xy(value(4), value(5)),
                    value(6),
                    stops,
                )),
            )
        }
        3 => {
            let (used, stops) = stops(4);
            (
                used,
                Some(Style::Conic(
                    value(1),
                    Point::from_xy(value(2), value(3)),
                    stops,
                )),
            )
        }
        _ => {
            let image = registry.images.get(&(value(1) as u32)).cloned();
            let transform =
                Transform::from_row(value(3), value(4), value(5), value(6), value(7), value(8));
            (
                9,
                image.map(|image| Style::Pattern(image, value(2) as u8, transform)),
            )
        }
    }
}

const ARGUMENTS: &[(u32, usize)] = &[
    (op::TARGET, 1),
    (op::SAVE, 0),
    (op::RESTORE, 0),
    (op::RESET, 0),
    (op::TRANSFORM, 6),
    (op::ALPHA, 1),
    (op::COMPOSITE, 1),
    (op::LINE_WIDTH, 1),
    (op::LINE_CAP, 1),
    (op::LINE_JOIN, 1),
    (op::MITER, 1),
    (op::DASH_OFFSET, 1),
    (op::SHADOW, 7),
    (op::FONT, 4),
    (op::TEXT, 6),
    (op::SMOOTHING, 2),
    (op::FILTER, 1),
    (op::BEGIN, 0),
    (op::MOVE, 2),
    (op::LINE, 2),
    (op::QUAD, 4),
    (op::CUBIC, 6),
    (op::ARC, 6),
    (op::ARC_TO, 5),
    (op::ELLIPSE, 8),
    (op::RECT, 4),
    (op::ROUND_RECT, 12),
    (op::CLOSE, 0),
    (op::SCRATCH, 0),
    (op::SCRATCH_END, 0),
    (op::PATH_MATRIX, 6),
    (op::PATH_DATA, 1),
    (op::FILL, 2),
    (op::STROKE, 1),
    (op::CLIP, 2),
    (op::FILL_RECT, 4),
    (op::STROKE_RECT, 4),
    (op::CLEAR_RECT, 4),
    (op::FILL_TEXT, 4),
    (op::STROKE_TEXT, 4),
    (op::DRAW_IMAGE, 9),
    (op::DRAW_CANVAS, 9),
    (op::PUT_IMAGE_DATA, 8),
    (op::RESIZE, 3),
    (op::DESTROY, 1),
    (op::RELEASE, 1),
    (op::SHOW, 2),
    (op::CREATE, 2),
    (op::GET_IMAGE_DATA, 4),
    (op::MEASURE, 1),
    (op::PARSE_FONT, 2),
    (op::IN_PATH, 4),
    (op::IN_STROKE, 3),
    (op::ENCODE, 2),
    (op::DECODE, 0),
    (op::SNAPSHOT, 8),
    (op::IMAGE_SNAPSHOT, 9),
    (op::IMAGE_FROM_DATA, 2),
    (op::PARSE_COLOR, 1),
    (op::PARSE_FILTER, 1),
    (op::FONT_STORE, 0),
    (op::FONT_CHECK, 0),
    (op::FONT_RESERVE, 0),
    (op::FONT_RELEASE, 1),
    (op::FONT_LOCAL, 1),
];

fn arity(code: u32) -> Option<usize> {
    ARGUMENTS
        .iter()
        .find(|(op, _)| *op == code)
        .map(|(_, count)| *count)
}

pub fn run(commands: &[f64], strings: &[&str], data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    with(|registry| {
        let mut target = 0_u32;
        let mut at = 0;
        while at < commands.len() {
            let code = commands[at] as u32;
            at += 1;
            if code == op::STYLE || code == op::DASH {
                let rest = &commands[at..];
                if code == op::DASH {
                    let count = rest.first().copied().unwrap_or(0.0) as usize;
                    let dash: Vec<f32> = rest
                        .get(1..1 + count)
                        .unwrap_or(&[])
                        .iter()
                        .map(|value| *value as f32)
                        .collect();
                    if let Some(canvas) = registry.canvases.get_mut(&target) {
                        canvas.state.dash = dash;
                    }
                    at += 1 + count;
                    continue;
                }
                let which = rest.first().copied().unwrap_or(0.0);
                let (used, style) = style_from(rest.get(1..).unwrap_or(&[]), registry);
                at += 1 + used;
                if let (Some(style), Some(canvas)) = (style, registry.canvases.get_mut(&target)) {
                    if which == 1.0 {
                        canvas.state.stroke = style;
                    } else {
                        canvas.state.fill = style;
                    }
                }
                continue;
            }
            let Some(count) = arity(code) else {
                break;
            };
            let Some(args) = commands.get(at..at + count) else {
                break;
            };
            at += count;
            execute(registry, &mut target, code, args, strings, data, &mut out);
        }
    });
    out
}

fn string<'a>(strings: &[&'a str], value: f64) -> &'a str {
    strings.get(value as usize).copied().unwrap_or("")
}

#[allow(clippy::too_many_lines)]
fn execute(
    registry: &mut Registry,
    target: &mut u32,
    code: u32,
    args: &[f64],
    strings: &[&str],
    data: &[u8],
    out: &mut Vec<u8>,
) {
    let arg = |index: usize| args.get(index).copied().unwrap_or(0.0) as f32;
    match code {
        op::TARGET => {
            *target = args[0] as u32;
            return;
        }
        op::CREATE => {
            registry.next += 1;
            let id = registry.next;
            registry
                .canvases
                .insert(id, Canvas::new(args[0] as u32, args[1] as u32));
            number(out, f64::from(id));
            return;
        }
        op::DESTROY => {
            registry.canvases.remove(&(args[0] as u32));
            shown().remove(&(args[0] as u32));
            return;
        }
        op::RELEASE => {
            registry.images.remove(&(args[0] as u32));
            return;
        }
        op::SHOW => {
            let id = args[0] as u32;
            if let Some(canvas) = registry.canvases.get(&id) {
                let info = canvas.info();
                let mut shown = shown();
                let is_new = shown.get(&id).is_none_or(|(old, _)| *old != info);
                if is_new || args[1] != 0.0 {
                    shown.insert(id, (info, canvas.pixmap.clone()));
                }
            }
            return;
        }
        op::RESIZE => {
            if let Some(canvas) = registry.canvases.get_mut(&(args[0] as u32)) {
                canvas.reset(args[1] as u32, args[2] as u32);
            }
            return;
        }
        op::DECODE => {
            match image::decode(data) {
                Some(pixmap) => {
                    let (width, height) = (pixmap.width(), pixmap.height());
                    let id = registry.store(pixmap);
                    for value in [id, width, height] {
                        number(out, f64::from(value));
                    }
                }
                None => number(out, 0.0),
            }
            return;
        }
        op::IMAGE_FROM_DATA => {
            let id = image::premultiply(data, args[0] as u32, args[1] as u32)
                .map_or(0, |pixmap| registry.store(pixmap));
            number(out, f64::from(id));
            return;
        }
        op::IMAGE_SNAPSHOT => {
            let id = registry
                .snapshot_image(args)
                .map_or(0, |pixmap| registry.store(pixmap));
            number(out, f64::from(id));
            return;
        }
        op::PARSE_FONT => {
            if let Some(font) = text::parse_font(string(strings, args[0]), arg(1)) {
                out.extend_from_slice(
                    format!(
                        "{}\n{}",
                        text::serialize_font(&font),
                        crate::values::serialize_number(font.stretch)
                    )
                    .as_bytes(),
                );
            }
            return;
        }
        op::PARSE_COLOR => {
            match crate::values::color(
                string(strings, args[0]),
                crate::values::Rgba::rgb8(0, 0, 0),
                false,
            ) {
                Some(crate::values::ColorValue::Rgba(color)) => {
                    for value in [1.0, color.r, color.g, color.b, color.a] {
                        number(out, f64::from(value));
                    }
                }
                Some(crate::values::ColorValue::Current) => number(out, 2.0),
                None => number(out, 0.0),
            }
            return;
        }
        op::FONT_STORE => {
            number(out, crate::script_fonts::store(data) as f64);
            return;
        }
        op::FONT_CHECK => {
            out.push(u8::from(crate::script_fonts::sanitize(data).is_some()));
            return;
        }
        op::FONT_RESERVE => {
            number(out, crate::script_fonts::reserve() as f64);
            return;
        }
        op::FONT_RELEASE => {
            crate::script_fonts::release(args[0] as u64);
            return;
        }
        op::FONT_LOCAL => {
            out.push(u8::from(crate::local_fonts::exists(string(
                strings, args[0],
            ))));
            return;
        }
        op::PARSE_FILTER => {
            out.push(u8::from(
                image::parse_filters(string(strings, args[0])).is_some(),
            ));
            return;
        }
        op::MEASURE => {
            registry.measure(*target, string(strings, args[0]), out);
            return;
        }
        op::FILL_TEXT | op::STROKE_TEXT => {
            let max = args[3] as f32;
            if max.is_finite() && max <= 0.0 {
                return;
            }
            registry.text(
                *target,
                string(strings, args[0]),
                arg(1),
                arg(2),
                max,
                code == op::STROKE_TEXT,
            );
            return;
        }
        op::DRAW_IMAGE | op::DRAW_CANVAS => {
            let source = if code == op::DRAW_IMAGE {
                registry.images.get(&(args[0] as u32)).cloned()
            } else {
                registry
                    .canvases
                    .get(&(args[0] as u32))
                    .and_then(|canvas| canvas.pixmap.clone())
            };
            if let (Some(image), Some(canvas)) = (source, registry.canvases.get_mut(target)) {
                canvas.draw_image(
                    image,
                    [arg(1), arg(2), arg(3), arg(4)],
                    [arg(5), arg(6), arg(7), arg(8)],
                );
            }
            return;
        }
        op::PUT_IMAGE_DATA => {
            if let Some(canvas) = registry.canvases.get_mut(target) {
                canvas.put_image_data(data, args);
            }
            return;
        }
        op::STYLE => return,
        _ => {}
    }
    let snapshot = (code == op::SNAPSHOT)
        .then(|| {
            registry
                .canvases
                .get(target)
                .and_then(|canvas| canvas.snapshot(args))
        })
        .flatten();
    if code == op::SNAPSHOT {
        let id = snapshot.map_or(0, |pixmap| registry.store(pixmap));
        number(out, f64::from(id));
        return;
    }
    let Some(canvas) = registry.canvases.get_mut(target) else {
        if matches!(code, op::IN_PATH | op::IN_STROKE) {
            out.push(0);
        }
        return;
    };
    let state = &mut canvas.state;
    match code {
        op::SAVE => canvas.stack.push(canvas.state.clone()),
        op::RESTORE => {
            if let Some(previous) = canvas.stack.pop() {
                canvas.state = previous;
                canvas.path.add = canvas.state.transform;
            }
        }
        op::RESET => {
            let (width, height) = (canvas.width, canvas.height);
            canvas.reset(width, height);
        }
        op::TRANSFORM => {
            state.transform = Transform::from_row(arg(0), arg(1), arg(2), arg(3), arg(4), arg(5));
            canvas.path.add = state.transform;
        }
        op::ALPHA => state.alpha = arg(0),
        op::COMPOSITE => state.op = (args[0] as u8).min(25),
        op::LINE_WIDTH => state.line_width = arg(0),
        op::LINE_CAP => {
            state.cap = match args[0] as u8 {
                1 => LineCap::Round,
                2 => LineCap::Square,
                _ => LineCap::Butt,
            }
        }
        op::LINE_JOIN => {
            state.join = match args[0] as u8 {
                1 => LineJoin::Round,
                2 => LineJoin::Bevel,
                _ => LineJoin::Miter,
            }
        }
        op::MITER => state.miter = arg(0),
        op::DASH_OFFSET => state.dash_offset = arg(0),
        op::SHADOW => state.shadow = std::array::from_fn(&arg),
        op::FONT => {
            if let Some(font) = text::parse_font(string(strings, args[0]), arg(1)) {
                state.font = text::FontSpec {
                    caps: arg(2) as u8,
                    stretch: arg(3),
                    ..font
                };
            }
        }
        op::TEXT => {
            state.align = args[0] as u8;
            state.baseline = args[1] as u8;
            state.rtl = args[2] == 1.0;
            state.letter_spacing = arg(3);
            state.word_spacing = arg(4);
            state.kerning = args[5] != 1.0;
        }
        op::SMOOTHING => {
            state.smoothing = args[0] != 0.0;
            state.quality = args[1] as u8;
        }
        op::FILTER => {
            state.filters = image::parse_filters(string(strings, args[0])).unwrap_or_default();
        }
        op::BEGIN => canvas.path.begin(),
        op::SCRATCH => {
            canvas.scratch = CanvasPath::default();
            canvas.scratching = true;
        }
        op::SCRATCH_END => canvas.scratching = false,
        op::PATH_MATRIX => {
            canvas.scratch.add =
                Transform::from_row(arg(0), arg(1), arg(2), arg(3), arg(4), arg(5));
        }
        op::PATH_DATA => {
            let path = canvas.building();
            for segment in svgtypes::SimplifyingPathParser::from(string(strings, args[0])) {
                let Ok(segment) = segment else { break };
                match segment {
                    svgtypes::SimplePathSegment::MoveTo { x, y } => {
                        path.move_to(x as f32, y as f32);
                    }
                    svgtypes::SimplePathSegment::LineTo { x, y } => {
                        path.line_to(x as f32, y as f32);
                    }
                    svgtypes::SimplePathSegment::Quadratic { x1, y1, x, y } => {
                        path.quad_to(x1 as f32, y1 as f32, x as f32, y as f32);
                    }
                    svgtypes::SimplePathSegment::CurveTo {
                        x1,
                        y1,
                        x2,
                        y2,
                        x,
                        y,
                    } => path.cubic_to(
                        x1 as f32, y1 as f32, x2 as f32, y2 as f32, x as f32, y as f32,
                    ),
                    svgtypes::SimplePathSegment::ClosePath => path.close(),
                }
            }
        }
        op::MOVE => canvas.building().move_to(arg(0), arg(1)),
        op::LINE => canvas.building().line_to(arg(0), arg(1)),
        op::QUAD => canvas.building().quad_to(arg(0), arg(1), arg(2), arg(3)),
        op::CUBIC => canvas
            .building()
            .cubic_to(arg(0), arg(1), arg(2), arg(3), arg(4), arg(5)),
        op::ARC => canvas.building().ellipse(
            arg(0),
            arg(1),
            arg(2),
            arg(2),
            0.0,
            arg(3),
            arg(4),
            args[5] != 0.0,
        ),
        op::ARC_TO => canvas
            .building()
            .arc_to(arg(0), arg(1), arg(2), arg(3), arg(4)),
        op::ELLIPSE => canvas.building().ellipse(
            arg(0),
            arg(1),
            arg(2),
            arg(3),
            arg(4),
            arg(5),
            arg(6),
            args[7] != 0.0,
        ),
        op::RECT => canvas.building().rect(arg(0), arg(1), arg(2), arg(3)),
        op::ROUND_RECT => canvas.building().round_rect(
            arg(0),
            arg(1),
            arg(2),
            arg(3),
            std::array::from_fn(|index| arg(4 + index)),
        ),
        op::CLOSE => canvas.building().close(),
        op::FILL => {
            if let Some(user) = canvas.user_path(args[1] == 1.0) {
                canvas.fill_user(user, rule(args[0]), false);
            }
        }
        op::STROKE => {
            if let Some(user) = canvas.user_path(args[0] == 1.0) {
                canvas.stroke_user(user);
            }
        }
        op::CLIP => {
            if canvas.state.transform.invert().is_some() || args[1] == 1.0 {
                let user = canvas.user_path(args[1] == 1.0);
                canvas.clip(user, rule(args[0]));
            }
        }
        op::FILL_RECT => {
            if arg(2) != 0.0
                && arg(3) != 0.0
                && let Some(rect) = normalized_rect(arg(0), arg(1), arg(2), arg(3))
            {
                canvas.fill_user(PathBuilder::from_rect(rect), FillRule::Winding, false);
            }
        }
        op::STROKE_RECT => {
            let (x, y, width, height) = (arg(0), arg(1), arg(2), arg(3));
            if width == 0.0 && height == 0.0 {
                return;
            }
            let mut builder = PathBuilder::new();
            if width == 0.0 || height == 0.0 {
                builder.move_to(x, y);
                builder.line_to(x + width, y + height);
            } else if let Some(rect) = normalized_rect(x, y, width, height) {
                builder.push_rect(rect);
            }
            if let Some(user) = builder.finish() {
                canvas.stroke_user(user);
            }
        }
        op::CLEAR_RECT => {
            if let Some(rect) = normalized_rect(arg(0), arg(1), arg(2), arg(3)) {
                canvas.clear_rect(rect);
            }
        }
        op::GET_IMAGE_DATA => out.extend_from_slice(&canvas.get_image_data(args)),
        op::IN_PATH => {
            let (x, y) = (arg(0), arg(1));
            let inside = canvas
                .device_path(args[3] == 1.0)
                .is_some_and(|path| path::contains(&path, x, y, args[2] == 1.0));
            out.push(u8::from(inside));
        }
        op::IN_STROKE => {
            let (x, y) = (arg(0), arg(1));
            let transform = canvas.state.transform;
            let stroke = canvas.state.stroke();
            let scale = tiny_skia::PathStroker::compute_resolution_scale(&transform);
            let inside = canvas
                .user_path(args[2] == 1.0)
                .and_then(|user| match &stroke.dash {
                    Some(dash) => user.dash(dash, scale),
                    None => Some(user),
                })
                .and_then(|user| user.stroke(&stroke, scale))
                .and_then(|outline| outline.transform(transform))
                .is_some_and(|outline| path::contains(&outline, x, y, false));
            out.push(u8::from(inside));
        }
        op::ENCODE => {
            if let Some(bytes) = canvas
                .pixmap
                .as_ref()
                .and_then(|pixmap| image::encode(pixmap, args[0] as u8, arg(1)))
            {
                out.extend_from_slice(&bytes);
            }
        }
        _ => {}
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Info {
    pub width: u32,
    pub height: u32,
    pub version: u64,
}

impl Info {
    fn fits(&self, target: &[u8]) -> bool {
        target.len() == self.width as usize * self.height as usize * 4
    }
}

pub fn info(id: u32) -> Option<Info> {
    with(|registry| registry.canvases.get(&id).map(Canvas::info))
}

pub fn read(id: u32, target: &mut [u8]) -> Option<Info> {
    with(|registry| {
        let canvas = registry.canvases.get(&id)?;
        let info = canvas.info();
        info.fits(target)
            .then(|| copy(canvas.pixmap.as_deref(), target))?;
        Some(info)
    })
}

type Shown = HashMap<u32, (Info, Option<Arc<Pixmap>>)>;

fn shown() -> std::sync::MutexGuard<'static, Shown> {
    static SHOWN: LazyLock<Mutex<Shown>> = LazyLock::new(Mutex::default);
    SHOWN
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub fn shown_info(id: u32) -> Option<Info> {
    shown().get(&id).map(|(info, _)| *info)
}

pub fn read_shown(id: u32, target: &mut [u8]) -> Option<Info> {
    let (info, pixels) = {
        let mut shown = shown();
        let (info, pixels) = shown.get_mut(&id)?;
        info.fits(target).then(|| (*info, pixels.take()))?
    };
    if pixels.is_none() {
        return read(id, target);
    }
    copy(pixels.as_deref(), target);
    Some(info)
}

fn copy(pixmap: Option<&Pixmap>, target: &mut [u8]) {
    match pixmap {
        Some(pixmap) => target.copy_from_slice(pixmap.data()),
        None => target.fill(0),
    }
}

const TILE: usize = 32;

pub fn put_frame(
    id: u32,
    width: u32,
    height: u32,
    rotation: u32,
    premultiplied: &[u8],
    stride: usize,
) -> u32 {
    let (w, h) = (width as usize, height as usize);
    if rotation == 0 || w == 0 || h == 0 || premultiplied.len() < (h - 1) * stride + w * 4 {
        return put_image(id, width, height, premultiplied, stride);
    }
    let is_turned = rotation == 90 || rotation == 270;
    let (across, down) = if is_turned { (h, w) } else { (w, h) };
    let mut data = vec![0; across * down * 4];
    for top in (0..down).step_by(TILE) {
        for left in (0..across).step_by(TILE) {
            for y in top..down.min(top + TILE) {
                for x in left..across.min(left + TILE) {
                    let (column, row) = match rotation {
                        90 => (y, h - 1 - x),
                        180 => (w - 1 - x, h - 1 - y),
                        270 => (w - 1 - y, x),
                        _ => (x, y),
                    };
                    let (to, from) = ((y * across + x) * 4, row * stride + column * 4);
                    data[to..to + 4].copy_from_slice(&premultiplied[from..from + 4]);
                }
            }
        }
    }
    put_image(id, across as u32, down as u32, &data, across * 4)
}

pub fn put_image(id: u32, width: u32, height: u32, premultiplied: &[u8], stride: usize) -> u32 {
    let Some(size) = IntSize::from_wh(width, height) else {
        return 0;
    };
    let row = width as usize * 4;
    let mut data = Vec::with_capacity(row * height as usize);
    for line in 0..height as usize {
        let Some(slice) = premultiplied.get(line * stride..line * stride + row) else {
            return 0;
        };
        data.extend_from_slice(slice);
    }
    let Some(pixmap) = Pixmap::from_vec(data, size) else {
        return 0;
    };
    with(|registry| {
        if id != 0 && registry.images.contains_key(&id) {
            registry.images.insert(id, Arc::new(pixmap));
            id
        } else {
            registry.store(pixmap)
        }
    })
}
