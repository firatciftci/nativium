use accesskit::{Action, Node, Role};

use super::Accessibility;
use crate::tree::{HTML, NodeId};

pub const KEYS: &str = "ARTICLE,BLOCKQUOTE,BUTTON,CHECKBOX,COMBOBOX,CONTROL,FOCUSABLE,FRAME,GRAPHIC,H1,H2,H3,H4,H5,H6,HEADING,HEADING_SAME,LANDMARK,LINK,LIST,LIST_ITEM,LIVE,MAIN,MEDIA,PARAGRAPH,RADIO,RADIO_GROUP,SECTION,TABLE,TEXT_FIELD,TREE,UNVISITED_LINK,VISITED_LINK";

fn is_heading(role: Role) -> bool {
    matches!(role, Role::Heading | Role::DocSubtitle)
}

fn is_link(role: Role) -> bool {
    matches!(
        role,
        Role::Link | Role::DocBackLink | Role::DocBiblioRef | Role::DocGlossRef | Role::DocNoteRef
    )
}

fn is_text_field(role: Role) -> bool {
    super::role::is_text_field(role)
}

fn is_control(role: Role) -> bool {
    matches!(
        role,
        Role::Button
            | Role::DefaultButton
            | Role::CheckBox
            | Role::ColorWell
            | Role::ComboBox
            | Role::DateInput
            | Role::DateTimeInput
            | Role::MonthInput
            | Role::WeekInput
            | Role::TimeInput
            | Role::DisclosureTriangle
            | Role::ListBox
            | Role::MenuItem
            | Role::MenuItemCheckBox
            | Role::MenuItemRadio
            | Role::MenuListOption
            | Role::RadioButton
            | Role::ScrollBar
            | Role::Slider
            | Role::SpinButton
            | Role::Switch
            | Role::Tab
            | Role::Tree
            | Role::TreeGrid
            | Role::TreeItem
    ) || is_text_field(role)
}

fn is_landmark(role: Role) -> bool {
    matches!(
        role,
        Role::Application
            | Role::Article
            | Role::Banner
            | Role::Complementary
            | Role::ContentInfo
            | Role::Footer
            | Role::Form
            | Role::Header
            | Role::Main
            | Role::Navigation
            | Role::Region
            | Role::Search
            | Role::Section
    )
}

fn is_frame(role: Role) -> bool {
    matches!(role, Role::Iframe | Role::IframePresentational)
}

fn level(node: &Node) -> usize {
    node.level().unwrap_or(0)
}

fn matches(key: &str, start: &Node, node: &Node) -> bool {
    let role = node.role();
    match key {
        "ARTICLE" => role == Role::Article,
        "BLOCKQUOTE" => role == Role::Blockquote,
        "BUTTON" => matches!(role, Role::Button | Role::DefaultButton | Role::Switch),
        "CHECKBOX" => matches!(role, Role::CheckBox | Role::MenuItemCheckBox),
        "COMBOBOX" => matches!(role, Role::ComboBox | Role::EditableComboBox),
        "CONTROL" => {
            is_control(role)
                || (node.supports_action(Action::Focus)
                    && !is_frame(role)
                    && !is_link(role)
                    && role != Role::RootWebArea)
        }
        "FOCUSABLE" => {
            node.supports_action(Action::Focus) && !is_frame(role) && role != Role::RootWebArea
        }
        "FRAME" => role == Role::Iframe,
        "GRAPHIC" => matches!(
            role,
            Role::Image
                | Role::Canvas
                | Role::SvgRoot
                | Role::GraphicsSymbol
                | Role::DocCover
                | Role::Video
        ),
        "H1" | "H2" | "H3" | "H4" | "H5" | "H6" => {
            is_heading(role) && key[1..].parse::<usize>().ok() == Some(level(node))
        }
        "HEADING" => is_heading(role),
        "HEADING_SAME" => {
            role == Role::Heading && start.role() == Role::Heading && level(node) == level(start)
        }
        "LANDMARK" => is_landmark(role),
        "LINK" => is_link(role),
        "LIST" => matches!(
            role,
            Role::List | Role::DescriptionList | Role::DocBibliography | Role::ListBox
        ),
        "LIST_ITEM" => matches!(
            role,
            Role::ListItem
                | Role::ListBoxOption
                | Role::Term
                | Role::DocBiblioEntry
                | Role::DocEndnote
        ),
        "LIVE" => node.live().is_some(),
        "MAIN" => role == Role::Main,
        "MEDIA" => matches!(role, Role::Audio | Role::Video),
        "RADIO" => matches!(role, Role::RadioButton | Role::MenuItemRadio),
        "RADIO_GROUP" => role == Role::RadioGroup,
        "SECTION" => is_landmark(role) || role == Role::Heading,
        "TABLE" => matches!(role, Role::Table | Role::Grid | Role::TreeGrid),
        "TEXT_FIELD" | "TREE" => is_text_field(role),
        "UNVISITED_LINK" => role == Role::Link && !node.is_visited(),
        "VISITED_LINK" => role == Role::Link && node.is_visited(),
        _ => false,
    }
}

impl Accessibility {
    pub fn find(&self, start: NodeId, key: &str, forwards: bool) -> Option<NodeId> {
        let order = self.order();
        let from = order.iter().position(|&id| id == start)?;
        let origin = self.node(start)?;
        let test = |id: &&NodeId| {
            if key == "PARAGRAPH" {
                return self.paragraph(start, **id);
            }
            self.node(**id)
                .is_some_and(|node| matches(key, origin, node))
        };
        if forwards {
            order[from + 1..].iter().find(test).copied()
        } else if start == HTML {
            order[1..].iter().rev().find(test).copied()
        } else {
            order[..from].iter().rev().find(test).copied()
        }
    }

    fn block_container(&self, id: NodeId) -> bool {
        self.node(id).is_some_and(|node| {
            node.role() == Role::Paragraph
                || !self.side(id).inline
                    && !matches!(node.role(), Role::TextRun | Role::LineBreak | Role::Unknown)
                    && !(node.role() == Role::Label && node.children().is_empty())
        })
    }

    fn holds_block_or_control(&self, id: NodeId) -> bool {
        self.node(id).is_some_and(|node| {
            node.children().iter().any(|&child| {
                let child = child.0 as NodeId;
                self.node(child)
                    .is_some_and(|inner| is_control(inner.role()))
                    || self.block_container(child)
                    || self.holds_block_or_control(child)
            })
        })
    }

    fn contains(&self, ancestor: NodeId, id: NodeId) -> bool {
        ancestor == id
            || self.node(ancestor).is_some_and(|node| {
                node.children()
                    .iter()
                    .any(|&child| self.contains(child.0 as NodeId, id))
            })
    }

    fn paragraph(&self, start: NodeId, id: NodeId) -> bool {
        let Some(node) = self.node(id) else {
            return false;
        };
        let role = node.role();
        if start != id && self.contains(id, start) {
            return false;
        }
        if role == Role::Paragraph {
            return true;
        }
        self.block_container(id)
            && !matches!(
                role,
                Role::List
                    | Role::DescriptionList
                    | Role::DocBibliography
                    | Role::ListBox
                    | Role::Table
                    | Role::Grid
                    | Role::TreeGrid
                    | Role::RootWebArea
                    | Role::Document
            )
            && !is_control(role)
            && !self.holds_block_or_control(id)
    }
}
