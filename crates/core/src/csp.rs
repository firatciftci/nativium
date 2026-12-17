use url::Url;

pub const BLOCKED: u32 = 1;
pub const VIOLATED: u32 = 2;

pub fn check(policy: &str, directive: &str, href: &str) -> u32 {
    if href == crate::parts::BROKEN_IMAGE
        || crate::capability::is_icon(href)
        || crate::script_fonts::id(href).is_some()
    {
        return 0;
    }
    let mut lines = policy.lines();
    let own = lines.next().and_then(|line| Url::parse(line).ok());
    let Ok(url) = Url::parse(href) else {
        return 0;
    };
    let mut flags = 0;
    for line in lines {
        let mut words = line.split(' ');
        let disposition = words.next();
        if words.next() != Some(directive) {
            continue;
        }
        if words.any(|source| is_source_match(source, &url, own.as_ref())) {
            continue;
        }
        flags |= VIOLATED;
        if disposition == Some("E") {
            flags |= BLOCKED;
        }
    }
    flags
}

fn is_network(scheme: &str) -> bool {
    matches!(scheme, "http" | "https" | "ws" | "wss")
}

fn port_of(url: &Url) -> String {
    match url.port() {
        Some(port) => port.to_string(),
        None => match url.scheme() {
            "http" | "ws" => "80".into(),
            "https" | "wss" => "443".into(),
            _ => String::new(),
        },
    }
}

fn is_scheme_match(expected: &str, actual: &str) -> bool {
    expected == actual
        || match expected {
            "http" => actual == "https",
            "ws" => matches!(actual, "wss" | "http" | "https"),
            "wss" => actual == "https",
            _ => false,
        }
}

fn is_host_match(pattern: &str, host: &str) -> bool {
    if pattern == "*" {
        return true;
    }
    let lower = pattern.to_ascii_lowercase();
    let expected = lower.strip_suffix('.').unwrap_or(&lower);
    match expected.strip_prefix('*') {
        Some(rest) if rest.starts_with('.') => host.ends_with(rest) && host != &rest[1..],
        _ => host == expected,
    }
}

fn is_port_match(port: Option<&str>, url: &Url) -> bool {
    let Some(port) = port else {
        return url.port().is_none();
    };
    if port == "*" {
        return true;
    }
    let actual = port_of(url);
    port == actual || (port == "80" && actual == "443" && matches!(url.scheme(), "https" | "wss"))
}

