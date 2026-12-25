use serde_json::{Value, json};
use url::Url;

type Headers = Vec<(String, String)>;

const MAX_REDIRECTS: u64 = 20;
const REFERRER_LIMIT: usize = 4096;
const SAFELISTED_METHODS: [&str; 3] = ["GET", "HEAD", "POST"];
const BODY_HEADERS: [&str; 4] = [
    "content-encoding",
    "content-language",
    "content-location",
    "content-type",
];
const POLICIES: [&str; 8] = [
    "no-referrer",
    "no-referrer-when-downgrade",
    "same-origin",
    "origin",
    "strict-origin",
    "origin-when-cross-origin",
    "strict-origin-when-cross-origin",
    "unsafe-url",
];

pub fn next(state: &str, status: u16, headers: &str) -> Option<String> {
    let mut flow = Flow::parse(state)?;
    let answer = header_list(&serde_json::from_str(headers).ok()?);
    if flow.is_preflight {
        flow.is_allowed_by(status, &answer)?;
        return Some(flow.request());
    }
    if flow.tainting == "cors" {
        flow.check_cors(&answer)?;
    }
    if !matches!(status, 301 | 302 | 303 | 307 | 308) || flow.redirect != "follow" {
        return None;
    }
    flow.follow(status, &answer)?;
    flow.taint()?;
    if flow.tainting == "cors" && flow.needs_preflight() {
        return Some(flow.preflight());
    }
    Some(flow.request())
}

struct Flow {
    is_preflight: bool,
    client: String,
    referrer: Option<Url>,
    policy: String,
    headers: Headers,
    extra: Headers,
    user_agent: Option<String>,
    url: Url,
    hops: u64,
    method: String,
    payload: Option<String>,
    tainting: String,
    is_tainted: bool,
    is_browser: bool,
    mode: String,
    credentials: String,
    redirect: String,
}

impl Flow {
    fn parse(state: &str) -> Option<Self> {
        let state: Value = serde_json::from_str(state).ok()?;
        let text = |name: &str| state[name].as_str().map(str::to_owned);
        let flag = |name: &str| state[name].as_bool().unwrap_or(false);
        Some(Self {
            is_preflight: flag("isPreflight"),
            client: text("client")?,
            referrer: text("referrer").and_then(|href| Url::parse(&href).ok()),
            policy: text("policy")?,
            headers: header_list(&state["headers"]),
            extra: header_list(&state["extra"]),
            user_agent: text("userAgent"),
            url: Url::parse(&text("url")?).ok()?,
            hops: state["hops"].as_u64()?,
            method: text("method")?,
            payload: text("payload"),
            tainting: text("tainting")?,
            is_tainted: flag("isTainted"),
            is_browser: flag("isBrowser"),
            mode: text("mode")?,
            credentials: text("credentials")?,
            redirect: text("redirect")?,
        })
    }

    fn origin(&self) -> &str {
        if self.is_tainted {
            "null"
        } else {
            &self.client
        }
    }

    fn check_cors(&self, answer: &Headers) -> Option<()> {
        let allowed = value_of(answer, "access-control-allow-origin")?;
        if allowed == "*" {
            return (self.credentials != "include").then_some(());
        }
        let is_allowed = allowed == self.origin()
            && (self.credentials != "include"
                || value_of(answer, "access-control-allow-credentials").as_deref() == Some("true"));
        is_allowed.then_some(())
    }

    fn unsafe_names(&self) -> Vec<String> {
        let (safe, mut names): (Vec<_>, Vec<_>) = self
            .headers
            .iter()
            .partition(|(name, value)| is_safelisted(name, value));
        if safe.iter().map(|(_, value)| value.len()).sum::<usize>() > 1024 {
            names.extend(safe);
        }
        let mut names: Vec<String> = names.into_iter().map(|(name, _)| name.clone()).collect();
        names.sort();
        names.dedup();
        names
    }

    fn needs_preflight(&self) -> bool {
        !SAFELISTED_METHODS.contains(&self.method.as_str()) || !self.unsafe_names().is_empty()
    }

