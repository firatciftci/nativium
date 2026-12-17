use rustc_hash::FxHashMap as HashMap;
use rustc_hash::FxHashSet as HashSet;
use tiny_skia::{
    Color, FillRule, FilterQuality, GradientStop, IntRect, IntSize, LineCap, LineJoin,
    LinearGradient, Mask, MaskType, Paint, Path, PathBuilder, Pattern, Pixmap, PixmapPaint, Point,
    RadialGradient, Rect, Shader, SpreadMode, Stroke, StrokeDash, Transform,
};

use crate::Core;
use crate::canvas::text::{self as glyphs, FontSpec, TextRequest};
use crate::contour;
use crate::decoration::{self, Line, TextPaint};
use crate::ffi::{
    self, SN_SVG_FILL, SN_SVG_IMAGE, SN_SVG_PAINT_COLOR, SN_SVG_PAINT_LINEAR, SN_SVG_PAINT_PATTERN,
    SN_SVG_PAINT_RADIAL, SN_SVG_PICTURE, SN_SVG_POP, SN_SVG_PUSH, SN_SVG_STROKE, SN_SVG_TEXT,
    SnColor, SnFont, SnNode, SnSvgCommand, SnSvgPaint, SnSvgPath,
};
use crate::paint;
use crate::tree::NodeId;
use crate::values::Rgba;
use crate::vector::{self, DisplayList};

const GLYPH_EDGE: f32 = 1.5;
const MAX_SIDE: f32 = 4096.0;

pub struct Painted {
    pub pixmap: Pixmap,
    pub glyph_edges: Mask,
}

pub fn paint(core: &mut Core, root: NodeId, rect: [f32; 4], scale: f32) -> Option<Painted> {
    core.update();
    let (nodes, subpixels) = ffi::host_nodes(core);
    let mut drawings = HashMap::default();
    for node in nodes.iter().filter(|node| node.svg != 0) {
        let key = core.svg_key(node.id);
        if let Some((list, commands, origin)) = core.run_drawing(node.id) {
            drawings.insert(node.id, (list.clone(), commands, origin, key));
        } else if let Some(list) = core.drawing(node.id) {
            let commands = list.commands.clone();
            drawings.insert(node.id, (list.clone(), commands, [0.0, 0.0], key));
        }
    }
    let mut clips: HashMap<u32, Vec<Vec<Shape>>> = HashMap::default();
    for node in nodes.iter().filter(|node| node.clip != 0) {
        let Some((list, levels)) = core.svg_clip(node.id) else {
            continue;
        };
        let levels = levels
            .iter()
            .map(|&level| {
                list.clips[vector::span(level)]
                    .iter()
                    .filter_map(|shape| {
                        let path = ffi::shifted(
                            ffi::svg_path(list, shape),
                            subpixels.get(&node.id).copied().unwrap_or_default(),
                        );
                        Some((self::path(&path)?, rule(path.rule), affine(path.transform)))
                    })
                    .collect()
            })
            .collect();
        clips.insert(node.id, levels);
    }
    let masks: HashMap<u32, vector::MaskImage> = nodes
        .iter()
        .filter(|node| node.mask != 0)
        .filter_map(|node| Some((node.id, core.svg_mask(node.id)?.clone())))
        .collect();
    let mut buffers = ffi::PaintBuffers::default();
    let filters: HashMap<u32, usize> = nodes
        .iter()
        .filter(|node| node.effects & ffi::SN_EFFECT_FILTERS != 0)
        .filter_map(|node| {
            let paint = ffi::paint_of(core, &mut buffers, node.id, [0.0; 2], None);
            let steps = unsafe { slice(paint.filters, paint.filter_count) };
            let count = steps
                .iter()
                .filter(|step| step.kind == ffi::SN_FILTER_SVG)
                .count();
            (count > 0).then_some((node.id, count))
        })
        .collect();
    let texts: HashMap<u32, TextPaint> = nodes
        .iter()
        .filter(|node| node.effects & ffi::SN_EFFECT_TEXT != 0)
        .filter_map(|node| {
            let position = core.render_position(node.id)?;
            Some((node.id, decoration::text_paint(core, position)?))
        })
        .collect();
    let imaged: HashSet<u32> = nodes
        .iter()
        .filter(|node| {
            core.render_node(node.id)
                .and_then(|render| core.style(render.style_of))
                .is_some_and(|style| {
                    matches!(
                        style.paint.border_image.source,
                        crate::paint::Image::Gradient(_)
                    )
                })
        })
        .map(|node| node.id)
        .collect();
    let by_id: HashMap<u32, &SnNode> = nodes.iter().map(|node| (node.id, node)).collect();
    let mut children: HashMap<u32, Vec<&SnNode>> = HashMap::default();
    for node in &nodes {
        children.entry(host_parent(node)).or_default().push(node);
    }
    for list in children.values_mut() {
        list.sort_by_key(|node| node.index);
    }
    let node = *by_id.get(&root)?;
    let mut chain = vec![node];
    while let Some(parent) = chain.last().and_then(|last| by_id.get(&host_parent(last))) {
        chain.push(parent);
    }
    let base = Transform::from_scale(scale, scale).pre_translate(-rect[0], -rect[1]);
    let mut placed = base;
    for ancestor in chain.iter().skip(1).rev() {
        placed = placed
            .pre_translate(ancestor.x, ancestor.y)
            .pre_concat(affine(ancestor.transform));
    }
    let size = IntSize::from_wh(
        (rect[2] * scale).round().max(1.0) as u32,
        (rect[3] * scale).round().max(1.0) as u32,
    )?;
    let mut painter = Painter {
        core,
        size,
        scale,
        root: [0.0, 0.0],
        subpixels,
        drawings,
        clips,
        masks,
        filters,
        texts,
        imaged,
        children,
        by_id: by_id.clone(),
        base,
        canvas: vec![Pixmap::new(size.width(), size.height())?],
        groups: Vec::new(),
        glyph_edges: Mask::new(size.width(), size.height())?,
    };
    painter.node(node, placed.pre_translate(node.x, node.y));
    Some(Painted {
        pixmap: painter.canvas.pop()?,
        glyph_edges: painter.glyph_edges,
    })
}

type Shape = (Path, FillRule, Transform);

fn host_parent(node: &SnNode) -> u32 {
    if node.proxies > 0 {
        node.layer_parent
    } else {
        node.parent
    }
}

struct Group {
    opacity: Option<f32>,
    clip: Option<Mask>,
    filter: Option<(u32, usize, Transform)>,
}

fn clip(groups: &[Group]) -> Option<&Mask> {
    groups.iter().rev().find_map(|group| group.clip.as_ref())
}

struct Painter<'a> {
    core: &'a Core,
    imaged: HashSet<u32>,
    size: IntSize,
    scale: f32,
    root: [f32; 2],
    subpixels: HashMap<u32, [f32; 2]>,
    drawings: HashMap<NodeId, (DisplayList, Vec<vector::Command>, [f32; 2], u64)>,
    clips: HashMap<u32, Vec<Vec<Shape>>>,
    masks: HashMap<u32, vector::MaskImage>,
    filters: HashMap<u32, usize>,
    texts: HashMap<u32, TextPaint>,
    children: HashMap<u32, Vec<&'a SnNode>>,
    by_id: HashMap<u32, &'a SnNode>,
    base: Transform,
    canvas: Vec<Pixmap>,
    groups: Vec<Group>,
    glyph_edges: Mask,
}

