use resvg::tiny_skia::{FilterQuality, Paint, Pattern, Pixmap, Rect, SpreadMode, Transform};

use std::rc::Rc;

use crate::mask::Picture;
use crate::paint::Image;
use crate::shape::{Radius, Shape};
use crate::style::{ComputedStyle, ShapeOutside};
use crate::values::Len;

type Point = [f32; 2];

enum Geometry {
    Rounded([f32; 4], [[f32; 2]; 4]),
    Ellipse([f32; 4]),
    Polygon(Vec<Vec<Point>>),
    Rows(Raster),
}

pub(super) struct Outline {
    geometry: Geometry,
    margin: f32,
    clip: [f32; 4],
}

pub(super) struct Raster {
    pub origin: Point,
    pub scale: f32,
    pub rows: Rc<Vec<Option<[i32; 2]>>>,
}

pub(super) struct Boxes {
    pub margin: [f32; 4],
    pub border: [f32; 4],
    pub padding: [f32; 4],
    pub content: [f32; 4],
}

fn fitted(rect: [f32; 4], radii: [[f32; 2]; 4]) -> [[f32; 2]; 4] {
    let fit = |a: f32, b: f32, room: f32| if a + b > room { room / (a + b) } else { 1.0 };
    let scale = fit(radii[0][0], radii[1][0], rect[2])
        .min(fit(radii[3][0], radii[2][0], rect[2]))
        .min(fit(radii[0][1], radii[3][1], rect[3]))
        .min(fit(radii[1][1], radii[2][1], rect[3]));
    radii.map(|corner| corner.map(|r| r * scale))
}

fn resolve(len: Len, basis: f32) -> f32 {
    len.resolve(basis)
}

impl Outline {
    pub(super) fn of(style: &ComputedStyle, boxes: &Boxes, rows: Option<Raster>) -> Option<Self> {
        let shape = style.shape_outside.as_deref()?;
        let border = boxes.border;
        let radii: [[f32; 2]; 4] = std::array::from_fn(|corner| {
            let [rx, ry] = style.border_radius[corner];
            [resolve(rx, border[2]), resolve(ry, border[3])]
        });
        let radii = fitted(border, radii);
        let inner = |outer: [f32; 4]| {
            let [top, right, bottom, left] = [
                outer[1] - border[1],
                border[0] + border[2] - outer[0] - outer[2],
                border[1] + border[3] - outer[1] - outer[3],
                outer[0] - border[0],
            ];
            let grow = |corner: usize, [x, y]: [f32; 2]| {
                let (dx, dy) = match corner {
                    0 => (left, top),
                    1 => (right, top),
                    2 => (right, bottom),
                    _ => (left, bottom),
                };
                [(x - dx).max(0.0), (y - dy).max(0.0)]
            };
            std::array::from_fn(|corner| grow(corner, radii[corner]))
        };
        let reference = match shape.reference() {
            0 => (border, radii),
            1 => (boxes.padding, inner(boxes.padding)),
            2 => (boxes.content, inner(boxes.content)),
            _ => (boxes.margin, fitted(boxes.margin, radii)),
        };
        let geometry = match shape {
            ShapeOutside::Image(_) => Geometry::Rows(rows?),
            ShapeOutside::Shape(clip, _) => match &clip.shape {
                None => Geometry::Rounded(reference.0, reference.1),
                Some(shape) => basic(shape, reference.0)?,
            },
        };
        Some(Self {
            geometry,
            margin: resolve(style.shape_margin, boxes.margin[2].max(0.0)).max(0.0),
            clip: boxes.margin,
        })
    }

    pub(super) fn extent(&self, top: f32, bottom: f32) -> Option<[f32; 2]> {
        let clip = self.clip;
        if bottom <= clip[1] || top >= clip[1] + clip[3] {
            return None;
        }
        let m = self.margin;
        let found = match &self.geometry {
            Geometry::Rounded(rect, radii) => {
                let rect = [
                    rect[0] - m,
                    rect[1] - m,
                    rect[2] + 2.0 * m,
                    rect[3] + 2.0 * m,
                ];
                let radii = if m > 0.0 {
                    radii.map(|[x, y]| [x + m, y + m])
                } else {
                    *radii
                };
                rounded(rect, fitted(rect, radii), top, bottom)
            }
            Geometry::Ellipse([cx, cy, rx, ry]) => ellipse([*cx, *cy, rx + m, ry + m], top, bottom),
            Geometry::Polygon(rings) => polygon(rings, m, top, bottom),
            Geometry::Rows(rows) => raster(rows, m, top, bottom),
        }?;
        let low = found[0].max(clip[0]);
        let high = found[1].min(clip[0] + clip[2]);
        (low <= high).then_some([low, high])
    }
}

