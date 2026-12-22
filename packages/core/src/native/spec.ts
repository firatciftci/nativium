import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseSync, transform } from "rolldown/utils";

export type BufferView =
  | "ArrayBuffer"
  | "Uint8Array"
  | "Int8Array"
  | "Uint8ClampedArray"
  | "Uint16Array"
  | "Int16Array"
  | "Uint32Array"
  | "Int32Array"
  | "Float32Array"
  | "Float64Array"
  | "BigInt64Array"
  | "BigUint64Array"
  | "DataView";

export type SpecType =
  | { kind: "number" }
  | { kind: "int" }
  | { kind: "bigint" }
  | { kind: "boolean" }
  | { kind: "string" }
  | { kind: "void" }
  | { kind: "unknown" }
  | { kind: "date" }
  | { kind: "url" }
  | { kind: "blob" }
  | { kind: "file" }
  | { kind: "element" }
  | { kind: "node" }
  | { kind: "buffer"; view: BufferView }
  | { kind: "enum"; name: string }
  | { kind: "record"; name: string }
  | { kind: "union"; name: string }
  | { kind: "object"; name: string }
  | { kind: "array"; item: SpecType }
  | { kind: "map"; value: SpecType }
  | { kind: "optional"; inner: SpecType; isNull: boolean }
  | { kind: "signal" }
  | { kind: "callback"; params: Array<Param>; returns: SpecType }
  | { kind: "stream"; item: SpecType; latest: boolean };

export type Param = { name: string; type: SpecType; optional: boolean };

export type Field = { name: string; type: SpecType; doc: string };

export type EnumSpec = { name: string; values: Array<string>; doc: string };

export type RecordSpec = { name: string; fields: Array<Field>; doc: string };

export type UnionSpec = {
  name: string;
  tag: string;
  variants: Array<{ value: string; record: string }>;
  doc: string;
};

export type FunctionMember = {
  kind: "function";
  name: string;
  params: Array<Param>;
  returns: SpecType;
  isAsync: boolean;
  requires: Array<string>;
  doc: string;
};

export type PropertyMember = {
  kind: "property";
  name: string;
  type: SpecType;
  isReadonly: boolean;
  isObserved: boolean;
  doc: string;
};

export type EventMember = {
  kind: "event";
  name: string;
  detail: SpecType;
  result: SpecType;
  doc: string;
};

export type Member = FunctionMember | PropertyMember | EventMember;

export type ClassSpec = {
  name: string;
  constructor: Array<Param>;
  members: Array<Member>;
  doc: string;
  isView?: boolean;
};

export type ViewProp = {
  name: string;
  type: SpecType;
  bindable: string | null;
};

export type ViewInfo = {
  instance: string;
  props: Array<ViewProp>;
  events: Array<EventMember>;
  methods: Array<FunctionMember>;
};

export type ExternalClass = {
  name: string;
  module: string;
  hash: string;
  source: string;
};

export type Implementation = {
  kind: "module" | "uikit" | "swiftui" | "view" | "compose";
  type: string;
};

export type Spec = {
  name: string;
  type: string;
  package: string;
  ios: Implementation | null;
  android: Implementation | null;
  kind: "module" | "view";
  interface: string;
  doc: string;
  members: Array<Member>;
  view: ViewInfo | null;
  enums: Array<EnumSpec>;
  records: Array<RecordSpec>;
  unions: Array<UnionSpec>;
  classes: Array<ClassSpec>;
  externals: Array<ExternalClass>;
  permissions: Array<{ name: string; purpose: string }>;
  workers: boolean;
  hash: string;
};

export type Slot =
  | { kind: "function"; member: FunctionMember }
  | { kind: "get"; member: PropertyMember }
  | { kind: "set"; member: PropertyMember }
  | { kind: "observe"; member: PropertyMember }
  | { kind: "event"; member: EventMember }
  | { kind: "construct"; owner: ClassSpec };

export type OwnedSlot = { slot: Slot; owner: ClassSpec | null };

type Node = {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
};

const MAX_CHOICES = 256;

const BUFFERS = new Set<string>([
  "ArrayBuffer",
  "Uint8Array",
  "Int8Array",
  "Uint8ClampedArray",
  "Uint16Array",
  "Int16Array",
  "Uint32Array",
  "Int32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "DataView",
]);

export class SpecError extends Error {
  constructor(file: string, code: string, at: number, message: string) {
    const before = code.slice(0, at).split("\n");
    super(
      `${file}:${before.length}:${(before.at(-1)?.length ?? 0) + 1}: ${message}`,
    );
    this.name = "SpecError";
  }
}

export function pascal(text: string): string {
  return text
    .split(/[^a-z0-9]+/i)
    .filter((part) => part !== "")
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join("");
}

export function camel(text: string): string {
  const name = pascal(text);
  const first = name[0]?.toLowerCase() ?? "";
  return /^\d/.test(name) ? `_${name}` : first + name.slice(1);
}

const CORE = "@nativium/core";
const UNNAMED = "app";

export type SpecPackage = { name: string; version: string; directory: string };

export function packageOf(file: string): SpecPackage {
  const start = path.dirname(path.resolve(file));
  let directory = start;
  for (;;) {
    const manifest = path.join(directory, "package.json");
    if (existsSync(manifest)) {
      const { name, version = "" } = JSON.parse(
        readFileSync(manifest, "utf8"),
      ) as { name?: string; version?: string };
      if (name != null && name !== "") return { name, version, directory };
    }
    const parent = path.dirname(directory);
    if (parent === directory)
      return { name: UNNAMED, version: "", directory: start };
    directory = parent;
  }
}

export function versionProblem(
  first: SpecPackage,
  second: SpecPackage,
): string {
  return `the app has two versions of ${first.name}, ${first.version} (${first.directory}) and ${second.version} (${second.directory}), and its native code can be in the app only once; ask for one version, with pnpm's overrides if another package brings the second`;
}

export function moduleId(owner: string, name: string): string {
  return owner === CORE ? name : `${owner}/${name}`;
}