impl Painter<'_> {
    fn node(&mut self, node: &SnNode, placed: Transform) {
        if node.opacity <= 0.0 {
            return;
        }
        let placed = if node.proxies > 0 {
            self.origin(node)
        } else {
            placed
        };
        let matrix = placed.pre_concat(affine(node.transform));
        let root = self.root;
        if (matrix.sx - placed.sx).abs() > 1e-4 || (matrix.sy - placed.sy).abs() > 1e-4 {
            self.root = [placed.tx, placed.ty];
        }
        let proxies = self.clip_proxies(node);
        self.push(node.opacity, None);
        let levels = self.clips.get(&node.id).cloned().unwrap_or_default();
        for level in &levels {
            let shapes: Vec<(Path, FillRule, Transform)> = level
                .iter()
                .map(|(path, rule, transform)| (path.clone(), *rule, matrix.pre_concat(*transform)))
                .collect();
            let clip = self.mask(&shapes);
            self.push(1.0, clip);
        }
        let masked = self
            .masks
            .remove(&node.id)
            .map(|image| self.alpha(&image, matrix));
        if let Some(mask) = &masked {
            self.push(1.0, mask.clone());
        }
        let filtered = self.filters.remove(&node.id);
        let isolated = filtered.is_some();
        if let Some(count) = filtered
            && let Some(layer) = Pixmap::new(self.size.width(), self.size.height())
            && let Some(open) = Mask::new(self.size.width(), self.size.height())
        {
            let mut open = open;
            open.data_mut().fill(255);
            self.canvas.push(layer);
            self.groups.push(Group {
                opacity: Some(1.0),
                clip: Some(open),
                filter: Some((node.id, count, matrix)),
            });
        } else if isolated {
            self.push(1.0, None);
        }
        if node.visible {
            self.decoration(node, matrix);
            self.table_edges(node, matrix);
        }
        let content = content_box(node);
        let target = snapped(content, matrix, self.scale, self.root);
        let matrix = if node.id & crate::layout::SYNTHETIC == 0
            && unsafe { slice(node.tag.ptr, node.tag.len) } == b"svg"
            && content[2] > 0.0
            && content[3] > 0.0
            && ((target[0] - content[0]).abs() > 1e-3 || (target[1] - content[1]).abs() > 1e-3)
        {
            matrix.pre_translate(target[0] - content[0], target[1] - content[1])
        } else {
            matrix
        };
        if node.visible
            && let Some((list, commands, origin, key)) = self.drawings.remove(&node.id)
        {
            let clip = node.clips.then(|| {
                let area = snapped(content_box(node), matrix, self.scale, self.root);
                self.mask(&rect(area, matrix))
            });
            self.push(1.0, clip.flatten());
            self.svg(&list, &commands, origin, key, matrix);
            self.pop();
        }
        if node.visible && node.text.len > 0 {
            let [x, y] = self.subpixels.get(&node.id).copied().unwrap_or_default();
            let text = String::from_utf8_lossy(unsafe { slice(node.text.ptr, node.text.len) });
            let matrix = matrix.pre_translate(x, y);
            let font = font_spec(&node.font);
            let request = TextRequest {
                text: &text,
                font: &font,
                letter_spacing: node.font.letter_spacing,
                word_spacing: node.word_spacing,
                kerning: true,
                rtl: node.rtl,
            };
            let turn = Turn {
                matrix: match node.text_orientation {
                    1 | 3 | 4 => Transform::from_row(0.0, 1.0, -1.0, 0.0, node.width, 0.0),
                    2 => Transform::from_row(0.0, -1.0, 1.0, 0.0, 0.0, node.height),
                    5 => {
                        let natural = glyphs::source().run(&request).advance;
                        Transform::from_scale((node.width / natural).min(1.0), 1.0)
                    }
                    _ => Transform::identity(),
                },
                upright: node.text_orientation,
            };
            let decorated = self.texts.get(&node.id).cloned();
            if let Some(paint) = &decorated {
                for span in paint.highlights.iter().filter(|span| span.kind == 0) {
                    let area = [span.x, span.y, span.width, span.height];
                    for (path, rule, transform) in rect(area, matrix.pre_concat(turn.matrix)) {
                        self.fill(&path, &solid(span.color.into()), rule, transform);
                    }
                }
                for shadow in paint.shadows.iter().rev() {
                    self.text_shadow(&request, paint, shadow, node.baseline, matrix, turn);
                }
            }
            self.html_text(
                &request,
                decorated.as_ref(),
                node.baseline,
                matrix.pre_concat(turn.matrix),
                solid(node.color),
                (None, turn.upright),
            );
        }
        let clip = (node.clips && node.svg == 0).then(|| self.overflow_mask(node, matrix));
        self.push(1.0, clip.flatten());
        for child in self.children.get(&node.id).cloned().unwrap_or_default() {
            self.node(child, matrix.pre_translate(child.x, child.y));
        }
        self.pop();
        for _ in 0..levels.len() + usize::from(masked.is_some()) + usize::from(isolated) {
            self.pop();
        }
        self.pop();
        for _ in 0..proxies {
            self.pop();
        }
        self.root = root;
    }

    fn origin(&self, node: &SnNode) -> Transform {
        let above = if node.proxies > 0 {
            node.chain
        } else {
            node.parent
        };
        self.by_id
            .get(&above)
            .map_or(self.base, |above| self.placement(above))
            .pre_translate(node.x, node.y)
    }

    fn placement(&self, node: &SnNode) -> Transform {
        self.origin(node).pre_concat(affine(node.transform))
    }

    fn clip_proxies(&mut self, node: &SnNode) -> usize {
        let mut pushed = 0;
        let mut id = node.chain;
        for _ in 0..node.proxies {
            let Some(clipper) = self.by_id.get(&id).copied() else {
                break;
            };
            let matrix = self.placement(clipper);
            if clipper.clips {
                let mask = self.overflow_mask(clipper, matrix);
                self.push(1.0, mask);
                pushed += 1;
            }
            for level in self.clips.get(&clipper.id).cloned().unwrap_or_default() {
                let shapes: Vec<Shape> = level
                    .into_iter()
                    .map(|(path, rule, transform)| (path, rule, matrix.pre_concat(transform)))
                    .collect();
                let mask = self.mask(&shapes);
                self.push(1.0, mask);
                pushed += 1;
            }
            id = clipper.chain;
        }
        pushed
    }

    fn table_edges(&mut self, node: &SnNode, matrix: Transform) {
        let core = self.core;
        let Some(table) = (node.effects & ffi::SN_EFFECT_TABLE != 0)
            .then(|| core.table_paint(node.id))
            .flatten()
        else {
            return;
        };
        let shift = self.subpixels.get(&node.id).copied().unwrap_or_default();
        let (mut shapes, mut holes, mut clips) = (Vec::new(), Vec::new(), Vec::new());
        ffi::table_shapes(table, shift, &mut shapes, &mut holes, &mut clips);
        let holes = (!holes.is_empty()).then(|| {
            let mut builder = PathBuilder::new();
            let reach = 1e5;
            builder.push_rect(Rect::from_ltrb(-reach, -reach, reach, reach)?);
            for &[x, y, w, h] in &holes {
                if let Some(hole) = Rect::from_xywh(x, y, w, h) {
                    builder.push_rect(hole);
                }
            }
            builder.finish()
        });
        let clip = holes
            .flatten()
            .and_then(|path| self.mask(&[(path, FillRule::EvenOdd, matrix)]));
        self.push(1.0, clip);
        for edge in &shapes {
            let paint = solid(edge.color.into());
            let [x0, y0, x1, y1] = edge.rect;
            if edge.kind == 0 {
                if let Some(rect) = Rect::from_xywh(x0, y0, x1, y1) {
                    self.fill(
                        &PathBuilder::from_rect(rect),
                        &paint,
                        FillRule::Winding,
                        matrix,
                    );
                }
                continue;
            }
            let mut line = PathBuilder::new();
            line.move_to(x0, y0);
            line.line_to(x1, y1);
            let Some(line) = line.finish() else {
                continue;
            };
            let stroke = Stroke {
                width: edge.width,
                line_cap: if edge.kind == 2 {
                    LineCap::Round
                } else {
                    LineCap::Butt
                },
                dash: StrokeDash::new(edge.intervals.to_vec(), 0.0),
                ..Stroke::default()
            };
            self.stroke(&line, &paint, &stroke, matrix);
        }
        self.pop();
    }

    fn decoration(&mut self, node: &SnNode, matrix: Transform) {
        let outer = snapped(
            [0.0, 0.0, node.width, node.height],
            matrix,
            self.scale,
            self.root,
        );
        let radii = node.border_radius;
        let shapes = node.corner_shape;
        let shape = |insets: [f32; 4]| {
            if contour::is_round(shapes) {
                let (rect, radii) = inset(outer, radii, insets);
                rounded(rect, radii)
            } else {
                contoured(outer, radii, shapes, insets)
            }
        };
        let w = node.border_width;
        let obscured = radii.iter().any(|&radius| radius > 0.0)
            && (0..4).all(|side| {
                w[side] > 0.0
                    && node.border_color[side].a >= 1.0
                    && !matches!(node.border_style[side], 1 | 2)
            });
        let fill = if obscured {
            let fraction = if node.border_style.contains(&3) {
                1.0 / 6.0
            } else {
                0.5
            };
            w.map(|edge| edge * fraction)
        } else {
            [0.0; 4]
        };
        if node.background.a > 0.0
            && let Some(path) = shape(fill)
        {
            self.fill(&path, &solid(node.background), FillRule::Winding, matrix);
        }
        if self.imaged.contains(&node.id) {
            return;
        }
        let sides: Vec<usize> = (0..4).filter(|&side| w[side] > 0.0).collect();
        let Some(&first) = sides.first() else {
            return;
        };
        let mut ring = PathBuilder::new();
        for path in [shape([0.0; 4]), shape(w)].into_iter().flatten() {
            ring.push_path(&path);
        }
        let Some(ring) = ring.finish() else {
            return;
        };
        let colors = node.border_color;
        let same = |a: SnColor, b: SnColor| [a.r, a.g, a.b, a.a] == [b.r, b.g, b.b, b.a];
        if sides
            .iter()
            .all(|&side| node.border_style[side] == 0 && same(colors[side], colors[first]))
        {
            if contour::is_round(shapes) {
                self.fill(&ring, &solid(colors[first]), FillRule::EvenOdd, matrix);
                return;
            }
            let inner = contour::inner_corners(outer, radii, shapes, w);
            let [x, y, width, height] = outer;
            let [top, right, bottom, left] = w;
            let outer_points = [
                [x, y],
                [x + width, y],
                [x + width, y + height],
                [x, y + height],
            ];
            let inner_points = [
                [x + left, y + top],
                [x + width - right, y + top],
                [x + width - right, y + height - bottom],
                [x + left, y + height - bottom],
            ];
            for &side in &sides {
                let mut low = [f32::INFINITY; 2];
                let mut high = [f32::NEG_INFINITY; 2];
                for corner in [(side + 2) % 4, (side + 3) % 4] {
                    for [px, py] in [
                        inner[corner][0],
                        inner[corner][1],
                        inner_points[corner],
                        outer_points[corner],
                    ] {
                        low = [low[0].min(px), low[1].min(py)];
                        high = [high[0].max(px), high[1].max(py)];
                    }
                }
                let mut outside = PathBuilder::new();
                if let Some(rect) =
                    Rect::from_ltrb(x - 1.0, y - 1.0, x + width + 1.0, y + height + 1.0)
                {
                    outside.push_rect(rect);
                }
                if let Some(rect) = Rect::from_ltrb(low[0], low[1], high[0], high[1]) {
                    outside.push_rect(rect);
                }
                let Some(outside) = outside.finish() else {
                    continue;
                };
                let clip = self.mask_with(&[(outside, FillRule::EvenOdd, matrix)], false);
                self.push(1.0, clip);
                self.fill(&ring, &solid(colors[first]), FillRule::EvenOdd, matrix);
                self.pop();
            }
            return;
        }
        let clip = self.mask(&[(ring, FillRule::EvenOdd, matrix)]);
        self.push(1.0, clip);
        let [top, right, bottom, left] = w;
        let reach = |total: f32, length: f32| {
            if total > 0.0 {
                length / total
            } else {
                f32::INFINITY
            }
        };
        let reach = reach(top + bottom, node.height).min(reach(left + right, node.width));
        let (width, height) = (node.width, node.height);
        let corners = [
            ([0.0, 0.0], [left * reach, top * reach]),
            ([width, 0.0], [width - right * reach, top * reach]),
            (
                [width, height],
                [width - right * reach, height - bottom * reach],
            ),
            ([0.0, height], [left * reach, height - bottom * reach]),
        ];
        let Some(whole) = Rect::from_xywh(0.0, 0.0, width, height).map(PathBuilder::from_rect)
        else {
            self.pop();
            return;
        };
        for side in sides {
            let (a, inner_a) = corners[side];
            let (b, inner_b) = corners[(side + 1) % 4];
            let mut wedge = PathBuilder::new();
            wedge.move_to(a[0], a[1]);
            for [x, y] in [b, inner_b, inner_a] {
                wedge.line_to(x, y);
            }
            wedge.close();
            let Some(wedge) = wedge.finish() else {
                continue;
            };
            let curved = radii.chunks(2).any(|pair| pair[0] > 0.0 && pair[1] > 0.0);
            let clips = curved
                || !matches!(node.border_style[side], 1 | 2)
                || paint::dashed_side_clips(
                    side,
                    w,
                    node.border_style,
                    colors.map(|color| {
                        let byte = |value: f32| (value.clamp(0.0, 1.0) * 255.0).round() as u32;
                        byte(color.a) << 24
                            | byte(color.r) << 16
                            | byte(color.g) << 8
                            | byte(color.b)
                    }),
                );
            let same = |other: usize| {
                w[other] <= 0.0
                    || (same(colors[other], colors[side])
                        && node.border_style[other] == node.border_style[side])
            };
            let smooth = !(curved
                && matches!(node.border_style[side], 1 | 2)
                && same((side + 1) % 4)
                && same((side + 3) % 4));
            let clip = if clips {
                self.mask_with(&[(wedge, FillRule::Winding, matrix)], smooth)
            } else {
                None
            };
            self.push(1.0, clip);
            let color = solid(colors[side]);
            let thickness = w[side];
            match node.border_style[side] {
                style @ (1 | 2) => {
                    let dotted = style == 2;
                    if curved {
                        let scale = self.scale;
                        let halves = w.map(|edge| (edge * scale / 2.0).floor() / scale);
                        let (middle, middle_radii) = inset(outer, radii, halves);
                        let widest = thickness.max(w[(side + 1) % 4]).max(w[(side + 3) % 4]);
                        let dashes = if contour::is_round(shapes) {
                            paint::rounded_dashes(dotted, thickness, middle, middle_radii, scale)
                        } else {
                            paint::contoured_dashes(
                                dotted, thickness, outer, radii, shapes, halves, scale,
                            )
                        };
                        match dashes {
                            Some(dashes) if dashes.round => {
                                let mut dots = PathBuilder::new();
                                for [x, y] in dashes.pieces.iter().filter_map(|piece| piece.first())
                                {
                                    dots.push_circle(*x, *y, thickness / 2.0);
                                }
                                if let Some(path) = dots.finish() {
                                    self.fill(&path, &color, FillRule::Winding, matrix);
                                }
                            }
                            dashes => {
                                let mut lines = PathBuilder::new();
                                match dashes {
                                    Some(dashes) => {
                                        for piece in &dashes.pieces {
                                            for (index, [x, y]) in piece.iter().enumerate() {
                                                if index == 0 {
                                                    lines.move_to(*x, *y);
                                                } else {
                                                    lines.line_to(*x, *y);
                                                }
                                            }
                                        }
                                    }
                                    None => {
                                        if let Some(path) = shape(halves) {
                                            lines.push_path(&path);
                                        }
                                    }
                                }
                                let stroke = Stroke {
                                    width: widest * 2.2,
                                    ..Stroke::default()
                                };
                                if let Some(path) = lines.finish() {
                                    self.stroke(&path, &color, &stroke, matrix);
                                }
                            }
                        }
                    } else {
                        let [x, y, width, height] = outer;
                        let rect = [
                            [x, y, x + width, y + thickness],
                            [x + width - thickness, y, x + width, y + height],
                            [x, y + height - thickness, x + width, y + height],
                            [x, y, x + thickness, y + height],
                        ][side];
                        self.border_line(dotted, rect, side % 2 == 0, &color, matrix);
                    }
                }
                3 => {
                    let mut builder = PathBuilder::new();
                    let stripe = |part: f32| {
                        w.map(|edge| (edge * self.scale * part / 3.0).round() / self.scale)
                    };
                    for path in [
                        shape([0.0; 4]),
                        shape(stripe(1.0)),
                        shape(stripe(2.0)),
                        shape(w),
                    ]
                    .into_iter()
                    .flatten()
                    {
                        builder.push_path(&path);
                    }
                    if let Some(path) = builder.finish() {
                        self.fill(&path, &color, FillRule::EvenOdd, matrix);
                    }
                }
                style => {
                    self.fill(&whole, &color, FillRule::Winding, matrix);
                    if style == 4
                        && node.border_inner_color[side].a > 0.0
                        && let Some(path) =
                            shape(w.map(|edge| (edge * self.scale / 2.0).ceil() / self.scale))
                    {
                        let inner_color = solid(node.border_inner_color[side]);
                        self.fill(&path, &inner_color, FillRule::Winding, matrix);
                    }
                }
            }
            self.pop();
        }
        self.pop();
    }

    fn border_line(
        &mut self,
        dotted: bool,
        rect: [f32; 4],
        horizontal: bool,
        color: &Paint,
        matrix: Transform,
    ) {
        let aligned = matrix.kx == 0.0 && matrix.ky == 0.0 && matrix.sx > 0.0 && matrix.sy > 0.0;
        let (sx, sy, tx, ty) = if aligned {
            (matrix.sx, matrix.sy, matrix.tx, matrix.ty)
        } else {
            (self.scale, self.scale, 0.0, 0.0)
        };
        let device = [
            rect[0] * sx + tx,
            rect[1] * sy + ty,
            rect[2] * sx + tx,
            rect[3] * sy + ty,
        ];
        let Some(line) = paint::border_line(dotted, device, horizontal, 1.0) else {
            return;
        };
        let local = Transform::from_row(1.0 / sx, 0.0, 0.0, 1.0 / sy, -tx / sx, -ty / sy)
            .post_concat(matrix);
        for [x, y, width, height] in line.dots {
            if let Some(dot) = Rect::from_xywh(x, y, width, height) {
                self.fill(
                    &PathBuilder::from_rect(dot),
                    color,
                    FillRule::Winding,
                    local,
                );
            }
        }
        let mut builder = PathBuilder::new();
        builder.move_to(line.from[0], line.from[1]);
        builder.line_to(line.to[0], line.to[1]);
        let Some(path) = builder.finish() else {
            return;
        };
        let round = line.dash.as_ref().is_some_and(|dash| dash.round);
        let stroke = Stroke {
            width: line.width,
            line_cap: if round { LineCap::Round } else { LineCap::Butt },
            dash: line
                .dash
                .and_then(|dash| StrokeDash::new(dash.intervals.to_vec(), 0.0)),
            ..Stroke::default()
        };
        self.stroke(&path, color, &stroke, local);
    }

    fn svg(
        &mut self,
        list: &DisplayList,
        source: &[vector::Command],
        origin: [f32; 2],
        key: u64,
        matrix: Transform,
    ) {
        let (mut commands, mut clips, mut stops) = (Vec::new(), Vec::new(), Vec::new());
        let svg = ffi::export_svg(
            Some(list),
            source,
            origin,
            key,
            &mut commands,
            &mut clips,
            &mut stops,
        );
        for command in unsafe { slice(svg.commands, svg.count) } {
            match command.kind {
                SN_SVG_FILL | SN_SVG_STROKE => self.shape(command, matrix),
                SN_SVG_PUSH => {
                    let shapes: Vec<(Path, FillRule, Transform)> =
                        unsafe { slice(command.clips, command.clip_count) }
                            .iter()
                            .filter_map(|shape| {
                                Some((
                                    path(shape)?,
                                    rule(shape.rule),
                                    matrix.pre_concat(affine(shape.transform)),
                                ))
                            })
                            .collect();
                    let clip = (command.clip_count > 0).then(|| self.mask(&shapes));
                    self.push(command.opacity, clip.flatten());
                }
                SN_SVG_POP => self.pop(),
                SN_SVG_IMAGE => self.image(command, matrix),
                SN_SVG_PICTURE => self.picture(command, matrix),
                SN_SVG_TEXT => self.text(command, matrix),
                _ => {}
            }
        }
    }

    fn shape(&mut self, command: &SnSvgCommand, matrix: Transform) {
        let tile = tile(&command.paint);
        let (Some(path), Some(shader)) = (
            path(&command.path),
            shader(&command.paint, Transform::identity(), tile.as_ref()),
        ) else {
            return;
        };
        let transform = matrix.pre_concat(affine(command.path.transform));
        let paint = Paint {
            shader,
            anti_alias: command.path.rule & crate::vector::ALIASED == 0,
            ..Paint::default()
        };
        if command.kind == SN_SVG_FILL {
            self.rect_fill(&path, &paint, rule(command.path.rule), transform);
            return;
        }
        if command.width <= 0.0 {
            return;
        }
        let dashes = unsafe { slice(command.dashes, command.dash_count) };
        let stroke = Stroke {
            width: command.width,
            miter_limit: command.miter,
            line_cap: [LineCap::Butt, LineCap::Round, LineCap::Square]
                [usize::from(command.cap.min(2))],
            line_join: [LineJoin::Miter, LineJoin::Round, LineJoin::Bevel]
                [usize::from(command.join.min(2))],
            dash: StrokeDash::new(dashes.to_vec(), command.dash_offset),
        };
        self.stroke(&path, &paint, &stroke, transform);
    }

    fn rect_fill(&mut self, path: &Path, paint: &Paint, rule: FillRule, transform: Transform) {
        let corners = [
            path.bounds().left(),
            path.bounds().top(),
            path.bounds().right(),
            path.bounds().bottom(),
        ];
        let rectangular = transform.kx == 0.0
            && transform.ky == 0.0
            && path.len() <= 6
            && path.points().iter().all(|point| {
                (point.x == corners[0] || point.x == corners[2])
                    && (point.y == corners[1] || point.y == corners[3])
            });
        let device = Rect::from_ltrb(corners[0], corners[1], corners[2], corners[3])
            .and_then(|rect| rect.transform(transform));
        match device {
            Some(device) if rectangular && path.points().len() >= 4 => {
                let mut paint = paint.clone();
                paint.shader.transform(transform);
                let clip = clip(&self.groups);
                if let Some(target) = self.canvas.last_mut() {
                    target.fill_rect(device, &paint, Transform::identity(), clip);
                }
            }
            _ => self.fill(path, paint, rule, transform),
        }
    }

    fn image(&mut self, command: &SnSvgCommand, matrix: Transform) {
        let (width, height) = (command.pixel_width, command.pixel_height);
        let pixels = unsafe { slice(command.pixels, width as usize * height as usize * 4) };
        if let Some(bitmap) =
            IntSize::from_wh(width, height).and_then(|size| Pixmap::from_vec(pixels.to_vec(), size))
        {
            self.bitmap(&bitmap, command.rect, matrix, FilterQuality::Bilinear);
        }
    }

    fn picture(&mut self, command: &SnSvgCommand, matrix: Transform) {
        let quality = if command.path.rule & crate::vector::ALIASED == 0 {
            FilterQuality::Bilinear
        } else {
            FilterQuality::Nearest
        };
        let href = String::from_utf8_lossy(unsafe { slice(command.text, command.text_len) });
        let data = crate::canvas::image::data_url(&href);
        if let Some(data) = &data
            && let Some(intrinsic) = crate::svg_image::intrinsic(data)
        {
            let matrix = matrix.pre_concat(affine(command.path.transform));
            let [_, _, w, h] = command.rect;
            let viewport = if command.align == 0 {
                intrinsic.concrete([None, None], [w, h])
            } else {
                [w, h]
            };
            let side = |length: f32, x: f32, y: f32| {
                (length * x.hypot(y)).ceil().clamp(1.0, MAX_SIDE) as u32
            };
            let pixels = [side(w, matrix.sx, matrix.ky), side(h, matrix.kx, matrix.sy)];
            if let Some(bitmap) = crate::svg_image::render(data, viewport, pixels) {
                self.bitmap(&bitmap, command.rect, matrix, quality);
            }
            return;
        }
        let decoded = data.and_then(|data| crate::canvas::image::decode(&data));
        let Some(bitmap) = decoded.or_else(|| {
            (command.align != 0)
                .then(|| crate::canvas::image::data_url(crate::parts::BROKEN_IMAGE))
                .flatten()
                .and_then(|data| crate::canvas::image::decode(&data))
        }) else {
            return;
        };
        let matrix = matrix.pre_concat(affine(command.path.transform));
        let [x, y, w, h] = command.rect;
        if command.align == 0 {
            self.bitmap(&bitmap, command.rect, matrix, quality);
            return;
        }
        let (width, height) = (bitmap.width() as f32, bitmap.height() as f32);
        let scale = if command.slice {
            (w / width).max(h / height)
        } else {
            (w / width).min(h / height)
        };
        let (column, row) = (
            f32::from((command.align - 1) % 3),
            f32::from((command.align - 1) / 3),
        );
        let target = [
            x + (w - width * scale) * column / 2.0,
            y + (h - height * scale) * row / 2.0,
            width * scale,
            height * scale,
        ];
        if !command.slice {
            self.bitmap(&bitmap, target, matrix, quality);
            return;
        }
        let source = [
            ((x - target[0]) / scale).max(0.0),
            ((y - target[1]) / scale).max(0.0),
            ((x + w - target[0]) / scale).min(width),
            ((y + h - target[1]) / scale).min(height),
        ];
        let [left, top, right, bottom] = [
            source[0].floor(),
            source[1].floor(),
            source[2].ceil(),
            source[3].ceil(),
        ];
        let Some(visible) =
            IntRect::from_ltrb(left as i32, top as i32, right as i32, bottom as i32)
                .and_then(|crop| bitmap.clone_rect(crop))
        else {
            return;
        };
        let placed = [
            target[0] + left * scale,
            target[1] + top * scale,
            (right - left) * scale,
            (bottom - top) * scale,
        ];
        let clip = self.mask(&rect(command.rect, matrix));
        self.push(1.0, clip);
        self.bitmap(&visible, placed, matrix, quality);
        self.pop();
    }

    fn bitmap(
        &mut self,
        bitmap: &Pixmap,
        [x, y, w, h]: [f32; 4],
        matrix: Transform,
        quality: FilterQuality,
    ) {
        let (width, height) = (bitmap.width(), bitmap.height());
        let Some(rect) = Rect::from_xywh(x, y, w, h) else {
            return;
        };
        let mut placement =
            Transform::from_row(w / width as f32, 0.0, 0.0, h / height as f32, x, y);
        let total = matrix.pre_concat(placement);
        if total.is_translate() && (total.tx.fract() != 0.0 || total.ty.fract() != 0.0) {
            placement = placement.pre_scale(1.0 + f32::EPSILON, 1.0);
        }
        let paint = Paint {
            shader: Pattern::new(bitmap.as_ref(), SpreadMode::Pad, quality, 1.0, placement),
            anti_alias: true,
            ..Paint::default()
        };
        self.fill(
            &PathBuilder::from_rect(rect),
            &paint,
            FillRule::Winding,
            matrix,
        );
    }

    fn text(&mut self, command: &SnSvgCommand, matrix: Transform) {
        let text = String::from_utf8_lossy(unsafe { slice(command.text, command.text_len) });
        let transform = matrix
            .pre_concat(affine(command.path.transform))
            .pre_translate(command.rect[0], command.rect[1]);
        let origin = Transform::from_translate(-command.rect[0], -command.rect[1]);
        let sources = [&command.paint, &command.stroke_paint];
        let tiles = sources.map(tile);
        let paint = |index: usize| {
            Some(Paint {
                shader: shader(sources[index], origin, tiles[index].as_ref())?,
                anti_alias: true,
                ..Paint::default()
            })
        };
        let fill = paint(0);
        let stroke = paint(1)
            .filter(|_| command.width > 0.0)
            .map(|outline| (outline, command.width));
        let request = TextRequest {
            text: &text,
            font: &font_spec(&command.font),
            letter_spacing: command.font.letter_spacing,
            word_spacing: 0.0,
            kerning: true,
            rtl: false,
        };
        self.glyphs(&request, transform, fill, stroke);
    }

    fn html_text(
        &mut self,
        request: &TextRequest,
        decorated: Option<&TextPaint>,
        baseline: f32,
        matrix: Transform,
        color: Paint,
        (shadow, upright): (Option<Paint>, u8),
    ) {
        let pick = |base: Rgba| shadow.clone().unwrap_or_else(|| solid(base.into()));
        if let Some(paint) = decorated {
            for line in paint.lines.iter().filter(|line| !line.over_text) {
                self.decoration_line(request, line, baseline, matrix, pick(line.color));
            }
        }
        let glyph_paint = shadow.clone().unwrap_or(color);
        let stroke = decorated
            .filter(|paint| paint.stroke_width > 0.0)
            .map(|paint| (pick(paint.stroke_color), paint.stroke_width));
        let gaps = decorated.map_or(&[][..], |paint| &paint.gaps[..]);
        let spans: Vec<([f32; 4], Rgba)> = decorated
            .filter(|_| shadow.is_none())
            .into_iter()
            .flat_map(|paint| &paint.highlights)
            .filter(|span| span.kind == 1)
            .map(|span| {
                let band = [span.x, span.y - span.height, span.width, span.height * 3.0];
                (band, span.color)
            })
            .collect();
        let mut outside = PathBuilder::new();
        if !spans.is_empty()
            && let Some(all) = Rect::from_xywh(-1e5, -1e5, 2e5, 2e5)
        {
            outside.push_rect(all);
        }
        for &([x, y, width, height], _) in &spans {
            if let Some(area) = Rect::from_xywh(x, y, width, height) {
                outside.push_rect(area);
            }
        }
        let base = outside
            .finish()
            .map(|path| self.mask(&[(path, FillRule::EvenOdd, matrix)]));
        let layered = base.is_some();
        if let Some(clip) = base {
            self.push(1.0, clip);
        }
        self.html_glyphs(
            request,
            gaps,
            baseline,
            matrix,
            (glyph_paint, stroke.clone()),
            upright,
        );
        if layered {
            self.pop();
        }
        for (area, tint) in spans {
            let clip = self.mask(&rect(area, matrix));
            self.push(1.0, clip);
            self.html_glyphs(
                request,
                gaps,
                baseline,
                matrix,
                (solid(tint.into()), stroke.clone()),
                upright,
            );
            self.pop();
        }
        let Some(paint) = decorated else {
            return;
        };
        for line in paint.lines.iter().filter(|line| line.over_text) {
            self.decoration_line(request, line, baseline, matrix, pick(line.color));
        }
        let Some(mark) = &paint.mark else {
            return;
        };
        let mark_font = FontSpec {
            size: paint.mark_size,
            ..request.font.clone()
        };
        let mark_paint = pick(paint.mark_color);
        let width = |text: &str, font: &FontSpec| {
            glyphs::source()
                .run(&TextRequest {
                    text,
                    font,
                    ..*request
                })
                .advance
        };
        let mark_width = width(mark, &mark_font);
        for (at, ch) in request.text.char_indices() {
            if ch.is_whitespace() || ch.is_control() || is_punctuation(ch) {
                continue;
            }
            let start = width(&request.text[..at], request.font)
                + gaps
                    .iter()
                    .filter(|&&(gap_at, _)| gap_at as usize <= at)
                    .map(|&(_, gap)| gap)
                    .sum::<f32>();
            let advance = width(&request.text[at..at + ch.len_utf8()], request.font);
            let x = start + (advance - request.letter_spacing - mark_width) / 2.0;
            self.glyphs(
                &TextRequest {
                    text: mark,
                    font: &mark_font,
                    letter_spacing: 0.0,
                    word_spacing: 0.0,
                    kerning: true,
                    rtl: false,
                },
                matrix.pre_translate(x, baseline + paint.mark_y),
                Some(mark_paint.clone()),
                None,
            );
        }
    }

    fn html_glyphs(
        &mut self,
        request: &TextRequest,
        gaps: &[(u32, f32)],
        baseline: f32,
        matrix: Transform,
        (glyph_paint, stroke): (Paint, Option<(Paint, f32)>),
        upright: u8,
    ) {
        if upright >= 3 {
            self.upright_text(
                request,
                gaps,
                baseline,
                matrix,
                (glyph_paint, stroke),
                upright == 4,
            );
        } else {
            let advance = |text: &str| {
                glyphs::source()
                    .run(&TextRequest { text, ..*request })
                    .advance
            };
            let total = advance(request.text) + gaps.iter().map(|&(_, gap)| gap).sum::<f32>();
            let mut x = 0.0;
            let mut from = 0;
            for (end, gap) in gaps
                .iter()
                .map(|&(at, gap)| (at as usize, gap))
                .chain(std::iter::once((request.text.len(), 0.0)))
            {
                let part = TextRequest {
                    text: &request.text[from..end],
                    ..*request
                };
                let width = advance(part.text);
                let left = if request.rtl { total - x - width } else { x };
                self.glyphs(
                    &part,
                    matrix.pre_translate(left, baseline),
                    Some(glyph_paint.clone()),
                    stroke.clone(),
                );
                x += width + gap;
                from = end;
            }
        }
    }

    fn upright_text(
        &mut self,
        request: &TextRequest,
        gaps: &[(u32, f32)],
        baseline: f32,
        matrix: Transform,
        (paint, stroke): (Paint, Option<(Paint, f32)>),
        mixed: bool,
    ) {
        use unicode_segmentation::UnicodeSegmentation;
        let gap = |at: usize| {
            gaps.iter()
                .filter(|&&(gap, _)| gap as usize == at)
                .map(|&(_, size)| size)
                .sum::<f32>()
        };
        let runs = if mixed {
            crate::text::upright_runs(request.text)
        } else {
            vec![(0..request.text.len(), true)]
        };
        let mut y = 0.0;
        for (range, up) in runs {
            for (at, grapheme) in request.text[range.clone()].grapheme_indices(true) {
                let at = range.start + at;
                let part = TextRequest {
                    text: grapheme,
                    ..*request
                };
                let run = glyphs::source().run(&part);
                let advance = if up {
                    let cell = run.ascent + run.descent;
                    let upright =
                        Transform::from_row(0.0, -1.0, 1.0, 0.0, y, baseline + run.descent);
                    self.glyphs(
                        &part,
                        matrix.pre_concat(upright).pre_translate(
                            (cell - run.advance + request.letter_spacing) / 2.0,
                            run.ascent,
                        ),
                        Some(paint.clone()),
                        stroke.clone(),
                    );
                    cell + request.letter_spacing
                } else {
                    self.glyphs(
                        &part,
                        matrix.pre_translate(y, baseline),
                        Some(paint.clone()),
                        stroke.clone(),
                    );
                    run.advance
                };
                y += advance + gap(at + grapheme.len());
            }
        }
    }

    fn text_shadow(
        &mut self,
        request: &TextRequest,
        decorated: &TextPaint,
        shadow: &decoration::TextShadow,
        baseline: f32,
        matrix: Transform,
        turn: Turn,
    ) {
        let Some(layer) = Pixmap::new(self.size.width(), self.size.height()) else {
            return;
        };
        self.canvas.push(layer);
        let shifted = matrix
            .pre_translate(shadow.x, shadow.y)
            .pre_concat(turn.matrix);
        let tint = solid(shadow.color.into());
        self.html_text(
            request,
            Some(decorated),
            baseline,
            shifted,
            tint.clone(),
            (Some(tint), turn.upright),
        );
        let Some(mut layer) = self.canvas.pop() else {
            return;
        };
        gaussian(&mut layer, shadow.blur / 2.0 * self.scale);
        let outer = clip(&self.groups);
        if let Some(below) = self.canvas.last_mut() {
            below.draw_pixmap(
                0,
                0,
                layer.as_ref(),
                &PixmapPaint::default(),
                Transform::identity(),
                outer,
            );
        }
    }

    fn decoration_line(
        &mut self,
        request: &TextRequest,
        line: &Line,
        baseline: f32,
        matrix: Transform,
        paint: Paint,
    ) {
        let [x, y, width, height] = line.rect;
        let mut builder = PathBuilder::new();
        let mut stroke = None;
        match line.kind {
            decoration::STROKE => {
                builder.move_to(x, y);
                builder.line_to(width, y);
                stroke = Some(Stroke {
                    width: height,
                    line_cap: if line.round {
                        tiny_skia::LineCap::Round
                    } else {
                        tiny_skia::LineCap::Butt
                    },
                    dash: (line.dash[0] + line.dash[1] > 0.0)
                        .then(|| tiny_skia::StrokeDash::new(line.dash.to_vec(), 0.0))
                        .flatten(),
                    ..Stroke::default()
                });
            }
            decoration::WAVE => {
                let [wavelength, distance] = line.dash;
                let mut at = x + line.phase;
                builder.move_to(at, line.center);
                while at < x + width + wavelength {
                    builder.cubic_to(
                        at + wavelength * 0.5,
                        line.center + distance,
                        at + wavelength * 0.5,
                        line.center - distance,
                        at + wavelength,
                        line.center,
                    );
                    at += wavelength;
                }
                stroke = Some(Stroke {
                    width: line.thickness,
                    ..Stroke::default()
                });
            }
            _ => {
                if let Some(rect) = Rect::from_xywh(x, y, width, height) {
                    builder.push_rect(rect);
                }
            }
        }
        let Some(path) = builder.finish() else {
            return;
        };
        let mut shapes = rect([x, line.rect[1], width, line.rect[3]], matrix);
        if line.kind == decoration::STROKE {
            shapes = rect(
                [
                    x - height,
                    y - height,
                    width - x + 2.0 * height,
                    2.0 * height,
                ],
                matrix,
            );
        }
        let mut clip = if line.kind == decoration::WAVE {
            self.mask(&shapes)
        } else {
            None
        };
        if line.skip != 0 {
            let intercepts = self.intercepts(request, line.band, baseline, matrix);
            let mut mask = clip.take().or_else(|| {
                let mut full = Mask::new(self.size.width(), self.size.height())?;
                full.data_mut().fill(255);
                Some(self.within(full))
            });
            if let Some(mask) = &mut mask {
                for [start, end] in intercepts {
                    let corner = |px: f32, py: f32| {
                        let mut point = Point::from_xy(px, py);
                        matrix.map_point(&mut point);
                        point
                    };
                    let top_left = corner(start - line.dilation, line.band[0] - 1.0);
                    let bottom_right = corner(end + line.dilation, line.band[1] + 1.0);
                    erase(mask, top_left, bottom_right);
                }
            }
            clip = mask;
        }
        self.push(1.0, clip);
        match stroke {
            Some(stroke) => self.stroke(&path, &paint, &stroke, matrix),
            None => self.fill(&path, &paint, FillRule::Winding, matrix),
        }
        self.pop();
    }

    fn intercepts(
        &self,
        request: &TextRequest,
        band: [f32; 2],
        baseline: f32,
        matrix: Transform,
    ) -> Vec<[f32; 2]> {
        let run = glyphs::source().run(request);
        let Some(path) = run.path else {
            return Vec::new();
        };
        let scale = self.scale;
        let bounds = path.bounds();
        let left = bounds.left().floor();
        let columns = ((bounds.right() - left) * scale).ceil().max(1.0) as u32;
        let height = band[1] - band[0];
        if height <= 0.0 {
            return Vec::new();
        }
        let rows = (height * scale).ceil().max(1.0);
        let Some(mut ink) = Mask::new(columns, rows as u32) else {
            return Vec::new();
        };
        let _ = matrix;
        let place =
            Transform::from_scale(scale, rows / height).pre_translate(-left, -(band[0] - baseline));
        let rows = rows as u32;
        ink.fill_path(&path, FillRule::Winding, true, place);
        let mut out: Vec<[f32; 2]> = Vec::new();
        let mut open: Option<u32> = None;
        for column in 0..=columns {
            let inked = column < columns
                && (0..rows).any(|row| ink.data()[(row * columns + column) as usize] > 0);
            match (inked, open) {
                (true, None) => open = Some(column),
                (false, Some(start)) => {
                    out.push([left + start as f32 / scale, left + column as f32 / scale]);
                    open = None;
                }
                _ => {}
            }
        }
        out
    }

    fn glyphs(
        &mut self,
        request: &TextRequest,
        mut transform: Transform,
        fill: Option<Paint>,
        stroke: Option<(Paint, f32)>,
    ) {
        let run = glyphs::source().run(request);
        let Some(glyphs) = run.path else {
            return;
        };
        if transform.kx == 0.0 && transform.ky == 0.0 {
            transform.ty = transform.ty.round();
        }
        if let Some(fill) = fill {
            self.fill(&glyphs, &fill, FillRule::Winding, transform);
        }
        let width = stroke.as_ref().map_or(0.0, |(_, width)| *width);
        if let Some((paint, width)) = stroke {
            let stroke = Stroke {
                width,
                ..Stroke::default()
            };
            self.stroke(&glyphs, &paint, &stroke, transform);
        }
        let scale = (transform.sx * transform.sy - transform.kx * transform.ky)
            .abs()
            .sqrt();
        let band = Stroke {
            width: width + 2.0 * GLYPH_EDGE / scale.max(f32::EPSILON),
            ..Stroke::default()
        };
        if let Some(edges) = glyphs.stroke(&band, scale) {
            self.glyph_edges
                .fill_path(&edges, FillRule::Winding, false, transform);
        }
    }

    fn fill(&mut self, path: &Path, paint: &Paint, rule: FillRule, transform: Transform) {
        let clip = clip(&self.groups);
        if let Some(target) = self.canvas.last_mut() {
            target.fill_path(path, paint, rule, transform, clip);
        }
    }

    fn stroke(&mut self, path: &Path, paint: &Paint, stroke: &Stroke, transform: Transform) {
        let clip = clip(&self.groups);
        if let Some(target) = self.canvas.last_mut() {
            target.stroke_path(path, paint, stroke, transform, clip);
        }
    }

    fn overflow_mask(&self, node: &SnNode, matrix: Transform) -> Option<Mask> {
        let [top, right, bottom, left] = node.clip_inset;
        let area = [
            left,
            top,
            node.width - left - right,
            node.height - top - bottom,
        ];
        let area = snapped(area, matrix, self.scale, self.root);
        let path = if contour::is_round(node.corner_shape) {
            rounded(area, node.clip_radii)
        } else {
            let outer = snapped(
                [0.0, 0.0, node.width, node.height],
                matrix,
                self.scale,
                self.root,
            );
            contoured(
                outer,
                node.border_radius,
                node.corner_shape,
                node.clip_inset,
            )
        };
        let shapes: Vec<_> = path
            .map(|path| (path, FillRule::Winding, matrix))
            .into_iter()
            .collect();
        self.mask(&shapes)
    }

    fn mask(&self, shapes: &[(Path, FillRule, Transform)]) -> Option<Mask> {
        self.mask_with(shapes, true)
    }

    fn mask_with(&self, shapes: &[(Path, FillRule, Transform)], smooth: bool) -> Option<Mask> {
        let mut union = Mask::new(self.size.width(), self.size.height())?;
        for (path, rule, transform) in shapes {
            union.fill_path(path, *rule, smooth, *transform);
        }
        Some(self.within(union))
    }

    fn alpha(&self, image: &vector::MaskImage, matrix: Transform) -> Option<Mask> {
        let mut pixels = Vec::with_capacity(image.alpha.len() * 4);
        for &value in &image.alpha {
            pixels.extend([0, 0, 0, value]);
        }
        let source = Pixmap::from_vec(pixels, IntSize::from_wh(image.width, image.height)?)?;
        let mut target = Pixmap::new(self.size.width(), self.size.height())?;
        let [x, y, width, height] = image.rect;
        target.draw_pixmap(
            0,
            0,
            source.as_ref(),
            &PixmapPaint {
                quality: FilterQuality::Bilinear,
                ..PixmapPaint::default()
            },
            matrix
                .pre_translate(x, y)
                .pre_scale(width / image.width as f32, height / image.height as f32),
            None,
        );
        Some(self.within(Mask::from_pixmap(target.as_ref(), MaskType::Alpha)))
    }

    fn within(&self, mut mask: Mask) -> Mask {
        if let Some(outer) = clip(&self.groups) {
            for (value, other) in mask.data_mut().iter_mut().zip(outer.data()) {
                *value = ((u16::from(*value) * u16::from(*other) + 127) / 255) as u8;
            }
        }
        mask
    }

    fn push(&mut self, opacity: f32, clip: Option<Mask>) {
        let layered = opacity < 1.0;
        if layered && let Some(layer) = Pixmap::new(self.size.width(), self.size.height()) {
            self.canvas.push(layer);
        }
        self.groups.push(Group {
            opacity: layered.then_some(opacity),
            clip,
            filter: None,
        });
    }

    fn pop(&mut self) {
        let Some(Group {
            opacity: Some(opacity),
            filter,
            ..
        }) = self.groups.pop()
        else {
            return;
        };
        if self.canvas.len() < 2 {
            return;
        }
        let Some(mut layer) = self.canvas.pop() else {
            return;
        };
        let mut outer = None;
        if let Some((id, count, matrix)) = filter
            && let Some(inverse) = matrix.invert()
        {
            let (width, height) = (layer.width(), layer.height());
            let corner = |x: f32, y: f32| {
                let mut point = Point::from_xy(x, y);
                inverse.map_point(&mut point);
                point
            };
            let (start, end) = (corner(0.0, 0.0), corner(width as f32, height as f32));
            let rect = [start.x, start.y, end.x - start.x, end.y - start.y];
            for index in 0..count {
                self.core
                    .svg_filter(id, index, rect, width, height, layer.data_mut());
            }
            outer = clip(&self.groups);
        }
        if let Some(below) = self.canvas.last_mut() {
            below.draw_pixmap(
                0,
                0,
                layer.as_ref(),
                &PixmapPaint {
                    opacity,
                    ..PixmapPaint::default()
                },
                Transform::identity(),
                outer,
            );
        }
    }
}

