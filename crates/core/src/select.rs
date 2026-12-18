use std::borrow::Borrow;
use std::fmt;

use cssparser::{ParseError, Parser, ToCss};
use precomputed_hash::PrecomputedHash;
use selectors::attr::{AttrSelectorOperation, CaseSensitivity, NamespaceConstraint};
use selectors::bloom::BloomFilter;
use selectors::context::{
    MatchingContext, MatchingForInvalidation, MatchingMode, NeedsSelectorFlags, QuirksMode,
    SelectorCaches,
};
use selectors::matching::{ElementSelectorFlags, matches_selector_list};
use selectors::parser::{ParseRelative, SelectorList, SelectorParseErrorKind};
use selectors::{OpaqueElement, SelectorImpl};

use crate::tree::{Element as Data, HTML, Namespace, NodeId, State, Tree};

#[derive(Debug, Clone, PartialEq, Eq, Default, Hash, PartialOrd, Ord)]
pub struct Name(pub String);

impl From<&str> for Name {
    fn from(value: &str) -> Self {
        Self(value.to_owned())
    }
}

impl AsRef<str> for Name {
    fn as_ref(&self) -> &str {
        &self.0
    }
}

impl Borrow<str> for Name {
    fn borrow(&self) -> &str {
        &self.0
    }
}

impl ToCss for Name {
    fn to_css<W: fmt::Write>(&self, dest: &mut W) -> fmt::Result {
        dest.write_str(&self.0)
    }
}

impl PrecomputedHash for Name {
    fn precomputed_hash(&self) -> u32 {
        let mut hash: u32 = 0x811c_9dc5;
        for byte in self.0.bytes() {
            hash ^= u32::from(byte);
            hash = hash.wrapping_mul(0x0100_0193);
        }
        hash
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PseudoClass {
    Hover,
    Active,
    Focus,
    FocusVisible,
    FocusWithin,
    Disabled,
    Enabled,
    Checked,
    Default,
    Placeholder,
    AnyLink,
    Defined,
    ReadWrite,
    ReadOnly,
    Required,
    Optional,
    Valid,
    Invalid,
    UserValid,
    UserInvalid,
    InRange,
    OutOfRange,
    Open,
    Modal,
    Fullscreen,
    PopoverOpen,
    Granted,
    Indeterminate,
    ListBox,
    Quirks,
    Target,
    TargetCurrent,
    TargetBefore,
    TargetAfter,
    ActiveViewTransition,
    Autofill,
    ActiveViewTransitionType(Box<[Box<str>]>),
    Node(crate::tree::NodeId),
    Dir(bool),
    Lang(Box<str>),
    State(Name),
    HostContext(Box<SelectorList<Impl>>),
    Never(&'static str),
}

impl PseudoClass {
    pub fn state(&self) -> u32 {
        match self {
            Self::Hover => State::HOVER,
            Self::Active => State::ACTIVE,
            Self::Focus => State::FOCUS,
            Self::FocusVisible => State::FOCUS_VISIBLE,
            Self::Valid | Self::UserValid => State::VALID,
            Self::Invalid | Self::UserInvalid => State::INVALID,
            Self::InRange => State::IN_RANGE,
            Self::OutOfRange => State::OUT_OF_RANGE,
            Self::Modal => State::MODAL,
            Self::Fullscreen => State::FULLSCREEN,
            Self::PopoverOpen => State::POPOVER_OPEN,
            Self::Granted => State::GRANTED,
            Self::Target => State::TARGET,
            Self::TargetCurrent => State::TARGET_CURRENT,
            Self::TargetBefore => State::TARGET_BEFORE,
            Self::TargetAfter => State::TARGET_AFTER,
            Self::Autofill => State::AUTOFILL,
            _ => 0,
        }
    }
}

const HOST_CONTEXT: &str = ":host-context(";

pub fn rewrite_host_context(text: &str) -> std::borrow::Cow<'_, str> {
    if !text.contains(HOST_CONTEXT) {
        return std::borrow::Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len() + 32);
    let mut rest = text;
    while let Some(at) = rest.find(HOST_CONTEXT) {
        out.push_str(&rest[..at]);
        out.push_str(":host(:-sn-host-context(");
        rest = &rest[at + HOST_CONTEXT.len()..];
        let mut depth = 1;
        let mut quote: Option<char> = None;
        let mut end = rest.len();
        let mut chars = rest.char_indices();
        while let Some((index, character)) = chars.next() {
            match (quote, character) {
                (Some(_), '\\') => {
                    chars.next();
                }
                (Some(open), _) if character == open => quote = None,
                (Some(_), _) => {}
                (None, '"' | '\'') => quote = Some(character),
                (None, '(') => depth += 1,
                (None, ')') => {
                    depth -= 1;
                    if depth == 0 {
                        end = index + 1;
                        break;
                    }
                }
                _ => {}
            }
        }
        out.push_str(&rest[..end]);
        out.push(')');
        rest = &rest[end..];
    }
    out.push_str(rest);
    std::borrow::Cow::Owned(out)
}

const NEVER_PSEUDO_CLASSES: &[&str] = &[
    "visited",
    "target-within",
    "picture-in-picture",
    "playing",
    "paused",
    "local-link",
];

const UNRENDERED_PSEUDO_ELEMENTS: &[&str] = &[
    "grammar-error",
    "spelling-error",
    "target-text",
    "search-text",
    "details-content",
];

impl ToCss for PseudoClass {
    fn to_css<W: fmt::Write>(&self, dest: &mut W) -> fmt::Result {
        dest.write_str(match self {
            Self::Hover => ":hover",
            Self::Active => ":active",
            Self::Focus => ":focus",
            Self::FocusVisible => ":focus-visible",
            Self::FocusWithin => ":focus-within",
            Self::Disabled => ":disabled",
            Self::Enabled => ":enabled",
            Self::Checked => ":checked",
            Self::Default => ":default",
            Self::Placeholder => ":placeholder-shown",
            Self::AnyLink => ":any-link",
            Self::Defined => ":defined",
            Self::ReadWrite => ":read-write",
            Self::ReadOnly => ":read-only",
            Self::Required => ":required",
            Self::Optional => ":optional",
            Self::Valid => ":valid",
            Self::Invalid => ":invalid",
            Self::UserValid => ":user-valid",
            Self::UserInvalid => ":user-invalid",
            Self::InRange => ":in-range",
            Self::OutOfRange => ":out-of-range",
            Self::Open => ":open",
            Self::Modal => ":modal",
            Self::Fullscreen => ":fullscreen",
            Self::PopoverOpen => ":popover-open",
            Self::Granted => ":granted",
            Self::Indeterminate => ":indeterminate",
            Self::ListBox => ":-sn-list-box",
            Self::Quirks => ":-sn-quirks",
            Self::Target => ":target",
            Self::TargetCurrent => ":target-current",
            Self::TargetBefore => ":target-before",
            Self::TargetAfter => ":target-after",
            Self::Dir(rtl) => {
                if *rtl {
                    ":dir(rtl)"
                } else {
                    ":dir(ltr)"
                }
            }
            Self::Lang(range) => {
                dest.write_str(":lang(")?;
                cssparser::serialize_identifier(range, dest)?;
                return dest.write_str(")");
            }
            Self::State(name) => return write!(dest, ":state({})", name.0),
            Self::ActiveViewTransition => ":active-view-transition",
            Self::Autofill => ":autofill",
            Self::Node(scope) => return write!(dest, ":-sn-node({scope})"),
            Self::ActiveViewTransitionType(types) => {
                dest.write_str(":active-view-transition-type(")?;
                for (index, name) in types.iter().enumerate() {
                    if index > 0 {
                        dest.write_str(", ")?;
                    }
                    cssparser::serialize_identifier(name, dest)?;
                }
                return dest.write_str(")");
            }
            Self::HostContext(list) => {
                dest.write_str(":-sn-host-context(")?;
                list.to_css(dest)?;
                return dest.write_str(")");
            }
            Self::Never(name) => return write!(dest, ":{name}"),
        })
    }
}

impl selectors::parser::NonTSPseudoClass for PseudoClass {
    fn is_active_or_hover(&self) -> bool {
        matches!(self, Self::Hover | Self::Active)
    }

    fn is_user_action_state(&self) -> bool {
        matches!(
            self,
            Self::Hover | Self::Active | Self::Focus | Self::FocusVisible | Self::FocusWithin
        )
    }
}

#[derive(Debug, Clone, Copy)]
pub enum PseudoElement {
    Before,
    After,
    Placeholder(bool),
    Marker,
    FileSelectorButton(bool),
    PermissionIcon,
    Backdrop,
    Selection,
    Highlight(u32),
    FirstLetter,
    FirstLine,
    ScrollMarkerGroup,
    ScrollButton(ButtonArg),
    ScrollMarker,
    Column,
    Transition(Part, u32),
    Cue(u32),
    Unrendered(&'static str),
}

impl PartialEq for PseudoElement {
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Highlight(a), Self::Highlight(b)) => a == b,
            (Self::ScrollButton(a), Self::ScrollButton(b)) => a == b,
            (Self::Transition(a, b), Self::Transition(c, d)) => a == c && b == d,
            (Self::Unrendered(a), Self::Unrendered(b)) => a == b,
            (Self::Cue(a), Self::Cue(b)) => a == b,
            _ => std::mem::discriminant(self) == std::mem::discriminant(other),
        }
    }
}

