use wasmtime::{Error, Trap};

fn offset_suffix(message: &str) -> String {
    match message.rfind(" (at offset 0x") {
        Some(start) => {
            let hex = message[start + 14..].trim_end_matches(')');
            let offset = u64::from_str_radix(hex, 16).unwrap_or(0);
            format!("{} @+{offset}", &message[..start])
        }
        None => message.to_string(),
    }
}

pub fn compile_error(error: &Error, _bytes: &[u8]) -> String {
    offset_suffix(&error.root_cause().to_string())
}

pub fn link_error(error: &Error) -> String {
    error.root_cause().to_string()
}

pub fn trap(trap: Trap) -> &'static str {
    match trap {
        Trap::MemoryOutOfBounds => "memory access out of bounds",
        Trap::HeapMisaligned => "operation does not support unaligned accesses",
        Trap::TableOutOfBounds => "table index is out of bounds",
        Trap::IndirectCallToNull => "null function or function signature mismatch",
        Trap::BadSignature => "null function or function signature mismatch",
        Trap::IntegerOverflow => "divide result unrepresentable",
        Trap::IntegerDivisionByZero => "divide by zero",
        Trap::BadConversionToInteger => "float unrepresentable in integer range",
        Trap::UnreachableCodeReached => "unreachable",
        Trap::NullReference => "dereferencing a null pointer",
        Trap::ArrayOutOfBounds => "array element access out of bounds",
        Trap::AllocationTooLarge => "requested new array is too large",
        Trap::CastFailure => "illegal cast",
        Trap::AtomicWaitNonSharedMemory => "atomics wait operation on non-shared memory",
        _ => "unreachable",
    }
}
