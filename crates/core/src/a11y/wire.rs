use accesskit::{
    Action, AriaCurrent, HasPopup, Invalid, Live, Node, Orientation, Role, Toggled, VerticalOffset,
};

use super::{Accessibility, Diff, Side};
use crate::tree::{HTML, NodeId};

pub const VERSION: u32 = 1;

pub const FLAG_DISABLED: u32 = 1;
pub const FLAG_READ_ONLY: u32 = 1 << 1;
pub const FLAG_REQUIRED: u32 = 1 << 2;
pub const FLAG_BUSY: u32 = 1 << 3;
pub const FLAG_MODAL: u32 = 1 << 4;
pub const FLAG_MULTISELECTABLE: u32 = 1 << 5;
pub const FLAG_LIVE_ATOMIC: u32 = 1 << 6;
pub const FLAG_CLIPS_CHILDREN: u32 = 1 << 7;
pub const FLAG_SURFACE: u32 = 1 << 8;
pub const FLAG_ARIA_ROLE: u32 = 1 << 9;
pub const FLAG_TITLE_DESCRIPTION: u32 = 1 << 10;
pub const FLAG_INLINE: u32 = 1 << 11;
pub const FLAG_STITCH_BREAK: u32 = 1 << 12;
pub const FLAG_LIST_ITEM: u32 = 1 << 13;
pub const FLAG_EDITABLE: u32 = 1 << 14;
pub const FLAG_DEFAULT_ACTION: u32 = 1 << 15;
pub const GAUGE_SHIFT: u32 = 16;

pub const TAG_END: u8 = 0;
pub const TAG_LABEL: u8 = 1;
pub const TAG_DESCRIPTION: u8 = 2;
pub const TAG_VALUE: u8 = 3;
pub const TAG_PLACEHOLDER: u8 = 4;
pub const TAG_URL: u8 = 5;
pub const TAG_NUMERIC_VALUE: u8 = 6;
pub const TAG_MIN: u8 = 7;
pub const TAG_MAX: u8 = 8;
pub const TAG_STEP: u8 = 9;
pub const TAG_LEVEL: u8 = 10;
pub const TAG_POSINSET: u8 = 11;
pub const TAG_SETSIZE: u8 = 12;
pub const TAG_LIVE: u8 = 13;
pub const TAG_CURRENT: u8 = 14;
pub const TAG_HAS_POPUP: u8 = 15;
pub const TAG_INVALID: u8 = 16;
pub const TAG_ORIENTATION: u8 = 17;
pub const TAG_CONTROLS: u8 = 18;
pub const TAG_TRANSFORM: u8 = 19;
pub const TAG_SCROLL: u8 = 20;
pub const TAG_KIND: u8 = 21;
pub const TAG_RELEVANT: u8 = 22;
pub const TAG_VERTICAL_OFFSET: u8 = 23;
pub const TAG_CUSTOM_ACTIONS: u8 = 24;
pub const TAG_NAME_SOURCE: u8 = 25;
pub const TAG_ROLE_DESCRIPTION: u8 = 26;
pub const TAG_BLOCK: u8 = 27;
pub const TAG_SPAN: u8 = 28;

pub const KIND_TEXT: u8 = 1;
pub const KIND_BUTTON: u8 = 2;
pub const KIND_LINK: u8 = 3;
pub const KIND_HEADING: u8 = 4;
pub const KIND_IMAGE: u8 = 5;
pub const KIND_CHECKBOX: u8 = 6;
pub const KIND_RADIO: u8 = 7;
pub const KIND_SWITCH: u8 = 8;
pub const KIND_TEXT_FIELD: u8 = 9;
pub const KIND_SEARCH_FIELD: u8 = 10;
pub const KIND_ADJUSTABLE: u8 = 11;
pub const KIND_PROGRESS: u8 = 12;
pub const KIND_POPUP_BUTTON: u8 = 13;
pub const KIND_TAB: u8 = 14;
pub const KIND_OPTION: u8 = 15;
pub const KIND_MENU_ITEM: u8 = 16;
pub const KIND_EMBEDDED: u8 = 17;

