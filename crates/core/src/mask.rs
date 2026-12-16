use resvg::tiny_skia::{
    Color, FillRule, FilterQuality, GradientStop, LinearGradient, Mask as Coverage, MaskType,
    Paint, Pattern, Pixmap, Point, RadialGradient, Rect, SpreadMode, SweepGradient, Transform,
};

use crate::paint::{self, Image, Size};
use crate::values::{self, Len, Rgba, Units};
use crate::vector::MaskImage;

pub const MODES: [&str; 3] = ["match-source", "alpha", "luminance"];
pub const COMPOSITES: [&str; 16] = [
    "add",
    "subtract",
    "intersect",
    "exclude",
    "clear",
    "copy",
    "source-over",
    "source-in",
    "source-out",
    "source-atop",
    "destination-over",
    "destination-in",
    "destination-out",
    "destination-atop",
    "xor",
    "plus-lighter",
];
pub const BOXES: [&str; 7] = [
    "border-box",
    "padding-box",
    "content-box",
    "fill-box",
    "stroke-box",
    "view-box",
    "no-clip",
];
pub fn handles(name: &str) -> bool {
    LONGHANDS.contains(&name)
        || matches!(name, "-webkit-mask-position-x" | "-webkit-mask-position-y")
}

pub const LONGHANDS: [&str; 9] = [
    "mask-image",
    "mask-mode",
    "mask-position",
    "mask-size",
    "mask-repeat",
    "mask-origin",
    "mask-clip",
    "mask-composite",
    "-webkit-mask-composite",
];
const NO_CLIP: u8 = 6;
const MAX_SIDE: f32 = 4096.0;
const MAX_TILES: usize = 4096;

#[derive(Debug, Clone, PartialEq)]
pub struct Mask {
    pub images: Vec<Image>,
    pub modes: Vec<u8>,
    pub positions: Vec<[Len; 2]>,
    pub position_counts: [usize; 2],
    pub sizes: Vec<Size>,
    pub repeats: Vec<[u8; 2]>,
    pub origins: Vec<u8>,
    pub clips: Vec<u8>,
    pub composites: Vec<u8>,
}

impl Default for Mask {
    fn default() -> Self {
        Self {
            images: vec![Image::None],
            modes: vec![0],
            positions: vec![[Len::ZERO_PERCENT; 2]],
            position_counts: [1, 1],
            sizes: vec![Size::Explicit(None, None)],
            repeats: vec![[0, 0]],
            origins: vec![0],
            clips: vec![0],
            composites: vec![0],
        }
    }
}

impl Mask {
    pub fn is_active(&self) -> bool {
        self.images.iter().any(|image| *image != Image::None)
    }

    pub fn url(&self) -> Option<&str> {
        match self.images.as_slice() {
            [image] => image.url().map(|url| &**url),
            _ => None,
        }
    }
}

pub fn set(mask: &mut Mask, name: &str, value: &str, units: &Units, dark: bool) -> bool {
    let boxes = |item: &str| paint::keyword(&BOXES, item);
    match name {
        "mask-image" => paint::list(value, |item| paint::image(item, units, dark))
            .map(|images| mask.images = images)
            .is_some(),
        "mask-mode" => paint::list(value, |item| paint::keyword(&MODES, item))
            .map(|modes| mask.modes = modes)
            .is_some(),
        "mask-position" => paint::list(value, |item| paint::position(item, units))
            .map(|positions| {
                mask.position_counts = [positions.len(); 2];
                mask.positions = positions;
            })
            .is_some(),
        "-webkit-mask-position-x" | "-webkit-mask-position-y" => {
            let axis = usize::from(name.ends_with('y'));
            paint::axis_list(value, units, axis == 0)
                .map(|values| {
                    paint::set_axis(
                        &mut mask.positions,
                        &mut mask.position_counts,
                        axis,
                        &values,
                    );
                })
                .is_some()
        }
        "mask-size" => paint::list(value, |item| paint::size(item, units))
            .map(|sizes| mask.sizes = sizes)
            .is_some(),
        "mask-repeat" => paint::list(value, paint::repeat)
            .map(|repeats| mask.repeats = repeats)
            .is_some(),
        "mask-origin" => paint::list(value, |item| boxes(item).filter(|&at| at != NO_CLIP))
            .map(|origins| mask.origins = origins)
            .is_some(),
        "mask-clip" => paint::list(value, boxes)
            .map(|clips| mask.clips = clips)
            .is_some(),
        "mask-composite" | "-webkit-mask-composite" => {
            let legacy = name != "mask-composite";
            paint::list(value, |item| {
                paint::keyword(&COMPOSITES, item).filter(|&at| (at >= 4) == legacy)
            })
            .map(|composites| mask.composites = composites)
            .is_some()
        }
        _ => false,
    }
}

