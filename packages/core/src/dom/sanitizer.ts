import type { SNDocument, SNNode } from "#renderer";
import {
  document,
  nodeTree,
  slots,
  SNComment,
  SNElement,
  SNProcessingInstruction,
  templateContent,
} from "#renderer";
import { invokeOn } from "#web/events";
import {
  HTML_NAMESPACE,
  MATHML_NAMESPACE,
  SVG_NAMESPACE,
} from "./interfaces.ts";
import { required } from "./node-members.ts";
import {
  EVENT_HANDLERS,
  SAFE_ATTRIBUTES,
  SAFE_ELEMENTS,
  UNSAFE_ELEMENTS,
} from "./sanitizer-defaults.ts";

type Name = { name: string; namespace: string | null };
type ElementEntry = Name & {
  attributes?: Array<Name>;
  removeAttributes?: Array<Name>;
};
type Instruction = { target: string };
type Config = {
  elements?: Array<ElementEntry>;
  removeElements?: Array<Name>;
  replaceWithChildrenElements?: Array<Name>;
  processingInstructions?: Array<Instruction>;
  removeProcessingInstructions?: Array<Instruction>;
  attributes?: Array<Name>;
  removeAttributes?: Array<Name>;
  comments: boolean;
  dataAttributes?: boolean;
  javascriptURLs: boolean;
};

const configs = new WeakMap<Sanitizer, Config>();
const XLINK_NAMESPACE = "http://www.w3.org/1999/xlink";

class InvalidConfig extends Error {}

function configOf(sanitizer: Sanitizer): Config {
  const config = configs.get(sanitizer);
  if (config == null) throw new TypeError("Illegal invocation");
  return config;
}

function isSame(left: Name, right: Name): boolean {
  return left.name === right.name && left.namespace === right.namespace;
}

function isListed(list: ReadonlyArray<Name> | undefined, name: Name): boolean {
  return list?.some((entry) => isSame(entry, name)) === true;
}

function isRemovedFrom<T extends Name>(
  list: Array<T> | undefined,
  name: Name,
): boolean {
  const index = list?.findIndex((entry) => isSame(entry, name)) ?? -1;
  if (index === -1) return false;
  list?.splice(index, 1);
  return true;
}

function sequence(value: unknown, member: string): Array<unknown> {
  if (
    value == null ||
    typeof value !== "object" ||
    typeof Reflect.get(value, Symbol.iterator) !== "function"
  )
    throw new TypeError(
      `Failed to read the '${member}' property from 'SanitizerConfig': The provided value cannot be converted to a sequence.`,
    );
  return [...(value as Iterable<unknown>)];
}

function nameOf(value: unknown, fallback: string | null): Name {
  if (value != null && typeof value === "object") {
    const namespace: unknown = Reflect.get(value, "namespace");
    return {
      name: String(Reflect.get(value, "name")),
      namespace:
        namespace === undefined
          ? fallback
          : namespace == null || namespace === ""
            ? null
            : String(namespace),
    };
  }
  return { name: String(value), namespace: fallback };
}

function names(
  value: unknown,
  member: string,
  fallback: string | null,
): Array<Name> {
  const found: Array<Name> = [];
  for (const item of sequence(value, member)) {
    const name = nameOf(item, fallback);
    if (isListed(found, name)) throw new InvalidConfig();
    found.push(name);
  }
  return found;
}

function elementEntry(value: unknown): ElementEntry {
  const entry: ElementEntry = nameOf(value, HTML_NAMESPACE);
  if (value != null && typeof value === "object") {
    const allowed: unknown = Reflect.get(value, "attributes");
    const removed: unknown = Reflect.get(value, "removeAttributes");
    if (allowed !== undefined)
      entry.attributes = names(allowed, "attributes", null);
    if (removed !== undefined)
      entry.removeAttributes = names(removed, "removeAttributes", null);
  }
  if (entry.attributes == null) entry.removeAttributes ??= [];
  return entry;
}

