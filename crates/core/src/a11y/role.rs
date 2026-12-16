use accesskit::{Role, VerticalOffset};

use crate::tree::{Element, State};

pub fn aria(token: &str) -> Option<Role> {
    Some(match token {
        "alert" => Role::Alert,
        "alertdialog" => Role::AlertDialog,
        "application" => Role::Application,
        "article" => Role::Article,
        "banner" => Role::Banner,
        "blockquote" => Role::Blockquote,
        "button" => Role::Button,
        "caption" => Role::Caption,
        "cell" => Role::Cell,
        "checkbox" => Role::CheckBox,
        "code" => Role::Code,
        "columnheader" => Role::ColumnHeader,
        "combobox" => Role::ComboBox,
        "complementary" => Role::Complementary,
        "contentinfo" => Role::ContentInfo,
        "definition" => Role::Definition,
        "deletion" => Role::ContentDeletion,
        "directory" => Role::List,
        "dialog" => Role::Dialog,
        "document" => Role::Document,
        "doc-abstract" => Role::DocAbstract,
        "doc-acknowledgments" => Role::DocAcknowledgements,
        "doc-afterword" => Role::DocAfterword,
        "doc-appendix" => Role::DocAppendix,
        "doc-backlink" => Role::DocBackLink,
        "doc-biblioentry" => Role::DocBiblioEntry,
        "doc-bibliography" => Role::DocBibliography,
        "doc-biblioref" => Role::DocBiblioRef,
        "doc-chapter" => Role::DocChapter,
        "doc-colophon" => Role::DocColophon,
        "doc-conclusion" => Role::DocConclusion,
        "doc-cover" => Role::DocCover,
        "doc-credit" => Role::DocCredit,
        "doc-credits" => Role::DocCredits,
        "doc-dedication" => Role::DocDedication,
        "doc-endnote" => Role::DocEndnote,
        "doc-endnotes" => Role::DocEndnotes,
        "doc-epigraph" => Role::DocEpigraph,
        "doc-epilogue" => Role::DocEpilogue,
        "doc-errata" => Role::DocErrata,
        "doc-example" => Role::DocExample,
        "doc-footnote" => Role::DocFootnote,
        "doc-foreword" => Role::DocForeword,
        "doc-glossary" => Role::DocGlossary,
        "doc-glossref" => Role::DocGlossRef,
        "doc-index" => Role::DocIndex,
        "doc-introduction" => Role::DocIntroduction,
        "doc-noteref" => Role::DocNoteRef,
        "doc-notice" => Role::DocNotice,
        "doc-pagebreak" => Role::DocPageBreak,
        "doc-pagefooter" => Role::DocPageFooter,
        "doc-pageheader" => Role::DocPageHeader,
        "doc-pagelist" => Role::DocPageList,
        "doc-part" => Role::DocPart,
        "doc-preface" => Role::DocPreface,
        "doc-prologue" => Role::DocPrologue,
        "doc-pullquote" => Role::DocPullquote,
        "doc-qna" => Role::DocQna,
        "doc-subtitle" => Role::DocSubtitle,
        "doc-tip" => Role::DocTip,
        "doc-toc" => Role::DocToc,
        "emphasis" => Role::Emphasis,
        "feed" => Role::Feed,
        "figure" => Role::Figure,
        "form" => Role::Form,
        "generic" => Role::GenericContainer,
        "grid" => Role::Grid,
        "gridcell" => Role::GridCell,
        "group" => Role::Group,
        "heading" => Role::Heading,
        "img" | "image" => Role::Image,
        "insertion" => Role::ContentInsertion,
        "link" => Role::Link,
        "list" => Role::List,
        "listbox" => Role::ListBox,
        "listitem" => Role::ListItem,
        "log" => Role::Log,
        "main" => Role::Main,
        "mark" => Role::Mark,
        "marquee" => Role::Marquee,
        "math" => Role::Math,
        "menu" => Role::Menu,
        "menubar" => Role::MenuBar,
        "menuitem" => Role::MenuItem,
        "menuitemcheckbox" => Role::MenuItemCheckBox,
        "menuitemradio" => Role::MenuItemRadio,
        "meter" => Role::Meter,
        "navigation" => Role::Navigation,
        "note" => Role::Note,
        "option" => Role::ListBoxOption,
        "paragraph" => Role::Paragraph,
        "progressbar" => Role::ProgressIndicator,
        "radio" => Role::RadioButton,
        "radiogroup" => Role::RadioGroup,
        "region" => Role::Region,
        "row" => Role::Row,
        "rowgroup" => Role::RowGroup,
        "rowheader" => Role::RowHeader,
        "scrollbar" => Role::ScrollBar,
        "search" => Role::Search,
        "searchbox" => Role::SearchInput,
        "separator" => Role::Splitter,
        "slider" => Role::Slider,
        "spinbutton" => Role::SpinButton,
        "status" => Role::Status,
        "strong" => Role::Strong,
        "switch" => Role::Switch,
        "tab" => Role::Tab,
        "table" => Role::Table,
        "tablist" => Role::TabList,
        "tabpanel" => Role::TabPanel,
        "term" => Role::Term,
        "textbox" => Role::TextInput,
        "time" => Role::Time,
        "timer" => Role::Timer,
        "subscript" | "superscript" => Role::GenericContainer,
        "toolbar" => Role::Toolbar,
        "tooltip" => Role::Tooltip,
        "tree" => Role::Tree,
        "treegrid" => Role::TreeGrid,
        "treeitem" => Role::TreeItem,
        _ => return None,
    })
}