pub fn copy(mask: &mut Mask, name: &str, from: &Mask) {
    match name {
        "mask-image" => mask.images.clone_from(&from.images),
        "mask-mode" => mask.modes.clone_from(&from.modes),
        "mask-position" => {
            mask.positions.clone_from(&from.positions);
            mask.position_counts = from.position_counts;
        }
        "-webkit-mask-position-x" | "-webkit-mask-position-y" => {
            let axis = usize::from(name.ends_with('y'));
            let values = paint::own_axis(&from.positions, from.position_counts, axis);
            paint::set_axis(
                &mut mask.positions,
                &mut mask.position_counts,
                axis,
                &values,
            );
        }
        "mask-size" => mask.sizes.clone_from(&from.sizes),
        "mask-repeat" => mask.repeats.clone_from(&from.repeats),
        "mask-origin" => mask.origins.clone_from(&from.origins),
        "mask-clip" => mask.clips.clone_from(&from.clips),
        "mask-composite" | "-webkit-mask-composite" => {
            mask.composites.clone_from(&from.composites);
        }
        _ => {}
    }
}

pub fn css_value(mask: &Mask, name: &str, current: Rgba) -> Option<String> {
    let count = mask.images.len();
    fn cycled<T>(list: &[T], count: usize, each: impl Fn(&T) -> String) -> String {
        (0..count)
            .map(|at| each(&list[at % list.len().max(1)]))
            .collect::<Vec<String>>()
            .join(", ")
    }
    let names =
        |list: &[u8], words: &[&str]| cycled(list, count, |at| words[usize::from(*at)].to_owned());
    Some(match name {
        "mask-image" => cycled(&mask.images, count, |image| {
            paint::image_css(image, current)
        }),
        "mask-mode" => names(&mask.modes, &MODES),
        "mask-position" => cycled(&mask.positions, count, |at| paint::position_css(*at)),
        "-webkit-mask-position-x" | "-webkit-mask-position-y" => {
            let axis = usize::from(name.ends_with('y'));
            cycled(&mask.positions, count, |at| Len::css(at[axis]))
        }
        "mask-size" => cycled(&mask.sizes, count, |size| paint::size_css(*size)),
        "mask-repeat" => cycled(&mask.repeats, count, |repeat| paint::repeat_css(*repeat)),
        "mask-origin" => names(&mask.origins, &BOXES),
        "mask-clip" => names(&mask.clips, &BOXES),
        "mask-composite" | "-webkit-mask-composite" => names(&mask.composites, &COMPOSITES),
        _ => return None,
    })
}

pub fn expand(value: &str, keyword: bool) -> Vec<(String, String)> {
    if keyword {
        return LONGHANDS
            .iter()
            .map(|name| ((*name).to_owned(), value.to_owned()))
            .collect();
    }
    let units = &crate::style::NO_UNITS;
    let mut columns: [Vec<String>; 8] = Default::default();
    for layer in values::split_top_level(value, ',') {
        let mut image = "none";
        let mut mode = "match-source";
        let mut composite = "add";
        let mut position: Vec<&str> = Vec::new();
        let mut size: Vec<&str> = Vec::new();
        let mut repeat: Vec<&str> = Vec::new();
        let mut boxes: Vec<&str> = Vec::new();
        let mut after_slash = false;
        for part in paint::words(layer) {
            let (part, slash) = match values::top_level(part).find(|&(_, ch)| ch == '/') {
                Some((at, _)) => {
                    let before = part[..at].trim();
                    if !before.is_empty() {
                        position.push(before);
                    }
                    after_slash = true;
                    (part[at + 1..].trim(), true)
                }
                None => (part, false),
            };
            if part.is_empty() {
                continue;
            }
            if after_slash && (slash || size.len() < 2) && paint::size(part, units).is_some() {
                size.push(part);
                continue;
            }
            after_slash = false;
            if paint::repeat(part).is_some() {
                repeat.push(part);
            } else if BOXES.contains(&part) {
                boxes.push(part);
            } else if MODES.contains(&part) {
                mode = part;
            } else if COMPOSITES[..4].contains(&part) {
                composite = part;
            } else if paint::is_position_word(part, units) {
                position.push(part);
            } else if part == "none" || paint::image(part, units, false).is_some() {
                image = part;
            } else {
                return Vec::new();
            }
        }
        let or = |words: &[&str], fallback: &str| {
            if words.is_empty() {
                fallback.to_owned()
            } else {
                words.join(" ")
            }
        };
        let (origin, clip) = match boxes.as_slice() {
            [] => ("border-box", "border-box"),
            ["no-clip"] => ("border-box", "no-clip"),
            [one] => (*one, *one),
            [origin, clip] if *origin != "no-clip" => (*origin, *clip),
            _ => return Vec::new(),
        };
        let row = [
            image.to_owned(),
            mode.to_owned(),
            or(&position, "0% 0%"),
            or(&size, "auto"),
            or(&repeat, "repeat"),
            origin.to_owned(),
            clip.to_owned(),
            composite.to_owned(),
        ];
        for (column, value) in columns.iter_mut().zip(row) {
            column.push(value);
        }
    }
    LONGHANDS
        .iter()
        .zip(columns)
        .map(|(name, column)| ((*name).to_owned(), column.join(", ")))
        .collect()
}

