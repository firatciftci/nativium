import type { SNDocument } from "#renderer";
import type { DeclaredPolicy, Policy, PolicyList } from "#web/csp";
import type { Parent, Source } from "#web/load";
import { nativeHost } from "#connection";
import {
  document,
  isConnectedAnywhere,
  ownerOf,
  policyHooks,
  readAttribute,
  slots,
  SNElement,
  watchElements,
} from "#renderer";
import { rememberClaims } from "#web/classic-script";
import {
  declaredPolicies,
  evalRefusal,
  hasTrustedTypesEval,
  isAllowedInline,
  isAllowedURL,
  loadPolicy,
  parsePolicies,
  policyState,
} from "#web/csp";
import { dispatch } from "#web/events";
import { appOrigin, engine } from "#web/load";
import { trustedString, trustedValueOf } from "#web/trusted-types";
import { treeHooks } from "./lists.ts";
import { incumbentGlobal } from "./realms.ts";
import { isOpaque, sandboxOf } from "./sandbox.ts";
import { nonceOf, setNonce } from "./svg-dom.ts";

const DECLARED_POLICIES = [] as Array<DeclaredPolicy>;
const RESPONSE_POLICIES = [] as Array<DeclaredPolicy>;
const lists = new WeakMap<SNDocument, PolicyList>();
const metas = watchElements("meta");
const applied = new WeakSet<SNElement>();
const inserted = { metas: new Set<SNElement>(), isRescan: true };
const state = { declared: DECLARED_POLICIES };

export const metaPolicies: {
  added: (owner: SNDocument, policies: Array<Policy>) => void;
} = { added: () => {} };

function create(
  owner: SNDocument,
  policies: Array<Policy>,
  self: string | null,
): PolicyList {
  return {
    policies,
    url: () => owner.URL,
    self: () => self ?? owner.URL,
    referrer: () => owner.referrer,
    deliver: (event, target) => {
      const isElementTarget =
        target instanceof SNElement &&
        isConnectedAnywhere(target) &&
        ownerOf(target) === owner;
      dispatch(isElementTarget ? target : owner, event);
    },
  };
}

export function policiesOf(owner: SNDocument): PolicyList {
  const found = lists.get(owner);
  if (found != null) return found;
  const list = create(
    owner,
    owner === document ? declaredPolicies(state.declared) : [],
    null,
  );
  lists.set(owner, list);
  return list;
}

export function setPolicies(
  owner: SNDocument,
  policies: Array<Policy>,
  self: string,
): void {
  lists.set(owner, create(owner, [...policies], self));
}

export function sourceOf(owner: SNDocument): Source {
  const { policies, self } = policiesOf(owner);
  const sandbox = sandboxOf(owner);
  const address = owner.URL.startsWith("about:") ? owner.baseURI : owner.URL;
  return {
    url: owner.URL,
    origin: isOpaque(sandbox) ? "null" : appOrigin(),
    referrer: address.split("#", 1)[0] ?? "",
    policies: [...policies],
    self: self(),
    sandbox,
  };
}

export function parentOf(owner: SNDocument): Parent {
  const list = policiesOf(owner);
  return { list, policies: [...list.policies] };
}

export function currentPolicies(): PolicyList {
  const global = incumbentGlobal();
  if (global === globalThis) return policiesOf(document);
  const owner: unknown = Reflect.get(global, "document");
  return policiesOf(owner instanceof Object ? (owner as SNDocument) : document);
}

function publishLoadPolicy(): void {
  nativeHost()?.setLoadPolicy?.(
    loadPolicy(policiesOf(document), ["font-src", "img-src"]),
  );
}

export function setDeclaredPolicies(declared: Array<DeclaredPolicy>): void {
  state.declared = declared;
  policyState.response = declared;
  lists.delete(document);
  publishLoadPolicy();
}