pub enum Explicit {
    Role(Role),
    Presentational,
}

pub fn explicit(element: &Element) -> Option<Explicit> {
    let value = element.aria("role")?;
    for token in value.split_ascii_whitespace() {
        let token = token.to_ascii_lowercase();
        if matches!(token.as_str(), "none" | "presentation") {
            return Some(Explicit::Presentational);
        }
        if let Some(role) = aria(&token) {
            return Some(Explicit::Role(role));
        }
    }
    None
}

pub fn vertical_offset(element: &Element) -> Option<VerticalOffset> {
    if let Some(value) = element.aria("role") {
        for token in value.split_ascii_whitespace() {
            let token = token.to_ascii_lowercase();
            match token.as_str() {
                "subscript" => return Some(VerticalOffset::Subscript),
                "superscript" => return Some(VerticalOffset::Superscript),
                "none" | "presentation" => return None,
                _ if aria(&token).is_some() => return None,
                _ => {}
            }
        }
    }
    match element.tag.as_str() {
        "sub" => Some(VerticalOffset::Subscript),
        "sup" => Some(VerticalOffset::Superscript),
        _ => None,
    }
}

pub fn input_type(element: &Element) -> String {
    let kind = element
        .attr("type")
        .unwrap_or("text")
        .trim()
        .to_ascii_lowercase();
    match kind.as_str() {
        "button" | "checkbox" | "color" | "date" | "datetime-local" | "email" | "file"
        | "hidden" | "image" | "month" | "number" | "password" | "radio" | "range" | "reset"
        | "search" | "submit" | "tel" | "text" | "time" | "url" | "week" => kind,
        _ => "text".to_owned(),
    }
}

pub fn is_multiline_select(element: &Element) -> bool {
    element.attr("multiple").is_some()
        || element
            .attr("size")
            .and_then(|size| size.trim().parse::<u32>().ok())
            .is_some_and(|size| size > 1)
}

pub struct Scope {
    pub sectioning: bool,
    pub in_select: Option<bool>,
    pub list_parent: bool,
    pub table: bool,
}

