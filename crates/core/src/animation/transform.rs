use std::rc::Rc;

use crate::paint::{IDENTITY, Matrix, Transform, multiply};
use crate::values::Len;

#[derive(Debug, Clone, PartialEq)]
pub struct Blend {
    pub from: Vec<Transform>,
    pub to: Vec<Transform>,
    pub progress: f64,
}

impl Blend {
    pub fn matrix(&self, size: [f32; 2]) -> Matrix {
        let compose = |list: &[Transform]| {
            list.iter()
                .fold(IDENTITY, |out, item| multiply(&out, &item.matrix(size)))
        };
        blend_matrices(&compose(&self.from), &compose(&self.to), self.progress)
    }
}

fn lerp(a: f32, b: f32, p: f64) -> f32 {
    (f64::from(a) + (f64::from(b) - f64::from(a)) * p) as f32
}

pub fn lerp_len(a: Len, b: Len, p: f64) -> Len {
    if a.expr == 0 && b.expr == 0 {
        let has_pct = |len: Len| len.pct != 0.0 || len.pct.is_sign_negative();
        let pct = lerp(a.pct, b.pct, p);
        return Len {
            px: lerp(a.px, b.px, p),
            pct: if pct == 0.0 && (has_pct(a) || has_pct(b)) {
                -0.0
            } else {
                pct
            },
            expr: 0,
        };
    }
    a.mix((1.0 - p) as f32, b, p as f32)
}

fn normalized(axis: [f32; 3]) -> Option<[f64; 3]> {
    let [x, y, z] = axis.map(f64::from);
    let length = (x * x + y * y + z * z).sqrt();
    (length > 1e-9).then(|| [x / length, y / length, z / length])
}

fn identity_of(item: &Transform) -> Transform {
    match item {
        Transform::Translate(..) => Transform::Translate(Len::ZERO, Len::ZERO, 0.0),
        Transform::Scale(..) => Transform::Scale(1.0, 1.0, 1.0),
        Transform::Rotate(axis, _) => Transform::Rotate(*axis, 0.0),
        Transform::Skew(..) => Transform::Skew(0.0, 0.0),
        Transform::Perspective(_) => Transform::Perspective(None),
        Transform::Matrix(_) | Transform::Blend(_) => Transform::Matrix(IDENTITY),
    }
}

fn matches(a: &Transform, b: &Transform) -> bool {
    matches!(
        (a, b),
        (Transform::Translate(..), Transform::Translate(..))
            | (Transform::Scale(..), Transform::Scale(..))
            | (Transform::Rotate(..), Transform::Rotate(..))
            | (Transform::Skew(..), Transform::Skew(..))
            | (Transform::Perspective(_), Transform::Perspective(_))
            | (
                Transform::Matrix(_) | Transform::Blend(_),
                Transform::Matrix(_) | Transform::Blend(_)
            )
    )
}

fn deferred(from: Vec<Transform>, to: Vec<Transform>, p: f64) -> Transform {
    Transform::Blend(Rc::new(Blend {
        from,
        to,
        progress: p,
    }))
}