impl Eq for PseudoElement {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    Root,
    Group,
    ImagePair,
    GroupChildren,
    Old,
    New,
}

impl Part {
    pub const ALL: [Self; 6] = [
        Self::Root,
        Self::Group,
        Self::ImagePair,
        Self::GroupChildren,
        Self::Old,
        Self::New,
    ];

    pub fn tag(self) -> &'static str {
        match self {
            Self::Root => "::view-transition",
            Self::Group => "::view-transition-group",
            Self::ImagePair => "::view-transition-image-pair",
            Self::GroupChildren => "::view-transition-group-children",
            Self::Old => "::view-transition-old",
            Self::New => "::view-transition-new",
        }
    }

    pub fn of_tag(tag: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|part| part.tag() == tag)
    }
}

pub const ANY_TRANSITION: u32 = u32::MAX;

type TransitionArg = (Option<std::sync::Arc<str>>, Vec<std::sync::Arc<str>>);

static TRANSITION_ARGS: std::sync::Mutex<Vec<TransitionArg>> = std::sync::Mutex::new(Vec::new());

pub fn transition_arg(index: u32) -> TransitionArg {
    let args = TRANSITION_ARGS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    args.get(index as usize).cloned().unwrap_or_default()
}

fn intern_transition_arg(arg: TransitionArg) -> u32 {
    let mut args = TRANSITION_ARGS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let index = args
        .iter()
        .position(|known| *known == arg)
        .unwrap_or_else(|| {
            args.push(arg);
            args.len() - 1
        });
    u32::try_from(index).unwrap_or(u32::MAX)
}

