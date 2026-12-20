import { parseFragment } from "parse5";
import type { SNChild, SNElement, SNFragment } from "#renderer";
import {
  createComment,
  createdIn,
  createElement,
  createFragment,
  createInstruction,
  createText,
  document,
  insertIntoDocument,
  linked,
  nodeTree,
  ownerOf,
  reacting,
  setOwner,
  slots,
  SNDocument,
  SNDocumentType,
  SNNode,
  writeAttribute,
} from "#renderer";
import { DOMException, invokeOn } from "#web/events";
import { idl } from "#web/idl";
import { trustedString } from "#web/trusted-types";
import { renderDocument } from "./document-members.ts";
import { createCData, newDocument } from "./documents.ts";
import { HTML_NAMESPACE, SVG_NAMESPACE } from "./interfaces.ts";
import {
  setDeclaration,
  XML_NAMESPACE,
  xmlMarkup,
  XMLNS_NAMESPACE,
} from "./xml-markup.ts";

const NAME_START = String.raw`:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}`;
const NAME = new RegExp(
  String.raw`[${NAME_START}][${NAME_START.replace("A-Z_a-z", String.raw`\w`)}.\-\u00B7\u0300-\u036F\u203F\u2040]*`,
  "uy",
);
const SPACE = /[ \t\n]*/y;
const PREDEFINED: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"',
};
const XHTML_IDS = new Set([
  "-//W3C//DTD XHTML 1.0 Transitional//EN",
  "-//W3C//DTD XHTML 1.1//EN",
  "-//W3C//DTD XHTML 1.0 Strict//EN",
  "-//W3C//DTD XHTML 1.0 Frameset//EN",
  "-//W3C//DTD XHTML Basic 1.0//EN",
  "-//W3C//DTD XHTML 1.1 plus MathML 2.0//EN",
  "-//W3C//DTD XHTML 1.1 plus MathML 2.0 plus SVG 1.1//EN",
  "-//W3C//DTD MathML 2.0//EN",
  "-//WAPFORUM//DTD XHTML Mobile 1.0//EN",
  "-//WAPFORUM//DTD XHTML Mobile 1.1//EN",
  "-//WAPFORUM//DTD XHTML Mobile 1.2//EN",
]);
const ERROR_STYLE =
  "display: block; white-space: pre; border: 2px solid #c77; padding: 0 1em 0 1em; margin: 1em; background-color: #fdd; color: black";

class Stop extends Error {}

type Frame = {
  element: SNElement | SNFragment;
  name: string;
  line: number;
  scope: Map<string, string | null>;
  text: string;
};

type RawAttribute = { name: string; value: string };

function isCharacter(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7_ff) ||
    (code >= 0xe0_00 && code <= 0xff_fd) ||
    (code >= 0x1_00_00 && code <= 0x10_ff_ff)
  );
}

function htmlEntity(name: string): string | null {
  const [node] = parseFragment(`&${name};`).childNodes;
  if (node == null || !("value" in node)) return null;
  const { value } = node;
  if (value === `&${name};`) return null;
  return name !== "semi" && value.includes(";") ? null : value;
}

function split(name: string): { prefix: string | null; local: string } {
  const colon = name.indexOf(":");
  return colon > 0 && colon < name.length - 1
    ? { prefix: name.slice(0, colon), local: name.slice(colon + 1) }
    : { prefix: null, local: name };
}

class XMLParser {
  private source: string;
  private at = 0;
  private outer: number | null = null;
  private depth = 0;
  private readonly owner: SNDocument;
  private readonly stack: Array<Frame> = [];
  private readonly entities = new Map<string, string>();
  private readonly defaults = new Map<string, Array<RawAttribute>>();
  private isXHTML = false;
  private hasExternal = false;
  private error: string | null = null;
  private failure: string | null = null;

  constructor(owner: SNDocument, source: string) {
    this.owner = owner;
    this.source = source.replaceAll(/\r\n?/g, "\n");
  }

  private position(at: number): string {
    const before = this.source.slice(0, at);
    const lines = before.split("\n");
    const column = [...(lines.at(-1) ?? "")].length + 1;
    return `line ${lines.length} at column ${column}`;
  }