export type Reference = { code: string; subject: string; rule: string };

export function named(
  { name, package: owner }: Spec,
  { type }: Implementation,
  platform: string,
): string {
  const local = owner === CORE ? name : name.slice(owner.length + 1);
  return `names ${type} as the ${platform} implementation of ${local}`;
}

export function declared(owner: ClassSpec, platform: string): string {
  return `declares the class ${owner.name}, whose ${platform} implementation has the same name`;
}

function node(value: unknown): Node | null {
  return typeof value === "object" && value != null && "type" in value
    ? (value as Node)
    : null;
}

function nodes(value: unknown): Array<Node> {
  return Array.isArray(value)
    ? value.map((each) => node(each)).filter((each) => each != null)
    : [];
}

function identifier(value: unknown): string | null {
  const found = node(value);
  if (found?.type === "Identifier") return String(found.name);
  if (found?.type === "Literal" && typeof found.value === "string")
    return found.value;
  return null;
}

class Parser {
  private readonly pending = new Set<string>();
  private readonly load: SpecLoader;
  private readonly stack: Array<string>;
  readonly file: string;
  readonly code: string;
  readonly declarations = new Map<string, Node>();
  readonly classDeclarations = new Map<string, Node>();
  readonly comments: Array<{ value: string; start: number; end: number }>;
  readonly enums = new Map<string, EnumSpec>();
  readonly records = new Map<string, RecordSpec>();
  readonly unions = new Map<string, UnionSpec>();
  readonly classes = new Map<string, ClassSpec>();
  readonly imports = new Map<string, { source: string; at: Node }>();
  readonly externals = new Map<string, ExternalClass>();

  constructor(
    file: string,
    code: string,
    comments: Array<{ value: string; start: number; end: number }>,
    load: SpecLoader,
    stack: Array<string>,
  ) {
    this.file = file;
    this.code = code;
    this.comments = comments;
    this.load = load;
    this.stack = stack;
  }

  private typeArguments(value: Node): Array<Node> {
    return nodes(node(value.typeArguments)?.params);
  }

  private reference(value: Node, owner: string): SpecType {
    const name = identifier(value.typeName);
    if (name == null) this.fail(value, `${owner} has an unsupported type name`);
    const args = this.typeArguments(value);
    const first = args[0];
    const arg = (index: number): SpecType => {
      const found = args[index];
      if (found == null) this.fail(value, `${name} needs a type argument`);
      return this.type(found, owner);
    };
    switch (name) {
      case "Int": {
        return { kind: "int" };
      }
      case "Array":
      case "ReadonlyArray": {
        return { kind: "array", item: arg(0) };
      }
      case "Record": {
        if (first?.type !== "TSStringKeyword")
          this.fail(value, `${owner} must be a Record with string keys`);
        return { kind: "map", value: arg(1) };
      }
      case "Date": {
        return { kind: "date" };
      }
      case "URL": {
        return { kind: "url" };
      }
      case "Blob": {
        return { kind: "blob" };
      }
      case "File": {
        return { kind: "file" };
      }
      case "AbortSignal": {
        return { kind: "signal" };
      }
      case "HTMLElement": {
        return { kind: "element" };
      }
      case "Element": {
        return { kind: "node" };
      }
      case "Transfer": {
        return arg(0);
      }
      case "ReadableStream": {
        const item = first;
        if (item == null) this.fail(value, "ReadableStream needs a type");
        if (
          item.type === "TSTypeReference" &&
          identifier(item.typeName) === "Latest"
        ) {
          const latest = this.typeArguments(item)[0];
          if (latest == null) this.fail(item, "Latest needs a type");
          return {
            kind: "stream",
            item: this.type(latest, owner),
            latest: true,
          };
        }
        return { kind: "stream", item: arg(0), latest: false };
      }
      default:
    }
    if (BUFFERS.has(name)) return { kind: "buffer", view: name as BufferView };
    if (args.length > 0)
      this.fail(
        value,
        `${owner} uses ${name} with type arguments, but specs don't support generic types`,
      );
    return this.named(name, value);
  }

  private union(value: Node, owner: string, alias?: string): SpecType {
    const types = nodes(value.types);
    const present = types.filter(
      (each) =>
        each.type !== "TSNullKeyword" && each.type !== "TSUndefinedKeyword",
    );
    if (present.length === 0) this.fail(value, `${owner} is always null`);
    if (present.length < types.length) {
      const inner =
        present.length === 1 && present[0] != null
          ? this.type(present[0], owner)
          : this.union({ ...value, types: present }, owner, alias);
      return {
        kind: "optional",
        inner,
        isNull: types.some((each) => each.type === "TSNullKeyword"),
      };
    }
    if (present.length > MAX_CHOICES)
      this.fail(value, `${owner} has more than ${MAX_CHOICES} choices`);
    if (
      present.every(
        (each) =>
          each.type === "TSLiteralType" &&
          typeof node(each.literal)?.value === "string",
      )
    ) {
      const name = alias ?? pascal(owner);
      if (!this.enums.has(name))
        this.enums.set(name, {
          name,
          values: present.map((each) => String(node(each.literal)?.value)),
          doc:
            alias == null
              ? ""
              : this.doc(this.declarations.get(alias) ?? value).text,
        });
      return { kind: "enum", name };
    }
    if (present.every((each) => each.type === "TSBooleanKeyword"))
      return { kind: "boolean" };
    const objects = present.map((each) => this.objectOf(each));
    if (objects.every((each) => each != null))
      return this.tagged(value, objects, alias ?? pascal(owner), owner);
    this.fail(
      value,
      `${owner} is a union that specs don't support; use string literals, T | null, or objects tagged by one literal field`,
    );
  }

  private objectOf(value: Node): Node | null {
    if (value.type === "TSTypeLiteral") return value;
    if (value.type !== "TSTypeReference") return null;
    const name = identifier(value.typeName);
    const declaration = name == null ? null : this.declarations.get(name);
    if (declaration?.type === "TSInterfaceDeclaration") return declaration;
    const body = node(declaration?.typeAnnotation);
    return body?.type === "TSTypeLiteral" ? (declaration ?? null) : null;
  }