function instructions(value: unknown, member: string): Array<Instruction> {
  const found: Array<Instruction> = [];
  for (const item of sequence(value, member)) {
    const target = String(
      item != null && typeof item === "object"
        ? Reflect.get(item, "target")
        : item,
    );
    if (found.some((entry) => entry.target === target))
      throw new InvalidConfig();
    found.push({ target });
  }
  return found;
}

function read(source: object, key: string): unknown {
  return Reflect.get(source, key);
}

function isExclusive(source: object, left: string, right: string): boolean {
  return read(source, left) === undefined || read(source, right) === undefined;
}

function isFlagSet(source: object, key: string): boolean {
  const value = read(source, key);
  return value === undefined || Boolean(value);
}

function elementEntries(value: unknown): Array<ElementEntry> {
  const entries: Array<ElementEntry> = [];
  for (const item of sequence(value, "elements")) {
    const entry = elementEntry(item);
    if (isListed(entries, entry)) throw new InvalidConfig();
    entries.push(entry);
  }
  return entries;
}

function readElements(source: object, config: Config): void {
  const elements = read(source, "elements");
  const removed = read(source, "removeElements");
  if (elements === undefined)
    config.removeElements =
      removed === undefined
        ? []
        : names(removed, "removeElements", HTML_NAMESPACE);
  else config.elements = elementEntries(elements);
  const replace = read(source, "replaceWithChildrenElements");
  if (replace === undefined) return;
  const replaced = names(
    replace,
    "replaceWithChildrenElements",
    HTML_NAMESPACE,
  );
  for (const name of replaced)
    if (
      isListed(config.elements, name) ||
      isListed(config.removeElements, name)
    )
      throw new InvalidConfig();
  config.replaceWithChildrenElements = replaced;
}

function readInstructions(source: object, config: Config): void {
  const allowed = read(source, "processingInstructions");
  if (allowed !== undefined) {
    config.processingInstructions = instructions(
      allowed,
      "processingInstructions",
    );
    return;
  }
  const removed = read(source, "removeProcessingInstructions");
  config.removeProcessingInstructions =
    removed === undefined
      ? []
      : instructions(removed, "removeProcessingInstructions");
}

function readAttributes(source: object, config: Config): void {
  const attributes = read(source, "attributes");
  const removed = read(source, "removeAttributes");
  if (attributes === undefined) {
    config.removeAttributes =
      removed === undefined ? [] : names(removed, "removeAttributes", null);
    return;
  }
  config.attributes = names(attributes, "attributes", null);
  config.dataAttributes = isFlagSet(source, "dataAttributes");
}

function canonicalize(source: object): Config {
  if (
    !isExclusive(source, "elements", "removeElements") ||
    !isExclusive(source, "attributes", "removeAttributes") ||
    !isExclusive(
      source,
      "processingInstructions",
      "removeProcessingInstructions",
    ) ||
    !isExclusive(source, "dataAttributes", "removeAttributes")
  )
    throw new InvalidConfig();
  const config: Config = {
    comments: isFlagSet(source, "comments"),
    javascriptURLs: isFlagSet(source, "javascriptURLs"),
  };
  readElements(source, config);
  readInstructions(source, config);
  readAttributes(source, config);
  return config;
}

function defaultConfig(): Config {
  const elements: Array<ElementEntry> = [];
  for (const [namespace, list] of SAFE_ELEMENTS)
    for (const item of list.split(" ")) {
      const [name = "", ...attributes] = item.split("|");
      elements.push({
        name,
        namespace,
        attributes: attributes.map((attribute) => ({
          name: attribute,
          namespace: null,
        })),
      });
    }
  return {
    elements,
    attributes: SAFE_ATTRIBUTES.split(" ").map((name) => ({
      name,
      namespace: null,
    })),
    processingInstructions: [],
    comments: false,
    dataAttributes: false,
    javascriptURLs: false,
  };
}

function compareTargets(left: Instruction, right: Instruction): number {
  return left.target < right.target ? -1 : 1;
}