fn is_punctuation(ch: char) -> bool {
    ch.is_ascii_punctuation()
        || matches!(ch, '\u{2000}'..='\u{206F}' | '\u{3000}'..='\u{303F}' | '\u{FF01}'..='\u{FF0F}')
}

fn erase(mask: &mut Mask, top_left: Point, bottom_right: Point) {
    let (width, height) = (mask.width() as i32, mask.height() as i32);
    let x0 = (top_left.x.floor() as i32).clamp(0, width);
    let x1 = (bottom_right.x.ceil() as i32).clamp(0, width);
    let y0 = (top_left.y.floor() as i32).clamp(0, height);
    let y1 = (bottom_right.y.ceil() as i32).clamp(0, height);
    let data = mask.data_mut();
    for row in y0..y1 {
        for column in x0..x1 {
            data[(row * width + column) as usize] = 0;
        }
    }
}

fn gaussian(pixmap: &mut Pixmap, sigma: f32) {
    if sigma <= 0.0 {
        return;
    }
    let radius = (3.0 * sigma).ceil() as i32;
    let weights: Vec<f32> = (-radius..=radius)
        .map(|offset| (-(offset * offset) as f32 / (2.0 * sigma * sigma)).exp())
        .collect();
    let total: f32 = weights.iter().sum();
    let weights: Vec<f32> = weights.iter().map(|weight| weight / total).collect();
    let (width, height) = (pixmap.width() as i32, pixmap.height() as i32);
    let (mut left, mut top, mut right, mut bottom) = (width, height, -1, -1);
    for (index, pixel) in pixmap.data().as_chunks::<4>().0.iter().enumerate() {
        if pixel[3] != 0 {
            let (x, y) = (index as i32 % width, index as i32 / width);
            left = left.min(x);
            right = right.max(x);
            top = top.min(y);
            bottom = bottom.max(y);
        }
    }
    if right < left {
        return;
    }
    let (left, right) = ((left - radius).max(0), (right + radius).min(width - 1));
    let (top, bottom) = ((top - radius).max(0), (bottom + radius).min(height - 1));
    let at = |x: i32, y: i32, channel: i32| ((y * width + x) * 4 + channel) as usize;
    let source: Vec<f32> = pixmap.data().iter().map(|&byte| f32::from(byte)).collect();
    let mut across = vec![0.0f32; source.len()];
    for y in top..=bottom {
        for x in left..=right {
            for channel in 0..4 {
                let mut sum = 0.0;
                for (index, weight) in weights.iter().enumerate() {
                    let sx = x + index as i32 - radius;
                    if (0..width).contains(&sx) {
                        sum += weight * source[at(sx, y, channel)];
                    }
                }
                across[at(x, y, channel)] = sum;
            }
        }
    }
    let data = pixmap.data_mut();
    for y in top..=bottom {
        for x in left..=right {
            for channel in 0..4 {
                let mut sum = 0.0;
                for (index, weight) in weights.iter().enumerate() {
                    let sy = y + index as i32 - radius;
                    if (top..=bottom).contains(&sy) {
                        sum += weight * across[at(x, sy, channel)];
                    }
                }
                data[at(x, y, channel)] = sum.round().clamp(0.0, 255.0) as u8;
            }
        }
    }
}

