import type { Options, Token } from "acorn";
import { parse, tokenizer } from "acorn";

export type SyntaxFailure = { message: string; line: number; column: number };

type Found = { message: string; at: number };

type Failure = {
  source: string;
  at: number;
  match: RegExpExecArray;
  isModule: boolean;
};

type Place = {
  source: string;
  tokens: Array<Token>;
  current: Token | undefined;
  before: Array<Token>;
  isModule: boolean;
};

const STRICT_RESERVED = new Set([
  "implements",
  "interface",
  "let",
  "package",
  "private",
  "protected",
  "public",
  "static",
  "yield",
]);
const NOT_CALLS = new Set([
  "if",
  "while",
  "for",
  "switch",
  "catch",
  "with",
  "function",
]);
const CALLEES = new Set(["name", ")", "]"]);
const OPENERS = new Set(["(", "[", "{", "${"]);
const CLOSERS = new Set([")", "]", "}"]);
const ASSIGNMENTS = new Set(["=", "_="]);
const STATEMENT_HEADS = new Set([")", "else", "do"]);
const BINDING_STARTS = new Set(["name", "[", "{"]);
const NOT_OPERANDS = new Set(["eof", "}", ")", "]", ";", ",", ":", "=", "_="]);
const LINE_BREAK = /\r\n?|[\n\u{2028}\u{2029}]/gu;
const NUMBER_PART = /[\w$.]/;

function options(isModule: boolean): Options {
  return {
    ecmaVersion: "latest",
    sourceType: isModule ? "module" : "script",
    allowHashBang: true,
  };
}

function tokensOf(source: string, isModule: boolean): Array<Token> {
  const tokens: Array<Token> = [];
  const reader = tokenizer(source, options(isModule));
  try {
    for (const token of reader) tokens.push(token);
  } catch {
    return tokens;
  }
  return tokens;
}

function textOf(source: string, token: Token | undefined): string {
  return token == null ? "" : source.slice(token.start, token.end);
}

function unexpected(source: string, token: Token | undefined): string {
  const text = textOf(source, token);
  switch (token?.type.label ?? "eof") {
    case "eof": {
      return "Unexpected end of input";
    }
    case "num": {
      return "Unexpected number";
    }
    case "string": {
      return "Unexpected string";
    }
    case "regexp": {
      return "Unexpected regular expression";
    }
    case "`":
    case "template": {
      return "Unexpected template string";
    }
    case "name": {
      return `Unexpected identifier '${text}'`;
    }
    case "privateId": {
      return `Private field '${text}' must be declared in an enclosing class`;
    }
    default: {
      return `Unexpected token '${text}'`;
    }
  }
}

function isCallParen(
  source: string,
  before: Array<Token>,
  index: number,
): boolean {
  const callee = before[index - 1];
  return (
    callee != null &&
    CALLEES.has(callee.type.label) &&
    !NOT_CALLS.has(textOf(source, callee)) &&
    textOf(source, before[index - 2]) !== "function"
  );
}

function openArgument(source: string, before: Array<Token>): number | null {
  let depth = 0;
  let argument: number | null = null;
  let isLast = true;
  for (let index = before.length - 1; index >= 0; index -= 1) {
    const label = before[index]?.type.label ?? "";
    if (CLOSERS.has(label)) depth += 1;
    else if (OPENERS.has(label) && depth > 0) depth -= 1;
    else if (OPENERS.has(label))
      return label === "(" && isCallParen(source, before, index)
        ? (argument ?? before[index + 1]?.start ?? null)
        : null;
    else if (depth === 0 && label === ",") isLast = false;
    if (depth === 0 && isLast) argument = before[index]?.start ?? argument;
  }
  return null;
}

function enclosing(before: Array<Token>): Token | undefined {
  let depth = 0;
  for (const token of before.toReversed()) {
    const { label } = token.type;
    if (CLOSERS.has(label)) depth += 1;
    else if (depth === 0 && OPENERS.has(label)) return token;
    else if (OPENERS.has(label)) depth -= 1;
  }
  return undefined;
}

function awaitOutside({
  source,
  current,
  before,
  isModule,
}: Place): Found | null {
  const previous = before.at(-1);
  if (
    isModule ||
    previous == null ||
    textOf(source, previous) !== "await" ||
    NOT_OPERANDS.has(current?.type.label ?? "eof")
  )
    return null;
  return {
    message:
      "await is only valid in async functions and the top level bodies of modules",
    at: previous.start,
  };
}