    fn is_allowed_by(&self, status: u16, answer: &Headers) -> Option<()> {
        self.check_cors(answer)?;
        let has_wildcard =
            |list: &[String]| self.credentials != "include" && list.iter().any(|item| item == "*");
        let methods = list_of(answer, "access-control-allow-methods");
        let names: Vec<String> = list_of(answer, "access-control-allow-headers")
            .iter()
            .map(|name| name.to_lowercase())
            .collect();
        let is_method_allowed = SAFELISTED_METHODS.contains(&self.method.as_str())
            || methods.contains(&self.method)
            || has_wildcard(&methods);
        let are_names_allowed = self
            .unsafe_names()
            .iter()
            .all(|name| names.contains(name) || (name != "authorization" && has_wildcard(&names)));
        ((200..300).contains(&status) && is_method_allowed && are_names_allowed).then_some(())
    }

    fn follow(&mut self, status: u16, answer: &Headers) -> Option<()> {
        let mut next = self.url.join(&value_of(answer, "location")?).ok()?;
        if next.fragment().unwrap_or_default().is_empty() {
            next.set_fragment(self.url.fragment());
        }
        let origin = next.origin().ascii_serialization();
        let current = self.url.origin().ascii_serialization();
        let has_credentials = !next.username().is_empty() || next.password().is_some();
        if self.hops > MAX_REDIRECTS
            || !is_http(&next)
            || (has_credentials && (self.tainting == "cors" || origin != self.client))
        {
            return None;
        }
        let is_read = self.method == "GET" || self.method == "HEAD";
        if (self.method == "POST" && matches!(status, 301 | 302)) || (!is_read && status == 303) {
            self.method = "GET".into();
            self.payload = None;
            self.headers
                .retain(|(name, _)| !BODY_HEADERS.contains(&name.as_str()));
        }
        if let Some(policy) = list_of(answer, "referrer-policy")
            .iter()
            .rev()
            .map(|policy| policy.to_lowercase())
            .find(|policy| POLICIES.contains(&policy.as_str()))
        {
            self.policy = policy;
        }
        if origin != current {
            self.headers.retain(|(name, _)| name != "authorization");
            self.is_tainted |= current != self.client || self.mode == "no-cors";
        }
        self.url = next;
        self.hops += 1;
        Some(())
    }

    fn taint(&mut self) -> Option<()> {
        let is_same = self.url.origin().ascii_serialization() == self.client;
        if self.is_browser || (is_same && self.tainting == "basic") {
            return Some(());
        }
        self.tainting = match self.mode.as_str() {
            "same-origin" => return None,
            "no-cors" => "opaque".into(),
            _ => "cors".into(),
        };
        Some(())
    }

    fn referer(&self) -> Option<String> {
        let source = self.referrer.as_ref()?;
        let origin = format!("{}/", source.origin().ascii_serialization());
        let full = if source.as_str().len() > REFERRER_LIMIT {
            origin.clone()
        } else {
            source.to_string()
        };
        let is_same = source.origin() == self.url.origin();
        let is_downgrade = is_trustworthy(source) && !is_trustworthy(&self.url);
        match self.policy.as_str() {
            "no-referrer" => None,
            "origin" => Some(origin),
            "unsafe-url" => Some(full),
            "same-origin" => is_same.then_some(full),
            "origin-when-cross-origin" => Some(if is_same { full } else { origin }),
            "no-referrer-when-downgrade" => (!is_downgrade).then_some(full),
            "strict-origin" => (!is_downgrade).then_some(origin),
            _ if is_same => Some(full),
            _ => (!is_downgrade).then_some(origin),
        }
    }

    fn preflight(mut self) -> String {
        self.is_preflight = true;
        let mut headers: Headers = vec![
            ("accept".into(), "*/*".into()),
            ("access-control-request-method".into(), self.method.clone()),
            ("origin".into(), self.origin().into()),
        ];
        let names = self.unsafe_names();
        if !names.is_empty() {
            headers.push(("access-control-request-headers".into(), names.join(",")));
        }
        if let Some(referer) = self.referer() {
            headers.push(("referer".into(), referer));
        }
        self.hop("OPTIONS", headers, None, false)
    }