  private membersOf(declaration: Node): Array<Node> {
    if (declaration.type === "TSInterfaceDeclaration")
      return nodes(node(declaration.body)?.body);
    if (declaration.type === "TSTypeLiteral") return nodes(declaration.members);
    return nodes(node(declaration.typeAnnotation)?.members);
  }

  private tagged(
    at: Node,
    objects: Array<Node>,
    name: string,
    owner: string,
  ): SpecType {
    if (this.unions.has(name)) return { kind: "union", name };
    const literal = (member: Node): string | null => {
      const type = node(node(member.typeAnnotation)?.typeAnnotation);
      const value = node(type?.literal)?.value;
      return typeof value === "string" && type?.type === "TSLiteralType"
        ? value
        : null;
    };
    const first = objects[0];
    const tag = first
      ? this.membersOf(first)
          .map((member) => identifier(member.key))
          .find(
            (key) =>
              key != null &&
              objects.every((each) =>
                this.membersOf(each).some(
                  (member) =>
                    identifier(member.key) === key && literal(member) != null,
                ),
              ),
          )
      : undefined;
    if (tag == null)
      this.fail(
        at,
        `${owner} is a union of objects without a shared literal field to tell them apart`,
      );
    const variants: Array<{ value: string; record: string }> = [];
    for (const object of objects) {
      const members = this.membersOf(object);
      const tagMember = members.find(
        (member) => identifier(member.key) === tag,
      );
      const value = tagMember == null ? null : literal(tagMember);
      if (value == null)
        this.fail(object, `${owner} has a variant without ${tag}`);
      const record = `${name}${pascal(value)}`;
      const rest = members.filter((member) => member !== tagMember);
      this.record(record, {
        type: "TSTypeLiteral",
        start: object.start,
        end: object.end,
        members: rest,
      });
      variants.push({ value, record });
    }
    this.unions.set(name, { name, tag, variants, doc: "" });
    return { kind: "union", name };
  }

  external(name: string, at: Node): SpecType {
    if (this.externals.has(name)) return { kind: "object", name };
    const { source } = this.imports.get(name) ?? { source: "" };
    const target = path.resolve(
      path.dirname(this.file),
      source.endsWith(".ts") ? source : `${source}.ts`,
    );
    const owner = packageOf(target).name;
    if (owner !== packageOf(this.file).name)
      this.fail(
        at,
        `${name} belongs to ${owner}, and packages can't share a native class; declare the class in this package, or pass an id or a record instead`,
      );
    if (this.stack.includes(target))
      this.fail(
        at,
        `${source} imports this spec back, so the two specs form a cycle`,
      );
    const other = parseSpec(target, this.load(target), this.load, [
      ...this.stack,
      this.file,
    ]);
    if (!other?.classes.some((each) => each.name === name))
      this.fail(
        at,
        `${source} declares no native class ${name}; only classes can come from another spec`,
      );
    this.externals.set(name, {
      name,
      module: other.name,
      hash: other.hash,
      source,
    });
    return { kind: "object", name };
  }

  fail(at: Node | number, message: string): never {
    throw new SpecError(
      this.file,
      this.code,
      typeof at === "number" ? at : at.start,
      message,
    );
  }

  doc(at: Node): { text: string; tags: Array<[string, string]> } {
    let found: string | null = null;
    for (const comment of this.comments) {
      if (comment.end > at.start) break;
      const between = this.code.slice(comment.end, at.start);
      if (/^[\s;,]*(?:export\s+(?:default\s+)?)?(?:declare\s+)?$/.test(between))
        found = comment.value.startsWith("*") ? comment.value : null;
    }
    if (found == null) return { text: "", tags: [] };
    const lines = found
      .slice(1)
      .split("\n")
      .map((line) => line.replace(/^\s*\*?\s?/, "").trimEnd());
    const text: Array<string> = [];
    const tags: Array<[string, string]> = [];
    for (const line of lines) {
      const trimmed = line.trim();
      const tag = /^@(\w+)/.exec(trimmed);
      if (tag == null) text.push(line);
      else tags.push([tag[1] ?? "", trimmed.slice(tag[0].length).trim()]);
    }
    return { text: text.join("\n").trim(), tags };
  }

  typeOf(annotation: unknown, owner: string, at: Node): SpecType {
    const wrapper = node(annotation);
    const inner = node(wrapper?.typeAnnotation) ?? wrapper;
    if (inner == null) this.fail(at, `${owner} needs a type`);
    return this.type(inner, owner);
  }

  type(value: Node, owner: string): SpecType {
    switch (value.type) {
      case "TSNumberKeyword": {
        return { kind: "number" };
      }
      case "TSBigIntKeyword": {
        return { kind: "bigint" };
      }
      case "TSBooleanKeyword": {
        return { kind: "boolean" };
      }
      case "TSStringKeyword": {
        return { kind: "string" };
      }
      case "TSVoidKeyword":
      case "TSUndefinedKeyword": {
        return { kind: "void" };
      }
      case "TSUnknownKeyword": {
        return { kind: "unknown" };
      }
      case "TSArrayType": {
        return {
          kind: "array",
          item: this.type(node(value.elementType) ?? value, owner),
        };
      }
      case "TSParenthesizedType": {
        return this.type(node(value.typeAnnotation) ?? value, owner);
      }
      case "TSUnionType": {
        return this.union(value, owner);
      }
      case "TSTypeLiteral": {
        return { kind: "record", name: this.record(owner, value) };
      }
      case "TSFunctionType": {
        return {
          kind: "callback",
          params: this.params(value.params, owner, value),
          returns: this.typeOf(value.returnType, `${owner}'s result`, value),
        };
      }
      case "TSTypeReference": {
        return this.reference(value, owner);
      }
      case "TSAnyKeyword": {
        return this.fail(value, `${owner} is typed any; use unknown`);
      }
      case "TSTupleType": {
        return this.fail(
          value,
          `${owner} is a tuple, which specs don't support; use an interface with named fields`,
        );
      }
      case "TSIntersectionType": {
        return this.fail(
          value,
          `${owner} is an intersection, which specs don't support; declare one interface with every field`,
        );
      }
      default: {
        return this.fail(value, `${owner} has a type that specs don't support`);
      }
    }
  }

