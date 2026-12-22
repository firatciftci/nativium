export type Rect = { x: number; y: number; width: number; height: number };

export type AXState = {
  checked?: "true" | "false" | "mixed";
  pressed?: "true" | "false" | "mixed";
  expanded?: boolean;
  selected?: boolean;
  disabled?: true;
  readonly?: true;
  required?: true;
  busy?: true;
  modal?: true;
  multiselectable?: true;
  atomic?: true;
  focusable?: true;
  invalid?: "true" | "grammar" | "spelling";
  live?: "off" | "polite" | "assertive";
  relevant?: string;
  nameFrom?: (typeof NAME_SOURCES)[number];
  ariaRole?: true;
  listItem?: true;
  editable?: true;
  defaultAction?: true;
  current?: string;
  haspopup?: string;
  roledescription?: string;
  orientation?: "horizontal" | "vertical";
  level?: number;
  posinset?: number;
  setsize?: number;
  valuenow?: number;
  valuemin?: number;
  valuemax?: number;
  valuestep?: number;
};

export type AXNode = AXState & {
  id: number;
  role: string;
  name?: string;
  description?: string;
  value?: string;
  placeholder?: string;
  url?: string;
  actions?: Array<string>;
  controls?: Array<number>;
  rect?: Rect;
  offscreen?: true;
  scroll?: { x: number; y: number; maxX: number; maxY: number };
  surface?: true;
  kind?: (typeof KINDS)[number];
  customActions?: Array<{ id: number; name: string }>;
  children?: Array<AXNode>;
};

export type AXRecord = Omit<
  AXNode,
  "actions" | "rect" | "offscreen" | "children"
> & {
  actions: Array<string>;
  bounds?: Rect;
  translate?: [number, number];
  children: Array<number>;
};

export type AXUpdate = {
  full: boolean;
  root: number;
  focus: number;
  nodes: Map<number, AXRecord>;
  removed: Array<number>;
};

const ACTIONS = [
  "click",
  "focus",
  "blur",
  "collapse",
  "expand",
  "customAction",
  "decrement",
  "increment",
  "hideTooltip",
  "showTooltip",
  "replaceSelectedText",
  "scrollDown",
  "scrollLeft",
  "scrollRight",
  "scrollUp",
  "scrollIntoView",
  "scrollToPoint",
  "setScrollOffset",
  "setTextSelection",
  "setSequentialFocusNavigationStartingPoint",
  "setValue",
  "showContextMenu",
] as const;

export type AXAction = (typeof ACTIONS)[number];

const FLAGS = [
  "disabled",
  "readonly",
  "required",
  "busy",
  "modal",
  "multiselectable",
  "atomic",
] as const;
const SURFACE = 1 << 8;
const ARIA_ROLE = 1 << 9;
const LIST_ITEM = 1 << 13;
const EDITABLE = 1 << 14;
const DEFAULT_ACTION = 1 << 15;
const TABLE_PARTS = new Set([
  "table",
  "cell",
  "gridcell",
  "row",
  "LayoutTable",
  "LayoutTableCell",
  "LayoutTableRow",
]);
const NAME_SOURCES = [
  "none",
  "related",
  "attribute",
  "value",
  "contents",
  "title",
  "placeholder",
  "caption",
] as const;
export const KINDS = [
  "none",
  "text",
  "button",
  "link",
  "heading",
  "image",
  "checkbox",
  "radio",
  "switch",
  "textField",
  "searchField",
  "adjustable",
  "progress",
  "popupButton",
  "tab",
  "option",
  "menuItem",
  "embedded",
] as const;
const TRISTATE = [undefined, "false", "true", "mixed"] as const;
const LIVE = ["off", "polite", "assertive"] as const;
const CURRENT = ["false", "true", "page", "step", "location", "date", "time"];
const POPUP = ["false", "menu", "listbox", "tree", "grid", "dialog"];
const INVALID = ["true", "grammar", "spelling"] as const;
const BUTTON_ROLES = new Set(["button"]);

function pick<T>(list: ReadonlyArray<T>, index: number): T {
  const value = list[index];
  if (value === undefined)
    throw new Error(`unknown accessibility enum value ${index}`);
  return value;
}

class Reader {
  private offset = 0;
  private readonly view: DataView;
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  u8(): number {
    return this.view.getUint8(this.offset++);
  }

  skip(bytes: number): void {
    this.offset += bytes;
  }