function compareNames(left: Name, right: Name): number {
  if (left.namespace !== right.namespace) {
    if (left.namespace == null) return -1;
    if (right.namespace == null) return 1;
    return left.namespace < right.namespace ? -1 : 1;
  }
  if (left.name === right.name) return 0;
  return left.name < right.name ? -1 : 1;
}

function sortedNames(list: ReadonlyArray<Name>): Array<Name> {
  return list
    .map(({ name, namespace }) => ({ name, namespace }))
    .toSorted(compareNames);
}

function exported(config: Config): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (config.attributes != null)
    out.attributes = sortedNames(config.attributes);
  out.comments = config.comments;
  if (config.dataAttributes != null) out.dataAttributes = config.dataAttributes;
  if (config.elements != null)
    out.elements = config.elements.toSorted(compareNames).map((entry) => {
      const copy: Record<string, unknown> = {
        name: entry.name,
        namespace: entry.namespace,
      };
      if (entry.attributes != null)
        copy.attributes = sortedNames(entry.attributes);
      if (entry.removeAttributes != null)
        copy.removeAttributes = sortedNames(entry.removeAttributes);
      return copy;
    });
  out.javascriptURLs = config.javascriptURLs;
  if (config.processingInstructions != null)
    out.processingInstructions = config.processingInstructions
      .map(({ target }) => ({ target }))
      .toSorted(compareTargets);
  if (config.removeAttributes != null)
    out.removeAttributes = sortedNames(config.removeAttributes);
  if (config.removeElements != null)
    out.removeElements = sortedNames(config.removeElements);
  if (config.removeProcessingInstructions != null)
    out.removeProcessingInstructions = config.removeProcessingInstructions
      .map(({ target }) => ({ target }))
      .toSorted(compareTargets);
  if (config.replaceWithChildrenElements != null)
    out.replaceWithChildrenElements = sortedNames(
      config.replaceWithChildrenElements,
    );
  return out;
}

function areSameNames(
  left: ReadonlyArray<Name> | undefined,
  right: ReadonlyArray<Name> | undefined,
): boolean {
  if (left == null || right == null) return left == null && right == null;
  return (
    left.length === right.length && left.every((name) => isListed(right, name))
  );
}

function didAllowElement(config: Config, entry: ElementEntry): boolean {
  const { elements } = config;
  if (elements == null) {
    if (
      (entry.attributes?.length ?? 0) > 0 ||
      (entry.removeAttributes?.length ?? 0) > 0
    )
      return false;
    const isRemoved = isRemovedFrom(config.removeElements, entry);
    const isReplaced = isRemovedFrom(config.replaceWithChildrenElements, entry);
    return isRemoved || isReplaced;
  }
  const isReplaced = isRemovedFrom(config.replaceWithChildrenElements, entry);
  const index = elements.findIndex((existing) => isSame(existing, entry));
  const existing = elements[index];
  if (
    existing != null &&
    areSameNames(existing.attributes, entry.attributes) &&
    areSameNames(existing.removeAttributes, entry.removeAttributes)
  )
    return isReplaced;
  if (existing == null) elements.push(entry);
  else elements[index] = entry;
  return true;
}

function didRemoveElement(config: Config, name: Name): boolean {
  const isReplaced = isRemovedFrom(config.replaceWithChildrenElements, name);
  if (config.elements != null)
    return isRemovedFrom(config.elements, name) || isReplaced;
  if (isListed(config.removeElements, name)) return isReplaced;
  config.removeElements?.push(name);
  return true;
}

function didReplaceWithChildren(config: Config, name: Name): boolean {
  if (name.name === "html" && name.namespace === HTML_NAMESPACE) return false;
  const isAllowed = isRemovedFrom(config.elements, name);
  const isRemoved = isRemovedFrom(config.removeElements, name);
  if (isListed(config.replaceWithChildrenElements, name))
    return isAllowed || isRemoved;
  config.replaceWithChildrenElements ??= [];
  config.replaceWithChildrenElements.push(name);
  return true;
}