    fn request(mut self) -> String {
        self.is_preflight = false;
        let mut headers = self.headers.clone();
        let referer = self.referer();
        if let Some(referer) = &referer {
            set(&mut headers, "referer", referer);
        }
        for (name, value) in &self.extra {
            set(&mut headers, name, value);
        }
        self.referrer = referer.and_then(|href| Url::parse(&href).ok());
        if self.tainting == "cors" || (self.method != "GET" && self.method != "HEAD") {
            set(&mut headers, "origin", self.origin());
        }
        let has_credentials = self.credentials == "include"
            || (self.credentials == "same-origin" && self.tainting == "basic");
        let method = self.method.clone();
        self.hop(&method, headers, self.payload.as_deref(), has_credentials)
    }

    fn hop(
        &self,
        method: &str,
        mut headers: Headers,
        body: Option<&str>,
        has_credentials: bool,
    ) -> String {
        if let Some(user_agent) = &self.user_agent
            && value_of(&headers, "user-agent").is_none()
        {
            headers.push(("user-agent".into(), user_agent.clone()));
        }
        json!({
            "method": method,
            "url": self.url.as_str(),
            "headers": headers,
            "body": body,
            "hasCredentials": has_credentials,
            "state": self.state(),
        })
        .to_string()
    }

    fn state(&self) -> String {
        json!({
            "isPreflight": self.is_preflight,
            "client": self.client,
            "referrer": self.referrer.as_ref().map(Url::as_str),
            "policy": self.policy,
            "headers": self.headers,
            "extra": self.extra,
            "userAgent": self.user_agent,
            "url": self.url.as_str(),
            "hops": self.hops,
            "method": self.method,
            "payload": self.payload,
            "tainting": self.tainting,
            "isTainted": self.is_tainted,
            "isBrowser": self.is_browser,
            "mode": self.mode,
            "credentials": self.credentials,
            "redirect": self.redirect,
        })
        .to_string()
    }
}

fn header_list(value: &Value) -> Headers {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|pair| {
            Some((
                pair[0].as_str()?.to_lowercase(),
                pair[1].as_str()?.to_owned(),
            ))
        })
        .collect()
}

fn value_of(headers: &Headers, name: &str) -> Option<String> {
    let values: Vec<&str> = headers
        .iter()
        .filter(|(key, _)| key == name)
        .map(|(_, value)| value.trim())
        .collect();
    (!values.is_empty()).then(|| values.join(", "))
}

fn list_of(headers: &Headers, name: &str) -> Vec<String> {
    value_of(headers, name)
        .unwrap_or_default()
        .split(',')
        .map(|item| item.trim().to_owned())
        .filter(|item| !item.is_empty())
        .collect()
}

fn set(headers: &mut Headers, name: &str, value: &str) {
    headers.retain(|(key, _)| key != name);
    headers.push((name.to_owned(), value.to_owned()));
}

