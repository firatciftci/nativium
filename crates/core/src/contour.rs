type Point = [f32; 2];

const STRAIGHT: f32 = 1000.0;
const NOTCH: f32 = 1.0 / STRAIGHT;
const ROUND: f32 = 2.0;
const ARC: f32 = 0.552_284_8;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Segment {
    Move(Point),
    Line(Point),
    Cubic(Point, Point, Point),
    Close,
}

pub fn is_round(shapes: [f32; 4]) -> bool {
    shapes.iter().all(|&shape| shape == 1.0)
}

pub fn exponent(shape: f32) -> f32 {
    shape.exp2()
}

fn add(a: Point, b: Point) -> Point {
    [a[0] + b[0], a[1] + b[1]]
}

fn sub(a: Point, b: Point) -> Point {
    [a[0] - b[0], a[1] - b[1]]
}

fn scale(a: Point, by: f32) -> Point {
    [a[0] * by, a[1] * by]
}

fn length(a: Point) -> f32 {
    a[0].hypot(a[1])
}

fn normalize(a: Point) -> Point {
    let size = length(a);
    if size == 0.0 { a } else { scale(a, 1.0 / size) }
}

fn dot(a: Point, b: Point) -> f32 {
    a[0] * b[0] + a[1] * b[1]
}

fn cross(a: Point, b: Point) -> f64 {
    f64::from(a[0]) * f64::from(b[1]) - f64::from(a[1]) * f64::from(b[0])
}