function didAllowAttribute(config: Config, name: Name): boolean {
  if (config.attributes == null)
    return isRemovedFrom(config.removeAttributes, name);
  if (isListed(config.attributes, name)) return false;
  const entries = config.elements ?? [];
  for (const entry of entries) isRemovedFrom(entry.removeAttributes, name);
  config.attributes.push(name);
  return true;
}

function didRemoveAttribute(config: Config, name: Name): boolean {
  if (config.attributes != null) {
    const isRemoved = isRemovedFrom(config.attributes, name);
    const entries = config.elements ?? [];
    for (const entry of entries) isRemovedFrom(entry.attributes, name);
    return isRemoved;
  }
  if (isListed(config.removeAttributes, name)) return false;
  config.removeAttributes?.push(name);
  return true;
}

function didSetFlag(
  config: Config,
  key: "comments" | "dataAttributes" | "javascriptURLs",
  isEnabled: boolean,
): boolean {
  if (config[key] === isEnabled) return false;
  config[key] = isEnabled;
  return true;
}

function didAllowInstruction(config: Config, target: string): boolean {
  const allowed = config.processingInstructions;
  if (allowed == null) {
    const removed = config.removeProcessingInstructions ?? [];
    const index = removed.findIndex((entry) => entry.target === target);
    if (index === -1) return false;
    removed.splice(index, 1);
    return true;
  }
  if (allowed.some((entry) => entry.target === target)) return false;
  allowed.push({ target });
  return true;
}

function didRemoveInstruction(config: Config, target: string): boolean {
  const allowed = config.processingInstructions;
  if (allowed != null) {
    const index = allowed.findIndex((entry) => entry.target === target);
    if (index === -1) return false;
    allowed.splice(index, 1);
    return true;
  }
  const removed = config.removeProcessingInstructions ?? [];
  if (removed.some((entry) => entry.target === target)) return false;
  removed.push({ target });
  return true;
}

function didRemoveUnsafe(config: Config): boolean {
  let isChanged = false;
  for (const [namespace, name] of UNSAFE_ELEMENTS)
    if (didRemoveElement(config, { name, namespace })) isChanged = true;
  for (const name of EVENT_HANDLERS.split(" "))
    if (didRemoveAttribute(config, { name, namespace: null })) isChanged = true;
  if (didSetFlag(config, "javascriptURLs", false)) isChanged = true;
  return isChanged;
}

function argument(method: string, args: Array<unknown>): unknown {
  required(args.length, 1, method, "Sanitizer");
  return args[0];
}

class Sanitizer {
  constructor(...args: Array<unknown>) {
    const [value = "default"] = args;
    if (value == null || typeof value !== "object") {
      const preset = String(value);
      if (preset !== "default")
        throw new TypeError(
          `Failed to construct 'Sanitizer': The provided value '${preset}' is not a valid enum value of type SanitizerPresets.`,
        );
      configs.set(this, defaultConfig());
      return;
    }
    try {
      configs.set(this, canonicalize(value));
    } catch (error) {
      if (error instanceof InvalidConfig)
        throw new TypeError(
          "Failed to construct 'Sanitizer': Invalid Sanitizer configuration.",
        );
      throw new TypeError(
        `Failed to construct 'Sanitizer': ${(error as Error).message}`,
      );
    }
  }

  get(): Record<string, unknown> {
    return exported(configOf(this));
  }

  allowElement(...args: Array<unknown>): boolean {
    return didAllowElement(
      configOf(this),
      elementEntry(argument("allowElement", args)),
    );
  }

  removeElement(...args: Array<unknown>): boolean {
    return didRemoveElement(
      configOf(this),
      nameOf(argument("removeElement", args), HTML_NAMESPACE),
    );
  }

  replaceElementWithChildren(...args: Array<unknown>): boolean {
    return didReplaceWithChildren(
      configOf(this),
      nameOf(argument("replaceElementWithChildren", args), HTML_NAMESPACE),
    );
  }

  allowAttribute(...args: Array<unknown>): boolean {
    return didAllowAttribute(
      configOf(this),
      nameOf(argument("allowAttribute", args), null),
    );
  }