function unnamedFunction({ source, current, before }: Place): Found | null {
  if (textOf(source, current) !== "(") return null;
  const head = before.at(textOf(source, before.at(-1)) === "*" ? -2 : -1);
  if (head == null || textOf(source, head) !== "function") return null;
  return {
    message: "Function statements require a function name",
    at: head.start,
  };
}

function singleStatementLet({
  source,
  tokens,
  current,
  before,
}: Place): Found | null {
  const lexical = textOf(source, current) === "let" ? current : before.at(-1);
  if (lexical == null || textOf(source, lexical) !== "let") return null;
  const index = tokens.indexOf(lexical);
  if (
    !STATEMENT_HEADS.has(textOf(source, tokens[index - 1])) ||
    !BINDING_STARTS.has(tokens[index + 1]?.type.label ?? "")
  )
    return null;
  return {
    message: "Lexical declaration cannot appear in a single-statement context",
    at: lexical.start,
  };
}

function constWithoutValue({ source, current, before }: Place): Found | null {
  const name = before.at(-1);
  if (
    name?.type.label !== "name" ||
    textOf(source, before.at(-2)) !== "const" ||
    textOf(source, current) === "="
  )
    return null;
  return {
    message: "Missing initializer in const declaration",
    at: name.start,
  };
}

function unclosedArguments({ source, current, before }: Place): Found | null {
  const text = textOf(source, current);
  if (text === ")" || text === ",") return null;
  const argument = openArgument(source, before);
  return argument == null
    ? null
    : { message: "missing ) after argument list", at: argument };
}

function restDefault({ source, current, before }: Place): Found | null {
  if (textOf(source, current) !== "=" || before.at(-2)?.type.label !== "...")
    return null;
  return {
    message: "Rest parameter may not have a default initializer",
    at: current?.start ?? 0,
  };
}

function forAwait({ source, current, before }: Place): Found | null {
  if (
    textOf(source, current) !== "await" ||
    textOf(source, before.at(-1)) !== "for"
  )
    return null;
  return { message: "Unexpected reserved word", at: current?.start ?? 0 };
}

function labeledFunction({
  source,
  current,
  before,
  isModule,
}: Place): Found | null {
  const text = textOf(source, current);
  const isGenerator =
    text === "*" && textOf(source, before.at(-1)) === "function";
  const label = before.at(isGenerator ? -2 : -1);
  if (textOf(source, label) !== ":" || (text !== "function" && !isGenerator))
    return null;
  if (isGenerator && !isModule)
    return {
      message:
        "Generators can only be declared at the top level or inside a block.",
      at: current?.start ?? 0,
    };
  return {
    message:
      "In strict mode code, functions can only be declared at top level or inside a block.",
    at: isGenerator ? (before.at(-1)?.start ?? 0) : (current?.start ?? 0),
  };
}

const DETECTORS = [
  restDefault,
  forAwait,
  labeledFunction,
  awaitOutside,
  unnamedFunction,
  singleStatementLet,
  constWithoutValue,
  unclosedArguments,
];

function placeOf(source: string, at: number, isModule: boolean): Place {
  const tokens = tokensOf(source, isModule);
  const index = tokens.findIndex((token) => token.start >= at);
  return {
    source,
    tokens,
    current: index === -1 ? undefined : tokens[index],
    before: index === -1 ? tokens : tokens.slice(0, index),
    isModule,
  };
}

function fromToken({ source, at, isModule }: Failure): Found {
  const place = placeOf(source, at, isModule);
  for (const detect of DETECTORS) {
    const found = detect(place);
    if (found != null) return found;
  }
  return {
    message: unexpected(source, place.current),
    at: place.current?.start ?? source.length,
  };
}

function lefthand({ source, at, isModule }: Failure): Found {
  const { current, before, tokens } = placeOf(source, at, isModule);
  if (before.at(-1)?.type.label === "++/--")
    return {
      message: "Invalid left-hand side expression in prefix operation",
      at,
    };
  let depth = 0;
  let isPostfix = false;
  const after = current == null ? [] : tokens.slice(tokens.indexOf(current));
  for (const token of after) {
    const { label } = token.type;
    if (OPENERS.has(label)) depth += 1;
    else if (CLOSERS.has(label)) depth -= 1;
    else if (depth !== 0) continue;
    else if (ASSIGNMENTS.has(label))
      return { message: "Invalid left-hand side in assignment", at };
    else if (label === ";") break;
    else if (label === "++/--") isPostfix = true;
  }
  return {
    message: isPostfix
      ? "Invalid left-hand side expression in postfix operation"
      : "Invalid left-hand side in assignment",
    at,
  };
}

