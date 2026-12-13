use nativium_core::generated::{
    Content, Item, ListStyle, expand, format, marker_text, parse_content,
};

#[test]
fn formats_counter_styles_like_chromium() {
    let cases = [
        (7, "decimal", "7"),
        (-3, "decimal", "-3"),
        (7, "decimal-leading-zero", "07"),
        (-7, "decimal-leading-zero", "-07"),
        (28, "lower-alpha", "ab"),
        (0, "lower-alpha", "0"),
        (3, "upper-latin", "C"),
        (24, "lower-greek", "ω"),
        (25, "lower-greek", "αα"),
        (1994, "upper-roman", "MCMXCIV"),
        (4000, "lower-roman", "4000"),
        (9, "lower-roman", "ix"),
        (2, "disc", "\u{2022}"),
        (2, "unknown-style", "2"),
    ];
    for (value, style, expected) in cases {
        assert_eq!(format(value, style), expected, "{value} {style}");
    }
    assert_eq!(marker_text(&ListStyle::Named("decimal".into()), 3), "3. ");
    assert_eq!(
        marker_text(&ListStyle::Named("square".into()), 3),
        "\u{25A0} "
    );
    assert_eq!(marker_text(&ListStyle::Text("> ".into()), 3), "> ");
}

#[test]
fn parses_content_lists() {
    assert_eq!(parse_content("none"), Some(Content::None));
    assert_eq!(parse_content("normal"), Some(Content::Normal));
    let Some(Content::Items(items, alt)) = parse_content(
        r#""a" attr(title) counter(x, upper-roman) counters(y, ".") open-quote / "alt""#,
    ) else {
        panic!("items");
    };
    assert_eq!(
        items,
        vec![
            Item::Text("a".into()),
            Item::Attr("title".into()),
            Item::Counter("x".into(), "upper-roman".into()),
            Item::Counters("y".into(), ".".into(), "decimal".into()),
            Item::OpenQuote,
        ]
    );
    assert_eq!(alt, Some(vec![Item::Text("alt".into())]));
    assert_eq!(parse_content("12px"), None);
}

#[test]
fn expands_the_list_style_shorthand() {
    let value = |input: &str| {
        expand(input).map(|pairs| {
            pairs
                .into_iter()
                .map(|(_, value)| value)
                .collect::<Vec<_>>()
        })
    };
    assert_eq!(
        value("none"),
        Some(vec!["none".into(), "outside".into(), "none".into()])
    );
    assert_eq!(
        value("square inside"),
        Some(vec!["square".into(), "inside".into(), "none".into()])
    );
    assert_eq!(
        value("none none"),
        Some(vec!["none".into(), "outside".into(), "none".into()])
    );
    assert_eq!(value("none none none"), None);
}
