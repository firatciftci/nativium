import type {
  ClassSpec,
  EventMember,
  FunctionMember,
  Member,
  OwnedSlot,
  Param,
  PropertyMember,
  Reference,
  Spec,
  SpecType,
} from "./spec.ts";
import { isDeferred, isDirect, objectOf } from "./generate-js.ts";
import { allSlots, camel, declared, named, pascal } from "./spec.ts";

const RESERVED = new Set(
  "associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private precedencegroup protocol rethrows static struct subscript typealias var break case catch continue default defer do else fallthrough for guard if in repeat return throw switch where while Any as await false is nil self Self super throws true try".split(
    " ",
  ),
);

function name(text: string): string {
  return RESERVED.has(text) ? `\`${text}\`` : text;
}

function backing(text: string): string {
  return RESERVED.has(text) ? `__${text}` : text;
}

function caseName(value: string): string {
  return name(camel(value) || "empty");
}

function comment(doc: string, indent = ""): string {
  if (doc === "") return "";
  return `${doc
    .split("\n")
    .map((line) => `${indent}///${line === "" ? "" : ` ${line}`}`)
    .join("\n")}\n`;
}

function isBorrowed(type: SpecType, member: FunctionMember): boolean {
  return type.kind === "buffer" && !isDeferred(member);
}

export function swiftType(type: SpecType): string {
  switch (type.kind) {
    case "number": {
      return "Double";
    }
    case "int": {
      return "Int";
    }
    case "bigint": {
      return "Int64";
    }
    case "boolean": {
      return "Bool";
    }
    case "string": {
      return "String";
    }
    case "void": {
      return "Void";
    }
    case "unknown": {
      return "JSONValue";
    }
    case "date": {
      return "Date";
    }
    case "url": {
      return "URL";
    }
    case "blob":
    case "file": {
      return "BlobRef";
    }
    case "element": {
      return "NativeSurface";
    }
    case "node": {
      return "NativeNode";
    }
    case "buffer": {
      return "Data";
    }
    case "enum":
    case "record":
    case "union":
    case "object": {
      return type.name;
    }
    case "array": {
      return `[${swiftType(type.item)}]`;
    }
    case "map": {
      return `[String: ${swiftType(type.value)}]`;
    }
    case "optional": {
      return `${swiftType(type.inner)}?`;
    }
    case "callback": {
      const [param] = type.params;
      return `JSFunction<${param == null ? "Void" : swiftType(param.type)}, ${swiftType(type.returns)}>`;
    }
    case "stream": {
      return `AsyncThrowingStream<${swiftType(type.item)}, Error>`;
    }
    case "signal": {
      return "Never";
    }
    default: {
      return "Never";
    }
  }
}

function read(type: SpecType): string {
  switch (type.kind) {
    case "number": {
      return `r.f64()`;
    }
    case "int": {
      return `r.int()`;
    }
    case "bigint": {
      return `r.i64()`;
    }
    case "boolean": {
      return `r.bool()`;
    }
    case "string": {
      return `r.string()`;
    }
    case "unknown": {
      return `r.json()`;
    }
    case "date": {
      return `r.date()`;
    }
    case "url": {
      return `r.url()`;
    }
    case "blob":
    case "file": {
      return `r.${type.kind}()`;
    }
    case "object": {
      return `r.object(${type.name}.self)`;
    }
    case "element": {
      return `r.surface()`;
    }
    case "node": {
      return `r.node()`;
    }
    case "buffer": {
      return `r.buffer()`;
    }
    case "enum": {
      return `r.enumeration(${type.name}.self)`;
    }
    case "record":
    case "union": {
      return `${type.name}(reading: &r)`;
    }
    case "array": {
      return `r.array { (r: inout NativeReader) throws in try ${read(type.item)} }`;
    }
    case "map": {
      return `r.map { (r: inout NativeReader) throws in try ${read(type.value)} }`;
    }
    case "optional": {
      return `r.optional { (r: inout NativeReader) throws in try ${read(type.inner)} }`;
    }
    default: {
      return `r.unsupported()`;
    }
  }
}

function write(type: SpecType, value: string): string {
  switch (type.kind) {
    case "number": {
      return `w.f64(${value})`;
    }
    case "int": {
      return `try w.int(${value})`;
    }
    case "bigint": {
      return `w.i64(${value})`;
    }
    case "boolean": {
      return `w.bool(${value})`;
    }
    case "string": {
      return `w.string(${value})`;
    }
    case "void": {
      return "";
    }
    case "unknown": {
      return `w.json(${value})`;
    }
    case "date": {
      return `w.date(${value})`;
    }
    case "url": {
      return `w.url(${value})`;
    }
    case "blob":
    case "file": {
      return `w.${type.kind}(${value})`;
    }
    case "object": {
      return `try w.object(${value})`;
    }
    case "buffer": {
      return `w.buffer(${value})`;
    }
    case "enum": {
      return `w.enumeration(${value})`;
    }
    case "record":
    case "union": {
      return `try ${value}.write(to: &w)`;
    }
    case "array": {
      return `try w.array(${value}) { (w: inout NativeWriter, x) throws in ${write(type.item, "x")} }`;
    }
    case "map": {
      return `try w.map(${value}) { (w: inout NativeWriter, x) throws in ${write(type.value, "x")} }`;
    }
    case "optional": {
      return `try w.optional(${value}) { (w: inout NativeWriter, x) throws in ${write(type.inner, "x")} }`;
    }
    default: {
      return `try w.unsupported()`;
    }
  }
}

function hasView(type: SpecType): boolean {
  let current = type;
  for (;;) {
    switch (current.kind) {
      case "element": {
        return true;
      }
      case "optional": {
        current = current.inner;
        break;
      }
      case "array": {
        current = current.item;
        break;
      }
      case "map": {
        current = current.value;
        break;
      }
      default: {
        return false;
      }
    }
  }
}

function argument(type: SpecType, index: number): string {
  const object = objectOf(type);
  if (object != null)
    return `a.${type.kind === "optional" ? "optionalObject" : "object"}(${index}, ${object}.self)`;
  switch (type.kind) {
    case "number": {
      return `a.number(${index})`;
    }
    case "int": {
      return `a.int(${index})`;
    }
    case "boolean": {
      return `a.bool(${index})`;
    }
    case "string": {
      return `a.string(${index})`;
    }
    case "enum": {
      return `a.enumeration(${index}, ${type.name}.self)`;
    }
    case "buffer": {
      return `a.buffer(${index})`;
    }
    case "callback": {
      const [param] = type.params;
      const encode =
        param == null
          ? "{ _, _ in }"
          : `{ (w: inout NativeWriter, x) throws in ${write(param.type, "x")} }`;
      const decode =
        type.returns.kind === "void"
          ? "{ _ in }"
          : `{ (r: inout NativeReader) throws in try ${read(type.returns)} }`;
      return `a.callback(${index}, encode: ${encode}, decode: ${decode})`;
    }
    default: {
      return `a.unsupported(${index})`;
    }
  }
}

function result(type: SpecType, value: string): string {
  if (objectOf(type) != null)
    return `return .number(try self.nativeSend(${value}))`;
  switch (type.kind) {
    case "void": {
      return `${value}\n      return .void`;
    }
    case "number": {
      return `return .number(${value})`;
    }
    case "int": {
      return `return .number(Double(${value}))`;
    }
    case "boolean": {
      return `return .bool(${value})`;
    }
    case "string": {
      return `return .string(${value})`;
    }
    case "enum": {
      return `return .number(Double(${value}.nativeIndex))`;
    }
    default: {
      return `let value = ${value}\n      var w = self.nativeWriter()\n      ${write(type, "value")}\n      return .bytes(w.bytes)`;
    }
  }
}

function decodeArguments(
  params: Array<Param>,
  isDeferredCall: boolean,
  callee: string,
  owner: string | null,
): { lines: Array<string>; call: string } {
  const lines: Array<string> = [];
  const labels: Array<string> = [];
  const spans: Array<string> = [];
  let direct = isDeferredCall ? 1 : 0;
  if (owner != null)
    lines.push(
      `let o: any ${owner}Spec = try a.object(${direct++}, ${owner}.self)`,
    );
  const kept = params.filter((param) => !isSignal(param.type));
  if (kept.some((param) => !isDirect(param.type, isDeferredCall)))
    lines.push("var r = a.reader");
  for (const [index, param] of kept.entries()) {
    labels.push(`${param.name}: p${index}`);
    if (!isDeferredCall && callee !== "init" && param.type.kind === "buffer") {
      spans.push(`a.withSpan(${direct++}) { p${index} in try `);
      continue;
    }
    const value = isDirect(param.type, isDeferredCall)
      ? argument(param.type, direct++)
      : read(param.type);
    lines.push(`let p${index} = try ${value}`);
  }
  return {
    lines,
    call: `${spans.join("")}${callee}(${labels.join(", ")})${" }".repeat(spans.length)}`,
  };
}

function isSignal(type: SpecType): boolean {
  return (type.kind === "optional" ? type.inner : type).kind === "signal";
}

function block(lines: Array<string>): string {
  return lines.map((line) => `      ${line}\n`).join("");
}

function slotCode({ slot, owner }: OwnedSlot): string {
  const target = owner == null ? "self" : "o";
  const head =
    owner == null
      ? ""
      : block([
          `let o: any ${owner.name}Spec = try a.object(0, ${owner.name}.self)`,
        ]);
  switch (slot.kind) {
    case "construct": {
      const { lines, call } = decodeArguments(
        slot.owner.constructor,
        false,
        "init",
        null,
      );
      return `.sync { a in\n${block(lines)}      let type: any ${slot.owner.name}Spec.Type = ${slot.owner.name}.self\n      return .number(try self.nativeSend(try type.${call}))\n    }`;
    }
    case "function": {
      const { member } = slot;
      const { lines, call } = decodeArguments(
        member.params,
        isDeferred(member),
        `${target}.${name(member.name)}`,
        owner?.name ?? null,
      );
      const body = block(lines);
      const { returns } = member;
      if (returns.kind === "stream")
        return `.stream { a in\n${body}      return NativeStream(try ${call}, latest: ${returns.latest}) { item in\n        ${result(returns.item, "item").replaceAll("\n      ", "\n        ")}\n      }\n    }`;
      if (member.isAsync)
        return `.async { a in\n${body}      return {\n        ${result(returns, `try await ${call}`).replaceAll("\n      ", "\n        ")}\n      }\n    }`;
      return `.sync { a in\n${body}      ${result(returns, `try ${call}`)}\n    }`;
    }
    case "get": {
      return `.sync { ${owner == null ? "_" : "a"} in\n${head}      ${result(slot.member.type, `${target}.${name(slot.member.name)}`)}\n    }`;
    }
    case "set": {
      const { type } = slot.member;
      const value = isDirect(type)
        ? argument(type, owner == null ? 0 : 1)
        : read(type);
      return `.sync { a in\n${head}${isDirect(type) ? "" : "      var r = a.reader\n"}      ${target}.${name(slot.member.name)} = try ${value}\n      return .void\n    }`;
    }
    default: {
      const observed = `.${caseName(slot.member.name)}, active: active`;
      return owner == null
        ? `.event { active, _ in self.observe(${observed}) }`
        : `.event { active, o in (o as? ${owner.name})?.observe(${observed}) }`;
    }
  }
}

function signature(member: FunctionMember, isMain = false): string {
  const params = member.params
    .filter((param) => !isSignal(param.type))
    .map(
      (param) =>
        `${param.name}: ${isBorrowed(param.type, member) ? "RawSpan" : swiftType(param.type)}`,
    )
    .join(", ");
  const effects = member.isAsync ? " async throws" : " throws";
  const returns =
    member.returns.kind === "void" ? "" : ` -> ${swiftType(member.returns)}`;
  return `${!isMain && member.isAsync ? "@concurrent " : ""}func ${name(member.name)}(${params})${effects}${returns}`;
}

function requirement(
  member: FunctionMember | PropertyMember,
  isMain: boolean,
): string {
  if (member.kind === "function")
    return `${comment(member.doc, "  ")}  ${signature(member, isMain)}`;
  return `${comment(member.doc, "  ")}  var ${name(member.name)}: ${swiftType(member.type)} { get${member.isReadonly ? "" : " set"} }`;
}

function changer(property: PropertyMember, index: number): string {
  return `${comment(property.doc, "  ")}  func ${property.name}DidChange() {\n    nativeChanged(${index})\n  }`;
}

function emitter(event: EventMember, index: number): string {
  const method = `emit${pascal(event.name)}`;
  const hasDetail = event.detail.kind !== "void";
  const isAnswered = event.result.kind !== "void";
  const param = hasDetail ? `_ detail: ${swiftType(event.detail)}` : "";
  const emit = `${isAnswered ? "nativeEmit" : "nativePost"}(${index}, ${hasDetail ? "w" : "nil"})`;
  const send = isAnswered
    ? `    return nativeAnswer(${emit}) { (r: inout NativeReader) throws in try ${read(event.result)} }`
    : `    ${emit}`;
  const written = hasDetail ? write(event.detail, "detail") : "";
  let encode = send;
  if (hasDetail)
    encode = written.includes("try ")
      ? `    var w = nativeWriter()\n    do {\n      ${written}\n    } catch {\n      nativeFailed(error)\n      return${isAnswered ? " nil" : ""}\n    }\n${send}`
      : `    var w = nativeWriter()\n    ${written}\n${send}`;
  const head = isAnswered
    ? `  @discardableResult\n  func ${method}(${param}) -> ${swiftType(event.result)}?`
    : `  func ${method}(${param})`;
  return `${comment(event.doc, "  ")}${head} {\n${encode}\n  }`;
}

function records(spec: Spec): Array<string> {
  const out: Array<string> = Array.from(
    spec.enums,
    (item) =>
      `${comment(item.doc)}enum ${item.name}: String, NativeEnum {\n${item.values
        .map((value) => `  case ${caseName(value)} = ${JSON.stringify(value)}`)
        .join("\n")}\n}`,
  );
  for (const record of spec.records) {
    const fields = record.fields
      .map(
        (field) =>
          `${comment(field.doc, "  ")}  var ${name(field.name)}: ${swiftType(field.type)}`,
      )
      .join("\n");
    const params = record.fields
      .map(
        (field) =>
          `${field.name}: ${swiftType(field.type)}${field.type.kind === "optional" ? " = nil" : ""}`,
      )
      .join(", ");
    const assigns = record.fields
      .map((field) => `    self.${name(field.name)} = ${name(field.name)}`)
      .join("\n");
    const reads = record.fields
      .map((field) => `    self.${name(field.name)} = try ${read(field.type)}`)
      .join("\n");
    const writes = record.fields
      .map((field) => `    ${write(field.type, `self.${name(field.name)}`)}`)
      .join("\n");
    out.push(
      `${comment(record.doc)}struct ${record.name}: ${record.fields.some((field) => hasView(field.type)) ? "@unchecked " : ""}Sendable, Equatable {\n${fields}${fields === "" ? "" : "\n\n"}  init(${params}) {\n${assigns}\n  }\n}`,
      `extension ${record.name}: NativeRecord {\n  init(reading r: inout NativeReader) throws {\n${reads}\n  }\n\n  func write(to w: inout NativeWriter) throws {\n${writes}\n  }\n}`,
    );
  }
  for (const union of spec.unions) {
    const cases = union.variants
      .map((variant) => `  case ${caseName(variant.value)}(${variant.record})`)
      .join("\n");
    const reads = union.variants
      .map(
        (variant, index) =>
          `    case ${index}: self = .${caseName(variant.value)}(try ${variant.record}(reading: &r))`,
      )
      .join("\n");
    const writes = union.variants
      .map(
        (variant, index) =>
          `    case .${caseName(variant.value)}(let value):\n      w.u8(${index})\n      try value.write(to: &w)`,
      )
      .join("\n");
    out.push(
      `${comment(union.doc)}enum ${union.name}: Sendable, Equatable {\n${cases}\n}`,
      `extension ${union.name}: NativeRecord {\n  init(reading r: inout NativeReader) throws {\n    switch try r.u8() {\n${reads}\n    default: throw DOMError.data(${JSON.stringify(`${union.name} has no such ${union.tag}`)})\n    }\n  }\n\n  func write(to w: inout NativeWriter) throws {\n    switch self {\n${writes}\n    }\n  }\n}`,
    );
  }
  return out;
}

function protocol(
  type: string,
  base: string,
  doc: string,
  members: Array<Member>,
  slots: Array<{ slot: OwnedSlot; index: number }>,
  head: Array<string>,
  extensions: Array<string>,
  isMain = false,
  isolation = "@MainActor\n",
): Array<string> {
  const observable = members.filter(
    (member) =>
      member.kind === "event" ||
      (member.kind === "property" && member.isObserved),
  );
  const observableType = `${type}Observable`;
  const requirements = [
    ...head,
    ...members
      .filter((member) => member.kind !== "event")
      .map((member) => requirement(member, isMain)),
  ];
  const all = [...extensions];
  const out: Array<string> = [];
  if (observable.length > 0) {
    requirements.push(
      `  func observe(_ member: ${observableType}, active: Bool)`,
    );
    all.push(`  func observe(_ member: ${observableType}, active: Bool) {}`);
    out.push(
      `enum ${observableType}: Sendable {\n${observable.map((member) => `  case ${caseName(member.name)}`).join("\n")}\n}`,
    );
  }
  for (const { slot, index } of slots) {
    if (slot.slot.kind === "event") all.push(emitter(slot.slot.member, index));
    else if (slot.slot.kind === "observe")
      all.push(changer(slot.slot.member, index));
  }
  out.push(
    `${comment(doc)}${isolation}protocol ${type}Spec: ${base} {\n${requirements.join("\n")}\n}`,
  );
  if (all.length > 0)
    out.push(`extension ${type}Spec {\n${all.join("\n\n")}\n}`);
  return out;
}

function initializer(owner: ClassSpec): string {
  const params = owner.constructor
    .map((param) => `${param.name}: ${swiftType(param.type)}`)
    .join(", ");
  return `  init(${params}) throws`;
}

function viewParts(spec: Spec): Array<string> {
  const { view, type, ios: implementer } = spec;
  if (view == null || implementer == null) return [];
  const props = `${type}Props`;
  const size = `${type}Size`;
  const instance = view.instance;
  const isSwiftUI = implementer.kind === "swiftui";
  const missing = JSON.stringify(`the ${spec.name} view isn't mounted`);
  const changed = view.props.map(
    (prop, index) =>
      `    static let ${name(prop.name)} = Changed(rawValue: ${1 << index})`,
  );
  const observable = view.props.map((prop) => {
    const swift = swiftType(prop.type);
    if (!RESERVED.has(prop.name)) return `  var ${prop.name}: ${swift}`;
    return `  var ${backing(prop.name)}: ${swift}\n  var ${name(prop.name)}: ${swift} {\n    get { ${backing(prop.name)} }\n    set { ${backing(prop.name)} = newValue }\n  }`;
  });
  const events = view.events.map((event) => {
    const hasDetail = event.detail.kind !== "void";
    const param = hasDetail ? `_ detail: ${swiftType(event.detail)}` : "";
    const call = `instance?.emit${pascal(event.name)}(${hasDetail ? "detail" : ""})`;
    return event.result.kind === "void"
      ? `${comment(event.doc, "  ")}  func ${name(event.name)}(${param}) {\n    ${call}\n  }`
      : `${comment(event.doc, "  ")}  @discardableResult\n  func ${name(event.name)}(${param}) -> ${swiftType(event.result)}? {\n    ${call}\n  }`;
  });
  const context = `props: ${type}ObservableProps, events: ${type}Events`;
  const contentMethods = view.methods.map((method) => {
    const params = method.params
      .map((param) => `, ${param.name}: ${swiftType(param.type)}`)
      .join("");
    const returns =
      method.returns.kind === "void" ? "" : ` -> ${swiftType(method.returns)}`;
    return `${comment(method.doc, "  ")}  static func ${name(method.name)}(${context}${params}) ${method.isAsync ? "async throws" : "throws"}${returns}`;
  });
  const forwarded = view.methods.map((method) => {
    const params = method.params
      .map(
        (param) =>
          `${param.name}: ${isBorrowed(param.type, method) ? "RawSpan" : swiftType(param.type)}`,
      )
      .join(", ");
    const labels = method.params.map((param) =>
      isSwiftUI && isBorrowed(param.type, method)
        ? `${param.name}: ${param.name}.withUnsafeBytes { Data($0) }`
        : `${param.name}: ${param.name}`,
    );
    const returns =
      method.returns.kind === "void" ? "" : ` -> ${swiftType(method.returns)}`;
    const effects = method.isAsync ? "async throws" : "throws";
    const call = isSwiftUI
      ? `${implementer.type}.${name(method.name)}(${["props: mounted()", "events: events", ...labels].join(", ")})`
      : `mounted().${name(method.name)}(${labels.join(", ")})`;
    return `  func ${name(method.name)}(${params}) ${effects}${returns} {\n    try ${method.isAsync ? "await " : ""}${call}\n  }`;
  });
  const stored = isSwiftUI
    ? `  @MainActor private static var pool: Array<(${type}ObservableProps, HostingView<${implementer.type}>)> = []\n  private var model: ${type}ObservableProps?\n  private var view: HostingView<${implementer.type}>?`
    : `  private var view: ${implementer.type}?`;
  const mounted = isSwiftUI
    ? `  private func mounted() throws -> ${type}ObservableProps {\n    guard let model else { throw DOMError.invalidState(${missing}) }\n    return model\n  }`
    : `  private func mounted() throws -> ${implementer.type} {\n    guard let view else { throw DOMError.invalidState(${missing}) }\n    return view\n  }`;
  const apply = isSwiftUI
    ? `    if let model {\n      model.update(props, changed: ${props}.Changed(rawValue: changed))\n    } else if let (model, created) = Self.pool.popLast() {\n      model.update(props, changed: .all)\n      created.rootView = ${implementer.type}(props: model, events: events)\n      self.model = model\n      view = created\n      nativeEmbed(created, node: node)\n    } else {\n      let model = ${type}ObservableProps(props)\n      let created = HostingView(${implementer.type}(props: model, events: events))\n      self.model = model\n      view = created\n      nativeEmbed(created, node: node)\n    }`
    : `    if let view {\n      view.update(props, changed: ${props}.Changed(rawValue: changed))\n    } else {\n      let created = ${implementer.type}(events: events)\n      created.update(props, changed: .all)\n      view = created\n      nativeEmbed(created, node: node)\n    }`;
  const released = isSwiftUI
    ? "    if let model, let view, Self.pool.count < 8 { Self.pool.append((model, view)) }\n    model = nil\n    view = nil"
    : "    view?.close()\n    view = nil";
  return [
    `extension ${props} {\n  struct Changed: OptionSet, Sendable {\n    let rawValue: Int\n\n${changed.join("\n")}\n    static let all = Changed(rawValue: ${2 ** view.props.length - 1})\n  }\n}`,
    `@MainActor\n@Observable\nfinal class ${type}ObservableProps {\n${observable.join("\n")}\n\n  init(_ props: ${props}) {\n${view.props.map((prop) => `    ${backing(prop.name)} = props.${name(prop.name)}`).join("\n")}\n  }\n\n  func update(_ props: ${props}, changed: ${props}.Changed) {\n${view.props.map((prop) => `    if changed.contains(.${name(prop.name)}) { ${name(prop.name)} = props.${name(prop.name)} }`).join("\n")}\n  }\n}`,
    `@MainActor\nfinal class ${type}Events {\n  weak var instance: ${instance}?\n\n  init(_ instance: ${instance}) {\n    self.instance = instance\n  }\n\n${[...events, "  func invalidateSize() {\n    instance?.invalidateSize()\n  }"].join("\n\n")}\n}`,
    `${comment(spec.doc)}@MainActor\nprotocol ${type}ViewSpec: UIView {\n${[`  init(events: ${type}Events)`, `  func update(_ props: ${props}, changed: ${props}.Changed)`, "  func close()", ...view.methods.map((method) => requirement(method, true))].join("\n")}\n}`,
    `extension ${type}ViewSpec {\n  func close() {}\n}`,
    `${comment(spec.doc)}@MainActor\nprotocol ${type}ContentSpec: View {\n${[`  init(${context})`, ...contentMethods].join("\n")}\n}`,
    `final class ${type}ViewModule: ${type}Spec {\n  init() {}\n}`,
    `final class ${instance}: NativeObject, ${instance}Spec, NativeViewInstance {\n  private let node: Int\n${stored}\n  private lazy var events = ${type}Events(self)\n\n  init(node: Int, props: ${props}) throws {\n    self.node = node\n  }\n\n  func update(changed: Int, props: ${props}) throws {\n${apply}\n  }\n\n  func close() throws {\n    nativeEmbed(nil, node: node)\n${released}\n  }\n\n  func invalidateSize() {\n    emitResize(measured())\n  }\n\n  private func measured() -> ${size} {\n    guard let view else { return ${size}(width: 0, height: 0) }\n    let size = nativeMeasure(view)\n    return ${size}(width: size.width, height: size.height)\n  }\n\n${[mounted, ...forwarded].join("\n\n")}\n}`,
  ];
}

