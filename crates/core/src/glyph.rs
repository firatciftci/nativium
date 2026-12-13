use crate::values::Rgba;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Glyph {
    Disclosure {
        is_open: bool,
        rtl: bool,
        top: f32,
        side: f32,
    },
    Symbol {
        kind: Symbol,
        rect: [f32; 4],
        stroke: f32,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Symbol {
    Disc,
    Circle,
    Square,
}

pub fn markup(glyph: Glyph, size: [f32; 2], color: Rgba) -> String {
    let [width, height] = size;
    let fill = paint("fill", color);
    let body = match glyph {
        Glyph::Disclosure {
            is_open,
            rtl,
            top,
            side,
        } => {
            let points: [(f32, f32); 3] = match (is_open, rtl) {
                (true, _) => [(0.0, 0.07), (0.5, 0.93), (1.0, 0.07)],
                (false, false) => [(0.0, 0.0), (0.86, 0.5), (0.0, 1.0)],
                (false, true) => [(1.0, 0.0), (0.14, 0.5), (1.0, 1.0)],
            };
            let [a, b, c] = points.map(|(x, y)| format!("{} {}", x * side, top + y * side));
            format!("<path {fill} d=\"M{a}L{b}L{c}Z\"/>")
        }
        Glyph::Symbol {
            kind: Symbol::Square,
            rect: [x, y, w, h],
            ..
        } => format!("<rect {fill} x=\"{x}\" y=\"{y}\" width=\"{w}\" height=\"{h}\"/>"),
        Glyph::Symbol {
            kind,
            rect: [x, y, w, h],
            stroke,
        } => {
            let shape = format!(
                "cx=\"{}\" cy=\"{}\" rx=\"{}\" ry=\"{}\"",
                x + w / 2.0,
                y + h / 2.0,
                w / 2.0,
                h / 2.0
            );
            if kind == Symbol::Circle {
                let outline = paint("stroke", color);
                format!("<ellipse {shape} fill=\"none\" {outline} stroke-width=\"{stroke}\"/>")
            } else {
                format!("<ellipse {shape} {fill}/>")
            }
        }
    };
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\" viewBox=\"0 0 {width} {height}\">{body}</svg>"
    )
}

fn paint(name: &str, color: Rgba) -> String {
    format!(
        "{name}=\"rgb({},{},{})\" {name}-opacity=\"{}\"",
        color.r * 255.0,
        color.g * 255.0,
        color.b * 255.0,
        color.a
    )
}