  u32(): number {
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }

  f32(): number {
    const value = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return value;
  }

  f64(): number {
    const value = this.view.getFloat64(this.offset, true);
    this.offset += 8;
    return value;
  }

  text(): string {
    const length = this.u32();
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return new TextDecoder().decode(slice);
  }

  ids(): Array<number> {
    const out: Array<number> = [];
    const count = this.u32();
    for (let index = 0; index < count; index++) out.push(this.u32());
    return out;
  }
}

const RELEVANT = ["additions", "removals", "text"] as const;

function relevantTokens(mask: number): string {
  if ((mask & 8) !== 0) return "all";
  return bits(mask, RELEVANT).join(" ");
}

function tags(reader: Reader, record: AXRecord): void {
  for (;;) {
    const tag = reader.u8();
    switch (tag) {
      case 0: {
        return;
      }
      case 1: {
        record.name = reader.text();
        break;
      }
      case 21: {
        record.kind = pick(KINDS, reader.u8());
        break;
      }
      case 2: {
        record.description = reader.text();
        break;
      }
      case 3: {
        record.value = reader.text();
        break;
      }
      case 4: {
        record.placeholder = reader.text();
        break;
      }
      case 5: {
        record.url = reader.text();
        break;
      }
      case 6: {
        record.valuenow = reader.f64();
        break;
      }
      case 7: {
        record.valuemin = reader.f64();
        break;
      }
      case 8: {
        record.valuemax = reader.f64();
        break;
      }
      case 9: {
        record.valuestep = reader.f64();
        break;
      }
      case 10: {
        record.level = reader.u32();
        break;
      }
      case 11: {
        record.posinset = reader.u32();
        break;
      }
      case 12: {
        record.setsize = reader.u32();
        break;
      }
      case 13: {
        record.live = pick(LIVE, reader.u8());
        break;
      }
      case 14: {
        record.current = pick(CURRENT, reader.u8());
        break;
      }
      case 15: {
        record.haspopup = pick(POPUP, reader.u8());
        break;
      }
      case 16: {
        record.invalid = pick(INVALID, reader.u8() - 1);
        break;
      }
      case 17: {
        record.orientation = reader.u8() === 1 ? "vertical" : "horizontal";
        break;
      }
      case 18: {
        record.controls = reader.ids();
        break;
      }
      case 19: {
        reader.skip(16);
        record.translate = [reader.f32(), reader.f32()];
        break;
      }
      case 22: {
        record.relevant = relevantTokens(reader.u8());
        break;
      }
      case 25: {
        record.nameFrom = pick(NAME_SOURCES, reader.u8());
        break;
      }
      case 26: {
        record.roledescription = reader.text();
        break;
      }
      case 27: {
        reader.u32();
        break;
      }
      case 28: {
        reader.u32();
        reader.u32();
        break;
      }
      case 23: {
        record.role = reader.u8() === 1 ? "subscript" : "superscript";
        break;
      }
      case 24: {
        const actions: Array<{ id: number; name: string }> = [];
        const count = reader.u32();
        for (let index = 0; index < count; index++)
          actions.push({ id: reader.u32(), name: reader.text() });
        record.customActions = actions;
        break;
      }
      case 20: {
        record.scroll = {
          x: reader.f32(),
          y: reader.f32(),
          maxX: reader.f32(),
          maxY: reader.f32(),
        };
        break;
      }
      default: {
        throw new Error(`unknown accessibility tag ${tag}`);
      }
    }
  }
}

function bits<T extends string>(
  mask: number,
  names: ReadonlyArray<T>,
): Array<T> {
  const out: Array<T> = [];
  for (const [bit, name] of names.entries()) {
    if ((mask & (1 << bit)) !== 0) out.push(name);
  }
  return out;
}

function states(
  out: AXRecord,
  toggled: (typeof TRISTATE)[number],
  expanded: number,
  selected: number,
): void {
  if (toggled != null) {
    if (BUTTON_ROLES.has(out.role)) out.pressed = toggled;
    else out.checked = toggled;
  }
  if (expanded !== 0) out.expanded = expanded === 2;
  if (selected !== 0) out.selected = selected === 2;
}