fn pair(a: &Transform, b: &Transform, p: f64) -> Transform {
    match (a, b) {
        (Transform::Translate(ax, ay, az), Transform::Translate(bx, by, bz)) => {
            Transform::Translate(
                lerp_len(*ax, *bx, p),
                lerp_len(*ay, *by, p),
                lerp(*az, *bz, p),
            )
        }
        (Transform::Scale(ax, ay, az), Transform::Scale(bx, by, bz)) => {
            Transform::Scale(lerp(*ax, *bx, p), lerp(*ay, *by, p), lerp(*az, *bz, p))
        }
        (Transform::Skew(ax, ay), Transform::Skew(bx, by)) => {
            Transform::Skew(lerp(*ax, *bx, p), lerp(*ay, *by, p))
        }
        (Transform::Rotate(axis_a, angle_a), Transform::Rotate(axis_b, angle_b)) => {
            let same = match (normalized(*axis_a), normalized(*axis_b)) {
                (Some(x), Some(y)) => x.iter().zip(&y).all(|(m, n)| (m - n).abs() < 1e-6),
                _ => true,
            };
            if same || *angle_a == 0.0 || *angle_b == 0.0 {
                let axis = if *angle_a == 0.0 && *angle_b != 0.0 {
                    *axis_b
                } else {
                    *axis_a
                };
                Transform::Rotate(axis, lerp(*angle_a, *angle_b, p))
            } else {
                deferred(vec![a.clone()], vec![b.clone()], p)
            }
        }
        (Transform::Perspective(a), Transform::Perspective(b)) => {
            let inverse =
                |distance: Option<f32>| distance.map_or(0.0, |d| 1.0 / f64::from(d.max(1.0)));
            let mixed = inverse(*a) + (inverse(*b) - inverse(*a)) * p;
            Transform::Perspective((mixed > 0.0).then(|| (1.0 / mixed) as f32))
        }
        _ => deferred(vec![a.clone()], vec![b.clone()], p),
    }
}

pub fn interpolate(from: &[Transform], to: &[Transform], p: f64) -> Vec<Transform> {
    let longest = from.len().max(to.len());
    let prefix = (0..from.len().min(to.len()))
        .find(|&i| !matches(&from[i], &to[i]))
        .unwrap_or(longest);
    let mut out: Vec<Transform> = (0..prefix)
        .map(|i| {
            let a = from.get(i).cloned().unwrap_or_else(|| identity_of(&to[i]));
            let b = to.get(i).cloned().unwrap_or_else(|| identity_of(&from[i]));
            pair(&a, &b, p)
        })
        .collect();
    if prefix < longest {
        out.push(deferred(
            from.get(prefix..).unwrap_or_default().to_vec(),
            to.get(prefix..).unwrap_or_default().to_vec(),
            p,
        ));
    }
    out
}

pub fn add(under: &[Transform], over: &[Transform]) -> Vec<Transform> {
    under.iter().chain(over).cloned().collect()
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Decomposed {
    translate: [f64; 3],
    scale: [f64; 3],
    skew: [f64; 3],
    perspective: [f64; 4],
    quaternion: [f64; 4],
}

fn at(m: &Matrix, i: usize, j: usize) -> f64 {
    m[i * 4 + j]
}

fn determinant3(m: &Matrix) -> f64 {
    at(m, 0, 0) * (at(m, 1, 1) * at(m, 2, 2) - at(m, 1, 2) * at(m, 2, 1))
        - at(m, 0, 1) * (at(m, 1, 0) * at(m, 2, 2) - at(m, 1, 2) * at(m, 2, 0))
        + at(m, 0, 2) * (at(m, 1, 0) * at(m, 2, 1) - at(m, 1, 1) * at(m, 2, 0))
}

pub(crate) fn inverse(m: &Matrix) -> Option<Matrix> {
    let mut inv = [0.0; 16];
    inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15]
        + m[9] * m[7] * m[14]
        + m[13] * m[6] * m[11]
        - m[13] * m[7] * m[10];
    inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15]
        - m[8] * m[7] * m[14]
        - m[12] * m[6] * m[11]
        + m[12] * m[7] * m[10];
    inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15]
        + m[8] * m[7] * m[13]
        + m[12] * m[5] * m[11]
        - m[12] * m[7] * m[9];
    inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14]
        - m[8] * m[6] * m[13]
        - m[12] * m[5] * m[10]
        + m[12] * m[6] * m[9];
    inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15]
        - m[9] * m[3] * m[14]
        - m[13] * m[2] * m[11]
        + m[13] * m[3] * m[10];
    inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15]
        + m[8] * m[3] * m[14]
        + m[12] * m[2] * m[11]
        - m[12] * m[3] * m[10];
    inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15]
        - m[8] * m[3] * m[13]
        - m[12] * m[1] * m[11]
        + m[12] * m[3] * m[9];
    inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14]
        + m[8] * m[2] * m[13]
        + m[12] * m[1] * m[10]
        - m[12] * m[2] * m[9];
    inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15]
        + m[5] * m[3] * m[14]
        + m[13] * m[2] * m[7]
        - m[13] * m[3] * m[6];
    inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15]
        - m[4] * m[3] * m[14]
        - m[12] * m[2] * m[7]
        + m[12] * m[3] * m[6];
    inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15]
        + m[4] * m[3] * m[13]
        + m[12] * m[1] * m[7]
        - m[12] * m[3] * m[5];
    inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14]
        - m[4] * m[2] * m[13]
        - m[12] * m[1] * m[6]
        + m[12] * m[2] * m[5];
    inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11]
        - m[5] * m[3] * m[10]
        - m[9] * m[2] * m[7]
        + m[9] * m[3] * m[6];
    inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11]
        + m[4] * m[3] * m[10]
        + m[8] * m[2] * m[7]
        - m[8] * m[3] * m[6];
    inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11]
        - m[4] * m[3] * m[9]
        - m[8] * m[1] * m[7]
        + m[8] * m[3] * m[5];
    inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10]
        + m[4] * m[2] * m[9]
        + m[8] * m[1] * m[6]
        - m[8] * m[2] * m[5];
    let det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
    if det.abs() < 1e-12 {
        return None;
    }
    Some(inv.map(|value| value / det))
}