export function generateSwift(spec: Spec, source: string): string {
  const { type } = spec;
  const slots = allSlots(spec).map((slot, index) => ({ slot, index }));
  const parts = [
    `// Generated from ${source} by Nativium. Edits are overwritten.`,
    spec.view == null
      ? "import Foundation\nimport Nativium"
      : "import Foundation\nimport Nativium\nimport SwiftUI\nimport UIKit",
    ...records(spec),
    ...protocol(
      type,
      spec.workers ? "NativeWorkerModule" : "NativeModule",
      spec.doc,
      spec.members,
      slots.filter(({ slot }) => slot.owner == null),
      [],
      [
        `  static var nativeName: String { ${JSON.stringify(spec.name)} }`,
        `  static var nativeHash: String { ${JSON.stringify(spec.hash)} }`,
        `  func nativeSlots() -> [${spec.workers ? "NativeWorkerSlot" : "NativeSlot"}] {\n    [\n    ${slots.map(({ slot }) => slotCode(slot)).join(",\n    ")},\n    ]\n  }`,
      ],
      false,
      spec.workers ? "" : "@MainActor\n",
    ),
  ];
  for (const owner of spec.classes)
    parts.push(
      ...protocol(
        owner.name,
        "NativeObject, NativeClass",
        owner.doc,
        owner.members,
        slots.filter(({ slot }) => slot.owner === owner),
        [initializer(owner)],
        [
          `  nonisolated static var nativeModuleName: String { ${JSON.stringify(spec.name)} }`,
        ],
        owner.isView === true,
      ),
    );
  parts.push(...viewParts(spec));
  return `${parts.join("\n\n")}\n`;
}