pub enum Picture {
    Raster(Pixmap, u8),
    Vector(Box<usvg::Tree>),
}

impl Picture {
    pub fn decode(data: &[u8]) -> Option<Self> {
        if crate::canvas::image::is_svg(data) {
            usvg::Tree::from_data(
                data,
                &usvg::Options::default(),
                &crate::vector::resolvers(&crate::vector::Sources::default()),
            )
            .ok()
            .map(|tree| Self::Vector(Box::new(tree)))
        } else {
            crate::canvas::image::decode(data)
                .map(|pixmap| Self::Raster(pixmap, crate::canvas::image::exif_orientation(data)))
        }
    }

    pub(crate) fn orientation(&self) -> u8 {
        match self {
            Self::Raster(_, orientation) => *orientation,
            Self::Vector(_) => 1,
        }
    }

    pub(crate) fn natural(&self) -> [f32; 2] {
        match self {
            Self::Raster(pixmap, _) => [pixmap.width() as f32, pixmap.height() as f32],
            Self::Vector(tree) => [tree.size().width(), tree.size().height()],
        }
    }
}

pub enum Source<'a> {
    None,
    Image(&'a Picture, bool),
    Content(Pixmap, MaskType),
}

pub type Area = ([f32; 4], [[f32; 2]; 4]);

pub fn pixels(bounds: [f32; 4], scale: f32) -> (u32, u32, Transform) {
    let scale = scale
        .min(MAX_SIDE / bounds[2].max(1.0))
        .min(MAX_SIDE / bounds[3].max(1.0));
    let whole = |length: f32| {
        let pixels = length * scale;
        if (pixels - pixels.round()).abs() < 0.01 {
            pixels.round().max(1.0)
        } else {
            pixels.ceil().max(1.0)
        }
    };
    let (width, height) = (whole(bounds[2]), whole(bounds[3]));
    let placement = Transform::from_scale(
        width / bounds[2].max(f32::EPSILON),
        height / bounds[3].max(f32::EPSILON),
    )
    .pre_translate(-bounds[0], -bounds[1]);
    (width as u32, height as u32, placement)
}