unsafe fn slice<'a, T>(start: *const T, count: usize) -> &'a [T] {
    if start.is_null() || count == 0 {
        return &[];
    }
    unsafe { std::slice::from_raw_parts(start, count) }
}

fn affine(values: [f32; 6]) -> Transform {
    let [a, b, c, d, e, f] = values;
    Transform::from_row(a, b, c, d, e, f)
}

fn rule(rule: u8) -> FillRule {
    if rule & 1 == 1 {
        FillRule::EvenOdd
    } else {
        FillRule::Winding
    }
}

fn snapped(
    [x, y, width, height]: [f32; 4],
    matrix: Transform,
    scale: f32,
    root: [f32; 2],
) -> [f32; 4] {
    let k = matrix.sx / scale;
    if matrix.kx != 0.0 || matrix.ky != 0.0 || k <= 0.0 || (matrix.sy / scale - k).abs() > 1e-4 {
        return [x, y, width, height];
    }
    let [bx, by] = if (k - 1.0).abs() > 1e-4 {
        root
    } else {
        [0.0, 0.0]
    };
    let edge = |value: f32, scale: f32, offset: f32, base: f32| {
        let device = ((value * scale + offset) * 64.0).round() / 64.0;
        (k * ((device - base) / k + 0.5).floor() + base - offset) / scale
    };
    let left = edge(x, matrix.sx, matrix.tx, bx);
    let top = edge(y, matrix.sy, matrix.ty, by);
    [
        left,
        top,
        edge(x + width, matrix.sx, matrix.tx, bx) - left,
        edge(y + height, matrix.sy, matrix.ty, by) - top,
    ]
}

