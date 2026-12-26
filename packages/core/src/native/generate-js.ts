import type {
  ClassSpec,
  FunctionMember,
  OwnedSlot,
  Param,
  ParsedSpec,
  Spec,
  SpecType,
} from "./spec.ts";
import { allSlots } from "./spec.ts";

export function isDeferred(member: FunctionMember): boolean {
  return member.isAsync || member.returns.kind === "stream";
}

export function objectOf(type: SpecType): string | null {
  const inner = type.kind === "optional" ? type.inner : type;
  return inner.kind === "object" ? inner.name : null;
}

export function isDirect(type: SpecType, isAsync = false): boolean {
  if (objectOf(type) != null) return true;
  switch (type.kind) {
    case "number":
    case "int":
    case "boolean":
    case "string":
    case "enum":
    case "callback": {
      return true;
    }
    case "buffer": {
      return !isAsync;
    }
    default: {
      return false;
    }
  }
}

export function isDirectResult(type: SpecType): boolean {
  return type.kind === "void" || (type.kind !== "buffer" && isDirect(type));
}

function isConverted(spec: Spec, type: SpecType): boolean {
  const seen = new Set<string>();
  const pending = [type];
  let next = pending.pop();
  while (next != null) {
    switch (next.kind) {
      case "int":
      case "enum":
      case "union":
      case "element":
      case "node": {
        return true;
      }
      case "optional": {
        pending.push(next.inner);
        break;
      }
      case "array": {
        pending.push(next.item);
        break;
      }
      case "map": {
        pending.push(next.value);
        break;
      }
      case "record": {
        if (seen.has(next.name)) break;
        seen.add(next.name);
        const { name } = next;
        const fields =
          spec.records.find((each) => each.name === name)?.fields ?? [];
        for (const field of fields) pending.push(field.type);
        break;
      }
      default:
    }
    next = pending.pop();
  }
  return false;
}

function checksOf(
  spec: Spec,
  types: Array<SpecType>,
): { checks?: Array<number> } {
  const checks = [...types.entries()]
    .filter(([, type]) => isConverted(spec, type))
    .map(([index]) => index);
  return checks.length === 0 ? {} : { checks };
}

const locals = { next: 0 };

function local(): string {
  locals.next += 1;
  return `x${locals.next}`;
}

export function encode(type: SpecType, value: string, w = "w"): string {
  switch (type.kind) {
    case "number": {
      return `${w}.f64(${value});`;
    }
    case "int": {
      return `${w}.i32(${value});`;
    }
    case "bigint": {
      return `${w}.i64(${value});`;
    }
    case "boolean": {
      return `${w}.bool(${value});`;
    }
    case "string": {
      return `${w}.str(${value});`;
    }
    case "void": {
      return "";
    }
    case "unknown": {
      return `${w}.json(${value});`;
    }
    case "date": {
      return `${w}.f64(${value}.getTime());`;
    }
    case "url": {
      return `${w}.str(String(${value}));`;
    }
    case "buffer": {
      return `${w}.buf(${value});`;
    }
    case "blob":
    case "file": {
      return `${w}.${type.kind}(${value});`;
    }
    case "object": {
      return `${w}.obj(${value});`;
    }
    case "element":
    case "node": {
      return `${w}.node(${value});`;
    }
    case "enum": {
      return `${w}.u8(${w}.index(${type.name}$, ${value}));`;
    }
    case "record":
    case "union": {
      return `e$${type.name}(${w}, ${value});`;
    }
    case "array": {
      const item = local();
      return `${w}.arr(${value}, (${w}, ${item}) => { ${encode(type.item, item, w)} });`;
    }
    case "map": {
      const item = local();
      return `${w}.dict(${value}, (${w}, ${item}) => { ${encode(type.value, item, w)} });`;
    }
    case "optional": {
      const item = local();
      return `${w}.opt(${value}, (${w}, ${item}) => { ${encode(type.inner, item, w)} });`;
    }
    default: {
      return `${w}.bad();`;
    }
  }
}

