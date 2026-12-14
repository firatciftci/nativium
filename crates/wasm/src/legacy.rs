use std::collections::HashSet;
use wasm_encoder::reencode::{Reencode, RoundtripReencoder};
use wasm_encoder::{
    BlockType, Catch, CodeSection, Function, Instruction, Module, TypeSection, ValType,
};
use wasmparser::{
    CompositeInnerType, FunctionBody, Operator, Parser, Payload, TypeRef, Validator, WasmFeatures,
};

type Signature = (Vec<ValType>, Vec<ValType>);

#[derive(Default)]
struct Shape {
    types: Vec<Option<Signature>>,
    funcs: Vec<u32>,
    tags: Vec<u32>,
}

#[derive(Default, Clone)]
struct Clauses {
    catches: Vec<Option<u32>>,
    delegate: bool,
}

#[derive(Clone, Copy)]
enum Scan {
    Function,
    Other,
    Try { id: usize, handler: bool },
}

enum Target {
    Function,
    Try(usize),
}

fn resolve(stack: &[Scan], depth: u32) -> Target {
    let start = stack.len().saturating_sub(1 + depth as usize);
    for frame in stack[..=start].iter().rev() {
        match frame {
            Scan::Try { id, handler: false } => return Target::Try(*id),
            Scan::Function => return Target::Function,
            _ => {}
        }
    }
    Target::Function
}

struct Plan {
    clauses: Vec<Option<Clauses>>,
    trampolines: HashSet<usize>,
    function_trampoline: bool,
    handlers: u32,
}

fn plan(ops: &[Operator<'_>]) -> Option<Plan> {
    let mut stack = vec![Scan::Function];
    let mut plan = Plan {
        clauses: vec![None; ops.len()],
        trampolines: HashSet::new(),
        function_trampoline: false,
        handlers: 0,
    };
    let mut legacy = false;
    for (index, op) in ops.iter().enumerate() {
        match op {
            Operator::Block { .. }
            | Operator::Loop { .. }
            | Operator::If { .. }
            | Operator::TryTable { .. } => stack.push(Scan::Other),
            Operator::Try { .. } => {
                legacy = true;
                plan.clauses[index] = Some(Clauses::default());
                stack.push(Scan::Try {
                    id: index,
                    handler: false,
                });
            }
            Operator::Catch { tag_index } => {
                let Some(Scan::Try { id, handler }) = stack.last_mut() else {
                    return None;
                };
                plan.clauses[*id].as_mut()?.catches.push(Some(*tag_index));
                *handler = true;
            }
            Operator::CatchAll => {
                let Some(Scan::Try { id, handler }) = stack.last_mut() else {
                    return None;
                };
                plan.clauses[*id].as_mut()?.catches.push(None);
                *handler = true;
            }
            Operator::Delegate { relative_depth } => {
                let Some(Scan::Try { id, .. }) = stack.pop() else {
                    return None;
                };
                plan.clauses[id].as_mut()?.delegate = true;
                match resolve(&stack, *relative_depth) {
                    Target::Function => plan.function_trampoline = true,
                    Target::Try(target) => {
                        plan.trampolines.insert(target);
                    }
                }
            }
            Operator::Rethrow { .. } => legacy = true,
            Operator::End => {
                stack.pop();
            }
            _ => {}
        }
        let active = stack
            .iter()
            .filter(|frame| matches!(frame, Scan::Try { handler: true, .. }))
            .count();
        plan.handlers = plan.handlers.max(active as u32);
    }
    legacy.then_some(plan)
}

#[derive(Clone, Copy)]
enum Frame {
    Function {
        label: usize,
        trampoline: Option<usize>,
    },
    Plain(usize),
    Try {
        outer: usize,
        delegate: Option<usize>,
        handlers: usize,
        handler: Option<usize>,
        exception: u32,
        trampoline: Option<(usize, usize)>,
    },
}

impl Frame {
    fn label(&self) -> usize {
        match self {
            Frame::Function { label, .. } => *label,
            Frame::Plain(label) => *label,
            Frame::Try { outer, .. } => *outer,
        }
    }
}

struct Writer<'a> {
    shape: &'a Shape,
    extra: &'a mut Vec<Signature>,
    function: Function,
    labels: usize,
    frames: Vec<Frame>,
    base: u32,
}