function reserved(failure: Failure): Found {
  const found = fromToken(failure);
  if (found.message.startsWith("Lexical declaration")) return found;
  return {
    message: STRICT_RESERVED.has(failure.match[1] ?? "")
      ? "Unexpected strict mode reserved word"
      : "Unexpected reserved word",
    at: failure.at,
  };
}

function unsyntactic({ source, at, match }: Failure): Found {
  const kind = match[1] ?? "";
  const label = /^\w+\s+([\w$]+)/.exec(source.slice(at))?.[1];
  if (label != null)
    return {
      message: `Undefined label '${label}'`,
      at: source.indexOf(label, at + kind.length),
    };
  return {
    message:
      kind === "break"
        ? "Illegal break statement"
        : "Illegal continue statement: no surrounding iteration statement",
    at,
  };
}

function numberLiteral({ source, at }: Failure): Found {
  let start = at;
  while (start > 0 && NUMBER_PART.test(source[start - 1] ?? "")) start -= 1;
  const literal = /^[\w$.]+/.exec(source.slice(start))?.[0] ?? "";
  if (!/^0\d+(?:\.\d*)?$/.test(literal))
    return { message: "Invalid or unexpected token", at: start };
  return {
    message: /[89]/.test(literal)
      ? "Decimals with leading zeros are not allowed in strict mode."
      : "Octal literals are not allowed in strict mode.",
    at: start,
  };
}

function shorthand({ source, at }: Failure): Found {
  const start = source.slice(0, at).search(/[\w$]*\s*$/);
  return { message: "Invalid shorthand property initializer", at: start };
}

function pairedBracket(source: string, from: number, step: 1 | -1): number {
  let depth = 0;
  for (let index = from; index >= 0 && index < source.length; index += step) {
    const character = source[index] ?? "";
    if ("[{".includes(character)) depth += step;
    else if ("]}".includes(character)) depth -= step;
    if (depth === 0) return index;
  }
  return from;
}

function escape({ source, at }: Failure): Found {
  const slash = source.lastIndexOf("\\", at);
  return source[slash + 1] === "u"
    ? { message: "Invalid Unicode escape sequence", at }
    : { message: "Invalid hexadecimal escape sequence", at: slash };
}

function restLast({ source, at, isModule }: Failure): Found {
  const { before } = placeOf(source, at, isModule);
  const opener = enclosing(before);
  const spread = before.findLast((token) => token.type.label === "...");
  if (opener == null || spread == null || opener.type.label === "(")
    return { message: "Rest parameter must be last formal parameter", at };
  return {
    message: "Rest element must be last element",
    at: opener.type.label === "[" ? spread.start : spread.end,
  };
}

function strictWord(word: string): (failure: Failure) => Found {
  return ({ at, isModule }) => ({
    message: isModule
      ? "Unexpected strict mode reserved word"
      : `Unexpected identifier '${word}'`,
    at,
  });
}

function plain(message: string, shift = 0): (failure: Failure) => Found {
  return ({ at }) => ({ message, at: at + shift });
}