pub fn implicit(element: &Element, scope: &Scope) -> Option<Role> {
    Some(match element.tag.as_str() {
        "a" if element.attr("href").is_some() || element.state.has(State::CLICK_LISTENER) => {
            Role::Link
        }
        "area" if element.attr("href").is_some() => Role::Link,
        "abbr" => Role::Abbr,
        "address" => Role::Group,
        "article" => Role::Article,
        "aside" => Role::Complementary,
        "blockquote" => Role::Blockquote,
        "br" => Role::LineBreak,
        "button" | "geolocation" => Role::Button,
        tag if tag.starts_with("::scroll-button(") => Role::Button,
        "canvas" => Role::Canvas,
        "caption" => Role::Caption,
        "code" => Role::Code,
        "datalist" => Role::ListBox,
        "dd" => Role::Definition,
        "del" | "s" => Role::ContentDeletion,
        "details" => Role::Details,
        "dfn" | "dt" => Role::Term,
        "dialog" => Role::Dialog,
        "dl" => Role::DescriptionList,
        "em" => Role::Emphasis,
        "fieldset" | "optgroup" | "hgroup" => Role::Group,
        "figcaption" => Role::FigureCaption,
        "figure" => Role::Figure,
        "footer" if scope.sectioning => Role::SectionFooter,
        "footer" => Role::ContentInfo,
        "form" => Role::Form,
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => Role::Heading,
        "header" if scope.sectioning => Role::SectionHeader,
        "header" => Role::Banner,
        "hr" => Role::Splitter,
        "iframe" => Role::Iframe,
        "img" => Role::Image,
        "input" => match input_type(element).as_str() {
            "button" | "submit" | "reset" | "image" | "file" => Role::Button,
            "checkbox" => Role::CheckBox,
            "radio" => Role::RadioButton,
            "range" => Role::Slider,
            "number" => Role::SpinButton,
            "color" => Role::ColorWell,
            "date" => Role::DateInput,
            "datetime-local" => Role::DateTimeInput,
            "month" => Role::MonthInput,
            "week" => Role::WeekInput,
            "time" => Role::TimeInput,
            "hidden" => return None,
            _ if element.attr("list").is_some() => Role::EditableComboBox,
            "search" => Role::SearchInput,
            "email" => Role::EmailInput,
            "password" => Role::PasswordInput,
            "tel" => Role::PhoneNumberInput,
            "url" => Role::UrlInput,
            _ => Role::TextInput,
        },
        "ins" => Role::ContentInsertion,
        "label" => Role::Label,
        "legend" => Role::Legend,
        "li" if scope.list_parent => Role::ListItem,
        "::marker" => Role::ListMarker,
        crate::tree::GENERATED_IMAGE => Role::Image,
        "main" => Role::Main,
        "mark" => Role::Mark,
        "math" => Role::Math,
        "menu" | "ol" | "ul" => Role::List,
        "meter" => Role::Meter,
        "nav" => Role::Navigation,
        "option" if scope.in_select == Some(false) => Role::MenuListOption,
        "option" => Role::ListBoxOption,
        "output" => Role::Status,
        "p" => Role::Paragraph,
        "progress" => Role::ProgressIndicator,
        "search" => Role::Search,
        "section" => Role::Section,
        "select" if is_multiline_select(element) => Role::ListBox,
        "select" => Role::ComboBox,
        "strong" => Role::Strong,
        "summary" => Role::DisclosureTriangle,
        "svg" => Role::Image,
        "table" => Role::Table,
        "tbody" | "thead" | "tfoot" if scope.table => Role::RowGroup,
        "td" if scope.table => Role::Cell,
        "th" if scope.table => {
            if element
                .attr("scope")
                .is_some_and(|value| value.eq_ignore_ascii_case("row"))
            {
                Role::RowHeader
            } else {
                Role::ColumnHeader
            }
        }
        "textarea" => Role::MultilineTextInput,
        "time" => Role::Time,
        "tr" if scope.table => Role::Row,
        _ => Role::GenericContainer,
    })
}

pub fn is_table_like(role: Role) -> bool {
    matches!(
        role,
        Role::Table
            | Role::Grid
            | Role::TreeGrid
            | Role::LayoutTable
            | Role::Row
            | Role::LayoutTableRow
            | Role::Cell
            | Role::GridCell
            | Role::LayoutTableCell
            | Role::ColumnHeader
            | Role::RowHeader
            | Role::RowGroup
    )
}

pub fn is_control(role: Role) -> bool {
    matches!(
        role,
        Role::Button
            | Role::DefaultButton
            | Role::CheckBox
            | Role::ColorWell
            | Role::DisclosureTriangle
            | Role::ListBox
            | Role::Menu
            | Role::MenuBar
            | Role::MenuItem
            | Role::MenuItemCheckBox
            | Role::MenuItemRadio
            | Role::MenuListOption
            | Role::MenuListPopup
            | Role::RadioButton
            | Role::ScrollBar
            | Role::Slider
            | Role::SpinButton
            | Role::Switch
            | Role::Tab
            | Role::Tree
            | Role::ComboBox
            | Role::EditableComboBox
            | Role::DateInput
            | Role::DateTimeInput
            | Role::MonthInput
            | Role::WeekInput
            | Role::TimeInput
    ) || is_text_field(role)
}