function record(reader: Reader, roles: ReadonlyArray<string>): AXRecord {
  const id = reader.u32();
  const roleCode = reader.u8();
  const toggled = TRISTATE[reader.u8()];
  const expanded = reader.u8();
  const selected = reader.u8();
  const actions = bits(reader.u32(), ACTIONS);
  const mask = reader.u32();
  const [x, y, width, height] = [
    reader.f32(),
    reader.f32(),
    reader.f32(),
    reader.f32(),
  ];
  const children = reader.ids();
  let role = roles[roleCode] ?? "Unknown";
  if (role === "StaticText" && children.length > 0) role = "LabelText";
  const out: AXRecord = { id, role, actions, children };
  states(out, toggled, expanded, selected);
  if (actions.includes("focus")) out.focusable = true;
  for (const flag of bits(mask, FLAGS)) out[flag] = true;
  if ((mask & SURFACE) !== 0) out.surface = true;
  if ((mask & ARIA_ROLE) !== 0) out.ariaRole = true;
  if ((mask & LIST_ITEM) !== 0) out.listItem = true;
  if ((mask & EDITABLE) !== 0) out.editable = true;
  if ((mask & DEFAULT_ACTION) !== 0) out.defaultAction = true;
  if (!Number.isNaN(x)) out.bounds = { x, y, width, height };
  tags(reader, out);
  if (role === "StaticText") {
    out.name = out.value ?? "";
    delete out.value;
  }
  return out;
}

export function decode(
  bytes: Uint8Array,
  roles: ReadonlyArray<string>,
): AXUpdate {
  const reader = new Reader(bytes);
  const version = reader.u32();
  if (version !== 1) throw new Error(`unknown accessibility format ${version}`);
  const isFull = reader.u32() === 1;
  const root = reader.u32();
  const focus = reader.u32();
  const count = reader.u32();
  const removedCount = reader.u32();
  const removed: Array<number> = [];
  for (let index = 0; index < removedCount; index++) removed.push(reader.u32());
  const nodes = new Map<number, AXRecord>();
  for (let index = 0; index < count; index++) {
    const node = record(reader, roles);
    nodes.set(node.id, node);
  }
  return { full: isFull, root, focus, nodes, removed };
}

type Clip = { x0: number; y0: number; x1: number; y1: number };

const UNBOUNDED: Clip = {
  x0: -Infinity,
  y0: -Infinity,
  x1: Infinity,
  y1: Infinity,
};

function convert(
  nodes: Map<number, AXRecord>,
  id: number,
  offset: [number, number],
  clip: Clip,
  depth: number,
): AXNode | null {
  const source = nodes.get(id);
  if (source == null || depth > 512) return null;
  const { children, bounds, translate, actions, scroll, ...rest }: AXRecord =
    source;
  const isSurface = rest.surface === true;
  const base: [number, number] = isSurface ? [0, 0] : offset;
  const area = isSurface ? UNBOUNDED : clip;
  const own: [number, number] = [
    base[0] + (translate?.[0] ?? 0),
    base[1] + (translate?.[1] ?? 0),
  ];
  const out: AXNode = { ...rest };
  if (actions.length > 0) out.actions = actions;
  if (scroll != null) out.scroll = scroll;
  let inner = area;
  if (bounds != null) {
    const rect = {
      x: bounds.x + own[0],
      y: bounds.y + own[1],
      width: bounds.width,
      height: bounds.height,
    };
    out.rect = rect;
    if (
      rect.x + rect.width <= area.x0 ||
      rect.y + rect.height <= area.y0 ||
      rect.x >= area.x1 ||
      rect.y >= area.y1
    )
      out.offscreen = true;
    if (scroll != null)
      inner = {
        x0: Math.max(area.x0, rect.x),
        y0: Math.max(area.y0, rect.y),
        x1: Math.min(area.x1, rect.x + rect.width),
        y1: Math.min(area.y1, rect.y + rect.height),
      };
  }
  const converted: Array<AXNode> = [];
  for (const child of children) {
    const node = convert(nodes, child, own, inner, depth + 1);
    if (node != null) converted.push(node);
  }
  if (converted.length > 0) out.children = converted;
  return out;
}

export function tree(update: AXUpdate): AXNode | null {
  const root = update.nodes.get(update.root);
  const bounds = root?.bounds;
  const clip =
    bounds == null
      ? UNBOUNDED
      : { x0: 0, y0: 0, x1: bounds.width, y1: bounds.height };
  return convert(update.nodes, update.root, [0, 0], clip, 0);
}

export function* walk(node: AXNode): Generator<AXNode> {
  yield node;
  const children = node.children ?? [];
  for (const child of children) yield* walk(child);
}

