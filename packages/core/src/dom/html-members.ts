import {
  cachedList,
  document,
  interfaces,
  nodeTree,
  optionsOf,
  ownerSelect,
  readAttribute,
  rootOf,
  slots,
  SNElement,
  SNShadowRoot,
  tokenList,
} from "#renderer";
import { DOMException, invokeOn, userActivation } from "#web/events";
import type { DOMTokenList } from "./token-list.ts";
import { isContentEditable, policyOf } from "./document-members.ts";
import { HTML_NAMESPACE } from "./interfaces.ts";
import { elementCollection } from "./lists.ts";
import { getter, method } from "./node-members.ts";
import { installOpaqueRanges } from "./opaque-range.ts";

const SECTIONS = new Set(["thead", "tbody", "tfoot"]);
const BLOCKING_TOKENS: ReadonlySet<string> = new Set(["render"]);

function isHTML(node: unknown, ...tags: Array<string>): boolean {
  return (
    node instanceof SNElement &&
    slots(node).namespaceURI === HTML_NAMESPACE &&
    tags.includes(slots(node).tag)
  );
}

function childrenOf(
  parent: SNElement,
  ...tags: Array<string>
): Array<SNElement> {
  const found: Array<SNElement> = [];
  for (const child of nodeTree.children(parent))
    if (child instanceof SNElement && isHTML(child, ...tags)) found.push(child);
  return found;
}

function ancestorOf(
  node: SNElement,
  tag: string,
  ...between: Array<string>
): SNElement | null {
  const parent = nodeTree.element(node);
  if (!(parent instanceof SNElement)) return null;
  if (isHTML(parent, tag)) return parent;
  const grand = nodeTree.element(parent);
  return isHTML(parent, ...between) &&
    grand instanceof SNElement &&
    isHTML(grand, tag)
    ? grand
    : null;
}

function create(owner: SNElement, tag: string): SNElement {
  return (nodeTree.owner(owner) ?? document).createElement(tag);
}

function tableRows(table: SNElement): Array<SNElement> {
  const rows: Array<SNElement> = [];
  for (const head of childrenOf(table, "thead"))
    rows.push(...childrenOf(head, "tr"));
  for (const child of childrenOf(table, "tr", "tbody"))
    if (isHTML(child, "tr")) rows.push(child);
    else rows.push(...childrenOf(child, "tr"));
  for (const foot of childrenOf(table, "tfoot"))
    rows.push(...childrenOf(foot, "tr"));
  return rows;
}

function failure(member: string, owner: string): string {
  return `Failed to execute '${member}' on '${owner}': `;
}

export function settingFailure(member: string, owner: string): string {
  return `Failed to set the '${member}' property on '${owner}': `;
}

function indexError(message: string): DOMException {
  return new DOMException(message, "IndexSizeError");
}

function insertTableRow(table: SNElement, value: unknown): SNElement {
  const index = Math.trunc(Number(value ?? -1)) || 0;
  const rows = tableRows(table);
  const context = failure("insertRow", "HTMLTableElement");
  if (index < -1)
    throw indexError(
      `${context}The index provided (${index}) is less than the minimum bound (-1).`,
    );
  if (index > rows.length)
    throw indexError(
      `${context}The index provided (${index}) is greater than the number of rows in the table (${rows.length}).`,
    );
  const row = create(table, "tr");
  const bodies = childrenOf(table, "tbody");
  const last = rows.at(-1);
  if (rows.length === 0 && bodies.length === 0) {
    const body = create(table, "tbody");
    body.append(row);
    table.append(body);
  } else if (rows.length === 0) bodies.at(-1)?.append(row);
  else if (index === -1 || index === rows.length) {
    if (last != null) nodeTree.element(last)?.append(row);
  } else {
    const before = rows[index];
    if (before != null) nodeTree.element(before)?.insertBefore(row, before);
  }
  return row;
}

function deleteTableRow(table: SNElement, value: unknown): void {
  const index = Math.trunc(Number(value)) || 0;
  const rows = tableRows(table);
  const context = failure("deleteRow", "HTMLTableElement");
  if (index < -1)
    throw indexError(
      `${context}The index provided (${index}) is less than the minimum bound (-1).`,
    );
  if (index === -1) {
    rows.at(-1)?.remove();
    return;
  }
  const row = rows[index];
  if (row == null)
    throw indexError(
      `${context}The index provided (${index}) is greater than the number of rows in the table (${rows.length}).`,
    );
  row.remove();
}