pub fn render(
    mask: &Mask,
    areas: &[Area; 3],
    bounds: [f32; 4],
    scale: f32,
    sources: Vec<Source>,
    current: Rgba,
) -> Option<MaskImage> {
    let (width, height, placement) = pixels(bounds, scale);
    let grid = Grid {
        bounds,
        scale: [
            width as f32 / bounds[2].max(f32::EPSILON),
            height as f32 / bounds[3].max(f32::EPSILON),
        ],
    };
    let cycle = |count: usize, at: usize| at % count.max(1);
    let area_of = |reference: u8| &areas[[0, 1, 2, 2, 0, 0, 0][usize::from(reference)]];
    let size = [width, height];
    let mut result: Option<Alpha> = None;
    for (at, source) in sources.into_iter().enumerate().rev() {
        let clip = mask.clips[cycle(mask.clips.len(), at)];
        let clip = (clip != NO_CLIP)
            .then(|| area_of(clip))
            .filter(|(rect, radii)| !grid.covers(*rect, radii));
        let mode = mask.modes[cycle(mask.modes.len(), at)];
        let forced = match mode {
            1 => Some(MaskType::Alpha),
            2 => Some(MaskType::Luminance),
            _ => None,
        };
        let image = &mask.images[at];
        let blank = || Pixmap::new(width, height);
        let (layer, default) = match (source, image) {
            (Source::Content(content, default), _) => (Layer::Pixels(content), default),
            (Source::Image(picture, turned), _) => {
                let mut layer = blank()?;
                let stored = match picture {
                    Picture::Raster(pixmap, orientation) if turned && *orientation >= 2 => {
                        let back = match orientation {
                            6 => 8,
                            8 => 6,
                            other => *other,
                        };
                        crate::canvas::image::orient(pixmap.clone(), back)
                            .map(|pixmap| Picture::Raster(pixmap, 1))
                    }
                    _ => None,
                };
                let picture = stored.as_ref().unwrap_or(picture);
                draw_picture(&mut layer, picture, mask, at, areas, &grid, placement);
                (Layer::Pixels(layer), MaskType::Alpha)
            }
            (Source::None, Image::Gradient(gradient)) => {
                let tiling = tiles(mask, at, areas, &grid, None);
                let layer = if tiling.rects.len() > 1 {
                    let mut layer = blank()?;
                    repeat(&mut layer, gradient, &tiling, &grid, placement, current);
                    Layer::Pixels(layer)
                } else if let Some(&(rect, target)) = tiling.rects.first() {
                    let placed = paint::place_gradient(gradient, [rect[2], rect[3]], current);
                    match gradient_strip(size, &placed, rect, target, bounds, placement) {
                        Some((axis, line)) if clip.is_none() => Layer::Line(axis, line),
                        Some((axis, line)) => {
                            let mut layer = blank()?;
                            stretch(&mut layer, axis, &line);
                            Layer::Pixels(layer)
                        }
                        None => {
                            let mut layer = blank()?;
                            fill_gradient(&mut layer, &placed, rect, target, placement);
                            Layer::Pixels(layer)
                        }
                    }
                } else {
                    Layer::Pixels(blank()?)
                };
                (layer, MaskType::Alpha)
            }
            (Source::None, _) => (Layer::Pixels(blank()?), MaskType::Alpha),
        };
        let kind = forced.unwrap_or(default);
        let alpha = match layer {
            Layer::Line(axis, line) => {
                Alpha::Line(axis, Coverage::from_pixmap(line.as_ref(), kind).take())
            }
            Layer::Pixels(mut layer) => {
                if let Some((rect, radii)) = clip {
                    let mut coverage = Coverage::new(width, height)?;
                    if let Some(path) = crate::reference::rounded(
                        grid.snap(*rect),
                        radii.as_flattened().try_into().ok()?,
                    ) {
                        coverage.fill_path(&path, FillRule::Winding, true, placement);
                    }
                    layer.apply_mask(&coverage);
                }
                Alpha::Full(Coverage::from_pixmap(layer.as_ref(), kind).take())
            }
        };
        let composite = mask.composites[cycle(mask.composites.len(), at)];
        result = Some(match result {
            None => alpha,
            Some(below) => alpha.composite(below, width as usize, height as usize, composite),
        });
    }
    let (width, height, alpha) = match result? {
        Alpha::Full(alpha) => (width, height, alpha),
        Alpha::Line(0, line) => (1, height, line),
        Alpha::Line(_, line) => (width, 1, line),
    };
    Some(MaskImage {
        rect: bounds,
        width,
        height,
        alpha,
    })
}

enum Layer {
    Pixels(Pixmap),
    Line(usize, Pixmap),
}

enum Alpha {
    Full(Vec<u8>),
    Line(usize, Vec<u8>),
}

impl Alpha {
    fn into_full(self, width: usize, height: usize) -> Vec<u8> {
        match self {
            Self::Full(alpha) => alpha,
            Self::Line(axis, line) => {
                let mut alpha = vec![0; width * height];
                for (y, row) in alpha.chunks_exact_mut(width).enumerate() {
                    if axis == 0 {
                        row.fill(line[y]);
                    } else {
                        row.copy_from_slice(&line);
                    }
                }
                alpha
            }
        }
    }

    fn uniform(&self) -> Option<u8> {
        match self {
            Self::Line(_, line) if line.windows(2).all(|pair| pair[0] == pair[1]) => {
                line.first().copied()
            }
            _ => None,
        }
    }

