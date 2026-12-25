use rustc_hash::{FxHashMap as HashMap, FxHashSet as HashSet};
use std::hash::{Hash, Hasher};
use std::ops::Range;

use usvg::tiny_skia_path::{self, PathSegment};

use crate::paint::{self, Affine};
use crate::style::{ComputedStyle, Display};
use crate::svg::{Fallback, SvgPaint};
use crate::text::TextMeasurer;
use crate::tree::{Kind, NodeId, Tree};
use crate::values::{Len, Rgba, serialize_number};

pub const MOVE: u8 = 0;
pub const LINE: u8 = 1;
pub const QUAD: u8 = 2;
pub const CUBIC: u8 = 3;
pub const CLOSE: u8 = 4;

const PASSTHROUGH: &[&str] = &[
    "d",
    "x",
    "y",
    "width",
    "height",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "x1",
    "y1",
    "x2",
    "y2",
    "points",
    "pathLength",
    "offset",
    "gradientUnits",
    "gradientTransform",
    "spreadMethod",
    "fx",
    "fy",
    "fr",
    "href",
    "xlink:href",
    "clipPathUnits",
    "maskUnits",
    "maskContentUnits",
    "patternUnits",
    "patternContentUnits",
    "patternTransform",
    "viewBox",
    "preserveAspectRatio",
    "refX",
    "refY",
    "markerWidth",
    "markerHeight",
    "markerUnits",
    "orient",
    "marker-start",
    "marker-mid",
    "marker-end",
    "mask-type",
    "filter",
    "filterUnits",
    "primitiveUnits",
    "in",
    "in2",
    "result",
    "stdDeviation",
    "dx",
    "dy",
    "flood-color",
    "flood-opacity",
    "lighting-color",
    "color-interpolation-filters",
    "operator",
    "k1",
    "k2",
    "k3",
    "k4",
    "values",
    "type",
    "mode",
    "radius",
    "baseFrequency",
    "numOctaves",
    "seed",
    "stitchTiles",
    "scale",
    "xChannelSelector",
    "yChannelSelector",
    "edgeMode",
    "tableValues",
    "slope",
    "intercept",
    "amplitude",
    "exponent",
    "kernelMatrix",
    "order",
    "divisor",
    "bias",
    "targetX",
    "targetY",
    "preserveAlpha",
    "surfaceScale",
    "diffuseConstant",
    "specularConstant",
    "specularExponent",
    "kernelUnitLength",
    "azimuth",
    "elevation",
    "pointsAtX",
    "pointsAtY",
    "pointsAtZ",
    "limitingConeAngle",
    "z",
];

const SKIPPED: [&str; 5] = ["style", "title", "desc", "metadata", "script"];

const GENERATED: &str = "__sn";

pub(crate) const RUN_PREFIX: &str = "__snrun";

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Markup {
    pub text: String,
    pub ids: HashMap<String, NodeId>,
    pub non_scaling: HashSet<NodeId>,
    pub wide: HashMap<(NodeId, bool), Rgba>,
    pub boxes: HashMap<NodeId, [f32; 4]>,
    pub viewports: HashMap<NodeId, [f32; 2]>,
    pub images: HashMap<NodeId, Picture>,
    pub runs: HashMap<String, crate::svg_text::Run>,
    pub carriers: HashMap<String, NodeId>,
    pub glyphs: HashMap<String, Option<f32>>,
    pub foreign: HashSet<NodeId>,
    pub sources: Sources,
}

impl Markup {
    fn run(&self, path: &usvg::Path) -> Option<(crate::svg_text::Run, NodeId)> {
        if let Some(run) = self.runs.get(path.id()) {
            return Some((run.clone(), run.owner));
        }
        let fill = path.fill().filter(|fill| fill.opacity().get() == 0.0)?;
        let usvg::Paint::Color(color) = fill.paint() else {
            return None;
        };
        let index = (usize::from(color.red) << 16)
            | (usize::from(color.green) << 8)
            | usize::from(color.blue);
        let run = self.runs.get(&format!("{RUN_PREFIX}{index}"))?;
        let bounds = path.data().bounds();
        let close = |a: f32, b: f32| (a - b).abs() < 0.01;
        (close(bounds.x(), run.x)
            && close(bounds.y(), run.y - run.ascent)
            && close(bounds.width(), run.width.max(0.001))
            && close(bounds.height(), (run.ascent + run.descent).max(0.001)))
        .then(|| (run.clone(), u32::MAX))
    }
}

#[derive(Default, Clone)]
pub struct Sources {
    pub wanted: Vec<String>,
    pub kinds: HashMap<String, usvg::ImageKind>,
    pub generation: u64,
}

impl PartialEq for Sources {
    fn eq(&self, other: &Self) -> bool {
        self.wanted == other.wanted && self.generation == other.generation
    }
}

impl std::fmt::Debug for Sources {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("Sources")
            .field("wanted", &self.wanted)
            .field("generation", &self.generation)
            .finish()
    }
}

impl Sources {
    pub fn insert(&mut self, href: &str, picture: &crate::mask::Picture) -> Option<()> {
        let kind = match picture {
            crate::mask::Picture::Raster(pixmap, _) => {
                usvg::ImageKind::PNG(std::sync::Arc::new(pixmap.encode_png().ok()?))
            }
            crate::mask::Picture::Vector(tree) => usvg::ImageKind::SVG((**tree).clone()),
        };
        self.kinds.insert(href.to_owned(), kind);
        Some(())
    }
}

fn decode_raster(kind: &usvg::ImageKind) -> Option<resvg::tiny_skia::Pixmap> {
    match kind {
        usvg::ImageKind::JPEG(data)
        | usvg::ImageKind::PNG(data)
        | usvg::ImageKind::GIF(data)
        | usvg::ImageKind::WEBP(data) => crate::canvas::image::decode(data),
        usvg::ImageKind::SVG(_) => None,
    }
}

pub(crate) fn resolvers(sources: &Sources) -> usvg::Resolvers<'_> {
    resvg::set_raster_decoder(decode_raster);
    usvg::Resolvers {
        image_href: usvg::ImageHrefResolver {
            resolve_data: usvg::ImageHrefResolver::default_data_resolver(),
            resolve_string: Box::new(move |href, _, _| sources.kinds.get(href.trim()).cloned()),
        },
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Picture {
    pub href: String,
    pub align: u8,
    pub slice: bool,
    pub pixelated: bool,
}

fn picture(element: &crate::tree::Element) -> Picture {
    let aspect = element
        .attr("preserveAspectRatio")
        .and_then(|value| value.parse::<svgtypes::AspectRatio>().ok())
        .unwrap_or_default();
    Picture {
        href: element
            .attr("href")
            .or_else(|| element.attr("xlink:href"))
            .unwrap_or_default()
            .trim()
            .to_owned(),
        align: match aspect.align {
            svgtypes::Align::None => 0,
            svgtypes::Align::XMinYMin => 1,
            svgtypes::Align::XMidYMin => 2,
            svgtypes::Align::XMaxYMin => 3,
            svgtypes::Align::XMinYMid => 4,
            svgtypes::Align::XMidYMid => 5,
            svgtypes::Align::XMaxYMid => 6,
            svgtypes::Align::XMinYMax => 7,
            svgtypes::Align::XMidYMax => 8,
            svgtypes::Align::XMaxYMax => 9,
        },
        slice: aspect.slice,
        pixelated: false,
    }
}

fn escape(out: &mut String, value: &str) {
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
}

fn attribute(out: &mut String, name: &str, value: &str) {
    out.push(' ');
    out.push_str(name);
    out.push_str("=\"");
    escape(out, value);
    out.push('"');
}

fn hex(color: Rgba) -> String {
    let channel = |value: f32| (value.clamp(0.0, 1.0) * 255.0).round() as u8;
    format!(
        "#{:02x}{:02x}{:02x}",
        channel(color.r),
        channel(color.g),
        channel(color.b)
    )
}

fn length(len: Len) -> String {
    if len.pct != 0.0 && len.px == 0.0 {
        format!("{}%", len.pct)
    } else {
        len.px.to_string()
    }
}

fn paint_attributes(out: &mut String, name: &str, paint: &SvgPaint, opacity: f32, current: Rgba) {
    let opacity_name = format!("{name}-opacity");
    match paint {
        SvgPaint::None => attribute(out, name, "none"),
        SvgPaint::Color(color) => {
            let rgba = color.resolve(current);
            attribute(out, name, &hex(rgba));
            attribute(out, &opacity_name, &(opacity * rgba.a).to_string());
        }
        SvgPaint::Url(url, fallback) => {
            let fallback = match fallback {
                None => String::new(),
                Some(Fallback::None) => " none".to_owned(),
                Some(Fallback::Color(color)) => format!(" {}", hex(color.resolve(current))),
            };
            attribute(out, name, &format!("url({url}){fallback}"));
            attribute(out, &opacity_name, &opacity.to_string());
        }
    }
}

struct Writer<'a> {
    tree: &'a Tree,
    styles: &'a crate::tree::NodeVec<Option<std::rc::Rc<ComputedStyle>>>,
    measurer: &'a dyn TextMeasurer,
    root: NodeId,
    reference: [f32; 2],
    objects: Option<&'a HashMap<String, [[f32; 4]; 2]>>,
    pending: bool,
    clipping: bool,
    effect: bool,
    external: bool,
    scope: Option<HashMap<String, NodeId>>,
    markup: Markup,
}

fn glyph_outline(
    run: &crate::svg_text::Run,
    placement: Option<[f32; 6]>,
) -> Option<tiny_skia_path::Path> {
    use crate::canvas::text::{FontSpec, TextRequest};
    let glyphs = crate::canvas::text::source().run(&TextRequest {
        text: &run.text,
        font: &FontSpec {
            family: run.family.clone(),
            size: run.size,
            weight: run.weight,
            italic: run.italic,
            ..FontSpec::default()
        },
        letter_spacing: run.letter_spacing,
        word_spacing: 0.0,
        kerning: true,
        rtl: false,
    });
    let [a, b, c, d, e, f] = placement.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    glyphs.path?.transform(
        tiny_skia_path::Transform::from_row(a, b, c, d, e, f).pre_translate(run.x, run.y),
    )
}

fn path_data(path: &tiny_skia_path::Path) -> String {
    let mut out = String::new();
    for segment in path.segments() {
        let (verb, points) = match segment {
            PathSegment::MoveTo(p) => ('M', vec![p]),
            PathSegment::LineTo(p) => ('L', vec![p]),
            PathSegment::QuadTo(p1, p) => ('Q', vec![p1, p]),
            PathSegment::CubicTo(p1, p2, p) => ('C', vec![p1, p2, p]),
            PathSegment::Close => ('Z', Vec::new()),
        };
        out.push(verb);
        for point in points {
            out.push_str(&format!("{} {} ", point.x, point.y));
        }
    }
    out
}