pub fn transition_matches(arg: u32, name: &str, classes: &[String]) -> bool {
    if arg == ANY_TRANSITION {
        return true;
    }
    let (wanted, wanted_classes) = transition_arg(arg);
    wanted.is_none_or(|wanted| &*wanted == name)
        && wanted_classes
            .iter()
            .all(|class| classes.iter().any(|known| known == &**class))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ButtonArg {
    All,
    Up,
    Right,
    Down,
    Left,
    BlockStart,
    InlineStart,
    InlineEnd,
    BlockEnd,
}

impl ButtonArg {
    pub const ALL: [Self; 9] = [
        Self::All,
        Self::Up,
        Self::Right,
        Self::Down,
        Self::Left,
        Self::BlockStart,
        Self::InlineStart,
        Self::InlineEnd,
        Self::BlockEnd,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::All => "*",
            Self::Up => "up",
            Self::Right => "right",
            Self::Down => "down",
            Self::Left => "left",
            Self::BlockStart => "block-start",
            Self::InlineStart => "inline-start",
            Self::InlineEnd => "inline-end",
            Self::BlockEnd => "block-end",
        }
    }

    pub fn bit(self) -> u16 {
        1 << (self as u16)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Generated {
    Group,
    Button(u16),
    Marker,
    Column,
    ColumnMarker,
    Transition(Part, u16),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Virtual {
    pub kind: Generated,
    pub state: State,
}

static HIGHLIGHT_NAMES: std::sync::Mutex<Vec<std::sync::Arc<str>>> =
    std::sync::Mutex::new(Vec::new());

pub const CUE_NODE: u32 = u32::MAX;

#[derive(Debug, Clone, Default)]
pub struct CueNode {
    pub tag: String,
    pub classes: Vec<String>,
    pub voice: Option<String>,
    pub lang: String,
}

static CUE_LISTS: std::sync::Mutex<Vec<SelectorList<Impl>>> = std::sync::Mutex::new(Vec::new());

thread_local! {
    static CUE_NODE_NOW: std::cell::RefCell<Option<CueNode>> = const { std::cell::RefCell::new(None) };
}

fn cue_list(arg: u32) -> Option<SelectorList<Impl>> {
    let lists = CUE_LISTS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    lists.get(arg.checked_sub(1)? as usize).cloned()
}

fn intern_cue(list: SelectorList<Impl>) -> u32 {
    let text = list.to_css_string();
    let mut lists = CUE_LISTS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let index = match lists.iter().position(|known| known.to_css_string() == text) {
        Some(index) => index,
        None => {
            lists.push(list);
            lists.len() - 1
        }
    };
    u32::try_from(index + 1).unwrap_or(u32::MAX - 1)
}

pub fn with_cue_node<T>(node: &CueNode, run: impl FnOnce() -> T) -> T {
    CUE_NODE_NOW.with_borrow_mut(|now| *now = Some(node.clone()));
    let result = run();
    CUE_NODE_NOW.with_borrow_mut(|now| *now = None);
    result
}

pub fn wants(wanted: Option<PseudoElement>, candidate: Option<PseudoElement>) -> bool {
    match (wanted, candidate) {
        (Some(PseudoElement::Cue(CUE_NODE)), Some(PseudoElement::Cue(arg))) => cue_list(arg)
            .is_some_and(|list| {
                CUE_NODE_NOW.with_borrow(|now| {
                    now.as_ref().is_some_and(|node| {
                        list.slice()
                            .iter()
                            .any(|selector| cue_selector(selector, node))
                    })
                })
            }),
        _ => candidate == wanted,
    }
}

fn cue_selector(selector: &selectors::parser::Selector<Impl>, node: &CueNode) -> bool {
    use selectors::attr::ParsedCaseSensitivity;
    use selectors::parser::Component;
    selector
        .iter_raw_match_order()
        .all(|component| match component {
            Component::LocalName(local) => local.name.0 == node.tag,
            Component::ExplicitUniversalType
            | Component::ExplicitAnyNamespace
            | Component::ExplicitNoNamespace
            | Component::DefaultNamespace(_) => true,
            Component::Class(class) => node.classes.contains(&class.0),
            Component::AttributeInNoNamespaceExists { local_name, .. } => {
                local_name.0 == "voice" && node.voice.is_some()
            }
            Component::AttributeInNoNamespace {
                local_name,
                operator,
                value,
                case_sensitivity,
            } => {
                local_name.0 == "voice"
                    && node.voice.as_deref().is_some_and(|voice| {
                        operator.eval_str(
                            voice,
                            &value.0,
                            if *case_sensitivity == ParsedCaseSensitivity::AsciiCaseInsensitive {
                                CaseSensitivity::AsciiCaseInsensitive
                            } else {
                                CaseSensitivity::CaseSensitive
                            },
                        )
                    })
            }
            Component::NonTSPseudoClass(PseudoClass::Lang(range)) => {
                node.lang.len() >= range.len()
                    && node.lang[..range.len()].eq_ignore_ascii_case(range)
                    && matches!(node.lang.as_bytes().get(range.len()), None | Some(b'-'))
            }
            Component::Is(list) | Component::Where(list) => {
                list.slice().iter().any(|inner| cue_selector(inner, node))
            }
            Component::Negation(list) => {
                !list.slice().iter().any(|inner| cue_selector(inner, node))
            }
            _ => false,
        })
}

pub fn highlight_name(index: u32) -> std::sync::Arc<str> {
    let names = HIGHLIGHT_NAMES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    names.get(index as usize).cloned().unwrap_or_default()
}

pub fn intern_highlight(name: &str) -> u32 {
    let mut names = HIGHLIGHT_NAMES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let index = names
        .iter()
        .position(|known| &**known == name)
        .unwrap_or_else(|| {
            names.push(name.into());
            names.len() - 1
        });
    u32::try_from(index).unwrap_or(u32::MAX)
}

impl ToCss for PseudoElement {
    fn to_css<W: fmt::Write>(&self, dest: &mut W) -> fmt::Result {
        dest.write_str(match self {
            Self::Before => "::before",
            Self::After => "::after",
            Self::Placeholder(false) => "::placeholder",
            Self::Placeholder(true) => "::-webkit-input-placeholder",
            Self::Marker => "::marker",
            Self::FileSelectorButton(false) => "::file-selector-button",
            Self::FileSelectorButton(true) => "::-webkit-file-upload-button",
            Self::PermissionIcon => "::permission-icon",
            Self::Backdrop => "::backdrop",
            Self::Selection => "::selection",
            Self::Highlight(index) => {
                dest.write_str("::highlight(")?;
                cssparser::serialize_identifier(&highlight_name(*index), dest)?;
                return dest.write_str(")");
            }
            Self::FirstLetter => "::first-letter",
            Self::FirstLine => "::first-line",
            Self::ScrollMarkerGroup => "::scroll-marker-group",
            Self::ScrollButton(arg) => return write!(dest, "::scroll-button({})", arg.name()),
            Self::ScrollMarker => "::scroll-marker",
            Self::Column => "::column",
            Self::Transition(part, arg) => {
                dest.write_str(part.tag())?;
                if *arg == ANY_TRANSITION {
                    return Ok(());
                }
                let (name, classes) = transition_arg(*arg);
                dest.write_str("(")?;
                match &name {
                    Some(name) => cssparser::serialize_identifier(name, dest)?,
                    None if classes.is_empty() => dest.write_str("*")?,
                    None => {}
                }
                for class in &classes {
                    dest.write_str(".")?;
                    cssparser::serialize_identifier(class, dest)?;
                }
                return dest.write_str(")");
            }
            Self::Cue(0) => "::cue",
            Self::Cue(arg) => {
                dest.write_str("::cue(")?;
                if let Some(list) = cue_list(*arg) {
                    list.to_css(dest)?;
                }
                return dest.write_str(")");
            }
            Self::Unrendered(name) => return write!(dest, "::{name}"),
        })
    }
}

impl selectors::parser::PseudoElement for PseudoElement {
    fn accepts_state_pseudo_classes(&self) -> bool {
        self.is_virtual()
    }

    fn parses_as_element_backed(&self) -> bool {
        self.is_virtual()
    }

    fn specificity_count(&self) -> u32 {
        match self {
            Self::Transition(part, arg) if *part != Part::Root => {
                let (name, classes) = transition_arg(*arg);
                u32::from(name.is_some() || !classes.is_empty())
            }
            _ => 1,
        }
    }
}

impl PseudoElement {
    pub fn of(pseudo: crate::tree::Pseudo) -> Self {
        match pseudo {
            crate::tree::Pseudo::Marker => Self::Marker,
            crate::tree::Pseudo::Before => Self::Before,
            crate::tree::Pseudo::After => Self::After,
            crate::tree::Pseudo::Backdrop => Self::Backdrop,
            crate::tree::Pseudo::ScrollMarkerGroup => Self::ScrollMarkerGroup,
            crate::tree::Pseudo::ScrollButtonBlockStart => {
                Self::ScrollButton(ButtonArg::BlockStart)
            }
            crate::tree::Pseudo::ScrollButtonInlineStart => {
                Self::ScrollButton(ButtonArg::InlineStart)
            }
            crate::tree::Pseudo::ScrollButtonInlineEnd => Self::ScrollButton(ButtonArg::InlineEnd),
            crate::tree::Pseudo::ScrollButtonBlockEnd => Self::ScrollButton(ButtonArg::BlockEnd),
            crate::tree::Pseudo::ScrollMarker | crate::tree::Pseudo::ColumnMarker => {
                Self::ScrollMarker
            }
        }
    }

    pub fn is_virtual(self) -> bool {
        matches!(
            self,
            Self::ScrollMarkerGroup
                | Self::ScrollButton(_)
                | Self::ScrollMarker
                | Self::Column
                | Self::Transition(..)
        )
    }

    pub fn family(self) -> Self {
        match self {
            Self::ScrollButton(_) => Self::ScrollButton(ButtonArg::All),
            Self::Transition(part, _) => Self::Transition(part, ANY_TRANSITION),
            other => other,
        }
    }

    pub fn generated(self) -> Option<crate::tree::Pseudo> {
        match self {
            Self::Marker => Some(crate::tree::Pseudo::Marker),
            Self::Before => Some(crate::tree::Pseudo::Before),
            Self::After => Some(crate::tree::Pseudo::After),
            Self::Backdrop => Some(crate::tree::Pseudo::Backdrop),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Impl;

impl SelectorImpl for Impl {
    type ExtraMatchingData<'a> = ();
    type AttrValue = Name;
    type Identifier = Name;
    type LocalName = Name;
    type NamespaceUrl = Name;
    type NamespacePrefix = Name;
    type BorrowedNamespaceUrl = str;
    type BorrowedLocalName = str;
    type NonTSPseudoClass = PseudoClass;
    type PseudoElement = PseudoElement;
}

#[derive(Debug, Clone, Default)]
pub struct SelectorParser {
    pub default: Option<Name>,
    pub prefixes: Vec<(String, Name)>,
}

impl<'i> selectors::parser::Parser<'i> for SelectorParser {
    type Impl = Impl;
    type Error = SelectorParseErrorKind;

    fn parse_is_and_where(&self) -> bool {
        true
    }

    fn parse_parent_selector(&self) -> bool {
        true
    }

    fn default_namespace(&self) -> Option<Name> {
        self.default.clone()
    }

    fn namespace_for_prefix(&self, prefix: &Name) -> Option<Name> {
        self.prefixes
            .iter()
            .find(|(known, _)| *known == prefix.0)
            .map(|(_, url)| url.clone())
    }

    fn parse_has(&self) -> bool {
        true
    }

    fn parse_nth_child_of(&self) -> bool {
        true
    }

    fn parse_host(&self) -> bool {
        true
    }

    fn parse_slotted(&self) -> bool {
        true
    }

    fn parse_part(&self) -> bool {
        true
    }

    fn parse_non_ts_pseudo_class(
        &self,
        name: &str,
    ) -> Result<PseudoClass, ParseError<Self::Error>> {
        Ok(match &*name.to_ascii_lowercase() {
            "hover" => PseudoClass::Hover,
            "active" => PseudoClass::Active,
            "focus" => PseudoClass::Focus,
            "focus-visible" => PseudoClass::FocusVisible,
            "focus-within" => PseudoClass::FocusWithin,
            "disabled" => PseudoClass::Disabled,
            "enabled" => PseudoClass::Enabled,
            "checked" => PseudoClass::Checked,
            "placeholder-shown" => PseudoClass::Placeholder,
            "default" => PseudoClass::Default,
            "any-link" | "link" | "-webkit-any-link" => PseudoClass::AnyLink,
            "defined" => PseudoClass::Defined,
            "read-write" => PseudoClass::ReadWrite,
            "read-only" => PseudoClass::ReadOnly,
            "required" => PseudoClass::Required,
            "optional" => PseudoClass::Optional,
            "valid" => PseudoClass::Valid,
            "invalid" => PseudoClass::Invalid,
            "user-valid" => PseudoClass::UserValid,
            "user-invalid" => PseudoClass::UserInvalid,
            "in-range" => PseudoClass::InRange,
            "out-of-range" => PseudoClass::OutOfRange,
            "open" => PseudoClass::Open,
            "modal" => PseudoClass::Modal,
            "fullscreen" => PseudoClass::Fullscreen,
            "popover-open" => PseudoClass::PopoverOpen,
            "granted" => PseudoClass::Granted,
            "indeterminate" => PseudoClass::Indeterminate,
            "-sn-list-box" => PseudoClass::ListBox,
            "-sn-quirks" => PseudoClass::Quirks,
            "target" => PseudoClass::Target,
            "target-current" => PseudoClass::TargetCurrent,
            "target-before" => PseudoClass::TargetBefore,
            "target-after" => PseudoClass::TargetAfter,
            "active-view-transition" => PseudoClass::ActiveViewTransition,
            "autofill" | "-webkit-autofill" => PseudoClass::Autofill,
            other => {
                if let Some(name) = NEVER_PSEUDO_CLASSES.iter().find(|name| **name == other) {
                    return Ok(PseudoClass::Never(name));
                }
                return Err(ParseError::custom(
                    SelectorParseErrorKind::UnsupportedPseudoClassOrElement,
                ));
            }
        })
    }

    fn parse_non_ts_functional_pseudo_class(
        &self,
        name: &str,
        parser: &mut Parser<'i>,
        _after_part: bool,
    ) -> Result<PseudoClass, ParseError<Self::Error>> {
        if name.eq_ignore_ascii_case("state") {
            let state = parser.expect_ident()?;
            return Ok(PseudoClass::State(Name(state.to_string())));
        }
        if name.eq_ignore_ascii_case("active-view-transition-type") {
            let types = parser.parse_comma_separated(|input| {
                let ident = input.expect_ident()?;
                Ok::<_, ParseError<Self::Error>>(Box::<str>::from(&**ident))
            })?;
            return Ok(PseudoClass::ActiveViewTransitionType(types.into()));
        }
        if name.eq_ignore_ascii_case("-sn-node") {
            let scope = parser.expect_integer()?;
            let scope = crate::tree::NodeId::try_from(scope).map_err(|_| {
                ParseError::custom(SelectorParseErrorKind::UnsupportedPseudoClassOrElement)
            })?;
            return Ok(PseudoClass::Node(scope));
        }
        if name.eq_ignore_ascii_case("-sn-host-context") {
            let list = SelectorList::parse(self, parser, ParseRelative::No)?;
            return Ok(PseudoClass::HostContext(Box::new(list)));
        }
        if name.eq_ignore_ascii_case("lang") {
            let range = parser.expect_ident_or_string()?.to_ascii_lowercase();
            return Ok(PseudoClass::Lang(range.into()));
        }
        if name.eq_ignore_ascii_case("dir") {
            let direction = parser.expect_ident()?.to_ascii_lowercase();
            match direction.as_str() {
                "ltr" => return Ok(PseudoClass::Dir(false)),
                "rtl" => return Ok(PseudoClass::Dir(true)),
                _ => {}
            }
        }
        Err(ParseError::custom(
            SelectorParseErrorKind::UnsupportedPseudoClassOrElement,
        ))
    }

    fn parse_pseudo_element(&self, name: &str) -> Result<PseudoElement, ParseError<Self::Error>> {
        Ok(match &*name.to_ascii_lowercase() {
            "before" => PseudoElement::Before,
            "after" => PseudoElement::After,
            "placeholder" => PseudoElement::Placeholder(false),
            "-webkit-input-placeholder" => PseudoElement::Placeholder(true),
            "marker" => PseudoElement::Marker,
            "backdrop" => PseudoElement::Backdrop,
            "selection" => PseudoElement::Selection,
            "first-letter" => PseudoElement::FirstLetter,
            "first-line" => PseudoElement::FirstLine,
            "file-selector-button" => PseudoElement::FileSelectorButton(false),
            "-webkit-file-upload-button" => PseudoElement::FileSelectorButton(true),
            "permission-icon" => PseudoElement::PermissionIcon,
            "scroll-marker-group" => PseudoElement::ScrollMarkerGroup,
            "scroll-marker" => PseudoElement::ScrollMarker,
            "column" => PseudoElement::Column,
            "view-transition" => PseudoElement::Transition(Part::Root, ANY_TRANSITION),
            "cue" => PseudoElement::Cue(0),
            other => {
                if let Some(name) = UNRENDERED_PSEUDO_ELEMENTS
                    .iter()
                    .find(|name| **name == other)
                {
                    return Ok(PseudoElement::Unrendered(name));
                }
                if other.starts_with("-webkit-") {
                    return Ok(PseudoElement::Unrendered("-webkit-"));
                }
                return Err(ParseError::custom(
                    SelectorParseErrorKind::UnsupportedPseudoClassOrElement,
                ));
            }
        })
    }

    fn parse_functional_pseudo_element(
        &self,
        name: &str,
        arguments: &mut Parser<'i>,
    ) -> Result<PseudoElement, ParseError<Self::Error>> {
        if name.eq_ignore_ascii_case("cue") {
            let list = SelectorList::parse(self, arguments, ParseRelative::No)?;
            let is_compound = list.slice().iter().all(|selector| {
                selector.pseudo_element().is_none()
                    && selector.iter_raw_match_order().all(|component| {
                        !matches!(component, selectors::parser::Component::Combinator(_))
                    })
            });
            if !is_compound {
                return Err(ParseError::custom(
                    SelectorParseErrorKind::UnsupportedPseudoClassOrElement,
                ));
            }
            return Ok(PseudoElement::Cue(intern_cue(list)));
        }
        if name.eq_ignore_ascii_case("highlight") {
            let ident = arguments.expect_ident()?;
            return Ok(PseudoElement::Highlight(intern_highlight(ident)));
        }
        if let Some(part) = Part::ALL[1..]
            .iter()
            .copied()
            .find(|part| part.tag()[2..].eq_ignore_ascii_case(name))
        {
            let star = arguments.try_parse(|input| input.expect_delim('*')).is_ok();
            let name = if star {
                None
            } else {
                arguments
                    .try_parse(|input| input.expect_ident_cloned())
                    .ok()
                    .map(|ident| std::sync::Arc::<str>::from(&*ident))
            };
            let mut classes = Vec::new();
            while arguments.try_parse(|input| input.expect_delim('.')).is_ok() {
                let class = arguments.expect_ident()?;
                classes.push(std::sync::Arc::<str>::from(&**class));
            }
            if !star && name.is_none() && classes.is_empty() {
                return Err(ParseError::custom(
                    SelectorParseErrorKind::UnsupportedPseudoClassOrElement,
                ));
            }
            return Ok(PseudoElement::Transition(
                part,
                intern_transition_arg((name, classes)),
            ));
        }
        if !name.eq_ignore_ascii_case("scroll-button") {
            return Err(ParseError::custom(
                SelectorParseErrorKind::UnsupportedPseudoClassOrElement,
            ));
        }
        let arg = if arguments.try_parse(|input| input.expect_delim('*')).is_ok() {
            ButtonArg::All
        } else {
            let ident = arguments.expect_ident()?.to_ascii_lowercase();
            ButtonArg::ALL
                .into_iter()
                .skip(1)
                .find(|arg| arg.name() == ident)
                .ok_or_else(|| {
                    ParseError::custom(SelectorParseErrorKind::UnsupportedPseudoClassOrElement)
                })?
        };
        Ok(PseudoElement::ScrollButton(arg))
    }
}

#[derive(Clone, Copy)]
pub struct El<'a> {
    pub tree: &'a Tree,
    pub id: NodeId,
    pub virt: Option<Virtual>,
}

impl fmt::Debug for El<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "El({})", self.id)
    }
}

impl<'a> El<'a> {
    pub fn new(tree: &'a Tree, id: NodeId) -> Self {
        Self {
            tree,
            id,
            virt: None,
        }
    }

    pub fn generated(tree: &'a Tree, id: NodeId, virt: Virtual) -> Self {
        Self {
            tree,
            id,
            virt: Some(virt),
        }
    }

    fn virtual_class(virt: Virtual, pc: &PseudoClass) -> bool {
        let state = virt.state;
        let is_button = matches!(virt.kind, Generated::Button(_));
        match pc {
            PseudoClass::Hover => state.has(State::HOVER),
            PseudoClass::Active => state.has(State::ACTIVE),
            PseudoClass::Focus | PseudoClass::FocusWithin => state.has(State::FOCUS),
            PseudoClass::FocusVisible => state.has(State::FOCUS_VISIBLE),
            PseudoClass::Target => state.has(State::TARGET),
            PseudoClass::TargetCurrent => state.has(State::TARGET_CURRENT),
            PseudoClass::TargetBefore => state.has(State::TARGET_BEFORE),
            PseudoClass::TargetAfter => state.has(State::TARGET_AFTER),
            PseudoClass::ActiveViewTransition
            | PseudoClass::ActiveViewTransitionType(_)
            | PseudoClass::Node(_) => false,
            PseudoClass::Disabled => is_button && state.has(State::DISABLED),
            PseudoClass::Enabled => is_button && !state.has(State::DISABLED),
            _ => false,
        }
    }

    fn data(&self) -> &'a Data {
        self.tree.element(self.id).expect("not an element")
    }

    fn sibling(&self, forward: bool) -> Option<Self> {
        let mut current = self.tree.node(self.id);
        loop {
            let next = if forward {
                current.dom.next
            } else {
                current.dom.prev
            }?;
            if self.tree.element(next).is_some() {
                return Some(Self::new(self.tree, next));
            }
            current = self.tree.node(next);
        }
    }

    fn in_host_context(&self, list: &SelectorList<Impl>) -> bool {
        let mut caches = SelectorCaches::default();
        let mut context = MatchingContext::new(
            MatchingMode::Normal,
            None,
            &mut caches,
            QuirksMode::NoQuirks,
            NeedsSelectorFlags::No,
            MatchingForInvalidation::No,
        );
        let mut current = Some(self.id);
        while let Some(id) = current {
            if self.tree.element(id).is_some() {
                let host = self
                    .tree
                    .containing_root(id)
                    .and_then(|root| self.tree.host_of(root))
                    .map(|host| Self::new(self.tree, host));
                let found = context.with_shadow_host(host, |context| {
                    matches_selector_list(list, Self::new(self.tree, id), context)
                });
                if found {
                    return true;
                }
            }
            current = self.tree.composed_parent(id);
        }
        false
    }

    fn exported(&self, outer: &str) -> Option<Name> {
        let mapping = self.data().attr("exportparts")?;
        mapping.split(',').find_map(|entry| {
            let (inner, name) = match entry.split_once(':') {
                Some((inner, name)) => (inner.trim(), name.trim()),
                None => (entry.trim(), entry.trim()),
            };
            (name == outer && !inner.is_empty()).then(|| Name(inner.to_owned()))
        })
    }

    fn is_default(&self) -> bool {
        let data = self.data();
        if data.svg {
            return false;
        }
        match &*data.tag {
            "option" => data.attr("selected").is_some(),
            "input"
                if matches!(
                    data.attr("type").map(str::to_ascii_lowercase).as_deref(),
                    Some("checkbox" | "radio")
                ) =>
            {
                data.attr("checked").is_some()
            }
            _ => {
                is_submit_button(self.tree, self.id)
                    && form_owner(self.tree, self.id)
                        .is_some_and(|form| first_submit(self.tree, form) == Some(self.id))
            }
        }
    }

    fn is_required_control(&self) -> bool {
        let data = self.data();
        match &*data.tag {
            "select" | "textarea" => true,
            "input" => !matches!(
                data.attr("type").map(str::to_ascii_lowercase).as_deref(),
                Some("hidden" | "range" | "color" | "submit" | "image" | "reset" | "button")
            ),
            _ => false,
        }
    }

    fn is_read_write(&self) -> bool {
        let data = self.data();
        let is_editable = match &*data.tag {
            "textarea" => true,
            "input" => !matches!(
                data.attr("type").map(str::to_ascii_lowercase).as_deref(),
                Some(
                    "checkbox"
                        | "radio"
                        | "button"
                        | "submit"
                        | "reset"
                        | "image"
                        | "file"
                        | "hidden"
                        | "range"
                        | "color"
                )
            ),
            _ => return self.is_content_editable(),
        };
        is_editable && data.attr("readonly").is_none() && data.attr("disabled").is_none()
    }

    fn is_content_editable(&self) -> bool {
        let mut current = Some(self.id);
        while let Some(id) = current {
            if let Some(value) = self
                .tree
                .element(id)
                .and_then(|element| element.attr("contenteditable"))
            {
                if value.is_empty()
                    || value.eq_ignore_ascii_case("true")
                    || value.eq_ignore_ascii_case("plaintext-only")
                {
                    return true;
                }
                if value.eq_ignore_ascii_case("false") {
                    return false;
                }
            }
            current = self.tree.composed_parent(id);
        }
        false
    }

    fn language(&self) -> Option<&'a str> {
        self.tree.language(self.id)
    }

    fn directionality(&self) -> bool {
        let mut current = Some(self.id);
        while let Some(id) = current {
            let Some(element) = self.tree.element(id) else {
                break;
            };
            match element.attr("dir").map(str::to_ascii_lowercase).as_deref() {
                Some("ltr") => return false,
                Some("rtl") => return true,
                _ => {}
            }
            if let Some(rtl) = crate::auto_direction(self.tree, id) {
                return rtl;
            }
            current = self.tree.composed_parent(id);
        }
        false
    }

    fn has_focus_within(&self) -> bool {
        if self.data().state.has(State::FOCUS) {
            return true;
        }
        self.tree
            .element_children(self.id)
            .any(|child| Self::new(self.tree, child).has_focus_within())
    }
}

