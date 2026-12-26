import type { WritableStream } from "web-streams-polyfill";
import type { SNChild, SNFragment, SNNode } from "#renderer";
import {
  createFragment,
  executing,
  nodeTree,
  parseHTML,
  replaceAll,
  slots,
  SNCharacterData,
  SNDocument,
  SNElement,
  SNShadowRoot,
  templateContent,
} from "#renderer";
import { invokeOn } from "#web/events";
import { looksNative } from "#web/idl";
import { part } from "#web/parts";
import { trustedString } from "#web/trusted-types";
import { renderDocument } from "./document-members.ts";
import { newDocument } from "./documents.ts";
import { HTML_NAMESPACE, SVG_NAMESPACE } from "./interfaces.ts";
import { method, required } from "./node-members.ts";
import { safeConfig, sanitize, sanitizerConfig } from "./sanitizer.ts";

type Place = "set" | "before" | "after" | "append" | "prepend" | "replaceWith";
type Target = SNElement | SNCharacterData | SNShadowRoot;

const PREFIXES: Record<Place, string> = {
  set: "",
  before: "Before",
  after: "After",
  append: "Append",
  prepend: "Prepend",
  replaceWith: "ReplaceWith",
};

function memberName(place: Place, isSafe: boolean, isStream: boolean): string {
  const unsafe = isSafe ? "" : "Unsafe";
  if (isStream) return `stream${PREFIXES[place]}HTML${unsafe}`;
  return `${place === "set" ? "set" : place}HTML${unsafe}`;
}

function isScript(element: SNElement | null): boolean {
  return (
    element != null &&
    slots(element).tag === "script" &&
    (slots(element).namespaceURI === HTML_NAMESPACE ||
      slots(element).namespaceURI === SVG_NAMESPACE)
  );
}

function contextOf(target: Target, place: Place): SNElement | null {
  if (target instanceof SNShadowRoot) return target.host;
  if (["set", "append", "prepend"].includes(place))
    return target instanceof SNElement ? target : null;
  const parent = nodeTree.parent(target);
  return parent instanceof SNElement ? parent : null;
}

type Config = ReturnType<typeof sanitizerConfig>;

function configOf(
  options: unknown,
  isSafe: boolean,
  member: string,
  owner: string,
  dictionary = isSafe ? "SetHTMLOptions" : "SetHTMLUnsafeOptions",
): Config | null {
  const sanitizer: unknown =
    options != null && typeof options === "object"
      ? Reflect.get(options, "sanitizer")
      : undefined;
  if (isSafe)
    return safeConfig(sanitizerConfig(sanitizer, member, owner, dictionary));
  return sanitizer === undefined
    ? null
    : sanitizerConfig(sanitizer, member, owner, dictionary);
}

function ownerName(target: Target): string {
  if (target instanceof SNShadowRoot) return "ShadowRoot";
  return target instanceof SNElement ? "Element" : "CharacterData";
}

function build(
  target: Target,
  place: Place,
  markup: string,
  config: Config | null,
  isSafe: boolean,
): SNFragment {
  const context = contextOf(target, place);
  if (isSafe && isScript(context)) return createFragment();
  const fragment = parseHTML(context, markup, "body", !isSafe);
  if (config != null) sanitize(config, fragment);
  return fragment;
}

function containerOf(target: Target): SNNode {
  if (target instanceof SNElement) return templateContent(target) ?? target;
  return target;
}

function place(
  target: Target,
  where: Place,
  fragment: SNFragment,
): Array<SNNode> {
  const nodes: Array<SNNode> = nodeTree.children(fragment);
  const parent = nodeTree.parent(target);
  switch (where) {
    case "set": {
      replaceAll(containerOf(target) as never, [fragment]);
      break;
    }
    case "append": {
      invokeOn(containerOf(target), "appendChild", fragment);
      break;
    }
    case "prepend": {
      const container = containerOf(target);
      invokeOn(container, "insertBefore", fragment, nodeTree.first(container));
      break;
    }
    case "before": {
      if (parent != null) invokeOn(parent, "insertBefore", fragment, target);
      break;
    }
    case "after": {
      if (parent != null)
        invokeOn(parent, "insertBefore", fragment, nodeTree.next(target));
      break;
    }
    case "replaceWith": {
      if (parent != null) invokeOn(target, "replaceWith", fragment);
      break;
    }
  }
  return nodes;
}

