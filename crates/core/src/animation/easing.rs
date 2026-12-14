use crate::motion;
use crate::values;

const EPSILON: f64 = 1e-7;
const NEWTON_ITERATIONS: usize = 4;
const SPLINE_SAMPLES: usize = 11;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bezier {
    points: [f64; 4],
    ax: f64,
    bx: f64,
    cx: f64,
    ay: f64,
    by: f64,
    cy: f64,
    start_gradient: f64,
    end_gradient: f64,
}

impl Bezier {
    pub fn new(x1: f64, y1: f64, x2: f64, y2: f64) -> Self {
        let cx = 3.0 * x1;
        let bx = 3.0 * (x2 - x1) - cx;
        let cy = 3.0 * y1;
        let by = 3.0 * (y2 - y1) - cy;
        let start_gradient = if x1 > 0.0 {
            y1 / x1
        } else if y1 == 0.0 && x2 > 0.0 {
            y2 / x2
        } else if y1 == 0.0 && y2 == 0.0 {
            1.0
        } else {
            0.0
        };
        let end_gradient = if x2 < 1.0 {
            (y2 - 1.0) / (x2 - 1.0)
        } else if y2 == 1.0 && x1 < 1.0 {
            (y1 - 1.0) / (x1 - 1.0)
        } else if y2 == 1.0 && y1 == 1.0 {
            1.0
        } else {
            0.0
        };
        Self {
            points: [x1, y1, x2, y2],
            ax: 1.0 - cx - bx,
            bx,
            cx,
            ay: 1.0 - cy - by,
            by,
            cy,
            start_gradient,
            end_gradient,
        }
    }

    fn sample_x(&self, t: f64) -> f64 {
        ((self.ax * t + self.bx) * t + self.cx) * t
    }

    fn sample_y(&self, t: f64) -> f64 {
        ((self.ay * t + self.by) * t + self.cy) * t
    }

    fn derivative_x(&self, t: f64) -> f64 {
        (3.0 * self.ax * t + 2.0 * self.bx) * t + self.cx
    }

    fn solve_x(&self, x: f64) -> f64 {
        let step = 1.0 / (SPLINE_SAMPLES - 1) as f64;
        let (mut low, mut high, mut t) = (0.0, 1.0, x);
        let mut previous = 0.0;
        for index in 1..SPLINE_SAMPLES {
            let sample = self.sample_x(step * index as f64);
            if x <= sample {
                high = step * index as f64;
                low = high - step;
                t = low + (high - low) * (x - previous) / (sample - previous);
                break;
            }
            previous = sample;
        }
        let mut error = 0.0;
        for _ in 0..NEWTON_ITERATIONS {
            error = self.sample_x(t) - x;
            if error.abs() < EPSILON {
                return t;
            }
            let derivative = self.derivative_x(t);
            if derivative.abs() < EPSILON {
                break;
            }
            t -= error / derivative;
        }
        if error.abs() < EPSILON {
            return t;
        }
        while low < high {
            let found = self.sample_x(t);
            if (found - x).abs() < EPSILON {
                return t;
            }
            if x > found {
                low = t;
            } else {
                high = t;
            }
            t = (high + low) * 0.5;
        }
        t
    }

