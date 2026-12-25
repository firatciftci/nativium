import type {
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
import { allSlots, declared, named, pascal } from "./spec.ts";

const KOTLIN_PACKAGE = "dev.nativium.specs";
export const COMPOSE_PACKAGE = "dev.nativium.compose";

const RESERVED = new Set(
  "as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while".split(
    " ",
  ),
);

function name(text: string): string {
  return RESERVED.has(text) ? `\`${text}\`` : text;
}

export function kotlinName(path: string): string {
  return path
    .split(".")
    .map((part) => name(part))
    .join(".");
}

function comment(doc: string, indent = ""): string {
  if (doc === "") return "";
  const lines = doc.split("\n");
  if (lines.length === 1) return `${indent}/** ${doc} */\n`;
  return `${indent}/**\n${lines.map((line) => `${indent} *${line === "" ? "" : ` ${line}`}`).join("\n")}\n${indent} */\n`;
}

export function kotlinType(type: SpecType): string {
  switch (type.kind) {
    case "number": {
      return "Double";
    }
    case "int": {
      return "Int";
    }
    case "bigint": {
      return "Long";
    }
    case "boolean": {
      return "Boolean";
    }
    case "string": {
      return "String";
    }
    case "void": {
      return "Unit";
    }
    case "unknown": {
      return "JSONValue";
    }
    case "date": {
      return "java.util.Date";
    }
    case "url": {
      return "java.net.URI";
    }
    case "buffer": {
      return "ByteArray";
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
    case "object": {
      return `${type.name}Spec`;
    }
    case "enum":
    case "record":
    case "union": {
      return type.name;
    }
    case "array": {
      return `List<${kotlinType(type.item)}>`;
    }
    case "map": {
      return `Map<String, ${kotlinType(type.value)}>`;
    }
    case "optional": {
      return `${kotlinType(type.inner)}?`;
    }
    case "callback": {
      const [param] = type.params;
      return `JSFunction<${param == null ? "Unit" : kotlinType(param.type)}, ${kotlinType(type.returns)}>`;
    }
    case "stream": {
      return `Flow<${kotlinType(type.item)}>`;
    }
    default: {
      return "Nothing";
    }
  }
}

function isSignal(type: SpecType): boolean {
  return (type.kind === "optional" ? type.inner : type).kind === "signal";
}

const nesting = { depth: 0 };

function read(type: SpecType, r = "r"): string {
  switch (type.kind) {
    case "number": {
      return `${r}.f64()`;
    }
    case "int": {
      return `${r}.int()`;
    }
    case "bigint": {
      return `${r}.i64()`;
    }
    case "boolean": {
      return `${r}.bool()`;
    }
    case "string": {
      return `${r}.string()`;
    }
    case "unknown": {
      return `${r}.json()`;
    }
    case "date": {
      return `${r}.date()`;
    }
    case "url": {
      return `${r}.url()`;
    }
    case "buffer": {
      return `${r}.buffer()`;
    }
    case "blob":
    case "file": {
      return `${r}.${type.kind}()`;
    }
    case "object": {
      return `${r}.obj<${type.name}Spec>()`;
    }
    case "element": {
      return `${r}.surface()`;
    }
    case "node": {
      return `${r}.node()`;
    }
    case "enum": {
      return `nativeEnum(${type.name}.entries, ${r}.u8())`;
    }
    case "record":
    case "union": {
      return `${type.name}.read(${r})`;
    }
    case "array": {
      return `${r}.array { ${read(type.item, "this")} }`;
    }
    case "map": {
      return `${r}.map { ${read(type.value, "this")} }`;
    }
    case "optional": {
      return `${r}.optional { ${read(type.inner, "this")} }`;
    }
    default: {
      return `${r}.unsupported()`;
    }
  }
}

function write(type: SpecType, value: string, w = "w"): string {
  switch (type.kind) {
    case "number": {
      return `${w}.f64(${value})`;
    }
    case "int": {
      return `${w}.int(${value})`;
    }
    case "bigint": {
      return `${w}.i64(${value})`;
    }
    case "boolean": {
      return `${w}.bool(${value})`;
    }
    case "string": {
      return `${w}.string(${value})`;
    }
    case "void": {
      return "";
    }
    case "unknown": {
      return `${w}.json(${value})`;
    }
    case "date": {
      return `${w}.date(${value})`;
    }
    case "url": {
      return `${w}.url(${value})`;
    }
    case "buffer": {
      return `${w}.buffer(${value})`;
    }
    case "blob":
    case "file": {
      return `${w}.${type.kind}(${value})`;
    }
    case "object": {
      return `${w}.obj(${value})`;
    }
    case "enum": {
      return `${w}.u8(${value}.ordinal)`;
    }
    case "record": {
      return `${value}.write(${w})`;
    }
    case "union": {
      return `${value}.writeTagged(${w})`;
    }
    case "array":
    case "map":
    case "optional": {
      nesting.depth += 1;
      const item = `x${nesting.depth}`;
      const inner =
        type.kind === "array"
          ? type.item
          : type.kind === "map"
            ? type.value
            : type.inner;
      const body = write(inner, item, "this");
      nesting.depth -= 1;
      const method = type.kind === "optional" ? "optional" : type.kind;
      return `${w}.${method}(${value}) { ${item} -> ${body} }`;
    }
    default: {
      return `${w}.unsupported()`;
    }
  }
}

function jni(type: SpecType): string {
  if (objectOf(type) != null) return "D";
  switch (type.kind) {
    case "number": {
      return "D";
    }
    case "int":
    case "enum": {
      return "I";
    }
    case "boolean": {
      return "Z";
    }
    case "string": {
      return "Ljava/lang/String;";
    }
    case "buffer": {
      return "[B";
    }
    case "void": {
      return "V";
    }
    case "callback": {
      return "D";
    }
    default: {
      return "[B";
    }
  }
}

function isBorrowed(type: SpecType, member: FunctionMember): boolean {
  return type.kind === "buffer" && !isDeferred(member);
}

function jvm(type: SpecType): string {
  if (type.kind === "callback" || objectOf(type) != null) return "Double";
  return type.kind === "enum" ? "Int" : kotlinType(type);
}

function argument(type: SpecType, value: string): string {
  if (type.kind === "callback") {
    const [param] = type.params;
    const encode =
      param == null ? "{}" : `{ x -> ${write(param.type, "x", "this")} }`;
    const decode =
      type.returns.kind === "void" ? "{}" : `{ ${read(type.returns, "this")} }`;
    return `${kotlinType(type).replace("JSFunction", "nativeCallback")}(${value}, ${encode}, ${decode})`;
  }
  const object = objectOf(type);
  if (object != null)
    return `${type.kind === "optional" ? "nativeObject" : "nativeRequire"}<${object}Spec>(${value})`;
  return type.kind === "enum"
    ? `nativeEnum(${type.name}.entries, ${value})`
    : value;
}

function result(
  type: SpecType,
  value: string,
): { returns: string; body: string } {
  if (objectOf(type) != null)
    return { returns: ": Double", body: `return nativeSend(${value})` };
  switch (type.kind) {
    case "void": {
      return { returns: "", body: value };
    }
    case "number":
    case "int":
    case "boolean":
    case "string": {
      return { returns: `: ${kotlinType(type)}`, body: `return ${value}` };
    }
    case "enum": {
      return { returns: ": Int", body: `return ${value}.ordinal` };
    }
    default: {
      return {
        returns: ": ByteArray",
        body: `val value = ${value}\n    val w = nativeWriter()\n    ${write(type, "value")}\n    return w.bytes()`,
      };
    }
  }
}

function asyncResult(type: SpecType, value: string): string {
  if (objectOf(type) != null)
    return `NativeResult.Number(nativeSend(${value}))`;
  switch (type.kind) {
    case "void": {
      return `${value}\n      NativeResult.Void`;
    }
    case "number": {
      return `NativeResult.Number(${value})`;
    }
    case "int": {
      return `NativeResult.Number(${value}.toDouble())`;
    }
    case "boolean": {
      return `NativeResult.Bool(${value})`;
    }
    case "string": {
      return `NativeResult.Text(${value})`;
    }
    case "enum": {
      return `NativeResult.Number(${value}.ordinal.toDouble())`;
    }
    default: {
      return `val value = ${value}\n      val w = nativeWriter()\n      ${write(type, "value")}\n      NativeResult.Bytes(w.bytes())`;
    }
  }
}

function decodeArguments(
  params: Array<Param>,
  isDeferredCall: boolean,
  owner: string | null,
  canBorrow: boolean,
): {
  params: Array<string>;
  descriptors: Array<string>;
  lines: Array<string>;
  labels: Array<string>;
} {
  const out = {
    params: [] as Array<string>,
    descriptors: [] as Array<string>,
    lines: [] as Array<string>,
    labels: [] as Array<string>,
  };
  if (isDeferredCall) {
    out.params.push("call: Double");
    out.descriptors.push("D");
  }
  if (owner != null) {
    out.params.push("o: Double");
    out.descriptors.push("D");
    out.lines.push(`val self = nativeRequire<${owner}Spec>(o)`);
  }
  const kept = params.filter((param) => !isSignal(param.type));
  if (kept.some((param) => !isDirect(param.type, isDeferredCall)))
    out.lines.push("val r = nativeReader()");
  for (const [position, param] of kept.entries()) {
    if (!isDeferredCall && canBorrow && param.type.kind === "buffer") {
      out.params.push(`a${position}: java.nio.ByteBuffer`);
      out.descriptors.push("Ljava/nio/ByteBuffer;");
      out.labels.push(`a${position}`);
    } else if (objectOf(param.type) != null) {
      out.params.push(`a${position}: Double`);
      out.descriptors.push("D");
      out.lines.push(
        `val b${position} = ${argument(param.type, `a${position}`)}`,
      );
      out.labels.push(`b${position}`);
    } else if (isDirect(param.type, isDeferredCall)) {
      out.params.push(`a${position}: ${jvm(param.type)}`);
      out.descriptors.push(jni(param.type));
      out.labels.push(argument(param.type, `a${position}`));
    } else {
      out.lines.push(`val a${position} = ${read(param.type)}`);
      out.labels.push(`a${position}`);
    }
  }
  return out;
}

function thunk(
  index: number,
  params: Array<string>,
  returns: string,
  body: string,
): string {
  return `  protected fun __sn${index}(${params.join(", ")})${returns} {\n${body}\n  }`;
}

function functionThunk(
  member: FunctionMember,
  index: number,
  owner: string | null,
): { thunk: string; signature: string } {
  const { params, descriptors, lines, labels } = decodeArguments(
    member.params,
    isDeferred(member),
    owner,
    true,
  );
  const call = `${owner == null ? "" : "self."}${name(member.name)}(${labels.join(", ")})`;
  const head = lines.map((line) => `    ${line}\n`).join("");
  const { returns: produced } = member;
  if (produced.kind === "stream")
    return {
      signature: `(${descriptors.join("")})V`,
      thunk: thunk(
        index,
        params,
        "",
        `${head}    nativeStream(call, ${call}, ${produced.latest}) { item ->\n      ${asyncResult(produced.item, "item")}\n    }`,
      ),
    };
  if (member.isAsync)
    return {
      signature: `(${descriptors.join("")})V`,
      thunk: thunk(
        index,
        params,
        "",
        `${head}    nativeLaunch(call) {\n      ${asyncResult(member.returns, call)}\n    }`,
      ),
    };
  const { returns, body } = result(member.returns, call);
  return {
    signature: `(${descriptors.join("")})${member.returns.kind === "void" ? "V" : jni(member.returns)}`,
    thunk: thunk(index, params, returns, `${head}    ${body}`),
  };
}

function slotThunk(
  { slot, owner }: OwnedSlot,
  index: number,
): { thunk: string | null; signature: string } {
  const target = owner == null ? "" : `nativeRequire<${owner.name}Spec>(o).`;
  const self = owner == null ? [] : ["o: Double"];
  const selfJni = owner == null ? "" : "D";
  switch (slot.kind) {
    case "construct": {
      const { params, descriptors, lines, labels } = decodeArguments(
        slot.owner.constructor,
        false,
        null,
        false,
      );
      const head = lines.map((line) => `    ${line}\n`).join("");
      const type = slot.owner.name;
      return {
        signature: `(${descriptors.join("")})D`,
        thunk: thunk(
          index,
          params,
          ": Double",
          `${head}    return nativeSend(${type}(${labels.join(", ")}))`,
        ),
      };
    }
    case "function": {
      return functionThunk(slot.member, index, owner?.name ?? null);
    }
    case "get": {
      const { type } = slot.member;
      const { returns, body } = result(
        type,
        `${target}${name(slot.member.name)}`,
      );
      return {
        signature: `(${selfJni})${jni(type)}`,
        thunk: thunk(index, self, returns, `    ${body}`),
      };
    }
    case "set": {
      const { type } = slot.member;
      const assign = `${target}${name(slot.member.name)}`;
      if (isDirect(type))
        return {
          signature: `(${selfJni}${jni(type)})V`,
          thunk: thunk(
            index,
            [...self, `value: ${jvm(type)}`],
            "",
            `    ${assign} = ${argument(type, "value")}`,
          ),
        };
      return {
        signature: `(${selfJni})V`,
        thunk: thunk(
          index,
          self,
          "",
          `    val r = nativeReader()\n    ${assign} = ${read(type)}`,
        ),
      };
    }
    default: {
      return { signature: "", thunk: null };
    }
  }
}

function signatureOf(member: FunctionMember): string {
  const params = member.params
    .filter((param) => !isSignal(param.type))
    .map(
      (param) =>
        `${name(param.name)}: ${isBorrowed(param.type, member) ? "java.nio.ByteBuffer" : kotlinType(param.type)}`,
    )
    .join(", ");
  const returns =
    member.returns.kind === "void" ? "" : `: ${kotlinType(member.returns)}`;
  return `abstract ${member.isAsync ? "suspend " : ""}fun ${name(member.name)}(${params})${returns}`;
}

function types(spec: Spec): Array<string> {
  const out: Array<string> = Array.from(
    spec.enums,
    (item) =>
      `${comment(item.doc)}enum class ${item.name}(val value: String) {\n${item.values
        .map(
          (value) => `  ${pascal(value) || "Empty"}(${JSON.stringify(value)})`,
        )
        .join(",\n")},\n}`,
  );
  const variantOf = new Map<string, { union: string; index: number }>();
  for (const union of spec.unions)
    for (const [index, variant] of union.variants.entries())
      variantOf.set(variant.record, { union: union.name, index });
  for (const record of spec.records) {
    const variant = variantOf.get(record.name);
    const fields = record.fields
      .map(
        (field) =>
          `${comment(field.doc, "  ")}  val ${name(field.name)}: ${kotlinType(field.type)}${field.type.kind === "optional" ? " = null" : ""},`,
      )
      .join("\n");
    const writes = record.fields
      .map((field) => `    ${write(field.type, `this.${name(field.name)}`)}`)
      .join("\n");
    const reads = record.fields
      .map((field) => `${name(field.name)} = ${read(field.type)}`)
      .join(", ");
    const supertypes = variant == null ? "NativeRecord" : variant.union;
    const tag =
      variant == null
        ? ""
        : `\n  override val nativeTag: Int get() = ${variant.index}\n`;
    const head =
      record.fields.length === 0
        ? `class ${record.name} : ${supertypes} {`
        : `data class ${record.name}(\n${fields}\n) : ${supertypes} {`;
    out.push(
      `${comment(record.doc)}${head}${tag}\n  override fun write(w: NativeWriter) {\n${writes}\n  }\n\n  companion object {\n    fun read(r: NativeReader): ${record.name} = ${record.name}(${reads})\n  }\n}`,
    );
  }
  for (const union of spec.unions)
    out.push(
      `${comment(union.doc)}sealed interface ${union.name} : NativeRecord {\n  val nativeTag: Int\n\n  fun writeTagged(w: NativeWriter) {\n    w.u8(nativeTag)\n    write(w)\n  }\n\n  companion object {\n    fun read(r: NativeReader): ${union.name} =\n      when (r.u8()) {\n${union.variants
        .map(
          (variant, index) => `        ${index} -> ${variant.record}.read(r)`,
        )
        .join(
          "\n",
        )}\n        else -> throw DOMException.data(${JSON.stringify(`${union.name} has no such ${union.tag}`)})\n      }\n  }\n}`,
    );
  return out;
}

function changer(property: PropertyMember, index: number): string {
  return `${comment(property.doc, "  ")}  fun ${property.name}DidChange() {\n    nativeLatest { nativePost(${index}, null) }\n  }`;
}

function nullable(type: string): string {
  return type.endsWith("?") ? type : `${type}?`;
}

function emitter(slot: OwnedSlot["slot"], index: number): string {
  if (slot.kind === "observe") return changer(slot.member, index);
  if (slot.kind !== "event") return "";
  const { member } = slot;
  const method = `emit${pascal(member.name)}`;
  const isAnswered = member.result.kind !== "void";
  const returns = isAnswered ? `: ${nullable(kotlinType(member.result))}` : "";
  const emit = `${isAnswered ? "nativeEmit" : "nativePost"}(${index}, ${member.detail.kind === "void" ? "null" : "w"})`;
  const send = isAnswered
    ? `return nativeAnswer(${emit}) { r -> ${read(member.result, "r")} }`
    : emit;
  return member.detail.kind === "void"
    ? `${comment(member.doc, "  ")}  fun ${method}()${returns} {\n    ${send}\n  }`
    : `${comment(member.doc, "  ")}  fun ${method}(detail: ${kotlinType(member.detail)})${returns} {\n    val w = nativeWriter()\n    try {\n      ${write(member.detail, "detail")}\n    } catch (error: Exception) {\n      nativeFailed(error)\n      return${isAnswered ? " null" : ""}\n    }\n    ${send}\n  }`;
}

function declarations(
  type: string,
  members: Array<Member>,
  slots: Array<{ slot: OwnedSlot; index: number }>,
): { body: Array<string>; observable: string | null } {
  const body: Array<string> = [];
  for (const member of members) {
    if (member.kind === "function")
      body.push(`${comment(member.doc, "  ")}  ${signatureOf(member)}`);
    else if (member.kind === "property")
      body.push(
        `${comment(member.doc, "  ")}  abstract ${member.isReadonly ? "val" : "var"} ${name(member.name)}: ${kotlinType(member.type)}`,
      );
  }
  const events = members.filter(
    (member) =>
      member.kind === "event" ||
      (member.kind === "property" && member.isObserved),
  );
  if (events.length === 0) return { body, observable: null };
  body.push(
    `  open fun observe(member: ${type}Observable, active: Boolean) {}`,
  );
  for (const { slot, index } of slots) {
    const code = emitter(slot.slot, index);
    if (code !== "") body.push(code);
  }
  return {
    body,
    observable: `enum class ${type}Observable {\n${events.map((member) => `  ${pascal(member.name)},`).join("\n")}\n}`,
  };
}

const RUNTIME_IMPORTS =
  "import dev.nativium.BlobRef\nimport dev.nativium.DOMException\nimport dev.nativium.JSFunction\nimport dev.nativium.JSONValue\nimport dev.nativium.NativeModule\nimport dev.nativium.NativeNode\nimport dev.nativium.NativeObject\nimport dev.nativium.NativeReader\nimport dev.nativium.NativeRecord\nimport dev.nativium.NativeResult\nimport dev.nativium.NativeSurface\nimport dev.nativium.NativeViewInstance\nimport dev.nativium.NativeWriter\nimport dev.nativium.nativeEnum\nimport kotlinx.coroutines.flow.Flow";
const VIEW_IMPORTS =
  "import android.content.Context\nimport kotlinx.coroutines.Dispatchers\nimport kotlinx.coroutines.withContext";
const COMPOSE_IMPORTS =
  "import androidx.compose.runtime.Composable\nimport androidx.compose.runtime.getValue\nimport androidx.compose.runtime.mutableStateOf\nimport androidx.compose.runtime.setValue\nimport androidx.compose.ui.platform.AbstractComposeView\nimport androidx.compose.ui.platform.ViewCompositionStrategy\nimport dev.nativium.NativeSizing\nimport dev.nativium.NativeStyle\nimport dev.nativium.NativeStyled\nimport dev.nativium.compose.NativeCompose\nimport dev.nativium.compose.ProvideNativeStyle";

function implementationName(
  type: string,
  namespace: string | undefined,
): string {
  return namespace == null ? type : kotlinName(`${namespace}.${type}`);
}

function viewParts(spec: Spec, namespace: string | undefined): Array<string> {
  const { view, type, android: implementer } = spec;
  if (view == null || implementer == null) return [];
  const implementation = implementationName(implementer.type, namespace);
  const props = `${type}Props`;
  const size = `${type}Size`;
  const instance = view.instance;
  const isCompose = implementer.kind === "compose";
  const missing = JSON.stringify(`the ${spec.name} view isn't mounted`);
  const flags = view.props.map(
    (prop, index) =>
      `  val ${name(prop.name)}: Boolean get() = bits and ${1 << index} != 0`,
  );
  const events = view.events.map((event) => {
    const hasDetail = event.detail.kind !== "void";
    const param = hasDetail ? `detail: ${kotlinType(event.detail)}` : "";
    const returns =
      event.result.kind === "void"
        ? ""
        : `: ${nullable(kotlinType(event.result))}`;
    return `${comment(event.doc, "  ")}  fun ${name(event.name)}(${param})${returns} = instance.emit${pascal(event.name)}(${hasDetail ? "detail" : ""})`;
  });
  const methodSignature = (
    method: FunctionMember,
    leading: Array<string>,
  ): string => {
    const params = [
      ...leading,
      ...method.params.map(
        (param) =>
          `${name(param.name)}: ${isBorrowed(param.type, method) ? "java.nio.ByteBuffer" : kotlinType(param.type)}`,
      ),
    ].join(", ");
    const returns =
      method.returns.kind === "void" ? "" : `: ${kotlinType(method.returns)}`;
    return `${method.isAsync ? "suspend " : ""}fun ${name(method.name)}(${params})${returns}`;
  };
  const context = [`props: ${props}`, `events: ${type}Events`];
  const forwarded = view.methods.map((method) => {
    const labels = method.params.map((param) => name(param.name));
    const call = isCompose
      ? `content.${name(method.name)}(${["mounted().props", "events", ...labels].join(", ")})`
      : `mounted().${name(method.name)}(${labels.join(", ")})`;
    const body = method.isAsync
      ? `withContext(Dispatchers.Main.immediate) { ${call} }`
      : call;
    return `  override ${methodSignature(method, [])} = ${body}`;
  });
  const viewType = isCompose ? `${type}Compose` : implementation;
  const apply = isCompose
    ? "      current.props = props"
    : `      current.update(props, ${type}Changes(changed))`;
  const create = isCompose
    ? `pool.removeLastOrNull()?.takeIf { it.context === nativeContext() }?.also {\n        it.events = events\n        it.props = props\n      } ?: ${type}Compose(nativeContext(), content, events, props)`
    : `${implementation}(nativeContext(), events).also { it.update(props, ${type}Changes.All) }`;
  const out = [
    `@JvmInline\nvalue class ${type}Changes(val bits: Int) {\n${flags.join("\n")}\n\n  companion object {\n    val All = ${type}Changes(${2 ** view.props.length - 1})\n  }\n}`,
    `class ${type}Events internal constructor(internal val instance: ${instance}) {\n${[...events, "  fun invalidateSize() = instance.invalidateSize()"].join("\n\n")}\n}`,
  ];
  if (isCompose)
    out.push(
      `${comment(spec.doc)}interface ${type}ContentSpec {\n${[`  @Composable\n  fun Content(${context.join(", ")})`, ...view.methods.map((method) => `${comment(method.doc, "  ")}  ${methodSignature(method, context)}`)].join("\n\n")}\n}`,
      `private class ${type}Compose(\n  context: Context,\n  private val content: ${type}ContentSpec,\n  events: ${type}Events,\n  props: ${props},\n) : AbstractComposeView(context), NativeStyled, NativeSizing {\n  var props by mutableStateOf(props)\n  var events by mutableStateOf(events)\n  private var style by mutableStateOf(NativeStyle())\n  private val host = NativeCompose.of(context)\n\n  init {\n    setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)\n    setParentCompositionContext(host.recomposer)\n  }\n\n  override fun nativeStyle(style: NativeStyle) {\n    this.style = style\n  }\n\n  override fun nativeMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) = host.measure(this, widthMeasureSpec, heightMeasureSpec)\n\n  @Composable\n  override fun Content() {\n    ProvideNativeStyle(style) { content.Content(props, events) }\n  }\n}`,
    );
  else
    out.push(
      `${comment(spec.doc)}interface ${type}ViewSpec {\n${[`  fun update(props: ${props}, changed: ${type}Changes)`, "  fun close() {}", ...view.methods.map((method) => `${comment(method.doc, "  ")}  ${methodSignature(method, [])}`)].join("\n\n")}\n}`,
    );
  out.push(
    `class ${type}ViewModule : ${type}Spec()`,
    `class ${instance}(private val node: Int, @Suppress("UNUSED_PARAMETER") props: ${props}) : ${instance}Spec(), NativeViewInstance {\n  private val events = ${type}Events(this)\n${isCompose ? `  private val content: ${type}ContentSpec = ${implementation}\n` : ""}  private var view: ${viewType}? = null\n\n  override fun update(changed: Int, props: ${props}) {\n    val current = view\n    if (current != null) {\n${apply}\n    } else {\n      val created = ${create}\n      view = created\n      nativeEmbed(created, node) { invalidateSize() }\n    }\n  }\n\n  override fun close() {\n${isCompose ? "" : "    view?.close()\n"}    nativeEmbed(null, node) {}\n${isCompose ? "    view?.let { if (pool.size < 8) pool.add(it) }\n" : ""}    view = null\n  }\n\n  internal fun invalidateSize() {\n    emitResize(measured())\n  }\n\n  private fun measured(): ${size} {\n    val current = view ?: return ${size}(0.0, 0.0)\n    val (width, height) = nativeMeasure(current)\n    return ${size}(width, height)\n  }\n\n  private fun mounted(): ${viewType} = view ?: throw DOMException.invalidState(${missing})${forwarded.length > 0 ? `\n\n${forwarded.join("\n\n")}` : ""}${isCompose ? `\n\n  private companion object {\n    val pool = ArrayList<${type}Compose>()\n  }` : ""}\n}`,
  );
  return out;
}

export function generateComposeSupport(): string {
  return `// Generated by Nativium. Edits are overwritten.\npackage ${COMPOSE_PACKAGE}\n\nimport android.animation.ValueAnimator\nimport android.content.Context\nimport android.content.ContextWrapper\nimport android.content.res.Configuration\nimport android.os.Handler\nimport android.os.Looper\nimport android.view.Choreographer\nimport androidx.compose.runtime.BroadcastFrameClock\nimport androidx.compose.runtime.Composable\nimport androidx.compose.runtime.CompositionLocalProvider\nimport androidx.compose.runtime.Recomposer\nimport androidx.compose.runtime.remember\nimport androidx.compose.runtime.snapshots.Snapshot\nimport androidx.compose.runtime.staticCompositionLocalOf\nimport androidx.compose.ui.MotionDurationScale\nimport androidx.compose.ui.platform.AbstractComposeView\nimport androidx.compose.ui.platform.LocalConfiguration\nimport androidx.compose.ui.platform.LocalDensity\nimport androidx.compose.ui.unit.Density\nimport androidx.lifecycle.Lifecycle\nimport androidx.lifecycle.LifecycleEventObserver\nimport androidx.lifecycle.LifecycleOwner\nimport dev.nativium.NativeStyle\nimport java.util.WeakHashMap\nimport kotlin.coroutines.CoroutineContext\nimport kotlinx.coroutines.CoroutineDispatcher\nimport kotlinx.coroutines.CoroutineScope\nimport kotlinx.coroutines.CoroutineStart\nimport kotlinx.coroutines.launch\n\nval LocalNativeStyle = staticCompositionLocalOf { NativeStyle() }\n\n@Composable\nfun ProvideNativeStyle(style: NativeStyle, content: @Composable () -> Unit) {\n  val configuration = LocalConfiguration.current\n  val density = LocalDensity.current.density\n  val night = if (style.isDark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO\n  val themed = remember(configuration, night) {\n    Configuration(configuration).apply { uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or night }\n  }\n  val scaled = remember(density, style.fontScale) { Density(density, style.fontScale) }\n  CompositionLocalProvider(\n    LocalConfiguration provides themed,\n    LocalDensity provides scaled,\n    LocalNativeStyle provides style,\n    content = content,\n  )\n}\n\nclass NativeCompose private constructor(lifecycle: Lifecycle) :\n  CoroutineDispatcher(), LifecycleEventObserver, Choreographer.FrameCallback {\n  private val main = Handler(Looper.getMainLooper())\n  private val tasks = ArrayDeque<Runnable>()\n  private val clock = BroadcastFrameClock { main.post(::schedule) }\n  private val motion = object : MotionDurationScale {\n    override val scaleFactor: Float get() = ValueAnimator.getDurationScale()\n  }\n  private var isStarted = false\n  private var isScheduled = false\n  private var time = 0L\n  val recomposer = Recomposer(this + motion)\n\n  init {\n    CoroutineScope(this + clock + motion).launch(start = CoroutineStart.UNDISPATCHED) {\n      recomposer.runRecomposeAndApplyChanges()\n    }\n    lifecycle.addObserver(this)\n  }\n\n  override fun dispatch(context: CoroutineContext, block: Runnable) {\n    val isFirst = synchronized(tasks) {\n      tasks.addLast(block)\n      tasks.size == 1\n    }\n    if (isFirst) main.post(::drain)\n  }\n\n  override fun onStateChanged(source: LifecycleOwner, event: Lifecycle.Event) {\n    when (event) {\n      Lifecycle.Event.ON_START -> {\n        isStarted = true\n        schedule()\n      }\n      Lifecycle.Event.ON_STOP -> isStarted = false\n      Lifecycle.Event.ON_DESTROY -> {\n        hosts.remove(source.lifecycle)\n        recomposer.cancel()\n      }\n      else -> Unit\n    }\n  }\n\n  override fun doFrame(frameTimeNanos: Long) {\n    isScheduled = false\n    frame(frameTimeNanos)\n  }\n\n  fun measure(view: AbstractComposeView, widthMeasureSpec: Int, heightMeasureSpec: Int) {\n    Snapshot.sendApplyNotifications()\n    drain()\n    if (clock.hasAwaiters) frame(System.nanoTime())\n    (view.getChildAt(0) ?: view).requestLayout()\n    view.measure(widthMeasureSpec, heightMeasureSpec)\n  }\n\n  private fun schedule() {\n    if (isScheduled || !isStarted || !clock.hasAwaiters) return\n    isScheduled = true\n    Choreographer.getInstance().postFrameCallback(this)\n  }\n\n  private fun frame(timeNanos: Long) {\n    time = maxOf(time, timeNanos)\n    clock.sendFrame(time)\n    drain()\n  }\n\n  private fun drain() {\n    while (true) (synchronized(tasks) { tasks.removeFirstOrNull() } ?: return).run()\n  }\n\n  companion object {\n    private val hosts = WeakHashMap<Lifecycle, NativeCompose>()\n\n    fun of(context: Context): NativeCompose {\n      val owner = generateSequence(context) { (it as? ContextWrapper)?.baseContext }.firstNotNullOf { it as? LifecycleOwner }\n      return hosts.getOrPut(owner.lifecycle) { NativeCompose(owner.lifecycle) }\n    }\n  }\n}\n`;
}

export function generateKotlin(
  spec: Spec,
  source: string,
  namespace?: string,
): string {
  const { type } = spec;
  const slots = allSlots(spec).map((slot, index) => ({ slot, index }));
  const module = declarations(
    type,
    spec.members,
    slots.filter(({ slot }) => slot.owner == null),
  );
  const signatures: Array<string> = [];
  const thunks: Array<string> = [];
  const observed: Array<string> = [];
  for (const { slot, index } of slots) {
    const { signature, thunk: code } = slotThunk(slot, index);
    signatures.push(JSON.stringify(signature));
    if (code != null) thunks.push(code);
    if (slot.slot.kind !== "event" && slot.slot.kind !== "observe") continue;
    const target = slot.owner == null ? type : slot.owner.name;
    const call = `observe(${target}Observable.${pascal(slot.slot.member.name)}, active)`;
    observed.push(
      slot.owner == null
        ? `      ${index} -> ${call}`
        : `      ${index} -> nativeObject<${target}Spec>(target)?.${call}`,
    );
  }
  const body = [
    ...module.body,
    `  final override val nativeSignatures: Array<String> = arrayOf(${signatures.join(", ")})`,
  ];
  if (observed.length > 0)
    body.push(
      `  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {\n    when (slot) {\n${observed.join("\n")}\n    }\n  }`,
    );
  body.push(...thunks);
  const parts = [
    `// Generated from ${source} by Nativium. Edits are overwritten.\npackage ${kotlinName(namespace ?? KOTLIN_PACKAGE)}`,
    [
      RUNTIME_IMPORTS,
      ...(spec.view == null ? [] : [VIEW_IMPORTS]),
      ...(spec.android?.kind === "compose" ? [COMPOSE_IMPORTS] : []),
    ].join("\n"),
    ...types(spec),
  ];
  if (module.observable != null) parts.push(module.observable);
  parts.push(
    `${comment(spec.doc)}abstract class ${type}Spec : NativeModule(${JSON.stringify(spec.name)}, ${JSON.stringify(spec.hash)}${spec.workers ? ", workers = true" : ""}) {\n${body.join("\n\n")}\n}`,
  );
  for (const owner of spec.classes) {
    const declared = declarations(
      owner.name,
      owner.members,
      slots.filter(({ slot }) => slot.owner === owner),
    );
    if (declared.observable != null) parts.push(declared.observable);
    parts.push(
      `${comment(owner.doc)}abstract class ${owner.name}Spec : NativeObject() {\n${[`  final override val nativeModuleName: String = ${JSON.stringify(spec.name)}`, ...declared.body].join("\n\n")}\n}`,
    );
  }
  parts.push(...viewParts(spec, namespace));
  return `${parts.join("\n\n")}\n`;
}

export function kotlinHeader(namespace: string): string {
  return `@file:Suppress("unused")\n\npackage ${kotlinName(namespace)}\n\n${RUNTIME_IMPORTS}\nimport dev.nativium.registerNativeModules`;
}

export function kotlinReferences(
  spec: Spec,
  index: number,
  namespace: string,
): { checks: Array<Reference>; create: string } {
  const { type, android } = spec;
  if (android == null) return { checks: [], create: "" };
  const subject = named(spec, android, "Android");
  const implementation = implementationName(android.type, namespace);
  const checks: Array<Reference> = [];
  if (android.kind === "module")
    checks.push({
      subject,
      rule: `a class that extends ${type}Spec() and takes no arguments`,
      code: `private fun module${index}(): ${type}Spec = ${implementation}()`,
    });
  else if (android.kind === "compose")
    checks.push({
      subject,
      rule: `an object that implements ${type}ContentSpec`,
      code: `private fun content${index}(): ${type}ContentSpec = ${implementation}`,
    });
  else
    for (const [name, result] of [
      ["view", "android.view.View"],
      ["spec", `${type}ViewSpec`],
    ] as const)
      checks.push({
        subject,
        rule: `a View subclass that implements ${type}ViewSpec and takes (context: Context, events: ${type}Events)`,
        code: `private fun ${name}${index}(context: android.content.Context, events: ${type}Events): ${result} = ${implementation}(context, events)`,
      });
  for (const [each, owner] of spec.classes.entries()) {
    if (owner.isView === true) continue;
    const params = owner.constructor
      .map((param) => `${name(param.name)}: ${kotlinType(param.type)}`)
      .join(", ");
    checks.push({
      subject: declared(owner, "Android"),
      rule: `a class that extends ${owner.name}Spec() and takes ${params === "" ? "no arguments" : `(${params})`}`,
      code: `private fun class${index}x${each}(${params}): ${owner.name}Spec = ${owner.name}(${owner.constructor.map((param) => name(param.name)).join(", ")})`,
    });
  }
  return {
    checks,
    create:
      android.kind === "module" ? `module${index}()` : `${type}ViewModule()`,
  };
}