impl Writer<'_> {
    fn emit(&mut self, instruction: &Instruction<'_>) {
        self.function.instruction(instruction);
    }

    fn open(&mut self, instruction: &Instruction<'_>) -> usize {
        self.emit(instruction);
        self.labels += 1;
        self.labels - 1
    }

    fn close(&mut self) {
        self.emit(&Instruction::End);
        self.labels -= 1;
    }

    fn depth(&self, label: usize) -> u32 {
        (self.labels - 1 - label) as u32
    }

    fn map(&self, depth: u32) -> Option<u32> {
        let index = self.frames.len().checked_sub(1 + depth as usize)?;
        Some(self.depth(self.frames[index].label()))
    }

    fn block_type(&mut self, params: &[ValType], results: &[ValType]) -> BlockType {
        match (params, results) {
            ([], []) => BlockType::Empty,
            ([], [result]) => BlockType::Result(*result),
            _ => {
                let signature = (params.to_vec(), results.to_vec());
                let index = self
                    .extra
                    .iter()
                    .position(|existing| *existing == signature)
                    .unwrap_or_else(|| {
                        self.extra.push(signature);
                        self.extra.len() - 1
                    });
                BlockType::FunctionType((self.shape.types.len() + index) as u32)
            }
        }
    }

    fn signature(&self, ty: wasmparser::BlockType) -> Option<Signature> {
        match ty {
            wasmparser::BlockType::Empty => Some((vec![], vec![])),
            wasmparser::BlockType::Type(ty) => {
                Some((vec![], vec![RoundtripReencoder.val_type(ty).ok()?]))
            }
            wasmparser::BlockType::FuncType(index) => {
                self.shape.types.get(index as usize).cloned().flatten()
            }
        }
    }

    fn tag(&self, tag: u32) -> Option<Vec<ValType>> {
        let ty = *self.shape.tags.get(tag as usize)?;
        Some(self.shape.types.get(ty as usize)?.as_ref()?.0.clone())
    }

    fn handling(&self) -> u32 {
        self.frames
            .iter()
            .filter(|frame| {
                matches!(
                    frame,
                    Frame::Try {
                        handler: Some(_),
                        ..
                    }
                )
            })
            .count() as u32
    }

    fn close_body(&mut self, trampoline: Option<(usize, usize)>, outer: usize) {
        if let Some((done, _)) = trampoline {
            self.emit(&Instruction::Br(self.depth(done)));
            self.close();
            self.emit(&Instruction::ThrowRef);
            self.close();
        }
        self.close();
        self.emit(&Instruction::Br(self.depth(outer)));
    }

    fn open_try(&mut self, index: usize, ty: wasmparser::BlockType, plan: &Plan) -> Option<()> {
        let clauses = plan.clauses[index].clone()?;
        let (params, results) = self.signature(ty)?;
        let bt = self.block_type(&params, &results);
        let outer = self.open(&Instruction::Block(bt));
        let exception = [ValType::EXNREF];
        let delegate = if clauses.delegate {
            let bt = self.block_type(&params, &exception);
            Some(self.open(&Instruction::Block(bt)))
        } else {
            None
        };
        let mut handlers = vec![0; clauses.catches.len()];
        for (slot, catch) in clauses.catches.iter().enumerate().rev() {
            let mut values = match catch {
                Some(tag) => self.tag(*tag)?,
                None => vec![],
            };
            values.push(ValType::EXNREF);
            let bt = self.block_type(&params, &values);
            handlers[slot] = self.open(&Instruction::Block(bt));
        }
        let mut catches: Vec<Catch> = clauses
            .catches
            .iter()
            .zip(&handlers)
            .map(|(catch, label)| match catch {
                Some(tag) => Catch::OneRef {
                    tag: *tag,
                    label: self.depth(*label),
                },
                None => Catch::AllRef {
                    label: self.depth(*label),
                },
            })
            .collect();
        if let Some(label) = delegate {
            catches.push(Catch::AllRef {
                label: self.depth(label),
            });
        }
        self.open(&Instruction::TryTable(bt, catches.into()));
        let trampoline = if plan.trampolines.contains(&index) {
            let done = self.open(&Instruction::Block(bt));
            let bt = self.block_type(&params, &exception);
            Some((done, self.open(&Instruction::Block(bt))))
        } else {
            None
        };
        self.frames.push(Frame::Try {
            outer,
            delegate,
            handlers: clauses.catches.len(),
            handler: None,
            exception: 0,
            trampoline,
        });
        Some(())
    }

    fn catch(&mut self) -> Option<()> {
        let level = self.handling();
        let base = self.base;
        let Some(Frame::Try {
            outer,
            handler,
            exception,
            trampoline,
            ..
        }) = self.frames.last().copied()
        else {
            return None;
        };
        match handler {
            None => {
                self.close_body(trampoline, outer);
                self.close();
                self.emit(&Instruction::LocalSet(base + level));
            }
            Some(_) => {
                self.emit(&Instruction::Br(self.depth(outer)));
                self.close();
                self.emit(&Instruction::LocalSet(exception));
            }
        }
        if let Some(Frame::Try {
            handler, exception, ..
        }) = self.frames.last_mut()
        {
            *handler = Some(handler.map_or(0, |slot| slot + 1));
            if handler == &Some(0) {
                *exception = base + level;
            }
        }
        Some(())
    }

    fn trampoline(&self) -> Option<usize> {
        match self.frames.first()? {
            Frame::Function { trampoline, .. } => *trampoline,
            _ => None,
        }
    }

    fn end(&mut self) -> Option<()> {
        match self.frames.pop()? {
            Frame::Function { trampoline, label } => {
                if trampoline.is_some() {
                    self.emit(&Instruction::Br(self.depth(label)));
                    self.close();
                    self.emit(&Instruction::ThrowRef);
                    self.close();
                }
                self.emit(&Instruction::End);
            }
            Frame::Plain(_) => self.close(),
            Frame::Try {
                outer,
                handler,
                trampoline,
                handlers,
                ..
            } => {
                if handler.is_none() {
                    if handlers > 0 {
                        return None;
                    }
                    self.close_body(trampoline, outer);
                }
                self.close();
            }
        }
        Some(())
    }

    fn delegate(&mut self, depth: u32) -> Option<()> {
        let Some(Frame::Try {
            outer,
            delegate: Some(_),
            trampoline,
            ..
        }) = self.frames.pop()
        else {
            return None;
        };
        self.close_body(trampoline, outer);
        self.close();
        let scan: Vec<Scan> = self
            .frames
            .iter()
            .enumerate()
            .map(|(position, frame)| match frame {
                Frame::Function { .. } => Scan::Function,
                Frame::Plain(_) => Scan::Other,
                Frame::Try { handler, .. } => Scan::Try {
                    id: position,
                    handler: handler.is_some(),
                },
            })
            .collect();
        let label = match resolve(&scan, depth) {
            Target::Function => self.trampoline()?,
            Target::Try(position) => match self.frames[position] {
                Frame::Try {
                    trampoline: Some((_, label)),
                    ..
                } => label,
                _ => return None,
            },
        };
        self.emit(&Instruction::Br(self.depth(label)));
        self.close();
        Some(())
    }
}