fn length(v: [f64; 3]) -> f64 {
    (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt()
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn combine(a: [f64; 3], b: [f64; 3], sa: f64, sb: f64) -> [f64; 3] {
    [0, 1, 2].map(|i| a[i] * sa + b[i] * sb)
}

fn scaled(v: [f64; 3], factor: f64) -> [f64; 3] {
    v.map(|value| value * factor)
}

fn decompose(matrix: &Matrix) -> Option<Decomposed> {
    let w = at(matrix, 3, 3);
    if w == 0.0 {
        return None;
    }
    let m = matrix.map(|value| value / w);
    let mut perspective_matrix = m;
    for i in 0..3 {
        perspective_matrix[i * 4 + 3] = 0.0;
    }
    perspective_matrix[15] = 1.0;
    if determinant3(&perspective_matrix).abs() < 1e-12 {
        return None;
    }
    let perspective = if at(&m, 0, 3) != 0.0 || at(&m, 1, 3) != 0.0 || at(&m, 2, 3) != 0.0 {
        let right = [at(&m, 0, 3), at(&m, 1, 3), at(&m, 2, 3), at(&m, 3, 3)];
        let inverse = inverse(&perspective_matrix)?;
        [0, 1, 2, 3].map(|j| (0..4).map(|i| right[i] * inverse[j * 4 + i]).sum())
    } else {
        [0.0, 0.0, 0.0, 1.0]
    };
    let translate = [at(&m, 3, 0), at(&m, 3, 1), at(&m, 3, 2)];
    let mut row = [0, 1, 2].map(|i| [at(&m, i, 0), at(&m, i, 1), at(&m, i, 2)]);
    let mut scale = [0.0; 3];
    let mut skew = [0.0; 3];
    scale[0] = length(row[0]);
    row[0] = scaled(row[0], 1.0 / scale[0]);
    skew[0] = dot(row[0], row[1]);
    row[1] = combine(row[1], row[0], 1.0, -skew[0]);
    scale[1] = length(row[1]);
    row[1] = scaled(row[1], 1.0 / scale[1]);
    skew[0] /= scale[1];
    skew[1] = dot(row[0], row[2]);
    row[2] = combine(row[2], row[0], 1.0, -skew[1]);
    skew[2] = dot(row[1], row[2]);
    row[2] = combine(row[2], row[1], 1.0, -skew[2]);
    scale[2] = length(row[2]);
    row[2] = scaled(row[2], 1.0 / scale[2]);
    skew[1] /= scale[2];
    skew[2] /= scale[2];
    let cross = [
        row[1][1] * row[2][2] - row[1][2] * row[2][1],
        row[1][2] * row[2][0] - row[1][0] * row[2][2],
        row[1][0] * row[2][1] - row[1][1] * row[2][0],
    ];
    if dot(row[0], cross) < 0.0 {
        for i in 0..3 {
            scale[i] = -scale[i];
            row[i] = scaled(row[i], -1.0);
        }
    }
    let mut quaternion = [
        0.5 * (1.0 + row[0][0] - row[1][1] - row[2][2]).max(0.0).sqrt(),
        0.5 * (1.0 - row[0][0] + row[1][1] - row[2][2]).max(0.0).sqrt(),
        0.5 * (1.0 - row[0][0] - row[1][1] + row[2][2]).max(0.0).sqrt(),
        0.5 * (1.0 + row[0][0] + row[1][1] + row[2][2]).max(0.0).sqrt(),
    ];
    if row[2][1] > row[1][2] {
        quaternion[0] = -quaternion[0];
    }
    if row[0][2] > row[2][0] {
        quaternion[1] = -quaternion[1];
    }
    if row[1][0] > row[0][1] {
        quaternion[2] = -quaternion[2];
    }
    Some(Decomposed {
        translate,
        scale,
        skew,
        perspective,
        quaternion,
    })
}

fn recompose(d: &Decomposed) -> Matrix {
    let mut m = IDENTITY;
    for i in 0..4 {
        m[i * 4 + 3] = d.perspective[i];
    }
    for i in 0..4 {
        for j in 0..3 {
            m[12 + i] += d.translate[j] * m[j * 4 + i];
        }
    }
    let [x, y, z, w] = d.quaternion;
    let mut rotation = IDENTITY;
    rotation[0] = 1.0 - 2.0 * (y * y + z * z);
    rotation[1] = 2.0 * (x * y + z * w);
    rotation[2] = 2.0 * (x * z - y * w);
    rotation[4] = 2.0 * (x * y - z * w);
    rotation[5] = 1.0 - 2.0 * (x * x + z * z);
    rotation[6] = 2.0 * (y * z + x * w);
    rotation[8] = 2.0 * (x * z + y * w);
    rotation[9] = 2.0 * (y * z - x * w);
    rotation[10] = 1.0 - 2.0 * (x * x + y * y);
    m = multiply(&m, &rotation);
    let mut temp = IDENTITY;
    if d.skew[2] != 0.0 {
        temp[2 * 4 + 1] = d.skew[2];
        m = multiply(&m, &temp);
    }
    if d.skew[1] != 0.0 {
        temp[2 * 4 + 1] = 0.0;
        temp[2 * 4] = d.skew[1];
        m = multiply(&m, &temp);
    }
    if d.skew[0] != 0.0 {
        temp[2 * 4] = 0.0;
        temp[4] = d.skew[0];
        m = multiply(&m, &temp);
    }
    for i in 0..3 {
        for j in 0..4 {
            m[i * 4 + j] *= d.scale[i];
        }
    }
    m
}

fn slerp(a: [f64; 4], b: [f64; 4], p: f64) -> [f64; 4] {
    let mut product = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    let mut b = b;
    if product < 0.0 {
        product = -product;
        b = b.map(|value| -value);
    }
    let product = product.clamp(-1.0, 1.0);
    if (product - 1.0).abs() < 1e-9 {
        return a;
    }
    let theta = product.acos();
    let weight = (p * theta).sin() / (1.0 - product * product).sqrt();
    let keep = (p * theta).cos() - product * weight;
    [0, 1, 2, 3].map(|i| a[i] * keep + b[i] * weight)
}

pub fn blend_matrices(from: &Matrix, to: &Matrix, p: f64) -> Matrix {
    let (Some(a), Some(b)) = (decompose(from), decompose(to)) else {
        return if p < 0.5 { *from } else { *to };
    };
    let mix3 = |x: [f64; 3], y: [f64; 3]| [0, 1, 2].map(|i| x[i] + (y[i] - x[i]) * p);
    let mixed = Decomposed {
        translate: mix3(a.translate, b.translate),
        scale: mix3(a.scale, b.scale),
        skew: mix3(a.skew, b.skew),
        perspective: [0, 1, 2, 3]
            .map(|i| a.perspective[i] + (b.perspective[i] - a.perspective[i]) * p),
        quaternion: slerp(a.quaternion, b.quaternion, p),
    };
    recompose(&mixed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paint;

    fn close(a: &Matrix, b: &Matrix) -> bool {
        a.iter().zip(b).all(|(x, y)| (x - y).abs() < 1e-6)
    }

    #[test]
    fn decomposition_round_trips() {
        let samples = [
            paint::rotation([0.0, 0.0, 1.0], 30.0),
            paint::rotation([1.0, 2.0, 3.0], 75.0),
            multiply(
                &paint::translation(10.0, -4.0, 2.0),
                &paint::scaling(2.0, 0.5, 1.0),
            ),
            Transform::Skew(20.0, 5.0).matrix([0.0, 0.0]),
            paint::scaling(-1.0, 1.0, 1.0),
            Transform::Perspective(Some(500.0)).matrix([0.0, 0.0]),
            [
                paint::translation(12.0, -7.0, 3.0),
                paint::rotation([0.3, -1.0, 0.5], 40.0),
                Transform::Skew(15.0, -10.0).matrix([0.0, 0.0]),
                paint::scaling(1.5, 0.75, 2.0),
            ]
            .iter()
            .fold(IDENTITY, |out, item| multiply(&out, item)),
        ];
        for matrix in samples {
            let recomposed = recompose(&decompose(&matrix).unwrap());
            assert!(
                close(&matrix, &recomposed),
                "{matrix:?} became {recomposed:?}"
            );
        }
    }

    #[test]
    fn matrix_blends_rotate_the_short_way() {
        let from = paint::rotation([0.0, 0.0, 1.0], 0.0);
        let to = paint::rotation([0.0, 0.0, 1.0], 90.0);
        let half = blend_matrices(&from, &to, 0.5);
        assert!(close(&half, &paint::rotation([0.0, 0.0, 1.0], 45.0)));
        let moved = blend_matrices(&IDENTITY, &paint::translation(100.0, 0.0, 0.0), 0.25);
        assert!(close(&moved, &paint::translation(25.0, 0.0, 0.0)));
    }

    #[test]
    fn lists_interpolate_function_by_function_then_by_matrix() {
        let rotate = |angle: f32| Transform::Rotate([0.0, 0.0, 1.0], angle);
        let spun = interpolate(&[rotate(0.0)], &[rotate(360.0)], 0.25);
        assert_eq!(spun, vec![rotate(90.0)]);
        let padded = interpolate(
            &[],
            &[Transform::Translate(
                Len {
                    px: 0.0,
                    pct: 50.0,
                    expr: 0,
                },
                Len::px(10.0),
                0.0,
            )],
            0.5,
        );
        assert_eq!(
            padded,
            vec![Transform::Translate(
                Len {
                    px: 0.0,
                    pct: 25.0,
                    expr: 0
                },
                Len::px(5.0),
                0.0
            )]
        );
        let mixed = interpolate(
            &[Transform::Scale(2.0, 2.0, 1.0), rotate(0.0)],
            &[Transform::Scale(4.0, 4.0, 1.0), Transform::Skew(0.0, 0.0)],
            0.5,
        );
        assert_eq!(mixed[0], Transform::Scale(3.0, 3.0, 1.0));
        assert!(matches!(mixed[1], Transform::Blend(_)));
        assert!(close(&mixed[1].matrix([0.0, 0.0]), &IDENTITY));
    }
}