  private warn(message: string, at = this.at): void {
    this.error ??= `error on ${this.position(this.outer ?? at)}: ${message}`;
  }

  private fail(message: string, at = this.at): never {
    this.warn(message, at);
    throw new Stop();
  }

  private line(): number {
    return this.source.slice(0, this.outer ?? this.at).split("\n").length;
  }

  private isAt(text: string): boolean {
    return this.source.startsWith(text, this.at);
  }

  private peek(): string {
    return this.source.charAt(this.at);
  }

  private atEnd(): boolean {
    return this.at >= this.source.length;
  }

  private space(): boolean {
    SPACE.lastIndex = this.at;
    SPACE.test(this.source);
    const isSkipped = SPACE.lastIndex > this.at;
    this.at = SPACE.lastIndex;
    return isSkipped;
  }

  private name(): string | null {
    NAME.lastIndex = this.at;
    const match = NAME.exec(this.source);
    if (match == null) return null;
    this.at = NAME.lastIndex;
    return match[0];
  }

  private created<T>(create: () => T): T {
    return createdIn(this.owner, () => reacting(create));
  }

  private append(node: SNChild): void {
    const frame = this.stack.at(-1);
    if (frame == null) {
      setOwner(node, this.owner);
      insertIntoDocument(this.owner, [node], null, "");
    } else frame.element.append(node);
  }

  private flush(): void {
    const frame = this.stack.at(-1);
    if (frame == null || frame.text === "") return;
    const { text } = frame;
    frame.text = "";
    frame.element.append(this.created(() => createText(text)));
  }

  private document(): void {
    if (this.source === "") this.fail("Document is empty\n");
    if (this.peek() === "\u{FEFF}") this.at++;
    if (/^<\?xml[ \t\n]/.test(this.source.slice(this.at, this.at + 6)))
      this.declaration();
    let hasDoctype = false;
    for (;;) {
      this.space();
      if (this.atEnd()) this.fail("Start tag expected, '<' not found\n");
      if (this.isAt("<!--")) this.comment();
      else if (this.isAt("<?")) this.instruction();
      else if (!hasDoctype && this.isAt("<!DOCTYPE")) {
        hasDoctype = true;
        this.doctype();
      } else if (this.peek() === "<") break;
      else this.fail("Start tag expected, '<' not found");
    }
    this.content(0);
    for (;;) {
      this.space();
      if (this.atEnd()) return;
      if (this.isAt("<!--")) this.comment();
      else if (this.isAt("<?")) this.instruction();
      else this.fail("Extra content at the end of the document\n");
    }
  }

  private quoted(fallback: string): string {
    const quote = this.peek();
    if (quote !== '"' && quote !== "'") this.fail(fallback);
    const end = this.source.indexOf(quote, this.at + 1);
    if (end === -1) this.fail(fallback, this.source.length);
    const value = this.source.slice(this.at + 1, end);
    this.at = end + 1;
    return value;
  }

  private pseudo(name: string): string | null {
    const start = this.at;
    this.space();
    if (!this.isAt(name)) {
      this.at = start;
      return null;
    }
    this.at += name.length;
    this.space();
    if (this.peek() !== "=") this.fail(`Blank needed here\n`);
    this.at++;
    this.space();
    return this.peek();
  }

  private declaration(): void {
    this.at += 5;
    this.space();
    const expected = "parsing XML declaration: '?>' expected\n";
    if (this.pseudo("version") == null)
      this.fail("Malformed declaration expecting version\n");
    this.quoted(expected);
    let encoding: string | null = null;
    let standalone: boolean | null = null;
    if (this.pseudo("encoding") != null) encoding = this.quoted(expected);
    if (this.pseudo("standalone") != null) {
      this.at++;
      if (this.isAt("yes") || this.isAt("no")) {
        standalone = this.isAt("yes");
        this.at += standalone ? 3 : 2;
        this.at++;
      } else this.fail("standalone accepts only 'yes' or 'no'\n");
    }
    this.space();
    if (!this.isAt("?>")) this.fail(expected);
    this.at += 2;
    setDeclaration(this.owner, { encoding, standalone });
  }