fn intersection(a0: Point, a1: Point, b0: Point, b1: Point) -> Option<Point> {
    let (a, b) = (sub(a1, a0), sub(b1, b0));
    let denominator = cross(a, b);
    if denominator.abs() < 1e-6 {
        return None;
    }
    let along = cross(sub(b0, a0), b) / denominator;
    Some([
        (f64::from(a0[0]) + f64::from(a[0]) * along) as f32,
        (f64::from(a0[1]) + f64::from(a[1]) * along) as f32,
    ])
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Corner {
    vertices: [Point; 4],
    curvature: f32,
}

impl Corner {
    fn of(rect: [f32; 4], rotation: usize, curvature: f32) -> Self {
        let [x, y, width, height] = rect;
        let mut vertices = [
            [x, y],
            [x + width, y],
            [x + width, y + height],
            [x, y + height],
        ];
        vertices.rotate_left(rotation);
        Self {
            vertices,
            curvature,
        }
    }

    fn clamped(vertices: [Point; 4], curvature: f32) -> Self {
        Self {
            vertices,
            curvature: curvature.clamp(NOTCH, STRAIGHT),
        }
    }

    fn start(&self) -> Point {
        self.vertices[0]
    }

    fn outer(&self) -> Point {
        self.vertices[1]
    }

    fn end(&self) -> Point {
        self.vertices[2]
    }

    fn center(&self) -> Point {
        self.vertices[3]
    }

    fn v1(&self) -> Point {
        sub(self.outer(), self.start())
    }

    fn v2(&self) -> Point {
        sub(self.end(), self.outer())
    }

    fn v3(&self) -> Point {
        sub(self.center(), self.end())
    }

    fn v4(&self) -> Point {
        sub(self.start(), self.center())
    }

    fn is_empty(&self) -> bool {
        length(self.v1()) == 0.0 || length(self.v2()) == 0.0
    }

    fn inverse(&self) -> Self {
        Self::clamped(
            [self.start(), self.center(), self.end(), self.outer()],
            1.0 / self.curvature,
        )
    }

    fn map(&self, [x, y]: Point) -> Point {
        add(add(self.center(), scale(self.v1(), x)), scale(self.v4(), y))
    }

    fn half_corner(&self) -> Point {
        let half = half_corner(self.curvature);
        self.map([half, half])
    }

    fn bounds(&self) -> [f32; 4] {
        let ([x0, y0], [x1, y1]) = (self.start(), self.end());
        [x0.min(x1), y0.min(y1), x0.max(x1), y0.max(y1)]
    }

    fn insets(&self, origin: &Corner, inset_start: f32, inset_end: f32) -> (f32, f32) {
        (
            if inset_start >= 0.0 && length(self.v2()) == 0.0 {
                inset_start
            } else {
                length(origin.v2()) - length(self.v2())
            },
            if inset_end >= 0.0 && length(self.v3()) == 0.0 {
                inset_end
            } else {
                length(origin.v3()) - length(self.v3())
            },
        )
    }

    fn aligned(&self, origin: &Corner, inset_start: f32, inset_end: f32) -> Self {
        if origin.is_empty() || self == origin {
            return *self;
        }
        let start_radius = length(origin.v2());
        let end_radius = length(origin.v3());
        let (start_inset, end_inset) = self.insets(origin, inset_start, inset_end);
        let parameter = origin.curvature.log2();
        let convex_half = 0.5f32.powf(1.0 / parameter.abs().exp2());
        let half = if parameter < 0.0 {
            1.0 - convex_half
        } else {
            convex_half
        };
        let control = (half / (std::f32::consts::SQRT_2 - 1.0) - 1.0 / std::f32::consts::SQRT_2)
            .clamp(0.0, 1.0);
        let difference = (end_inset - start_inset).clamp(-start_radius, end_radius);
        let (mut start_control, mut end_control) = (control, control);
        if difference != 0.0 {
            let delta = (start_radius * start_radius + end_radius * end_radius
                - difference * difference)
                .sqrt();
            let normal_x = end_radius * difference + start_radius * delta;
            let normal_y = -start_radius * difference + end_radius * delta;
            let bevel = start_radius * normal_y / (start_radius * normal_y + end_radius * normal_x);
            start_control = if parameter < 0.0 {
                bevel * (2.0 * control)
            } else {
                1.0 - (1.0 - bevel) * (2.0 * (1.0 - control))
            };
            end_control = 2.0 * control - start_control;
        }
        let unmapped_start = normalize([
            (1.0 - start_control) * start_radius,
            start_control * end_radius,
        ]);
        let unmapped_end =
            normalize([end_control * start_radius, (1.0 - end_control) * end_radius]);
        let v3 = normalize(origin.v3());
        let v2 = normalize(origin.v2());
        let start_normal = add(scale(v3, unmapped_start[0]), scale(v2, unmapped_start[1]));
        let end_normal = add(scale(v3, unmapped_end[0]), scale(v2, unmapped_end[1]));
        let original_outer = sub(
            sub(self.outer(), scale(v3, end_inset)),
            scale(v2, start_inset),
        );
        let mut start = add(
            add(original_outer, scale(v3, end_radius)),
            scale(start_normal, start_inset),
        );
        let mut end = add(
            add(original_outer, scale(v2, start_radius)),
            scale(end_normal, end_inset),
        );
        let start_tangent = [-start_normal[1], start_normal[0]];
        let end_tangent = [-end_normal[1], end_normal[0]];
        if parameter >= 0.0 && start_inset < 0.0 {
            start = intersection(
                start,
                sub(start, start_tangent),
                add(self.outer(), v3),
                self.outer(),
            )
            .unwrap_or(start);
        }
        if parameter >= 0.0 && end_inset < 0.0 {
            end = intersection(
                end,
                add(end, end_tangent),
                add(self.outer(), v2),
                self.outer(),
            )
            .unwrap_or(end);
        }
        let height = dot(sub(end, start), v2);
        let outer = sub(end, scale(v2, height));
        let center = add(start, scale(v2, height));
        if parameter <= -1.0 || parameter >= 0.0 {
            return Self::clamped([start, outer, end, center], origin.curvature);
        }
        let meeting = intersection(start, sub(start, start_tangent), end, add(end, end_tangent))
            .unwrap_or(start);
        Self::clamped([start, meeting, end, add(start, sub(end, meeting))], ROUND)
    }
}

fn half_corner(curvature: f32) -> f32 {
    0.5f32.powf(1.0 / curvature.clamp(NOTCH, STRAIGHT))
}

fn superellipse_half(curvature: f32) -> [Point; 3] {
    const P: [f64; 7] = [
        1.243_092_094_272_424_8,
        2.010_479_023_614_843,
        0.329_229_011_794_437_53,
        0.282_302_314_221_207_3,
        1.347_370_426_105_542_1,
        2.914_946_863_794_981_4,
        0.910_650_710_291_708_6,
    ];
    let s = curvature.log2();
    let slope = (P[0] + (P[6] - P[0]) * 0.5 * (1.0 + (P[5] * (f64::from(s) - P[1])).tanh())) as f32;
    let base = 1.0 / (1.0 + (-slope * (0.0 - P[1] as f32)).exp());
    let logistic = 1.0 / (1.0 + (-slope * (s - P[1] as f32)).exp());
    let a = (logistic - base) / (1.0 - base);
    let b = (P[2] * (-P[3] * f64::from(s).powf(P[4])).exp()) as f32;
    let half = half_corner(curvature);
    [[a, 1.0], [half - b, half + b], [half, half]]
}

fn curved(path: &mut Vec<Segment>, corner: &Corner) {
    if corner.curvature < 1.0 {
        curved(path, &corner.inverse());
        return;
    }
    path.push(Segment::Line(corner.start()));
    if corner.curvature == STRAIGHT || corner.is_empty() {
        path.push(Segment::Line(corner.outer()));
        path.push(Segment::Line(corner.end()));
    } else if corner.curvature == 1.0 {
        path.push(Segment::Line(corner.end()));
    } else if corner.curvature == ROUND {
        let (start, outer, end) = (corner.start(), corner.outer(), corner.end());
        path.push(Segment::Cubic(
            add(start, scale(sub(outer, start), ARC)),
            add(end, scale(sub(outer, end), ARC)),
            end,
        ));
    } else {
        let [first, second, half] = superellipse_half(corner.curvature);
        path.push(Segment::Cubic(
            corner.map(first),
            corner.map(second),
            corner.map(half),
        ));
        path.push(Segment::Cubic(
            corner.map([second[1], second[0]]),
            corner.map([first[1], first[0]]),
            corner.end(),
        ));
    }
}

fn corners(rect: [f32; 4], radii: [f32; 8], curvature: [f32; 4]) -> [Corner; 4] {
    let [x, y, width, height] = rect;
    let [tlx, tly, trx, try_, brx, bry, blx, bly] = radii;
    let (right, bottom) = (x + width, y + height);
    [
        Corner::of([x, y, tlx, tly], 3, curvature[0]),
        Corner::of([right - trx, y, trx, try_], 0, curvature[1]),
        Corner::of([right - brx, bottom - bry, brx, bry], 1, curvature[2]),
        Corner::of([x, bottom - bly, blx, bly], 2, curvature[3]),
    ]
}

fn curvatures(radii: [f32; 8], shapes: [f32; 4]) -> [f32; 4] {
    std::array::from_fn(|corner| {
        if radii[corner * 2] <= 0.0 || radii[corner * 2 + 1] <= 0.0 {
            ROUND
        } else {
            exponent(shapes[corner])
        }
    })
}

fn hull(corner: &Corner) -> [Point; 4] {
    let half = corner.half_corner();
    let direction = sub(half, corner.outer());
    let across = add(half, [-direction[1], direction[0]]);
    let first =
        intersection(half, across, corner.start(), corner.center()).unwrap_or(corner.center());
    let second =
        intersection(half, across, corner.end(), corner.center()).unwrap_or(corner.center());
    [corner.start(), first, second, corner.end()]
}

fn scaled(quad: [Point; 4], from: Point, by: f32) -> [Point; 4] {
    quad.map(|point| add(from, scale(sub(point, from), by)))
}

fn overlaps(a: [Point; 4], b: [Point; 4]) -> bool {
    for quad in [a, b] {
        for index in 0..4 {
            let edge = sub(quad[(index + 1) % 4], quad[index]);
            let axis = [-edge[1], edge[0]];
            let span = |points: [Point; 4]| {
                let mut range = [f32::INFINITY, f32::NEG_INFINITY];
                for point in points {
                    let along = dot(point, axis);
                    range = [range[0].min(along), range[1].max(along)];
                }
                range
            };
            let (first, second) = (span(a), span(b));
            if first[1] < second[0] || second[1] < first[0] {
                return false;
            }
        }
    }
    true
}

fn opposite_factor(a: &Corner, b: &Corner) -> f32 {
    let (first, second) = (a.bounds(), b.bounds());
    if first[2] <= second[0]
        || second[2] <= first[0]
        || first[3] <= second[1]
        || second[3] <= first[1]
    {
        return 1.0;
    }
    let (hull_a, hull_b) = (hull(a), hull(b));
    if !overlaps(hull_a, hull_b) {
        return 1.0;
    }
    let near = 1.0 - 5.0 * f32::EPSILON;
    if !overlaps(
        scaled(hull_a, a.outer(), near),
        scaled(hull_b, b.outer(), near),
    ) {
        return 1.0;
    }
    let (mut low, mut high) = (0.0f32, 1.0f32);
    while high - low > 0.05 {
        let middle = (low + high) / 2.0;
        if overlaps(
            scaled(hull_a, a.outer(), middle),
            scaled(hull_b, b.outer(), middle),
        ) {
            high = middle;
        } else {
            low = middle;
        }
    }
    low
}

pub fn constrain(rect: [f32; 4], radii: [f32; 8], shapes: [f32; 4]) -> [f32; 8] {
    let curvature = curvatures(radii, shapes);
    if curvature.iter().all(|&value| value >= 1.0) {
        return radii;
    }
    let [top_left, top_right, bottom_right, bottom_left] = corners(rect, radii, curvature);
    let factor = opposite_factor(&top_left, &bottom_right)
        .min(opposite_factor(&bottom_left, &top_right))
        .min(1.0);
    if factor == 1.0 {
        radii
    } else {
        radii.map(|radius| radius * factor)
    }
}

pub fn inset(rect: [f32; 4], radii: [f32; 8], insets: [f32; 4]) -> ([f32; 4], [f32; 8]) {
    let [x, y, width, height] = rect;
    let [top, right, bottom, left] = insets;
    let sides = [left, top, right, top, right, bottom, left, bottom];
    (
        [
            x + left,
            y + top,
            (width - left - right).max(0.0),
            (height - top - bottom).max(0.0),
        ],
        std::array::from_fn(|index| {
            let corner = index / 2;
            if sides[index] < 0.0 && (radii[corner * 2] <= 0.0 || radii[corner * 2 + 1] <= 0.0) {
                radii[index]
            } else {
                (radii[index] - sides[index]).max(0.0)
            }
        }),
    )
}

fn flatten(segments: &[Segment], steps: u16, points: &mut Vec<Point>) {
    for segment in segments {
        match *segment {
            Segment::Move(point) | Segment::Line(point) => points.push(point),
            Segment::Cubic(first, second, end) => {
                let from = points.last().copied().unwrap_or(first);
                for step in 1..=steps {
                    let t = f32::from(step) / f32::from(steps);
                    let u = 1.0 - t;
                    points.push(add(
                        add(scale(from, u * u * u), scale(first, 3.0 * u * u * t)),
                        add(scale(second, 3.0 * u * t * t), scale(end, t * t * t)),
                    ));
                }
            }
            Segment::Close => {}
        }
    }
}

fn clip(points: &[Point], [x, y, width, height]: [f32; 4]) -> Vec<Point> {
    let (low, high) = ([x, y], [x + width, y + height]);
    let mut out: Vec<Point> = Vec::new();
    for pair in points.windows(2) {
        let (from, to) = (pair[0], pair[1]);
        let delta = sub(to, from);
        let (mut enter, mut exit) = (0.0f32, 1.0f32);
        let mut inside = true;
        for axis in 0..2 {
            for (bound, sign) in [(low[axis], 1.0f32), (high[axis], -1.0f32)] {
                let distance = sign * (from[axis] - bound);
                let speed = sign * delta[axis];
                if speed == 0.0 {
                    if distance < -1e-3 {
                        inside = false;
                    }
                } else {
                    let t = -distance / speed;
                    if speed > 0.0 {
                        enter = enter.max(t);
                    } else {
                        exit = exit.min(t);
                    }
                }
            }
        }
        if !inside || enter > exit {
            continue;
        }
        let (first, last) = (
            add(from, scale(delta, enter)),
            add(from, scale(delta, exit)),
        );
        if out.last() != Some(&first) {
            out.push(first);
        }
        out.push(last);
    }
    out
}

pub fn inner_corners(
    rect: [f32; 4],
    radii: [f32; 8],
    shapes: [f32; 4],
    insets: [f32; 4],
) -> [[Point; 2]; 4] {
    let radii = fit(rect, radii);
    let curvature = curvatures(radii, shapes);
    let (bounds, target_radii) = inset(rect, radii, insets);
    let origin = corners(rect, radii, curvature);
    let raw = corners(bounds, target_radii, curvature);
    let [top, right, bottom, left] = insets;
    let edges = [(left, top), (top, right), (right, bottom), (bottom, left)];
    std::array::from_fn(|at| {
        let corner = raw[at].aligned(&origin[at], edges[at].0, edges[at].1);
        [corner.start(), corner.end()]
    })
}

fn meeting(first: &[Point], second: &[Point]) -> Option<(usize, usize, Point)> {
    for (end, a) in first.windows(2).enumerate() {
        let mut best: Option<(f64, usize, Point)> = None;
        for (start, b) in second.windows(2).enumerate() {
            let (along_a, along_b) = (sub(a[1], a[0]), sub(b[1], b[0]));
            let denominator = cross(along_a, along_b);
            if denominator.abs() < 1e-9 {
                continue;
            }
            let offset = sub(b[0], a[0]);
            let t = cross(offset, along_b) / denominator;
            let u = cross(offset, along_a) / denominator;
            if (0.0..=1.0).contains(&t)
                && (0.0..=1.0).contains(&u)
                && (end + 2 < first.len() || t < 1.0 - 1e-6 || start > 0 || u > 1e-6)
                && best.is_none_or(|(least, ..)| t < least)
            {
                best = Some((t, start, add(a[0], scale(along_a, t as f32))));
            }
        }
        if let Some((_, start, point)) = best {
            return Some((end, start, point));
        }
    }
    None
}

fn fit([_, _, width, height]: [f32; 4], radii: [f32; 8]) -> [f32; 8] {
    let mut factor: f32 = 1.0;
    for (length, a, b) in [
        (width, radii[0], radii[2]),
        (height, radii[3], radii[5]),
        (width, radii[4], radii[6]),
        (height, radii[7], radii[1]),
    ] {
        if a + b > length {
            factor = factor.min(length / (a + b));
        }
    }
    if factor < 1.0 {
        radii.map(|radius| radius * factor)
    } else {
        radii
    }
}

pub fn path(rect: [f32; 4], radii: [f32; 8], shapes: [f32; 4], insets: [f32; 4]) -> Vec<Segment> {
    path_from(rect, radii, shapes, insets, 1)
}

pub fn path_from(
    rect: [f32; 4],
    radii: [f32; 8],
    shapes: [f32; 4],
    insets: [f32; 4],
    first: usize,
) -> Vec<Segment> {
    let order: [usize; 4] = std::array::from_fn(|step| (first + step) % 4);
    let radii = fit(rect, radii);
    let curvature = curvatures(radii, shapes);
    let (bounds, target_radii) = inset(rect, radii, insets);
    let origin = corners(rect, radii, curvature);
    let raw = corners(bounds, target_radii, curvature);
    let mut path = Vec::new();
    if insets == [0.0; 4] {
        path.push(Segment::Move(origin[first].start()));
        for at in order {
            curved(&mut path, &origin[at]);
        }
        path.push(Segment::Close);
        return path;
    }
    let [top, right, bottom, left] = insets;
    let edges = [(left, top), (top, right), (right, bottom), (bottom, left)];
    let mut runs: Vec<Vec<Point>> = Vec::new();
    for at in order {
        let (inset_start, inset_end) = edges[at];
        let origin = origin[at];
        let target = raw[at];
        let start_radius = length(origin.v2());
        let end_radius = length(origin.v3());
        let (start_inset, end_inset) = target.insets(&origin, inset_start, inset_end);
        let parameter = origin.curvature.log2();
        let difference = (end_inset - start_inset).clamp(-start_radius, end_radius);
        if start_radius == 0.0
            || end_radius == 0.0
            || origin.curvature == STRAIGHT
            || (parameter <= 0.0 && (difference == -start_radius || difference == end_radius))
        {
            runs.push(vec![target.outer()]);
            continue;
        }
        let corner = target.aligned(&origin, inset_start, inset_end);
        let along_start = normalize(origin.v3());
        let along_end = normalize(origin.v2());
        let original_outer = sub(
            sub(target.outer(), scale(along_start, end_inset)),
            scale(along_end, start_inset),
        );
        let miter = |point: Point, original: Point, inset: f32, along: Point, sign: f32| {
            let normal = normalize(scale(sub(point, original), 1.0 / inset));
            let tangent = scale([-normal[1], normal[0]], sign);
            intersection(
                point,
                add(point, tangent),
                add(target.outer(), along),
                target.outer(),
            )
            .unwrap_or(point)
        };
        let mut points = Vec::new();
        if parameter < 0.0 && start_inset < 0.0 {
            let original = add(original_outer, scale(along_start, end_radius));
            points.push(miter(
                corner.start(),
                original,
                start_inset,
                along_start,
                -1.0,
            ));
        }
        let mut segments = Vec::new();
        curved(&mut segments, &corner);
        flatten(&segments, 16, &mut points);
        if parameter < 0.0 && end_inset < 0.0 {
            let original = add(original_outer, scale(along_end, start_radius));
            points.push(miter(corner.end(), original, end_inset, along_end, 1.0));
        }
        let inside = clip(&points, bounds);
        runs.push(if inside.is_empty() {
            vec![target.outer()]
        } else {
            inside
        });
    }
    for index in 0..runs.len() {
        let next = (index + 1) % runs.len();
        if let Some((end, start, point)) = meeting(&runs[index], &runs[next]) {
            runs[index].truncate(end + 1);
            runs[index].push(point);
            runs[next].drain(..=start);
            runs[next].insert(0, point);
        }
    }
    for (index, point) in runs.into_iter().flatten().enumerate() {
        path.push(if index == 0 {
            Segment::Move(point)
        } else {
            Segment::Line(point)
        });
    }
    path.push(Segment::Close);
    path
}

pub fn intersects(
    rect: [f32; 4],
    radii: [f32; 8],
    shapes: [f32; 4],
    insets: [f32; 4],
    probe: [f32; 4],
) -> bool {
    let mut flat = Vec::new();
    flatten(&path(rect, radii, shapes, insets), 256, &mut flat);
    let [left, top] = [f64::from(probe[0]), f64::from(probe[1])];
    let [width, height] = [f64::from(probe[2]) - left, f64::from(probe[3]) - top];
    let mut points: Vec<[f64; 2]> = flat
        .iter()
        .map(|&[x, y]| [f64::from(x) - left, f64::from(y) - top])
        .collect();
    for (axis, bound, sign) in [
        (0, 0.0, 1.0),
        (1, 0.0, 1.0),
        (0, width, -1.0),
        (1, height, -1.0),
    ] {
        let mut kept = Vec::with_capacity(points.len() + 4);
        for index in 0..points.len() {
            let (from, to) = (points[index], points[(index + 1) % points.len()]);
            let (near, far) = (sign * (from[axis] - bound), sign * (to[axis] - bound));
            if near >= 0.0 {
                kept.push(from);
            }
            if (near >= 0.0) != (far >= 0.0) {
                let t = near / (near - far);
                kept.push([
                    from[0] + (to[0] - from[0]) * t,
                    from[1] + (to[1] - from[1]) * t,
                ]);
            }
        }
        points = kept;
    }
    let mut area = 0.0;
    for index in 0..points.len() {
        let next = points[(index + 1) % points.len()];
        area += points[index][0] * next[1] - next[0] * points[index][1];
    }
    area.abs() / 2.0 > width * height * 1e-7
}