impl Writer<'_> {
    fn outlines(&mut self, id: NodeId) -> String {
        let runs =
            crate::svg_text::layout(self.tree, self.styles, id, self.reference, self.measurer);
        let mut data = String::new();
        for run in runs {
            if let Some(path) = glyph_outline(&run, run.local) {
                data.push_str(&path_data(&path));
            }
            let name = format!("{GENERATED}run{}", self.markup.runs.len());
            self.markup.runs.insert(name, run);
        }
        data
    }

    fn target(&mut self, name: &str) -> Option<NodeId> {
        let mut key = String::new();
        escape(&mut key, name);
        self.target_named(&key)
    }

    fn finish(mut self) -> Markup {
        if let Some(open) = self.markup.text.strip_suffix("</svg>") {
            let open = open.len();
            self.markup.text.truncate(open);
        }
        let mut scanned = 0;
        let mut written: HashSet<NodeId> = HashSet::default();
        let mut opened = false;
        loop {
            let mut edits = Vec::new();
            let mut wanted = Vec::new();
            for (range, attribute) in references(&self.markup.text[scanned..]) {
                let range = range.start + scanned..range.end + scanned;
                let name = self.markup.text[range.clone()].to_owned();
                let Some(target) = self.target_named(&name) else {
                    edits.push(range);
                    continue;
                };
                let Some(element) = self.tree.element(target) else {
                    edits.push(range);
                    continue;
                };
                if !element.svg || !links(&attribute, &element.tag) {
                    edits.push(range);
                    continue;
                }
                if self.markup.ids.get(&unescaped(&name)) != Some(&target) && written.insert(target)
                {
                    wanted.push(target);
                }
            }
            for range in edits.into_iter().rev() {
                self.markup
                    .text
                    .replace_range(range, &format!("{GENERATED}missing"));
            }
            scanned = self.markup.text.len();
            if wanted.is_empty() {
                break;
            }
            if !opened {
                self.markup.text.push_str("<defs>");
                scanned = self.markup.text.len();
                opened = true;
            }
            let (reference, external) = (self.reference, self.external);
            self.external = true;
            for target in wanted {
                if let Some(owner) = self
                    .tree
                    .svg_root(target)
                    .and_then(|owner| self.tree.element(owner))
                {
                    self.reference = viewport(owner, reference);
                }
                self.element(target, None);
                self.reference = reference;
            }
            self.external = external;
        }
        if opened {
            self.markup.text.push_str("</defs>");
        }
        self.markup.text.push_str("</svg>");
        self.markup
    }

    fn target_named(&mut self, escaped: &str) -> Option<NodeId> {
        let (tree, root) = (self.tree, self.root);
        self.scope
            .get_or_insert_with(|| scope_ids(tree, root))
            .get(escaped)
            .copied()
    }

    fn runs(&mut self, id: NodeId) {
        let runs =
            crate::svg_text::layout(self.tree, self.styles, id, self.reference, self.measurer);
        let mut bounds: Option<[f32; 4]> = None;
        let mut owners: Vec<NodeId> = Vec::new();
        for run in &runs {
            let [x, y, width, height] = run.cells();
            bounds = Some(bounds.map_or([x, y, width, height], |rect| {
                let left = rect[0].min(x);
                let top = rect[1].min(y);
                [
                    left,
                    top,
                    (rect[0] + rect[2]).max(x + width) - left,
                    (rect[1] + rect[3]).max(y + height) - top,
                ]
            }));
            if !owners.contains(&run.owner) {
                owners.push(run.owner);
            }
        }
        let [x, y, width, height] = bounds.unwrap_or_default();
        for owner in owners {
            let Some(style) = self.styles.get(owner).and_then(Option::as_deref) else {
                continue;
            };
            let svg = &style.svg;
            let served = |paint: &SvgPaint| matches!(paint, SvgPaint::Url(..));
            if !served(&svg.fill) && !served(&svg.stroke) {
                continue;
            }
            let name = format!("{GENERATED}paint{owner}");
            let out = &mut self.markup.text;
            out.push_str("<rect");
            attribute(out, "id", &name);
            for (key, value) in [("x", x), ("y", y), ("width", width), ("height", height)] {
                attribute(out, key, &value.to_string());
            }
            attribute(out, "visibility", "hidden");
            paint_attributes(out, "fill", &svg.fill, svg.fill_opacity, style.color);
            paint_attributes(out, "stroke", &svg.stroke, svg.stroke_opacity, style.color);
            attribute(out, "stroke-width", &length(svg.stroke_width));
            out.push_str("/>");
            self.markup.carriers.insert(name, owner);
        }
        for run in runs {
            let name = format!("{RUN_PREFIX}{}", self.markup.runs.len());
            let out = &mut self.markup.text;
            out.push_str("<rect");
            attribute(out, "id", &name);
            attribute(out, "x", &run.x.to_string());
            attribute(out, "y", &(run.y - run.ascent).to_string());
            attribute(out, "width", &run.width.max(0.001).to_string());
            attribute(
                out,
                "height",
                &(run.ascent + run.descent).max(0.001).to_string(),
            );
            attribute(
                out,
                "fill",
                &format!("#{:06x}", self.markup.runs.len() & 0xff_ffff),
            );
            attribute(out, "fill-opacity", "0");
            attribute(out, "stroke", "none");
            if let Some(local) = run.local {
                let values: Vec<String> = local.iter().map(f32::to_string).collect();
                attribute(out, "transform", &format!("matrix({})", values.join(" ")));
            }
            out.push_str("/>");
            if self.effect {
                self.glyphs(&run);
            }
            self.markup.runs.insert(name, run);
        }
    }

    fn glyphs(&mut self, run: &crate::svg_text::Run) {
        let Some(style) = self
            .styles
            .get(run.owner)
            .and_then(Option::as_ref)
            .filter(|style| style.visible)
        else {
            return;
        };
        let placement = run.paint.or(run.local);
        let Some(path) = glyph_outline(run, placement) else {
            return;
        };
        let name = format!("{GENERATED}glyphs{}", self.markup.glyphs.len());
        let svg = &style.svg;
        let out = &mut self.markup.text;
        out.push_str("<path");
        attribute(out, "id", &name);
        attribute(out, "d", &path_data(&path));
        paint_attributes(out, "fill", &svg.fill, svg.fill_opacity, style.color);
        paint_attributes(out, "stroke", &svg.stroke, svg.stroke_opacity, style.color);
        attribute(out, "stroke-width", &length(svg.stroke_width));
        out.push_str("/>");
        let [_, b, c, d, _, f] = placement.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        let anchor = (b == 0.0 && c == 0.0).then_some(d * run.y + f);
        self.markup.glyphs.insert(name, anchor);
    }

    fn element(&mut self, id: NodeId, size: Option<[f32; 2]>) {
        let effect = self.effect;
        if let (Some(element), Some(style)) = (
            self.tree.element(id),
            self.styles.get(id).and_then(Option::as_deref),
        ) {
            self.effect |= matches!(element.tag.as_str(), "mask" | "pattern")
                || (size.is_none()
                    && (!style.paint.filters.is_empty()
                        || style
                            .svg
                            .mask
                            .as_deref()
                            .and_then(crate::mask::Mask::url)
                            .is_some()));
        }
        self.write(id, size);
        self.effect = effect;
    }

    fn write(&mut self, id: NodeId, size: Option<[f32; 2]>) {
        let Some(element) = self.tree.element(id) else {
            return;
        };
        let Some(style) = self.styles.get(id).and_then(Option::as_deref) else {
            return;
        };
        if !element.svg || SKIPPED.contains(&element.tag.as_str()) {
            return;
        }
        let is_image = element.tag == "image";
        if is_image {
            self.markup.images.insert(
                id,
                Picture {
                    pixelated: style.svg.image_rendering >= 2,
                    ..picture(element)
                },
            );
        }
        let is_text = element.tag == "text";
        let is_foreign = element.tag == "foreignObject";
        if is_foreign && !self.external {
            self.markup.foreign.insert(id);
        }
        let outlined = is_text && self.clipping;
        let written = match element.tag.as_str() {
            "image" | "foreignObject" => "rect",
            "text" if outlined => "path",
            "text" => "g",
            tag => tag,
        };
        let name = element
            .id
            .clone()
            .filter(|name| self.target(name) == Some(id))
            .unwrap_or_else(|| format!("{GENERATED}{id}"));
        let out = &mut self.markup.text;
        let start = out.len();
        out.push('<');
        out.push_str(written);
        attribute(out, "id", &name);
        self.markup.ids.insert(name.clone(), id);
        if let Some([width, height]) = size {
            attribute(out, "xmlns", "http://www.w3.org/2000/svg");
            attribute(out, "width", &width.max(EMPTY_EXTENT).to_string());
            attribute(out, "height", &height.max(EMPTY_EXTENT).to_string());
        }
        let empty = size.is_some_and(empty_viewport);
        for (key, value) in &element.attrs {
            let is_root_size = size.is_some()
                && (matches!(key.as_str(), "width" | "height")
                    || empty && matches!(key.as_str(), "viewBox" | "preserveAspectRatio"));
            if is_root_size
                || !PASSTHROUGH.contains(&key.as_str())
                || crate::svg::maps(&element.tag, key)
                || (key == "filter" && size.is_none() && !style.paint.filters.is_empty())
            {
                continue;
            }
            attribute(out, key.strip_prefix("xlink:").unwrap_or(key), value);
        }
        let svg = &style.svg;
        let tag = element.tag.as_str();
        for (key, value) in [
            ("cx", Some(svg.cx)),
            ("cy", Some(svg.cy)),
            ("r", Some(svg.r)),
            ("rx", svg.rx),
            ("ry", svg.ry),
            ("x", Some(svg.x)),
            ("y", Some(svg.y)),
            ("width", style.width),
            ("height", style.height),
        ] {
            if let Some(len) = value
                && crate::svg::maps(tag, key)
                && (size.is_none() || !matches!(key, "x" | "y"))
            {
                attribute(out, key, &length(len));
            }
        }
        if tag == "path"
            && let Some(data) = &svg.d
        {
            attribute(out, "d", data);
        }
        if size.is_none()
            && !style.paint.filters.is_empty()
            && let Some(filters) = style.css_value("filter")
        {
            attribute(
                out,
                "filter",
                &filters.replace("url(\"", "url(").replace("\")", ")"),
            );
        }
        for (key, url) in [
            ("clip-path", svg.clip_path.as_deref()),
            ("mask", svg.mask.as_deref().and_then(crate::mask::Mask::url)),
        ] {
            if let Some(url) = url {
                attribute(out, key, &format!("url({url})"));
            }
        }
        attribute(
            out,
            "clip-rule",
            crate::svg::FILL_RULES[usize::from(if outlined { 0 } else { svg.clip_rule })],
        );
        let current = style.color;
        if style.display == Display::None {
            attribute(out, "display", "none");
        }
        if !style.visible {
            attribute(out, "visibility", "hidden");
        }
        if is_image || is_foreign {
            attribute(out, "fill", "#000000");
            attribute(out, "fill-opacity", "0");
            attribute(out, "stroke", "none");
        } else {
            paint_attributes(out, "fill", &svg.fill, svg.fill_opacity, current);
            if matches!(svg.stroke, SvgPaint::None) && matches!(style.pointer_events, 4 | 5 | 8 | 9)
            {
                attribute(out, "stroke", "#000000");
                attribute(out, "stroke-opacity", "0");
            } else {
                paint_attributes(out, "stroke", &svg.stroke, svg.stroke_opacity, current);
            }
        }
        for (paint, is_stroke) in [(&svg.fill, false), (&svg.stroke, true)] {
            if let SvgPaint::Color(color) = paint
                && color.resolve(current).modern.is_some()
            {
                self.markup
                    .wide
                    .insert((id, is_stroke), color.resolve(current));
            }
        }
        attribute(
            out,
            "fill-rule",
            crate::svg::FILL_RULES[usize::from(svg.fill_rule)],
        );
        attribute(out, "stroke-width", &length(svg.stroke_width));
        attribute(
            out,
            "stroke-linecap",
            crate::svg::LINECAPS[usize::from(svg.linecap)],
        );
        attribute(
            out,
            "stroke-linejoin",
            crate::svg::LINEJOINS[usize::from(svg.linejoin)],
        );
        attribute(out, "stroke-miterlimit", &svg.miterlimit.to_string());
        if !svg.dasharray.is_empty() {
            let dashes: Vec<String> = svg.dasharray.iter().map(|len| length(*len)).collect();
            attribute(out, "stroke-dasharray", &dashes.join(" "));
            attribute(out, "stroke-dashoffset", &length(svg.dashoffset));
        }
        if matches!(
            element.tag.as_str(),
            "path" | "line" | "polyline" | "polygon"
        ) {
            for (name, target) in crate::svg::MARKERS.iter().zip(&svg.markers) {
                if let Some(target) = target.as_deref().filter(|target| target.starts_with('#')) {
                    attribute(out, name, &format!("url({target})"));
                }
            }
        }
        if let Some(order) = svg.paint_order {
            let words: Vec<&str> = order
                .iter()
                .map(|index| crate::svg::PAINT_ORDER[usize::from(*index)])
                .collect();
            attribute(out, "paint-order", &words.join(" "));
        }
        if svg.shape_rendering != 0 {
            attribute(
                out,
                "shape-rendering",
                crate::svg::SHAPE_RENDERINGS[usize::from(svg.shape_rendering)],
            );
        }
        if element.tag == "filter" || element.tag.starts_with("fe") {
            attribute(
                out,
                "color-interpolation-filters",
                if svg.color_interpolation_filters == 1 {
                    "sRGB"
                } else {
                    "linearRGB"
                },
            );
        }
        if matches!(element.tag.as_str(), "feFlood" | "feDropShadow") {
            let color = svg.flood_color.resolve(current);
            attribute(out, "flood-color", &hex(color));
            attribute(
                out,
                "flood-opacity",
                &(svg.flood_opacity * color.a).to_string(),
            );
        }
        if element.tag == "mask" && svg.alpha_mask {
            attribute(out, "mask-type", "alpha");
        }
        if matches!(
            element.tag.as_str(),
            "feDiffuseLighting" | "feSpecularLighting"
        ) {
            attribute(
                out,
                "lighting-color",
                &hex(svg.lighting_color.resolve(current)),
            );
        }
        if size.is_none() && style.opacity < 1.0 {
            attribute(out, "opacity", &style.opacity.to_string());
        }
        if element.tag == "stop" {
            let color = svg.stop_color.resolve(current);
            attribute(out, "stop-color", &hex(color));
            attribute(
                out,
                "stop-opacity",
                &(svg.stop_opacity * color.a).to_string(),
            );
        }
        let [width, height] = self.reference;
        let reference = match style.svg.transform_box {
            0 => Some([0.0, 0.0, width, height]),
            kind => self
                .objects
                .and_then(|objects| objects.get(&name))
                .map(|boxes| boxes[usize::from(kind % 2 == 0)]),
        };
        if size.is_none() {
            self.markup.viewports.insert(id, self.reference);
        }
        if size.is_none()
            && let Some(reference) = reference
        {
            self.markup.boxes.insert(id, reference);
        }
        if size.is_none() && style.paint.has_transform() {
            if let Some([x, y, width, height]) = reference {
                let (x, y) = (f64::from(x), f64::from(y));
                let matrix = paint::multiply(
                    &paint::multiply(
                        &paint::translation(x, y, 0.0),
                        &paint::full_matrix(&style.paint, [width, height], None),
                    ),
                    &paint::translation(-x, -y, 0.0),
                );
                let values: Vec<String> =
                    paint::affine(&matrix).iter().map(f32::to_string).collect();
                attribute(out, "transform", &format!("matrix({})", values.join(" ")));
            } else {
                self.pending = true;
            }
        }
        if svg.non_scaling_stroke {
            self.markup.non_scaling.insert(id);
        }
        if outlined {
            let data = self.outlines(id);
            attribute(&mut self.markup.text, "d", &data);
            self.markup.text.push_str("/>");
            return;
        }
        self.markup.text.push('>');
        let mut companion = None;
        if is_image && self.effect {
            let opening = &self.markup.text[start..self.markup.text.len() - 1];
            let image = format!(
                "<image{}/>",
                opening.strip_prefix("<rect").unwrap_or_default().replacen(
                    &format!(" id=\"{name}\""),
                    "",
                    1
                )
            );
            companion = Some(image);
            let href = picture(element).href;
            let is_data = href
                .get(..5)
                .is_some_and(|scheme| scheme.eq_ignore_ascii_case("data:"));
            if !is_data && !self.markup.sources.wanted.contains(&href) {
                self.markup.sources.wanted.push(href);
            }
        }
        if is_text {
            self.runs(id);
            self.markup.text.push_str("</g>");
            return;
        }
        if is_foreign {
            self.markup.text.push_str("</rect>");
            return;
        }
        let children: Vec<NodeId> = self
            .tree
            .children(id)
            .filter(|&child| matches!(self.tree.node(child).kind, Kind::Element(_)))
            .collect();
        let outer = self.reference;
        if size.is_none() && element.tag == "svg" {
            self.reference = viewport(element, outer);
        }
        let clipping = self.clipping;
        self.clipping |= element.tag == "clipPath";
        for child in children {
            self.element(child, None);
        }
        self.clipping = clipping;
        self.reference = outer;
        let out = &mut self.markup.text;
        out.push_str("</");
        out.push_str(written);
        out.push('>');
        if let Some(companion) = companion {
            out.push_str(&companion);
        }
    }
}