pub fn is_always_included(role: Role) -> bool {
    matches!(
        role,
        Role::Abbr
            | Role::Application
            | Role::Article
            | Role::Audio
            | Role::Banner
            | Role::Blockquote
            | Role::Code
            | Role::Complementary
            | Role::ContentDeletion
            | Role::ContentInfo
            | Role::ContentInsertion
            | Role::Definition
            | Role::DescriptionList
            | Role::Details
            | Role::TabList
            | Role::ListMarker
            | Role::Dialog
            | Role::Emphasis
            | Role::FigureCaption
            | Role::Figure
            | Role::Footer
            | Role::SectionFooter
            | Role::Form
            | Role::Header
            | Role::SectionHeader
            | Role::List
            | Role::ListItem
            | Role::Main
            | Role::Mark
            | Role::Math
            | Role::Meter
            | Role::MenuBar
            | Role::MenuItem
            | Role::MenuItemCheckBox
            | Role::MenuItemRadio
            | Role::MenuListOption
            | Role::MenuListPopup
            | Role::Navigation
            | Role::ProgressIndicator
            | Role::Region
            | Role::Ruby
            | Role::Search
            | Role::Section
            | Role::Splitter
            | Role::Strong
            | Role::Term
            | Role::Time
            | Role::Video
            | Role::Image
            | Role::LineBreak
    )
}

pub fn allows_name_from_content(role: Role) -> bool {
    matches!(
        role,
        Role::Button
            | Role::DefaultButton
            | Role::Cell
            | Role::CheckBox
            | Role::ColumnHeader
            | Role::GridCell
            | Role::Heading
            | Role::Link
            | Role::DocBackLink
            | Role::DocBiblioRef
            | Role::DocGlossRef
            | Role::DocNoteRef
            | Role::DocSubtitle
            | Role::MenuItem
            | Role::MenuItemCheckBox
            | Role::MenuItemRadio
            | Role::ListBoxOption
            | Role::MenuListOption
            | Role::RadioButton
            | Role::RowHeader
            | Role::Switch
            | Role::Tab
            | Role::Tooltip
            | Role::TreeItem
            | Role::DisclosureTriangle
            | Role::ListMarker
            | Role::Term
            | Role::Row
            | Role::Math
            | Role::LayoutTableCell
    )
}

pub fn contributes_content(role: Role, tag: &str) -> bool {
    allows_name_from_content(role)
        || match role {
            Role::Group => matches!(tag, "address" | "svg"),
            Role::GenericContainer => !matches!(tag, "body" | "html"),
            _ => matches!(
                role,
                Role::Term
                    | Role::Math
                    | Role::LayoutTableCell
                    | Role::LineBreak
                    | Role::Label
                    | Role::DescriptionList
                    | Role::List
                    | Role::Abbr
                    | Role::Canvas
                    | Role::Caption
                    | Role::Code
                    | Role::ContentDeletion
                    | Role::ContentInsertion
                    | Role::Definition
                    | Role::Details
                    | Role::Emphasis
                    | Role::FigureCaption
                    | Role::Footer
                    | Role::SectionFooter
                    | Role::LayoutTable
                    | Role::LayoutTableRow
                    | Role::Legend
                    | Role::ListItem
                    | Role::Mark
                    | Role::Paragraph
                    | Role::Region
                    | Role::Ruby
                    | Role::Section
                    | Role::Strong
                    | Role::Time
            ),
        }
}

pub fn prohibits_name(role: Role) -> bool {
    matches!(
        role,
        Role::GenericContainer
            | Role::Section
            | Role::Paragraph
            | Role::Code
            | Role::ContentDeletion
            | Role::ContentInsertion
            | Role::Emphasis
            | Role::Strong
            | Role::Caption
            | Role::Label
    )
}

pub fn is_link(role: Role) -> bool {
    matches!(
        role,
        Role::Link | Role::DocBackLink | Role::DocBiblioRef | Role::DocGlossRef | Role::DocNoteRef
    )
}