export function decode(type: SpecType, r = "r"): string {
  switch (type.kind) {
    case "number": {
      return `${r}.f64()`;
    }
    case "int": {
      return `${r}.i32()`;
    }
    case "bigint": {
      return `${r}.i64()`;
    }
    case "boolean": {
      return `${r}.bool()`;
    }
    case "string": {
      return `${r}.str()`;
    }
    case "void": {
      return "undefined";
    }
    case "unknown": {
      return `${r}.json()`;
    }
    case "date": {
      return `new Date(${r}.f64())`;
    }
    case "url": {
      return `new URL(${r}.str())`;
    }
    case "buffer": {
      return `${r}.buf(${JSON.stringify(type.view)})`;
    }
    case "blob":
    case "file": {
      return `${r}.${type.kind}()`;
    }
    case "object": {
      return `${r}.obj(${JSON.stringify(type.name)})`;
    }
    case "enum": {
      return `${type.name}$[${r}.u8()]`;
    }
    case "record":
    case "union": {
      return `d$${type.name}(${r})`;
    }
    case "array": {
      return `${r}.arr((${r}) => ${decode(type.item, r)})`;
    }
    case "map": {
      return `${r}.dict((${r}) => ${decode(type.value, r)})`;
    }
    case "optional": {
      return `${r}.opt((${r}) => ${decode(type.inner, r)}, ${type.isNull ? "null" : "undefined"})`;
    }
    default: {
      return `${r}.bad()`;
    }
  }
}

function types(spec: Spec): Array<string> {
  const lines: Array<string> = Array.from(
    spec.enums,
    (item) => `const ${item.name}$ = ${JSON.stringify(item.values)};`,
  );
  for (const record of spec.records) {
    const writes = record.fields
      .map((field) => encode(field.type, `v[${JSON.stringify(field.name)}]`))
      .join(" ");
    lines.push(
      `function e$${record.name}(w, v) { ${writes} }`,
      `function d$${record.name}(r) { const o = {}; ${record.fields
        .map((field) =>
          field.type.kind === "optional" && !field.type.isNull
            ? `{ const x = ${decode(field.type)}; if (x !== undefined) o[${JSON.stringify(field.name)}] = x; }`
            : `o[${JSON.stringify(field.name)}] = ${decode(field.type)};`,
        )
        .join(" ")} return o; }`,
    );
  }
  for (const union of spec.unions) {
    const tag = JSON.stringify(union.tag);
    lines.push(
      `function e$${union.name}(w, v) { switch (v[${tag}]) { ${union.variants
        .map(
          (variant, index) =>
            `case ${JSON.stringify(variant.value)}: w.u8(${index}); e$${variant.record}(w, v); return;`,
        )
        .join(
          " ",
        )} default: throw new TypeError(${JSON.stringify(`${union.name}.${union.tag} must be `)} + ${JSON.stringify(union.variants.map((variant) => variant.value).join(", "))}); } }`,
      `function d$${union.name}(r) { switch (r.u8()) { ${union.variants
        .map(
          (variant, index) =>
            `case ${index}: return { ${tag}: ${JSON.stringify(variant.value)}, ...d$${variant.record}(r) };`,
        )
        .join(" ")} default: return r.bad(); } }`,
    );
  }
  return lines;
}

function settle(type: SpecType): string {
  if (type.kind === "enum") return `(v) => ${type.name}$[v]`;
  const object = objectOf(type);
  if (object != null) return `(v) => n.object(v, ${JSON.stringify(object)})`;
  if (isDirectResult(type)) return "null";
  return `(v) => n.decode(v, (r) => ${decode(type)})`;
}

function result(type: SpecType, call: string): string {
  if (type.kind === "void") return `void ${call}`;
  if (type.kind === "enum") return `${type.name}$[${call}]`;
  const object = objectOf(type);
  if (object != null) return `n.object(${call}, ${JSON.stringify(object)})`;
  if (isDirectResult(type)) return call;
  return `n.read(${call}, (r) => ${decode(type)})`;
}