    pub fn solve(&self, x: f64) -> f64 {
        if x < 0.0 {
            return self.start_gradient * x;
        }
        if x > 1.0 {
            return 1.0 + self.end_gradient * (x - 1.0);
        }
        self.sample_y(self.solve_x(x))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Jump {
    Start,
    End,
    None,
    Both,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Easing {
    Linear,
    Bezier(Bezier),
    Steps(u32, Jump),
    Points(Vec<(f64, f64)>),
}

impl Easing {
    pub fn ease() -> Self {
        Self::Bezier(Bezier::new(0.25, 0.1, 0.25, 1.0))
    }

    pub fn parse(text: &str) -> Option<Self> {
        let normalized = motion::easing(text.trim())?;
        Some(match normalized.as_str() {
            "linear" => Self::Linear,
            "ease" => Self::Bezier(Bezier::new(0.25, 0.1, 0.25, 1.0)),
            "ease-in" => Self::Bezier(Bezier::new(0.42, 0.0, 1.0, 1.0)),
            "ease-out" => Self::Bezier(Bezier::new(0.0, 0.0, 0.58, 1.0)),
            "ease-in-out" => Self::Bezier(Bezier::new(0.42, 0.0, 0.58, 1.0)),
            _ => {
                let open = normalized.find('(')?;
                let inner = normalized[open + 1..].strip_suffix(')')?;
                let parts: Vec<&str> = values::split_top_level(inner, ',')
                    .into_iter()
                    .map(str::trim)
                    .collect();
                match &normalized[..open] {
                    "cubic-bezier" => {
                        let numbers: Option<Vec<f64>> =
                            parts.iter().map(|part| part.parse().ok()).collect();
                        let [x1, y1, x2, y2] = numbers?[..] else {
                            return None;
                        };
                        Self::Bezier(Bezier::new(x1, y1, x2, y2))
                    }
                    "steps" => {
                        let count = parts.first()?.parse().ok()?;
                        let jump = match parts.get(1).copied() {
                            None | Some("end" | "jump-end") => Jump::End,
                            Some("start" | "jump-start") => Jump::Start,
                            Some("jump-none") => Jump::None,
                            Some("jump-both") => Jump::Both,
                            _ => return None,
                        };
                        Self::Steps(count, jump)
                    }
                    "linear" => {
                        let points: Option<Vec<(f64, f64)>> = parts
                            .iter()
                            .map(|part| {
                                let (value, at) = part.split_once(' ')?;
                                let at: f64 = at.trim().strip_suffix('%')?.parse().ok()?;
                                Some((at / 100.0, value.parse().ok()?))
                            })
                            .collect();
                        Self::Points(points?)
                    }
                    _ => return None,
                }
            }
        })
    }

    pub fn css(&self) -> String {
        let number = |value: f64| crate::values::serialize_number(value as f32);
        match self {
            Self::Linear => "linear".to_owned(),
            Self::Bezier(bezier) => {
                let names = [
                    ("ease", [0.25, 0.1, 0.25, 1.0]),
                    ("ease-in", [0.42, 0.0, 1.0, 1.0]),
                    ("ease-out", [0.0, 0.0, 0.58, 1.0]),
                    ("ease-in-out", [0.42, 0.0, 0.58, 1.0]),
                ];
                names
                    .iter()
                    .find(|(_, points)| *points == bezier.points)
                    .map_or_else(
                        || format!("cubic-bezier({})", bezier.points.map(number).join(", ")),
                        |(name, _)| (*name).to_owned(),
                    )
            }
            Self::Steps(count, Jump::End) => format!("steps({count})"),
            Self::Steps(count, jump) => {
                let jump = match jump {
                    Jump::Start => "start",
                    Jump::None => "jump-none",
                    _ => "jump-both",
                };
                format!("steps({count}, {jump})")
            }
            Self::Points(points) => format!(
                "linear({})",
                points
                    .iter()
                    .map(|(at, value)| format!("{} {}%", number(*value), number(at * 100.0)))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        }
    }

    pub fn apply(&self, x: f64, before: bool) -> f64 {
        match self {
            Self::Linear => x,
            Self::Bezier(bezier) => bezier.solve(x),
            Self::Steps(steps, jump) => {
                let steps = f64::from(*steps);
                let scaled = x * steps;
                let mut step = scaled.floor();
                if matches!(jump, Jump::Start | Jump::Both) {
                    step += 1.0;
                }
                if before && scaled.floor() == scaled {
                    step -= 1.0;
                }
                if x >= 0.0 && step < 0.0 {
                    step = 0.0;
                }
                let jumps = match jump {
                    Jump::Start | Jump::End => steps,
                    Jump::None => steps - 1.0,
                    Jump::Both => steps + 1.0,
                };
                if x <= 1.0 && step > jumps {
                    step = jumps;
                }
                step / jumps
            }
            Self::Points(points) => linear(points, x),
        }
    }
}

fn linear(points: &[(f64, f64)], x: f64) -> f64 {
    let (Some(first), Some(last)) = (points.first(), points.last()) else {
        return x;
    };
    let segment = |a: (f64, f64), b: (f64, f64)| {
        if b.0 == a.0 {
            b.1
        } else {
            a.1 + (b.1 - a.1) * (x - a.0) / (b.0 - a.0)
        }
    };
    if x < first.0 {
        return match points.get(1) {
            Some(second) if second.0 != first.0 => segment(*first, *second),
            _ => first.1,
        };
    }
    if x > last.0 {
        let before = points[points.len().saturating_sub(2)];
        return if before.0 == last.0 {
            last.1
        } else {
            segment(before, *last)
        };
    }
    let index = points.iter().rposition(|point| point.0 <= x).unwrap_or(0);
    if points[index].0 == x {
        return points[index].1;
    }
    match points.get(index + 1) {
        Some(next) => segment(points[index], *next),
        None => points[index].1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-6
    }

    fn reference(x1: f64, y1: f64, x2: f64, y2: f64, x: f64) -> f64 {
        let curve = |a: f64, b: f64, t: f64| {
            3.0 * a * t * (1.0 - t).powi(2) + 3.0 * b * t * t * (1.0 - t) + t.powi(3)
        };
        let (mut low, mut high) = (0.0, 1.0);
        for _ in 0..200 {
            let middle = (low + high) / 2.0;
            if curve(x1, x2, middle) < x {
                low = middle;
            } else {
                high = middle;
            }
        }
        curve(y1, y2, (low + high) / 2.0)
    }

    #[test]
    fn beziers_solve_to_chromium_precision() {
        for (name, [x1, y1, x2, y2]) in [
            ("ease", [0.25, 0.1, 0.25, 1.0]),
            ("ease-in", [0.42, 0.0, 1.0, 1.0]),
            ("ease-out", [0.0, 0.0, 0.58, 1.0]),
            ("ease-in-out", [0.42, 0.0, 0.58, 1.0]),
            ("cubic-bezier(0.4, 0, 0.2, 1)", [0.4, 0.0, 0.2, 1.0]),
            (
                "cubic-bezier(0.68, -0.6, 0.32, 1.6)",
                [0.68, -0.6, 0.32, 1.6],
            ),
        ] {
            let easing = Easing::parse(name).unwrap();
            for step in 0..=20 {
                let x = f64::from(step) / 20.0;
                let found = easing.apply(x, false);
                assert!(
                    (found - reference(x1, y1, x2, y2, x)).abs() < 1e-6,
                    "{name} at {x}: {found}"
                );
            }
        }
    }

    #[test]
    fn bezier_extrapolates_with_end_gradients() {
        let curve = Easing::parse("cubic-bezier(0.5, 1.5, 0.5, -0.5)").unwrap();
        assert!(close(curve.apply(-0.5, false), -1.5));
        assert!(close(curve.apply(1.5, false), 1.0 + 3.0 * 0.5));
        let flat = Easing::parse("cubic-bezier(0, 0, 1, 1)").unwrap();
        assert!(close(flat.apply(-1.0, false), -1.0));
        assert!(close(flat.apply(0.3, false), 0.3));
    }

    #[test]
    fn steps_follow_every_jump_term() {
        let at = |text: &str, x: f64, before: bool| Easing::parse(text).unwrap().apply(x, before);
        assert_eq!(at("steps(4)", 0.0, false), 0.0);
        assert_eq!(at("steps(4)", 0.3, false), 0.25);
        assert_eq!(at("steps(4)", 1.0, false), 1.0);
        assert_eq!(at("steps(4, start)", 0.0, false), 0.25);
        assert_eq!(at("steps(4, start)", 0.0, true), 0.0);
        assert_eq!(at("step-start", 0.5, false), 1.0);
        assert_eq!(at("step-end", 0.99, false), 0.0);
        assert_eq!(at("steps(3, jump-both)", 0.0, false), 0.25);
        assert_eq!(at("steps(3, jump-both)", 0.5, false), 0.5);
        assert_eq!(at("steps(3, jump-both)", 1.0, false), 1.0);
        assert_eq!(at("steps(3, jump-none)", 0.0, false), 0.0);
        assert_eq!(at("steps(3, jump-none)", 0.5, false), 0.5);
        assert_eq!(at("steps(3, jump-none)", 0.99, false), 1.0);
        assert_eq!(at("steps(2, jump-start)", 1.2, false), 1.5);
        assert_eq!(at("steps(2)", -0.1, true), -0.5);
    }

    #[test]
    fn linear_interpolates_and_extrapolates_points() {
        let curve = Easing::parse("linear(0, 0.25 75%, 1)").unwrap();
        assert!(close(curve.apply(0.375, false), 0.125));
        assert!(close(curve.apply(0.875, false), 0.625));
        assert!(close(curve.apply(1.5, false), 2.5));
        assert!(close(curve.apply(-0.75, false), -0.25));
        let held = Easing::parse("linear(0, 0.5 50% 70%, 1)").unwrap();
        assert!(close(held.apply(0.6, false), 0.5));
        assert!(close(held.apply(0.85, false), 0.75));
    }
}