fn decoded(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = text.get(index + 1..index + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn is_path_match(path: Option<&str>, url: &Url) -> bool {
    let Some(path) = path.filter(|path| !path.is_empty() && *path != "/") else {
        return true;
    };
    let (Some(expected), Some(actual)) = (decoded(path), decoded(url.path())) else {
        return false;
    };
    if expected.ends_with('/') {
        actual.starts_with(&expected)
    } else {
        actual == expected
    }
}

fn is_self_match(url: &Url, own: Option<&Url>) -> bool {
    let Some(own) = own else {
        return false;
    };
    if !is_network(own.scheme()) || url.host_str() != own.host_str() {
        return false;
    }
    let is_upgrade = match own.scheme() {
        "http" => matches!(url.scheme(), "https" | "ws" | "wss"),
        "https" => url.scheme() == "wss",
        _ => false,
    };
    if url.scheme() != own.scheme() && !is_upgrade {
        return false;
    }
    let port = port_of(url);
    let own_port = port_of(own);
    port == own_port
        || (url.port().is_none() && own.port().is_none())
        || (own_port == "80" && port == "443")
}

fn is_scheme_source(source: &str) -> bool {
    let Some(name) = source.strip_suffix(':') else {
        return false;
    };
    let mut chars = name.chars();
    chars
        .next()
        .is_some_and(|first| first.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
}

struct HostSource<'a> {
    scheme: Option<&'a str>,
    host: &'a str,
    port: Option<&'a str>,
    path: Option<&'a str>,
}

fn is_label(label: &str) -> bool {
    !label.is_empty() && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn is_host_pattern(host: &str) -> bool {
    if host == "*" {
        return true;
    }
    let bare = host.strip_prefix("*.").unwrap_or(host);
    let bare = bare.strip_suffix('.').unwrap_or(bare);
    bare.split('.').all(is_label)
}

fn host_source(source: &str) -> Option<HostSource<'_>> {
    let (scheme, rest) = match source.split_once("://") {
        Some((scheme, rest)) => {
            if !is_scheme_source(&format!("{scheme}:")) {
                return None;
            }
            (Some(scheme), rest)
        }
        None => (None, source),
    };
    let end = rest.find([':', '/']).unwrap_or(rest.len());
    let (host, rest) = rest.split_at(end);
    if !is_host_pattern(host) {
        return None;
    }
    let (port, rest) = match rest.strip_prefix(':') {
        Some(after) => {
            let end = after.find('/').unwrap_or(after.len());
            let (port, rest) = after.split_at(end);
            if port != "*" && (port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit())) {
                return None;
            }
            (Some(port), rest)
        }
        None => (None, rest),
    };
    if !rest.is_empty()
        && (!rest.starts_with('/')
            || rest
                .chars()
                .any(|c| c.is_whitespace() || c == ',' || c == ';'))
    {
        return None;
    }
    Some(HostSource {
        scheme,
        host,
        port,
        path: (!rest.is_empty()).then_some(rest),
    })
}

fn is_source_match(source: &str, url: &Url, own: Option<&Url>) -> bool {
    let lower = source.to_ascii_lowercase();
    if lower == "'self'" {
        return is_self_match(url, own);
    }
    if lower == "*" {
        return is_network(url.scheme()) || own.is_some_and(|own| own.scheme() == url.scheme());
    }
    if is_scheme_source(source) {
        return is_scheme_match(&lower[..lower.len() - 1], url.scheme());
    }
    if source.starts_with('\'') {
        return false;
    }
    let Some(parsed) = host_source(source) else {
        return false;
    };
    if !is_network(url.scheme()) {
        return false;
    }
    match parsed.scheme {
        Some(scheme) => {
            if !is_scheme_match(&scheme.to_ascii_lowercase(), url.scheme()) {
                return false;
            }
        }
        None => {
            if let Some(own) = own
                && !is_scheme_match(own.scheme(), url.scheme())
                && !(is_network(own.scheme()) && is_network(url.scheme()))
            {
                return false;
            }
        }
    }
    is_host_match(parsed.host, url.host_str().unwrap_or(""))
        && is_port_match(parsed.port, url)
        && is_path_match(parsed.path, url)
}

#[cfg(test)]
mod tests {
    use super::*;

    const POLICY: &str = "https://app.test/page\nE font-src 'self' https://fonts.example/allowed/ data:\nR img-src *.cdn.test:8443\nE img-src 'none'";

    #[test]
    fn allows_and_blocks_fonts_by_source_list() {
        assert_eq!(check(POLICY, "font-src", "https://app.test/a.woff2"), 0);
        assert_eq!(
            check(POLICY, "font-src", "https://fonts.example/allowed/b.woff2"),
            0
        );
        assert_eq!(check(POLICY, "font-src", "data:font/woff2;base64,AA"), 0);
        assert_eq!(
            check(POLICY, "font-src", "https://fonts.example/other/b.woff2"),
            BLOCKED | VIOLATED
        );
        assert_eq!(
            check(POLICY, "font-src", "http://app.test/a.woff2"),
            BLOCKED | VIOLATED
        );
        assert_eq!(check(POLICY, "media-src", "https://else.test/a.mp4"), 0);
    }

    #[test]
    fn exempts_the_capability_icons_only() {
        let icon = crate::capability::icon_url(crate::capability::LOCATION, "rgb(26, 115, 232)", 1);
        assert!(crate::capability::is_icon(&icon));
        assert_eq!(check(POLICY, "img-src", &icon), 0);
        let forged = icon.replace("%3C/svg%3E", "%3Cimage/%3E%3C/svg%3E");
        assert_eq!(check(POLICY, "img-src", &forged), BLOCKED | VIOLATED);
    }

    #[test]
    fn exempts_the_broken_image_icon() {
        assert_eq!(check(POLICY, "img-src", crate::parts::BROKEN_IMAGE), 0);
        assert_eq!(
            check(POLICY, "img-src", "data:image/png;base64,AA"),
            BLOCKED | VIOLATED
        );
    }

    #[test]
    fn reports_without_blocking_for_report_only_policies() {
        assert_eq!(
            check(POLICY, "img-src", "https://x.cdn.test:8443/a.png"),
            BLOCKED | VIOLATED
        );
        assert_eq!(
            check(
                "https://app.test/\nR img-src *.cdn.test:8443",
                "img-src",
                "https://x.cdn.test:8443/a.png"
            ),
            0
        );
        assert_eq!(
            check(
                "https://app.test/\nR img-src *.cdn.test:8443",
                "img-src",
                "https://cdn.test:8443/a.png"
            ),
            VIOLATED
        );
    }

    #[test]
    fn matches_ports_paths_and_upgrades_as_chromium() {
        let own = Url::parse("http://app.test/").ok();
        let at = |href: &str| Url::parse(href).unwrap();
        assert!(is_source_match(
            "'self'",
            &at("https://app.test/x"),
            own.as_ref()
        ));
        assert!(is_source_match(
            "app.test",
            &at("https://app.test/x"),
            own.as_ref()
        ));
        assert!(!is_source_match(
            "app.test",
            &at("https://app.test:444/x"),
            own.as_ref()
        ));
        assert!(is_source_match(
            "app.test:*",
            &at("https://app.test:444/x"),
            own.as_ref()
        ));
        assert!(is_source_match(
            "http://app.test:80",
            &at("https://app.test/x"),
            own.as_ref()
        ));
        assert!(is_source_match(
            "app.test/a%20b/",
            &at("https://app.test/a%20b/c"),
            own.as_ref()
        ));
        assert!(!is_source_match(
            "app.test/a/b",
            &at("https://app.test/a/bc"),
            own.as_ref()
        ));
        assert!(!is_source_match(
            "*.app.test",
            &at("https://app.test/"),
            own.as_ref()
        ));
        assert!(is_source_match(
            "*.app.test.",
            &at("https://a.app.test/"),
            own.as_ref()
        ));
        assert!(!is_source_match(
            "app.test/%zz",
            &at("https://app.test/%zz"),
            own.as_ref()
        ));
        assert!(is_source_match(
            "*",
            &at("https://else.test/"),
            own.as_ref()
        ));
        assert!(!is_source_match(
            "*",
            &at("data:font/woff2,AA"),
            own.as_ref()
        ));
        assert!(is_source_match(
            "HTTPS:",
            &at("https://else.test/"),
            own.as_ref()
        ));
        assert!(!is_source_match(
            "'none'",
            &at("https://app.test/"),
            own.as_ref()
        ));
    }
}