  removeAttribute(...args: Array<unknown>): boolean {
    return didRemoveAttribute(
      configOf(this),
      nameOf(argument("removeAttribute", args), null),
    );
  }

  setComments(...args: Array<unknown>): boolean {
    return didSetFlag(
      configOf(this),
      "comments",
      Boolean(argument("setComments", args)),
    );
  }

  setDataAttributes(...args: Array<unknown>): boolean {
    return didSetFlag(
      configOf(this),
      "dataAttributes",
      Boolean(argument("setDataAttributes", args)),
    );
  }

  setJavascriptURLs(...args: Array<unknown>): boolean {
    return didSetFlag(
      configOf(this),
      "javascriptURLs",
      Boolean(argument("setJavascriptURLs", args)),
    );
  }

  allowProcessingInstruction(...args: Array<unknown>): boolean {
    const value = argument("allowProcessingInstruction", args);
    return didAllowInstruction(configOf(this), instructionTarget(value));
  }

  removeProcessingInstruction(...args: Array<unknown>): boolean {
    const value = argument("removeProcessingInstruction", args);
    return didRemoveInstruction(configOf(this), instructionTarget(value));
  }

  removeUnsafe(): boolean {
    return didRemoveUnsafe(configOf(this));
  }
}

function instructionTarget(value: unknown): string {
  return String(
    value != null && typeof value === "object"
      ? Reflect.get(value, "target")
      : value,
  );
}

export function sanitizerConfig(
  value: unknown,
  method: string,
  owner: string,
  dictionary: string,
): Config {
  if (value instanceof Sanitizer) return structuredCopy(configOf(value));
  if (value == null || typeof value !== "object") {
    const preset = value === undefined ? "default" : String(value);
    if (preset !== "default")
      throw new TypeError(
        `Failed to execute '${method}' on '${owner}': Failed to read the 'sanitizer' property from '${dictionary}': The provided value '${preset}' is not a valid enum value of type SanitizerPresets.`,
      );
    return defaultConfig();
  }
  try {
    return canonicalize(value);
  } catch (error) {
    if (error instanceof InvalidConfig)
      throw new TypeError(
        `Failed to execute '${method}' on '${owner}': Invalid Sanitizer configuration.`,
      );
    throw new TypeError(
      `Failed to execute '${method}' on '${owner}': ${(error as Error).message}`,
    );
  }
}

function structuredCopy(config: Config): Config {
  const copy: Config = { ...config };
  if (config.elements != null)
    copy.elements = config.elements.map((entry) => ({
      ...entry,
      ...(entry.attributes != null && { attributes: [...entry.attributes] }),
      ...(entry.removeAttributes != null && {
        removeAttributes: [...entry.removeAttributes],
      }),
    }));
  for (const key of [
    "removeElements",
    "replaceWithChildrenElements",
    "attributes",
    "removeAttributes",
  ] as const) {
    const list = config[key];
    if (list != null) copy[key] = [...list];
  }
  if (config.processingInstructions != null)
    copy.processingInstructions = [...config.processingInstructions];
  if (config.removeProcessingInstructions != null)
    copy.removeProcessingInstructions = [
      ...config.removeProcessingInstructions,
    ];
  return copy;
}

export function safeConfig(config: Config): Config {
  didRemoveUnsafe(config);
  return config;
}

function isNavigating(element: SNElement, attribute: Name): boolean {
  const { namespaceURI: namespace, tag } = slots(element);
  if (namespace === HTML_NAMESPACE)
    return (
      attribute.namespace == null &&
      ((attribute.name === "href" && (tag === "a" || tag === "area")) ||
        (attribute.name === "action" && tag === "form") ||
        (attribute.name === "formaction" &&
          (tag === "button" || tag === "input")))
    );
  if (namespace === MATHML_NAMESPACE)
    return attribute.name === "href" && attribute.namespace == null;
  if (namespace === SVG_NAMESPACE)
    return (
      tag === "a" &&
      attribute.name === "href" &&
      (attribute.namespace == null || attribute.namespace === XLINK_NAMESPACE)
    );
  return false;
}

