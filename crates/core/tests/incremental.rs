use nativium_core::ffi::Frames;
use nativium_core::layout::{RenderNode, SYNTHETIC};
use nativium_core::style::Env;
use nativium_core::text::Ahem;
use nativium_core::tree::{BODY, Kind, PSEUDO, is_pseudo};
use nativium_core::{Core, op};
use std::collections::{BTreeMap, BTreeSet};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicUsize, Ordering};

const SVG: &str = "http://www.w3.org/2000/svg";

const ROOTS: u32 = 100_000;

const RULES: &str = "
    :root { --gap: 4px; font-size: 16px }
    .a { color: red; padding: var(--gap) }
    .b { font-size: 2em; --gap: 9px }
    .a .c { margin-left: 3px }
    .b > .c { margin-top: 1em }
    p:empty { height: 13px }
    .x:active .c { opacity: 0.5 }
    .x:focus-within { padding-left: 7px }
    input:focus { outline: none; width: 20px }
    .wide { font-size: 3rem }
    .e .c { margin-bottom: 2px }
    .hide { display: none }
    .inl { display: inline }
    .flex { display: flex; gap: 3px }
    .abs { position: absolute; top: 5px }
    .rtl { direction: rtl }
    .sup { vertical-align: super; font-size: 10px }
    .ib { display: inline-block; padding: 2px }
    .pw { white-space: pre-wrap }
    .j { text-align: justify; width: 90px }
    .clip { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; width: 50px }
    .box { padding: 0 3px; border: 1px solid; margin: 0 2px }
    .pct { width: 60%; text-indent: 5% }
    .vw { width: 30vw }
    .rel { position: relative; left: 2px }
    .z { position: relative; z-index: 2 }
    .neg { position: relative; z-index: -1; top: 3px }
    .fade { opacity: 0.5 }
    .turn { transform: rotate(3deg) }
    .deep { perspective: 100px }
    .tilt { transform: rotateY(20deg) }
    @media (width < 360px) { .d { padding-left: 11px } }
";

const SHEETS: [&str; 15] = [
    ".c + .c { border-top: 1px solid } li:first-child { height: 11px } li:last-child { height: 14px }",
    ".a ~ .d { width: 50px } li:nth-child(2n) { height: 12px } div:nth-last-child(3n) { padding-top: 2px }",
    ".b + .d .c { margin-right: 6px } li:first-child .c { width: 9px }",
    "div:has(> .x) { padding-left: 7px } .a:has(.e) .c { width: 13px } li:has(+ .b) { height: 15px } :has(> input:last-child) ~ p { margin-left: 3px } p:has(span:empty) { padding-top: 5px }",
    "[data-on] .c { margin-left: 4px } .a > [data-on=y] { width: 21px } [data-on] + .b { height: 17px } :is(.e, [data-on]) .d { padding-top: 3px } li:not(.a) > .c { opacity: 0.7 } .d:where(:not([data-on])) ~ .e .c { width: 8px } #i .c { margin-top: 5px } .d { padding-left: inherit } :nth-child(odd of [data-on], .b) { padding-bottom: 6px } .e:nth-last-child(1 of .d) .c { height: 11px }",
    ".a::part(p) { width: 11px } ::part(p) { margin-right: 2px } .b ::part(p) { height: 6px }",
    ".x .c { padding-top: 3px } [data-on]::part(p) { margin-left: 4px } [slot] { width: 15px }",
    ".b { overflow: scroll; height: 40px; width: 120px } .fade { position: sticky; top: 0 } .z { position: fixed; top: 30px; left: 10px } li { border-radius: 30%; height: 8px } p { height: 6px }",
    ".deep { transform-style: preserve-3d; transform: rotateX(20deg) } .c { overflow: scroll; height: 50px; touch-action: none } .abs { z-index: 3 } .e { visibility: hidden } .a { visibility: visible } .turn { transform-style: preserve-3d }",
    "span { border-radius: 8px; pointer-events: none } .c { pointer-events: auto; clip-path: inset(3px 10px) } .flex { overflow: clip; corner-shape: scoop; border-radius: 20px } .x { resize: both; overflow: auto; width: 100px; height: 60px } .rel { transform: scale(0.5) translateX(10px) } .vw { position: absolute; clip: rect(0, 40px, 10px, 0) }",
    ".x { anchor-name: --a } .abs { position: absolute; position-anchor: --a; top: anchor(bottom); left: anchor(left) } .d, .b { overflow: scroll; height: 60px } .ib { columns: 2 } .pw { writing-mode: vertical-rl } .e { display: contents; touch-action: pan-x }",
    ".a { touch-action: pan-x } .x { touch-action: none } .e { pointer-events: none } .d { pointer-events: auto; border-radius: 40% } .b { overflow: scroll; height: 40px } li { corner-shape: bevel; border-radius: 9px }",
    ".c { clip-path: circle(40%) } .box { overflow: hidden; resize: both; height: 30px } .z { position: sticky; top: 3px } .abs { position: fixed; touch-action: pan-y } .d { visibility: hidden } .e { display: contents; touch-action: none } p { height: 14px; overflow: clip }",
    "div, p { width: 90%; min-height: 9px } .a { perspective: 70px; padding-left: 3.3px } .b { perspective: none; margin-top: 2.7px } .c, .x { transform: rotateY(40deg) scale(0.9) } .d { transform: scale(1.3) } .e { transform-style: preserve-3d; transform: rotateX(20deg) }",
    "svg { position: fixed; z-index: 9; left: 0; top: 0; width: 390px; height: 260px } [data-on] { pointer-events: none } [data-on=i] { pointer-events: all; touch-action: none } .b { fill: none } .c { transform: translate(60px, 20px) } .x { pointer-events: stroke; stroke: red; stroke-width: 9px } .d { opacity: 0.4 } .e { touch-action: none } svg.hide, svg .hide { display: block }",
];