  private doctype(): void {
    this.at += 9;
    this.space();
    const name = this.name();
    if (name == null) this.fail("xmlParseDocTypeDecl : no DOCTYPE name !\n");
    this.space();
    let publicId = "";
    let systemId = "";
    const literal = "SystemLiteral \" or ' expected\n";
    if (this.isAt("PUBLIC")) {
      this.at += 6;
      this.space();
      publicId = this.quoted("Space required after 'PUBLIC'\n");
      this.space();
      if (this.peek() === '"' || this.peek() === "'")
        systemId = this.quoted(literal);
    } else if (this.isAt("SYSTEM")) {
      this.at += 6;
      this.space();
      systemId = this.quoted(literal);
    }
    this.isXHTML = XHTML_IDS.has(publicId);
    this.hasExternal = publicId !== "" || systemId !== "";
    this.space();
    if (this.peek() === "[") {
      this.at++;
      this.subset();
    }
    this.space();
    if (this.peek() !== ">") this.fail("DOCTYPE improperly terminated\n");
    this.at++;
    this.append(linked(new SNDocumentType(name, publicId, systemId)));
  }

  private skipDeclaration(): void {
    while (!this.atEnd() && this.peek() !== ">") {
      if (this.peek() === '"' || this.peek() === "'") this.quoted("");
      else this.at++;
    }
    this.at++;
  }

  private subset(): void {
    for (;;) {
      this.space();
      if (this.atEnd())
        this.fail(
          "xmlParseInternalSubset: error detected in Markup declaration\n",
        );
      if (this.peek() === "]") {
        this.at++;
        return;
      }
      if (this.isAt("<!ENTITY")) this.entity();
      else if (this.isAt("<!ATTLIST")) this.attlist();
      else if (this.isAt("<!--")) {
        const end = this.source.indexOf("-->", this.at + 4);
        if (end === -1)
          this.fail("Comment not terminated\n", this.source.length);
        this.at = end + 3;
      } else if (this.isAt("<?")) {
        const end = this.source.indexOf("?>", this.at + 2);
        if (end === -1)
          this.fail("ParsePI: PI never end ...\n", this.source.length);
        this.at = end + 2;
      } else if (this.isAt("<!")) this.skipDeclaration();
      else if (this.peek() === "%") {
        const end = this.source.indexOf(";", this.at);
        this.at = end === -1 ? this.source.length : end + 1;
      } else
        this.fail(
          "xmlParseInternalSubset: error detected in Markup declaration\n",
        );
    }
  }

  private entity(): void {
    this.at += 8;
    this.space();
    if (this.peek() === "%") {
      this.skipDeclaration();
      return;
    }
    const name = this.name();
    if (name == null) this.fail("xmlParseEntityDecl: no name\n");
    this.space();
    let value = "";
    if (this.peek() === '"' || this.peek() === "'")
      value = this.quoted("EntityValue: \" or ' expected\n").replaceAll(
        /&#(x[0-9a-fA-F]+|\d+);/g,
        (_, digits: string) =>
          String.fromCodePoint(
            digits.startsWith("x")
              ? Number.parseInt(digits.slice(1), 16)
              : Number(digits),
          ),
      );
    this.skipDeclaration();
    if (!this.entities.has(name)) this.entities.set(name, value);
  }

  private attlist(): void {
    this.at += 9;
    this.space();
    const element = this.name();
    if (element == null) this.fail("ATTLIST: no name for Element\n");
    const list = this.defaults.get(element) ?? [];
    this.defaults.set(element, list);
    for (;;) {
      this.space();
      if (this.atEnd()) this.fail("ATTLIST: no name for Attribute\n");
      if (this.peek() === ">") {
        this.at++;
        return;
      }
      const name = this.name();
      if (name == null) this.fail("ATTLIST: no name for Attribute\n");
      this.space();
      if (this.peek() === "(") {
        const end = this.source.indexOf(")", this.at);
        this.at = end === -1 ? this.source.length : end + 1;
      } else {
        const type = this.name();
        if (type === "NOTATION") {
          this.space();
          const end = this.source.indexOf(")", this.at);
          this.at = end === -1 ? this.source.length : end + 1;
        }
      }
      this.space();
      const keyword = ["#REQUIRED", "#IMPLIED"].find((word) => this.isAt(word));
      if (keyword != null) {
        this.at += keyword.length;
        continue;
      }
      if (this.isAt("#FIXED")) {
        this.at += 6;
        this.space();
      }
      const value = this.attributeValue();
      if (list.every((entry) => entry.name !== name))
        list.push({ name, value });
    }
  }

