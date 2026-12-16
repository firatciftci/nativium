use kurbo::{Cap, Join, Stroke, StrokeOpts};

use crate::svg_path;

use crate::Core;
use crate::paint::{self, Affine};
use crate::tree::NodeId;
use crate::vector::concat;

pub const TRANSFORM: u32 = 0;
pub const LENGTH: u32 = 2;
pub const POINT: u32 = 3;
pub const FILL: u32 = 4;
pub const STROKE: u32 = 5;
pub const BOUNDS: u32 = 6;
pub const VIEWPORT: u32 = 7;
pub const INSTANCE: u32 = 8;
pub const SCREEN: u32 = 9;

impl Core {
    pub fn svg_query(&mut self, id: NodeId, op: u32, text: &str, args: &[f32]) -> Option<Vec<f32>> {
        match op {
            TRANSFORM => {
                self.update();
                let (transform, offset) = self.svg_transform(id, text.parse().ok())?;
                let mut out = transform.to_vec();
                out.extend(offset);
                Some(out)
            }
            VIEWPORT => {
                self.update();
                let root = self.tree.svg_root(id)?;
                let drawing = self.drawings.get(&root)?;
                let element = self.tree.element(id)?;
                let size = if id == root {
                    drawing.size
                } else {
                    crate::vector::viewport_size(element, *drawing.markup.viewports.get(&id)?)
                };
                let size = match element.attr("viewBox").and_then(crate::svg::view_box) {
                    Some([_, _, width, height]) => [width, height],
                    None => size,
                };
                Some(size.to_vec())
            }
            INSTANCE => {
                self.update();
                let root = self.tree.svg_root(id)?;
                let drawing = self.drawings.get(&root)?;
                let outer = text
                    .parse()
                    .ok()
                    .and_then(|user: NodeId| drawing.markup.viewports.get(&user).copied())
                    .unwrap_or(drawing.size);
                let element = self.tree.element(id)?;
                let own = crate::vector::viewport_size(element, outer);
                let size = [0, 1].map(|axis| {
                    args.get(axis)
                        .copied()
                        .filter(|&value| value >= 0.0)
                        .unwrap_or(own[axis])
                });
                let (x, y) = if element.tag == "svg" {
                    self.style(id).map_or((0.0, 0.0), |style| {
                        (style.svg.x.resolve(outer[0]), style.svg.y.resolve(outer[1]))
                    })
                } else {
                    (0.0, 0.0)
                };
                Some(
                    concat(
                        &[1.0, 0.0, 0.0, 1.0, x, y],
                        &view_box_transform(element, size),
                    )
                    .to_vec(),
                )
            }
            SCREEN => {
                self.update();
                let root = self.tree.svg_root(id)?;
                let index = *self.render_index.get(&root)?;
                Some(paint::affine_part(&self.matrix(index, true)?).to_vec())
            }
            FILL | STROKE => {
                self.update();
                let root = self.tree.svg_root(id)?;
                let viewport = self
                    .drawings
                    .get(&root)?
                    .markup
                    .viewports
                    .get(&id)
                    .copied()
                    .unwrap_or([0.0, 0.0]);
                let svg = &self.style(id)?.svg;
                let (mut x, mut y) = (
                    args.first().copied().unwrap_or(0.0),
                    args.get(1).copied().unwrap_or(0.0),
                );
                let mut verbs = svg_path::build_drawn(text);
                let inside = if op == FILL {
                    svg_path::contains(&verbs, x, y, svg.fill_rule != 0)
                } else {
                    if svg.non_scaling_stroke
                        && let Some((transform, _)) = self.svg_transform(id, None)
                    {
                        let [a, b, c, d, e, f] = transform;
                        (x, y) = (a * x + c * y + e, b * x + d * y + f);
                        verbs = svg_path::transformed(&verbs, transform);
                    }
                    let path = svg_path::bezier(&verbs);
                    let diagonal =
                        ((viewport[0] * viewport[0] + viewport[1] * viewport[1]) / 2.0).sqrt();
                    let width = f64::from(svg.stroke_width.resolve(diagonal));
                    if width <= 0.0 || verbs.is_empty() {
                        false
                    } else {
                        let caps =
                            [Cap::Butt, Cap::Round, Cap::Square][usize::from(svg.linecap).min(2)];
                        let join = [Join::Miter, Join::Round, Join::Bevel]
                            [usize::from(svg.linejoin).min(2)];
                        let dashes: Vec<f64> = svg
                            .dasharray
                            .iter()
                            .map(|dash| f64::from(dash.resolve(diagonal)))
                            .collect();
                        let mut style = Stroke::new(width)
                            .with_caps(caps)
                            .with_join(join)
                            .with_miter_limit(f64::from(svg.miterlimit));
                        if dashes.iter().any(|&dash| dash > 0.0)
                            && dashes.iter().all(|&dash| dash >= 0.0)
                        {
                            let dashes = if dashes.len() % 2 == 1 {
                                [dashes.clone(), dashes].concat()
                            } else {
                                dashes
                            };
                            style = style
                                .with_dashes(f64::from(svg.dashoffset.resolve(diagonal)), dashes);
                        }
                        let outline = kurbo::stroke(path, &style, &StrokeOpts::default(), 0.01);
                        svg_path::contains(&svg_path::from_bezier(&outline), x, y, false)
                    }
                };
                Some(vec![if inside { 1.0 } else { 0.0 }])
            }
            _ => path_query(op, text, args),
        }
    }

