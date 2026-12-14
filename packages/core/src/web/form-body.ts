import { fileWithRawType, FormData } from "./form-data.ts";

const CR = 13;
const LF = 10;

function failed(): TypeError {
  return new TypeError("Failed to fetch");
}

function essence(contentType: string): string {
  const trimmed = contentType.trimStart();
  const end = trimmed.search(/[\s,;]/u);
  return (end === -1 ? trimmed : trimmed.slice(0, end)).toLowerCase();
}

const PARAMETER =
  /[\t ]*;[\t ]*([!#$%&'*+\-.^\w`|~]+)[\t ]*=[\t ]*(?:"((?:[^"\\]|\\.)*)"|([!#$%&'*+\-.^\w`|~]+))[\t ]*/uy;

function parameters(text: string, start: number): Map<string, string> | null {
  const found = new Map<string, string>();
  PARAMETER.lastIndex = start;
  let end = start;
  let match = PARAMETER.exec(text);
  while (match != null) {
    const [, name = "", quoted, token = ""] = match;
    found.set(
      name.toLowerCase(),
      quoted == null ? token : quoted.replaceAll(/\\(.)/gu, "$1"),
    );
    end = PARAMETER.lastIndex;
    match = PARAMETER.exec(text);
  }
  return text.slice(end).trim() === "" ? found : null;
}

function boundaryOf(contentType: string): string {
  const trimmed = contentType.trim();
  const end = trimmed.search(/[\s;]/u);
  const params = parameters(trimmed, end === -1 ? trimmed.length : end);
  const boundary = params?.get("boundary");
  if (boundary == null || boundary === "")
    throw new TypeError("Invalid MIME type");
  return boundary;
}

function indexOf(bytes: Uint8Array, needle: Uint8Array, from: number): number {
  const last = bytes.length - needle.length;
  for (let index = from; index <= last; index++) {
    let isMatches = true;
    for (let offset = 0; offset < needle.length; offset++)
      if (bytes[index + offset] !== needle[offset]) {
        isMatches = false;
        break;
      }
    if (isMatches) return index;
  }
  return -1;
}

function afterDelimiter(bytes: Uint8Array, start: number): number | null {
  if (bytes[start] === 45 && bytes[start + 1] === 45) return null;
  let index = start;
  while (bytes[index] === 32 || bytes[index] === 9) index++;
  if (bytes[index] !== CR || bytes[index + 1] !== LF) throw failed();
  return index + 2;
}

const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function decoded(bytes: Uint8Array): string {
  try {
    return strict.decode(bytes);
  } catch {
    throw failed();
  }
}

function headersOf(text: string): Map<string, string> {
  const headers = new Map<string, string>();
  for (const line of text.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0 || line.startsWith(" ") || line.startsWith("\t"))
      throw failed();
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return headers;
}

function addPart(form: FormData, head: string, body: Uint8Array): void {
  const headers = headersOf(head);
  const disposition = headers.get("content-disposition") ?? "";
  const semicolon = disposition.indexOf(";");
  const kind = (
    semicolon === -1 ? disposition : disposition.slice(0, semicolon)
  ).trim();
  const params =
    semicolon === -1
      ? new Map<string, string>()
      : parameters(disposition, semicolon);
  const name = params?.get("name");
  if (kind !== "form-data" || params == null || name == null) throw failed();
  const filename = params.get("filename");
  if (filename == null) {
    form.append(name, decoded(body));
    return;
  }
  form.append(
    name,
    fileWithRawType(
      body,
      filename,
      headers.get("content-type") ?? "text/plain",
    ),
  );
}

function multipart(bytes: Uint8Array, boundary: string): FormData {
  const delimiter = new TextEncoder().encode(`--${boundary}`);
  const separator = new Uint8Array([CR, LF, ...delimiter]);
  const form = new FormData();
  let found = indexOf(bytes, delimiter, 0);
  if (found !== 0) {
    found = indexOf(bytes, separator, 0);
    if (found === -1) throw failed();
    found += 2;
  }
  let next = afterDelimiter(bytes, found + delimiter.length);
  while (next != null) {
    const blank = indexOf(bytes, new Uint8Array([CR, LF, CR, LF]), next);
    const isEmpty = bytes[next] === CR && bytes[next + 1] === LF;
    if (blank === -1 && !isEmpty) throw failed();
    const head = isEmpty ? "" : decoded(bytes.subarray(next, blank));
    const bodyStart = isEmpty ? next + 2 : blank + 4;
    const end = indexOf(bytes, separator, bodyStart);
    if (end === -1) throw failed();
    addPart(form, head, bytes.subarray(bodyStart, end));
    next = afterDelimiter(bytes, end + separator.length);
  }
  return form;
}

export function parseFormBody(
  bytes: Uint8Array,
  contentType: string | null,
): FormData {
  const type = essence(contentType ?? "");
  if (type === "multipart/form-data")
    return multipart(bytes, boundaryOf(contentType ?? ""));
  if (type !== "application/x-www-form-urlencoded") throw failed();
  const form = new FormData();
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  const entries = new URLSearchParams(text);
  for (const [name, value] of entries) form.append(name, value);
  return form;
}