const DRAWING: &str = r##"
    add <svg viewBox="0 0 390 260"> 2 to 1
    add <rect width="150" height="120"> 3 to 2
    add <g> 4 to 2
    add <circle id="one" cx="240" r="60"> 5 to 4
    add <foreignObject x="100" width="120" height="90"> 6 to 2
    add <div> 7 to 6
    add text "inside" 8 to 7
    add <ellipse cx="300" rx="80" ry="60"> 9 to 2
    add <g> 10 to 2
    add <foreignObject x="10" y="90" width="80" height="60"> 11 to 10
    add <div> 12 to 11
    add text "inside" 13 to 12
    add <svg viewBox="0 0 390 260"> 14 to 1
    add <use href="#one"> 15 to 14
"##;

const SHADOW: &str = "
    :host { padding-top: 3px }
    :host(.a) { margin-left: 5px }
    :host(.x) .c { width: 7px }
    :host([data-on]) span { height: 8px }
    ::slotted(.c) { height: 9px }
    ::slotted(*) { padding-left: 1px }
    ::slotted([data-on]) { margin-top: 2px }
    .c { border-left: 2px solid }
    span { color: blue }
    :host-context(.b) span { margin-top: 4px }
    :host-context([data-on]) .c { padding-bottom: 3px }
";

const CLASSES: [&str; 34] = [
    "a", "b", "c", "d", "e", "x", "wide", "a c", "b x", "e c", "hide", "inl", "flex", "abs",
    "inl c", "inl rtl", "inl sup", "ib", "pw", "j", "clip", "inl box", "pct", "vw", "rel", "z",
    "neg", "fade", "turn", "deep", "tilt", "rel a", "z c", "",
];

#[derive(Clone, Debug)]
enum Step {
    Add {
        id: u32,
        parent: u32,
        tag: String,
        attrs: Vec<(String, String)>,
        before: Option<u32>,
    },
    Text(u32, u32, String),
    Attach(u32, u32),
    Attr(u32, String, Option<String>),
    SetText(u32, String),
    State(u32, u32),
    Remove(u32),
    Press(Option<u32>),
    Width(f32),
    Update,
}

impl std::fmt::Display for Step {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Add {
                id,
                parent,
                tag,
                attrs,
                before,
            } => {
                write!(out, "add <{tag}")?;
                for (name, value) in attrs {
                    write!(out, " {name}={value:?}")?;
                }
                write!(out, "> {id} to {parent}")?;
                before.map_or(Ok(()), |before| write!(out, " before {before}"))
            }
            Self::Text(id, parent, value) => write!(out, "add text {value:?} {id} to {parent}"),
            Self::Attach(host, root) => write!(out, "attach shadow root {root} to {host}"),
            Self::Attr(id, name, Some(value)) => write!(out, "set {name}={value:?} on {id}"),
            Self::Attr(id, name, None) => write!(out, "remove {name} from {id}"),
            Self::SetText(id, value) => write!(out, "set text {id} to {value:?}"),
            Self::State(id, state) => write!(out, "set state {state} on {id}"),
            Self::Remove(id) => write!(out, "remove {id}"),
            Self::Press(id) => write!(out, "press {id:?}"),
            Self::Width(width) => write!(out, "set the width to {width}"),
            Self::Update => write!(out, "update"),
        }
    }
}

fn step(line: &str) -> Step {
    let mut words: Vec<String> = Vec::new();
    for (at, part) in line.split('"').enumerate() {
        if at % 2 == 1 {
            words.push(part.to_owned());
        } else {
            words.extend(part.split_whitespace().map(str::to_owned));
        }
    }
    let words: Vec<&str> = words.iter().map(String::as_str).collect();
    let id = |word: &str| word.parse::<u32>().expect("a node");
    match words[..] {
        ["update"] => Step::Update,
        ["remove", node] => Step::Remove(id(node)),
        ["remove", name, "from", node] => Step::Attr(id(node), name.to_owned(), None),
        ["set", "the", "width", "to", width] => Step::Width(width.parse().expect("a width")),
        ["set", "text", node, "to", value] => Step::SetText(id(node), value.to_owned()),
        ["set", "state", state, "on", node] => Step::State(id(node), id(state)),
        ["set", name, value, "on", node] => Step::Attr(
            id(node),
            name.trim_end_matches('=').to_owned(),
            Some(value.to_owned()),
        ),
        ["attach", "shadow", "root", root, "to", host] => Step::Attach(id(host), id(root)),
        ["add", "text", value, node, "to", parent] => {
            Step::Text(id(node), id(parent), value.to_owned())
        }
        ["add", ref rest @ ..] => {
            let end = rest
                .iter()
                .position(|word| word.ends_with('>'))
                .expect("the end of a tag");
            let (tag, place) = rest.split_at(end + 1);
            let attrs = tag[1..]
                .as_chunks::<2>()
                .0
                .iter()
                .map(|[name, value]| (name.trim_end_matches('=').to_owned(), (*value).to_owned()))
                .collect();
            Step::Add {
                id: id(place[0]),
                parent: id(place[2]),
                tag: tag[0].trim_matches(['<', '>']).to_owned(),
                attrs,
                before: place.get(4).map(|before| id(before)),
            }
        }
        _ => panic!("{line} isn't a step"),
    }
}

#[derive(Default)]
struct Batch {
    words: Vec<u32>,
    strings: Vec<String>,
}

