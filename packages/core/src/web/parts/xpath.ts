import type { XPathEvaluationResult, XPathNodeSet } from "xpath";
import * as library from "xpath";
import { parse } from "xpath";
import { HTML_NAMESPACE } from "#dom/interfaces";
import { tree } from "#dom/lists";
import { required } from "#dom/node-members";
import { slots, SNDocument, SNElement, SNNode } from "#renderer";
import { DOMException } from "#web/events";

const TOKEN = Symbol("XPath");

const TYPES = {
  ANY_TYPE: 0,
  NUMBER_TYPE: 1,
  STRING_TYPE: 2,
  BOOLEAN_TYPE: 3,
  UNORDERED_NODE_ITERATOR_TYPE: 4,
  ORDERED_NODE_ITERATOR_TYPE: 5,
  UNORDERED_NODE_SNAPSHOT_TYPE: 6,
  ORDERED_NODE_SNAPSHOT_TYPE: 7,
  ANY_UNORDERED_NODE_TYPE: 8,
  FIRST_ORDERED_NODE_TYPE: 9,
} as const;

type Resolver =
  | ((prefix: string) => unknown)
  | { lookupNamespaceURI: (prefix: string) => unknown };

type Outcome = {
  type: number;
  value: number | string | boolean;
  nodes: Array<SNNode>;
  index: number;
  version: number;
};

const outcomes = new WeakMap<object, Outcome>();
const expressions = new WeakMap<
  object,
  { source: string; resolver: Resolver | null }
>();

function outcomeOf(result: object, property: string): Outcome {
  const found = outcomes.get(result);
  if (found == null)
    throw new TypeError(
      `Failed to read the '${property}' property from 'XPathResult': Illegal invocation`,
    );
  return found;
}

function reading(
  property: string,
  result: XPathResult,
  types: Array<number>,
  kind: string,
): Outcome {
  const outcome = outcomeOf(result, property);
  if (!types.includes(outcome.type))
    throw new TypeError(
      `Failed to read the '${property}' property from 'XPathResult': The result type is not ${kind}.`,
    );
  return outcome;
}

class XPathResult {
  static readonly ANY_TYPE = 0;
  static readonly NUMBER_TYPE = 1;
  static readonly STRING_TYPE = 2;
  static readonly BOOLEAN_TYPE = 3;
  static readonly UNORDERED_NODE_ITERATOR_TYPE = 4;
  static readonly ORDERED_NODE_ITERATOR_TYPE = 5;
  static readonly UNORDERED_NODE_SNAPSHOT_TYPE = 6;
  static readonly ORDERED_NODE_SNAPSHOT_TYPE = 7;
  static readonly ANY_UNORDERED_NODE_TYPE = 8;
  static readonly FIRST_ORDERED_NODE_TYPE = 9;

  constructor(token?: symbol) {
    if (token !== TOKEN)
      throw new TypeError(
        "Failed to construct 'XPathResult': Illegal constructor",
      );
  }

  get resultType(): number {
    return outcomeOf(this, "resultType").type;
  }

  get numberValue(): number {
    return Number(reading("numberValue", this, [1], "a number").value);
  }

  get stringValue(): string {
    return String(reading("stringValue", this, [2], "a string").value);
  }

  get booleanValue(): boolean {
    return Boolean(reading("booleanValue", this, [3], "a boolean").value);
  }

  get singleNodeValue(): SNNode | null {
    return (
      reading("singleNodeValue", this, [8, 9], "a single node").nodes[0] ?? null
    );
  }

  get invalidIteratorState(): boolean {
    const outcome = outcomeOf(this, "invalidIteratorState");
    return (
      outcome.type >= 4 && outcome.type <= 5 && outcome.version !== tree.version
    );
  }

  get snapshotLength(): number {
    return reading("snapshotLength", this, [6, 7], "a snapshot").nodes.length;
  }

  iterateNext(): SNNode | null {
    const outcome = outcomes.get(this);
    if (outcome == null) throw new TypeError("Illegal invocation");
    if (outcome.type !== 4 && outcome.type !== 5)
      throw new TypeError(
        "Failed to execute 'iterateNext' on 'XPathResult': The result type is not an iterator.",
      );
    if (outcome.version !== tree.version)
      throw new DOMException(
        "Failed to execute 'iterateNext' on 'XPathResult': The document has mutated since the result was returned.",
        "InvalidStateError",
      );
    const node = outcome.nodes[outcome.index] ?? null;
    if (node != null) outcome.index += 1;
    return node;
  }

  snapshotItem(...args: [index: number]): SNNode | null {
    required(args.length, 1, "snapshotItem", "XPathResult");
    const outcome = outcomes.get(this);
    if (outcome == null) throw new TypeError("Illegal invocation");
    if (outcome.type !== 6 && outcome.type !== 7)
      throw new TypeError(
        "Failed to execute 'snapshotItem' on 'XPathResult': The result type is not a snapshot.",
      );
    return outcome.nodes[Number(args[0]) >>> 0] ?? null;
  }
}