fn translate_body(
    shape: &Shape,
    extra: &mut Vec<Signature>,
    index: usize,
    body: &FunctionBody<'_>,
) -> Option<Function> {
    let ops = body
        .get_operators_reader()
        .ok()?
        .into_iter()
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    let plan = plan(&ops)?;
    let (params, results) = shape
        .types
        .get(*shape.funcs.get(index)? as usize)?
        .clone()?;
    let mut locals = vec![];
    let mut count = params.len() as u32;
    for local in body.get_locals_reader().ok()? {
        let (amount, ty) = local.ok()?;
        count += amount;
        locals.push((amount, RoundtripReencoder.val_type(ty).ok()?));
    }
    locals.push((plan.handlers.max(1), ValType::EXNREF));
    let mut writer = Writer {
        shape,
        extra,
        function: Function::new(locals),
        labels: 1,
        frames: vec![],
        base: count,
    };
    let function = if plan.function_trampoline {
        let bt = writer.block_type(&[], &results);
        let label = writer.open(&Instruction::Block(bt));
        let trampoline = writer.open(&Instruction::Block(BlockType::Result(ValType::EXNREF)));
        Frame::Function {
            label,
            trampoline: Some(trampoline),
        }
    } else {
        Frame::Function {
            label: 0,
            trampoline: None,
        }
    };
    writer.frames.push(function);
    for (position, op) in ops.iter().enumerate() {
        match op {
            Operator::Try { blockty } => writer.open_try(position, *blockty, &plan)?,
            Operator::Catch { .. } | Operator::CatchAll => writer.catch()?,
            Operator::Delegate { relative_depth } => writer.delegate(*relative_depth)?,
            Operator::End => writer.end()?,
            Operator::Rethrow { relative_depth } => {
                let index = writer
                    .frames
                    .len()
                    .checked_sub(1 + *relative_depth as usize)?;
                let Frame::Try {
                    handler: Some(_),
                    exception,
                    ..
                } = writer.frames[index]
                else {
                    return None;
                };
                writer.emit(&Instruction::LocalGet(exception));
                writer.emit(&Instruction::ThrowRef);
            }
            Operator::Block { .. } | Operator::Loop { .. } | Operator::If { .. } => {
                let instruction = RoundtripReencoder.instruction(op.clone()).ok()?;
                let label = writer.open(&instruction);
                writer.frames.push(Frame::Plain(label));
            }
            Operator::TryTable { .. } => {
                let mut instruction = RoundtripReencoder.instruction(op.clone()).ok()?;
                if let Instruction::TryTable(_, catches) = &mut instruction {
                    let mut mapped = catches.to_vec();
                    for catch in &mut mapped {
                        let (Catch::One { label, .. }
                        | Catch::OneRef { label, .. }
                        | Catch::All { label }
                        | Catch::AllRef { label }) = catch;
                        *label = writer.map(*label)?;
                    }
                    *catches = mapped.into();
                }
                let label = writer.open(&instruction);
                writer.frames.push(Frame::Plain(label));
            }
            _ => {
                let mut instruction = RoundtripReencoder.instruction(op.clone()).ok()?;
                match &mut instruction {
                    Instruction::Br(depth)
                    | Instruction::BrIf(depth)
                    | Instruction::BrOnNull(depth)
                    | Instruction::BrOnNonNull(depth)
                    | Instruction::BrOnCast {
                        relative_depth: depth,
                        ..
                    }
                    | Instruction::BrOnCastFail {
                        relative_depth: depth,
                        ..
                    } => *depth = writer.map(*depth)?,
                    Instruction::BrTable(targets, default) => {
                        let mut mapped = targets.to_vec();
                        for target in &mut mapped {
                            *target = writer.map(*target)?;
                        }
                        *targets = mapped.into();
                        *default = writer.map(*default)?;
                    }
                    _ => {}
                }
                writer.emit(&instruction);
            }
        }
    }
    Some(writer.function)
}