  private reference(): string | null {
    this.at++;
    if (this.peek() === "#") {
      this.at++;
      const isHex = this.peek() === "x";
      if (isHex) this.at++;
      const digits = isHex ? /[0-9a-f]*/iy : /\d*/y;
      digits.lastIndex = this.at;
      const [found = ""] = digits.exec(this.source) ?? [];
      this.at += found.length;
      if (found === "" || this.peek() !== ";")
        this.fail(
          `xmlParseCharRef: invalid ${isHex ? "hexadecimal" : "decimal"} value\n`,
        );
      this.at++;
      const code = Number.parseInt(found, isHex ? 16 : 10);
      if (!isCharacter(code))
        this.fail(`xmlParseCharRef: invalid xmlChar value ${code}\n`);
      return String.fromCodePoint(code);
    }
    const name = this.name();
    if (name == null) this.fail("xmlParseEntityRef: no name\n");
    if (this.peek() !== ";") this.fail("EntityRef: expecting ';'\n");
    this.at++;
    const predefined = PREDEFINED[name];
    if (predefined != null) return predefined;
    if (this.entities.has(name)) return null;
    const html = this.isXHTML ? htmlEntity(name) : null;
    if (html != null) return html;
    if (this.hasExternal) return "";
    this.fail(`Entity '${name}' not defined\n`);
  }

  private nested<T>(text: string, run: () => T): T {
    if (this.depth > 40) this.fail("Detected an entity reference loop\n");
    const saved = { source: this.source, at: this.at, outer: this.outer };
    this.outer ??= this.at;
    this.source = text;
    this.at = 0;
    this.depth++;
    try {
      return run();
    } finally {
      this.depth--;
      this.source = saved.source;
      this.at = saved.at;
      this.outer = saved.outer;
    }
  }

  private attributeValue(): string {
    const quote = this.peek();
    if (quote !== '"' && quote !== "'")
      this.fail("AttValue: \" or ' expected\n");
    this.at++;
    let value = "";
    for (;;) {
      if (this.atEnd()) this.fail(`AttValue: ${quote} expected\n`);
      const char = this.peek();
      if (char === quote) {
        this.at++;
        return value;
      }
      if (char === "<")
        this.fail("Unescaped '<' not allowed in attributes values\n");
      else if (char === "&") value += this.attributeReference();
      else {
        value += char === "\t" || char === "\n" ? " " : char;
        this.at++;
      }
    }
  }

  private attributeReference(): string {
    const start = this.at + 1;
    const resolved = this.reference();
    if (resolved != null) return resolved;
    const name = this.source.slice(start, this.at - 1);
    return this.nested(this.entities.get(name) ?? "", () => this.entityText());
  }

  private entityText(): string {
    let value = "";
    while (!this.atEnd()) {
      if (this.peek() === "<")
        this.fail("'<' in entity is not allowed in attributes values\n");
      if (this.peek() === "&") {
        value += this.attributeReference();
        continue;
      }
      value += /[\t\n]/.test(this.peek()) ? " " : this.peek();
      this.at++;
    }
    return value;
  }

  private comment(): void {
    const start = this.at + 4;
    const dashes = this.source.indexOf("--", start);
    if (dashes === -1)
      this.fail("Comment not terminated\n", this.source.length);
    if (this.source.charAt(dashes + 2) !== ">")
      this.fail(
        `Double hyphen within comment: ${`<!--${this.source.slice(start, dashes)}`.slice(0, 50)}\n`,
        dashes,
      );
    this.at = dashes + 3;
    const data = this.source.slice(start, dashes);
    this.flush();
    this.append(this.created(() => createComment(data)));
  }