export type ReaderElement = {
  id: number;
  kind: string;
  label: string;
  value?: string;
  checked?: "true" | "false" | "mixed";
  selected?: boolean;
  disabled?: boolean;
  list?: number;
  actions?: Array<string>;
  stitched?: true;
  members?: Array<number>;
  extra?: true;
  frame: [number, number, number, number];
};

export type ReaderTree = {
  active: boolean;
  title?: string;
  trimsText?: boolean;
  collapsesText?: boolean;
  containers: Array<{
    surface: number;
    elements: Array<ReaderElement>;
    next?: Array<number>;
    previous?: Array<number>;
  }>;
};

const LISTS = new Set([
  "list",
  "listbox",
  "menu",
  "menubar",
  "tree",
  "tablist",
  "radiogroup",
]);

type Presented = { node: AXNode; list: number | undefined; actions: number };

function actionCount(node: AXNode): number {
  return (
    (node.actions?.includes("showContextMenu") === true ? 1 : 0) +
    (node.customActions?.length ?? 0)
  );
}

const PLAIN_ROLES = new Set([
  "generic",
  "paragraph",
  "LabelText",
  "StaticText",
  "RootWebArea",
  "LayoutTable",
  "LayoutTableRow",
  "LayoutTableCell",
  "Unknown",
  "none",
]);
const UNCOLLAPSED_ROLES = new Set(["tabpanel", "tablist", "listbox"]);

function doesJoinText(node: AXNode): boolean {
  return (
    node.role === "LabelText" ||
    (node.role === "paragraph" && (node.children ?? []).length > 1)
  );
}

export function collapsedText(node: AXNode): string | undefined {
  const children = node.children ?? [];
  const name = node.name ?? "";
  if (node.role === "ListMarker" && (node.kind ?? "none") === "none")
    return name === "" ? undefined : name;
  if (
    (node.kind ?? "none") !== "none" ||
    children.length === 0 ||
    UNCOLLAPSED_ROLES.has(node.role) ||
    (name === "" && PLAIN_ROLES.has(node.role) && !doesJoinText(node)) ||
    children.some((child) => child.kind !== "text")
  )
    return undefined;
  return name === ""
    ? children.map((child) => child.name ?? "").join("")
    : name;
}

function isListItem(node: AXNode): boolean {
  return (
    node.role === "listitem" &&
    node.ariaRole !== true &&
    node.listItem === true &&
    (node.kind ?? "none") === "none"
  );
}

function itemText(node: AXNode): string | undefined {
  if (!isListItem(node)) return undefined;
  const texts = (node.children ?? []).filter(
    (child) => child.role !== "ListMarker",
  );
  if (texts.length === 0 || texts.some((child) => child.kind !== "text"))
    return undefined;
  return texts
    .map((child) => (child.name ?? "").trim())
    .filter((text) => text !== "")
    .join(" ");
}

function textUnder(node: AXNode, parts: Array<string>): void {
  const children = node.children ?? [];
  for (const child of children) {
    if (child.role === "ListMarker" || child.focusable === true) continue;
    const name = child.name ?? "";
    if (child.kind === "text") parts.push(name);
    else if (name !== "" && child.nameFrom !== "contents")
      parts.push(` ${name} `);
    else textUnder(child, parts);
  }
}

function listItemText(node: AXNode): string | undefined {
  const text = itemText(node);
  if (text != null || !isListItem(node)) return text;
  const parts: Array<string> = [];
  textUnder(node, parts);
  const joined = parts.join("").split(/\s+/).filter(Boolean).join(" ");
  return joined === "" ? undefined : joined;
}

const OPEN_LEAVES = new Set([
  "checkbox",
  "radio",
  "switch",
  "tab",
  "option",
  "menuItem",
]);

function doesKeepChildren(node: AXNode): boolean {
  const children = node.children ?? [];
  if (children.length === 0) return false;
  const isAllText = children.every((child) => child.kind === "text");
  if (isAllText && children.length <= 2 && node.role !== "treeitem")
    return false;
  if (
    node.focusable === true &&
    node.nameFrom === "attribute" &&
    node.role !== "menuitem"
  )
    return true;
  if (node.focusable === true && (node.name ?? "") !== "")
    return hasExposedChild(node);
  return !isAllText;
}

function isOpen(node: AXNode): boolean {
  if (node.kind === "heading") return hasExposedChild(node);
  return (
    node.kind === "option" && node.focusable !== true && doesKeepChildren(node)
  );
}