impl Batch {
    fn string(&mut self, value: &str) -> u32 {
        self.strings.push(value.to_owned());
        (self.strings.len() - 1) as u32
    }
}

struct Page {
    core: Core,
    frames: Frames,
    parents: BTreeMap<u32, u32>,
    texts: BTreeSet<u32>,
    svg: BTreeSet<u32>,
    hosts: Vec<(u32, u32)>,
    batch: Batch,
    batches: Vec<(Batch, Option<Option<u32>>)>,
    width: f32,
    patched: u32,
}

fn env(width: f32) -> Env {
    Env {
        width,
        height: 800.0,
        ..Env::default()
    }
}

impl Page {
    fn new(sheet: &str) -> Self {
        let mut page = Self {
            core: Core::new(Box::new(Ahem)),
            frames: Frames::default(),
            parents: BTreeMap::new(),
            texts: BTreeSet::new(),
            svg: BTreeSet::new(),
            hosts: Vec::new(),
            batch: Batch::default(),
            batches: Vec::new(),
            width: 400.0,
            patched: 0,
        };
        page.core.set_env(env(400.0));
        let css = page.batch.string(sheet);
        page.batch.words.extend([op::ADD_SHEET, 1, css]);
        page.flush(None);
        page
    }

    fn is_attached(&self, mut id: u32) -> bool {
        while id != BODY {
            let Some(&parent) = self.parents.get(&id) else {
                return false;
            };
            id = parent;
        }
        true
    }

    fn flush(&mut self, press: Option<Option<u32>>) {
        let batch = std::mem::take(&mut self.batch);
        self.core
            .apply(&batch.words, &batch.strings)
            .expect("the page accepts its changes");
        if let Some(target) = press {
            self.core.press(target);
        }
        self.batches.push((batch, press));
    }

    fn step(&mut self, step: &Step) {
        match step {
            Step::Add {
                id,
                parent,
                tag,
                attrs,
                before,
            } => {
                if !self.is_attached(*parent) || self.texts.contains(parent) {
                    return;
                }
                let name = self.batch.string(tag);
                if tag == "svg" || self.svg.contains(parent) {
                    let namespace = self.batch.string(SVG);
                    self.batch
                        .words
                        .extend([op::CREATE_ELEMENT_NS, *id, name, namespace]);
                    if tag != "foreignObject" {
                        self.svg.insert(*id);
                    }
                } else {
                    self.batch.words.extend([op::CREATE_ELEMENT, *id, name]);
                }
                for (name, value) in attrs {
                    let (name, value) = (self.batch.string(name), self.batch.string(value));
                    self.batch.words.extend([op::SET_ATTR, *id, name, value]);
                }
                let before = before.filter(|before| self.parents.get(before) == Some(parent));
                self.batch
                    .words
                    .extend([op::INSERT, *parent, *id, before.unwrap_or(op::NONE)]);
                self.parents.insert(*id, *parent);
            }
            Step::Text(id, parent, value) => {
                if self.is_attached(*parent) && !self.texts.contains(parent) {
                    let value = self.batch.string(value);
                    self.batch.words.extend([
                        op::CREATE_TEXT,
                        *id,
                        value,
                        op::INSERT,
                        *parent,
                        *id,
                        op::NONE,
                    ]);
                    self.parents.insert(*id, *parent);
                    self.texts.insert(*id);
                }
            }
            Step::Attach(host, root) => {
                let is_host = self.hosts.iter().any(|&(other, _)| other == *host);
                if *host != BODY && self.is_attached(*host) && !is_host {
                    let css = self.batch.string(SHADOW);
                    self.batch.words.extend([
                        op::ATTACH_SHADOW,
                        *host,
                        *root,
                        op::ADD_SCOPED_SHEET,
                        10_000 + root,
                        css,
                        *root,
                    ]);
                    self.parents.insert(*root, *host);
                    self.hosts.push((*host, *root));
                }
            }
            Step::Attr(id, name, value) => {
                if *id != BODY && self.is_attached(*id) {
                    let name = self.batch.string(name);
                    if let Some(value) = value {
                        let value = self.batch.string(value);
                        self.batch.words.extend([op::SET_ATTR, *id, name, value]);
                    } else {
                        self.batch.words.extend([op::REMOVE_ATTR, *id, name]);
                    }
                }
            }
            Step::SetText(id, value) => {
                if self.is_attached(*id) {
                    let value = self.batch.string(value);
                    self.batch.words.extend([op::SET_TEXT, *id, value]);
                }
            }
            Step::State(id, state) => {
                if *id != BODY && self.is_attached(*id) {
                    self.batch.words.extend([op::SET_STATE, *id, *state]);
                }
            }
            Step::Remove(id) => {
                if *id != BODY && self.is_attached(*id) {
                    self.batch.words.extend([op::REMOVE, *id]);
                    self.parents.remove(id);
                }
            }
            Step::Press(id) => self.flush(Some(id.filter(|&id| self.is_attached(id)))),
            Step::Width(width) => {
                self.flush(None);
                self.width = *width;
                self.core.set_env(env(*width));
            }
            Step::Update => {
                self.flush(None);
                self.assign_slots();
                self.flush(None);
                self.core.update();
                self.frames.collect(&mut self.core);
                self.core.accessibility_changes();
                let stats = self.core.take_stats();
                self.patched += u32::from(stats.laid_out > 0 && stats.full == 0);
            }
        }
    }