    fn composite(self, below: Self, width: usize, height: usize, composite: u8) -> Self {
        let blend = blender(composite);
        let (source_value, below_value) = (self.uniform(), below.uniform());
        match (self, below, source_value, below_value) {
            (Self::Line(axis, line), Self::Line(below_axis, mut below), _, _)
                if axis == below_axis =>
            {
                for (d, &s) in below.iter_mut().zip(&line) {
                    *d = blend(u32::from(s), u32::from(*d));
                }
                Self::Line(axis, below)
            }
            (_, Self::Line(axis, mut below), Some(s), _) => {
                for d in &mut below {
                    *d = blend(u32::from(s), u32::from(*d));
                }
                Self::Line(axis, below)
            }
            (Self::Line(axis, mut line), _, _, Some(d)) => {
                for s in &mut line {
                    *s = blend(u32::from(*s), u32::from(d));
                }
                Self::Line(axis, line)
            }
            (source, below, _, _) => {
                let mut below = below.into_full(width, height);
                source.each(&mut below, width, blend);
                Self::Full(below)
            }
        }
    }

    fn each(&self, below: &mut [u8], width: usize, blend: fn(u32, u32) -> u8) {
        for (y, row) in below.chunks_exact_mut(width).enumerate() {
            match self {
                Self::Full(alpha) => {
                    for (d, &s) in row.iter_mut().zip(&alpha[y * width..]) {
                        *d = blend(u32::from(s), u32::from(*d));
                    }
                }
                Self::Line(0, line) => {
                    let s = u32::from(line[y]);
                    for d in row {
                        *d = blend(s, u32::from(*d));
                    }
                }
                Self::Line(_, line) => {
                    for (d, &s) in row.iter_mut().zip(line) {
                        *d = blend(u32::from(s), u32::from(*d));
                    }
                }
            }
        }
    }
}

fn scaled(value: u32) -> u8 {
    ((value + 127) / 255).min(255) as u8
}

fn blender(composite: u8) -> fn(u32, u32) -> u8 {
    match composite {
        4 => |_, _| 0,
        5 | 13 => |s, _| scaled(s * 255),
        1 | 8 => |s, d| scaled(s * (255 - d)),
        2 | 7 | 11 => |s, d| scaled(s * d),
        9 => |_, d| d as u8,
        12 => |s, d| scaled(d * (255 - s)),
        3 | 14 => |s, d| scaled(s * (255 - d) + d * (255 - s)),
        15 => |s, d| scaled((s + d) * 255),
        _ => |s, d| scaled(s * 255 + d * (255 - s)),
    }
}

fn draw_picture(
    layer: &mut Pixmap,
    picture: &Picture,
    mask: &Mask,
    at: usize,
    areas: &[Area; 3],
    grid: &Grid,
    placement: Transform,
) {
    let (width, height) = (layer.width(), layer.height());
    let natural = picture.natural();
    for (rect, target) in tiles(mask, at, areas, grid, Some(natural)).rects {
        let fit = Transform::from_row(
            rect[2] / natural[0],
            0.0,
            0.0,
            rect[3] / natural[1],
            rect[0],
            rect[1],
        );
        match picture {
            Picture::Vector(tree) if target == rect => {
                resvg::render(tree, placement.pre_concat(fit), &mut layer.as_mut());
            }
            Picture::Vector(tree) => {
                let Some(mut tile) = Pixmap::new(width, height) else {
                    continue;
                };
                resvg::render(tree, placement.pre_concat(fit), &mut tile.as_mut());
                let Some(target) = Rect::from_xywh(target[0], target[1], target[2], target[3])
                else {
                    continue;
                };
                let paint = Paint {
                    shader: Pattern::new(
                        tile.as_ref(),
                        SpreadMode::Pad,
                        FilterQuality::Nearest,
                        1.0,
                        placement.invert().unwrap_or_default(),
                    ),
                    ..Paint::default()
                };
                layer.fill_rect(target, &paint, placement, None);
            }
            Picture::Raster(pixmap, _) => {
                let Some(target) = Rect::from_xywh(target[0], target[1], target[2], target[3])
                else {
                    continue;
                };
                let paint = Paint {
                    shader: Pattern::new(
                        pixmap.as_ref(),
                        SpreadMode::Pad,
                        FilterQuality::Bilinear,
                        1.0,
                        fit,
                    ),
                    ..Paint::default()
                };
                layer.fill_rect(target, &paint, placement, None);
            }
        }
    }
}

fn gradient_paint(placed: &paint::Placed, rect: [f32; 4]) -> Option<Paint<'static>> {
    Some(Paint {
        shader: shader(placed, Transform::from_translate(rect[0], rect[1]))?,
        ..Paint::default()
    })
}