function insertSectionRow(section: SNElement, value: unknown): SNElement {
  const index = Math.trunc(Number(value ?? -1)) || 0;
  const rows = childrenOf(section, "tr");
  if (index < -1 || index > rows.length)
    throw indexError(
      `${failure("insertRow", "HTMLTableSectionElement")}The index provided (${index}) is outside the range [-1, ${rows.length}].`,
    );
  const row = create(section, "tr");
  section.insertBefore(row, index === -1 ? null : (rows[index] ?? null));
  return row;
}

function deleteSectionRow(section: SNElement, value: unknown): void {
  const index = Math.trunc(Number(value)) || 0;
  const rows = childrenOf(section, "tr");
  if (index < -1 || index >= rows.length) {
    if (index === -1) return;
    throw indexError(
      `${failure("deleteRow", "HTMLTableSectionElement")}The index provided (${index}) is outside the range [-1, ${rows.length}].`,
    );
  }
  (index === -1 ? rows.at(-1) : rows[index])?.remove();
}

function insertCell(row: SNElement, value: unknown): SNElement {
  const index = Math.trunc(Number(value ?? -1)) || 0;
  const cells = childrenOf(row, "td", "th");
  if (index < -1 || index > cells.length)
    throw indexError(
      `${failure("insertCell", "HTMLTableRowElement")}The value provided (${index}) is outside the range [-1, ${cells.length}].`,
    );
  const cell = create(row, "td");
  row.insertBefore(cell, index === -1 ? null : (cells[index] ?? null));
  return cell;
}

function deleteCell(row: SNElement, value: unknown): void {
  const index = Math.trunc(Number(value)) || 0;
  const cells = childrenOf(row, "td", "th");
  if (index === -1) {
    cells.at(-1)?.remove();
    return;
  }
  const cell = cells[index];
  if (cell == null)
    throw indexError(
      `${failure("deleteCell", "HTMLTableRowElement")}The value provided (${index}) is outside the range [0, ${cells.length}).`,
    );
  cell.remove();
}

function firstChild(table: SNElement, tag: string): SNElement | null {
  return childrenOf(table, tag)[0] ?? null;
}

function afterCaptions(table: SNElement): SNElement | null {
  for (const child of table.children)
    if (child instanceof SNElement && !isHTML(child, "caption", "colgroup"))
      return child;
  return null;
}

function placeHead(table: SNElement, head: SNElement): void {
  table.insertBefore(head, afterCaptions(table));
}

function setSection(
  table: SNElement,
  value: unknown,
  tag: "thead" | "tfoot",
  member: string,
): void {
  const context = settingFailure(member, "HTMLTableElement");
  if (value != null && !(value instanceof SNElement))
    throw new TypeError(
      `${context}Failed to convert value to 'HTMLTableSectionElement'.`,
    );
  if (value != null && !isHTML(value, tag))
    throw new DOMException(
      `${context}Not a ${tag} element.`,
      "HierarchyRequestError",
    );
  firstChild(table, tag)?.remove();
  if (value == null) return;
  if (tag === "thead") placeHead(table, value);
  else table.append(value);
}

function rowIndex(row: SNElement): number {
  const table = ancestorOf(row, "table", ...SECTIONS);
  return table == null ? -1 : tableRows(table).indexOf(row);
}

function sectionRowIndex(row: SNElement): number {
  const parent = nodeTree.element(row);
  if (!(parent instanceof SNElement)) return -1;
  if (isHTML(parent, "table")) return tableRows(parent).indexOf(row);
  if (isHTML(parent, ...SECTIONS)) return childrenOf(parent, "tr").indexOf(row);
  return -1;
}