fn basic(shape: &Shape, [x, y, width, height]: [f32; 4]) -> Option<Geometry> {
    let center = |at: &Option<[Len; 2]>| {
        let half = Len {
            px: 0.0,
            pct: 50.0,
            expr: 0,
        };
        let [cx, cy] = at.unwrap_or([half; 2]);
        [cx.resolve(width), cy.resolve(height)]
    };
    Some(match shape {
        Shape::Inset { sides, radii } => {
            let left = sides[3].resolve(width);
            let top = sides[0].resolve(height);
            let right = width - sides[1].resolve(width);
            let bottom = height - sides[2].resolve(height);
            let rect = [
                x + left,
                y + top,
                (right - left).max(0.0),
                (bottom - top).max(0.0),
            ];
            let radii = radii.map(|[rx, ry]| [rx.resolve(width), ry.resolve(height)]);
            Geometry::Rounded(rect, fitted(rect, radii))
        }
        Shape::Circle { radius, at } => {
            let [cx, cy] = center(at);
            let r = match radius {
                Radius::Len(len) => len.resolve(width.hypot(height) / std::f32::consts::SQRT_2),
                Radius::Closest => cx
                    .abs()
                    .min((width - cx).abs())
                    .min(cy.abs())
                    .min((height - cy).abs()),
                Radius::Farthest => cx
                    .abs()
                    .max((width - cx).abs())
                    .max(cy.abs())
                    .max((height - cy).abs()),
            };
            Geometry::Ellipse([x + cx, y + cy, r, r])
        }
        Shape::Ellipse { radii, at } => {
            let [cx, cy] = center(at);
            let side = |radius: Radius, near: f32, far: f32, basis: f32| match radius {
                Radius::Len(len) => len.resolve(basis),
                Radius::Closest => near.abs().min(far.abs()),
                Radius::Farthest => near.abs().max(far.abs()),
            };
            Geometry::Ellipse([
                x + cx,
                y + cy,
                side(radii[0], cx, width - cx, width),
                side(radii[1], cy, height - cy, height),
            ])
        }
        Shape::Polygon { points, .. } => Geometry::Polygon(vec![
            points
                .iter()
                .map(|[px, py]| [x + px.resolve(width), y + py.resolve(height)])
                .collect(),
        ]),
        Shape::Path { data, .. } => {
            let path = kurbo::BezPath::from_svg(data).ok()?;
            let mut rings: Vec<Vec<Point>> = Vec::new();
            kurbo::flatten(&path, 0.01, |element| match element {
                kurbo::PathEl::MoveTo(point) => {
                    rings.push(vec![[x + point.x as f32, y + point.y as f32]])
                }
                kurbo::PathEl::LineTo(point) => {
                    if let Some(ring) = rings.last_mut() {
                        ring.push([x + point.x as f32, y + point.y as f32]);
                    }
                }
                _ => {}
            });
            Geometry::Polygon(rings)
        }
    })
}

fn rounded(rect: [f32; 4], radii: [[f32; 2]; 4], top: f32, bottom: f32) -> Option<[f32; 2]> {
    let [x, y, width, height] = rect;
    let (top, bottom) = (top.max(y), bottom.min(y + height));
    if top >= bottom {
        return None;
    }
    let arc = |[rx, ry]: [f32; 2], dy: f32| {
        if rx <= 0.0 || ry <= 0.0 {
            return 0.0;
        }
        let t = (dy / ry).clamp(0.0, 1.0);
        rx - rx * (1.0 - t * t).max(0.0).sqrt()
    };
    let side = |upper: [f32; 2], lower: [f32; 2]| {
        let flat = [y + upper[1], y + height - lower[1]];
        if bottom >= flat[0] && top <= flat[1] {
            0.0
        } else if bottom < flat[0] {
            arc(upper, flat[0] - bottom)
        } else {
            arc(lower, top - flat[1])
        }
    };
    let left = side(radii[0], radii[3]);
    let right = side(radii[1], radii[2]);
    Some([x + left, x + width - right])
}

fn ellipse([cx, cy, rx, ry]: [f32; 4], top: f32, bottom: f32) -> Option<[f32; 2]> {
    if rx <= 0.0 || ry <= 0.0 || bottom <= cy - ry || top >= cy + ry {
        return None;
    }
    let y = cy.clamp(top, bottom);
    let t = (y - cy) / ry;
    let dx = rx * (1.0 - t * t).max(0.0).sqrt();
    Some([cx - dx, cx + dx])
}

fn merge(found: &mut Option<[f32; 2]>, low: f32, high: f32) {
    *found = Some(match *found {
        Some([a, b]) => [a.min(low), b.max(high)],
        None => [low, high],
    });
}

fn clipped(a: Point, b: Point, top: f32, bottom: f32, found: &mut Option<[f32; 2]>) {
    let (low, high) = (a[1].min(b[1]), a[1].max(b[1]));
    if high < top || low > bottom {
        return;
    }
    if (b[1] - a[1]).abs() < f32::EPSILON {
        merge(found, a[0].min(b[0]), a[0].max(b[0]));
        return;
    }
    let at = |y: f32| a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]);
    let (x0, x1) = (at(low.max(top)), at(high.min(bottom)));
    merge(found, x0.min(x1), x0.max(x1));
}

