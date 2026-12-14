use crate::Core;
use crate::layout::Paint;
use crate::style::{Applied, ComputedStyle, Decoration, FontBox};
use crate::typography::{FROM_FONT, UNDER};
use crate::values::Rgba;

pub const RECT: u8 = 0;
pub const STROKE: u8 = 1;
pub const WAVE: u8 = 2;

const MAX_DILATION: f32 = 13.0;
const SPELLING: Rgba = Rgba {
    r: 1.0,
    ..Rgba::BLACK
};
const GRAMMAR: Rgba = Rgba {
    g: 0.5,
    ..Rgba::BLACK
};

#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub kind: u8,
    pub over_text: bool,
    pub skip: u8,
    pub round: bool,
    pub color: Rgba,
    pub rect: [f32; 4],
    pub dash: [f32; 2],
    pub phase: f32,
    pub center: f32,
    pub band: [f32; 2],
    pub dilation: f32,
    pub thickness: f32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TextShadow {
    pub x: f32,
    pub y: f32,
    pub blur: f32,
    pub color: Rgba,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TextPaint {
    pub lines: Vec<Line>,
    pub shadows: Vec<TextShadow>,
    pub mark: Option<String>,
    pub mark_color: Rgba,
    pub mark_size: f32,
    pub mark_y: f32,
    pub gaps: Vec<(u32, f32)>,
    pub stroke_width: f32,
    pub stroke_color: Rgba,
    pub highlights: Vec<HighlightSpan>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HighlightSpan {
    pub kind: u8,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub color: Rgba,
}

pub fn is_decorated(style: &ComputedStyle) -> bool {
    style.used_decoration().lines != 0
        || !style.text.shadows.is_empty()
        || style.text.emphasis.mark().is_some()
        || style.text.stroke_width > 0.0
}

pub fn text_paint(core: &Core, position: usize) -> Option<TextPaint> {
    let node = core.rendered().get(position)?;
    let Paint::Text {
        baseline, ref gaps, ..
    } = node.paint
    else {
        return None;
    };
    let style = core.style(node.style_of)?;
    let scale = crate::device::scale();
    let corner = core.absolute_at(position)?;
    let (left, top) = (corner.x * scale, corner.y * scale);
    let width = node.frame.width * scale;
    let baseline = baseline * scale;
    let skip = match style.text.keyword("text-decoration-skip-ink") {
        "none" => 0,
        "all" => 2,
        _ => 1,
    };
    let mut lines = Vec::new();
    for applied in style.used_decoration().applied {
        if applied.lines != 0 {
            decorate(
                &device(applied, scale),
                [baseline, width, left, top, scale],
                skip,
                &mut lines,
            );
        }
    }
    for line in &mut lines {
        shrink(line, scale);
    }
    let text = &style.text;
    let shadows = text
        .shadows
        .iter()
        .map(|shadow| TextShadow {
            x: shadow.x,
            y: shadow.y,
            blur: shadow.blur,
            color: shadow.color.resolve(style.color),
        })
        .collect();
    let mark = text.emphasis.mark();
    let mark_size = (style.font_size * scale * 0.5).round() / scale;
    let mark_y = if mark.is_some() {
        let font = core.font_metrics(style);
        let mut small = style.clone();
        small.font_size = mark_size;
        let small = core.font_metrics(&small);
        if text.emphasis_under {
            font.descent + small.ascent
        } else {
            -font.ascent - small.descent
        }
    } else {
        0.0
    };
    Some(TextPaint {
        lines,
        shadows,
        mark,
        mark_color: text.emphasis_color.resolve(style.color),
        mark_size,
        mark_y,
        gaps: gaps.to_vec(),
        stroke_width: text.stroke_width,
        stroke_color: text.stroke_color.resolve(style.color),
        highlights: core.highlight_spans(position),
    })
}

fn device(applied: Applied, scale: f32) -> Applied {
    let font = applied.font;
    let thickness = applied.thickness * scale;
    Applied {
        thickness: if applied.rounded {
            thickness.round()
        } else {
            thickness
        },
        offset: applied.offset.map(|offset| offset * scale),
        inset: applied.inset.map(|inset| inset.map(|value| value * scale)),
        font: FontBox {
            size: font.size * scale,
            ascent: font.ascent * scale,
            layout_ascent: font.layout_ascent * scale,
            descent: font.descent * scale,
            underline: font.underline.map(|pair| pair.map(|value| value * scale)),
        },
        ..applied
    }
}

fn shrink(line: &mut Line, scale: f32) {
    for value in line
        .rect
        .iter_mut()
        .chain(&mut line.dash)
        .chain(&mut line.band)
        .chain([
            &mut line.phase,
            &mut line.center,
            &mut line.dilation,
            &mut line.thickness,
        ])
    {
        *value /= scale;
    }
}

fn decorate(applied: &Applied, frame: [f32; 5], skip: u8, out: &mut Vec<Line>) {
    let [baseline, width, left, top, zoom] = frame;
    let font = applied.font;
    let error = applied.lines & (Decoration::SPELLING_ERROR | Decoration::GRAMMAR_ERROR) != 0;
    let thickness = if error {
        zoom
    } else {
        applied.thickness.max(1.0)
    };
    let shift = baseline - font.layout_ascent;
    let [start, end] = applied.inset.unwrap_or([0.0; 2]);
    let (x, length) = (start, (width - start - end).max(0.0));
    for (bit, offset, double, over_text) in [
        (
            Decoration::UNDERLINE | Decoration::SPELLING_ERROR | Decoration::GRAMMAR_ERROR,
            underline(applied, &font, thickness),
            thickness + 1.0,
            false,
        ),
        (
            Decoration::OVERLINE,
            -thickness.floor(),
            -(thickness + 1.0),
            false,
        ),
        (
            Decoration::LINE_THROUGH,
            2.0 * font.ascent / 3.0 - thickness / 2.0,
            (thickness + 1.0).floor(),
            true,
        ),
    ] {
        if applied.lines & bit == 0 {
            continue;
        }
        let y = shift + offset;
        let color = if applied.lines & Decoration::SPELLING_ERROR != 0 {
            SPELLING
        } else if applied.lines & Decoration::GRAMMAR_ERROR != 0 {
            GRAMMAR
        } else {
            applied.color
        };
        let line = Line {
            kind: RECT,
            over_text,
            skip: if over_text { 0 } else { skip },
            round: false,
            color,
            rect: [x, y, length, thickness],
            dash: [0.0; 2],
            phase: 0.0,
            center: 0.0,
            band: [0.0; 2],
            dilation: thickness.min(MAX_DILATION),
            thickness,
        };
        if error {
            let phase = (left + x).round() - left - x - 4.5 * zoom;
            out.push(wave(
                line,
                6.0 * zoom,
                5.0 * zoom,
                phase,
                y + thickness / 2.0,
            ));
            continue;
        }
        match applied.style {
            1 => {
                let mut both = line.clone();
                both.rect[1] += double.min(0.0);
                both.rect[3] += double.abs();
                let band = bounded(both).band;
                for dy in [0.0, double] {
                    let mut line = line.clone();
                    line.rect[1] += dy;
                    let mut line = snapped(line, top);
                    line.band = band;
                    out.push(line);
                }
            }
            2 | 3 => out.push(bounded(stroked(line, applied.style == 3, top))),
            4 => {
                let wavy = if over_text { 0.0 } else { double };
                let clamped = thickness.max(1.0);
                let wavelength = 1.0 + 2.0 * (2.0 * clamped + 0.5).round();
                let distance = 0.5 + (3.0 * clamped + 0.5).round();
                let phase = (left + x - 0.5).ceil() - left - x - wavelength;
                out.push(tiled(line, wavelength, distance, phase, y + wavy, top));
            }
            _ => {
                let band = bounded(line.clone()).band;
                let mut line = snapped(line, top);
                line.band = band;
                out.push(line);
            }
        }
    }
}

fn underline(applied: &Applied, font: &FontBox, thickness: f32) -> f32 {
    let offset = applied.offset.unwrap_or(0.0);
    if applied.position & UNDER != 0 {
        return (font.ascent + font.descent + offset).floor() + 1.0;
    }
    if applied.position & FROM_FONT != 0
        && let Some([position, _]) = font.underline
    {
        return (font.ascent + position + offset).round();
    }
    let gap = if applied.offset.is_none() {
        (thickness / 2.0).ceil().max(1.0)
    } else {
        0.0
    };
    font.ascent.round() + gap + offset.round()
}

fn snapped(mut line: Line, top: f32) -> Line {
    let y = top + line.rect[1];
    line.rect[1] = (y + 0.5).floor() - top;
    line.rect[3] = line.rect[3].floor().max(1.0);
    line
}

fn bounded(mut line: Line) -> Line {
    let [_, y, _, height] = line.rect;
    line.band = if line.kind == STROKE {
        [y - height / 2.0 + 0.5, y + height / 2.0 - 0.5]
    } else {
        [y + 0.5, y + height - 0.5]
    };
    line
}

fn stroked(mut line: Line, dashed: bool, top: f32) -> Line {
    let [x, y, length, height] = line.rect;
    let thickness = height.round();
    let mut center = (top + y + (height / 2.0).max(0.5)).floor() - top;
    if thickness as i32 % 2 == 1 {
        center += 0.5;
    }
    let dotted_round = !dashed && thickness > 3.0;
    let (mut start, mut end) = (x.floor(), (x + length).floor());
    let path = end - start;
    if dotted_round {
        start += thickness / 2.0;
        end -= thickness / 2.0;
    }
    line.kind = STROKE;
    line.rect = [start, center, end, height];
    if dotted_round {
        let period = thickness * 2.0;
        line.round = true;
        line.dash = if path < period {
            [0.0, period]
        } else {
            [0.0, best_gap(path, thickness, thickness) + thickness - 0.01]
        };
        return line;
    }
    let (mut dash, mut gap) = (thickness, thickness);
    if dashed {
        dash *= if thickness >= 3.0 { 2.0 } else { 3.0 };
        gap *= if thickness >= 3.0 { 1.0 } else { 2.0 };
    }
    line.dash = if path <= dash * 2.0 {
        [0.0, 0.0]
    } else if path <= 2.0 * dash + gap {
        let multiplier = path / (2.0 * dash + gap);
        [dash * multiplier, gap * multiplier]
    } else if dashed {
        [dash, best_gap(path, dash, gap)]
    } else {
        [dash, gap]
    };
    line
}

fn best_gap(length: f32, dash: f32, gap: f32) -> f32 {
    let fewest = ((length + gap) / (dash + gap)).floor();
    let most = fewest + 1.0;
    let small = (length - fewest * dash) / (fewest - 1.0);
    let large = (length - most * dash) / (most - 1.0);
    if large <= 0.0 || (small - gap).abs() < (large - gap).abs() {
        small
    } else {
        large
    }
}

fn tiled(line: Line, wavelength: f32, distance: f32, phase: f32, base: f32, top: f32) -> Line {
    let reach = distance * 3.0_f32.sqrt() / 6.0 + line.thickness / 2.0;
    let bounds = (0.5 - reach).floor();
    let height = (0.5 + reach).ceil() - bounds;
    let center = (top + base - 0.5).ceil() + 0.5 - top;
    let mut line = wave(line, wavelength, distance, phase, center);
    line.rect[1] = base + bounds;
    line.rect[3] = height;
    line.band = [line.rect[1] + 0.5, line.rect[1] + height - 0.5];
    line
}

fn wave(mut line: Line, wavelength: f32, distance: f32, phase: f32, center: f32) -> Line {
    let [x, _, length, thickness] = line.rect;
    let reach = 0.3 * distance + thickness / 2.0;
    line.kind = WAVE;
    line.rect = [
        x,
        (center - reach).floor(),
        length,
        (center + reach).ceil() - (center - reach).floor(),
    ];
    line.dash = [wavelength, distance];
    line.phase = phase;
    line.center = center;
    line.band = [line.rect[1] + 0.5, line.rect[1] + line.rect[3] - 0.5];
    line
}
