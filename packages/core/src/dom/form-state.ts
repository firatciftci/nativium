import type { SNElement } from "#renderer";
import type { File } from "#web/form-data";
import {
  descendants,
  document,
  documentNodes,
  SNElement as Element,
  formOwner,
  hasAttributeOn,
  isConnectedNode,
  isDisabledControl,
  readAttribute,
  slots,
} from "#renderer";
import { FileList, FormData } from "#web/form-data";

type ControlState = Array<unknown>;
type SavedControl = [name: string, type: string, state: ControlState];
export type SavedFormState = Array<
  [key: string, controls: Array<SavedControl>]
>;

export type CustomControlState = { value: unknown; state: unknown };

export const formStateHooks: {
  custom: (element: SNElement) => CustomControlState | null;
  restore: (element: SNElement, saved: CustomControlState) => void;
} = { custom: () => null, restore: () => {} };

const STATEFUL_TAGS = new Set(["input", "select", "textarea"]);
const UNSAVED_INPUTS = new Set(["hidden", "password"]);
const LIST_ITEMS = new Set(["hr", "optgroup", "option"]);

function get(element: SNElement, name: string): unknown {
  return Reflect.get(element, name);
}

function isCustom(element: SNElement): boolean {
  return formStateHooks.custom(element) != null;
}

function controls(): Array<SNElement> {
  const found: Array<SNElement> = [];
  for (const node of documentNodes(document)) {
    if (!(node instanceof Element)) continue;
    for (const element of [node, ...descendants(node)])
      if (STATEFUL_TAGS.has(slots(element).tag) || isCustom(element))
        found.push(element);
  }
  return found;
}

function ownerForState(element: SNElement): SNElement | null {
  return hasAttributeOn(element, "form") ? null : formOwner(element);
}

function controlType(element: SNElement): string {
  const { tag } = slots(element);
  if (isCustom(element)) return tag;
  if (tag === "select")
    return hasAttributeOn(element, "multiple")
      ? "select-multiple"
      : "select-one";
  return tag === "input" ? String(get(element, "type")) : tag;
}

function isOff(element: SNElement | null): boolean {
  return (
    element != null &&
    readAttribute(element, "autocomplete")?.toLowerCase() === "off"
  );
}

function shouldSave(element: SNElement): boolean {
  if (!isConnectedNode(element) || isOff(formOwner(element))) return false;
  if (isCustom(element)) return true;
  return !isOff(element) && !UNSAVED_INPUTS.has(controlType(element));
}

function listItems(select: SNElement): Array<SNElement> {
  return [...descendants(select)].filter((item) =>
    LIST_ITEMS.has(slots(item).tag),
  );
}

function customValue(value: unknown): unknown {
  return value instanceof FormData ? [...value.entries()] : value;
}

function selectState(select: SNElement, type: string): ControlState {
  const state: ControlState = [];
  for (const [index, item] of listItems(select).entries()) {
    if (slots(item).tag !== "option" || get(item, "selected") !== true)
      continue;
    state.push(get(item, "value"), index);
    if (type === "select-one") break;
  }
  return state;
}

function stateOf(element: SNElement): ControlState {
  const custom = formStateHooks.custom(element);
  if (custom != null) {
    if (custom.value == null && custom.state == null) return [];
    return [customValue(custom.value), customValue(custom.state)];
  }
  const type = controlType(element);
  if (type === "textarea")
    return slots(element).isValueDirty ? [get(element, "value")] : [];
  if (type.startsWith("select-")) return selectState(element, type);
  if (type === "checkbox" || type === "radio")
    return [get(element, "checked") === true ? "on" : "off"];
  if (type === "file") return [...(get(element, "files") as FileList)];
  const value = get(element, "value");
  return value === get(element, "defaultValue") ? [] : [value];
}

function formSignature(form: SNElement, all: Array<SNElement>): string {
  const action = URL.parse(
    readAttribute(form, "action") ?? "",
    document.baseURI,
  );
  if (action != null) action.search = "";
  const names: Array<string> = [];
  for (const control of all) {
    if (names.length === 2) break;
    const name = readAttribute(control, "name") ?? "";
    if (name !== "" && !isCustom(control) && ownerForState(control) === form)
      names.push(`${name} `);
  }
  const prefix = hasAttributeOn(form, "action") ? (action?.href ?? "") : "";
  return `${prefix} [${names.join("")}]`;
}