impl selectors::Element for El<'_> {
    type Impl = Impl;

    fn opaque(&self) -> OpaqueElement {
        OpaqueElement::new(self.tree.node(self.id))
    }

    fn parent_element(&self) -> Option<Self> {
        let parent = self.tree.node(self.id).dom.parent?;
        self.tree
            .element(parent)
            .map(|_| Self::new(self.tree, parent))
    }

    fn parent_node_is_shadow_root(&self) -> bool {
        self.tree
            .node(self.id)
            .dom
            .parent
            .is_some_and(|parent| self.tree.is_shadow_root(parent))
    }

    fn containing_shadow_host(&self) -> Option<Self> {
        let root = self.tree.containing_root(self.id)?;
        self.tree
            .host_of(root)
            .map(|host| Self::new(self.tree, host))
    }

    fn assigned_slot(&self) -> Option<Self> {
        self.tree
            .node(self.id)
            .slot
            .map(|slot| Self::new(self.tree, slot))
    }

    fn is_pseudo_element(&self) -> bool {
        self.virt.is_some()
    }

    fn pseudo_element_originating_element(&self) -> Option<Self> {
        Some(match self.virt.map(|virt| virt.kind) {
            Some(Generated::ColumnMarker) => Self::generated(
                self.tree,
                self.id,
                Virtual {
                    kind: Generated::Column,
                    state: State::default(),
                },
            ),
            _ => Self::new(self.tree, self.id),
        })
    }

    fn prev_sibling_element(&self) -> Option<Self> {
        self.sibling(false)
    }

    fn next_sibling_element(&self) -> Option<Self> {
        self.sibling(true)
    }

    fn first_element_child(&self) -> Option<Self> {
        self.tree
            .dom_element_children(self.id)
            .next()
            .map(|child| Self::new(self.tree, child))
    }

    fn is_html_element_in_html_document(&self) -> bool {
        self.data().namespace == Namespace::Html
    }

    fn has_local_name(&self, local_name: &str) -> bool {
        let tag = &self.data().tag;
        tag == local_name
            || self.data().namespace != Namespace::Html && tag.eq_ignore_ascii_case(local_name)
    }

    fn has_namespace(&self, ns: &str) -> bool {
        ns == self.tree.namespace_uri(self.data().namespace)
    }

    fn is_same_type(&self, other: &Self) -> bool {
        self.data().tag == other.data().tag
    }

    fn attr_matches(
        &self,
        _ns: &NamespaceConstraint<&Name>,
        local_name: &Name,
        operation: &AttrSelectorOperation<&Name>,
    ) -> bool {
        let data = self.data();
        let value = data.attr(&local_name.0).or_else(|| {
            data.svg
                .then(|| {
                    data.attrs
                        .iter()
                        .find(|(key, _)| key.eq_ignore_ascii_case(&local_name.0))
                })
                .flatten()
                .map(|(_, value)| value.as_str())
        });
        value.is_some_and(|value| operation.eval_str(value))
    }

    fn match_non_ts_pseudo_class(
        &self,
        pc: &PseudoClass,
        context: &mut MatchingContext<Impl>,
    ) -> bool {
        if let Some(virt) = self.virt {
            return Self::virtual_class(virt, pc);
        }
        let data = self.data();
        match pc {
            PseudoClass::Hover => data.state.has(State::HOVER),
            PseudoClass::Active => data.state.has(State::ACTIVE),
            PseudoClass::Focus => data.state.has(State::FOCUS),
            PseudoClass::FocusVisible => data.state.has(State::FOCUS_VISIBLE),
            PseudoClass::FocusWithin => self.has_focus_within(),
            PseudoClass::Disabled => self.tree.is_disabled(self.id),
            PseudoClass::Enabled => {
                matches!(
                    &*data.tag,
                    "button" | "input" | "select" | "textarea" | "fieldset" | "optgroup" | "option"
                ) && !self.tree.is_disabled(self.id)
            }
            PseudoClass::Checked if data.tag == "option" => self.tree.is_selected(self.id),
            PseudoClass::Checked => {
                data.attr("checked").is_some() && !data.state.has(State::INDETERMINATE)
            }
            PseudoClass::Placeholder => {
                data.attr("placeholder").is_some() && data.attr("value").is_none_or(str::is_empty)
            }
            PseudoClass::Default => self.is_default(),
            PseudoClass::AnyLink => {
                matches!(&*data.tag, "a" | "area") && data.attr("href").is_some()
            }
            PseudoClass::Defined => !data.state.has(State::UNDEFINED),
            PseudoClass::ReadWrite => self.is_read_write(),
            PseudoClass::ReadOnly => !self.is_read_write(),
            PseudoClass::Required => self.is_required_control() && data.attr("required").is_some(),
            PseudoClass::Optional => {
                data.tag == "button"
                    || data.tag == "input" && !self.is_required_control()
                    || self.is_required_control() && data.attr("required").is_none()
            }
            PseudoClass::Valid => data.state.has(State::VALID),
            PseudoClass::Invalid => data.state.has(State::INVALID),
            PseudoClass::UserValid => {
                data.state.has(State::VALID) && data.state.has(State::USER_VALIDITY)
            }
            PseudoClass::UserInvalid => {
                data.state.has(State::INVALID) && data.state.has(State::USER_VALIDITY)
            }
            PseudoClass::InRange => data.state.has(State::IN_RANGE),
            PseudoClass::OutOfRange => data.state.has(State::OUT_OF_RANGE),
            PseudoClass::Open => {
                matches!(&*data.tag, "details" | "dialog") && data.attr("open").is_some()
            }
            PseudoClass::Modal => data.state.has(State::MODAL),
            PseudoClass::Fullscreen => data.state.has(State::FULLSCREEN),
            PseudoClass::PopoverOpen => data.state.has(State::POPOVER_OPEN),
            PseudoClass::Granted => data.state.has(State::GRANTED),
            PseudoClass::Autofill => data.state.has(State::AUTOFILL),
            PseudoClass::Indeterminate => {
                data.state.has(State::INDETERMINATE)
                    || data.tag == "progress" && data.attr("value").is_none()
            }
            PseudoClass::ListBox => data.tag == "select" && !data.svg && !data.is_menu_list(),
            PseudoClass::Quirks => context.quirks_mode() == QuirksMode::Quirks,
            PseudoClass::Target => data.state.has(State::TARGET),
            PseudoClass::TargetCurrent => data.state.has(State::TARGET_CURRENT),
            PseudoClass::TargetBefore => data.state.has(State::TARGET_BEFORE),
            PseudoClass::TargetAfter => data.state.has(State::TARGET_AFTER),
            PseudoClass::ActiveViewTransition => self.tree.transition_of(self.id).is_some(),
            PseudoClass::ActiveViewTransitionType(types) => {
                self.tree.transition_of(self.id).is_some_and(|transition| {
                    types
                        .iter()
                        .any(|wanted| transition.types.iter().any(|known| **known == **wanted))
                })
            }
            PseudoClass::Node(scope) => self.id == *scope,
            PseudoClass::Dir(rtl) => self.directionality() == *rtl,
            PseudoClass::Lang(range) => self.language().is_some_and(|language| {
                language.len() >= range.len()
                    && language[..range.len()].eq_ignore_ascii_case(range)
                    && matches!(language.as_bytes().get(range.len()), None | Some(b'-'))
            }),
            PseudoClass::State(name) => data.states.contains(&name.0),
            PseudoClass::HostContext(list) => self.in_host_context(list),
            PseudoClass::Never(_) => false,
        }
    }

    fn match_pseudo_element(
        &self,
        pe: &PseudoElement,
        _context: &mut MatchingContext<Impl>,
    ) -> bool {
        match (self.virt.map(|virt| virt.kind), pe) {
            (Some(Generated::Group), PseudoElement::ScrollMarkerGroup)
            | (Some(Generated::Marker | Generated::ColumnMarker), PseudoElement::ScrollMarker)
            | (Some(Generated::Column), PseudoElement::Column) => true,
            (Some(Generated::Transition(part, index)), PseudoElement::Transition(wanted, arg)) => {
                part == *wanted
                    && (part == Part::Root
                        || self
                            .tree
                            .transition_of(self.id)
                            .and_then(|transition| transition.names.get(usize::from(index)))
                            .is_some_and(|(name, classes)| transition_matches(*arg, name, classes)))
            }
            (Some(Generated::Button(mask)), PseudoElement::ScrollButton(arg)) => {
                mask & arg.bit() != 0
            }
            _ => false,
        }
    }

    fn apply_selector_flags(&self, flags: ElementSelectorFlags) {
        let mut anchors = 0;
        if flags.contains(ElementSelectorFlags::ANCHORS_RELATIVE_SELECTOR) {
            anchors |= crate::tree::ANCHORS_HAS;
        }
        if flags.contains(ElementSelectorFlags::ANCHORS_RELATIVE_SELECTOR_NON_SUBJECT) {
            anchors |= crate::tree::ANCHORS_HAS_NON_SUBJECT;
        }
        if anchors != 0 {
            let cell = &self.tree.node(self.id).anchors;
            cell.set(cell.get() | anchors);
        }
        let mut positional = 0;
        if flags.intersects(
            ElementSelectorFlags::HAS_SLOW_SELECTOR
                | ElementSelectorFlags::MAY_HAVE_TREE_COUNTING_FUNCTION,
        ) {
            positional |= crate::tree::POSITIONAL_ALL;
        }
        if flags.contains(ElementSelectorFlags::HAS_SLOW_SELECTOR_LATER_SIBLINGS) {
            positional |= crate::tree::POSITIONAL_LATER;
        }
        if flags.contains(ElementSelectorFlags::HAS_EDGE_CHILD_SELECTOR) {
            positional |= crate::tree::POSITIONAL_EDGE;
        }
        if positional != 0
            && self.virt.is_none()
            && let Some(parent) = self.tree.node(self.id).dom.parent
        {
            let cell = &self.tree.node(parent).positional;
            cell.set(cell.get() | positional);
        }
    }

    fn is_link(&self) -> bool {
        let data = self.data();
        data.tag == "a" && data.attr("href").is_some()
    }

    fn is_html_slot_element(&self) -> bool {
        let data = self.data();
        data.tag == "slot" && !data.svg
    }

    fn has_id(&self, id: &Name, case_sensitivity: CaseSensitivity) -> bool {
        self.data()
            .id
            .as_deref()
            .is_some_and(|own| case_sensitivity.eq(own.as_bytes(), id.0.as_bytes()))
    }

    fn has_class(&self, name: &Name, case_sensitivity: CaseSensitivity) -> bool {
        self.data()
            .classes
            .iter()
            .any(|class| case_sensitivity.eq(class.as_bytes(), name.0.as_bytes()))
    }

    fn has_custom_state(&self, name: &Name) -> bool {
        self.data().states.contains(&name.0)
    }

    fn imported_part(&self, name: &Name) -> Option<Name> {
        self.exported(&name.0)
    }

    fn is_part(&self, name: &Name) -> bool {
        self.data()
            .attr("part")
            .is_some_and(|parts| parts.split_ascii_whitespace().any(|part| part == name.0))
    }

    fn is_empty(&self) -> bool {
        self.tree
            .dom_children(self.id)
            .all(|child| match &self.tree.node(child).kind {
                crate::tree::Kind::Text(text) => text.is_empty(),
                crate::tree::Kind::Element(_) => false,
                _ => true,
            })
    }

    fn is_root(&self) -> bool {
        self.id == HTML || self.data().state.has(State::DOCUMENT_ROOT)
    }

    fn add_element_unique_hashes(&self, _filter: &mut BloomFilter) -> bool {
        false
    }
}