    fn svg_transform(&self, id: NodeId, from: Option<NodeId>) -> Option<(Affine, [f32; 2])> {
        let root = self.tree.svg_root(id)?;
        let drawing = self.drawings.get(&root)?;
        let from = from.unwrap_or(root);
        let mut chain = Vec::new();
        let mut current = Some(id);
        while let Some(node) = current {
            chain.push(node);
            if node == from {
                break;
            }
            if node == root {
                return None;
            }
            current = self.tree.node(node).parent;
        }
        let mut transform = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
        for &node in chain.iter().rev() {
            let Some(element) = self.tree.element(node) else {
                continue;
            };
            if node == root {
                transform = concat(&transform, &view_box_transform(element, drawing.size));
                continue;
            }
            let outer = drawing
                .markup
                .viewports
                .get(&node)
                .copied()
                .unwrap_or(drawing.size);
            if let Some(style) = self.style(node)
                && style.paint.has_transform()
            {
                let [x, y, width, height] = drawing
                    .markup
                    .boxes
                    .get(&node)
                    .copied()
                    .unwrap_or([0.0, 0.0, outer[0], outer[1]]);
                let (x, y) = (f64::from(x), f64::from(y));
                let matrix = paint::multiply(
                    &paint::multiply(
                        &paint::translation(x, y, 0.0),
                        &paint::full_matrix(&style.paint, [width, height], None),
                    ),
                    &paint::translation(-x, -y, 0.0),
                );
                transform = concat(&transform, &paint::affine(&matrix));
            }
            if element.tag == "svg" {
                let (x, y) = self.style(node).map_or((0.0, 0.0), |style| {
                    (style.svg.x.resolve(outer[0]), style.svg.y.resolve(outer[1]))
                });
                transform = concat(&transform, &[1.0, 0.0, 0.0, 1.0, x, y]);
                let size = crate::vector::viewport_size(element, outer);
                transform = concat(&transform, &view_box_transform(element, size));
            }
        }
        Some((transform, drawing.offset))
    }
}

fn view_box_transform(element: &crate::tree::Element, size: [f32; 2]) -> Affine {
    let Some([x, y, width, height]) = element.attr("viewBox").and_then(crate::svg::view_box) else {
        return [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    };
    let aspect = element
        .attr("preserveAspectRatio")
        .and_then(|value| value.parse::<svgtypes::AspectRatio>().ok())
        .unwrap_or_default();
    let (sx, sy) = (size[0] / width, size[1] / height);
    let (fx, fy) = match aspect.align {
        svgtypes::Align::None => return [sx, 0.0, 0.0, sy, -x * sx, -y * sy],
        svgtypes::Align::XMinYMin => (0.0, 0.0),
        svgtypes::Align::XMidYMin => (0.5, 0.0),
        svgtypes::Align::XMaxYMin => (1.0, 0.0),
        svgtypes::Align::XMinYMid => (0.0, 0.5),
        svgtypes::Align::XMidYMid => (0.5, 0.5),
        svgtypes::Align::XMaxYMid => (1.0, 0.5),
        svgtypes::Align::XMinYMax => (0.0, 1.0),
        svgtypes::Align::XMidYMax => (0.5, 1.0),
        svgtypes::Align::XMaxYMax => (1.0, 1.0),
    };
    let scale = if aspect.slice { sx.max(sy) } else { sx.min(sy) };
    [
        scale,
        0.0,
        0.0,
        scale,
        -x * scale + (size[0] - width * scale) * fx,
        -y * scale + (size[1] - height * scale) * fy,
    ]
}

fn path_query(op: u32, text: &str, args: &[f32]) -> Option<Vec<f32>> {
    let verbs = svg_path::build(text);
    let is_shape = text.starts_with('#');
    match op {
        LENGTH if is_shape => Some(vec![
            svg_path::contours(&verbs)
                .iter()
                .map(|contour| contour.length)
                .sum(),
        ]),
        LENGTH => Some(vec![svg_path::traverse(&verbs, None).0]),
        POINT if verbs.is_empty() => None,
        POINT if is_shape => {
            svg_path::point_at(&verbs, args.first().copied().unwrap_or(0.0)).map(Vec::from)
        }
        POINT => {
            let (total, _) = svg_path::traverse(&verbs, None);
            let desired = args.first().copied().unwrap_or(0.0).clamp(0.0, total);
            Some(svg_path::traverse(&verbs, Some(desired)).1.to_vec())
        }
        BOUNDS => {
            let verbs = svg_path::build_drawn(text);
            let mut out = svg_path::tight_bounds(&verbs).to_vec();
            out.push(if verbs.is_empty() { 1.0 } else { 0.0 });
            Some(out)
        }
        _ => None,
    }
}