function lookup(resolver: Resolver | null, prefix: string): string | null {
  if (resolver == null) return null;
  const found =
    typeof resolver === "function"
      ? resolver(prefix)
      : resolver.lookupNamespaceURI(prefix);
  return found == null || found === "" ? null : String(found);
}

function isNodeSet(value: XPathEvaluationResult): value is XPathNodeSet {
  return "toArray" in value;
}

function qualifiedName(
  context: { contextNode: unknown },
  ...args: Array<XPathEvaluationResult>
): string {
  const [set] = args;
  const node =
    set == null ? context.contextNode : isNodeSet(set) ? set.first() : null;
  if (!(node instanceof SNNode)) return "";
  if (node instanceof SNElement)
    return slots(node).namespaceURI === HTML_NAMESPACE
      ? node.tagName.toLowerCase()
      : node.tagName;
  const name: unknown =
    Reflect.get(node, "name") ?? Reflect.get(node, "target");
  return typeof name === "string" ? name : "";
}

function compile(
  source: string,
  method: string,
  owner: string,
): ReturnType<typeof parse> {
  try {
    return parse(source);
  } catch {
    throw new DOMException(
      `Failed to execute '${method}' on '${owner}': The string '${source}' is not a valid XPath expression.`,
      "SyntaxError",
    );
  }
}

function run(
  source: string,
  resolver: Resolver | null,
  context: unknown,
  requested: unknown,
  owner: string,
): XPathResult {
  const method = "evaluate";
  if (!(context instanceof SNNode) && !(context instanceof SNDocument))
    throw new TypeError(
      `Failed to execute '${method}' on '${owner}': parameter 2 is not of type 'Node'.`,
    );
  const evaluator = compile(source, method, owner);
  const lookups = { isUnresolved: false };
  let value: XPathEvaluationResult;
  try {
    value = evaluator.evaluate({
      node: context as never,
      isHtml: true,
      functions: { name: qualifiedName },
      namespaces: (prefix: string) => {
        const found = lookup(resolver, prefix);
        if (found == null) lookups.isUnresolved = true;
        return found;
      },
    });
  } catch (error) {
    if (!lookups.isUnresolved) throw error;
    throw new DOMException(
      `Failed to execute '${method}' on '${owner}': The string '${source}' contains unresolvable namespaces.`,
      "NamespaceError",
    );
  }
  const type = Number(requested ?? 0) >>> 0;
  const isSet = isNodeSet(value);
  const automatic = isSet ? 4 : scalarType(value);
  const resolved = type === 0 || type > 9 ? automatic : type;
  if (!isSet && resolved >= 4)
    throw new TypeError(
      `Failed to execute '${method}' on '${owner}': The result is not a node set, and therefore cannot be converted to the desired type.`,
    );
  const result = new XPathResult(TOKEN);
  outcomes.set(result, {
    type: resolved,
    value:
      resolved === 1
        ? value.numberValue()
        : resolved === 2
          ? value.stringValue()
          : value.booleanValue(),
    nodes: isNodeSet(value) ? nodesOf(value) : [],
    index: 0,
    version: tree.version,
  });
  return result;
}

function nodesOf(value: XPathNodeSet): Array<SNNode> {
  const nodes: Array<SNNode> = [];
  for (const node of value.toArray() as Array<unknown>)
    if (node instanceof SNNode) nodes.push(node);
  return nodes;
}

function scalarType(value: XPathEvaluationResult): number {
  const name = (value as { constructor: { name: string } }).constructor.name;
  if (name === "XNumber") return 1;
  if (name === "XBoolean") return 3;
  return 2;
}

class XPathExpression {
  constructor(token?: symbol) {
    if (token !== TOKEN)
      throw new TypeError(
        "Failed to construct 'XPathExpression': Illegal constructor",
      );
  }

  evaluate(
    ...args: [contextNode: unknown, type?: number, result?: unknown]
  ): XPathResult {
    required(args.length, 1, "evaluate", "XPathExpression");
    const state = expressions.get(this);
    if (state == null) throw new TypeError("Illegal invocation");
    return run(
      state.source,
      state.resolver,
      args[0],
      args[1],
      "XPathExpression",
    );
  }
}

function resolverOf(value: unknown): Resolver | null {
  if (typeof value === "function") return value as (prefix: string) => unknown;
  if (value != null && typeof value === "object") {
    const lookupNamespaceURI: unknown = Reflect.get(
      value,
      "lookupNamespaceURI",
    );
    if (typeof lookupNamespaceURI === "function")
      return {
        lookupNamespaceURI: (prefix: string): unknown =>
          Reflect.apply(lookupNamespaceURI, value, [prefix]),
      };
  }
  return null;
}