function keyGenerator(all: Array<SNElement>): (element: SNElement) => string {
  const keys = new Map<SNElement, string>();
  const counts = new Map<string, number>();
  return (element) => {
    const form = ownerForState(element);
    if (form == null) return "No owner";
    const known = keys.get(form);
    if (known != null) return known;
    const signature = formSignature(form, all);
    const index = counts.get(signature) ?? 0;
    counts.set(signature, index + 1);
    const key = `${signature} #${index}`;
    keys.set(form, key);
    return key;
  };
}

export function saveFormState(): SavedFormState | undefined {
  const all = controls();
  const keyOf = keyGenerator(all);
  const saved = new Map<string, Array<SavedControl>>();
  for (const control of all) {
    if (!shouldSave(control)) continue;
    const key = keyOf(control);
    const list = saved.get(key) ?? [];
    saved.set(key, list);
    list.push([
      readAttribute(control, "name") ?? "",
      controlType(control),
      stateOf(control),
    ]);
  }
  return saved.size === 0 ? undefined : [...saved];
}

function restoreSelect(select: SNElement, state: ControlState): void {
  const items = listItems(select);
  for (const item of items)
    if (slots(item).tag === "option") Reflect.set(item, "selected", false);
  const isOption = (item: SNElement | undefined, value: unknown): boolean =>
    item != null &&
    slots(item).tag === "option" &&
    get(item, "value") === value;
  for (let at = 0; at + 1 < state.length; at += 2) {
    const value = state[at];
    const exact = items[Number(state[at + 1])];
    const option = isOption(exact, value)
      ? exact
      : items.find((item) => isOption(item, value));
    if (option != null) Reflect.set(option, "selected", true);
    if (controlType(select) === "select-one") return;
  }
}

function restoredValue(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const data = new FormData();
  for (const [name, entry] of value as Array<[string, string | File]>)
    data.append(name, entry);
  return data;
}

function apply(element: SNElement, state: ControlState): void {
  if (isCustom(element)) {
    formStateHooks.restore(element, {
      value: restoredValue(state[0]),
      state: restoredValue(state[1]),
    });
    return;
  }
  const type = controlType(element);
  if (type.startsWith("select-")) restoreSelect(element, state);
  else if (type === "checkbox" || type === "radio")
    Reflect.set(element, "checked", state[0] === "on");
  else if (type === "file")
    Reflect.set(element, "files", new FileList(state as Array<File>));
  else Reflect.set(element, "value", String(state[0]));
}

function isDirty(element: SNElement): boolean {
  return isCustom(element)
    ? element.matches(":focus-within")
    : slots(element).isUserEdited;
}

function restoreAll(saved: SavedFormState): void {
  const pending = new Map(saved.map(([key, list]) => [key, [...list]]));
  const all = controls();
  const keyOf = keyGenerator(all);
  const finished = new Set<SNElement>();
  const ordered: Array<SNElement> = [];
  for (const control of all) {
    const owner = ownerForState(control);
    if (owner == null) ordered.push(control);
    else if (!finished.has(owner)) {
      finished.add(owner);
      ordered.push(...all.filter((member) => ownerForState(member) === owner));
    }
  }
  for (const control of ordered) {
    if (!shouldSave(control)) continue;
    const list = pending.get(keyOf(control)) ?? [];
    const name = readAttribute(control, "name") ?? "";
    const type = controlType(control);
    const index = list.findIndex(
      (entry) => entry[0] === name && entry[1] === type,
    );
    if (index === -1) continue;
    const state = (list.splice(index, 1)[0] ?? ["", "", []])[2];
    if (
      state.length === 0 ||
      isDisabledControl(control) ||
      hasAttributeOn(control, "readonly")
    )
      continue;
    if (!isDirty(control)) apply(control, state);
  }
}

export function restoreFormState(saved: SavedFormState | undefined): void {
  if (saved != null) setTimeout(restoreAll, 0, saved);
}