    fn assign_slots(&mut self) {
        let tree = self.core.tree();
        for &(host, root) in &self.hosts {
            if !self.is_attached(host) {
                continue;
            }
            let mut slots = Vec::new();
            let mut stack = vec![root];
            while let Some(id) = stack.pop() {
                if tree
                    .element(id)
                    .is_some_and(|element| element.tag == "slot")
                {
                    slots.push(id);
                }
                let start = stack.len();
                stack.extend(tree.dom_children(id));
                stack[start..].reverse();
            }
            let mut taken = BTreeSet::new();
            for slot in slots {
                let name = tree
                    .element(slot)
                    .and_then(|element| element.attr("name"))
                    .unwrap_or("");
                self.batch.words.extend([op::ASSIGN_SLOT, slot, op::NONE]);
                if !taken.insert(name) {
                    continue;
                }
                for child in tree.dom_children(host) {
                    let wanted = match &tree.node(child).kind {
                        Kind::Element(element) => element.attr("slot").unwrap_or(""),
                        _ => "",
                    };
                    if wanted == name {
                        self.batch.words.extend([op::ASSIGN_SLOT, slot, child]);
                    }
                }
            }
        }
    }

    fn whole(&self) -> Core {
        let mut core = Core::new(Box::new(Ahem));
        core.set_env(env(400.0));
        for (batch, press) in &self.batches {
            core.apply(&batch.words, &batch.strings)
                .expect("the page accepts its changes again");
            if let Some(target) = press {
                core.press(*target);
            }
        }
        core.set_env(env(self.width));
        core.update();
        core
    }

    fn difference(&mut self) -> Option<(&'static str, String)> {
        let mut whole = self.whole();
        let shown = normalize(self.core.render_nodes());
        let expected = normalize(whole.render_nodes());
        if shown != expected {
            let at = (0..shown.len().max(expected.len()))
                .find(|&at| shown.get(at) != expected.get(at))
                .unwrap_or_default();
            return Some((
                "layout",
                format!(
                    "\n  shown {:?}\n  whole {:?}",
                    shown.get(at),
                    expected.get(at)
                ),
            ));
        }
        for &id in self.parents.keys().chain([&0, &BODY]) {
            if self.core.tree().is_attached(id) && self.core.style(id) != whole.style(id) {
                return Some(("style", format!("of node {id}")));
            }
        }
        let mut fresh = Frames::default();
        fresh.collect(&mut self.core);
        if self.frames.known() != fresh.known() {
            let (shown, whole) = (self.frames.known(), fresh.known());
            let stale: Vec<u32> = whole
                .iter()
                .filter(|view| !shown.contains(view))
                .map(|&(id, ..)| id)
                .collect();
            return Some(("host views", format!("\n  of nodes {stale:?}")));
        }
        let shown = self.bounds();
        self.core.rebuild_accessibility();
        let expected = self.bounds();
        for id in shown.keys().chain(expected.keys()) {
            let is_text = self.texts.contains(id);
            let is_missing = !shown.contains_key(id) || !expected.contains_key(id);
            if shown.get(id) != expected.get(id) && !(is_text && is_missing) {
                return Some((
                    "accessibility bounds",
                    format!(
                        "\n  node {id}\n  shown {:?}\n  whole {:?}",
                        shown.get(id),
                        expected.get(id)
                    ),
                ));
            }
        }
        None
    }

    fn bounds(&mut self) -> BTreeMap<u32, String> {
        let ids: Vec<u32> = self.parents.keys().copied().chain([0, BODY]).collect();
        let accessibility = self.core.accessibility();
        ids.into_iter()
            .filter_map(|id| {
                let node = accessibility.node(id)?;
                Some((id, format!("{:?} {:?}", node.bounds(), node.transform())))
            })
            .collect()
    }
}

fn normalize(nodes: &[RenderNode]) -> Vec<(Option<Option<usize>>, RenderNode)> {
    let pseudo = |id: u32| if is_pseudo(id) { PSEUDO } else { id };
    let places: BTreeMap<u32, usize> = nodes
        .iter()
        .enumerate()
        .map(|(at, node)| (node.id, at))
        .collect();
    nodes
        .iter()
        .map(|node| {
            let mut node = node.clone();
            let parent = node.parent.take();
            node.id = pseudo(node.id.min(SYNTHETIC));
            node.node = pseudo(node.node);
            node.style_of = pseudo(node.style_of);
            (parent.map(|parent| places.get(&parent).copied()), node)
        })
        .collect()
}

struct Random(u32);

impl Random {
    fn below(&mut self, bound: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        self.0 as usize % bound
    }

    fn pick<'a>(&mut self, list: &[&'a str]) -> &'a str {
        list[self.below(list.len())]
    }
}

fn attrs(list: &[(&str, &str)]) -> Vec<(String, String)> {
    list.iter()
        .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
        .collect()
}

struct Failure {
    sheet: String,
    steps: Vec<Step>,
    kind: String,
}