  private instruction(): void {
    this.at += 2;
    const target = this.name();
    if (target == null) this.fail("xmlParsePI : no target name\n");
    if (target === "xml")
      this.fail("XML declaration allowed only at the start of the document\n");
    let data = "";
    if (!this.isAt("?>")) {
      if (!this.space()) this.fail(`ParsePI: PI ${target} space expected\n`);
      const end = this.source.indexOf("?>", this.at);
      if (end === -1)
        this.fail(`ParsePI: PI ${target} never end ...\n`, this.source.length);
      data = this.source.slice(this.at, end);
      this.at = end;
    }
    this.at += 2;
    this.flush();
    this.append(this.created(() => createInstruction(target, data)));
  }

  private cdata(): void {
    const start = this.at + 9;
    const end = this.source.indexOf("]]>", start);
    if (end === -1)
      this.fail(
        `CData section not finished\n${[...this.source.slice(start)].slice(0, -2).join("").slice(0, 50)}\n`,
        this.source.length,
      );
    this.at = end + 3;
    const data = this.source.slice(start, end);
    this.flush();
    this.append(createCData(this.owner, data));
  }

  private attributes(name: string): Array<RawAttribute> {
    const list: Array<RawAttribute> = [];
    this.space();
    while (!this.atEnd() && this.peek() !== ">" && !this.isAt("/>")) {
      const attribute = this.name();
      if (attribute == null) this.fail("error parsing attribute name\n");
      this.space();
      if (this.peek() !== "=")
        this.fail(`Specification mandates value for attribute ${attribute}\n`);
      this.at++;
      this.space();
      const value = this.attributeValue();
      if (list.some((entry) => entry.name === attribute))
        this.fail(`Attribute ${attribute} redefined\n`);
      list.push({ name: attribute, value });
      if (this.peek() === ">" || this.isAt("/>")) break;
      if (!this.space()) this.fail("attributes construct error\n");
    }
    const defaults = this.defaults.get(name) ?? [];
    for (const entry of defaults)
      if (list.every((given) => given.name !== entry.name)) list.push(entry);
    return list;
  }

  private startTag(): void {
    const line = this.line();
    this.at++;
    const name = this.name();
    if (name == null) this.fail("StartTag: invalid element name\n");
    const attributes = this.attributes(name);
    const scope = new Map(this.stack.at(-1)?.scope ?? [["xml", XML_NAMESPACE]]);
    const declared: Array<RawAttribute & { namespace: string }> = [];
    const plain: Array<RawAttribute & { namespace: string | null }> = [];
    for (const attribute of attributes) {
      const { prefix, local } = split(attribute.name);
      if (attribute.name === "xmlns") {
        scope.set("", attribute.value === "" ? null : attribute.value);
        declared.push({ ...attribute, namespace: XMLNS_NAMESPACE });
      } else if (prefix === "xmlns") {
        if (attribute.value === "")
          this.warn(`xmlns:${local}: Empty XML namespace is not allowed\n`);
        else if (local === "xml" && attribute.value !== XML_NAMESPACE)
          this.warn("xml namespace prefix mapped to wrong URI\n");
        else {
          scope.set(local, attribute.value);
          declared.push({ ...attribute, namespace: XMLNS_NAMESPACE });
        }
      } else plain.push({ ...attribute, namespace: null });
    }
    for (const attribute of plain) {
      const { prefix, local } = split(attribute.name);
      if (prefix == null) continue;
      const namespace = scope.get(prefix);
      if (namespace == null && this.failure != null)
        throw new DOMException(
          `${this.failure}Namespace prefix ${prefix} for attribute ${local} is not declared.`,
          "NamespaceError",
        );
      if (namespace == null)
        this.fail(
          `Namespace prefix ${prefix} for ${local} on ${split(name).local} is not defined\n`,
        );
      attribute.namespace = namespace;
    }
    const { prefix, local } = split(name);
    let namespace = scope.get(prefix ?? "") ?? null;
    let localName = local;
    if (prefix != null && namespace == null) {
      this.warn(`Namespace prefix ${prefix} on ${local} is not defined\n`);
      localName = name;
    }
    if (prefix == null) namespace = scope.get("") ?? null;
    const element = this.created(() =>
      createElement(localName, false, null, namespace),
    );
    if (namespace != null) slots(element).prefix = prefix;
    for (const attribute of [...declared, ...plain]) {
      if (attribute.namespace != null)
        slots(element).attributes.setNamespace(
          attribute.name,
          attribute.namespace,
        );
      writeAttribute(element, attribute.name, attribute.value);
    }
    this.flush();
    this.append(element);
    if (this.isAt("/>")) {
      this.at += 2;
      return;
    }
    if (this.peek() !== ">")
      this.fail(`Couldn't find end of Start Tag ${name}\n`);
    this.at++;
    this.stack.push({ element, name, line, scope, text: "" });
  }