pub const ROLE_COUNT: u8 = Role::Terminal as u8 + 1;

pub fn platform_kind(node: &Node) -> Option<u8> {
    let kind = match node.role() {
        Role::Label if node.children().is_empty() => KIND_TEXT,
        Role::Button | Role::DefaultButton | Role::DisclosureTriangle | Role::ColorWell => {
            KIND_BUTTON
        }
        role if super::role::is_link(role) => KIND_LINK,
        Role::Heading | Role::DocSubtitle => KIND_HEADING,
        Role::Image | Role::Canvas | Role::GraphicsSymbol | Role::DocCover => KIND_IMAGE,
        Role::CheckBox | Role::MenuItemCheckBox => KIND_CHECKBOX,
        Role::RadioButton | Role::MenuItemRadio => KIND_RADIO,
        Role::Switch => KIND_SWITCH,
        Role::TextInput
        | Role::EmailInput
        | Role::PasswordInput
        | Role::PhoneNumberInput
        | Role::UrlInput
        | Role::MultilineTextInput
        | Role::NumberInput
        | Role::EditableComboBox
        | Role::DateInput
        | Role::DateTimeInput
        | Role::WeekInput
        | Role::MonthInput
        | Role::TimeInput => KIND_TEXT_FIELD,
        Role::SearchInput => KIND_SEARCH_FIELD,
        Role::Slider | Role::SpinButton => KIND_ADJUSTABLE,
        Role::ProgressIndicator | Role::Meter => KIND_PROGRESS,
        Role::ComboBox => KIND_POPUP_BUTTON,
        Role::Tab => KIND_TAB,
        Role::ListBoxOption | Role::MenuListOption | Role::TreeItem => KIND_OPTION,
        Role::MenuItem => KIND_MENU_ITEM,
        Role::EmbeddedObject | Role::Iframe | Role::IframePresentational => KIND_EMBEDDED,
        _ => return None,
    };
    Some(kind)
}

pub fn role_name(code: u8) -> &'static str {
    Role::n(code).map_or("Unknown", |role| super::role::name(role, false))
}

struct Writer<'a>(&'a mut Vec<u8>);

impl Writer<'_> {
    fn u8(&mut self, value: u8) {
        self.0.push(value);
    }

    fn u32(&mut self, value: u32) {
        self.0.extend_from_slice(&value.to_le_bytes());
    }

    fn f32(&mut self, value: f32) {
        self.0.extend_from_slice(&value.to_le_bytes());
    }

    fn f64(&mut self, value: f64) {
        self.0.extend_from_slice(&value.to_le_bytes());
    }

    fn text(&mut self, tag: u8, value: Option<&str>) {
        if let Some(value) = value {
            self.u8(tag);
            self.u32(value.len() as u32);
            self.0.extend_from_slice(value.as_bytes());
        }
    }

    fn number(&mut self, tag: u8, value: Option<f64>) {
        if let Some(value) = value {
            self.u8(tag);
            self.f64(value);
        }
    }

    fn count(&mut self, tag: u8, value: Option<usize>) {
        if let Some(value) = value {
            self.u8(tag);
            self.u32(value as u32);
        }
    }

    fn code(&mut self, tag: u8, value: Option<u8>) {
        if let Some(value) = value {
            self.u8(tag);
            self.u8(value);
        }
    }
}

fn state(value: Option<bool>) -> u8 {
    match value {
        None => 0,
        Some(false) => 1,
        Some(true) => 2,
    }
}