fn parse_list(selector: &str) -> Option<SelectorList<Impl>> {
    let selector = rewrite_host_context(selector);
    SelectorList::parse(
        &SelectorParser::default(),
        &mut Parser::new(&selector),
        ParseRelative::No,
    )
    .ok()
}

fn matching_context<'a>(
    caches: &'a mut SelectorCaches,
    tree: &Tree,
    id: NodeId,
) -> MatchingContext<'a, Impl> {
    MatchingContext::new(
        MatchingMode::Normal,
        None,
        caches,
        if tree.mode_of(id) == crate::style::Mode::Quirks {
            QuirksMode::Quirks
        } else {
            QuirksMode::NoQuirks
        },
        NeedsSelectorFlags::No,
        MatchingForInvalidation::No,
    )
}

fn scope_host(tree: &Tree, scope: NodeId) -> Option<El<'_>> {
    let root = if tree.is_shadow_root(scope) {
        Some(scope)
    } else {
        tree.containing_root(scope)
    };
    root.and_then(|root| tree.host_of(root))
        .map(|host| El::new(tree, host))
}

fn scope_element(tree: &Tree, scope: NodeId) -> Option<OpaqueElement> {
    matches!(tree.node(scope).kind, crate::tree::Kind::Element(_))
        .then(|| OpaqueElement::new(tree.node(scope)))
}