function streamInto(
  target: Target,
  where: Place,
  config: Config | null,
  isSafe: boolean,
): WritableStream<unknown> {
  let buffer = "";
  let inserted: Array<SNNode> = [];
  let anchor: { parent: SNNode; next: SNNode | null } | null = null;
  return new (part("streams").WritableStream)<unknown>({
    write(chunk: unknown): void {
      buffer += String(chunk);
      const fragment = build(target, where, buffer, config, isSafe);
      for (const node of inserted) (node as SNChild).remove();
      if (where === "replaceWith") {
        const parent = nodeTree.parent(target) as SNNode | null;
        if (anchor == null && parent != null) {
          anchor = { parent, next: nodeTree.next(target) };
          (target as SNChild).remove();
        }
        if (anchor == null) return;
        inserted = nodeTree.children(fragment);
        invokeOn(anchor.parent, "insertBefore", fragment, anchor.next);
        return;
      }
      inserted = place(target, where, fragment);
    },
  });
}

function descriptor(
  where: Place,
  isSafe: boolean,
  isStream: boolean,
  owner: string,
): PropertyDescriptor {
  const member = memberName(where, isSafe, isStream);
  if (isStream)
    return method(owner, member, 0, (self: Target, [options]) =>
      streamInto(
        self,
        where,
        configOf(options, isSafe, member, ownerName(self)),
        isSafe,
      ),
    );
  return method(owner, member, 1, (self: Target, [markup, options]) => {
    const text = isSafe
      ? String(markup)
      : trustedString(
          "TrustedHTML",
          markup,
          String(markup),
          `${ownerName(self)} ${member}`,
          executing(member, ownerName(self)),
        );
    const config = configOf(options, isSafe, member, ownerName(self));
    if (
      where !== "set" &&
      where !== "append" &&
      where !== "prepend" &&
      nodeTree.parent(self) == null
    )
      return;
    place(self, where, build(self, where, text, config, isSafe));
  });
}

function descriptors(
  places: Array<Place>,
  owner: string,
): PropertyDescriptorMap {
  const out: PropertyDescriptorMap = {};
  for (const where of places)
    for (const isSafe of [true, false])
      for (const isStream of [false, true])
        out[memberName(where, isSafe, isStream)] = descriptor(
          where,
          isSafe,
          isStream,
          owner,
        );
  return out;
}

function parser(isSafe: boolean): (...args: Array<unknown>) => SNDocument {
  const member = isSafe ? "parseHTML" : "parseHTMLUnsafe";
  const parse = (...args: Array<unknown>): SNDocument => {
    required(args.length, 1, member, "Document");
    const markup = isSafe
      ? String(args[0])
      : trustedString(
          "TrustedHTML",
          args[0],
          String(args[0]),
          `Document ${member}`,
          executing(member, "Document"),
        );
    const config = configOf(
      args[1],
      isSafe,
      member,
      "Document",
      isSafe ? "SetHTMLOptions" : "ParseHTMLUnsafeOptions",
    );
    const created = newDocument("text/html", "about:blank");
    renderDocument(created, markup, { isDeclarative: !isSafe });
    if (config != null) sanitize(config, created);
    return created;
  };
  Object.defineProperties(parse, {
    name: { value: member },
    length: { value: 1 },
  });
  looksNative(parse, member);
  return parse;
}

export function installHTMLInsertion(): void {
  for (const isSafe of [false, true]) {
    const parse = parser(isSafe);
    Object.defineProperty(SNDocument, parse.name, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: parse,
    });
  }
  Object.defineProperties(
    SNElement.prototype,
    descriptors(
      ["set", "before", "after", "append", "prepend", "replaceWith"],
      "Element",
    ),
  );
  Object.defineProperties(
    SNCharacterData.prototype,
    descriptors(["before", "after", "replaceWith"], "CharacterData"),
  );
  Object.defineProperties(
    SNShadowRoot.prototype,
    descriptors(["set", "append", "prepend"], "ShadowRoot"),
  );
}