fn flags(node: &Node, surface: bool, side: Side) -> u32 {
    [
        (surface, FLAG_SURFACE),
        (side.aria_role, FLAG_ARIA_ROLE),
        (side.title_description, FLAG_TITLE_DESCRIPTION),
        (side.inline, FLAG_INLINE),
        (side.stitch_break, FLAG_STITCH_BREAK),
        (side.list_item, FLAG_LIST_ITEM),
        (side.editable, FLAG_EDITABLE),
        (side.default_action, FLAG_DEFAULT_ACTION),
        (node.is_disabled(), FLAG_DISABLED),
        (node.is_read_only(), FLAG_READ_ONLY),
        (node.is_required(), FLAG_REQUIRED),
        (node.is_busy(), FLAG_BUSY),
        (node.is_modal(), FLAG_MODAL),
        (node.is_multiselectable(), FLAG_MULTISELECTABLE),
        (node.is_live_atomic(), FLAG_LIVE_ATOMIC),
        (node.clips_children(), FLAG_CLIPS_CHILDREN),
    ]
    .into_iter()
    .filter(|(present, _)| *present)
    .fold(0, |bits, (_, bit)| bits | bit)
        | side.gauge.map_or(0, |region| region as u32 + 1) << GAUGE_SHIFT
}

fn actions(node: &Node) -> u32 {
    let mut bits = 0;
    for action in [
        Action::Click,
        Action::Focus,
        Action::Blur,
        Action::Collapse,
        Action::Expand,
        Action::CustomAction,
        Action::Decrement,
        Action::Increment,
        Action::HideTooltip,
        Action::ShowTooltip,
        Action::ReplaceSelectedText,
        Action::ScrollDown,
        Action::ScrollLeft,
        Action::ScrollRight,
        Action::ScrollUp,
        Action::ScrollIntoView,
        Action::ScrollToPoint,
        Action::SetScrollOffset,
        Action::SetTextSelection,
        Action::SetSequentialFocusNavigationStartingPoint,
        Action::SetValue,
        Action::ShowContextMenu,
    ] {
        if node.supports_action(action) {
            bits |= 1 << action as u8;
        }
    }
    bits
}