fn explore(seed: u32, rounds: u32) -> Result<u32, Failure> {
    let mut random = Random(seed.wrapping_mul(0x9e37_79b1) | 1);
    for _ in 0..4 {
        random.below(2);
    }
    let sheet = format!("{RULES}{}", SHEETS[random.below(SHEETS.len())]);
    let shadow = random.below(2) == 0;
    let mut steps: Vec<Step> = if sheet.contains("svg {") {
        DRAWING
            .lines()
            .filter(|line| !line.trim().is_empty())
            .map(step)
            .collect()
    } else {
        Vec::new()
    };
    let mut page = Page::new(&sheet);
    for step in &steps {
        page.step(step);
    }
    let drawn = steps.len() as u32;
    let next = std::cell::Cell::new(BODY + 1 + drawn);
    let fresh = || next.replace(next.get() + 1);
    for round in 0..rounds {
        let live: Vec<u32> = [BODY]
            .into_iter()
            .chain(page.parents.keys().copied())
            .filter(|&id| page.is_attached(id) && !page.texts.contains(&id))
            .collect();
        let start = steps.len();
        let quiet = round % 2 == 1;
        let add = |steps: &mut Vec<Step>, parent, tag: &str, list: &[(&str, &str)], before| {
            let id = fresh();
            steps.push(Step::Add {
                id,
                parent,
                tag: tag.to_owned(),
                attrs: attrs(list),
                before,
            });
            id
        };
        if shadow && !quiet && random.below(3) == 0 {
            let host = live[random.below(live.len())];
            let is_input = page.core.tag(host) == Some("input");
            if page.core.tag(host).is_some() && !is_input {
                let root = ROOTS + host;
                steps.push(Step::Attach(host, root));
                if !page.hosts.iter().any(|&(other, _)| other == host) && host != BODY {
                    let wrap = add(&mut steps, root, "div", &[("class", "c")], None);
                    add(&mut steps, wrap, "span", &[("part", "p")], None);
                    add(&mut steps, wrap, "slot", &[], None);
                    add(&mut steps, root, "slot", &[("name", "n")], None);
                    add(
                        &mut steps,
                        root,
                        "span",
                        &[("class", "c"), ("part", "p q")],
                        None,
                    );
                }
            }
        }
        for _ in 0..1 + random.below(4) {
            let near = if drawn > 0 && random.below(2) == 0 {
                &live[..live.len().min(1 + drawn as usize)]
            } else {
                &live[..]
            };
            let target = near[random.below(near.len())];
            match if quiet {
                5 + random.below(5)
            } else {
                random.below(10)
            } {
                0..=3 => {
                    let class = random.pick(&CLASSES);
                    let tag = random.pick(&["div", "li", "p", "span", "input"]);
                    let siblings: Vec<u32> = page
                        .parents
                        .iter()
                        .map(|(&id, &parent)| (id, parent))
                        .filter(|&(id, parent)| parent == target && id < ROOTS)
                        .map(|(id, _)| id)
                        .collect();
                    let before =
                        (!siblings.is_empty()).then(|| siblings[random.below(siblings.len())]);
                    add(&mut steps, target, tag, &[("class", class)], before);
                }
                4 => steps.push(Step::Remove(target)),
                5 if quiet || random.below(2) == 0 => {
                    let text = page
                        .texts
                        .iter()
                        .find(|text| page.parents.get(text) == Some(&target));
                    if let Some(&text) = text {
                        let value = random.pick(&["hi", "hello there", "", "x"]);
                        steps.push(Step::SetText(text, value.to_owned()));
                    }
                }
                5 => {
                    let value = random.pick(&[
                        "hi",
                        "a longer run of words to wrap",
                        " ",
                        "\u{5e9}\u{5dc}\u{5d5}\u{5dd} world",
                    ]);
                    steps.push(Step::Text(fresh(), target, value.to_owned()));
                }
                6 | 7 => {
                    let class = random.pick(&CLASSES).to_owned();
                    steps.push(Step::Attr(target, "class".to_owned(), Some(class)));
                }
                8 if random.below(3) == 0 => {
                    let name = random.pick(&["data-on", "id", "slot"]).to_owned();
                    let value = [None, Some("y"), Some("i"), Some("n")][random.below(4)];
                    steps.push(Step::Attr(target, name, value.map(str::to_owned)));
                }
                _ => steps.push(Step::State(target, random.below(4) as u32)),
            }
        }
        if round % 7 == 0 {
            steps.push(Step::Press(live.get(random.below(live.len() + 1)).copied()));
        }
        if round % 4 == 2 {
            steps.push(Step::Width(
                [400.0, 320.0, 377.5, 410.0, 150.0][random.below(5)],
            ));
        }
        steps.push(Step::Update);
        let outcome = catch_unwind(AssertUnwindSafe(|| {
            for step in &steps[start..] {
                page.step(step);
            }
            page.difference()
        }));
        if let Some((kind, _)) = failure(outcome) {
            return Err(Failure { sheet, steps, kind });
        }
    }
    Ok(page.patched)
}

type Outcome = std::thread::Result<Option<(&'static str, String)>>;

fn check(sheet: &str, steps: &str) -> Page {
    let mut page = Page::new(sheet);
    for line in steps.lines().filter(|line| !line.trim().is_empty()) {
        page.step(&step(line));
    }
    page.step(&Step::Update);
    if let Some((kind, detail)) = page.difference() {
        panic!("the {kind} differs from a whole one: {detail}");
    }
    page
}

fn failure(outcome: Outcome) -> Option<(String, String)> {
    match outcome {
        Ok(found) => found.map(|(kind, detail)| (kind.to_owned(), detail)),
        Err(payload) => {
            let message = payload
                .downcast_ref::<String>()
                .cloned()
                .or_else(|| {
                    payload
                        .downcast_ref::<&str>()
                        .map(|text| (*text).to_owned())
                })
                .unwrap_or_default();
            Some(("panic".to_owned(), message))
        }
    }
}

fn replay(sheet: &str, steps: &[Step]) -> Option<(String, String)> {
    failure(catch_unwind(AssertUnwindSafe(|| {
        let mut page = Page::new(sheet);
        for step in steps {
            page.step(step);
        }
        page.step(&Step::Update);
        page.difference()
    })))
}

fn rules(sheet: &str) -> Vec<String> {
    let mut rules = vec![String::new()];
    let mut depth = 0;
    for letter in sheet.chars() {
        rules.last_mut().expect("a rule").push(letter);
        match letter {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    rules.push(String::new());
                }
            }
            _ => {}
        }
    }
    rules
        .into_iter()
        .map(|rule| rule.trim().to_owned())
        .filter(|rule| !rule.is_empty())
        .collect()
}