function isOpenLeaf(node: AXNode): boolean {
  return (
    OPEN_LEAVES.has(node.kind ?? "none") &&
    !isOpen(node) &&
    doesKeepChildren(node)
  );
}

function hasExposedChild(node: AXNode): boolean {
  return (node.children ?? []).some(
    (child) =>
      child.focusable === true ||
      TABLE_PARTS.has(child.role) ||
      hasExposedChild(child),
  );
}

function labelText(node: AXNode): string | undefined {
  const children = node.children ?? [];
  if (
    node.role !== "LabelText" ||
    (node.kind ?? "none") !== "none" ||
    children.length === 0 ||
    children.some((child) => child.kind !== "text")
  )
    return undefined;
  return children
    .map((child) => (child.name ?? "").trim())
    .filter((text) => text !== "")
    .join(" ");
}

function isPopupList(node: AXNode): boolean {
  return (
    node.role === "listbox" &&
    node.ariaRole !== true &&
    (node.kind ?? "none") === "none"
  );
}

function images(node: AXNode): Array<AXNode> {
  return (node.children ?? []).flatMap((child) =>
    child.kind === "image" ? [child, ...images(child)] : images(child),
  );
}

function markerText(name: string): string {
  const trimmed = name.trim();
  return trimmed.length > 1 && trimmed.endsWith(".")
    ? trimmed.slice(0, -1)
    : trimmed;
}

function withMarkers(item: AXNode): Array<AXNode> {
  const markers = (item.children ?? []).filter(
    (child) =>
      child.role === "ListMarker" && markerText(child.name ?? "") !== "",
  );
  return [item, ...markers];
}

type Presentation = { isTrimmed: boolean; isCollapsed: boolean };

function urlBase(url: string): string {
  let end = url.length;
  while (url[end - 1] === "/") end -= 1;
  const segment = url.slice(url.lastIndexOf("/", end - 1) + 1, end);
  const dot = segment.lastIndexOf(".");
  return dot === -1 ? segment : segment.slice(0, dot);
}

function presentedName(node: AXNode, how: Presentation): string {
  const name = node.name ?? "";
  if (how.isCollapsed && (node.kind ?? "none") === "none")
    return collapsedText(node) ?? name;
  if (
    name === "" &&
    how.isCollapsed &&
    (node.kind === "image" || node.kind === "link")
  )
    return urlBase(node.url ?? "");
  if (how.isTrimmed && (node.kind ?? "none") === "none") {
    if (node.role === "ListMarker") return markerText(name);
    return listItemText(node) ?? labelText(node) ?? name;
  }
  return how.isTrimmed && node.kind === "text" ? name.trim() : name;
}

function shownAt(node: AXNode, how: Presentation): Array<AXNode> | undefined {
  if (how.isTrimmed && itemText(node) != null) return withMarkers(node);
  const isLeaf =
    (node.kind != null &&
      node.kind !== "none" &&
      node.kind !== "embedded" &&
      !(how.isCollapsed && isOpen(node))) ||
    (how.isCollapsed && collapsedText(node) != null) ||
    (how.isCollapsed &&
      (node.kind ?? "none") === "none" &&
      (node.children ?? []).length === 0 &&
      ((node.name ?? "") !== "" ||
        (node.focusable === true &&
          (node.role === "generic" || node.role === "paragraph")))) ||
    (how.isTrimmed && (labelText(node) != null || isPopupList(node)));
  if (!isLeaf) return undefined;
  if (node.kind === "text" && presentedName(node, how) === "") return [];
  if (
    how.isCollapsed &&
    node.role === "graphics-symbol" &&
    node.focusable !== true &&
    (node.name ?? "").trim() === ""
  )
    return [];
  return how.isTrimmed && node.kind === "link"
    ? [node, ...images(node)]
    : [node];
}

function addPresented(
  out: Map<number, Array<Presented>>,
  own: number,
  entries: Array<Presented>,
): void {
  out.set(own, [...(out.get(own) ?? []), ...entries]);
}

function hushedChildren(node: AXNode, how: Presentation): Array<AXNode> {
  return how.isCollapsed && isOpenLeaf(node) ? (node.children ?? []) : [];
}