  named(name: string, at: Node): SpecType {
    if (this.enums.has(name)) return { kind: "enum", name };
    if (this.records.has(name)) return { kind: "record", name };
    if (this.unions.has(name)) return { kind: "union", name };
    if (this.classes.has(name) || this.classDeclarations.has(name))
      return { kind: "object", name };
    if (this.pending.has(name)) return { kind: "record", name };
    if (this.imports.has(name)) return this.external(name, at);
    const declaration = this.declarations.get(name);
    if (declaration == null)
      this.fail(
        at,
        `${name} isn't declared in this spec; declare every type the spec uses in the same file`,
      );
    if (declaration.type === "TSInterfaceDeclaration") {
      if (nodes(declaration.extends).length > 0)
        this.fail(declaration, `${name} extends another interface`);
      return { kind: "record", name: this.record(name, declaration) };
    }
    const body = node(declaration.typeAnnotation);
    if (body == null) this.fail(declaration, `${name} has no type`);
    if (body.type === "TSTypeLiteral")
      return { kind: "record", name: this.record(name, declaration) };
    if (body.type === "TSUnionType") {
      const resolved = this.union(body, name, name);
      return resolved;
    }
    return this.type(body, name);
  }

  record(name: string, declaration: Node): string {
    if (this.records.has(name)) return name;
    this.pending.add(name);
    const body =
      declaration.type === "TSInterfaceDeclaration"
        ? nodes(node(declaration.body)?.body)
        : nodes(
            declaration.type === "TSTypeLiteral"
              ? declaration.members
              : node(declaration.typeAnnotation)?.members,
          );
    const fields: Array<Field> = [];
    for (const member of body) {
      if (member.type !== "TSPropertySignature")
        this.fail(member, `${name} may only have fields`);
      const key = identifier(member.key);
      if (key == null) this.fail(member, `${name} has a computed field`);
      const type = this.typeOf(member.typeAnnotation, `${name}.${key}`, member);
      fields.push({
        name: key,
        type:
          member.optional === true
            ? { kind: "optional", inner: type, isNull: false }
            : type,
        doc: this.doc(member).text,
      });
    }
    this.pending.delete(name);
    this.records.set(name, { name, fields, doc: this.doc(declaration).text });
    return name;
  }

  params(value: unknown, owner: string, at: Node): Array<Param> {
    return nodes(value).map((param) => {
      const name = identifier(param);
      if (name == null)
        this.fail(param, `${owner} has a parameter without a plain name`);
      const parsed = this.typeOf(param.typeAnnotation, `${owner}(${name})`, at);
      const isOptional = param.optional === true;
      const type: SpecType =
        isOptional && parsed.kind !== "optional"
          ? { kind: "optional", inner: parsed, isNull: false }
          : parsed;
      return { name, type, optional: isOptional };
    });
  }

  member(value: Node, owner: string): Member {
    const name = identifier(value.key);
    if (name == null || value.computed === true)
      this.fail(value, `${owner} has a member without a plain name`);
    const { text: doc, tags } = this.doc(value);
    if (value.type === "TSMethodSignature") {
      if (node(value.typeParameters) != null)
        this.fail(
          value,
          `${owner}.${name} is generic, which specs don't support`,
        );
      const returnType = node(node(value.returnType)?.typeAnnotation);
      const isAsync =
        returnType?.type === "TSTypeReference" &&
        identifier(returnType.typeName) === "Promise";
      const resolved =
        returnType == null
          ? ({ kind: "void" } as const)
          : this.type(
              isAsync
                ? (this.typeArguments(returnType)[0] ??
                    this.fail(value, "Promise needs a type"))
                : returnType,
              `${owner}.${name}'s result`,
            );
      return {
        kind: "function",
        name,
        params: this.params(value.params, `${owner}.${name}`, value),
        returns: resolved,
        isAsync,
        requires: tags
          .filter(([tag]) => tag === "requires")
          .map(([, text]) => text),
        doc,
      };
    }
    if (value.type !== "TSPropertySignature")
      this.fail(value, `${owner} has a member that specs don't support`);
    const annotation = node(node(value.typeAnnotation)?.typeAnnotation);
    if (annotation == null) this.fail(value, `${owner}.${name} needs a type`);
    const wrapper =
      annotation.type === "TSTypeReference"
        ? identifier(annotation.typeName)
        : null;
    const args =
      annotation.type === "TSTypeReference"
        ? this.typeArguments(annotation)
        : [];
    if (wrapper === "Event") {
      const detail = args[0];
      if (detail == null)
        this.fail(value, `${owner}.${name} needs a detail type`);
      const detailName = `${pascal(owner)}${pascal(name)}Detail`;
      return {
        kind: "event",
        name,
        detail:
          detail.type === "TSTypeLiteral"
            ? { kind: "record", name: this.record(detailName, detail) }
            : this.type(detail, detailName),
        result:
          args[1] == null
            ? { kind: "void" }
            : this.type(args[1], `${owner}.${name}'s result`),
        doc,
      };
    }
    const isObserved = wrapper === "Observed";
    const inner = isObserved ? args[0] : annotation;
    if (inner == null) this.fail(value, `${owner}.${name} needs a type`);
    if (isObserved && value.readonly !== true)
      this.fail(value, `${owner}.${name} is Observed, so it must be readonly`);
    const type = this.type(inner, `${owner}${pascal(name)}`);
    return {
      kind: "property",
      name,
      type:
        value.optional === true
          ? { kind: "optional", inner: type, isNull: false }
          : type,
      isReadonly: value.readonly === true,
      isObserved,
      doc,
    };
  }