fn fill_gradient(
    layer: &mut Pixmap,
    placed: &paint::Placed,
    rect: [f32; 4],
    target: [f32; 4],
    placement: Transform,
) -> Option<()> {
    let target = Rect::from_xywh(target[0], target[1], target[2], target[3])?;
    layer.fill_rect(target, &gradient_paint(placed, rect)?, placement, None);
    Some(())
}

fn gradient_strip(
    size: [u32; 2],
    placed: &paint::Placed,
    rect: [f32; 4],
    target: [f32; 4],
    bounds: [f32; 4],
    placement: Transform,
) -> Option<(usize, Pixmap)> {
    let spans = |axis: usize| {
        target[axis] <= bounds[axis]
            && target[axis] + target[axis + 2] >= bounds[axis] + bounds[axis + 2]
    };
    let axis = if placed.kind != 2 {
        None
    } else if placed.start[0] == placed.end[0] && spans(0) {
        Some(0)
    } else if placed.start[1] == placed.end[1] && spans(1) {
        Some(1)
    } else {
        None
    }?;
    let target = Rect::from_xywh(target[0], target[1], target[2], target[3])?;
    let mut strip_size = size;
    strip_size[axis] = 1;
    let mut strip = Pixmap::new(strip_size[0], strip_size[1])?;
    let mut offset = [0.0; 2];
    offset[axis] = -((size[axis] / 2) as f32);
    strip.fill_rect(
        target,
        &gradient_paint(placed, rect)?,
        placement.post_translate(offset[0], offset[1]),
        None,
    );
    Some((axis, strip))
}

fn stretch(layer: &mut Pixmap, axis: usize, strip: &Pixmap) {
    let width = layer.width() as usize;
    let values = strip.pixels();
    for (index, row) in layer.pixels_mut().chunks_exact_mut(width).enumerate() {
        if axis == 0 {
            row.fill(values[index]);
        } else {
            row.copy_from_slice(values);
        }
    }
}

struct Grid {
    bounds: [f32; 4],
    scale: [f32; 2],
}

impl Grid {
    fn edge(&self, axis: usize, value: f32) -> f32 {
        let origin = self.bounds[axis];
        let scale = self.scale[axis];
        ((((value - origin) * scale * 64.0).round() / 64.0 + 0.5).floor()) / scale + origin
    }

    fn snap(&self, rect: [f32; 4]) -> [f32; 4] {
        let [left, top] = [self.edge(0, rect[0]), self.edge(1, rect[1])];
        [
            left,
            top,
            self.edge(0, rect[0] + rect[2]) - left,
            self.edge(1, rect[1] + rect[3]) - top,
        ]
    }

    fn length(&self, axis: usize, value: f32) -> f32 {
        (value * self.scale[axis]).round() / self.scale[axis]
    }

    fn covers(&self, rect: [f32; 4], radii: &[[f32; 2]; 4]) -> bool {
        let snapped = self.snap(rect);
        let slack = |axis: usize| 1e-3 / self.scale[axis];
        radii.iter().flatten().all(|&radius| radius <= 0.0)
            && (0..2).all(|axis| {
                snapped[axis] <= self.bounds[axis] + slack(axis)
                    && snapped[axis] + snapped[axis + 2]
                        >= self.bounds[axis] + self.bounds[axis + 2] - slack(axis)
            })
    }
}

struct Tiling {
    rects: Vec<([f32; 4], [f32; 4])>,
    first: [f32; 4],
    step: [f32; 2],
    target: [f32; 4],
}

fn repeat(
    layer: &mut Pixmap,
    gradient: &paint::Gradient,
    tiling: &Tiling,
    grid: &Grid,
    placement: Transform,
    current: Rgba,
) -> Option<()> {
    let [x, y, width, height] = tiling.first;
    let step = [0, 1].map(|axis| {
        if tiling.step[axis] > 0.0 {
            tiling.step[axis]
        } else {
            tiling.first[axis + 2]
        }
    });
    let size = [0, 1].map(|axis| (step[axis] * grid.scale[axis] - 1e-3).ceil().max(1.0));
    let mut tile = Pixmap::new(size[0] as u32, size[1] as u32)?;
    let placed = paint::place_gradient(gradient, [width, height], current);
    let paint = Paint {
        shader: shader(&placed, Transform::identity())?,
        ..Paint::default()
    };
    tile.fill_rect(
        Rect::from_xywh(0.0, 0.0, width, height)?,
        &paint,
        Transform::from_scale(size[0] / step[0], size[1] / step[1]),
        None,
    );
    let paint = Paint {
        shader: Pattern::new(
            tile.as_ref(),
            SpreadMode::Repeat,
            FilterQuality::Bilinear,
            1.0,
            Transform::from_row(step[0] / size[0], 0.0, 0.0, step[1] / size[1], x, y),
        ),
        ..Paint::default()
    };
    let [left, top, right, bottom] = tiling.target;
    layer.fill_rect(
        Rect::from_ltrb(left, top, right, bottom)?,
        &paint,
        placement,
        None,
    );
    Some(())
}