function tableMembers(): PropertyDescriptorMap {
  const owner = "HTMLTableElement";
  return {
    caption: {
      configurable: true,
      enumerable: true,
      get(this: SNElement): SNElement | null {
        return firstChild(this, "caption");
      },
      set(this: SNElement, value: unknown): void {
        if (value != null && !isHTML(value, "caption"))
          throw new TypeError(
            `${settingFailure("caption", owner)}Failed to convert value to 'HTMLTableCaptionElement'.`,
          );
        firstChild(this, "caption")?.remove();
        if (value instanceof SNElement)
          invokeOn(this, "insertBefore", value, nodeTree.first(this));
      },
    },
    tHead: {
      configurable: true,
      enumerable: true,
      get(this: SNElement): SNElement | null {
        return firstChild(this, "thead");
      },
      set(this: SNElement, value: unknown): void {
        setSection(this, value, "thead", "tHead");
      },
    },
    tFoot: {
      configurable: true,
      enumerable: true,
      get(this: SNElement): SNElement | null {
        return firstChild(this, "tfoot");
      },
      set(this: SNElement, value: unknown): void {
        setSection(this, value, "tfoot", "tFoot");
      },
    },
    tBodies: getter((self: SNElement) =>
      cachedList(self, "tBodies", () =>
        elementCollection(() => childrenOf(self, "tbody"), true),
      ),
    ),
    rows: getter((self: SNElement) =>
      cachedList(self, "rows", () =>
        elementCollection(() => tableRows(self), true),
      ),
    ),
    createCaption: method(owner, "createCaption", 0, (self: SNElement) => {
      const found = firstChild(self, "caption");
      if (found != null) return found;
      const caption = create(self, "caption");
      self.insertBefore(caption, nodeTree.first(self));
      return caption;
    }),
    deleteCaption: method(owner, "deleteCaption", 0, (self: SNElement) => {
      firstChild(self, "caption")?.remove();
    }),
    createTHead: method(owner, "createTHead", 0, (self: SNElement) => {
      const found = firstChild(self, "thead");
      if (found != null) return found;
      const head = create(self, "thead");
      placeHead(self, head);
      return head;
    }),
    deleteTHead: method(owner, "deleteTHead", 0, (self: SNElement) => {
      firstChild(self, "thead")?.remove();
    }),
    createTFoot: method(owner, "createTFoot", 0, (self: SNElement) => {
      const found = firstChild(self, "tfoot");
      if (found != null) return found;
      const foot = create(self, "tfoot");
      self.append(foot);
      return foot;
    }),
    deleteTFoot: method(owner, "deleteTFoot", 0, (self: SNElement) => {
      firstChild(self, "tfoot")?.remove();
    }),
    createTBody: method(owner, "createTBody", 0, (self: SNElement) => {
      const body = create(self, "tbody");
      const last = childrenOf(self, "tbody").at(-1);
      self.insertBefore(body, last == null ? null : nodeTree.next(last));
      return body;
    }),
    insertRow: method(owner, "insertRow", 0, (self: SNElement, [index]) =>
      insertTableRow(self, index),
    ),
    deleteRow: method(owner, "deleteRow", 1, (self: SNElement, [index]) => {
      deleteTableRow(self, index);
    }),
  };
}

function sectionMembers(): PropertyDescriptorMap {
  const owner = "HTMLTableSectionElement";
  return {
    rows: getter((self: SNElement) =>
      cachedList(self, "rows", () =>
        elementCollection(() => childrenOf(self, "tr"), true),
      ),
    ),
    insertRow: method(owner, "insertRow", 0, (self: SNElement, [index]) =>
      insertSectionRow(self, index),
    ),
    deleteRow: method(owner, "deleteRow", 1, (self: SNElement, [index]) => {
      deleteSectionRow(self, index);
    }),
  };
}

function rowMembers(): PropertyDescriptorMap {
  const owner = "HTMLTableRowElement";
  return {
    rowIndex: getter(rowIndex),
    sectionRowIndex: getter(sectionRowIndex),
    cells: getter((self: SNElement) =>
      cachedList(self, "cells", () =>
        elementCollection(() => childrenOf(self, "td", "th"), true),
      ),
    ),
    insertCell: method(owner, "insertCell", 0, (self: SNElement, [index]) =>
      insertCell(self, index),
    ),
    deleteCell: method(owner, "deleteCell", 1, (self: SNElement, [index]) => {
      deleteCell(self, index);
    }),
  };
}

function cellIndex(cell: SNElement): number {
  const row = ancestorOf(cell, "tr");
  return row == null ? -1 : childrenOf(row, "td", "th").indexOf(cell);
}

function optionIndex(option: SNElement): number {
  const select = ownerSelect(option);
  return select == null ? 0 : Math.max(optionsOf(select).indexOf(option), 0);
}

type Reference = { element: WeakRef<SNElement> };

const references = new WeakMap<SNElement, Map<string, Reference>>();

function scopeOf(node: SNElement): SNElement | null {
  const root = rootOf(node);
  return root instanceof SNShadowRoot ? root.host : null;
}

export function isReachable(source: SNElement, target: SNElement): boolean {
  const root = rootOf(target);
  for (
    let scope: SNElement | null = source;
    scope != null;
    scope = scopeOf(scope)
  )
    if (scope.getRootNode() === root) return true;
  return false;
}