function empty(type: SpecType): string {
  if (objectOf(type) != null) return "0";
  switch (type.kind) {
    case "number":
    case "int":
    case "enum": {
      return "0";
    }
    case "boolean": {
      return "false";
    }
    case "string": {
      return '""';
    }
    default: {
      return "n.none";
    }
  }
}

function callbackArgument(type: SpecType, name: string): string {
  if (type.kind !== "callback") return name;
  const [param] = type.params;
  const decoder = param == null ? "null" : `(r) => ${decode(param.type)}`;
  const encoder =
    type.returns.kind === "void"
      ? "null"
      : `(w, v) => { ${encode(type.returns, "v")} }`;
  return `n.callback(${name}, ${decoder}, ${encoder})`;
}

function argumentsOf(
  params: Array<Param>,
  isDeferredCall: boolean,
  owner: ClassSpec | null,
): {
  list: string;
  direct: Array<string>;
  prefix: string;
  isWritten: boolean;
  signal: string;
  guard: (body: string) => string;
} {
  const names = params.map((_, index) => `a${index}`);
  const direct: Array<string> = owner == null ? [] : ["o"];
  const checks: Array<string> = [];
  const writes: Array<string> = [];
  let signal = "";
  let hasCallback = false;
  for (const [index, param] of params.entries()) {
    const name = names[index] ?? "";
    const type = param.type.kind === "optional" ? param.type.inner : param.type;
    if (type.kind === "signal") signal = `, ${name}`;
    else if (type.kind === "callback") {
      hasCallback = true;
      direct.push(callbackArgument(type, name));
    } else if (isDirect(param.type, isDeferredCall)) {
      const value = directValue(param.type, name);
      if (hasCallback && value !== name) {
        checks.push(`const b${index} = ${value};`);
        direct.push(`b${index}`);
      } else direct.push(value);
    } else writes.push(encode(param.type, name));
  }
  const isGuarded =
    writes.length > 0 ||
    checks.length > 0 ||
    params.some(({ type }) => type.kind === "int" || type.kind === "enum");
  return {
    list: [...(owner == null ? [] : ["o"]), ...names].join(", "),
    direct,
    prefix: checks.map((check) => `${check} `).join("") + written(writes),
    isWritten: writes.length > 0,
    signal,
    guard: (body) =>
      isGuarded ? guarded(body, `[${names.join(", ")}]`) : body,
  };
}

function written(writes: Array<string>): string {
  return writes.length === 0
    ? ""
    : `const w = n.w(); ${writes.join(" ")} n.sent(w); `;
}

function isRead(type: SpecType): boolean {
  return objectOf(type) == null && !isDirectResult(type);
}

function guarded(body: string, args: string): string {
  return `try { ${body} } catch (x) { n.fail(x, id, ${args}); }`;
}

function functionMake(
  member: FunctionMember,
  owner: ClassSpec | null,
  isView: boolean,
): string {
  const { returns } = member;
  const isDeferredCall = isDeferred(member);
  const { list, direct, prefix, isWritten, signal, guard } = argumentsOf(
    member.params,
    isDeferredCall,
    owner,
  );
  if (isDeferredCall) {
    const args = ["id", "c", ...direct].join(", ");
    const start = `(c) => { ${guard(`${prefix}h.nativeCall(${args});`)} }`;
    return returns.kind === "stream"
      ? `(n, id) => { const h = n.h; return (${list}) => n.stream(${start}, ${settle(returns.item)}${signal}); }`
      : `(n, id) => { const h = n.h; return (${list}) => n.async(${start}, ${settle(returns)}${signal}); }`;
  }
  const args = ["id", ...direct].join(", ");
  const call = `h.nativeCall(${args})`;
  const hasEmpty = isView && returns.kind !== "void";
  const body = result(
    returns,
    hasEmpty ? `${call} ?? ${empty(returns)}` : call,
  );
  const ready = !isWritten && isRead(returns) ? "n.ready(); " : "";
  return `(n, id) => { const h = n.h; return (${list}) => { ${guard(`${prefix}${ready}return ${body};`)} }; }`;
}