function isJavascriptURL(value: string): boolean {
  try {
    return new URL(value.trim(), document.baseURI).protocol === "javascript:";
  } catch {
    return false;
  }
}

function isAttributeKept(
  config: Config,
  entry: ElementEntry | undefined,
  name: Name,
): boolean {
  if (isListed(entry?.removeAttributes, name)) return false;
  if (config.attributes != null)
    return (
      isListed(config.attributes, name) ||
      isListed(entry?.attributes, name) ||
      (config.dataAttributes === true &&
        name.namespace == null &&
        name.name.startsWith("data-"))
    );
  if (entry?.attributes != null && !isListed(entry.attributes, name))
    return false;
  return !isListed(config.removeAttributes, name);
}

function sanitizeAttributes(config: Config, element: SNElement): void {
  const name: Name = {
    name: slots(element).tag,
    namespace: slots(element).namespaceURI,
  };
  const entry = config.elements?.find((candidate) => isSame(candidate, name));
  for (const attribute of slots(element).attributes.facadeMap) {
    const attributeName: Name = {
      name: attribute.localName,
      namespace: attribute.namespaceURI,
    };
    if (
      !isAttributeKept(config, entry, attributeName) ||
      (!config.javascriptURLs &&
        isNavigating(element, attributeName) &&
        isJavascriptURL(attribute.value))
    )
      invokeOn(element, "removeAttributeNode", attribute);
  }
}

function isInstructionKept(config: Config, target: string): boolean {
  if (config.processingInstructions != null)
    return config.processingInstructions.some(
      (entry) => entry.target === target,
    );
  return (config.removeProcessingInstructions ?? []).every(
    (entry) => entry.target !== target,
  );
}

function sanitizeElement(
  config: Config,
  element: SNElement,
): "keep" | "remove" | "unwrap" {
  const name: Name = {
    name: slots(element).tag,
    namespace: slots(element).namespaceURI,
  };
  if (isListed(config.replaceWithChildrenElements, name)) return "unwrap";
  if (isListed(config.removeElements, name)) return "remove";
  if (config.elements != null && !isListed(config.elements, name))
    return "remove";
  return "keep";
}

function sanitizeChild(config: Config, child: SNNode): void {
  if (child instanceof SNComment) {
    if (!config.comments) invokeOn(child, "remove");
    return;
  }
  if (child instanceof SNProcessingInstruction) {
    if (!isInstructionKept(config, child.target)) invokeOn(child, "remove");
    return;
  }
  if (!(child instanceof SNElement)) return;
  const verdict = sanitizeElement(config, child);
  if (verdict === "remove") {
    invokeOn(child, "remove");
    return;
  }
  sanitize(config, child);
  if (verdict === "unwrap") {
    invokeOn(child, "replaceWith", ...nodeTree.children(child));
    return;
  }
  const content = templateContent(child);
  if (content != null) sanitize(config, content);
  const { shadow } = slots(child);
  if (shadow?.mode === "open") sanitize(config, shadow);
  sanitizeAttributes(config, child);
}

export function sanitize(config: Config, parent: SNNode | SNDocument): void {
  let child: SNNode | null = nodeTree.first(parent);
  while (child != null) {
    const next: SNNode | null = nodeTree.next(child);
    sanitizeChild(config, child);
    child = next;
  }
}

for (const name of [
  "allowElement",
  "removeElement",
  "replaceElementWithChildren",
  "allowAttribute",
  "removeAttribute",
  "setComments",
  "setDataAttributes",
  "setJavascriptURLs",
  "allowProcessingInstruction",
  "removeProcessingInstruction",
])
  Object.defineProperty(
    Reflect.get(Sanitizer.prototype, name) as object,
    "length",
    { value: 1 },
  );
Object.defineProperty(Sanitizer.prototype, Symbol.toStringTag, {
  configurable: true,
  value: "Sanitizer",
});

export const sanitizerGlobals = { Sanitizer };