pub fn matches(tree: &Tree, id: NodeId, selector: &str, scope: NodeId) -> Option<bool> {
    let list = parse_list(selector)?;
    let mut caches = SelectorCaches::default();
    let mut context = matching_context(&mut caches, tree, id);
    context.scope_element = scope_element(tree, scope);
    Some(context.with_shadow_host(scope_host(tree, id), |context| {
        matches_selector_list(&list, El::new(tree, id), context)
    }))
}

pub fn query(tree: &Tree, scope: NodeId, selector: &str) -> Option<Vec<NodeId>> {
    let list = parse_list(selector)?;
    let mut caches = SelectorCaches::default();
    let mut context = matching_context(&mut caches, tree, scope);
    context.scope_element = scope_element(tree, scope);
    let host = scope_host(tree, scope);
    let mut found = Vec::new();
    let mut stack: Vec<NodeId> = tree.dom_element_children(scope).collect();
    stack.reverse();
    context.with_shadow_host(host, |context| {
        while let Some(id) = stack.pop() {
            if matches_selector_list(&list, El::new(tree, id), context) {
                found.push(id);
            }
            let start = stack.len();
            stack.extend(tree.dom_element_children(id));
            stack[start..].reverse();
        }
    });
    Some(found)
}

fn is_submit_button(tree: &crate::tree::Tree, id: NodeId) -> bool {
    let Some(element) = tree.element(id).filter(|element| !element.svg) else {
        return false;
    };
    let kind = element.attr("type").map(str::to_ascii_lowercase);
    match element.tag.as_str() {
        "button" => !matches!(kind.as_deref(), Some("reset" | "button")),
        "input" => matches!(kind.as_deref(), Some("submit" | "image")),
        _ => false,
    }
}