fn scope_order(tree: &Tree, node: NodeId) -> impl Iterator<Item = NodeId> + '_ {
    let mut root = node;
    while let Some(parent) = tree.dom_parent(root) {
        root = parent;
    }
    let mut stack = vec![root];
    std::iter::from_fn(move || {
        let node = stack.pop()?;
        let children: Vec<NodeId> = tree.dom_element_children(node).collect();
        stack.extend(children.into_iter().rev());
        Some(node)
    })
}

fn scope_ids(tree: &Tree, node: NodeId) -> HashMap<String, NodeId> {
    let mut ids = HashMap::default();
    for node in scope_order(tree, node) {
        if let Some(id) = tree.element(node).and_then(|element| element.id.as_deref()) {
            let mut key = String::new();
            escape(&mut key, id);
            ids.entry(key).or_insert(node);
        }
    }
    ids
}

pub fn first_by_id(tree: &Tree, scope: NodeId, id: &str) -> Option<NodeId> {
    scope_order(tree, scope)
        .find(|&node| tree.element(node).and_then(|element| element.id.as_deref()) == Some(id))
}

fn unescaped(text: &str) -> String {
    text.replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn references(text: &str) -> Vec<(Range<usize>, String)> {
    let mut out = Vec::new();
    for (marker, end) in [("url(#", ')'), ("href=\"#", '"')] {
        let mut from = 0;
        while let Some(found) = text[from..].find(marker) {
            let start = from + found + marker.len();
            let Some(length) = text[start..].find(end) else {
                break;
            };
            from = start + length;
            let value = text[..start].rfind("=\"").unwrap_or(0);
            let name = text[..value]
                .rfind(' ')
                .map_or("", |space| &text[space + 1..value]);
            out.push((start..start + length, name.to_owned()));
        }
    }
    out
}

fn links(attribute: &str, tag: &str) -> bool {
    match attribute {
        "clip-path" => tag == "clipPath",
        "mask" => tag == "mask",
        "filter" => tag == "filter",
        "fill" | "stroke" => matches!(tag, "linearGradient" | "radialGradient" | "pattern"),
        "marker-start" | "marker-mid" | "marker-end" => tag == "marker",
        _ => true,
    }
}

const EMPTY_EXTENT: f32 = 1e-3;

pub fn empty_viewport([width, height]: [f32; 2]) -> bool {
    width <= 0.0 || height <= 0.0
}

pub fn markup(
    tree: &Tree,
    styles: &crate::tree::NodeVec<Option<std::rc::Rc<ComputedStyle>>>,
    root: NodeId,
    size: [f32; 2],
    measurer: &dyn TextMeasurer,
) -> Markup {
    let reference = tree
        .element(root)
        .and_then(|element| element.attr("viewBox"))
        .and_then(crate::svg::view_box)
        .filter(|_| !empty_viewport(size))
        .map_or(size, |[_, _, width, height]| [width, height]);
    let mut writer = Writer {
        tree,
        styles,
        measurer,
        root,
        reference,
        objects: None,
        pending: false,
        clipping: false,
        effect: false,
        external: false,
        scope: None,
        markup: Markup::default(),
    };
    writer.element(root, Some(size));
    let pending = writer.pending;
    let first = writer.finish();
    if !pending {
        return first;
    }
    let objects = object_boxes(&first.text);
    let mut writer = Writer {
        tree,
        styles,
        measurer,
        root,
        reference,
        objects: Some(&objects),
        pending: false,
        clipping: false,
        effect: false,
        external: false,
        scope: None,
        markup: Markup::default(),
    };
    writer.element(root, Some(size));
    writer.finish()
}

pub struct Clip {
    pub list: std::sync::Arc<DisplayList>,
    pub levels: Vec<(usize, usize)>,
}

pub enum ClipSource<'a> {
    Shape(String),
    Url { owner: NodeId, id: &'a str },
}

pub fn clip(
    tree: &Tree,
    styles: &crate::tree::NodeVec<Option<std::rc::Rc<ComputedStyle>>>,
    measurer: &dyn TextMeasurer,
    source: &ClipSource,
    [width, height]: [f32; 2],
    scale: f32,
    previous: Option<&str>,
) -> Option<(String, Option<Clip>)> {
    let (width, height) = (serialize_number(width), serialize_number(height));
    let open =
        format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\">");
    let rect = |target: &str| {
        format!("<rect width=\"{width}\" height=\"{height}\" clip-path=\"url(#{target})\"/>")
    };
    let markup = match source {
        ClipSource::Shape(element) => {
            let target = format!("{GENERATED}clip");
            Markup {
                text: format!(
                    "{open}<clipPath id=\"{target}\">{element}</clipPath>{}</svg>",
                    rect(&target)
                ),
                ..Markup::default()
            }
        }
        ClipSource::Url { owner, id } => defs(tree, styles, measurer, *owner, open, &rect(id)),
    };
    if previous == Some(markup.text.as_str()) {
        return None;
    }
    let list = build(&markup, [0.0, 0.0], scale);
    let levels: Vec<(usize, usize)> = list
        .commands
        .iter()
        .filter_map(|command| match command {
            Command::Push { opacity, clips } if *opacity >= 1.0 => Some(*clips),
            _ => None,
        })
        .collect();
    let text = markup.text;
    if !levels.is_empty() {
        return Some((
            text,
            Some(Clip {
                list: std::sync::Arc::new(list),
                levels,
            }),
        ));
    }
    let levels = vec![(list.clips.len(), 0)];
    Some((
        text,
        list.commands.is_empty().then_some(Clip {
            list: std::sync::Arc::new(list),
            levels,
        }),
    ))
}

fn defs(
    tree: &Tree,
    styles: &crate::tree::NodeVec<Option<std::rc::Rc<ComputedStyle>>>,
    measurer: &dyn TextMeasurer,
    owner: NodeId,
    open: String,
    tail: &str,
) -> Markup {
    let reference = tree
        .element(owner)
        .and_then(|element| element.attr("viewBox"))
        .and_then(crate::svg::view_box)
        .map_or([1.0, 1.0], |[_, _, width, height]| [width, height]);
    let mut writer = Writer {
        tree,
        styles,
        measurer,
        root: owner,
        reference,
        objects: None,
        pending: false,
        clipping: false,
        effect: false,
        external: false,
        scope: None,
        markup: Markup {
            text: format!("{open}<defs>"),
            ..Markup::default()
        },
    };
    writer.element(owner, None);
    writer.markup.text.push_str("</defs>");
    writer.markup.text.push_str(tail);
    writer.finish()
}

pub fn reference_markup(
    tree: &Tree,
    styles: &crate::tree::NodeVec<Option<std::rc::Rc<ComputedStyle>>>,
    measurer: &dyn TextMeasurer,
    owner: NodeId,
    (attribute, id): (&str, &str),
    [width, height]: [f32; 2],
) -> String {
    let (width, height) = (serialize_number(width), serialize_number(height));
    let open =
        format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\">");
    let tail = format!("<rect width=\"{width}\" height=\"{height}\" {attribute}=\"url(#{id})\"/>");
    defs(tree, styles, measurer, owner, open, &tail).text
}

pub fn filter_content(markup: &str) -> Option<GroupFilter> {
    fn find(group: &usvg::Group) -> Option<&usvg::Group> {
        if group.filters().is_empty() {
            group.children().iter().find_map(|child| match child {
                usvg::Node::Group(child) => find(child),
                _ => None,
            })
        } else {
            Some(group)
        }
    }
    let tree = usvg::Tree::from_str(
        markup,
        &usvg::Options::default(),
        &resolvers(&Sources::default()),
    )
    .ok()?;
    let group = find(tree.root())?;
    Some(GroupFilter::new(group.filters(), group.abs_transform()))
}

pub fn mask_content(
    markup: &str,
    width: u32,
    height: u32,
    placement: usvg::Transform,
) -> Option<(resvg::tiny_skia::Pixmap, resvg::tiny_skia::MaskType)> {
    fn find(group: &usvg::Group) -> Option<&usvg::Mask> {
        group.mask().or_else(|| {
            group.children().iter().find_map(|child| match child {
                usvg::Node::Group(child) => find(child),
                _ => None,
            })
        })
    }
    let tree = usvg::Tree::from_str(
        markup,
        &usvg::Options::default(),
        &resolvers(&Sources::default()),
    )
    .ok()?;
    let mask = find(tree.root())?;
    Some((content(mask, placement, width, height)?, kind(mask)))
}

fn viewport(element: &crate::tree::Element, outer: [f32; 2]) -> [f32; 2] {
    if let Some([_, _, width, height]) = element.attr("viewBox").and_then(crate::svg::view_box) {
        return [width, height];
    }
    viewport_size(element, outer)
}

pub(crate) fn viewport_size(element: &crate::tree::Element, outer: [f32; 2]) -> [f32; 2] {
    let side = |name: &str, outer: f32| {
        element
            .attr(name)
            .and_then(|value| {
                let value = value.trim();
                match value.strip_suffix('%') {
                    Some(pct) => pct
                        .trim()
                        .parse::<f32>()
                        .ok()
                        .map(|pct| pct / 100.0 * outer),
                    None => value.trim_end_matches("px").parse::<f32>().ok(),
                }
            })
            .unwrap_or(outer)
    };
    [side("width", outer[0]), side("height", outer[1])]
}