  private endTag(): void {
    this.at += 2;
    const name = this.name() ?? "unparsable";
    this.space();
    if (this.peek() !== ">") this.fail("expected '>'\n");
    this.at++;
    const frame = this.stack.at(-1);
    if (frame?.name !== name)
      this.fail(
        `Opening and ending tag mismatch: ${frame?.name ?? ""} line ${frame?.line ?? 0} and ${name}\n`,
      );
    this.flush();
    this.stack.pop();
  }

  private content(floor: number): void {
    if (this.stack.length === floor && this.atEnd()) return;
    this.startTag();
    while (this.stack.length > floor) {
      if (this.atEnd()) {
        if (this.outer != null) this.fail("chunk is not well balanced\n");
        this.flush();
        const frame = this.stack.at(-1);
        this.fail(
          `Premature end of data in tag ${frame?.name ?? ""} line ${frame?.line ?? 0}\n`,
        );
      }
      this.step();
    }
  }

  private step(): void {
    const frame = this.stack.at(-1);
    if (frame == null) return;
    if (this.isAt("</")) this.endTag();
    else if (this.isAt("<!--")) this.comment();
    else if (this.isAt("<![CDATA[")) this.cdata();
    else if (this.isAt("<?")) this.instruction();
    else if (this.peek() === "<") this.startTag();
    else if (this.peek() === "&") {
      const start = this.at + 1;
      const resolved = this.reference();
      if (resolved != null) frame.text += resolved;
      else {
        const name = this.source.slice(start, this.at - 1);
        const floor = this.stack.length;
        this.nested(this.entities.get(name) ?? "", () => {
          while (!this.atEnd() && this.stack.length >= floor) this.step();
          if (this.stack.length !== floor)
            this.fail("chunk is not well balanced\n");
        });
      }
    } else this.text(frame);
  }

  private text(frame: Frame): void {
    const start = this.at;
    while (!this.atEnd() && this.peek() !== "<" && this.peek() !== "&") {
      if (this.isAt("]]>"))
        this.fail("Sequence ']]>' not allowed in content\n");
      const code = this.source.codePointAt(this.at) ?? 0;
      if (!isCharacter(code)) this.fail(`PCDATA invalid Char value ${code}\n`);
      this.at += code > 0xff_ff ? 2 : 1;
    }
    frame.text += this.source.slice(start, this.at);
  }

  private report(message: string): void {
    const make = (name: string, parent?: SNElement): SNElement => {
      const created = this.created(() =>
        createElement(name, false, null, HTML_NAMESPACE),
      );
      parent?.append(created);
      return created;
    };
    const error = make("parsererror");
    writeAttribute(error, "style", ERROR_STYLE);
    make("h3", error).append(
      this.created(() =>
        createText("This page contains the following errors:"),
      ),
    );
    const details = make("div", error);
    writeAttribute(details, "style", "font-family:monospace;font-size:12px");
    details.append(this.created(() => createText(message)));
    make("h3", error).append(
      this.created(() =>
        createText("Below is a rendering of the page up to the first error."),
      ),
    );
    let target = this.owner.documentElement as SNElement | null;
    if (target == null || slots(target).namespaceURI === SVG_NAMESPACE) {
      const root = target;
      const html = make("html");
      if (root != null) {
        const style = make("style", make("head", html));
        style.append(
          this.created(() =>
            createText(
              "html, body { height: 100% } parsererror + svg { width: 100%; height: 100% }",
            ),
          ),
        );
      }
      target = make("body", html);
      if (root != null) target.append(root);
      this.stack.length = 0;
      this.append(html);
    }
    invokeOn(target, "insertBefore", error, nodeTree.first(target));
  }