fn fewer<T: Clone>(list: &mut Vec<T>, fails: impl Fn(&[T]) -> bool) -> bool {
    let mut is_changed = false;
    let mut size = list.len().div_ceil(2).max(1);
    loop {
        let mut end = list.len();
        while end > 0 {
            let start = end.saturating_sub(size);
            let mut less = list.clone();
            less.drain(start..end);
            if fails(&less) {
                *list = less;
                is_changed = true;
            }
            end = start;
        }
        if size == 1 {
            return is_changed;
        }
        size = size.div_ceil(2);
    }
}

fn simpler(step: &Step) -> Vec<Step> {
    let classes = |value: &str| -> Vec<String> {
        let mut list: Vec<String> = vec![String::new()];
        if value.contains(' ') {
            list.extend(value.split(' ').map(str::to_owned));
        }
        list.retain(|other| other != value);
        list
    };
    match step {
        Step::Add {
            id,
            parent,
            tag,
            attrs,
            before,
        } => {
            let with = |tag: &str, attrs: Vec<(String, String)>, before| Step::Add {
                id: *id,
                parent: *parent,
                tag: tag.to_owned(),
                attrs,
                before,
            };
            let mut list = Vec::new();
            if !["div", "slot", "svg"].contains(&tag.as_str()) {
                list.push(with("div", attrs.clone(), *before));
            }
            if before.is_some() {
                list.push(with(tag, attrs.clone(), None));
            }
            for at in 0..attrs.len() {
                let mut less = attrs.clone();
                less.remove(at);
                list.push(with(tag, less, *before));
                if attrs[at].0 == "class" {
                    for value in classes(&attrs[at].1) {
                        let mut other = attrs.clone();
                        other[at].1 = value;
                        list.push(with(tag, other, *before));
                    }
                }
            }
            list
        }
        Step::Text(id, parent, value) if value != "x" => {
            vec![Step::Text(*id, *parent, "x".to_owned())]
        }
        Step::SetText(id, value) if value != "xx" => vec![Step::SetText(*id, "xx".to_owned())],
        Step::Attr(id, name, Some(value)) if name == "class" => classes(value)
            .into_iter()
            .map(|value| Step::Attr(*id, name.clone(), Some(value)))
            .collect(),
        _ => Vec::new(),
    }
}

fn shrink(failure: &Failure) -> (Vec<String>, Vec<Step>, String) {
    let mut sheet = rules(&failure.sheet);
    let mut steps = failure.steps.clone();
    let fails = |sheet: &[String], steps: &[Step]| {
        replay(&sheet.join("\n"), steps).is_some_and(|(kind, _)| kind == failure.kind)
    };
    if !fails(&sheet, &steps) {
        return (sheet, steps, "doesn't fail when replayed".to_owned());
    }
    loop {
        let mut is_changed = fewer(&mut steps, |less| fails(&sheet, less));
        is_changed |= fewer(&mut sheet, |less| fails(less, &steps));
        for at in 0..steps.len() {
            while let Some(simple) = simpler(&steps[at]).into_iter().find(|simple| {
                let mut other = steps.clone();
                other[at] = simple.clone();
                fails(&sheet, &other)
            }) {
                steps[at] = simple;
                is_changed = true;
            }
        }
        for at in 0..sheet.len() {
            let rule = sheet[at].clone();
            let (Some(open), Some(close)) = (rule.rfind('{'), rule.find('}')) else {
                continue;
            };
            if open > close {
                continue;
            }
            let mut declarations: Vec<&str> = rule[open + 1..close].split(';').collect();
            let with =
                |list: &[&str]| format!("{}{{{}{}", &rule[..open], list.join(";"), &rule[close..]);
            if fewer(&mut declarations, |less| {
                let mut other = sheet.clone();
                other[at] = with(less);
                fails(&other, &steps)
            }) {
                sheet[at] = with(&declarations);
                is_changed = true;
            }
        }
        if !is_changed {
            break;
        }
    }
    let detail = replay(&sheet.join("\n"), &steps).map_or_else(String::new, |(_, detail)| detail);
    (sheet, steps, detail)
}

fn run(seeds: &[u32], rounds: u32) -> (u32, Vec<String>) {
    let next = AtomicUsize::new(0);
    let workers = std::thread::available_parallelism().map_or(4, usize::from);
    let results: Vec<(u32, Vec<String>)> = std::thread::scope(|scope| {
        let handles: Vec<_> = (0..workers)
            .map(|_| {
                scope.spawn(|| {
                    let (mut patched, mut failures) = (0, Vec::new());
                    while let Some(&seed) = seeds.get(next.fetch_add(1, Ordering::Relaxed)) {
                        match explore(seed, rounds) {
                            Ok(count) => patched += count,
                            Err(failure) => {
                                let (sheet, steps, detail) = shrink(&failure);
                                let steps: Vec<String> =
                                    steps.iter().map(|step| format!("  {step}")).collect();
                                failures.push(format!(
                                    "FAIL seed {seed}, {} of {} steps, {}\n  {}\n{}\n{detail}",
                                    steps.len(),
                                    failure.steps.len(),
                                    failure.kind,
                                    sheet.join("\n  "),
                                    steps.join("\n"),
                                ));
                            }
                        }
                    }
                    (patched, failures)
                })
            })
            .collect();
        handles
            .into_iter()
            .map(|handle| handle.join().expect("a worker"))
            .collect()
    });
    let mut patched = 0;
    let mut failures = Vec::new();
    for (count, list) in results {
        patched += count;
        failures.extend(list);
    }
    (patched, failures)
}