fn object_boxes(text: &str) -> HashMap<String, [[f32; 4]; 2]> {
    fn rect(rect: Option<usvg::Rect>) -> [f32; 4] {
        rect.map_or([0.0; 4], |rect| {
            [rect.x(), rect.y(), rect.width(), rect.height()]
        })
    }
    fn walk(group: &usvg::Group, out: &mut HashMap<String, [[f32; 4]; 2]>) {
        for node in group.children() {
            if !node.id().is_empty() {
                out.insert(
                    node.id().to_owned(),
                    [rect(node.bounding_box()), rect(node.stroke_bounding_box())],
                );
            }
            if let usvg::Node::Group(child) = node {
                walk(child, out);
            }
        }
    }
    let mut out = HashMap::default();
    if let Ok(tree) = usvg::Tree::from_str(
        text,
        &usvg::Options::default(),
        &resolvers(&Sources::default()),
    ) {
        walk(tree.root(), &mut out);
    }
    out
}

pub const ALIASED: u8 = 2;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Shape {
    pub verbs: (usize, usize),
    pub points: (usize, usize),
    pub transform: Affine,
    pub rule: u8,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Paint {
    Color(Rgba),
    Linear {
        start: [f32; 2],
        end: [f32; 2],
        transform: Affine,
        spread: u8,
        stops: (usize, usize),
    },
    Radial {
        focal: [f32; 2],
        center: [f32; 2],
        radius: f32,
        focal_radius: f32,
        transform: Affine,
        spread: u8,
        stops: (usize, usize),
    },
    Pattern {
        tile: usize,
        transform: Affine,
    },
}

impl Paint {
    fn transformed(self, by: &Affine) -> Self {
        match self {
            Self::Color(_) => self,
            Self::Linear {
                start,
                end,
                transform,
                spread,
                stops,
            } => Self::Linear {
                start,
                end,
                transform: concat(by, &transform),
                spread,
                stops,
            },
            Self::Radial {
                focal,
                center,
                radius,
                focal_radius,
                transform,
                spread,
                stops,
            } => Self::Radial {
                focal,
                center,
                radius,
                focal_radius,
                transform: concat(by, &transform),
                spread,
                stops,
            },
            Self::Pattern { tile, transform } => Self::Pattern {
                tile,
                transform: concat(by, &transform),
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Stroke {
    pub width: f32,
    pub cap: u8,
    pub join: u8,
    pub miter: f32,
    pub dashes: (usize, usize),
    pub offset: f32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct HitRule {
    pub fill: bool,
    pub stroke: bool,
    pub bbox: bool,
    pub even_odd: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Effect {
    pub opacity: f32,
    pub clips: Vec<(usize, usize)>,
    pub mask: Option<usize>,
    pub filter: Option<usize>,
}

#[derive(Debug, Clone)]
pub struct GroupFilter {
    pub filters: Vec<std::sync::Arc<usvg::filter::Filter>>,
    pub transform: usvg::Transform,
    pub region: [f32; 4],
    pub key: u64,
}

impl PartialEq for GroupFilter {
    fn eq(&self, other: &Self) -> bool {
        self.key == other.key
    }
}

impl GroupFilter {
    fn new(filters: &[std::sync::Arc<usvg::filter::Filter>], transform: usvg::Transform) -> Self {
        let region = filters
            .iter()
            .filter_map(|filter| filter.rect().transform(transform))
            .reduce(|found, rect| {
                usvg::NonZeroRect::from_ltrb(
                    found.left().min(rect.left()),
                    found.top().min(rect.top()),
                    found.right().max(rect.right()),
                    found.bottom().max(rect.bottom()),
                )
                .unwrap_or(found)
            })
            .map_or([0.0; 4], |rect| {
                [rect.x(), rect.y(), rect.width(), rect.height()]
            });
        let mut hasher = rustc_hash::FxHasher::default();
        format!("{filters:?}{transform:?}{region:?}").hash(&mut hasher);
        GroupFilter {
            filters: filters.to_vec(),
            transform,
            region,
            key: hasher.finish().max(1),
        }
    }

    pub fn reach(&self, [width, height]: [f32; 2]) -> f32 {
        let [x, y, w, h] = self.region;
        [-x, -y, x + w - width, y + h - height]
            .into_iter()
            .fold(0.0, f32::max)
            .ceil()
    }

    pub fn apply(&self, rect: [f32; 4], width: u32, height: u32, pixels: &mut [u8]) -> bool {
        use resvg::tiny_skia::{
            FilterQuality, IntRect, Pixmap, PixmapMut, PixmapPaint, Rect, Transform,
        };
        if rect[2] <= 0.0 || rect[3] <= 0.0 {
            return false;
        }
        let Some(mut source) = PixmapMut::from_bytes(pixels, width, height) else {
            return false;
        };
        let full = Transform::from_scale(width as f32 / rect[2], height as f32 / rect[3])
            .pre_translate(-rect[0], -rect[1])
            .pre_concat(self.transform);
        let (sx, sy) = (full.sx.hypot(full.ky), full.kx.hypot(full.sy));
        let rest = Transform::from_row(
            full.sx / sx,
            full.ky / sx,
            full.kx / sy,
            full.sy / sy,
            0.0,
            0.0,
        );
        let Some(inverse) = rest.invert() else {
            return false;
        };
        let local = inverse.pre_concat(full);
        let Some(captured) = Rect::from_xywh(0.0, 0.0, width as f32, height as f32)
            .and_then(|area| area.transform(inverse))
            .and_then(|area| area.round_out())
        else {
            return false;
        };
        let Some(area) = self
            .filters
            .iter()
            .filter_map(|filter| filter.rect().transform(local)?.to_rect().round_out())
            .reduce(|found, next| {
                IntRect::from_ltrb(
                    found.left().min(next.left()),
                    found.top().min(next.top()),
                    found.right().max(next.right()),
                    found.bottom().max(next.bottom()),
                )
                .unwrap_or(found)
            })
            .and_then(|area| area.intersect(&captured))
        else {
            source.fill(resvg::tiny_skia::Color::TRANSPARENT);
            return true;
        };
        let Some(mut layer) = Pixmap::new(area.width(), area.height()) else {
            return false;
        };
        let paint = PixmapPaint {
            quality: if rest.is_identity() {
                FilterQuality::Nearest
            } else {
                FilterQuality::Bilinear
            },
            ..PixmapPaint::default()
        };
        let (x, y) = (area.x() as f32, area.y() as f32);
        layer.draw_pixmap(
            0,
            0,
            source.as_ref(),
            &paint,
            Transform::from_translate(-x, -y).pre_concat(inverse),
            None,
        );
        let placed = Transform::from_translate(-x, -y).pre_concat(local);
        let (sx, sy) = placed.get_scale();
        let transform = filtra::Transform::new(sx, sy, placed.tx, placed.ty);
        let mut pool = filtra::cpu::BufferPool::new(0);
        for filter in &self.filters {
            filtra::apply(
                filter,
                filtra::cpu::PixmapMut::from_data(layer.data_mut(), area.width(), area.height()),
                &mut pool,
                transform,
                |root, subregion, area, data| {
                    let Some(mut target) = PixmapMut::from_bytes(data, area.width(), area.height())
                    else {
                        return;
                    };
                    let placed = Transform::from_row(
                        transform.sx,
                        0.0,
                        0.0,
                        transform.sy,
                        subregion.x * transform.sx + transform.tx - area.x0 as f32,
                        subregion.y * transform.sy + transform.ty - area.y0 as f32,
                    );
                    for child in root.children() {
                        if let Some(bounds) = child.abs_layer_bounding_box() {
                            resvg::render_node(
                                child,
                                placed.pre_translate(bounds.x(), bounds.y()),
                                &mut target,
                            );
                        }
                    }
                },
            );
        }
        source.fill(resvg::tiny_skia::Color::TRANSPARENT);
        source.draw_pixmap(0, 0, layer.as_ref(), &paint, rest.pre_translate(x, y), None);
        true
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct MaskImage {
    pub rect: [f32; 4],
    pub width: u32,
    pub height: u32,
    pub alpha: Vec<u8>,
}

impl MaskImage {
    pub fn key(&self) -> u64 {
        let mut hasher = rustc_hash::FxHasher::default();
        self.rect.map(f32::to_bits).hash(&mut hasher);
        (self.width, self.height).hash(&mut hasher);
        self.alpha.hash(&mut hasher);
        hasher.finish().max(1)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Command {
    Fill {
        node: NodeId,
        shape: Shape,
        paint: Paint,
    },
    Stroke {
        node: NodeId,
        shape: Shape,
        paint: Paint,
        stroke: Stroke,
    },
    Push {
        opacity: f32,
        clips: (usize, usize),
    },
    Pop,
    Group {
        node: NodeId,
        effect: Effect,
    },
    End,
    Foreign {
        node: NodeId,
    },
    Image {
        node: NodeId,
        rect: [f32; 4],
        bitmap: usize,
    },
    Shape {
        node: NodeId,
        shape: Shape,
        painted: bool,
        stroke: Option<Stroke>,
    },
    Picture {
        node: NodeId,
        rect: [f32; 4],
        transform: Affine,
        picture: usize,
    },
    Text {
        node: NodeId,
        run: usize,
        transform: Affine,
        fill: Option<Paint>,
        stroke: Option<(Paint, f32)>,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub struct Bitmap {
    pub width: u32,
    pub height: u32,
    pub pixels: Vec<u8>,
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct DisplayList {
    pub commands: Vec<Command>,
    pub verbs: Vec<u8>,
    pub points: Vec<f32>,
    pub dashes: Vec<f32>,
    pub stops: Vec<(Rgba, f32)>,
    pub clips: Vec<Shape>,
    pub bitmaps: Vec<Bitmap>,
    pub pictures: Vec<Picture>,
    pub runs: Vec<crate::svg_text::Run>,
    pub foreign: Vec<(NodeId, Affine)>,
    pub masks: Vec<MaskImage>,
    pub filters: Vec<GroupFilter>,
}

impl DisplayList {
    pub fn verbs(&self, shape: &Shape) -> &[u8] {
        &self.verbs[span(shape.verbs)]
    }

    pub fn points(&self, shape: &Shape) -> &[f32] {
        &self.points[span(shape.points)]
    }

    pub fn bounds(&self, shape: &Shape) -> Option<[f32; 4]> {
        let path = self.path(shape)?;
        let rect = path.compute_tight_bounds()?;
        Some([rect.x(), rect.y(), rect.width(), rect.height()])
    }

    fn path(&self, shape: &Shape) -> Option<tiny_skia_path::Path> {
        let mut builder = tiny_skia_path::PathBuilder::new();
        let (pairs, _) = self.points(shape).as_chunks::<2>();
        let mut points = pairs.iter();
        let mut next = || points.next().map_or((0.0, 0.0), |&[x, y]| (x, y));
        for &verb in self.verbs(shape) {
            match verb {
                MOVE => {
                    let (x, y) = next();
                    builder.move_to(x, y);
                }
                LINE => {
                    let (x, y) = next();
                    builder.line_to(x, y);
                }
                QUAD => {
                    let (x1, y1) = next();
                    let (x, y) = next();
                    builder.quad_to(x1, y1, x, y);
                }
                CUBIC => {
                    let (x1, y1) = next();
                    let (x2, y2) = next();
                    let (x, y) = next();
                    builder.cubic_to(x1, y1, x2, y2, x, y);
                }
                _ => builder.close(),
            }
        }
        builder.finish()
    }
}

pub fn concat(a: &Affine, b: &Affine) -> Affine {
    [
        a[0] * b[0] + a[2] * b[1],
        a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3],
        a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4],
        a[1] * b[4] + a[3] * b[5] + a[5],
    ]
}

impl crate::svg_text::Run {
    pub fn bounds(&self) -> [f32; 4] {
        self.extent(0.0)
    }

    pub fn cells(&self) -> [f32; 4] {
        self.extent((-self.frame.letter_spacing).max(0.0))
    }

    fn extent(&self, overhang: f32) -> [f32; 4] {
        let rect = [
            self.x,
            self.y - self.ascent,
            self.width + overhang,
            self.ascent + self.descent,
        ];
        let Some(local) = self.local else {
            return rect;
        };
        let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
        for (x, y) in [
            (rect[0], rect[1]),
            (rect[0] + rect[2], rect[1]),
            (rect[0], rect[1] + rect[3]),
            (rect[0] + rect[2], rect[1] + rect[3]),
        ] {
            let (x, y) = paint::apply(&local, x, y);
            (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
        }
        [x0, y0, x1 - x0, y1 - y0]
    }
}

pub fn span((start, count): (usize, usize)) -> Range<usize> {
    start..start + count
}

fn affine(transform: usvg::Transform) -> Affine {
    [
        transform.sx,
        transform.ky,
        transform.kx,
        transform.sy,
        transform.tx,
        transform.ty,
    ]
}

type Carried = (Option<Paint>, Option<(Paint, f32)>);

struct Flattener<'a> {
    markup: &'a Markup,
    carried: HashMap<NodeId, Carried>,
    offset: [f32; 2],
    scale: f32,
    split: HashSet<*const usvg::Group>,
    list: DisplayList,
}

const MAX_BITMAP_SIDE: f32 = 4096.0;

fn rasterized(node: &usvg::Node) -> bool {
    match node {
        usvg::Node::Group(group) => group.mask().is_some() || !group.filters().is_empty(),
        usvg::Node::Path(_) => false,
        usvg::Node::Image(_) | usvg::Node::Text(_) => true,
    }
}

impl Flattener<'_> {
    fn shape(&mut self, path: &tiny_skia_path::Path, transform: Affine, rule: u8) -> Shape {
        let (verb_start, point_start) = (self.list.verbs.len(), self.list.points.len());
        for segment in path.segments() {
            let (verb, points) = match segment {
                PathSegment::MoveTo(p) => (MOVE, vec![p]),
                PathSegment::LineTo(p) => (LINE, vec![p]),
                PathSegment::QuadTo(p1, p) => (QUAD, vec![p1, p]),
                PathSegment::CubicTo(p1, p2, p) => (CUBIC, vec![p1, p2, p]),
                PathSegment::Close => (CLOSE, Vec::new()),
            };
            self.list.verbs.push(verb);
            for point in points {
                self.list.points.extend([point.x, point.y]);
            }
        }
        Shape {
            verbs: (verb_start, self.list.verbs.len() - verb_start),
            points: (point_start, self.list.points.len() - point_start),
            transform,
            rule,
        }
    }

    fn paint(
        &mut self,
        paint: &usvg::Paint,
        opacity: f32,
        transform: usvg::Transform,
        device: usvg::Transform,
    ) -> Option<Paint> {
        let stops = |list: &mut DisplayList, base: &usvg::BaseGradient| {
            let start = list.stops.len();
            for stop in base.stops() {
                let color = stop.color();
                list.stops.push((
                    Rgba {
                        a: stop.opacity().get() * opacity,
                        ..Rgba::rgb8(color.red, color.green, color.blue)
                    },
                    stop.offset().get(),
                ));
            }
            (start, list.stops.len() - start)
        };
        let spread = |base: &usvg::BaseGradient| match base.spread_method() {
            usvg::SpreadMethod::Pad => 0,
            usvg::SpreadMethod::Reflect => 1,
            usvg::SpreadMethod::Repeat => 2,
        };
        Some(match paint {
            usvg::Paint::Color(color) => Paint::Color(Rgba {
                a: opacity,
                ..Rgba::rgb8(color.red, color.green, color.blue)
            }),
            usvg::Paint::LinearGradient(gradient) => Paint::Linear {
                start: [gradient.x1(), gradient.y1()],
                end: [gradient.x2(), gradient.y2()],
                transform: affine(transform.pre_concat(gradient.transform())),
                spread: spread(gradient),
                stops: stops(&mut self.list, gradient),
            },
            usvg::Paint::RadialGradient(gradient) => Paint::Radial {
                focal: [gradient.fx(), gradient.fy()],
                center: [gradient.cx(), gradient.cy()],
                radius: gradient.r().get(),
                focal_radius: gradient.fr().get(),
                transform: affine(transform.pre_concat(gradient.transform())),
                spread: spread(gradient),
                stops: stops(&mut self.list, gradient),
            },
            usvg::Paint::Pattern(pattern) => {
                let (tile, placement) = self.tile(pattern, opacity, device)?;
                Paint::Pattern {
                    tile,
                    transform: affine(transform.pre_concat(placement)),
                }
            }
        })
    }

    fn tile(
        &mut self,
        pattern: &usvg::Pattern,
        opacity: f32,
        device: usvg::Transform,
    ) -> Option<(usize, usvg::Transform)> {
        let (sx, sy) = usvg::Transform::from_scale(self.scale, self.scale)
            .pre_concat(device)
            .pre_concat(pattern.transform())
            .get_scale();
        let rect = pattern.rect();
        let side = |length: f32, scale: f32| (length * scale).round().clamp(1.0, MAX_BITMAP_SIDE);
        let (width, height) = (side(rect.width(), sx), side(rect.height(), sy));
        let mut pixmap = resvg::tiny_skia::Pixmap::new(width as u32, height as u32)?;
        let (sx, sy) = (width / rect.width(), height / rect.height());
        let placement = usvg::Transform::from_scale(sx, sy);
        for child in pattern.root().children() {
            if let Some(bounds) = child.abs_layer_bounding_box() {
                resvg::render_node(
                    child,
                    placement.pre_translate(bounds.x(), bounds.y()),
                    &mut pixmap.as_mut(),
                );
            }
        }
        let mut pixels = pixmap.take();
        if opacity < 1.0 {
            for channel in &mut pixels {
                *channel = (f32::from(*channel) * opacity).round() as u8;
            }
        }
        self.list.bitmaps.push(Bitmap {
            width: width as u32,
            height: height as u32,
            pixels,
        });
        let placement = pattern
            .transform()
            .pre_translate(rect.x(), rect.y())
            .pre_scale(1.0 / sx, 1.0 / sy);
        Some((self.list.bitmaps.len() - 1, placement))
    }

    fn wide(&self, node: NodeId, is_stroke: bool, paint: Paint) -> Paint {
        match (paint, self.markup.wide.get(&(node, is_stroke))) {
            (Paint::Color(color), Some(wide)) => Paint::Color(Rgba {
                a: color.a,
                ..*wide
            }),
            (paint, _) => paint,
        }
    }

    fn path(&mut self, path: &usvg::Path, transform: usvg::Transform) {
        if self.markup.glyphs.contains_key(path.id()) {
            return;
        }
        let node = self.markup.ids.get(path.id()).copied().unwrap_or(u32::MAX);
        if self.markup.foreign.contains(&node) {
            if self.list.foreign.iter().all(|(other, _)| *other != node) {
                let bounds = path.data().bounds();
                self.list.foreign.push((
                    node,
                    affine(transform.pre_translate(bounds.x(), bounds.y())),
                ));
                self.list.commands.push(Command::Foreign { node });
            }
            return;
        }
        if let Some(&owner) = self.markup.carriers.get(path.id()) {
            let user = usvg::Transform::identity();
            let fill = path
                .fill()
                .and_then(|fill| self.paint(fill.paint(), fill.opacity().get(), user, transform));
            let stroke = path.stroke().and_then(|stroke| {
                let paint = self.paint(stroke.paint(), stroke.opacity().get(), user, transform)?;
                Some((paint, stroke.width().get()))
            });
            self.carried.insert(owner, (fill, stroke));
            return;
        }
        if !path.is_visible() {
            if let Some((run, node)) = self.markup.run(path) {
                self.text(run, node, transform, false);
            } else if node != u32::MAX {
                let shape = self.shape(path.data(), affine(transform), 0);
                let stroke = path.stroke().map(|stroke| self.stroke(stroke));
                self.list.commands.push(Command::Shape {
                    node,
                    shape,
                    painted: false,
                    stroke,
                });
            }
            return;
        }
        if let Some((run, node)) = self.markup.run(path) {
            self.text(run, node, transform, true);
            return;
        }
        if let Some(picture) = self.markup.images.get(&node) {
            let bounds = path.data().bounds();
            self.list.pictures.push(picture.clone());
            self.list.commands.push(Command::Picture {
                node,
                rect: [bounds.x(), bounds.y(), bounds.width(), bounds.height()],
                transform: affine(transform),
                picture: self.list.pictures.len() - 1,
            });
            return;
        }
        let non_scaling = self.markup.non_scaling.contains(&node);
        let (data, shape_transform, paint_transform) = if non_scaling {
            let Some(data) = path.data().clone().transform(transform) else {
                return;
            };
            (data, usvg::Transform::identity(), transform)
        } else {
            (path.data().clone(), transform, usvg::Transform::identity())
        };
        let rule = path.fill().map_or(0, |fill| match fill.rule() {
            usvg::FillRule::NonZero => 0,
            usvg::FillRule::EvenOdd => 1,
        });
        let aliased = if path.rendering_mode().use_shape_antialiasing() {
            0
        } else {
            ALIASED
        };
        let shape = self.shape(&data, affine(shape_transform), rule | aliased);
        let fill = |this: &mut Self| {
            let Some(fill) = path.fill() else { return };
            if let Some(paint) = this.paint(
                fill.paint(),
                fill.opacity().get(),
                paint_transform,
                transform,
            ) {
                let paint = this.wide(node, false, paint);
                this.list
                    .commands
                    .push(Command::Fill { node, shape, paint });
            }
        };
        let stroke = |this: &mut Self| {
            let Some(stroke) = path.stroke() else { return };
            let Some(paint) = this.paint(
                stroke.paint(),
                stroke.opacity().get(),
                paint_transform,
                transform,
            ) else {
                return;
            };
            let paint = this.wide(node, true, paint);
            let stroke = this.stroke(stroke);
            this.list.commands.push(Command::Stroke {
                node,
                shape,
                paint,
                stroke,
            });
        };
        match path.paint_order() {
            usvg::PaintOrder::FillAndStroke => {
                fill(self);
                stroke(self);
            }
            usvg::PaintOrder::StrokeAndFill => {
                stroke(self);
                fill(self);
            }
        }
        if node != u32::MAX {
            let stroke = path.stroke().map(|stroke| self.stroke(stroke));
            self.list.commands.push(Command::Shape {
                node,
                shape,
                painted: true,
                stroke,
            });
        }
    }

    fn text(
        &mut self,
        run: crate::svg_text::Run,
        node: NodeId,
        transform: usvg::Transform,
        painted: bool,
    ) {
        let ctm = run.local.map_or(Some(transform), |[a, b, c, d, e, f]| {
            usvg::Transform::from_row(a, b, c, d, e, f)
                .invert()
                .map(|inverse| transform.pre_concat(inverse))
        });
        let (fill, stroke) = if painted {
            self.carried.get(&run.owner).cloned().unwrap_or((
                run.fill.map(Paint::Color),
                run.stroke
                    .map(|(color, width)| (Paint::Color(color), width)),
            ))
        } else {
            (None, None)
        };
        let drawn = run
            .paint
            .or(run.local)
            .and_then(|[a, b, c, d, e, f]| usvg::Transform::from_row(a, b, c, d, e, f).invert())
            .map_or(paint::IDENTITY_AFFINE, affine);
        let into = |paint: Paint| paint.transformed(&drawn);
        self.list.commands.push(Command::Text {
            node,
            run: self.list.runs.len(),
            transform: affine(ctm.unwrap_or(transform)),
            fill: fill.map(into),
            stroke: stroke.map(|(paint, width)| (into(paint), width)),
        });
        self.list.runs.push(run);
    }

    fn stroke(&mut self, stroke: &usvg::Stroke) -> Stroke {
        let start = self.list.dashes.len();
        self.list
            .dashes
            .extend(stroke.dasharray().unwrap_or_default());
        Stroke {
            width: stroke.width().get(),
            cap: match stroke.linecap() {
                usvg::LineCap::Butt => 0,
                usvg::LineCap::Round => 1,
                usvg::LineCap::Square => 2,
            },
            join: match stroke.linejoin() {
                usvg::LineJoin::Miter | usvg::LineJoin::MiterClip => 0,
                usvg::LineJoin::Round => 1,
                usvg::LineJoin::Bevel => 2,
            },
            miter: stroke.miterlimit().get(),
            dashes: (start, self.list.dashes.len() - start),
            offset: stroke.dashoffset(),
        }
    }

    fn clip_shapes(&mut self, group: &usvg::Group, transform: usvg::Transform) {
        let transform = transform.pre_concat(group.transform());
        for child in group.children() {
            match child {
                usvg::Node::Group(group) => self.clip_shapes(group, transform),
                usvg::Node::Path(path) if path.is_visible() => {
                    let rule = path.fill().map_or(0, |fill| match fill.rule() {
                        usvg::FillRule::NonZero => 0,
                        usvg::FillRule::EvenOdd => 1,
                    });
                    let shape = self.shape(path.data(), affine(transform), rule);
                    self.list.clips.push(shape);
                }
                _ => {}
            }
        }
    }

    fn raster(&mut self, node: &usvg::Node, transform: usvg::Transform) {
        self.outlines(node, transform);
        let Some(bounds) = node.abs_layer_bounding_box() else {
            return;
        };
        let scale = self
            .scale
            .min(MAX_BITMAP_SIDE / bounds.width())
            .min(MAX_BITMAP_SIDE / bounds.height());
        let [left, top] = [
            ((bounds.x() + self.offset[0]) * scale).floor(),
            ((bounds.y() + self.offset[1]) * scale).floor(),
        ];
        let width = ((bounds.right() + self.offset[0]) * scale).ceil() - left;
        let height = ((bounds.bottom() + self.offset[1]) * scale).ceil() - top;
        let Some(mut pixmap) =
            resvg::tiny_skia::Pixmap::new(width.max(1.0) as u32, height.max(1.0) as u32)
        else {
            return;
        };
        let parent =
            usvg::Transform::from_translate(-self.offset[0], -self.offset[1]).pre_concat(transform);
        let [x, y] = [left / scale - self.offset[0], top / scale - self.offset[1]];
        let placement = usvg::Transform::from_scale(scale, scale)
            .pre_translate(-x, -y)
            .pre_concat(parent)
            .pre_translate(bounds.x(), bounds.y());
        if resvg::render_node(node, placement, &mut pixmap.as_mut()).is_none() {
            return;
        }
        let node_id = self.first_id(node);
        self.list.bitmaps.push(Bitmap {
            width: pixmap.width(),
            height: pixmap.height(),
            pixels: pixmap.take(),
        });
        self.list.commands.push(Command::Image {
            node: node_id,
            rect: [
                left / scale,
                top / scale,
                width.max(1.0) / scale,
                height.max(1.0) / scale,
            ],
            bitmap: self.list.bitmaps.len() - 1,
        });
    }

    fn first_id(&self, node: &usvg::Node) -> NodeId {
        if let Some(&id) = self.markup.ids.get(node.id()) {
            return id;
        }
        if let usvg::Node::Group(group) = node {
            for child in group.children() {
                let id = self.first_id(child);
                if id != u32::MAX {
                    return id;
                }
            }
        }
        u32::MAX
    }

    fn outlines(&mut self, node: &usvg::Node, transform: usvg::Transform) {
        match node {
            usvg::Node::Group(group) => {
                let transform = transform.pre_concat(group.transform());
                for child in group.children() {
                    self.outlines(child, transform);
                }
            }
            usvg::Node::Path(path) => {
                if let Some((run, node)) = self.markup.run(path) {
                    self.text(run, node, transform, false);
                    return;
                }
                let Some(&id) = self
                    .markup
                    .ids
                    .get(path.id())
                    .filter(|id| !self.markup.foreign.contains(id))
                else {
                    return;
                };
                let shape = self.shape(path.data(), affine(transform), 0);
                let stroke = path.stroke().map(|stroke| self.stroke(stroke));
                self.list.commands.push(Command::Shape {
                    node: id,
                    shape,
                    painted: true,
                    stroke,
                });
            }
            _ => {}
        }
    }

    fn group(&mut self, group: &usvg::Group, transform: usvg::Transform) {
        let transform = transform.pre_concat(group.transform());
        let mut clips = Vec::new();
        let mut clip = group.clip_path();
        while let Some(path) = clip {
            let start = self.list.clips.len();
            self.clip_shapes(path.root(), transform.pre_concat(path.transform()));
            clips.push((start, self.list.clips.len() - start));
            clip = path.clip_path();
        }
        let split = self.split.contains(&std::ptr::from_ref(group));
        let effect = Effect {
            opacity: group.opacity().get(),
            clips,
            mask: group
                .mask()
                .filter(|_| split)
                .and_then(|mask| self.mask_image(mask, transform)),
            filter: (split && !group.filters().is_empty())
                .then(|| self.group_filter(group, transform)),
        };
        let layers = if split {
            self.list.commands.push(Command::Group {
                node: self.markup.ids.get(group.id()).copied().unwrap_or(u32::MAX),
                effect,
            });
            0
        } else {
            for &clips in &effect.clips {
                self.list.commands.push(Command::Push {
                    opacity: 1.0,
                    clips,
                });
            }
            if effect.opacity < 1.0 {
                self.list.commands.push(Command::Push {
                    opacity: effect.opacity,
                    clips: (self.list.clips.len(), 0),
                });
            }
            effect.clips.len() + usize::from(effect.opacity < 1.0)
        };
        for child in group.children() {
            match child {
                usvg::Node::Group(child) if self.split.contains(&std::ptr::from_ref(&**child)) => {
                    self.group(child, transform);
                }
                _ if rasterized(child) => self.raster(child, transform),
                usvg::Node::Group(child) => self.group(child, transform),
                usvg::Node::Path(path) => self.path(path, transform),
                _ => {}
            }
        }
        if split {
            self.list.commands.push(Command::End);
        }
        for _ in 0..layers {
            self.list.commands.push(Command::Pop);
        }
    }

    fn group_filter(&mut self, group: &usvg::Group, transform: usvg::Transform) -> usize {
        self.list
            .filters
            .push(GroupFilter::new(group.filters(), transform));
        self.list.filters.len() - 1
    }

    fn mask_image(&mut self, mask: &usvg::Mask, transform: usvg::Transform) -> Option<usize> {
        let bounds = mask.rect().transform(transform)?;
        let scale = self
            .scale
            .min(MAX_BITMAP_SIDE / bounds.width())
            .min(MAX_BITMAP_SIDE / bounds.height());
        let [left, top] = [(bounds.x() * scale).floor(), (bounds.y() * scale).floor()];
        let width = ((bounds.right() * scale).ceil() - left).max(1.0);
        let height = ((bounds.bottom() * scale).ceil() - top).max(1.0);
        let placement = usvg::Transform::from_translate(-left, -top)
            .pre_scale(scale, scale)
            .pre_concat(transform);
        let alpha = mask_alpha(mask, placement, width as u32, height as u32)?;
        self.list.masks.push(MaskImage {
            rect: [left / scale, top / scale, width / scale, height / scale],
            width: width as u32,
            height: height as u32,
            alpha,
        });
        Some(self.list.masks.len() - 1)
    }

    fn mark(&mut self, group: &usvg::Group) -> bool {
        let mut found = false;
        for child in group.children() {
            match child {
                usvg::Node::Group(inner) => {
                    if self.mark(inner) {
                        self.split.insert(std::ptr::from_ref(inner));
                        found = true;
                    }
                }
                _ if rasterized(child) => {}
                usvg::Node::Path(path) => {
                    found |= self
                        .markup
                        .ids
                        .get(path.id())
                        .is_some_and(|node| self.markup.foreign.contains(node));
                }
                _ => {}
            }
        }
        found
    }
}

fn mask_alpha(
    mask: &usvg::Mask,
    placement: usvg::Transform,
    width: u32,
    height: u32,
) -> Option<Vec<u8>> {
    let pixmap = content(mask, placement, width, height)?;
    Some(resvg::tiny_skia::Mask::from_pixmap(pixmap.as_ref(), kind(mask)).take())
}

fn kind(mask: &usvg::Mask) -> resvg::tiny_skia::MaskType {
    match mask.kind() {
        usvg::MaskType::Luminance => resvg::tiny_skia::MaskType::Luminance,
        usvg::MaskType::Alpha => resvg::tiny_skia::MaskType::Alpha,
    }
}

fn content(
    mask: &usvg::Mask,
    placement: usvg::Transform,
    width: u32,
    height: u32,
) -> Option<resvg::tiny_skia::Pixmap> {
    let mut pixmap = resvg::tiny_skia::Pixmap::new(width, height)?;
    for child in mask.root().children() {
        if let Some(bounds) = child.abs_layer_bounding_box() {
            resvg::render_node(
                child,
                placement.pre_translate(bounds.x(), bounds.y()),
                &mut pixmap.as_mut(),
            );
        }
    }
    let mut region = resvg::tiny_skia::Mask::new(width, height)?;
    region.fill_path(
        &resvg::tiny_skia::PathBuilder::from_rect(mask.rect().to_rect()),
        resvg::tiny_skia::FillRule::Winding,
        true,
        placement,
    );
    pixmap.apply_mask(&region);
    Some(pixmap)
}

fn snapped(markup: &Markup, tree: &usvg::Tree, offset: [f32; 2], scale: f32) -> Option<String> {
    fn walk(
        group: &usvg::Group,
        markup: &Markup,
        device: usvg::Transform,
        shifts: &mut Vec<(String, f32)>,
    ) {
        if let Some(mask) = group.mask() {
            walk(mask.root(), markup, device, shifts);
        }
        for child in group.children() {
            match child {
                usvg::Node::Group(child) => walk(child, markup, device, shifts),
                usvg::Node::Path(path) => {
                    let Some(Some(y)) = markup.glyphs.get(path.id()) else {
                        continue;
                    };
                    let placed = device.pre_concat(path.abs_transform());
                    if placed.kx != 0.0 || placed.ky != 0.0 || placed.sy == 0.0 {
                        continue;
                    }
                    let top = placed.sy * y + placed.ty;
                    let shift = top.round() - top;
                    if shift.abs() > 1e-4 {
                        shifts.push((path.id().to_owned(), shift / placed.sy));
                    }
                }
                _ => {}
            }
        }
    }
    if markup.glyphs.is_empty() {
        return None;
    }
    let mut shifts = Vec::new();
    walk(
        tree.root(),
        markup,
        usvg::Transform::from_scale(scale, scale).pre_translate(offset[0], offset[1]),
        &mut shifts,
    );
    if shifts.is_empty() {
        return None;
    }
    let mut text = markup.text.clone();
    for (id, shift) in shifts {
        let marker = format!("id=\"{id}\"");
        text = text.replacen(
            &marker,
            &format!("{marker} transform=\"translate(0 {shift})\""),
            1,
        );
    }
    Some(text)
}

pub fn build(markup: &Markup, offset: [f32; 2], scale: f32) -> DisplayList {
    let mut flattener = Flattener {
        markup,
        carried: HashMap::default(),
        offset,
        scale,
        split: HashSet::default(),
        list: DisplayList::default(),
    };
    let options = usvg::Options::default();
    let resolvers = resolvers(&markup.sources);
    let mut parsed = usvg::Tree::from_str(&markup.text, &options, &resolvers);
    if let Ok(tree) = &parsed
        && let Some(text) = snapped(markup, tree, offset, scale)
    {
        parsed = usvg::Tree::from_str(&text, &options, &resolvers);
    }
    if let Ok(tree) = parsed {
        if !markup.foreign.is_empty() {
            flattener.mark(tree.root());
        }
        flattener.group(
            tree.root(),
            usvg::Transform::from_translate(offset[0], offset[1]),
        );
    }
    flattener.list
}

#[derive(Debug, Clone, PartialEq)]
pub enum Segment {
    Run {
        pieces: Vec<Range<usize>>,
        opacity: f32,
    },
    Group {
        node: NodeId,
        effect: Effect,
        children: Vec<Segment>,
    },
    Foreign {
        node: NodeId,
        opacity: f32,
    },
}

impl Segment {
    fn fade(&mut self, by: f32) {
        match self {
            Self::Run { opacity, .. } | Self::Foreign { opacity, .. } => *opacity *= by,
            Self::Group { effect, .. } => effect.opacity *= by,
        }
    }
}

fn add(children: &mut Vec<Segment>, segment: Segment) {
    if let Segment::Run {
        pieces,
        opacity: 1.0,
    } = &segment
        && let Some(Segment::Run {
            pieces: before,
            opacity: 1.0,
        }) = children.last_mut()
    {
        before.extend(pieces.iter().cloned());
        return;
    }
    children.push(segment);
}

fn flush(children: &mut Vec<Segment>, range: Range<usize>) {
    if !range.is_empty() {
        add(
            children,
            Segment::Run {
                pieces: vec![range],
                opacity: 1.0,
            },
        );
    }
}

pub fn split(list: &DisplayList) -> Vec<Segment> {
    let mut stack: Vec<(NodeId, Effect, Vec<Segment>)> = Vec::new();
    let mut children: Vec<Segment> = Vec::new();
    let mut start = 0;
    for (index, command) in list.commands.iter().enumerate() {
        match command {
            Command::Group { node, effect } => {
                flush(&mut children, start..index);
                stack.push((*node, effect.clone(), std::mem::take(&mut children)));
            }
            Command::End => {
                flush(&mut children, start..index);
                let Some((node, effect, parent)) = stack.pop() else {
                    continue;
                };
                let inner = std::mem::replace(&mut children, parent);
                let plain =
                    effect.clips.is_empty() && effect.mask.is_none() && effect.filter.is_none();
                if plain && effect.opacity >= 1.0 {
                    for segment in inner {
                        add(&mut children, segment);
                    }
                } else if plain && inner.len() == 1 {
                    for mut segment in inner {
                        segment.fade(effect.opacity);
                        add(&mut children, segment);
                    }
                } else {
                    children.push(Segment::Group {
                        node,
                        effect,
                        children: inner,
                    });
                }
            }
            Command::Foreign { node } => {
                flush(&mut children, start..index);
                children.push(Segment::Foreign {
                    node: *node,
                    opacity: 1.0,
                });
            }
            _ => continue,
        }
        start = index + 1;
    }
    flush(&mut children, start..list.commands.len());
    children
}

fn extent(rect: [f32; 4], transform: &Affine) -> [f32; 4] {
    let [x, y, width, height] = rect;
    let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for (cx, cy) in [
        (x, y),
        (x + width, y),
        (x, y + height),
        (x + width, y + height),
    ] {
        let (px, py) = paint::apply(transform, cx, cy);
        (x0, y0, x1, y1) = (x0.min(px), y0.min(py), x1.max(px), y1.max(py));
    }
    [x0, y0, x1 - x0, y1 - y0]
}

fn skia(transform: &Affine) -> tiny_skia_path::Transform {
    let [a, b, c, d, e, f] = *transform;
    tiny_skia_path::Transform::from_row(a, b, c, d, e, f)
}

impl DisplayList {
    fn outline(&self, shape: &Shape, stroke: &Stroke) -> Option<tiny_skia_path::Path> {
        let path = self.path(shape)?;
        let scale = tiny_skia_path::PathStroker::compute_resolution_scale(&skia(&shape.transform));
        let dashes = &self.dashes[span(stroke.dashes)];
        let dashed = if dashes.is_empty() {
            path
        } else {
            tiny_skia_path::StrokeDash::new(dashes.to_vec(), stroke.offset)
                .and_then(|dash| path.dash(&dash, scale))?
        };
        dashed.stroke(
            &tiny_skia_path::Stroke {
                width: stroke.width,
                miter_limit: stroke.miter,
                line_cap: match stroke.cap {
                    1 => tiny_skia_path::LineCap::Round,
                    2 => tiny_skia_path::LineCap::Square,
                    _ => tiny_skia_path::LineCap::Butt,
                },
                line_join: match stroke.join {
                    1 => tiny_skia_path::LineJoin::Round,
                    2 => tiny_skia_path::LineJoin::Bevel,
                    _ => tiny_skia_path::LineJoin::Miter,
                },
                dash: None,
            },
            scale,
        )
    }

    fn text_box(&self, run: usize, transform: &Affine) -> ([f32; 4], Affine) {
        let run = &self.runs[run];
        (
            [
                run.x,
                run.y - run.ascent,
                run.width,
                run.ascent + run.descent,
            ],
            run.paint
                .or(run.local)
                .map_or(*transform, |local| concat(transform, &local)),
        )
    }

    pub fn painted(&self, command: &Command) -> Option<[f32; 4]> {
        let tight = |path: tiny_skia_path::Path, transform: &Affine| {
            let rect = path.transform(skia(transform))?.compute_tight_bounds()?;
            Some([rect.x(), rect.y(), rect.width(), rect.height()])
        };
        match command {
            Command::Fill { shape, .. } => tight(self.path(shape)?, &shape.transform),
            Command::Stroke { shape, stroke, .. } => {
                tight(self.outline(shape, stroke)?, &shape.transform)
            }
            Command::Image { rect, .. } => Some(*rect),
            Command::Picture {
                rect, transform, ..
            } => Some(extent(*rect, transform)),
            Command::Text {
                run,
                transform,
                stroke,
                ..
            } => {
                let (rect, transform) = self.text_box(*run, transform);
                let pad =
                    self.runs[*run].size * 0.5 + stroke.as_ref().map_or(0.0, |(_, width)| *width);
                Some(extent(
                    [
                        rect[0] - pad,
                        rect[1] - pad,
                        rect[2] + 2.0 * pad,
                        rect[3] + 2.0 * pad,
                    ],
                    &transform,
                ))
            }
            _ => None,
        }
    }

    fn contains(&self, shape: &Shape, x: f32, y: f32) -> bool {
        self.path(shape)
            .and_then(|path| path.transform(skia(&shape.transform)))
            .is_some_and(|path| crate::canvas::path::contains(&path, x, y, shape.rule & 1 == 1))
    }

    fn touches(&self, command: &Command, x: f32, y: f32, rule: HitRule) -> bool {
        let local = |transform: &Affine| {
            paint::invert(transform).map(|inverse| paint::apply(&inverse, x, y))
        };
        let inside = |rect: [f32; 4], transform: &Affine| {
            local(transform).is_some_and(|(px, py)| {
                px >= rect[0] && py >= rect[1] && px < rect[0] + rect[2] && py < rect[1] + rect[3]
            })
        };
        let touches_box = |rect: [f32; 4], transform: &Affine| {
            local(transform).is_some_and(|(px, py)| {
                px >= rect[0] && py >= rect[1] && px <= rect[0] + rect[2] && py <= rect[1] + rect[3]
            })
        };
        let any = rule.fill || rule.stroke || rule.bbox;
        match command {
            Command::Shape { shape, stroke, .. } => {
                let area = Shape {
                    rule: u8::from(rule.even_odd),
                    ..*shape
                };
                (rule.bbox
                    && self
                        .bounds(shape)
                        .is_some_and(|bounds| touches_box(bounds, &shape.transform)))
                    || (rule.fill && self.contains(&area, x, y))
                    || (rule.stroke
                        && stroke.as_ref().is_some_and(|stroke| {
                            self.outline(shape, stroke)
                                .and_then(|outline| outline.transform(skia(&shape.transform)))
                                .is_some_and(|outline| {
                                    crate::canvas::path::contains(&outline, x, y, false)
                                })
                        }))
            }
            Command::Picture {
                rect, transform, ..
            } => any && inside(*rect, transform),
            Command::Text { run, transform, .. } => {
                let (rect, transform) = self.text_box(*run, transform);
                any && inside(rect, &transform)
            }
            _ => false,
        }
    }

    pub fn within(&self, levels: &[(usize, usize)], x: f32, y: f32) -> bool {
        levels.iter().all(|&level| {
            self.clips[span(level)]
                .iter()
                .any(|shape| self.contains(shape, x, y))
        })
    }

    pub fn within_box(&self, levels: &[(usize, usize)], x: f32, y: f32) -> bool {
        levels.iter().all(|&level| {
            let mut bounds = [
                f32::INFINITY,
                f32::INFINITY,
                f32::NEG_INFINITY,
                f32::NEG_INFINITY,
            ];
            for shape in &self.clips[span(level)] {
                if let Some(rect) = self
                    .path(shape)
                    .and_then(|path| path.transform(skia(&shape.transform)))
                    .map(|path| path.bounds())
                {
                    bounds = [
                        bounds[0].min(rect.left()),
                        bounds[1].min(rect.top()),
                        bounds[2].max(rect.right()),
                        bounds[3].max(rect.bottom()),
                    ];
                }
            }
            x >= bounds[0] && y >= bounds[1] && x < bounds[2] && y < bounds[3]
        }) && self.within(levels, x, y)
    }

    pub fn clip_key(&self, levels: &[(usize, usize)]) -> u64 {
        if levels.is_empty() {
            return 0;
        }
        let mut hasher = rustc_hash::FxHasher::default();
        for &level in levels {
            level.1.hash(&mut hasher);
            for shape in &self.clips[span(level)] {
                self.verbs(shape).hash(&mut hasher);
                for value in self.points(shape).iter().chain(&shape.transform) {
                    value.to_bits().hash(&mut hasher);
                }
                shape.rule.hash(&mut hasher);
            }
        }
        hasher.finish().max(1)
    }

    pub fn hit<'a>(
        &self,
        commands: impl IntoIterator<Item = &'a Command>,
        x: f32,
        y: f32,
        accept: impl Fn(NodeId) -> Option<HitRule>,
    ) -> Option<NodeId> {
        let passes = |clips: (usize, usize)| clips.1 == 0 || self.within(&[clips], x, y);
        let mut open: Vec<bool> = Vec::new();
        let mut found = None;
        for command in commands {
            match command {
                Command::Push { clips, .. } => open.push(passes(*clips)),
                Command::Group { effect, .. } => open.push(self.within(&effect.clips, x, y)),
                Command::Pop | Command::End => {
                    open.pop();
                }
                Command::Shape { node, .. }
                | Command::Picture { node, .. }
                | Command::Text { node, .. }
                    if *node != u32::MAX
                        && open.iter().all(|&pass| pass)
                        && accept(*node).is_some_and(|rule| self.touches(command, x, y, rule)) =>
                {
                    found = Some(*node);
                }
                _ => {}
            }
        }
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tree_of(text: &str) -> Markup {
        Markup {
            text: text.to_owned(),
            ..Markup::default()
        }
    }

    #[test]
    fn raster_images_decode_through_the_core() {
        for (kind, data) in [
            (
                "png",
                "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGP4z8DwH4QZYAwAR8oH+WdZbrcAAAAASUVORK5CYII=",
            ),
            ("gif", "R0lGODlhAQABAIAAAAAA/wAAACwAAAAAAQABAAACAkQBADs="),
        ] {
            let markup = format!(
                r##"<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><image width="4" height="4" preserveAspectRatio="none" href="data:image/{kind};base64,{data}"/></svg>"##
            );
            let tree = usvg::Tree::from_str(
                &markup,
                &usvg::Options::default(),
                &resolvers(&Sources::default()),
            )
            .unwrap();
            let mut pixmap = resvg::tiny_skia::Pixmap::new(4, 4).unwrap();
            resvg::render(&tree, usvg::Transform::default(), &mut pixmap.as_mut());
            let center = pixmap.pixel(2, 2).unwrap();
            let rgba = (center.red(), center.green(), center.blue(), center.alpha());
            let expected = if kind == "png" {
                (255, 0, 0, 255)
            } else {
                (0, 0, 255, 255)
            };
            assert_eq!(rgba, expected, "{kind}");
        }
    }

    #[test]
    fn lucide_check_flattens_to_one_stroke() {
        let markup = tree_of(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"><path id="check" d="M20 6 9 17l-5-5" fill="none" stroke="#ff0000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>"##,
        );
        let list = build(&markup, [1.0, 2.0], 1.0);
        assert_eq!(list.commands.len(), 1);
        let Command::Stroke {
            shape,
            paint,
            stroke,
            ..
        } = &list.commands[0]
        else {
            panic!("expected a stroke");
        };
        assert_eq!(list.verbs(shape), &[MOVE, LINE, LINE]);
        assert_eq!(list.points(shape), &[20.0, 6.0, 9.0, 17.0, 4.0, 12.0]);
        let scale = 16.0 / 24.0;
        assert_eq!(shape.transform, [scale, 0.0, 0.0, scale, 1.0, 2.0]);
        assert_eq!(*paint, Paint::Color(Rgba::rgb8(255, 0, 0)));
        assert_eq!((stroke.width, stroke.cap, stroke.join), (2.0, 1, 1));
    }

    #[test]
    fn circles_become_cubics_and_groups_keep_opacity() {
        let markup = tree_of(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><g opacity="0.5" transform="matrix(1 0 0 1 2 3)"><circle cx="12" cy="12" r="10" fill="#000000"/><rect width="4" height="4" fill="#000000"/></g></svg>"##,
        );
        let list = build(&markup, [0.0, 0.0], 1.0);
        assert!(matches!(
            list.commands[0],
            Command::Push { opacity: 0.5, .. }
        ));
        let Command::Fill { shape, .. } = &list.commands[1] else {
            panic!("expected a fill");
        };
        assert_eq!(list.verbs(shape).first(), Some(&MOVE));
        assert!(list.verbs(shape).contains(&CUBIC));
        assert_eq!(shape.transform, [1.0, 0.0, 0.0, 1.0, 2.0, 3.0]);
        assert_eq!(list.bounds(shape), Some([2.0, 2.0, 20.0, 20.0]));
        assert!(matches!(list.commands.last(), Some(Command::Pop)));
    }

    #[test]
    fn gradients_dashes_and_clips_survive() {
        let markup = tree_of(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff" stop-opacity="0.5"/></linearGradient><clipPath id="c"><rect width="5" height="5"/></clipPath></defs><g clip-path="url(#c)"><rect width="10" height="10" fill="url(#g)" stroke="#000000" stroke-dasharray="1 2 3"/></g></svg>"##,
        );
        let list = build(&markup, [0.0, 0.0], 1.0);
        let Command::Push { clips, .. } = list.commands[0] else {
            panic!("expected a clip");
        };
        assert_eq!(clips.1, 1);
        let Command::Fill {
            paint: Paint::Linear {
                stops, transform, ..
            },
            ..
        } = &list.commands[1]
        else {
            panic!("expected a gradient fill");
        };
        assert_eq!(list.stops[span(*stops)].len(), 2);
        assert_eq!(list.stops[stops.0 + 1].0.a, 0.5);
        assert_eq!(transform[0], 10.0);
        let Command::Stroke { stroke, .. } = &list.commands[2] else {
            panic!("expected a stroke");
        };
        assert_eq!(
            &list.dashes[span(stroke.dashes)],
            &[1.0, 2.0, 3.0, 1.0, 2.0, 3.0]
        );
    }

    fn sample(list: &DisplayList, x: f32, y: f32) -> [u8; 4] {
        let Some(&Command::Image { rect, bitmap, .. }) = list
            .commands
            .iter()
            .find(|command| matches!(command, Command::Image { .. }))
        else {
            panic!("expected an image");
        };
        let bitmap = &list.bitmaps[bitmap];
        let column = ((x - rect[0]) * bitmap.width as f32 / rect[2]) as usize;
        let row = ((y - rect[1]) * bitmap.height as f32 / rect[3]) as usize;
        let at = (row * bitmap.width as usize + column) * 4;
        [0, 1, 2, 3].map(|channel| bitmap.pixels[at + channel])
    }

    #[test]
    fn masks_and_filters_draw_as_bitmaps_and_patterns_as_tiles() {
        let mut markup = tree_of(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="10"><defs><mask id="m"><rect width="5" height="10" fill="#ffffff"/><rect x="5" width="5" height="10" fill="#808080"/></mask><filter id="f"><feFlood flood-color="#0000ff"/></filter><pattern id="p" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="2" height="4" fill="#00ff00"/></pattern></defs><g mask="url(#m)"><rect id="masked" width="10" height="10" fill="#ff0000"/></g><g filter="url(#f)"><rect x="20" width="5" height="5" fill="#ff0000"/></g><rect x="30" width="8" height="8" fill="url(#p)"/></svg>"##,
        );
        markup.ids.insert("masked".to_owned(), 9);
        let list = build(&markup, [0.0, 0.0], 2.0);
        let images = list
            .commands
            .iter()
            .filter(|command| matches!(command, Command::Image { .. }))
            .count();
        assert_eq!(images, 2);
        assert!(list.commands.iter().any(
            |command| matches!(command, Command::Shape { node: 9, shape, painted: true, .. } if list.bounds(shape) == Some([0.0, 0.0, 10.0, 10.0]))
        ));
        assert_eq!(sample(&list, 2.0, 5.0), [255, 0, 0, 255]);
        let half = sample(&list, 7.0, 5.0);
        assert!((100..=156).contains(&half[3]), "{half:?}");
        let mut filtered = list.clone();
        filtered
            .commands
            .retain(|command| !matches!(command, Command::Image { bitmap: 0, .. }));
        assert_eq!(sample(&filtered, 21.0, 1.0), [0, 0, 255, 255]);
        let Some(Paint::Pattern { tile, transform }) =
            list.commands.iter().find_map(|command| match command {
                Command::Fill { paint, .. } => Some(paint.clone()),
                _ => None,
            })
        else {
            panic!("expected a pattern fill");
        };
        let tile = &list.bitmaps[tile];
        assert_eq!((tile.width, tile.height), (8, 8));
        assert_eq!(transform, [0.5, 0.0, 0.0, 0.5, 0.0, 0.0]);
        let pixel = |x: usize, y: usize| {
            let at = (y * 8 + x) * 4;
            [0, 1, 2, 3].map(|channel| tile.pixels[at + channel])
        };
        assert_eq!(pixel(1, 1), [0, 255, 0, 255]);
        assert_eq!(pixel(5, 1)[3], 0);
    }

    #[test]
    fn images_become_pictures_for_the_host() {
        let mut markup = tree_of(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><g opacity="0.5"><rect id="i" x="2" y="3" width="10" height="5" fill="#000000" fill-opacity="0" stroke="none" transform="matrix(2 0 0 2 1 1)"/></g></svg>"##,
        );
        markup.ids.insert("i".to_owned(), 4);
        markup.images.insert(
            4,
            Picture {
                href: "cat.png".to_owned(),
                align: 5,
                slice: true,
                pixelated: false,
            },
        );
        let list = build(&markup, [0.0, 0.0], 1.0);
        assert!(matches!(
            list.commands[0],
            Command::Push { opacity: 0.5, .. }
        ));
        assert_eq!(
            list.commands[1],
            Command::Picture {
                node: 4,
                rect: [2.0, 3.0, 10.0, 5.0],
                transform: [2.0, 0.0, 0.0, 2.0, 1.0, 1.0],
                picture: 0,
            }
        );
        assert_eq!(list.pictures[0].href, "cat.png");
    }

    #[test]
    fn mid_markers_draw_at_every_inner_vertex() {
        let markup = tree_of(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="10"><defs><marker id="m" markerWidth="2" markerHeight="2" refX="1" refY="1" markerUnits="userSpaceOnUse"><rect width="2" height="2" fill="#ff0000"/></marker></defs><polyline points="0 5 10 5 20 5 30 5" fill="none" stroke="#000000" marker-mid="url(#m)"/></svg>"##,
        );
        let list = build(&markup, [0.0, 0.0], 1.0);
        let marks: Vec<[f32; 4]> = list
            .commands
            .iter()
            .filter_map(|command| match command {
                Command::Fill { shape, .. } => list.bounds(shape).map(|[x, y, w, h]| {
                    let [a, b, c, d, e, f] = shape.transform;
                    [a * x + c * y + e, b * x + d * y + f, w, h]
                }),
                _ => None,
            })
            .collect();
        assert_eq!(marks, [[9.0, 4.0, 2.0, 2.0], [19.0, 4.0, 2.0, 2.0]]);
    }

    #[test]
    fn wide_gamut_fills_keep_their_color() {
        let mut markup = tree_of(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect id="r" width="4" height="4" fill="#ff0000" fill-opacity="0.5"/></svg>"##,
        );
        let Some(crate::values::ColorValue::Rgba(wide)) =
            crate::values::color("color(display-p3 1 0 0)", Rgba::BLACK, false)
        else {
            panic!("expected a color");
        };
        markup.ids.insert("r".to_owned(), 7);
        markup.wide.insert((7, false), wide);
        let list = build(&markup, [0.0, 0.0], 1.0);
        let Command::Fill {
            paint: Paint::Color(color),
            ..
        } = &list.commands[0]
        else {
            panic!("expected a fill");
        };
        assert_eq!(color.a, 0.5);
        assert!(color.extended()[0] > 1.0);
    }

    fn foreign_markup(text: &str, ids: &[(&str, NodeId)], foreign: &[NodeId]) -> Markup {
        let mut markup = tree_of(text);
        for &(name, id) in ids {
            markup.ids.insert(name.to_owned(), id);
        }
        markup.foreign.extend(foreign.iter().copied());
        markup
    }

    fn nodes(list: &DisplayList, pieces: &[Range<usize>]) -> Vec<NodeId> {
        let mut out = Vec::new();
        for command in pieces
            .iter()
            .flat_map(|piece| &list.commands[piece.clone()])
        {
            if let Command::Fill { node, .. } | Command::Stroke { node, .. } = command
                && out.last() != Some(node)
            {
                out.push(*node);
            }
        }
        out
    }

    #[test]
    fn foreign_objects_split_the_list_into_runs_and_groups() {
        let markup = foreign_markup(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect id="a" width="10" height="10" fill="#ff0000"/><rect id="f1" x="5" y="5" width="20" height="20" fill="#000000" fill-opacity="0"/><rect id="b" width="10" height="10" fill="#0000ff"/><g id="g1" opacity="0.5"><rect id="c" width="10" height="10" fill="#00ff00"/><g id="g2" opacity="0.5"><rect id="f2" width="20" height="20" fill="#000000" fill-opacity="0"/></g><path id="d" d="M0 0 L10 10" stroke="#000000"/></g><g id="g3" transform="translate(5 5)"><rect id="f3" width="20" height="20" fill="#000000" fill-opacity="0"/><rect id="e" width="10" height="10" fill="#000000"/></g><rect id="h" width="10" height="10" fill="#000000"/></svg>"##,
            &[
                ("a", 1),
                ("f1", 2),
                ("b", 3),
                ("g1", 4),
                ("c", 5),
                ("g2", 6),
                ("f2", 7),
                ("d", 8),
                ("g3", 9),
                ("f3", 10),
                ("e", 11),
                ("h", 12),
            ],
            &[2, 7, 10],
        );
        let list = build(&markup, [0.0, 0.0], 1.0);
        let segments = split(&list);
        let shape = |segment: &Segment| match segment {
            Segment::Run { pieces, opacity } => format!("run{:?}@{opacity}", nodes(&list, pieces)),
            Segment::Foreign { node, opacity } => format!("fo{node}@{opacity}"),
            Segment::Group { node, effect, .. } => format!("g{node}@{}", effect.opacity),
        };
        let top: Vec<String> = segments.iter().map(shape).collect();
        assert_eq!(
            top,
            [
                "run[1]@1",
                "fo2@1",
                "run[3]@1",
                "g4@0.5",
                "fo10@1",
                "run[11, 12]@1"
            ]
        );
        let Segment::Group { children, .. } = &segments[3] else {
            panic!("expected a group");
        };
        let inner: Vec<String> = children.iter().map(shape).collect();
        assert_eq!(inner, ["run[5]@1", "fo7@0.5", "run[8]@1"]);
        assert_eq!(
            list.foreign
                .iter()
                .find(|(node, _)| *node == 10)
                .map(|(_, at)| *at),
            Some([1.0, 0.0, 0.0, 1.0, 5.0, 5.0])
        );
    }

    #[test]
    fn plain_svg_has_no_group_markers_and_clipped_groups_keep_their_clips() {
        let plain = build(
            &tree_of(
                r##"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><g opacity="0.5"><rect width="4" height="4" fill="#000000"/></g></svg>"##,
            ),
            [0.0, 0.0],
            1.0,
        );
        assert!(
            plain
                .commands
                .iter()
                .all(|command| !matches!(command, Command::Group { .. } | Command::End))
        );
        let markup = foreign_markup(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><defs><clipPath id="c"><rect width="10" height="10"/></clipPath></defs><g id="g" clip-path="url(#c)"><rect id="a" width="20" height="20" fill="#000000"/><rect id="f" width="20" height="20" fill="#000000" fill-opacity="0"/></g></svg>"##,
            &[("g", 1), ("a", 2), ("f", 3)],
            &[3],
        );
        let list = build(&markup, [0.0, 0.0], 1.0);
        let segments = split(&list);
        let [
            Segment::Group {
                node: 1,
                effect,
                children,
            },
        ] = segments.as_slice()
        else {
            panic!("expected one clipped group: {segments:?}");
        };
        assert_eq!(effect.clips.len(), 1);
        assert!(matches!(
            children.as_slice(),
            [Segment::Run { .. }, Segment::Foreign { node: 3, .. }]
        ));
    }

    #[test]
    fn hits_follow_fill_stroke_and_clips() {
        let mut markup = tree_of(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><defs><clipPath id="c"><rect width="30" height="40"/></clipPath></defs><rect id="a" width="20" height="20" fill="#000000"/><rect id="b" x="10" y="10" width="20" height="20" fill="none" stroke="#000000" stroke-width="4"/><g clip-path="url(#c)"><circle id="c1" cx="30" cy="30" r="8" fill="#000000"/></g><rect id="h" x="0" y="30" width="5" height="5" fill="#000000" visibility="hidden"/></svg>"##,
        );
        for (name, id) in [("a", 1), ("b", 2), ("c1", 3), ("h", 4)] {
            markup.ids.insert(name.to_owned(), id);
        }
        let list = build(&markup, [0.0, 0.0], 1.0);
        let painted = |node: NodeId| {
            (node != 4).then_some(HitRule {
                fill: node != 2,
                stroke: true,
                ..HitRule::default()
            })
        };
        let hit = |x: f32, y: f32| list.hit(&list.commands, x, y, painted);
        assert_eq!(hit(5.0, 5.0), Some(1));
        assert_eq!(hit(11.0, 15.0), Some(2));
        assert_eq!(hit(15.0, 15.0), Some(1));
        assert_eq!(hit(21.0, 21.0), None);
        assert_eq!(hit(28.0, 30.0), Some(3));
        assert_eq!(hit(34.0, 30.0), None);
        assert_eq!(hit(2.0, 32.0), None);
        assert!(list.commands.iter().any(|command| matches!(
            command,
            Command::Shape {
                node: 4,
                painted: false,
                ..
            }
        )));
        assert_eq!(
            list.hit(&list.commands, 5.0, 5.0, |node| painted(node)
                .filter(|_| node != 1)),
            None
        );
    }
}