  declaredClass(name: string): ClassSpec {
    const existing = this.classes.get(name);
    if (existing != null) return existing;
    const declaration = this.classDeclarations.get(name);
    if (declaration == null) this.fail(0, `${name} isn't declared`);
    const spec: ClassSpec = {
      name,
      constructor: [],
      members: [],
      doc: this.doc(declaration).text,
    };
    this.classes.set(name, spec);
    const classMembers = nodes(node(declaration.body)?.body);
    for (const member of classMembers) {
      const key = identifier(member.key);
      if (member.type === "MethodDefinition" && member.kind === "constructor") {
        const fn = node(member.value);
        spec.constructor = this.params(
          fn?.params,
          `${name}'s constructor`,
          member,
        );
        continue;
      }
      if (
        member.type === "MethodDefinition" ||
        member.type === "TSDeclareMethod"
      ) {
        const fn = node(member.value) ?? member;
        spec.members.push(
          this.member(
            {
              type: "TSMethodSignature",
              start: member.start,
              end: member.end,
              key: member.key,
              params: fn.params,
              returnType: fn.returnType,
              typeParameters: fn.typeParameters,
            },
            name,
          ),
        );
        continue;
      }
      if (member.type === "PropertyDefinition") {
        spec.members.push(
          this.member(
            {
              type: "TSPropertySignature",
              start: member.start,
              end: member.end,
              key: member.key,
              readonly: member.readonly,
              optional: member.optional,
              typeAnnotation: member.typeAnnotation,
            },
            name,
          ),
        );
        continue;
      }
      this.fail(
        member,
        `${name}.${key ?? "?"} isn't supported in a native class`,
      );
    }
    return spec;
  }
}

const MAX_PROPS = 31;

const TYPE_NAME = /^[A-Z_]\w*(?:\.[A-Z_]\w*)*$/i;
const VIEW_KINDS = {
  ios: { uikit: "a UIView", swiftui: "a SwiftUI view" },
  android: { view: "an Android View", compose: "a Compose object" },
} as const;

function implementationOf(
  parser: Parser,
  { kind, options }: Definition,
  platform: "ios" | "android",
): Implementation | null {
  const property = nodes(options?.properties).find(
    (each) => identifier(each.key) === platform,
  );
  if (property == null) return null;
  const named = (
    value: Node | null,
    kind: Implementation["kind"],
  ): Implementation => {
    if (value?.type !== "Literal" || typeof value.value !== "string")
      return parser.fail(
        property,
        `${platform} must name the implementation in a string literal`,
      );
    if (!TYPE_NAME.test(value.value))
      return parser.fail(
        value,
        `${JSON.stringify(value.value)} can't name a ${platform === "ios" ? "Swift" : "Kotlin"} type; write the type's name alone${platform === "android" ? ", without the namespace" : ""}`,
      );
    return { kind, type: value.value };
  };
  const value = node(property.value);
  if (kind === "module") {
    if (value?.type === "ObjectExpression")
      parser.fail(
        property,
        `a module's ${platform} is the name of its class, such as ${platform}: "CameraModule"`,
      );
    return named(value, "module");
  }
  const kinds = Object.entries(VIEW_KINDS[platform]);
  const entries = nodes(value?.properties);
  const [entry] = entries;
  const chosen = entry == null ? null : identifier(entry.key);
  const found = kinds.find(([key]) => key === chosen);
  if (entry == null || found == null || entries.length !== 1)
    return parser.fail(
      property,
      `a view's ${platform} says what kind of view it names: ${kinds.map(([key, what]) => `{ ${key}: "Name" } for ${what}`).join(", or ")}`,
    );
  return named(node(entry.value), found[0] as Implementation["kind"]);
}

function recordType(type: string): SpecType {
  return { kind: "record", name: type };
}
const RESERVED = new Set([
  "update",
  "close",
  "resize",
  "invalidateSize",
  "mounted",
  "measured",
]);

function viewOf(
  parser: Parser,
  declaration: Node,
  name: string,
  props: Array<ViewProp>,
  members: Array<Member>,
): { info: ViewInfo; owner: ClassSpec; records: Array<RecordSpec> } {
  if (props.length > MAX_PROPS)
    parser.fail(declaration, `${name} has more than ${MAX_PROPS} props`);
  const events = members.filter((member) => member.kind === "event");
  const methods = members.filter((member) => member.kind === "function");
  for (const prop of props)
    if (
      prop.bindable != null &&
      events.every((event) => event.name !== prop.bindable)
    )
      parser.fail(
        declaration,
        `${name}'s ${prop.name} binds through the ${prop.bindable} event, which ${name} doesn't declare`,
      );
  for (const member of [...events, ...methods])
    if (RESERVED.has(member.name))
      parser.fail(declaration, `${name} can't name a member ${member.name}`);
  const type = pascal(name);
  const records: Array<RecordSpec> = [
    {
      name: `${type}Props`,
      fields: props.map((prop) => ({
        name: prop.name,
        type: prop.type,
        doc: "",
      })),
      doc: "",
    },
    {
      name: `${type}Size`,
      fields: [
        { name: "width", type: { kind: "number" }, doc: "" },
        { name: "height", type: { kind: "number" }, doc: "" },
      ],
      doc: "",
    },
  ];
  const owner: ClassSpec = {
    name: `${type}Instance`,
    constructor: [
      { name: "node", type: { kind: "int" }, optional: false },
      { name: "props", type: recordType(`${type}Props`), optional: false },
    ],
    members: [
      {
        kind: "function",
        name: "update",
        params: [
          { name: "changed", type: { kind: "int" }, optional: false },
          { name: "props", type: recordType(`${type}Props`), optional: false },
        ],
        returns: { kind: "void" },
        isAsync: false,
        requires: [],
        doc: "",
      },
      {
        kind: "function",
        name: "close",
        params: [],
        returns: { kind: "void" },
        isAsync: false,
        requires: [],
        doc: "",
      },
      ...methods,
      ...events,
      {
        kind: "event",
        name: "resize",
        detail: recordType(`${type}Size`),
        result: { kind: "void" },
        doc: "",
      },
    ],
    doc: "",
    isView: true,
  };
  return {
    info: { instance: owner.name, props, events, methods },
    owner,
    records,
  };
}

