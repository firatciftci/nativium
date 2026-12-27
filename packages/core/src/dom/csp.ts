import type { SNDocument } from "#renderer";
import type { DeclaredPolicy, Policy, PolicyList } from "#web/csp";
import type { Parent, Source } from "#web/load";
import { nativeHost } from "#connection";
import {
  document,
  documentBaseURI,
  documentURL,
  headOf,
  isConnectedAnywhere,
  nodeTree,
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
  scriptNonce,
} from "#web/csp";
import { dispatch } from "#web/events";
import { appOrigin, engine } from "#web/load";
import { trustedString, trustedValueOf } from "#web/trusted-types";
import { treeHooks } from "./lists.ts";
import { incumbentGlobal, realmDocument } from "./realms.ts";
import { isOpaque, sandboxOf } from "./sandbox.ts";
import { nonceOf, setNonce } from "./svg-dom.ts";

const DECLARED_POLICIES = [] as Array<DeclaredPolicy>;
const RESPONSE_POLICIES = [] as Array<DeclaredPolicy>;
const HAS_ENTRY_NONCE = true as boolean;
const lists = new WeakMap<SNDocument, PolicyList>();
const metas = watchElements("meta");
const applied = new WeakSet<SNElement>();
const inserted = { metas: new Set<SNElement>(), isRescan: true };
const state = { declared: DECLARED_POLICIES, served: [] as Array<Policy> };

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
    url: () => documentURL(owner),
    self: () => self ?? documentURL(owner),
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

export function isDeclared({ text, disposition }: Policy): boolean {
  return declaredPolicies(state.declared).some(
    (policy) => policy.text === text && policy.disposition === disposition,
  );
}

export function servePolicies(
  served: Array<Policy>,
  { isNewPage = false }: { isNewPage?: boolean } = {},
): void {
  if (isNewPage) lists.delete(document);
  const { policies } = policiesOf(document);
  const others = policies.filter((policy) => !state.served.includes(policy));
  state.served = served.filter((policy) => !isDeclared(policy));
  policies.splice(0, policies.length, ...others, ...state.served);
  publishLoadPolicy();
}

export function sourceOf(owner: SNDocument): Source {
  const { policies, self } = policiesOf(owner);
  const sandbox = sandboxOf(owner);
  const url = documentURL(owner);
  const address = url.startsWith("about:") ? documentBaseURI(owner) : url;
  return {
    url,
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
  return policiesOf(realmDocument(incumbentGlobal()) ?? document);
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
  if (applied.has(meta)) return;
  const owner = ownerOf(meta);
  const equiv = readAttribute(meta, "http-equiv")?.toLowerCase();
  const content = readAttribute(meta, "content");
  if (equiv !== "content-security-policy" || content == null) return;
  applied.add(meta);
  const added = parsePolicies(content, "enforce", true).filter(
    ({ text }) =>
      owner !== document ||
      state.served.every((policy) => !(policy.isMeta && policy.text === text)),
  );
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

export function canLoad(directive: string, url: string, nonce = ""): boolean {
  return isAllowedURL(policiesOf(document), directive, url, {
    nonce,
    location: null,
  });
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

export function generatedCode(
  global: object,
  source: string | undefined,
  original: unknown,
): string | { error: string } | undefined {
  if (source === undefined) return undefined;
  const list = policiesOf(realmDocument(global) ?? document);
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
  engine.address = () => documentURL(document);
  nativeHost()?.setCodeGenerationCallback?.(generatedCode);
  publishLoadPolicy();
  policyState.current = currentPolicies;
  policyState.of = (global) =>
    policiesOf((global == null ? null : realmDocument(global)) ?? document);
  policyState.response = RESPONSE_POLICIES;
  policyState.entryNonce = () =>
    HAS_ENTRY_NONCE ? scriptNonce(policiesOf(document)) : "";
  treeHooks.attached.push((node) => {
    if (!(node instanceof SNElement)) return;
    const { tag } = slots(node);
    if (tag === "meta") inserted.metas.add(node);
    else if (tag === "head" || tag === "html") inserted.isRescan = true;
  });
  policyHooks.inserted = () => {
    const queued = inserted.isRescan ? metas : inserted.metas;
    inserted.isRescan = false;
    for (const meta of queued) {
      const parent = nodeTree.parent(meta);
      if (parent != null && parent === headOf(ownerOf(meta))) applyMeta(meta);
    }
    inserted.metas.clear();
  };
  policyHooks.parsedMeta = applyMeta;
  policyHooks.allowsURL = (element, directive, url) =>
    isAllowedURL(elementPolicies(element), directive, url);
  policyHooks.parentOf = (element) => parentOf(ownerOf(element));
  policyHooks.allowsStyle = (element, text) =>
    isAllowedInline(elementPolicies(element), "style-src-attr", text, {
      element,
    });
  policyHooks.inserted();
}

export { SecurityPolicyViolationEvent } from "#web/csp";
export { nonceOf } from "./svg-dom.ts";