  fragment(context: SNElement, target: SNFragment, failure: string): void {
    this.failure = failure;
    const scope = new Map<string, string | null>([["xml", XML_NAMESPACE]]);
    for (
      let element: SNElement | null = context;
      element != null;
      element = nodeTree.element(element)
    ) {
      const { namespaceURI, prefix } = slots(element);
      if (namespaceURI != null && !scope.has(prefix ?? ""))
        scope.set(prefix ?? "", namespaceURI);
      for (const attribute of slots(element).attributes.facadeMap) {
        if (attribute.namespaceURI !== XMLNS_NAMESPACE) continue;
        const prefix =
          attribute.prefix === "xmlns"
            ? attribute.localName
            : attribute.localName === "xmlns"
              ? ""
              : null;
        if (prefix != null && !scope.has(prefix))
          scope.set(prefix, attribute.value === "" ? null : attribute.value);
      }
    }
    this.stack.push({ element: target, name: "", line: 1, scope, text: "" });
    let isWellFormed = true;
    try {
      while (!this.atEnd()) this.step();
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      isWellFormed = false;
    }
    if (!isWellFormed || this.stack.length !== 1)
      throw new DOMException(
        `${failure}The provided markup is invalid XML, and therefore cannot be inserted into an XML document.`,
        "SyntaxError",
      );
    this.flush();
  }

  run(): void {
    try {
      this.document();
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      const frame = this.stack.at(-1);
      if (frame != null && frame.text !== "")
        frame.element.append(this.created(() => createText("")));
    }
    if (this.error != null) this.report(this.error);
  }
}

const SUPPORTED = new Set([
  "text/html",
  "text/xml",
  "application/xml",
  "application/xhtml+xml",
  "image/svg+xml",
]);

export class DOMParser {
  parseFromString(...args: [string?: unknown, type?: unknown]): SNDocument {
    const context = "Failed to execute 'parseFromString' on 'DOMParser': ";
    if (args.length < 2)
      throw new TypeError(
        `${context}2 arguments required, but only ${args.length} present.`,
      );
    const source = trustedString(
      "TrustedHTML",
      args[0],
      String(args[0]),
      "DOMParser parseFromString",
      context,
    );
    const type = String(args[1]);
    if (!SUPPORTED.has(type))
      throw new TypeError(
        `${context}The provided value '${type}' is not a valid enum value of type SupportedType.`,
      );
    const created = newDocument(type, document.URL);
    if (type === "text/html") renderDocument(created, source);
    else new XMLParser(created, source).run();
    return created;
  }
}

export class XMLSerializer {
  serializeToString(...args: [root?: unknown]): string {
    const context =
      "Failed to execute 'serializeToString' on 'XMLSerializer': ";
    if (args.length === 0)
      throw new TypeError(`${context}1 argument required, but only 0 present.`);
    const [root] = args;
    if (!(root instanceof SNNode || root instanceof SNDocument))
      throw new TypeError(`${context}parameter 1 is not of type 'Node'.`);
    return xmlMarkup(root);
  }
}

idl(DOMParser);
idl(XMLSerializer);
for (const [prototype, name, length] of [
  [DOMParser.prototype, "parseFromString", 2],
  [XMLSerializer.prototype, "serializeToString", 1],
] as const) {
  const method: unknown = Reflect.get(prototype, name);
  if (typeof method === "function")
    Object.defineProperty(method, "length", { value: length });
}

export function parseXMLFragment(
  context: SNElement,
  markup: string,
  failure: string,
): SNFragment {
  const owner = ownerOf(context);
  const fragment = createdIn(owner, () => reacting(() => createFragment()));
  setOwner(fragment, owner);
  if (["script", "style"].includes(slots(context).tag))
    fragment.append(createdIn(owner, () => reacting(() => createText(markup))));
  else new XMLParser(owner, markup).fragment(context, fragment, failure);
  return fragment;
}

export const xmlGlobals = { DOMParser, XMLSerializer };