function applyMeta(meta: SNElement): void {
  const parent = meta.parentNode;
  if (
    !(parent instanceof SNElement) ||
    slots(parent).tag !== "head" ||
    applied.has(meta)
  )
    return;
  const owner = meta.ownerDocument;
  if (owner?.head == null || parent !== owner.head) return;
  const equiv = readAttribute(meta, "http-equiv")?.toLowerCase();
  const content = readAttribute(meta, "content");
  if (equiv !== "content-security-policy" || content == null) return;
  applied.add(meta);
  const added = parsePolicies(content, "enforce", true);
  policiesOf(owner).policies.push(...added);
  metaPolicies.added(owner, added);
  if (owner === document) publishLoadPolicy();
}

export function elementPolicies(element: SNElement): PolicyList {
  return policiesOf(ownerOf(element));
}

export function hideNonce(element: SNElement): void {
  const attribute = readAttribute(element, "nonce");
  if (attribute == null || attribute === "" || !element.isConnected) return;
  const isHeader = elementPolicies(element).policies.some(
    (policy) => !policy.isMeta,
  );
  if (!isHeader) return;
  const value = nonceOf(element);
  element.setAttribute("nonce", "");
  setNonce(element, value);
}

export function canLoad(directive: string, url: string): boolean {
  return isAllowedURL(policiesOf(document), directive, url, { location: null });
}

const REQUIRED_SCRIPT = "This document requires 'TrustedScript' assignment.";
const TRUSTED_EVAL =
  "Evaluating a string as JavaScript violates this document's Trusted Type assignment requirements.";

function trustedSource(
  source: string,
  isFunction: boolean,
): string | { error: string } {
  try {
    return trustedString(
      "TrustedScript",
      source,
      source,
      isFunction ? "Function" : "eval",
      "",
    );
  } catch (error) {
    if (error instanceof TypeError && error.message === REQUIRED_SCRIPT)
      return { error: TRUSTED_EVAL };
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function functionSource(args: Array<unknown>): string {
  const texts = args.map(
    (arg) => trustedValueOf(arg, "TrustedScript") ?? String(arg),
  );
  return `(function anonymous(${texts.slice(0, -1).join(",")}\n) {\n${texts.at(-1) ?? ""}\n})`;
}

function generatedCode(
  global: object,
  source: string | undefined,
  original: unknown,
): string | { error: string } | undefined {
  if (source === undefined) return undefined;
  const owner: unknown = Reflect.get(global, "document");
  const list = policiesOf(
    owner instanceof Object ? (owner as SNDocument) : document,
  );
  const isFunction = Array.isArray(original);
  const values: Array<unknown> = isFunction ? original : [original];
  const isTrusted =
    values.length > 0 &&
    values.every((value) => trustedValueOf(value, "TrustedScript") != null);
  const compiled = isFunction ? functionSource(values) : source;
  const text = isTrusted ? compiled : trustedSource(compiled, isFunction);
  if (typeof text !== "string") return text;
  rememberClaims(text);
  const refusal =
    isTrusted && hasTrustedTypesEval(list) ? null : evalRefusal(list, text);
  if (refusal != null) return { error: refusal };
  return text === compiled ? undefined : text;
}

export function installPolicies(): void {
  engine.address = () => document.URL;
  nativeHost()?.setCodeGenerationCallback?.(generatedCode);
  publishLoadPolicy();
  policyState.current = currentPolicies;
  policyState.response = RESPONSE_POLICIES;
  treeHooks.attached.push((node) => {
    if (!(node instanceof SNElement)) return;
    const { tag } = slots(node);
    if (tag === "meta") inserted.metas.add(node);
    else if (tag === "head" || tag === "html") inserted.isRescan = true;
  });
  policyHooks.inserted = () => {
    const queued = inserted.isRescan ? metas : inserted.metas;
    inserted.isRescan = false;
    for (const meta of queued) applyMeta(meta);
    inserted.metas.clear();
  };
  policyHooks.allowsURL = (element, directive, url) =>
    isAllowedURL(elementPolicies(element), directive, url);
  policyHooks.allowsStyle = (element, text) =>
    isAllowedInline(elementPolicies(element), "style-src-attr", text, {
      element,
    });
  policyHooks.inserted();
}

export { SecurityPolicyViolationEvent } from "#web/csp";
export { nonceOf } from "./svg-dom.ts";