fn content_box(node: &SnNode) -> [f32; 4] {
    let [top, right, bottom, left] =
        std::array::from_fn(|side| node.border_width[side] + node.padding[side]);
    [
        left,
        top,
        node.width - left - right,
        node.height - top - bottom,
    ]
}

fn rect([x, y, width, height]: [f32; 4], matrix: Transform) -> Vec<(Path, FillRule, Transform)> {
    Rect::from_xywh(x, y, width, height)
        .map(|rect| (PathBuilder::from_rect(rect), FillRule::Winding, matrix))
        .into_iter()
        .collect()
}

#[derive(Clone, Copy)]
struct Turn {
    matrix: Transform,
    upright: u8,
}

fn font_spec(font: &SnFont) -> FontSpec {
    FontSpec {
        family: String::from_utf8_lossy(unsafe { slice(font.family.ptr, font.family.len) })
            .into_owned(),
        size: crate::variant::adjusted_size(
            font.size,
            &String::from_utf8_lossy(unsafe { slice(font.features.ptr, font.features.len) }),
            &crate::variant::AHEM_ASPECTS,
        ),
        weight: font.weight,
        italic: font.italic,
        ..caps_spec(unsafe { slice(font.features.ptr, font.features.len) })
    }
}

fn caps_spec(features: &[u8]) -> FontSpec {
    let features = String::from_utf8_lossy(features);
    let synthesis = features
        .split(',')
        .find_map(|part| part.strip_prefix('~')?.parse().ok())
        .unwrap_or(0);
    let directive = features
        .split(',')
        .find_map(|part| part.strip_prefix('^').map(str::to_owned));
    let caps = directive
        .as_deref()
        .map_or(0, |text| text.trim_end_matches('!').parse().unwrap_or(0));
    FontSpec {
        caps,
        caps_synthesis: !directive.is_some_and(|text| text.ends_with('!')),
        synthesis,
        ..FontSpec::default()
    }
}