type Definition = {
  web: Node | null;
  call: Node;
  kind: "module" | "view";
  name: string;
  interface: string;
  options: Node | null;
};

function definitionOf(parser: Parser, program: Node): Definition | null {
  let found: Definition | null = null;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const each of value) visit(each);
      return;
    }
    const current = node(value);
    if (current == null) return;
    if (current.type === "CallExpression") {
      const callee = identifier(current.callee);
      if (callee === "defineModule" || callee === "defineView") {
        const kind = callee === "defineModule" ? "module" : "view";
        const typeArg = nodes(node(current.typeArguments)?.params)[0];
        const name = node(nodes(current.arguments)[0]);
        if (typeArg?.type !== "TSTypeReference")
          parser.fail(
            current,
            `${callee} needs the spec interface as its type argument`,
          );
        if (name?.type !== "Literal" || typeof name.value !== "string")
          parser.fail(current, `${callee} needs a string literal name`);
        if (found != null)
          parser.fail(current, "a spec file defines one module or view");
        const options = node(nodes(current.arguments)[1]);
        found = {
          web:
            node(
              nodes(options?.properties).find(
                (property) => identifier(property.key) === "web",
              )?.value,
            ) ?? null,
          call: current,
          kind,
          name: name.value,
          interface: identifier(typeArg.typeName) ?? "",
          options: node(nodes(current.arguments)[1]),
        };
      }
    }
    for (const [key, child] of Object.entries(current))
      if (key !== "type" && typeof child === "object") visit(child);
  };
  visit(program.body);
  return found;
}

function optionsOf(
  parser: Parser,
  options: Node | null,
): { permissions: Array<{ name: string; purpose: string }>; workers: boolean } {
  const permissions: Array<{ name: string; purpose: string }> = [];
  let isWorkers = false;
  const properties = nodes(options?.properties);
  for (const property of properties) {
    const key = identifier(property.key);
    const value = node(property.value);
    if (key === "workers") isWorkers = value?.value === true;
    if (key !== "permissions") continue;
    if (value?.type !== "ObjectExpression")
      parser.fail(property, "permissions must be an object literal");
    for (const entry of nodes(value.properties)) {
      const name = identifier(entry.key);
      const purpose = node(entry.value);
      if (name == null || purpose?.type !== "Literal")
        parser.fail(entry, "each permission maps a name to a purpose string");
      permissions.push({ name, purpose: String(purpose.value) });
    }
  }
  return { permissions, workers: isWorkers };
}

export function slotsOf(members: Array<Member>): Array<Slot> {
  const slots: Array<Slot> = [];
  for (const member of members) {
    if (member.kind === "function") slots.push({ kind: "function", member });
    else if (member.kind === "event") slots.push({ kind: "event", member });
    else {
      slots.push({ kind: "get", member });
      if (member.isObserved) slots.push({ kind: "observe", member });
      else if (!member.isReadonly) slots.push({ kind: "set", member });
    }
  }
  return slots;
}

export function allSlots(spec: Spec): Array<OwnedSlot> {
  const out: Array<OwnedSlot> = slotsOf(spec.members).map((slot) => ({
    slot,
    owner: null,
  }));
  for (const owner of spec.classes) {
    out.push({ slot: { kind: "construct", owner }, owner });
    for (const slot of slotsOf(owner.members)) out.push({ slot, owner });
  }
  return out;
}

type Range = { start: number; end: number };

export type ParsedSpec = Spec & {
  file: string;
  call: Range & { name: Range; web: Range | null };
  declared: Array<Range>;
};

export type SpecLoader = (file: string) => string;

function readSpec(file: string): string {
  return readFileSync(file, "utf8");
}

