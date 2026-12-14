use wasmtime::{
    ArrayType, ExternType, FieldType, FuncType, GlobalType, HeapType, MemoryType, Module,
    Mutability, RefType, StorageType, TableType, ValType,
};

fn quote(text: &str, out: &mut String) {
    out.push('"');
    for character in text.chars() {
        match character {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            control if (control as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", control as u32))
            }
            other => out.push(other),
        }
    }
    out.push('"');
}

fn is_char_array(array: &ArrayType) -> bool {
    let codes = ArrayType::new(
        array.engine(),
        FieldType::new(Mutability::Var, StorageType::I16),
    );
    ArrayType::eq(array, &codes)
}

fn heap_name(heap: &HeapType) -> &'static str {
    match heap {
        HeapType::Extern => "extern",
        HeapType::NoExtern => "noextern",
        HeapType::Func => "func",
        HeapType::ConcreteFunc(_) => "concrete-func",
        HeapType::NoFunc => "nofunc",
        HeapType::Any => "any",
        HeapType::Eq => "eq",
        HeapType::I31 => "i31",
        HeapType::Array => "array",
        HeapType::ConcreteArray(array) if is_char_array(array) => "i16-array",
        HeapType::ConcreteArray(_) => "concrete-array",
        HeapType::Struct => "struct",
        HeapType::ConcreteStruct(_) => "concrete-struct",
        HeapType::Exn => "exn",
        HeapType::NoExn => "noexn",
        HeapType::None => "none",
        _ => "other",
    }
}

pub fn val_type(ty: &ValType) -> String {
    match ty {
        ValType::I32 => "i32".into(),
        ValType::I64 => "i64".into(),
        ValType::F32 => "f32".into(),
        ValType::F64 => "f64".into(),
        ValType::V128 => "v128".into(),
        ValType::Ref(reference) => ref_type(reference),
    }
}

fn ref_type(reference: &RefType) -> String {
    let null = if reference.is_nullable() { "null " } else { "" };
    format!("ref {null}{}", heap_name(reference.heap_type()))
}

pub fn parse_val_type(text: &str) -> Option<ValType> {
    Some(match text {
        "i32" => ValType::I32,
        "i64" => ValType::I64,
        "f32" => ValType::F32,
        "f64" => ValType::F64,
        "v128" => ValType::V128,
        other => {
            let rest = other.strip_prefix("ref ")?;
            let (nullable, heap) = match rest.strip_prefix("null ") {
                Some(heap) => (true, heap),
                None => (false, rest),
            };
            let heap = match heap {
                "extern" => HeapType::Extern,
                "func" => HeapType::Func,
                "any" => HeapType::Any,
                "eq" => HeapType::Eq,
                "i31" => HeapType::I31,
                "struct" => HeapType::Struct,
                "array" => HeapType::Array,
                "exn" => HeapType::Exn,
                "none" => HeapType::None,
                "noextern" => HeapType::NoExtern,
                "nofunc" => HeapType::NoFunc,
                "noexn" => HeapType::NoExn,
                _ => return None,
            };
            ValType::Ref(RefType::new(nullable, heap))
        }
    })
}

fn list(types: impl Iterator<Item = ValType>, out: &mut String) {
    out.push('[');
    for (index, ty) in types.enumerate() {
        if index > 0 {
            out.push(',');
        }
        quote(&val_type(&ty), out);
    }
    out.push(']');
}

pub fn func_type(ty: &FuncType) -> String {
    let mut out = String::from("{\"params\":");
    list(ty.params(), &mut out);
    out.push_str(",\"results\":");
    list(ty.results(), &mut out);
    out.push('}');
    out
}

#[cfg(not(target_os = "ios"))]
fn write_leb(mut value: u64, out: &mut Vec<u8>) {
    loop {
        let byte = (value & 0x7f) as u8;
        value >>= 7;
        if value == 0 {
            out.push(byte);
            return;
        }
        out.push(byte | 0x80);
    }
}

#[cfg(not(target_os = "ios"))]
pub fn shared_memory_module(initial: u64, maximum: u64, index64: bool) -> Vec<u8> {
    let mut memory = vec![1, if index64 { 0x07 } else { 0x03 }];
    write_leb(initial, &mut memory);
    write_leb(maximum, &mut memory);
    let mut bytes = b"\0asm\x01\0\0\0".to_vec();
    for (id, body) in [(5, memory), (7, vec![1, 1, b'm', 2, 0])] {
        bytes.push(id);
        write_leb(body.len() as u64, &mut bytes);
        bytes.extend(body);
    }
    bytes
}

fn limits(minimum: u64, maximum: Option<u64>, index64: bool, out: &mut String) {
    out.push_str(&format!("\"minimum\":{minimum}"));
    if let Some(maximum) = maximum {
        out.push_str(&format!(",\"maximum\":{maximum}"));
    }
    out.push_str(&format!(
        ",\"address\":\"{}\"",
        if index64 { "i64" } else { "i32" }
    ));
}