const TRANSLATED: Array<[RegExp, (failure: Failure) => Found]> = [
  [/^Unexpected token$/, fromToken],
  [/^Assigning to rvalue$/, lefthand],
  [/^The keyword '(.+)' is reserved$/, reserved],
  [/^Unsyntactic (break|continue)$/, unsyntactic],
  [/^'return' outside of function$/, plain("Illegal return statement")],
  [
    /^'with' in strict mode$/,
    plain("Strict mode code may not include a with statement"),
  ],
  [
    /^(?:Identifier directly after number|Expected number in radix|Invalid number)/,
    numberLiteral,
  ],
  [
    /^(?:Unterminated string constant|Unexpected character)/,
    plain("Invalid or unexpected token"),
  ],
  [
    /^Unterminated template$/,
    ({ source }) => ({ message: "Unexpected end of input", at: source.length }),
  ],
  [
    /^Unterminated regular expression$/,
    plain("Invalid regular expression: missing /", -1),
  ],
  [
    /^(Invalid regular expression: .*)$/,
    ({ at, match }) => ({ message: match[1] ?? "", at: at - 1 }),
  ],
  [
    /^(?:Duplicate|Invalid) regular expression flag$/,
    plain("Invalid regular expression flags", -1),
  ],
  [
    /^Optional chaining cannot appear in left-hand side$/,
    plain("Invalid left-hand side in assignment"),
  ],
  [
    /^Duplicate constructor in the same class$/,
    plain("A class may only have one constructor"),
  ],
  [
    /^getter should have no params$/,
    plain("Getter must not have any formal parameters."),
  ],
  [
    /^setter should have exactly one param$/,
    plain("Setter must have exactly one formal parameter."),
  ],
  [
    /^Classes may not have a static property named prototype$/,
    plain("Classes may not have a static property named 'prototype'"),
  ],
  [
    /^'super' keyword outside a method$/,
    plain("'super' keyword unexpected here"),
  ],
  [
    /^'new\.target' can only be used/,
    plain("new.target expression is not allowed here", 4),
  ],
  [
    /^Cannot use 'import\.meta' outside a module$/,
    plain("Cannot use 'import.meta' outside a module", 7),
  ],
  [
    /^'import' and 'export' may appear only/,
    ({ source, at }) => ({
      message: source.startsWith("import", at)
        ? "Cannot use import statement outside a module"
        : "Unexpected token 'export'",
      at,
    }),
  ],
  [
    /^Argument name clash$/,
    plain("Duplicate parameter name not allowed in this context"),
  ],
  [/^Comma is not permitted after the rest element$/, restLast],
  [
    /^super\(\) call outside constructor of a subclass$/,
    plain("'super' keyword unexpected here"),
  ],
  [
    /^Unterminated template literal$/,
    ({ source }) => ({ message: "Unexpected end of input", at: source.length }),
  ],
  [
    /^Optional chaining cannot appear in the tag of tagged template expressions$/,
    plain("Invalid tagged template on optional chain"),
  ],
  [
    /^Cannot use await in class static initialization block$/,
    plain("Unexpected reserved word"),
  ],
  [
    /^Cannot use 'yield' as identifier inside a generator$/,
    strictWord("yield"),
  ],
  [
    /^Cannot use 'await' as identifier inside an async function$/,
    plain("Unexpected reserved word"),
  ],
  [
    /^Identifier '(#.+)' has already been declared$/,
    ({ at, match }) => ({
      message: match[0],
      at: at + (match[1]?.length ?? 0),
    }),
  ],
  [
    /^Duplicate export 'default'$/,
    plain("Identifier '.default' has already been declared"),
  ],
  [
    /^Duplicate export '(.+)'$/,
    ({ at, match }) => ({
      message: `Duplicate export of '${match[1] ?? ""}'`,
      at,
    }),
  ],
  [
    /^Export '(.+)' is not defined$/,
    ({ at, match }) => ({
      message: `Export '${match[1] ?? ""}' is not defined in module`,
      at,
    }),
  ],
  [
    /^Illegal 'use strict' directive/,
    ({ source, at }) => ({
      message:
        "Illegal 'use strict' directive in function with non-simple parameter list",
      at: at + source.slice(at).search(/(["'])use strict\1/),
    }),
  ],
  [
    /^(?:Binding|Assigning to) (?:eval|arguments) in strict mode$/,
    plain("Unexpected eval or arguments in strict mode"),
  ],
  [
    /^Deleting local variable in strict mode$/,
    ({ source, at }) => ({
      message: "Delete of an unqualified identifier in strict mode.",
      at: at + (/^delete\s*/.exec(source.slice(at))?.[0].length ?? 0),
    }),
  ],
  [
    /^Label '(.+)' is already declared$/,
    ({ at, match }) => ({
      message: `Label '${match[1] ?? ""}' has already been declared`,
      at,
    }),
  ],
  [
    /^Illegal newline after throw$/,
    ({ source, at }) => ({
      message: "Illegal newline after throw",
      at: source.lastIndexOf("throw", at),
    }),
  ],
  [/^Shorthand property assignments are valid only/, shorthand],
  [
    /^Complex binding patterns require an initialization value$/,
    ({ source, at }) => ({
      message: "Missing initializer in destructuring declaration",
      at: pairedBracket(source, source.slice(0, at).trimEnd().length - 1, -1),
    }),
  ],
  [
    /^(Private field '#.+' must be declared in an enclosing class)$/,
    ({ source, at, match }) => ({
      message: match[1] ?? "",
      at: source.slice(0, at).search(/\??\.?#?$/),
    }),
  ],
  [
    /^Redefinition of __proto__ property$/,
    plain("Duplicate __proto__ fields are not allowed in object literals"),
  ],
  [/^Bad character escape sequence$/, escape],
  [
    /^Code point out of bounds$/,
    ({ source, at }) => ({
      message: "Undefined Unicode code-point",
      at: source.lastIndexOf("\\", at),
    }),
  ],
  [
    /^Numeric separator is not allowed at the last of digits$/,
    plain(
      "Numeric separators are not allowed at the end of numeric literals",
      1,
    ),
  ],
  [
    /^Numeric separator must be exactly one underscore$/,
    plain("Only one underscore is allowed as numeric separator"),
  ],
  [
    /^Missing catch or finally clause$/,
    ({ source, at }) => ({
      message: "Missing catch or finally after try",
      at: pairedBracket(source, source.indexOf("{", at), 1),
    }),
  ],
  [
    /^Multiple default clauses$/,
    plain("More than one default clause in switch statement"),
  ],
  [
    /^let is disallowed as a lexically bound name$/,
    ({ at, isModule }) => ({
      message: isModule
        ? "Unexpected strict mode reserved word"
        : "let is disallowed as a lexically bound name",
      at,
    }),
  ],
];

function translate(
  source: string,
  error: SyntaxError,
  isModule: boolean,
): Found {
  const message = error.message.replace(/ \(\d+:\d+\)$/, "");
  const at = (error as SyntaxError & { pos?: number }).pos ?? 0;
  for (const [pattern, build] of TRANSLATED) {
    const match = pattern.exec(message);
    if (match != null) return build({ source, at, match, isModule });
  }
  return { message, at };
}

function position(
  source: string,
  at: number,
): { line: number; column: number } {
  let line = 1;
  let start = 0;
  for (const match of source.slice(0, at).matchAll(LINE_BREAK)) {
    line += 1;
    start = match.index + match[0].length;
  }
  return { line, column: at - start + 1 };
}

export function syntaxFailure(
  source: string,
  isModule: boolean,
): SyntaxFailure | null {
  try {
    parse(source, options(isModule));
    return null;
  } catch (error) {
    if (!(error instanceof SyntaxError)) return null;
    const found = translate(source, error, isModule);
    return {
      message: found.message,
      ...position(source, Math.max(found.at, 0)),
    };
  }
}

const PARAMETER_ENDS = new Set(["name", "]", "}", ")", "num", "string"]);

function isPastEnd(source: string, end: number): boolean {
  const comments: Array<[number, number]> = [];
  const reader = tokenizer(source, {
    ...options(false),
    onComment: (_, __, start, stop) => {
      comments.push([start, stop]);
    },
  });
  try {
    for (const token of reader) {
      if (token.start >= end) break;
      if (token.end > end) return true;
    }
  } catch {
    return comments.some(([start, stop]) => start < end && stop > end);
  }
  return comments.some(([start, stop]) => start < end && stop > end);
}

function isClosedEarly(source: string, end: number, head: number): boolean {
  const { before } = placeOf(source, end, false);
  let depth = 0;
  for (const token of before.slice(head)) {
    const { label } = token.type;
    if (OPENERS.has(label)) depth += 1;
    else if (depth === 0 && label === ")") return true;
    else if (CLOSERS.has(label)) depth -= 1;
  }
  return false;
}

function isStoppedEarly(source: string, end: number, head: number): boolean {
  try {
    parse(source, options(false));
    return false;
  } catch (error) {
    const { message, pos: at = end } = error as SyntaxError & { pos?: number };
    if (at >= end || !message.startsWith("Unexpected token")) return false;
    const { before } = placeOf(source, at, false);
    return (
      enclosing(before.slice(head)) == null &&
      PARAMETER_ENDS.has(before.at(-1)?.type.label ?? "")
    );
  }
}

function isSingleFunction(source: string): boolean {
  const [statement, ...rest] = parse(source, options(false)).body;
  return (
    rest.length === 0 &&
    statement?.type === "ExpressionStatement" &&
    statement.expression.type === "FunctionExpression" &&
    statement.expression.end === source.length - 1
  );
}

export function functionFailure(
  kind: string,
  parameters: string,
  body: string,
): string {
  const head = `(${kind} anonymous(`;
  const source = `${head}${parameters}\n) {\n${body}\n})`;
  const end = head.length + parameters.length + 1;
  if (isPastEnd(source, end)) return "Unexpected end of arg string";
  const tokens = [...tokenizer(head, options(false))].length;
  if (isClosedEarly(source, end, tokens) || isStoppedEarly(source, end, tokens))
    return "Arg string terminates parameters early";
  return (
    syntaxFailure(source, false)?.message ??
    (isSingleFunction(source) ? "" : "Single function literal required")
  );
}