function directValue(type: SpecType, value: string): string {
  if (type.kind === "enum") return `n.index(${type.name}$, ${value})`;
  if (type.kind === "int") return `n.int(${value})`;
  return objectOf(type) == null ? value : `n.handle(${value})`;
}

function make(spec: Spec, { slot, owner }: OwnedSlot): string {
  const o = owner == null ? "" : "o";
  const self = owner == null ? "" : ", o";
  switch (slot.kind) {
    case "function": {
      const isView = owner != null && owner.name === spec.view?.instance;
      return functionMake(slot.member, owner, isView);
    }
    case "construct": {
      const { list, direct, prefix, guard } = argumentsOf(
        slot.owner.constructor,
        false,
        null,
      );
      return `(n, id) => { const h = n.h; return (${list}) => { ${guard(`${prefix}return h.nativeCall(${["id", ...direct].join(", ")});`)} }; }`;
    }
    case "get": {
      const { type } = slot.member;
      const body = result(type, `h.nativeCall(id${self})`);
      return `(n, id) => { const h = n.h; return (${o}) => ${isRead(type) ? `{ n.ready(); return ${body}; }` : body}; }`;
    }
    case "set": {
      const { type } = slot.member;
      const isPlain =
        isDirect(type) && type.kind !== "int" && type.kind !== "enum";
      const body = isDirect(type)
        ? `h.nativeCall(id${self}, ${directValue(type, "v")});`
        : `${written([encode(type, "v")])}h.nativeCall(id${self});`;
      return `(n, id) => { const h = n.h; return (${o}${self === "" ? "" : ", "}v) => { ${isPlain ? body : guarded(body, "[v]")} }; }`;
    }
    case "event": {
      const { detail, result: answer } = slot.member;
      const decoder = `(r) => ${decode(detail)}`;
      return answer.kind === "void"
        ? `{ decode: ${decoder} }`
        : `{ decode: ${decoder}, answer: (w, v) => { ${encode(answer, "v")} } }`;
    }
    default: {
      return "null";
    }
  }
}

function slotEntry(spec: Spec, owned: OwnedSlot): string {
  const { slot, owner } = owned;
  const of = owner == null ? "" : `,"owner":${JSON.stringify(owner.name)}`;
  if (slot.kind === "construct") {
    const { name, constructor: params } = slot.owner;
    const info = {
      k: "c",
      name,
      params,
      owner: name,
      ...checksOf(
        spec,
        params.map((param) => param.type),
      ),
    };
    return `${JSON.stringify(info).slice(0, -1)}, make: ${make(spec, owned)} }`;
  }
  const member = slot.member;
  if (slot.kind === "observe")
    return `{"k":"o","name":${JSON.stringify(member.name)}${of}}`;
  const kind = { function: "f", get: "g", set: "s", event: "e" }[slot.kind];
  const info: Record<string, unknown> = { k: kind, name: member.name };
  if (owner != null) info.owner = owner.name;
  if (member.kind === "function") {
    info.async = member.isAsync;
    info.params = member.params;
    info.returns = member.returns;
    info.requires = member.requires;
    Object.assign(
      info,
      checksOf(
        spec,
        member.params.map((param) => param.type),
      ),
    );
  } else if (member.kind === "property") {
    info.type = member.type;
    info.observed = member.isObserved;
    if (slot.kind === "set") Object.assign(info, checksOf(spec, [member.type]));
  } else {
    info.detail = member.detail;
    info.result = member.result;
  }
  const json = JSON.stringify(info, (key, value: unknown) =>
    key === "doc" ? undefined : value,
  ).slice(0, -1);
  return slot.kind === "event"
    ? `${json}, ...${make(spec, owned)} }`
    : `${json}, make: ${make(spec, owned)} }`;
}