export function parseSpec(
  file: string,
  code: string,
  load: SpecLoader = readSpec,
  stack: Array<string> = [],
): ParsedSpec | null {
  const result = parseSync(file, code, { lang: "ts" });
  const [error] = result.errors;
  if (error != null) throw new Error(`${file}: ${error.message}`);
  const program = node(result.program);
  if (program == null) return null;
  const parser = new Parser(
    file,
    code,
    result.comments.map(({ value, start, end }) => ({ value, start, end })),
    load,
    stack,
  );
  const declaredClasses: Array<Range> = [];
  for (const statement of nodes(program.body)) {
    if (statement.type === "ImportDeclaration") {
      const source = String(node(statement.source)?.value ?? "");
      if (/\.native(?:\.ts)?$/.test(source))
        for (const specifier of nodes(statement.specifiers)) {
          const local = identifier(specifier.local);
          if (local != null && local === identifier(specifier.imported))
            parser.imports.set(local, { source, at: specifier });
        }
      continue;
    }
    const declaration =
      statement.type === "ExportNamedDeclaration"
        ? node(statement.declaration)
        : statement;
    if (declaration == null) continue;
    const name = identifier(declaration.id);
    if (name == null) continue;
    if (
      declaration.type === "TSInterfaceDeclaration" ||
      declaration.type === "TSTypeAliasDeclaration"
    )
      parser.declarations.set(name, declaration);
    if (declaration.type !== "ClassDeclaration" || declaration.declare !== true)
      continue;
    parser.classDeclarations.set(name, declaration);
    declaredClasses.push({ start: statement.start, end: statement.end });
  }
  const definition = definitionOf(parser, program);
  if (definition == null) return null;
  const declaration = parser.declarations.get(definition.interface);
  if (declaration?.type !== "TSInterfaceDeclaration")
    return parser.fail(
      definition.call,
      `${definition.interface} must be an interface declared in this file`,
    );
  for (const name of parser.classDeclarations.keys())
    parser.declaredClass(name);
  const members: Array<Member> = [];
  const props: Array<ViewProp> = [];
  const owner = definition.name;
  const from = packageOf(file).name;
  const declared = nodes(node(declaration.body)?.body);
  for (const member of declared) {
    if (definition.kind === "view") {
      const key = identifier(member.key);
      const group = nodes(
        node(node(member.typeAnnotation)?.typeAnnotation)?.members,
      );
      if (key === "props") {
        for (const prop of group) {
          const annotation = node(node(prop.typeAnnotation)?.typeAnnotation);
          const isBindable =
            annotation?.type === "TSTypeReference" &&
            identifier(annotation.typeName) === "Bindable";
          const args =
            annotation?.type === "TSTypeReference"
              ? nodes(node(annotation.typeArguments)?.params)
              : [];
          const unwrapped = isBindable ? args[0] : annotation;
          const eventName = node(node(args[1])?.literal)?.value;
          const parsed = parser.member(
            {
              ...prop,
              typeAnnotation: {
                type: "TSTypeAnnotation",
                start: prop.start,
                end: prop.end,
                typeAnnotation: unwrapped,
              },
            },
            owner,
          );
          if (parsed.kind !== "property")
            return parser.fail(prop, "props must be fields");
          props.push({
            name: parsed.name,
            type: parsed.type,
            bindable: isBindable
              ? typeof eventName === "string"
                ? eventName
                : "change"
              : null,
          });
        }
        continue;
      }
      if (key === "events" || key === "methods") {
        for (const each of group) {
          const parsed = parser.member(each, owner);
          if (key === "events" && parsed.kind !== "event")
            parser.fail(each, "events must be typed Event<Detail>");
          if (key === "methods" && parsed.kind !== "function")
            parser.fail(each, "methods must be methods");
          members.push(parsed);
        }
        continue;
      }
      parser.fail(member, `${owner} may only have props, events, and methods`);
    }
    members.push(parser.member(member, owner));
  }
  const { permissions, workers } = optionsOf(parser, definition.options);
  const view =
    definition.kind === "view"
      ? viewOf(parser, declaration, definition.name, props, members)
      : null;
  const spec: Spec = {
    name: moduleId(from, definition.name),
    type: pascal(definition.name),
    package: from,
    ios: implementationOf(parser, definition, "ios"),
    android: implementationOf(parser, definition, "android"),
    kind: definition.kind,
    interface: definition.interface,
    doc: parser.doc(declaration).text,
    members: view == null ? members : [],
    view: view?.info ?? null,
    enums: [...parser.enums.values()],
    records: [...parser.records.values(), ...(view?.records ?? [])],
    unions: [...parser.unions.values()],
    classes: [
      ...parser.classes.values(),
      ...(view == null ? [] : [view.owner]),
    ],
    externals: [...parser.externals.values()],
    permissions,
    workers,
    hash: "",
  };
  const problem =
    placementProblem(spec) ?? permissionProblem(spec) ?? workerProblem(spec);
  if (problem != null) parser.fail(declaration, problem);
  addPermissionMembers(spec);
  spec.hash = hashOf(spec);
  return {
    ...spec,
    file,
    call: {
      start: definition.call.start,
      end: definition.call.end,
      name: nodes(definition.call.arguments)[0] ?? definition.call,
      web: definition.web,
    },
    declared: declaredClasses,
  };
}

const SPECIAL = {
  signal: "an AbortSignal",
  callback: "a function",
  stream: "a ReadableStream",
};

function special(type: SpecType): string | null {
  let current = type;
  for (;;) {
    switch (current.kind) {
      case "signal":
      case "callback":
      case "stream": {
        return SPECIAL[current.kind];
      }
      case "array": {
        current = current.item;
        break;
      }
      case "map": {
        current = current.value;
        break;
      }
      case "optional": {
        current = current.inner;
        break;
      }
      default: {
        return null;
      }
    }
  }
}

function nestedObject(type: SpecType): string | null {
  let current = type;
  for (;;) {
    switch (current.kind) {
      case "object": {
        return current.name;
      }
      case "array":
      case "stream": {
        current = current.item;
        break;
      }
      case "map": {
        current = current.value;
        break;
      }
      case "optional": {
        current = current.inner;
        break;
      }
      default: {
        return null;
      }
    }
  }
}

function placed(owner: string, type: SpecType): string | null {
  const found = special(type);
  return found == null
    ? null
    : `${owner} uses ${found}, which only a method's parameters or result can use`;
}

function functionProblem(owner: string, member: FunctionMember): string | null {
  const { returns, isAsync } = member;
  const isStream = returns.kind === "stream";
  if (isStream && isAsync)
    return `${owner} returns a ReadableStream, so it must not be async; return ReadableStream<T> directly`;
  const result = placed(`${owner}'s result`, isStream ? returns.item : returns);
  if (result != null) return result;
  let signals = 0;
  for (const param of member.params) {
    const type = param.type.kind === "optional" ? param.type.inner : param.type;
    const at = `${owner}(${param.name})`;
    if (type.kind === "signal") {
      signals += 1;
      if (!isAsync && !isStream)
        return `${at} is an AbortSignal, so ${owner} must return a Promise or a ReadableStream`;
      continue;
    }
    if (type.kind === "callback") {
      if (param.type.kind === "optional")
        return `${at} is an optional function; make it required`;
      if (type.params.length > 1)
        return `${at} takes more than one argument; pass one record instead`;
      const inner = [...type.params.map((each) => each.type), type.returns];
      for (const each of inner) {
        const object = nestedObject(each);
        if (object != null)
          return `${at} passes the native object ${object} to a function; pass it to a method instead`;
        const problem = placed(at, each);
        if (problem != null) return problem;
      }
      continue;
    }
    const problem = placed(at, param.type);
    if (problem != null) return problem;
  }
  return signals > 1 ? `${owner} takes more than one AbortSignal` : null;
}

function membersProblem(prefix: string, members: Array<Member>): string | null {
  for (const member of members) {
    const owner = `${prefix}.${member.name}`;
    const problem =
      member.kind === "function"
        ? functionProblem(owner, member)
        : member.kind === "property"
          ? placed(owner, member.type)
          : (placed(owner, member.detail) ??
            placed(`${owner}'s result`, member.result));
    if (problem != null) return problem;
  }
  return null;
}