#[test]
fn random_changes_show_what_a_whole_layout_would() {
    let count = |name: &str, default: u32| {
        std::env::var(name).map_or(default, |value| value.parse().expect("a number"))
    };
    let first = count("NATIVIUM_LAYOUT_SEED", 1);
    let seeds: Vec<u32> = (first..first + count("NATIVIUM_LAYOUT_SEEDS", 48)).collect();
    let (patched, failures) = run(&seeds, count("NATIVIUM_LAYOUT_ROUNDS", 60));
    assert!(
        failures.is_empty(),
        "{} of {} sequences differ\n{}",
        failures.len(),
        seeds.len(),
        failures.join("\n")
    );
    assert!(
        patched > seeds.len() as u32 * 10,
        "only {patched} layouts were patched"
    );
}

fn frame(page: &Page, id: u32) -> [f32; 4] {
    let frame = page.core.render_node(id).expect("a box").frame;
    [frame.x, frame.y, frame.width, frame.height]
}

#[test]
fn a_box_is_built_again_when_its_writing_mode_changes() {
    let page = check(
        ".vertical { writing-mode: vertical-rl }",
        r#"
            add <div> 2 to 1
            update
            set class="vertical" on 2
        "#,
    );
    assert_eq!(frame(&page, 0), [0.0, 0.0, 400.0, 16.0]);
    check(
        ".vertical { writing-mode: vertical-rl }",
        r#"
            add <div class="vertical"> 2 to 1
            add <div> 3 to 2
            add text "x" 4 to 3
            update
            set class="" on 2
        "#,
    );
}

#[test]
fn a_box_that_stops_having_columns_isnt_sliced() {
    check(
        ".columns { columns: 2 }",
        r#"
            add <div class="columns"> 2 to 1
            add <li> 3 to 2
            update
            set class="" on 2
        "#,
    );
}

#[test]
fn margins_collapse_through_an_empty_block_in_an_inline() {
    let sheet = ".inline { display: inline }";
    let steps = r#"
        add <div class="inline"> 2 to 1
        add <p> 3 to 2
        add <div> 4 to 3
    "#;
    assert_eq!(frame(&check(sheet, steps), 0), [0.0, 0.0, 400.0, 16.0]);
    let shown = check(
        sheet,
        r#"
            add <div> 2 to 1
            add <p> 3 to 2
            add <div> 4 to 3
            update
            set class="inline" on 2
        "#,
    );
    assert_eq!(frame(&shown, 0), [0.0, 0.0, 400.0, 16.0]);
}

#[test]
fn a_host_is_empty_when_its_text_is() {
    check(
        "p:empty { height: 13px }",
        r#"
            add <p> 2 to 1
            attach shadow root 100002 to 2
            add text "x" 3 to 2
            update
            set text 3 to ""
        "#,
    );
}

#[test]
fn a_box_whose_text_moved_into_an_anonymous_one_keeps_the_boxes_inside_it() {
    check(
        ".border { border: 1px solid }",
        r#"
            add <div> 2 to 1
            add <div> 3 to 1
            add text "a longer run of words to wrap" 4 to 3
            update
            add <div> 5 to 3
            update
            set class="border" on 2
        "#,
    );
}

#[test]
fn a_box_stays_when_the_ellipsis_of_a_text_beside_a_block_goes() {
    check(
        ".clip { overflow: hidden; text-overflow: ellipsis; width: 50px } .narrow { width: 60% }",
        r#"
            add <div class="clip"> 2 to 1
            add <input> 3 to 2
            add <div> 4 to 2
            add <input> 5 to 2
            update
            set class="narrow" on 5
        "#,
    );
    check(
        ".clip { overflow: hidden; white-space: nowrap; text-overflow: ellipsis }",
        r#"
            add <div class="clip"> 2 to 1
            add <div> 3 to 2
            add <div> 4 to 3
            add <input> 5 to 4
            add <input> 6 to 4
            add <span> 7 to 2
            add text "a longer run of words to wrap" 8 to 7
            update
            set text 8 to "xx"
        "#,
    );
}

#[test]
fn measuring_a_list_item_leaves_its_children_as_they_were_laid_out() {
    check(
        ".positioned { position: absolute } .share { width: 60% }",
        r#"
            add <div class="positioned"> 2 to 1
            add <div class="share"> 3 to 2
            add <li> 4 to 3
            add <p> 5 to 4
            add <input> 6 to 2
            update
            remove slot from 6
        "#,
    );
    check(
        ".positioned { position: absolute }",
        r#"
            add <p class="positioned"> 2 to 1
            add <div> 3 to 2
            add <li> 4 to 3
            add <span> 5 to 4
            add <div> 6 to 5
            add <div> 7 to 1
            update
            set class="positioned" on 7
        "#,
    );
}

#[test]
fn a_box_follows_an_anchor_that_gets_its_name_later() {
    let page = check(
        ".anchor { anchor-name: --a }
        .positioned { position: absolute; position-anchor: --a; top: anchor(bottom) }",
        r#"
            add <div class="positioned"> 2 to 1
            add <div class="anchor"> 3 to 1
            add text "x" 4 to 3
            add <div> 5 to 1
            add text "x" 6 to 5
            update
            set class="anchor" on 5
        "#,
    );
    assert_eq!(frame(&page, 2)[1], 32.0);
}

#[test]
fn removing_a_sibling_restyles_the_element_that_has_it() {
    let sheet = "li:has(+ .next) { height: 15px } li:has(~ .last) { width: 90px }";
    let page = check(
        sheet,
        r#"
            add <li> 2 to 1
            add <div class="next"> 3 to 1
            update
            remove 3
        "#,
    );
    assert_eq!(frame(&page, 2)[3], 16.0);
    let page = check(
        sheet,
        r#"
            add <li> 2 to 1
            add <div> 3 to 1
            add <div class="next"> 4 to 1
            add <div class="last"> 5 to 1
            update
            remove 3
            remove 5
        "#,
    );
    assert_eq!(frame(&page, 2), [0.0, 0.0, 384.0, 15.0]);
}

