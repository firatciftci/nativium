#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Fit {
    #[default]
    Auto,
    Contain,
    Cover,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Widget {
    #[default]
    ResizesVisual,
    ResizesContent,
    OverlaysContent,
}

impl Fit {
    pub const fn name(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Contain => "contain",
            Self::Cover => "cover",
        }
    }
}

impl Widget {
    pub const fn name(self) -> &'static str {
        match self {
            Self::ResizesVisual => "resizes-visual",
            Self::ResizesContent => "resizes-content",
            Self::OverlaysContent => "overlays-content",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Meta {
    pub fit: Fit,
    pub widget: Widget,
}

fn is_separator(c: char) -> bool {
    matches!(c, ',' | ';' | ' ' | '\t' | '\n' | '\r' | '\u{c}' | '=')
}

fn is_space(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{c}')
}

fn pairs(content: &str) -> Vec<(&str, &str)> {
    let mut out = Vec::new();
    let mut rest = content;
    loop {
        rest = rest.trim_start_matches(|c: char| is_space(c) || c == ',' || c == ';' || c == '=');
        if rest.is_empty() {
            return out;
        }
        let end = rest.find(is_separator).unwrap_or(rest.len());
        let key = &rest[..end];
        rest = rest[end..].trim_start_matches(is_space);
        let mut value = "";
        if let Some(after) = rest.strip_prefix('=') {
            rest = after.trim_start_matches(is_space);
            let end = rest.find(is_separator).unwrap_or(rest.len());
            value = &rest[..end];
            rest = &rest[end..];
        }
        out.push((key, value));
    }
}

pub fn parse(content: &str) -> Meta {
    let mut meta = Meta::default();
    for (key, value) in pairs(content) {
        if key.eq_ignore_ascii_case("viewport-fit") {
            meta.fit = [Fit::Auto, Fit::Contain, Fit::Cover]
                .into_iter()
                .find(|fit| value.eq_ignore_ascii_case(fit.name()))
                .unwrap_or_default();
        } else if key.eq_ignore_ascii_case("interactive-widget") {
            meta.widget = [
                Widget::ResizesVisual,
                Widget::ResizesContent,
                Widget::OverlaysContent,
            ]
            .into_iter()
            .find(|widget| value.eq_ignore_ascii_case(widget.name()))
            .unwrap_or_default();
        }
    }
    meta
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_fit_and_widget() {
        let meta = parse(
            "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content",
        );
        assert_eq!(meta.fit, Fit::Cover);
        assert_eq!(meta.widget, Widget::ResizesContent);
        let meta = parse(" VIEWPORT-FIT = Contain ; interactive-widget = overlays-content");
        assert_eq!(meta.fit, Fit::Contain);
        assert_eq!(meta.widget, Widget::OverlaysContent);
        assert_eq!(parse("viewport-fit=covers").fit, Fit::Auto);
        assert_eq!(parse("interactive-widget").widget, Widget::ResizesVisual);
        assert_eq!(parse("").fit, Fit::Auto);
    }
}