function permissionProblem(spec: Spec): string | null {
  const declared = new Set(spec.permissions.map((each) => each.name));
  const members = [
    ...spec.members,
    ...spec.classes.flatMap((owner) => owner.members),
  ];
  for (const member of members) {
    if (member.kind !== "function") continue;
    for (const name of member.requires) {
      if (!declared.has(name))
        return `${member.name} requires ${name}, which the spec doesn't declare in permissions`;
      if (!member.isAsync)
        return `${member.name} requires ${name}, so it must return a Promise`;
    }
  }
  if (spec.view != null && declared.size > 0)
    return "a view can't declare permissions; declare them on a module";
  return null;
}

function addPermissionMembers(spec: Spec): void {
  if (spec.permissions.length === 0) return;
  const names = `${spec.interface}Permission`;
  const states = `${spec.interface}PermissionState`;
  spec.enums.push(
    { name: names, values: spec.permissions.map((each) => each.name), doc: "" },
    { name: states, values: ["granted", "denied", "prompt"], doc: "" },
  );
  const member = (name: string, doc: string): FunctionMember => ({
    kind: "function",
    name,
    params: [
      { name: "name", type: { kind: "enum", name: names }, optional: false },
    ],
    returns: { kind: "enum", name: states },
    isAsync: true,
    requires: [],
    doc,
  });
  spec.members.push(
    member(
      "permissionState",
      "The current state of one of the spec's permissions.",
    ),
    member(
      "requestPermission",
      "Asks the user for one of the spec's permissions and returns the new state.",
    ),
  );
}

function placementProblem(spec: Spec): string | null {
  for (const record of spec.records)
    for (const field of record.fields) {
      const problem = placed(`${record.name}.${field.name}`, field.type);
      if (problem != null) return problem;
    }
  for (const owner of spec.classes) {
    for (const param of owner.constructor) {
      const problem = placed(`${owner.name}(${param.name})`, param.type);
      if (problem != null) return problem;
    }
    const problem = membersProblem(owner.name, owner.members);
    if (problem != null) return problem;
  }
  return membersProblem(spec.interface, spec.members);
}

function* typesOf(type: SpecType): Generator<SpecType> {
  yield type;
  switch (type.kind) {
    case "array":
    case "stream": {
      yield* typesOf(type.item);
      break;
    }
    case "map": {
      yield* typesOf(type.value);
      break;
    }
    case "optional": {
      yield* typesOf(type.inner);
      break;
    }
    case "callback": {
      for (const param of type.params) yield* typesOf(param.type);
      yield* typesOf(type.returns);
      break;
    }
    default:
  }
}

function memberTypes(member: Member): Array<SpecType> {
  switch (member.kind) {
    case "function": {
      return [...member.params.map((param) => param.type), member.returns];
    }
    case "property": {
      return [member.type];
    }
    case "event": {
      return [member.detail, member.result];
    }
  }
}

const WORKER_LIMITS: Partial<Record<SpecType["kind"], string>> = {
  object: "a native object",
  callback: "a function",
  stream: "a ReadableStream",
};

function workerProblem(spec: Spec): string | null {
  if (!spec.workers) return null;
  if (spec.view != null)
    return `${spec.name} is a view, and views don't run in workers`;
  const limit = "a spec with workers: true can't";
  const [owner] = spec.classes;
  if (owner != null)
    return `${spec.name} declares the class ${owner.name}, and ${limit} declare classes`;
  if (spec.permissions.length > 0)
    return `${spec.name} declares permissions, and ${limit} declare permissions`;
  const typed = [
    ...spec.members.map((member) => ({
      at: `${spec.interface}.${member.name}`,
      types: memberTypes(member),
    })),
    ...spec.records.flatMap((record) =>
      record.fields.map((field) => ({
        at: `${record.name}.${field.name}`,
        types: [field.type],
      })),
    ),
  ];
  for (const { at, types } of typed)
    for (const type of types)
      for (const each of typesOf(type)) {
        const found = WORKER_LIMITS[each.kind];
        if (found != null) return `${at} uses ${found}, which ${limit} use`;
      }
  return null;
}

function hashOf(spec: Spec): string {
  const { type: _, package: owner, ios, android, ...shape } = spec;
  const normalized = JSON.stringify(shape, (key, value: unknown) =>
    key === "doc" ? undefined : value,
  );
  return createHash("sha256").update(normalized).digest("hex").slice(0, 16);
}

export const SPEC_SOURCES = "native-specs";

export type SpecModule = {
  file: string;
  code: string;
  spec: ParsedSpec;
  isCompiled: boolean;
};

function specSource(file: string): string | null {
  let directory = path.dirname(file);
  while (!existsSync(path.join(directory, "package.json"))) {
    const parent = path.dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
  const source = path.join(
    directory,
    SPEC_SOURCES,
    path.relative(directory, file).replace(/\.js$/, ".ts"),
  );
  return existsSync(source) ? source : null;
}

export function specModule(id: string, code: string): SpecModule | null {
  const file = id.split("?", 1)[0] ?? id;
  const isCompiled = file.endsWith(".native.js");
  const source = isCompiled ? specSource(file) : file;
  if (isCompiled && source == null && code.includes("defineModule"))
    throw new Error(
      `${file} is a compiled native module spec; publish its .native.ts file in the package and point the package's exports at it`,
    );
  if (source?.endsWith(".native.ts") !== true) return null;
  const text = isCompiled ? readFileSync(source, "utf8") : code;
  const spec = parseSpec(source, text);
  return spec == null ? null : { file: source, code: text, spec, isCompiled };
}

export async function specOutput(
  module: SpecModule,
  output: string,
): Promise<string> {
  if (!module.isCompiled) return output;
  const { code } = await transform(module.file, output, {
    lang: "ts",
    typescript: { rewriteImportExtensions: "rewrite" },
  });
  return code;
}