function expression(
  source: string,
  resolver: unknown,
  owner: string,
): XPathExpression {
  compile(source, "createExpression", owner);
  const created = new XPathExpression(TOKEN);
  expressions.set(created, { source, resolver: resolverOf(resolver) });
  return created;
}

const evaluatorMembers = {
  createExpression(
    this: object,
    ...args: [expression: string, resolver?: unknown]
  ): XPathExpression {
    const owner = this instanceof SNDocument ? "Document" : "XPathEvaluator";
    required(args.length, 1, "createExpression", owner);
    return expression(args[0], args[1], owner);
  },
  createNSResolver(this: object, ...args: [node: unknown]): unknown {
    required(
      args.length,
      1,
      "createNSResolver",
      this instanceof SNDocument ? "Document" : "XPathEvaluator",
    );
    return args[0];
  },
  evaluate(
    this: object,
    ...args: [
      expression: string,
      contextNode: unknown,
      resolver?: unknown,
      type?: number,
      result?: unknown,
    ]
  ): XPathResult {
    const owner = this instanceof SNDocument ? "Document" : "XPathEvaluator";
    required(args.length, 2, "evaluate", owner);
    return run(args[0], resolverOf(args[2]), args[1], args[3], owner);
  },
};

class XPathEvaluator {}

function defineMembers(target: object, lengths: Record<string, number>): void {
  for (const [name, value] of Object.entries(evaluatorMembers)) {
    Object.defineProperty(value, "length", { value: lengths[name] ?? 0 });
    Object.defineProperty(target, name, {
      configurable: true,
      enumerable: true,
      writable: true,
      value,
    });
  }
}

type NameContext = { isHtml?: boolean };

function htmlNameTests(): void {
  const fallback: unknown = Reflect.get(library, "default");
  const tests: unknown =
    Reflect.get(library, "NodeTest") ??
    (fallback != null && typeof fallback === "object"
      ? Reflect.get(fallback, "NodeTest")
      : null);
  if (typeof tests !== "function") return;
  const isNamespaceMatching = Reflect.get(tests, "nameSpaceMatches") as (
    prefix: string | null,
    context: NameContext,
    node: unknown,
  ) => boolean;
  Reflect.set(
    tests,
    "nameSpaceMatches",
    (prefix: string | null, context: NameContext, node: unknown): boolean => {
      if (prefix != null && prefix !== "")
        return isNamespaceMatching(prefix, context, node);
      const namespace: unknown =
        node instanceof SNNode ? Reflect.get(node, "namespaceURI") : null;
      return (
        namespace == null ||
        namespace === "" ||
        (context.isHtml === true &&
          node instanceof SNElement &&
          namespace === HTML_NAMESPACE)
      );
    },
  );
  Reflect.set(
    tests,
    "localNameMatches",
    (name: string, context: NameContext, node: unknown): boolean => {
      const local = String(
        Reflect.get(node as object, "localName") ??
          Reflect.get(node as object, "nodeName"),
      );
      return (
        (context.isHtml === true &&
        node instanceof SNElement &&
        slots(node).namespaceURI === HTML_NAMESPACE
          ? name.toLowerCase()
          : name) === local
      );
    },
  );
}

function install(): void {
  htmlNameTests();
  defineMembers(XPathEvaluator.prototype, {
    createExpression: 1,
    createNSResolver: 1,
    evaluate: 2,
  });
  for (const [name, value] of Object.entries(TYPES))
    Object.defineProperty(XPathResult.prototype, name, {
      enumerable: true,
      value,
    });
  for (const type of [XPathResult, XPathExpression, XPathEvaluator]) {
    for (const name of Object.getOwnPropertyNames(type.prototype))
      if (name !== "constructor")
        Object.defineProperty(type.prototype, name, { enumerable: true });
    Object.defineProperty(type.prototype, Symbol.toStringTag, {
      configurable: true,
      value: type.name,
    });
  }
  Object.defineProperty(
    Reflect.get(XPathExpression.prototype, "evaluate"),
    "length",
    { value: 1 },
  );
  const constructor = Object.getOwnPropertyDescriptor(
    XPathExpression.prototype,
    "constructor",
  );
  if (constructor != null) {
    Reflect.deleteProperty(XPathExpression.prototype, "constructor");
    Object.defineProperty(
      XPathExpression.prototype,
      "constructor",
      constructor,
    );
  }
  Object.defineProperty(
    Reflect.get(XPathResult.prototype, "snapshotItem"),
    "length",
    { value: 1 },
  );
}

install();

export const members = new Map(Object.entries(evaluatorMembers));

export { XPathEvaluator, XPathExpression, XPathResult };