fn tiles(
    mask: &Mask,
    at: usize,
    areas: &[Area; 3],
    grid: &Grid,
    natural: Option<[f32; 2]>,
) -> Tiling {
    let cycle = |count: usize| at % count.max(1);
    let exact = areas[[0, 1, 2, 2, 0, 0][usize::from(mask.origins[cycle(mask.origins.len())])]].0;
    let snapped = grid.snap(exact);
    let origin = if natural.is_some() { exact } else { snapped };
    let (fit, explicit) = match mask.sizes[cycle(mask.sizes.len())] {
        Size::Cover => (Some(true), [None, None]),
        Size::Contain => (Some(false), [None, None]),
        Size::Explicit(w, h) => (None, [w, h]),
    };
    let explicit = [0, 1].map(|axis| explicit[axis].map(|len| len.resolve(origin[2 + axis])));
    let position = mask.positions[cycle(mask.positions.len())];
    let repeat = mask.repeats[cycle(mask.repeats.len())];
    let (mut tile, step) = paint::tile(
        if fit.is_some() { snapped } else { origin },
        position,
        explicit,
        fit,
        repeat,
        natural.map(|[width, height]| crate::svg_image::Intrinsic::sized(width, height)),
    );
    let bounds = grid.bounds;
    let mut tiling = Tiling {
        rects: Vec::new(),
        first: tile,
        step,
        target: [
            bounds[0],
            bounds[1],
            bounds[0] + bounds[2],
            bounds[1] + bounds[3],
        ],
    };
    if tile[2] <= 0.0 || tile[3] <= 0.0 {
        return tiling;
    }
    if fit == Some(false) {
        for axis in 0..2 {
            if tile[axis + 2] != snapped[axis + 2] {
                tile[axis + 2] = grid
                    .length(axis, tile[axis + 2])
                    .max(1.0 / grid.scale[axis]);
            }
        }
    }
    let mut clip = [
        f32::NEG_INFINITY,
        f32::NEG_INFINITY,
        f32::INFINITY,
        f32::INFINITY,
    ];
    for axis in 0..2 {
        if repeat[axis] != 0 && repeat[axis] != 3 {
            continue;
        }
        let offset = position[axis].resolve(exact[axis + 2] - tile[axis + 2]);
        tile[axis] = snapped[axis] + offset;
        if repeat[axis] == 3 {
            tile[axis] = grid.edge(axis, exact[axis] + offset);
            clip[axis] = tile[axis];
            clip[axis + 2] = grid.length(axis, tile[axis + 2]);
            tiling.target[axis] = clip[axis];
            tiling.target[axis + 2] = clip[axis] + clip[axis + 2];
        }
    }
    let starts = |axis: usize| -> Vec<f32> {
        let (origin, step) = (tile[axis], step[axis]);
        if step <= 0.0 {
            return vec![origin];
        }
        let (low, high) = (bounds[axis], bounds[axis] + bounds[axis + 2]);
        let first = origin - ((origin - low) / step).ceil() * step;
        let count = (((high - first) / step - 1e-3).ceil().max(1.0) as usize).min(MAX_TILES);
        (0..count)
            .map(|index| first + index as f32 * step)
            .collect()
    };
    let xs = starts(0);
    let ys = starts(1);
    if let (Some(&x), Some(&y)) = (xs.first(), ys.first()) {
        tiling.first[0] = x;
        tiling.first[1] = y;
    }
    let out = &mut tiling.rects;
    for y in ys {
        for &x in &xs {
            let rect = [x, y, tile[2], tile[3]];
            let target = [0, 1].map(|axis| {
                if clip[axis].is_finite() {
                    [clip[axis], clip[axis + 2]]
                } else {
                    [rect[axis], rect[axis + 2]]
                }
            });
            out.push((
                rect,
                [target[0][0], target[1][0], target[0][1], target[1][1]],
            ));
            if out.len() >= MAX_TILES {
                return tiling;
            }
        }
    }
    tiling
}