fn is_http(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

fn is_trustworthy(url: &Url) -> bool {
    if url.scheme() == "https" {
        return true;
    }
    match url.host() {
        Some(url::Host::Domain(host)) => host == "localhost" || host.ends_with(".localhost"),
        Some(url::Host::Ipv4(address)) => address.is_loopback(),
        Some(url::Host::Ipv6(address)) => address.is_loopback(),
        None => false,
    }
}

fn is_safelisted(name: &str, value: &str) -> bool {
    let has_unsafe_byte = || {
        value.chars().any(|character| {
            character == '\u{7f}'
                || (character < ' ' && character != '\t')
                || "\"():<>?@[\\]{}".contains(character)
        })
    };
    if value.encode_utf16().count() > 128 {
        return false;
    }
    match name {
        "accept" => !has_unsafe_byte(),
        "accept-language" | "content-language" => value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || " *,-.;=".contains(character)),
        "content-type" => {
            let essence = value.split(';').next().unwrap_or_default().trim();
            !has_unsafe_byte()
                && matches!(
                    essence.to_lowercase().as_str(),
                    "application/x-www-form-urlencoded" | "multipart/form-data" | "text/plain"
                )
        }
        "range" => value
            .strip_prefix("bytes=")
            .and_then(|range| range.split_once('-'))
            .is_some_and(|(start, end)| {
                let is_digits = |text: &str| text.bytes().all(|byte| byte.is_ascii_digit());
                !start.is_empty() && is_digits(start) && is_digits(end)
            }),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(changes: Value) -> String {
        let mut state = json!({
            "isPreflight": false,
            "client": "https://app.test",
            "referrer": "https://app.test/page",
            "policy": "strict-origin-when-cross-origin",
            "headers": [["content-type", "application/json"], ["authorization", "secret"]],
            "extra": [],
            "userAgent": "agent",
            "url": "https://app.test/first",
            "hops": 1,
            "method": "POST",
            "payload": "e30=",
            "tainting": "basic",
            "isTainted": false,
            "isBrowser": false,
            "mode": "cors",
            "credentials": "same-origin",
            "redirect": "follow",
        });
        for (name, value) in changes.as_object().unwrap() {
            state[name] = value.clone();
        }
        state.to_string()
    }

    fn step(changes: Value, status: u16, headers: Value) -> Option<Value> {
        let next = next(&state(changes), status, &headers.to_string())?;
        Some(serde_json::from_str(&next).unwrap())
    }

    fn header(hop: &Value, name: &str) -> Option<String> {
        value_of(&header_list(&hop["headers"]), name)
    }

    #[test]
    fn ends_with_an_answer_that_is_not_a_redirect() {
        assert_eq!(step(json!({}), 200, json!([])), None);
        assert_eq!(next("not json", 200, "[]"), None);
    }

    #[test]
    fn follows_a_redirect_to_another_origin_through_its_preflight() {
        let there = json!([["Location", "https://other.test/last"]]);
        let asked = step(json!({}), 307, there).unwrap();
        assert_eq!(asked["method"], "OPTIONS");
        assert_eq!(asked["body"], Value::Null);
        assert_eq!(asked["hasCredentials"], false);
        assert_eq!(
            header(&asked, "access-control-request-headers").as_deref(),
            Some("content-type")
        );
        let state = asked["state"].as_str().unwrap();
        let answer = |allowed: &str| {
            json!([
                ["access-control-allow-origin", "https://app.test"],
                ["access-control-allow-headers", allowed],
            ])
            .to_string()
        };
        assert_eq!(next(state, 204, &answer("x-other")), None);
        assert_eq!(next(state, 404, &answer("content-type")), None);
        assert_eq!(next(state, 204, "[]"), None);
        let sent = next(state, 204, &answer("content-type")).unwrap();
        let sent: Value = serde_json::from_str(&sent).unwrap();
        assert_eq!(sent["method"], "POST");
        assert_eq!(sent["body"], "e30=");
        assert_eq!(sent["hasCredentials"], false);
        assert_eq!(header(&sent, "authorization"), None);
        assert_eq!(
            header(&sent, "referer").as_deref(),
            Some("https://app.test/")
        );
        assert_eq!(header(&sent, "user-agent").as_deref(), Some("agent"));
    }

    #[test]
    fn a_wildcard_never_covers_credentials_or_authorization() {
        let asked = json!({
            "isPreflight": true,
            "tainting": "cors",
            "url": "https://other.test/first",
        });
        let any = json!([
            ["access-control-allow-origin", "*"],
            ["access-control-allow-headers", "*"],
        ]);
        assert_eq!(step(asked.clone(), 204, any.clone()), None);
        let mut plain = asked;
        plain["headers"] = json!([["x-a", "1"]]);
        assert!(step(plain.clone(), 204, any.clone()).is_some());
        plain["credentials"] = json!("include");
        assert_eq!(step(plain, 204, any), None);
    }

    #[test]
    fn stops_after_twenty_redirects_and_outside_http() {
        let there = json!([["location", "/again"]]);
        assert!(step(json!({ "hops": 20 }), 307, there.clone()).is_some());
        assert_eq!(step(json!({ "hops": 21 }), 307, there), None);
        assert_eq!(
            step(json!({}), 307, json!([["location", "file:///x"]])),
            None
        );
    }
}