fn polygon(rings: &[Vec<Point>], margin: f32, top: f32, bottom: f32) -> Option<[f32; 2]> {
    let mut found = None;
    for ring in rings {
        let count = ring.len();
        for index in 0..count {
            let (a, b) = (ring[index], ring[(index + 1) % count]);
            clipped(a, b, top, bottom, &mut found);
            if margin <= 0.0 {
                continue;
            }
            let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
            let length = dx.hypot(dy);
            if length > 0.0 {
                let normal = [-dy / length * margin, dx / length * margin];
                for sign in [1.0, -1.0] {
                    let shift = |p: Point| [p[0] + sign * normal[0], p[1] + sign * normal[1]];
                    clipped(shift(a), shift(b), top, bottom, &mut found);
                }
            }
            let distance = if a[1] < top {
                top - a[1]
            } else if a[1] > bottom {
                a[1] - bottom
            } else {
                0.0
            };
            if distance < margin {
                let reach = (margin * margin - distance * distance).sqrt();
                merge(&mut found, a[0] - reach, a[0] + reach);
            }
        }
    }
    found
}

fn raster(raster: &Raster, margin: f32, top: f32, bottom: f32) -> Option<[f32; 2]> {
    let Raster {
        origin,
        scale,
        rows,
    } = raster;
    let reach = (margin * scale).ceil() as i32;
    let count = rows.len() as i32;
    let unit = |y: f32| (((y - origin[1]) * scale * 64.0).round() / 64.0) as i32;
    let (first, last) = (unit(top), unit(bottom));
    if last < -reach || first >= count + reach {
        return None;
    }
    let (first, last) = (first.max(-reach), last.min(count + reach));
    let mut found: Option<[i32; 2]> = None;
    for y in first..last.max(first + 1) {
        for source in (y - reach).max(0)..(y + reach + 1).min(count) {
            let Some([low, high]) = rows[source as usize] else {
                continue;
            };
            let dy = (y - source) as f32;
            let spread = if reach == 0 {
                0
            } else {
                (reach as f32 * (1.0 - dy * dy / (reach * reach) as f32).max(0.0).sqrt()) as i32
            };
            let [low, high] = [low - spread, high + spread];
            found = Some(match found {
                Some([a, b]) => [a.min(low), b.max(high)],
                None => [low, high],
            });
        }
    }
    found.map(|[low, high]| {
        [
            origin[0] + low as f32 / scale,
            origin[0] + high as f32 / scale,
        ]
    })
}

pub(super) enum Source<'a> {
    Picture(&'a Picture),
    Image(&'a Image),
}

pub(super) fn rows(
    source: Source<'_>,
    exact: [f32; 2],
    threshold: f32,
    current: crate::values::Rgba,
) -> Option<Vec<Option<[i32; 2]>>> {
    let [width, height] = exact.map(|side| side.round().max(1.0) as u32);
    let mut pixmap = Pixmap::new(width, height)?;
    let size = [width as f32, height as f32];
    match source {
        Source::Picture(Picture::Raster(raster, _)) => {
            let natural = [raster.width() as f32, raster.height() as f32];
            let fit = Transform::from_scale(size[0] / natural[0], size[1] / natural[1]);
            let paint = Paint {
                shader: Pattern::new(
                    raster.as_ref(),
                    SpreadMode::Pad,
                    FilterQuality::Bilinear,
                    1.0,
                    fit,
                ),
                ..Paint::default()
            };
            pixmap.fill_rect(
                Rect::from_xywh(0.0, 0.0, size[0], size[1])?,
                &paint,
                Transform::identity(),
                None,
            );
        }
        Source::Picture(picture @ Picture::Vector(tree)) => {
            let natural = picture.natural();
            let fit =
                Transform::from_scale(size[0] / natural[0].max(1.0), size[1] / natural[1].max(1.0));
            resvg::render(tree, fit, &mut pixmap.as_mut());
        }
        Source::Image(Image::Gradient(gradient)) => {
            let placed = crate::paint::place_gradient(gradient, size, current);
            let paint = Paint {
                shader: crate::mask::shader(&placed, Transform::identity())?,
                ..Paint::default()
            };
            pixmap.fill_rect(
                Rect::from_xywh(0.0, 0.0, size[0], size[1])?,
                &paint,
                Transform::identity(),
                None,
            );
        }
        Source::Image(_) => return None,
    }
    let limit = (threshold * 255.0) as u8;
    let stride = pixmap.width() as usize;
    let data = pixmap.data();
    Some(
        (0..height as usize)
            .map(|row| {
                let alpha = |column: usize| data[(row * stride + column) * 4 + 3];
                let first = (0..width as usize).find(|&column| alpha(column) > limit)?;
                let last = (0..width as usize)
                    .rev()
                    .find(|&column| alpha(column) > limit)?;
                Some([first as i32, last as i32 + 1])
            })
            .collect(),
    )
}