export function descriptor(
  spec: Spec,
  isDev = true,
): { prelude: string; value: string } {
  locals.next = 0;
  const slots = allSlots(spec).map((slot) => slotEntry(spec, slot));
  const table = JSON.stringify(
    {
      enums: Object.fromEntries(
        spec.enums.map((item) => [item.name, item.values]),
      ),
      records: Object.fromEntries(
        spec.records.map((item) => [item.name, item.fields]),
      ),
      unions: Object.fromEntries(spec.unions.map((item) => [item.name, item])),
    },
    (key, value: unknown) => (key === "doc" ? undefined : value),
  );
  const define =
    spec.classes.length === 0
      ? ""
      : `, define: (k$, v$) => { switch (k$) { ${spec.classes.map((item) => `case ${JSON.stringify(item.name)}: ${item.name} = v$; break;`).join(" ")} } }`;
  const external =
    spec.externals.length === 0
      ? ""
      : `, external: { ${spec.externals.map((item) => `${JSON.stringify(item.name)}: () => ext$${item.name}`).join(", ")} }`;
  const view =
    spec.view == null
      ? ""
      : `, view: ${JSON.stringify({
          instance: spec.view.instance,
          props: spec.view.props.map(({ name, bindable, type }) => ({
            name,
            bindable,
            ...((type.kind === "optional" ? type.inner : type).kind ===
              "element" && { surface: true }),
          })),
          events: spec.view.events.map((event) => event.name),
          methods: spec.view.methods.map((method) => method.name),
        })}`;
  return {
    prelude: types(spec).join("\n"),
    value: `{ name: ${JSON.stringify(spec.name)}, hash: ${JSON.stringify(spec.hash)}, isDev: ${isDev}, permissions: ${JSON.stringify(spec.permissions)}${spec.workers ? ", workers: true" : ""}, types: ${table}${define}${external}${view}, slots: [\n  ${slots.join(",\n  ")}\n] }`,
  };
}

export function transformSpec(
  code: string,
  spec: ParsedSpec,
  environment: "native" | "web",
  isDev = true,
): string {
  const { prelude, value } = descriptor(spec, isDev);
  const { web } = spec.call;
  let imports = spec.externals
    .map(
      (item) =>
        `import { ${item.name} as ext$${item.name} } from ${JSON.stringify(item.source)};\n`,
    )
    .join("");
  let call = code.slice(spec.call.start, spec.call.end);
  if (web != null) {
    const start = web.start - spec.call.start;
    const end = web.end - spec.call.start;
    const source = code.slice(web.start, web.end);
    const target = /import\(\s*(["'][^"']+["'])\s*\)/.exec(source)?.[1];
    let replacement = "undefined";
    if (environment === "web" || isDev)
      if (target == null) replacement = source;
      else {
        imports += `import * as web$ from ${target};\n`;
        replacement = "web$";
      }
    call = call.slice(0, start) + replacement + call.slice(end);
  }
  const named = spec.call.name;
  call =
    call.slice(0, named.start - spec.call.start) +
    JSON.stringify(spec.name) +
    call.slice(named.end - spec.call.start);
  const close = call.lastIndexOf(")");
  const args = call.slice(0, close).trimEnd().replace(/,$/, "");
  const hasOptions = !/\(\s*["'][^"']*["']\s*$/.test(args);
  const edits = [
    ...spec.declared.map((range) => ({ ...range, text: "" })),
    {
      start: spec.call.start,
      end: spec.call.end,
      text: `${args}${hasOptions ? "" : ", {}"}, desc$())`,
    },
  ].toSorted((left, right) => right.start - left.start);
  let out = code;
  for (const { start, end, text } of edits)
    out = out.slice(0, start) + text + out.slice(end);
  const exports = spec.classes
    .map(
      (item) => `${item.isView === true ? "" : "export "}var ${item.name};\n`,
    )
    .join("");
  return `${imports}${out}\n${exports}${prelude}\nfunction desc$() {\n  return ${value};\n}\n`;
}