pub(crate) fn shader(
    placed: &paint::Placed,
    transform: Transform,
) -> Option<resvg::tiny_skia::Shader<'static>> {
    let stops: Vec<GradientStop> = placed
        .stops
        .iter()
        .map(|(color, offset)| {
            GradientStop::new(
                *offset,
                Color::from_rgba(
                    color.r.clamp(0.0, 1.0),
                    color.g.clamp(0.0, 1.0),
                    color.b.clamp(0.0, 1.0),
                    color.a.clamp(0.0, 1.0),
                )
                .unwrap_or(Color::TRANSPARENT),
            )
        })
        .collect();
    if stops.is_empty() {
        return None;
    }
    let point = |[x, y]: [f32; 2]| Point::from_xy(x, y);
    let [cx, cy] = placed.center;
    match placed.kind {
        2 => LinearGradient::new(
            point(placed.start),
            point(placed.end),
            stops,
            SpreadMode::Pad,
            transform,
        ),
        3 => {
            let [rx, ry] = placed.radius;
            let rx = rx.max(1e-3);
            RadialGradient::new(
                point(placed.center),
                0.0,
                point(placed.center),
                rx,
                stops,
                SpreadMode::Pad,
                transform.pre_concat(Transform::from_row(
                    1.0,
                    0.0,
                    0.0,
                    ry / rx,
                    0.0,
                    cy - cy * ry / rx,
                )),
            )
        }
        4 => SweepGradient::new(
            point(placed.center),
            0.0,
            360.0,
            stops,
            SpreadMode::Pad,
            transform.pre_concat(Transform::from_rotate_at(placed.angle - 90.0, cx, cy)),
        ),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn black(a: f32) -> Rgba {
        Rgba {
            r: 0.0,
            g: 0.0,
            b: 0.0,
            a,
            modern: None,
        }
    }

    fn placed(start: [f32; 2], end: [f32; 2]) -> paint::Placed {
        paint::Placed {
            kind: 2,
            start,
            end,
            center: [0.0; 2],
            radius: [0.0; 2],
            angle: 0.0,
            stops: vec![(black(1.0), 0.0), (black(1.0), 0.9), (black(0.0), 1.0)],
        }
    }

    #[test]
    fn a_repeating_image_that_fills_its_area_is_one_tile() {
        let bounds = [0.0, 0.0, 374.0, 844.0];
        let (width, height, _) = pixels(bounds, 3.0);
        let grid = Grid {
            bounds,
            scale: [width as f32 / bounds[2], height as f32 / bounds[3]],
        };
        let areas = [(bounds, [[0.0; 2]; 4]); 3];
        let tiling = tiles(&Mask::default(), 0, &areas, &grid, None);
        assert_eq!(tiling.rects.len(), 1);
    }

    #[test]
    fn axis_aligned_gradients_fill_as_a_stretched_strip() {
        let bounds = [-0.0, 0.083, 130.0, 212.6];
        let (width, height, placement) = pixels(bounds, 3.0);
        let cases = [
            (
                [0.0, 0.0, 130.0, 212.7],
                [0.0, 0.0, 130.0, 212.7],
                placed([65.0, 212.7], [65.0, 0.0]),
            ),
            (
                [0.0, 0.0, 130.0, 212.7],
                [0.0, 0.0, 130.0, 212.7],
                placed([130.0, 100.0], [0.0, 100.0]),
            ),
            (
                [0.0, 20.0, 130.0, 80.5],
                [-5.0, 20.0, 140.0, 80.5],
                placed([65.0, 0.0], [65.0, 80.5]),
            ),
        ];
        for (rect, target, placed) in cases {
            let mut strip = Pixmap::new(width, height).expect("pixmap");
            let (axis, line) =
                gradient_strip([width, height], &placed, rect, target, bounds, placement)
                    .expect("strip");
            stretch(&mut strip, axis, &line);
            let mut full = Pixmap::new(width, height).expect("pixmap");
            full.fill_rect(
                Rect::from_xywh(target[0], target[1], target[2], target[3]).expect("rect"),
                &Paint {
                    shader: shader(&placed, Transform::from_translate(rect[0], rect[1]))
                        .expect("shader"),
                    ..Paint::default()
                },
                placement,
                None,
            );
            let largest = strip
                .data()
                .iter()
                .zip(full.data())
                .map(|(a, b)| a.abs_diff(*b))
                .max();
            assert!(largest <= Some(1), "{largest:?}");
        }
    }
}