fn shape(bytes: &[u8]) -> Option<Shape> {
    let mut shape = Shape::default();
    for payload in Parser::new(0).parse_all(bytes) {
        match payload.ok()? {
            Payload::TypeSection(reader) => {
                for group in reader {
                    for ty in group.ok()?.into_types() {
                        shape.types.push(match &ty.composite_type.inner {
                            CompositeInnerType::Func(func) => Some((
                                func.params()
                                    .iter()
                                    .map(|ty| RoundtripReencoder.val_type(*ty))
                                    .collect::<Result<_, _>>()
                                    .ok()?,
                                func.results()
                                    .iter()
                                    .map(|ty| RoundtripReencoder.val_type(*ty))
                                    .collect::<Result<_, _>>()
                                    .ok()?,
                            )),
                            _ => None,
                        });
                    }
                }
            }
            Payload::ImportSection(reader) => {
                for import in reader.into_imports() {
                    match import.ok()?.ty {
                        TypeRef::Func(ty) | TypeRef::FuncExact(ty) => shape.funcs.push(ty),
                        TypeRef::Tag(tag) => shape.tags.push(tag.func_type_idx),
                        _ => {}
                    }
                }
            }
            Payload::FunctionSection(reader) => {
                for ty in reader {
                    shape.funcs.push(ty.ok()?);
                }
            }
            Payload::TagSection(reader) => {
                for tag in reader {
                    shape.tags.push(tag.ok()?.func_type_idx);
                }
            }
            _ => {}
        }
    }
    Some(shape)
}