function presented(
  node: AXNode,
  surface: number,
  context: {
    list: number | undefined;
    actions: number;
    how: Presentation;
    quiet?: true;
  },
  out: Map<number, Array<Presented>>,
): void {
  const own = node.surface === true ? node.id : surface;
  const actions = actionCount(node) || context.actions;
  const shown = shownAt(node, context.how);
  if (shown != null) {
    if (context.quiet == null || node.focusable === true)
      addPresented(
        out,
        own,
        shown.map((entry) => ({ node: entry, list: context.list, actions })),
      );
    const hushed = hushedChildren(node, context.how);
    for (const child of hushed)
      presented(child, own, { ...context, actions, quiet: true }, out);
    return;
  }
  if (context.how.isTrimmed && listItemText(node) != null)
    addPresented(out, own, [{ node, list: context.list, actions }]);
  const list =
    node.surface === true
      ? undefined
      : LISTS.has(node.role)
        ? node.id
        : context.list;
  const children = node.children ?? [];
  for (const child of children)
    presented(child, own, { ...context, list, actions }, out);
}

function describeNode(node: AXNode): string {
  return `${node.kind ?? ""} "${node.name ?? ""}"`;
}

function orderMismatches(
  wanted: Array<Presented>,
  walked: Array<number> | undefined,
  previous: Array<number> | undefined,
): Array<string> {
  if (walked == null) return [];
  const byId = new Map(wanted.map((entry) => [entry.node.id, entry.node]));
  const order = walked.filter((id) => byId.has(id));
  const problems: Array<string> = [];
  const expected = wanted.map((entry) => entry.node.id);
  const index = expected.findIndex((id, at) => order[at] !== id);
  if (index !== -1) {
    const want = byId.get(expected[index] ?? -1);
    const have = byId.get(order[index] ?? -1);
    problems.push(
      `swiping forward reaches ${have == null ? "the end" : describeNode(have)} where the document has ${want == null ? "nothing" : describeNode(want)}`,
    );
  }
  if (previous != null && previous.join(",") !== walked.toReversed().join(","))
    problems.push("swiping back doesn't retrace the forward order");
  return problems;
}

function titleMismatches(root: AXNode, reader: ReaderTree): Array<string> {
  const title = root.name ?? "";
  return reader.title == null || reader.title === title
    ? []
    : [
        `the screen reader titles the screen ${JSON.stringify(reader.title)}, not ${JSON.stringify(title)}`,
      ];
}

function expectedLabel(
  element: ReaderElement,
  node: AXNode,
  how: Presentation,
): string {
  return element.stitched === true ? element.label : presentedName(node, how);
}

export function readerMismatches(
  root: AXNode,
  reader: ReaderTree,
): Array<string> {
  const expected = new Map<number, Array<Presented>>();
  const how = {
    isTrimmed: reader.trimsText === true,
    isCollapsed: reader.collapsesText === true,
  };
  presented(root, 0, { list: undefined, actions: 0, how }, expected);
  const problems = titleMismatches(root, reader);
  for (const container of reader.containers) {
    const stitched = new Set(
      container.elements.flatMap((element) => element.members ?? []),
    );
    const wanted = (expected.get(container.surface) ?? []).filter(
      ({ node }) => !stitched.has(node.id),
    );
    const found = new Map(
      container.elements
        .filter(
          (element) => element.kind !== "embedded" && element.extra !== true,
        )
        .map((element) => [element.id, element]),
    );
    for (const { node, list, actions } of wanted) {
      const element = found.get(node.id);
      const what = describeNode(node);
      found.delete(node.id);
      if (element == null) {
        problems.push(`${what} is missing from the screen reader tree`);
        continue;
      }
      const checked = node.checked ?? node.pressed;
      for (const [field, want, have] of [
        ["kind", node.kind ?? "none", element.kind],
        ["label", expectedLabel(element, node, how), element.label],
        ["checked", checked, element.checked],
        ["selected", node.selected === true, element.selected === true],
        ["disabled", node.disabled === true, element.disabled === true],
        ["list", list, element.list],
        ["action count", actions, element.actions?.length ?? 0],
      ] as const) {
        if (want !== have)
          problems.push(
            `${what} has ${field} ${JSON.stringify(have)} on the screen reader, not ${JSON.stringify(want)}`,
          );
      }
    }
    for (const element of found.values())
      problems.push(
        `the screen reader shows ${element.kind} "${element.label}", which the core's tree doesn't present`,
      );
    problems.push(
      ...orderMismatches(wanted, container.next, container.previous),
    );
  }
  return problems;
}