function referenced(source: SNElement, attribute: string): SNElement | null {
  const explicit = references.get(source)?.get(attribute)?.element.deref();
  if (explicit != null) return isReachable(source, explicit) ? explicit : null;
  const id = readAttribute(source, attribute);
  if (id == null || id === "") return null;
  const root = source.getRootNode() as {
    getElementById?: (id: string) => unknown;
  };
  const found = root.getElementById?.(id);
  return found instanceof SNElement ? found : null;
}

export function reference(
  member: string,
  attribute: string,
  owner: string,
): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: true,
    get(this: SNElement): SNElement | null {
      return referenced(this, attribute);
    },
    set(this: SNElement, value: unknown): void {
      if (value != null && !(value instanceof SNElement))
        throw new TypeError(
          `${settingFailure(member, owner)}Failed to convert value to 'Element'.`,
        );
      let map = references.get(this);
      if (map == null) {
        map = new Map();
        references.set(this, map);
      }
      if (value == null) {
        map.delete(attribute);
        invokeOn(this, "removeAttribute", attribute);
        return;
      }
      invokeOn(this, "setAttribute", attribute, "");
      map.set(attribute, { element: new WeakRef(value) });
      const watched = map;
      slots(this).attributes.watch(attribute, () => {
        if (readAttribute(this, attribute) !== "") watched.delete(attribute);
      });
    },
  };
}

const CONTROLS_TOKENS = new Set([
  "nodownload",
  "nofullscreen",
  "noplaybackrate",
  "noremoteplayback",
]);

function tokens(
  attribute: string,
  supported: ReadonlySet<string> | null,
): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: true,
    get(this: SNElement): DOMTokenList {
      return cachedList(this, `tokens:${attribute}`, () =>
        tokenList(this, attribute, supported),
      );
    },
    set(this: SNElement, value: unknown): void {
      invokeOn(this, "setAttribute", attribute, String(value));
    },
  };
}

function position(image: SNElement, axis: "x" | "y"): number {
  if (!image.isConnected) return 0;
  const rect = image.getBoundingClientRect();
  const scroll =
    Number(Reflect.get(globalThis, axis === "x" ? "scrollX" : "scrollY")) || 0;
  return Math.trunc((axis === "x" ? rect.left : rect.top) + scroll);
}

async function decode(image: SNElement): Promise<void> {
  const source = readAttribute(image, "src");
  const isBroken = (): boolean =>
    readAttribute(image, "src") !== source ||
    Number(Reflect.get(image, "naturalWidth")) === 0;
  if (!Reflect.get(image, "complete"))
    await new Promise<void>((resolve) => {
      const done = (): void => {
        image.removeEventListener("load", done);
        image.removeEventListener("error", done);
        resolve();
      };
      image.addEventListener("load", done);
      image.addEventListener("error", done);
    });
  if (source == null || isBroken())
    throw new DOMException(
      "The source image cannot be decoded.",
      "EncodingError",
    );
}

function showSelectPicker(select: SNElement): void {
  const context = failure("showPicker", "HTMLSelectElement");
  if (Reflect.get(select, "disabled") || select.matches(":disabled"))
    throw new DOMException(
      `${context}showPicker() cannot be used on immutable controls.`,
      "InvalidStateError",
    );
  if (!userActivation.isActive)
    throw new DOMException(
      `${context}showPicker() requires user activation.`,
      "NotAllowedError",
    );
  if (select.getClientRects().length === 0)
    throw new DOMException(
      `${context}showPicker() requires the select is rendered.`,
      "NotSupportedError",
    );
}

const SCRIPT_TYPES = new Set([
  "classic",
  "importmap",
  "module",
  "speculationrules",
]);

function define(name: string, descriptors: PropertyDescriptorMap): void {
  Object.defineProperties(interfaces.named(name).prototype, descriptors);
}

function stringifier(): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: true,
    writable: true,
    value: function toString(this: SNElement): string {
      return String(Reflect.get(this, "href"));
    },
  };
}

function nothing(): null {
  return null;
}

const referenceTargets = new WeakMap<SNShadowRoot, string>();

function nullableReflection(attribute: string): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: true,
    get(this: SNElement): string | null {
      return readAttribute(this, attribute);
    },
    set(this: SNElement, value: unknown): void {
      if (value == null) invokeOn(this, "removeAttribute", attribute);
      else invokeOn(this, "setAttribute", attribute, String(value));
    },
  };
}

function svgDocument(name: string): PropertyDescriptor {
  return method(name, "getSVGDocument", 0, nothing);
}