function metatype(name: string, protocol: string): string {
  return `${name}.self as any ${protocol}.Type`;
}

export function swiftReferences(
  spec: Spec,
  isRegistered: boolean,
): Array<Reference> {
  const { type, ios } = spec;
  if (ios == null) return [];
  const register = spec.workers
    ? "registerNativeWorkerModules"
    : "registerNativeModules";
  const protocol =
    ios.kind === "module"
      ? `${type}Spec`
      : ios.kind === "swiftui"
        ? `${type}ContentSpec`
        : `${type}ViewSpec`;
  const what =
    ios.kind === "module"
      ? "a class"
      : ios.kind === "swiftui"
        ? "a SwiftUI view"
        : "a UIView subclass";
  const main = {
    subject: named(spec, ios, "iOS"),
    rule: `${what} that implements ${protocol}`,
  };
  const out: Array<Reference> = [];
  if (isRegistered && ios.kind === "module")
    out.push({ ...main, code: `${register}(${metatype(ios.type, protocol)})` });
  else out.push({ ...main, code: `_ = ${metatype(ios.type, protocol)}` });
  if (isRegistered && ios.kind !== "module")
    out.push({ ...main, code: `${register}(${type}ViewModule.self)` });
  for (const owner of spec.classes)
    if (owner.isView !== true)
      out.push({
        subject: declared(owner, "iOS"),
        rule: `a class that implements ${owner.name}Spec`,
        code: `_ = ${metatype(owner.name, `${owner.name}Spec`)}`,
      });
  return out;
}