struct Rewriter<'a> {
    extra: &'a [Signature],
    bodies: Vec<Option<Function>>,
    next: usize,
}

impl Reencode for Rewriter<'_> {
    type Error = ();

    fn parse_type_section(
        &mut self,
        types: &mut TypeSection,
        section: wasmparser::TypeSectionReader<'_>,
    ) -> Result<(), wasm_encoder::reencode::Error<()>> {
        wasm_encoder::reencode::utils::parse_type_section(self, types, section)?;
        for (params, results) in self.extra {
            types
                .ty()
                .function(params.iter().copied(), results.iter().copied());
        }
        Ok(())
    }

    fn parse_function_body(
        &mut self,
        code: &mut CodeSection,
        func: FunctionBody<'_>,
    ) -> Result<(), wasm_encoder::reencode::Error<()>> {
        let index = self.next;
        self.next += 1;
        match self.bodies.get_mut(index).and_then(Option::take) {
            Some(function) => {
                code.function(&function);
                Ok(())
            }
            None => wasm_encoder::reencode::utils::parse_function_body(self, code, func),
        }
    }
}

pub fn translate(bytes: &[u8]) -> Option<Vec<u8>> {
    let features = WasmFeatures::default() | WasmFeatures::LEGACY_EXCEPTIONS;
    Validator::new_with_features(features)
        .validate_all(bytes)
        .ok()?;
    let shape = shape(bytes)?;
    let imported = shape.funcs.len()
        - Parser::new(0)
            .parse_all(bytes)
            .filter_map(Result::ok)
            .find_map(|payload| match payload {
                Payload::CodeSectionStart { count, .. } => Some(count as usize),
                _ => None,
            })?;
    let mut extra = vec![];
    let mut bodies = vec![];
    let mut legacy = false;
    for payload in Parser::new(0).parse_all(bytes) {
        if let Payload::CodeSectionEntry(body) = payload.ok()? {
            let translated = translate_body(&shape, &mut extra, imported + bodies.len(), &body);
            legacy |= translated.is_some();
            bodies.push(translated);
        }
    }
    if !legacy {
        return None;
    }
    let mut module = Module::new();
    let mut rewriter = Rewriter {
        extra: &extra,
        bodies,
        next: 0,
    };
    rewriter
        .parse_core_module(&mut module, Parser::new(0), bytes)
        .ok()?;
    Some(module.finish())
}