fn inset(
    [x, y, width, height]: [f32; 4],
    r: [f32; 8],
    [top, right, bottom, left]: [f32; 4],
) -> ([f32; 4], [f32; 8]) {
    (
        [
            x + left,
            y + top,
            (width - left - right).max(0.0),
            (height - top - bottom).max(0.0),
        ],
        [
            r[0] - left,
            r[1] - top,
            r[2] - right,
            r[3] - top,
            r[4] - right,
            r[5] - bottom,
            r[6] - left,
            r[7] - bottom,
        ]
        .map(|radius| radius.max(0.0)),
    )
}

fn contoured(rect: [f32; 4], radii: [f32; 8], shapes: [f32; 4], insets: [f32; 4]) -> Option<Path> {
    let mut builder = PathBuilder::new();
    for segment in contour::path(rect, radii, shapes, insets) {
        match segment {
            contour::Segment::Move([x, y]) => builder.move_to(x, y),
            contour::Segment::Line([x, y]) => builder.line_to(x, y),
            contour::Segment::Cubic([x1, y1], [x2, y2], [x, y]) => {
                builder.cubic_to(x1, y1, x2, y2, x, y);
            }
            contour::Segment::Close => builder.close(),
        }
    }
    builder.finish()
}

pub(crate) fn rounded([x, y, width, height]: [f32; 4], radii: [f32; 8]) -> Option<Path> {
    if radii.iter().all(|&radius| radius <= 0.0) {
        return Rect::from_xywh(x, y, width, height).map(PathBuilder::from_rect);
    }
    let k = 1.0 - 0.552_284_8;
    let [tlx, tly, trx, try_, brx, bry, blx, bly] = radii;
    let (right, bottom) = (x + width, y + height);
    let mut builder = PathBuilder::new();
    builder.move_to(x + tlx, y);
    builder.line_to(right - trx, y);
    builder.cubic_to(right - trx * k, y, right, y + try_ * k, right, y + try_);
    builder.line_to(right, bottom - bry);
    builder.cubic_to(
        right,
        bottom - bry * k,
        right - brx * k,
        bottom,
        right - brx,
        bottom,
    );
    builder.line_to(x + blx, bottom);
    builder.cubic_to(x + blx * k, bottom, x, bottom - bly * k, x, bottom - bly);
    builder.line_to(x, y + tly);
    builder.cubic_to(x, y + tly * k, x + tlx * k, y, x + tlx, y);
    builder.close();
    builder.finish()
}