fn node(out: &mut Writer, id: NodeId, node: &Node, surface: bool, side: Side) {
    out.u32(id);
    out.u8(node.role() as u8);
    out.u8(match node.toggled() {
        None => 0,
        Some(Toggled::False) => 1,
        Some(Toggled::True) => 2,
        Some(Toggled::Mixed) => 3,
    });
    out.u8(state(node.is_expanded()));
    out.u8(state(node.is_selected()));
    out.u32(actions(node));
    out.u32(flags(node, surface, side));
    let bounds = node.bounds();
    for value in bounds.map_or([f32::NAN; 4], |rect| {
        [rect.x0, rect.y0, rect.width(), rect.height()].map(|value| value as f32)
    }) {
        out.f32(value);
    }
    let children = node.children();
    out.u32(children.len() as u32);
    for child in children {
        out.u32(child.0 as u32);
    }
    out.text(TAG_LABEL, node.label());
    out.text(TAG_DESCRIPTION, node.description());
    out.text(TAG_VALUE, node.value());
    out.text(TAG_PLACEHOLDER, node.placeholder());
    out.text(TAG_URL, node.url());
    out.text(TAG_ROLE_DESCRIPTION, node.role_description());
    out.count(TAG_BLOCK, (side.block != 0).then_some(side.block as usize));
    let spans = (node.row_span(), node.column_span());
    if spans != (None, None) {
        out.u8(TAG_SPAN);
        out.u32(spans.0.unwrap_or(1) as u32);
        out.u32(spans.1.unwrap_or(1) as u32);
    }
    out.number(TAG_NUMERIC_VALUE, node.numeric_value());
    out.number(TAG_MIN, node.min_numeric_value());
    out.number(TAG_MAX, node.max_numeric_value());
    out.number(TAG_STEP, node.numeric_value_step());
    out.count(TAG_LEVEL, node.level());
    out.count(TAG_POSINSET, node.position_in_set());
    out.count(TAG_SETSIZE, node.size_of_set());
    out.code(
        TAG_LIVE,
        node.live().map(|live| match live {
            Live::Off => 0,
            Live::Polite => 1,
            Live::Assertive => 2,
        }),
    );
    out.code(
        TAG_CURRENT,
        node.aria_current().map(|current| match current {
            AriaCurrent::False => 0,
            AriaCurrent::True => 1,
            AriaCurrent::Page => 2,
            AriaCurrent::Step => 3,
            AriaCurrent::Location => 4,
            AriaCurrent::Date => 5,
            AriaCurrent::Time => 6,
        }),
    );
    out.code(
        TAG_HAS_POPUP,
        node.has_popup().map(|popup| match popup {
            HasPopup::Menu => 1,
            HasPopup::Listbox => 2,
            HasPopup::Tree => 3,
            HasPopup::Grid => 4,
            HasPopup::Dialog => 5,
        }),
    );
    out.code(
        TAG_INVALID,
        node.invalid().map(|invalid| match invalid {
            Invalid::True => 1,
            Invalid::Grammar => 2,
            Invalid::Spelling => 3,
        }),
    );
    out.code(
        TAG_ORIENTATION,
        node.orientation().map(|orientation| match orientation {
            Orientation::Horizontal => 0,
            Orientation::Vertical => 1,
        }),
    );
    let controls = node.controls();
    if !controls.is_empty() {
        out.u8(TAG_CONTROLS);
        out.u32(controls.len() as u32);
        for id in controls {
            out.u32(id.0 as u32);
        }
    }
    if let Some(transform) = node.transform() {
        out.u8(TAG_TRANSFORM);
        for value in transform.as_coeffs() {
            out.f32(value as f32);
        }
    }
    if let (Some(x), Some(y)) = (node.scroll_x(), node.scroll_y()) {
        out.u8(TAG_SCROLL);
        let min_x = node.scroll_x_min().unwrap_or(0.0);
        let min_y = node.scroll_y_min().unwrap_or(0.0);
        for value in [
            x - min_x,
            y - min_y,
            node.scroll_x_max().unwrap_or(0.0) - min_x,
            node.scroll_y_max().unwrap_or(0.0) - min_y,
        ] {
            out.f32(value as f32);
        }
    }
    out.code(TAG_KIND, platform_kind(node));
    out.code(TAG_RELEVANT, (side.relevant != 0).then_some(side.relevant));
    out.code(
        TAG_NAME_SOURCE,
        (side.source != super::NameSource::None).then_some(side.source as u8),
    );
    out.code(
        TAG_VERTICAL_OFFSET,
        node.vertical_offset().map(|offset| match offset {
            VerticalOffset::Subscript => 1,
            VerticalOffset::Superscript => 2,
        }),
    );
    let actions = node.custom_actions();
    if !actions.is_empty() {
        out.u8(TAG_CUSTOM_ACTIONS);
        out.u32(actions.len() as u32);
        for action in actions {
            out.u32(action.id as u32);
            out.u32(action.description.len() as u32);
            out.0.extend_from_slice(action.description.as_bytes());
        }
    }
    out.u8(TAG_END);
}

fn header(out: &mut Writer, full: bool, focus: NodeId, count: usize, removed: &[NodeId]) {
    out.u32(VERSION);
    out.u32(u32::from(full));
    out.u32(HTML);
    out.u32(focus);
    out.u32(count as u32);
    out.u32(removed.len() as u32);
    for &id in removed {
        out.u32(id);
    }
}

pub fn tree(a11y: &Accessibility, out: &mut Vec<u8>) {
    out.clear();
    let order = a11y.order();
    let mut writer = Writer(out);
    header(&mut writer, true, a11y.focus(), order.len(), &[]);
    for id in order {
        if let Some(found) = a11y.node(id) {
            node(&mut writer, id, found, a11y.is_surface(id), a11y.side(id));
        }
    }
}

pub fn diff(a11y: &Accessibility, diff: &Diff, out: &mut Vec<u8>) {
    out.clear();
    let mut writer = Writer(out);
    header(
        &mut writer,
        diff.full,
        diff.focus,
        diff.nodes.len(),
        &diff.removed,
    );
    for &id in &diff.nodes {
        if let Some(found) = a11y.node(id) {
            node(&mut writer, id, found, a11y.is_surface(id), a11y.side(id));
        }
    }
}