pub fn memory_type(ty: &MemoryType) -> String {
    let mut out = String::from("{");
    limits(ty.minimum(), ty.maximum(), ty.is_64(), &mut out);
    out.push_str(&format!(",\"shared\":{}}}", ty.is_shared()));
    out
}

pub fn table_type(ty: &TableType) -> String {
    let mut out = String::from("{\"element\":");
    quote(&ref_type(ty.element()), &mut out);
    out.push(',');
    limits(ty.minimum(), ty.maximum(), ty.is_64(), &mut out);
    out.push('}');
    out
}

pub fn global_type(ty: &GlobalType) -> String {
    let mut out = String::from("{\"value\":");
    quote(&val_type(ty.content()), &mut out);
    out.push_str(&format!(
        ",\"mutable\":{}}}",
        ty.mutability() == Mutability::Var
    ));
    out
}

fn extern_type(ty: &ExternType) -> (&'static str, String) {
    match ty {
        ExternType::Func(func) => ("function", func_type(func)),
        ExternType::Memory(memory) => ("memory", memory_type(memory)),
        ExternType::Table(table) => ("table", table_type(table)),
        ExternType::Global(global) => ("global", global_type(global)),
        ExternType::Tag(tag) => ("tag", func_type(tag.ty())),
    }
}

fn leb(bytes: &[u8], position: &mut usize) -> Option<u64> {
    let mut result = 0u64;
    let mut shift = 0;
    loop {
        let byte = *bytes.get(*position)?;
        *position += 1;
        result |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Some(result);
        }
        shift += 7;
        if shift > 63 {
            return None;
        }
    }
}

fn import_offsets(bytes: &[u8]) -> Vec<u64> {
    for payload in wasmparser::Parser::new(0).parse_all(bytes) {
        if let Ok(wasmparser::Payload::ImportSection(reader)) = payload {
            return reader
                .into_imports_with_offsets()
                .map_while(Result::ok)
                .map(|(offset, _)| offset)
                .collect();
        }
    }
    Vec::new()
}

fn export_indices(bytes: &[u8]) -> Vec<u64> {
    let mut position = 8;
    while position < bytes.len() {
        let id = bytes[position];
        position += 1;
        let Some(size) = leb(bytes, &mut position) else {
            return Vec::new();
        };
        let end = position + size as usize;
        if id == 7 {
            let mut indices = Vec::new();
            let Some(count) = leb(bytes, &mut position) else {
                return indices;
            };
            for _ in 0..count {
                let Some(length) = leb(bytes, &mut position) else {
                    return indices;
                };
                position += length as usize;
                position += 1;
                let Some(index) = leb(bytes, &mut position) else {
                    return indices;
                };
                indices.push(index);
            }
            return indices;
        }
        position = end;
    }
    Vec::new()
}

pub fn custom_sections(bytes: &[u8], name: &str) -> String {
    let mut sections = Vec::new();
    let mut position = 8;
    while position < bytes.len() {
        let id = bytes[position];
        position += 1;
        let Some(size) = leb(bytes, &mut position) else {
            break;
        };
        let end = (position + size as usize).min(bytes.len());
        if id == 0
            && let Some(length) = leb(bytes, &mut position)
        {
            let start = (position + length as usize).min(end);
            if &bytes[position..start] == name.as_bytes() {
                let hex: String = bytes[start..end]
                    .iter()
                    .map(|byte| format!("{byte:02x}"))
                    .collect();
                sections.push(hex);
            }
        }
        position = end;
    }
    sections.join(",")
}

pub fn module(module: &Module, bytes: &[u8]) -> String {
    let mut out = String::from("{\"imports\":[");
    let offsets = import_offsets(bytes);
    for (index, import) in module.imports().enumerate() {
        if index > 0 {
            out.push(',');
        }
        let (kind, ty) = extern_type(&import.ty());
        out.push_str("{\"module\":");
        quote(import.module(), &mut out);
        out.push_str(",\"name\":");
        quote(import.name(), &mut out);
        out.push_str(&format!(",\"kind\":\"{kind}\",\"type\":{ty}"));
        if let Some(offset) = offsets.get(index) {
            out.push_str(&format!(",\"offset\":{offset}"));
        }
        out.push('}');
    }
    out.push_str("],\"exports\":[");
    let indices = export_indices(bytes);
    for (index, export) in module.exports().enumerate() {
        if index > 0 {
            out.push(',');
        }
        let (kind, ty) = extern_type(&export.ty());
        out.push_str("{\"name\":");
        quote(export.name(), &mut out);
        out.push_str(&format!(",\"kind\":\"{kind}\",\"type\":{ty}"));
        if let Some(position) = indices.get(index) {
            out.push_str(&format!(",\"index\":{position}"));
        }
        out.push('}');
    }
    out.push_str(&format!("],\"size\":{}}}", bytes.len()));
    out
}