#[test]
fn accessibility_counts_a_box_whose_spaces_start_to_show() {
    check(
        ".keep { white-space: pre-wrap }",
        r#"
            add <div> 2 to 1
            add text " " 3 to 2
            update
            set class="keep" on 2
        "#,
    );
}

#[test]
fn accessibility_follows_a_transform_that_changes_with_the_layout() {
    check(
        ".tilt { transform: rotateY(20deg) } .inset { padding-left: 3.3px }",
        r#"
            add <div class="tilt"> 2 to 1
            add <div> 3 to 2
            add text "x" 4 to 3
            update
            set class="inset" on 2
        "#,
    );
}

#[test]
fn accessibility_counts_a_clip_while_it_overflows() {
    let sheet = ".clip { overflow: hidden; width: 50px } .wide { width: 120px }";
    check(
        sheet,
        r#"
            add <div class="clip"> 2 to 1
            add <li> 3 to 2
            update
            set class="wide" on 3
        "#,
    );
    check(
        sheet,
        r#"
            add <div class="clip"> 2 to 1
            add <li class="wide"> 3 to 2
            update
            set class="" on 3
        "#,
    );
    check(
        ".clip { overflow: hidden; box-sizing: border-box; width: 50px; height: 50px } .edge { border: 5px solid } .full { width: 50px; height: 50px }",
        r#"
            add <div class="clip"> 2 to 1
            add <div class="full"> 3 to 2
            update
            set class="clip edge" on 2
        "#,
    );
}

#[test]
fn accessibility_places_boxes_that_stay_while_the_inline_around_them_moves() {
    check(
        ".small { font-size: 10px }",
        r#"
            add <span id="i"> 2 to 1
            add <input> 3 to 2
            update
            set class="small" on 2
        "#,
    );
}

#[test]
fn accessibility_places_a_popover_that_stays_while_the_boxes_around_it_move() {
    let mut page = Page::new(".tall { height: 100px } #open { position: fixed; top: 200px }");
    for at in 0..20 {
        page.step(&step(&format!("add <p> {} to 1", 10 + at)));
        page.step(&step(&format!("add text \"x\" {} to {}", 40 + at, 10 + at)));
    }
    for line in [
        "add <div> 2 to 1 before 10",
        "add <div id=\"i\"> 3 to 1 before 10",
        "add <div id=\"open\"> 4 to 3",
        "add <input> 5 to 4",
    ] {
        page.step(&step(line));
    }
    let open = page.batch.string("4");
    page.batch.words.extend([op::SET_TOP_LAYER, open]);
    page.step(&Step::Update);
    page.step(&step("set class=\"tall\" on 2"));
    page.step(&Step::Update);
    assert_eq!(page.difference(), None);
}

#[test]
fn accessibility_moves_what_is_inside_a_box_without_a_frame() {
    check(
        ".inset { padding: 4px } .contents { display: contents }",
        r#"
            add <input class="inset"> 2 to 1
            add <div> 3 to 1
            add <div class="contents" id="i"> 4 to 3
            add <div id="y"> 5 to 4
            update
            set class="" on 2
        "#,
    );
}

#[test]
fn accessibility_places_what_is_inside_a_box_without_a_frame_that_gets_a_new_parent() {
    check(
        ".gone { display: contents }",
        r#"
            add <div> 2 to 1
            add <div class="gone" id="n"> 3 to 2
            add <div class="gone"> 4 to 2
            add <input> 5 to 3
            update
            add <div> 6 to 4
        "#,
    );
}

#[test]
fn accessibility_forgets_the_bounds_of_text_that_lost_its_box() {
    check(
        ".wide { width: 30vw }",
        r#"
            add <input class="wide"> 2 to 1
            add text "x" 3 to 1
            add text " " 4 to 1
            add text "x" 5 to 1
            set the width to 320
            update
            set class="" on 2
        "#,
    );
}

#[test]
fn a_drawing_takes_the_views_of_its_shapes_along() {
    let drawing = r#"
        add <svg> 2 to 1
        add <rect width="150" height="120"> 3 to 2
        add <foreignObject width="120" height="90"> 4 to 2
        update
    "#;
    check("", &format!("{drawing}\nremove 2"));
    check("", &format!("{drawing}\nremove 4"));
}

#[test]
fn a_view_of_shapes_follows_the_style_of_the_first_one() {
    check(
        ".off { pointer-events: none }",
        r#"
            add <svg> 2 to 1
            add <rect width="150" height="120"> 3 to 2
            add <foreignObject width="120" height="90"> 4 to 2
            update
            set class="off" on 3
        "#,
    );
}

#[test]
fn accessibility_follows_a_drawing_that_scales_its_foreign_object() {
    check(
        ".small { width: 90px }",
        r#"
            add <svg viewBox="0 0 390 260"> 2 to 1
            add <foreignObject width="120" height="90"> 3 to 2
            add <div> 4 to 3
            add text "x" 5 to 4
            update
            set class="small" on 2
        "#,
    );
}

#[test]
fn a_foreign_object_takes_its_ellipsis_along() {
    check(
        ".clip { text-overflow: ellipsis; width: 50px }",
        r#"
            add <svg> 2 to 1
            add <foreignObject> 3 to 2
            add <g> 4 to 2
            add <foreignObject height="60" class="clip"> 5 to 4
            add <input> 6 to 5
            update
            remove 4
        "#,
    );
}