fn path(shape: &SnSvgPath) -> Option<Path> {
    let verbs = unsafe { slice(shape.verbs, shape.verb_count) };
    let points = unsafe { slice(shape.points, shape.point_count * 2) };
    let (pairs, _) = points.as_chunks::<2>();
    let mut points = pairs.iter().map(|&[x, y]| (x, y));
    let mut next = || points.next().unwrap_or((0.0, 0.0));
    let mut builder = PathBuilder::new();
    for &verb in verbs {
        match verb {
            vector::MOVE => {
                let (x, y) = next();
                builder.move_to(x, y);
            }
            vector::LINE => {
                let (x, y) = next();
                builder.line_to(x, y);
            }
            vector::QUAD => {
                let (x1, y1) = next();
                let (x, y) = next();
                builder.quad_to(x1, y1, x, y);
            }
            vector::CUBIC => {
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

fn color(color: SnColor) -> Color {
    let unit = |value: f32| value.clamp(0.0, 1.0);
    Color::from_rgba(unit(color.r), unit(color.g), unit(color.b), unit(color.a))
        .unwrap_or(Color::TRANSPARENT)
}

fn solid(value: SnColor) -> Paint<'static> {
    Paint {
        shader: Shader::SolidColor(color(value)),
        anti_alias: true,
        ..Paint::default()
    }
}

fn tile(paint: &SnSvgPaint) -> Option<Pixmap> {
    if paint.kind != SN_SVG_PAINT_PATTERN {
        return None;
    }
    let (width, height) = (paint.pixel_width, paint.pixel_height);
    let pixels = unsafe { slice(paint.pixels, width as usize * height as usize * 4) };
    Pixmap::from_vec(pixels.to_vec(), IntSize::from_wh(width, height)?)
}

fn shader<'a>(
    paint: &SnSvgPaint,
    origin: Transform,
    tile: Option<&'a Pixmap>,
) -> Option<Shader<'a>> {
    let stops = || {
        unsafe { slice(paint.stops, paint.stop_count) }
            .iter()
            .map(|stop| GradientStop::new(stop.offset, color(stop.color)))
            .collect::<Vec<_>>()
    };
    let spread = match paint.spread {
        1 => SpreadMode::Reflect,
        2 => SpreadMode::Repeat,
        _ => SpreadMode::Pad,
    };
    let point = |[x, y]: [f32; 2]| Point::from_xy(x, y);
    match paint.kind {
        SN_SVG_PAINT_COLOR => Some(Shader::SolidColor(color(paint.color))),
        SN_SVG_PAINT_LINEAR => LinearGradient::new(
            point(paint.start),
            point(paint.end),
            stops(),
            spread,
            origin.pre_concat(affine(paint.transform)),
        ),
        SN_SVG_PAINT_RADIAL => RadialGradient::new(
            point(paint.start),
            paint.start_radius,
            point(paint.end),
            paint.radius,
            stops(),
            spread,
            origin.pre_concat(affine(paint.transform)),
        ),
        SN_SVG_PAINT_PATTERN => Some(Pattern::new(
            tile?.as_ref(),
            SpreadMode::Repeat,
            FilterQuality::Bilinear,
            1.0,
            origin.pre_concat(affine(paint.transform)),
        )),
        _ => None,
    }
}