pub fn is_text_field(role: Role) -> bool {
    matches!(
        role,
        Role::TextInput
            | Role::SearchInput
            | Role::EmailInput
            | Role::PasswordInput
            | Role::PhoneNumberInput
            | Role::UrlInput
            | Role::NumberInput
            | Role::MultilineTextInput
            | Role::EditableComboBox
    )
}

pub fn is_range(role: Role) -> bool {
    matches!(
        role,
        Role::Slider | Role::SpinButton | Role::ScrollBar | Role::ProgressIndicator | Role::Meter
    )
}

pub fn supports_checked(role: Role) -> bool {
    matches!(
        role,
        Role::CheckBox
            | Role::RadioButton
            | Role::Switch
            | Role::MenuItemCheckBox
            | Role::MenuItemRadio
    )
}

pub fn supports_selected(role: Role) -> bool {
    matches!(
        role,
        Role::ListBoxOption
            | Role::MenuListOption
            | Role::Tab
            | Role::TreeItem
            | Role::Row
            | Role::GridCell
            | Role::Cell
            | Role::ColumnHeader
            | Role::RowHeader
    )
}

pub fn is_landmark_or_section(role: Role) -> bool {
    matches!(
        role,
        Role::Article
            | Role::Complementary
            | Role::Main
            | Role::Navigation
            | Role::Section
            | Role::Region
    )
}