function installEmbedding(): void {
  define("HTMLObjectElement", {
    contentDocument: getter(nothing),
    contentWindow: getter(nothing),
    getSVGDocument: svgDocument("HTMLObjectElement"),
  });
  define("HTMLEmbedElement", {
    getSVGDocument: svgDocument("HTMLEmbedElement"),
  });
  define("HTMLFrameElement", {
    contentDocument: getter(nothing),
    contentWindow: getter(nothing),
  });
  define("HTMLIFrameElement", {
    featurePolicy: getter((self: SNElement) => policyOf(self)),
    getSVGDocument: svgDocument("HTMLIFrameElement"),
  });
}

function installEditing(): void {
  define("HTMLElement", {
    isContentEditable: getter(isContentEditable),
    editContext: {
      configurable: true,
      enumerable: true,
      get: nothing,
      set(this: SNElement, value: unknown): void {
        if (value != null)
          throw new TypeError(
            `${settingFailure("editContext", "HTMLElement")}Failed to convert value to 'EditContext'.`,
          );
      },
    },
  });
  define("HTMLInputElement", { webkitEntries: getter((): Array<never> => []) });
  installOpaqueRanges({
    input: interfaces.named("HTMLInputElement").prototype,
    textarea: interfaces.named("HTMLTextAreaElement").prototype,
  });
}

function installShadowTargets(): void {
  define("HTMLTemplateElement", {
    shadowRootReferenceTarget: nullableReflection("shadowrootreferencetarget"),
  });
  Object.defineProperty(SNShadowRoot.prototype, "referenceTarget", {
    configurable: true,
    enumerable: true,
    get(this: SNShadowRoot): string | null {
      return referenceTargets.get(this) ?? null;
    },
    set(this: SNShadowRoot, value: unknown): void {
      if (value == null) referenceTargets.delete(this);
      else referenceTargets.set(this, String(value));
    },
  });
}

export function installHTMLMembers(): void {
  installEmbedding();
  installEditing();
  installShadowTargets();
  define("HTMLTableElement", tableMembers());
  define("HTMLTableSectionElement", sectionMembers());
  define("HTMLTableRowElement", rowMembers());
  define("HTMLTableCellElement", { cellIndex: getter(cellIndex) });
  define("HTMLOptionElement", { index: getter(optionIndex) });
  define("HTMLMapElement", {
    areas: getter((self: SNElement) =>
      cachedList(self, "areas", () =>
        elementCollection(
          () =>
            [...self.querySelectorAll("area")].filter(
              (area): area is SNElement => area instanceof SNElement,
            ),
          true,
        ),
      ),
    ),
  });
  for (const name of ["HTMLAnchorElement", "HTMLAreaElement"])
    define(name, {
      toString: stringifier(),
      interestForElement: reference("interestForElement", "interestfor", name),
    });
  define("HTMLButtonElement", {
    commandForElement: reference(
      "commandForElement",
      "commandfor",
      "HTMLButtonElement",
    ),
    interestForElement: reference(
      "interestForElement",
      "interestfor",
      "HTMLButtonElement",
    ),
  });
  define("HTMLImageElement", {
    x: getter((self: SNElement) => position(self, "x")),
    y: getter((self: SNElement) => position(self, "y")),
    decode: method("HTMLImageElement", "decode", 0, async (self: SNElement) =>
      decode(self),
    ),
  });
  define("HTMLLinkElement", {
    blocking: tokens("blocking", BLOCKING_TOKENS),
    sizes: tokens("sizes", null),
  });
  define("HTMLScriptElement", {
    blocking: tokens("blocking", BLOCKING_TOKENS),
  });
  define("HTMLMediaElement", {
    controlsList: tokens("controlslist", CONTROLS_TOKENS),
  });
  Object.defineProperty(
    interfaces.named("HTMLScriptElement"),
    "supports",
    method("HTMLScriptElement", "supports", 1, (_: never, [type]) =>
      SCRIPT_TYPES.has(String(type)),
    ),
  );
  define("HTMLStyleElement", { blocking: tokens("blocking", BLOCKING_TOKENS) });
  define("HTMLMarqueeElement", {
    start: method("HTMLMarqueeElement", "start", 0, () => {}),
    stop: method("HTMLMarqueeElement", "stop", 0, () => {}),
  });
  define("HTMLSelectElement", {
    showPicker: method(
      "HTMLSelectElement",
      "showPicker",
      0,
      (self: SNElement) => {
        showSelectPicker(self);
      },
    ),
  });
}