fn form_owner(tree: &crate::tree::Tree, id: NodeId) -> Option<NodeId> {
    let is_form = |id: NodeId| {
        tree.element(id)
            .is_some_and(|element| !element.svg && element.tag == "form")
    };
    if let Some(wanted) = tree.element(id)?.attr("form") {
        let mut stack = vec![dom_root(tree, id)];
        while let Some(at) = stack.pop() {
            stack.extend(tree.dom_element_children(at));
            if is_form(at) && tree.element(at).and_then(|form| form.attr("id")) == Some(wanted) {
                return Some(at);
            }
        }
        return None;
    }
    std::iter::successors(tree.dom_parent(id), |&at| tree.dom_parent(at)).find(|&at| is_form(at))
}

fn dom_root(tree: &crate::tree::Tree, id: NodeId) -> NodeId {
    std::iter::successors(Some(id), |&at| tree.dom_parent(at))
        .last()
        .unwrap_or(id)
}

fn first_submit(tree: &crate::tree::Tree, form: NodeId) -> Option<NodeId> {
    let scope = if tree.element(form)?.attr("id").is_some() {
        dom_root(tree, form)
    } else {
        form
    };
    let mut stack: Vec<NodeId> = tree.dom_element_children(scope).collect();
    stack.reverse();
    while let Some(at) = stack.pop() {
        if is_submit_button(tree, at) && form_owner(tree, at) == Some(form) {
            return Some(at);
        }
        let start = stack.len();
        stack.extend(tree.dom_element_children(at));
        stack[start..].reverse();
    }
    None
}

#[cfg(test)]
mod tests {
    use super::parse_list;

    #[test]
    fn parses_scroll_pseudos() {
        for selector in [
            ".s::scroll-marker-group",
            ".s::scroll-button(*)",
            ".s::scroll-button(inline-start):disabled",
            "div::scroll-marker:target-current",
            "div::scroll-marker:target-before:hover",
            ".s::column::scroll-marker",
        ] {
            assert!(parse_list(selector).is_some(), "{selector}");
        }
        for selector in [".s::scroll-button()", ".s::scroll-button(sideways)"] {
            assert!(parse_list(selector).is_none(), "{selector}");
        }
    }
}