pub fn name(role: Role, has_children: bool) -> &'static str {
    match role {
        Role::Unknown => "Unknown",
        Role::TextRun => "InlineTextBox",
        Role::Label if has_children => "LabelText",
        Role::Label => "StaticText",
        Role::Cell => "cell",
        Role::Image => "image",
        Role::Link => "link",
        Role::Row => "row",
        Role::ListItem => "listitem",
        Role::ListMarker => "ListMarker",
        Role::TreeItem => "treeitem",
        Role::ListBoxOption | Role::MenuListOption => "option",
        Role::MenuItem => "menuitem",
        Role::Paragraph => "paragraph",
        Role::GenericContainer | Role::Section => "generic",
        Role::CheckBox => "checkbox",
        Role::RadioButton => "radio",
        Role::TextInput
        | Role::EmailInput
        | Role::PasswordInput
        | Role::PhoneNumberInput
        | Role::UrlInput
        | Role::MultilineTextInput => "textbox",
        Role::SearchInput => "searchbox",
        Role::NumberInput | Role::SpinButton => "spinbutton",
        Role::Button | Role::DefaultButton => "button",
        Role::Pane => "pane",
        Role::RowHeader => "rowheader",
        Role::ColumnHeader => "columnheader",
        Role::RowGroup => "rowgroup",
        Role::List => "list",
        Role::Table => "table",
        Role::LayoutTable => "LayoutTable",
        Role::LayoutTableRow => "LayoutTableRow",
        Role::LayoutTableCell => "LayoutTableCell",
        Role::Switch => "switch",
        Role::Menu => "menu",
        Role::DateInput => "Date",
        Role::DateTimeInput => "DateTime",
        Role::WeekInput | Role::MonthInput => "DateTime",
        Role::TimeInput => "InputTime",
        Role::Abbr => "Abbr",
        Role::Alert => "alert",
        Role::AlertDialog => "alertdialog",
        Role::Application => "application",
        Role::Article => "article",
        Role::Audio => "Audio",
        Role::Banner => "banner",
        Role::Blockquote => "blockquote",
        Role::Canvas => "Canvas",
        Role::Caption => "caption",
        Role::Caret => "Caret",
        Role::Code => "code",
        Role::ColorWell => "ColorWell",
        Role::ComboBox | Role::EditableComboBox => "combobox",
        Role::Complementary => "complementary",
        Role::Comment => "comment",
        Role::ContentDeletion => "deletion",
        Role::ContentInsertion => "insertion",
        Role::ContentInfo => "contentinfo",
        Role::Definition => "definition",
        Role::DescriptionList => "DescriptionList",
        Role::Details => "group",
        Role::Dialog => "dialog",
        Role::DisclosureTriangle => "DisclosureTriangle",
        Role::Document => "document",
        Role::EmbeddedObject => "EmbeddedObject",
        Role::Emphasis => "emphasis",
        Role::Feed => "feed",
        Role::FigureCaption => "Figcaption",
        Role::Figure => "figure",
        Role::Footer => "footer",
        Role::Form => "form",
        Role::Grid => "grid",
        Role::GridCell => "gridcell",
        Role::Group => "group",
        Role::Header => "header",
        Role::Heading => "heading",
        Role::Iframe => "Iframe",
        Role::IframePresentational => "IframePresentational",
        Role::Legend => "Legend",
        Role::LineBreak => "LineBreak",
        Role::ListBox => "listbox",
        Role::Log => "log",
        Role::Main => "main",
        Role::Mark => "mark",
        Role::Marquee => "marquee",
        Role::Math => "math",
        Role::MenuBar => "menubar",
        Role::MenuItemCheckBox => "menuitemcheckbox",
        Role::MenuItemRadio => "menuitemradio",
        Role::MenuListPopup => "MenuListPopup",
        Role::Meter => "meter",
        Role::Navigation => "navigation",
        Role::Note => "note",
        Role::ProgressIndicator => "progressbar",
        Role::RadioGroup => "radiogroup",
        Role::Region => "region",
        Role::RootWebArea => "RootWebArea",
        Role::Ruby => "Ruby",
        Role::RubyAnnotation => "RubyAnnotation",
        Role::ScrollBar => "scrollbar",
        Role::ScrollView => "ScrollView",
        Role::Search => "search",
        Role::SectionFooter => "sectionfooter",
        Role::SectionHeader => "sectionheader",
        Role::Slider => "slider",
        Role::Splitter => "separator",
        Role::Status => "status",
        Role::Strong => "strong",
        Role::SvgRoot => "SvgRoot",
        Role::GraphicsSymbol => "graphics-symbol",
        Role::Tab => "tab",
        Role::TabList => "tablist",
        Role::TabPanel => "tabpanel",
        Role::Term => "term",
        Role::Time => "time",
        Role::Timer => "timer",
        Role::Toolbar => "toolbar",
        Role::Tooltip => "tooltip",
        Role::Tree => "tree",
        Role::TreeGrid => "treegrid",
        Role::Video => "Video",
        Role::DocAbstract => "doc-abstract",
        Role::DocAcknowledgements => "doc-acknowledgments",
        Role::DocAfterword => "doc-afterword",
        Role::DocAppendix => "doc-appendix",
        Role::DocBackLink => "doc-backlink",
        Role::DocBiblioEntry => "doc-biblioentry",
        Role::DocBibliography => "doc-bibliography",
        Role::DocBiblioRef => "doc-biblioref",
        Role::DocChapter => "doc-chapter",
        Role::DocColophon => "doc-colophon",
        Role::DocConclusion => "doc-conclusion",
        Role::DocCover => "doc-cover",
        Role::DocCredit => "doc-credit",
        Role::DocCredits => "doc-credits",
        Role::DocDedication => "doc-dedication",
        Role::DocEndnote => "doc-endnote",
        Role::DocEndnotes => "doc-endnotes",
        Role::DocEpigraph => "doc-epigraph",
        Role::DocEpilogue => "doc-epilogue",
        Role::DocErrata => "doc-errata",
        Role::DocExample => "doc-example",
        Role::DocFootnote => "doc-footnote",
        Role::DocForeword => "doc-foreword",
        Role::DocGlossary => "doc-glossary",
        Role::DocGlossRef => "doc-glossref",
        Role::DocIndex => "doc-index",
        Role::DocIntroduction => "doc-introduction",
        Role::DocNoteRef => "doc-noteref",
        Role::DocNotice => "doc-notice",
        Role::DocPageBreak => "doc-pagebreak",
        Role::DocPageFooter => "doc-pagefooter",
        Role::DocPageHeader => "doc-pageheader",
        Role::DocPageList => "doc-pagelist",
        Role::DocPart => "doc-part",
        Role::DocPreface => "doc-preface",
        Role::DocPrologue => "doc-prologue",
        Role::DocPullquote => "doc-pullquote",
        Role::DocQna => "doc-qna",
        Role::DocSubtitle => "doc-subtitle",
        Role::DocTip => "doc-tip",
        Role::DocToc => "doc-toc",
        _ => "Unknown",
    }
}
