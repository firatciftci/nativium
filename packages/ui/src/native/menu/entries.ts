import type { MenuEntry } from "@nativium/core/internal/native";
import { nodeId } from "#shared";

type SectionEntry = Extract<MenuEntry, { kind: "section" }>;

function isSection(entry: MenuEntry): entry is SectionEntry {
  return entry.kind === "section";
}

type Section = { title?: string | undefined; children: Array<MenuEntry> };
type Text = { title: string; shortcut: string; icon: number | null };

function isShortcut(element: HTMLElement): boolean {
  return (
    element.dataset.nativiumMenu === "shortcut" ||
    (element.dataset.slot ?? "").endsWith("shortcut")
  );
}

function collapse(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}

function collect(element: HTMLElement, text: Text): void {
  for (const node of element.childNodes) {
    if (node instanceof SVGSVGElement) {
      if (text.icon == null && text.title.trim() === "")
        text.icon = nodeId(node);
    } else if (!(node instanceof HTMLElement))
      text.title += node.textContent ?? "";
    else if (node.getAttribute("aria-hidden") === "true") continue;
    else if (isShortcut(node)) text.shortcut += node.textContent;
    else collect(node, text);
  }
}

function textOf(element: HTMLElement): Text {
  const text: Text = { title: "", shortcut: "", icon: null };
  collect(element, text);
  return {
    title: collapse(text.title),
    shortcut: collapse(text.shortcut),
    icon: text.icon,
  };
}

function* elements(root: Element): Generator<HTMLElement> {
  for (const candidate of root.children) {
    if (candidate instanceof HTMLElement) yield candidate;
  }
}

function descendant(root: Element, role: string): HTMLElement | null {
  for (const candidate of elements(root)) {
    if (candidate.dataset.nativiumMenu === role) return candidate;
    const nested = descendant(candidate, role);
    if (nested != null) return nested;
  }
  return null;
}

function item(
  element: HTMLElement,
  kind: "item" | "checkbox" | "radio",
): MenuEntry {
  const { title, shortcut, icon } = textOf(element);
  return {
    kind,
    id: element.id,
    title: element.dataset.nativiumTitle ?? title,
    ...("disabled" in element.dataset && { disabled: true }),
    ...(element.dataset.variant === "destructive" && { destructive: true }),
    ...(kind !== "item" && { checked: element.dataset.state === "checked" }),
    ...(shortcut !== "" && { shortcut }),
    ...(kind === "item" && icon != null && { icon }),
  };
}

function submenu(element: HTMLElement): MenuEntry | null {
  const trigger = descendant(element, "sub-trigger");
  if (trigger == null) return null;
  const content = descendant(element, "sub-content");
  const { title, icon } = textOf(trigger);
  return {
    kind: "submenu",
    id: trigger.id,
    title,
    ...("disabled" in trigger.dataset && { disabled: true }),
    ...(icon != null && { icon }),
    children: content == null ? [] : entries(content),
  };
}

class Sections {
  private current: Section = { children: [] };
  private readonly all: Array<Section> = [this.current];

  add(...entries: Array<MenuEntry>): void {
    this.current.children.push(...entries);
  }

  start(title?: string): void {
    this.current = { title, children: [] };
    this.all.push(this.current);
  }

  nest(nested: Array<MenuEntry>): void {
    const sections = nested.filter((entry) => isSection(entry));
    if (sections.length !== nested.length) {
      this.add(...nested);
      return;
    }
    for (const entry of sections) {
      this.start(entry.title);
      this.add(...entry.children);
    }
    this.start();
  }

  entries(): Array<MenuEntry> {
    const filled = this.all.filter((section) => section.children.length > 0);
    const [only] = filled;
    if (filled.length === 1 && only?.title == null) return only?.children ?? [];
    return filled.map((section) => ({ kind: "section", ...section }));
  }
}

export function entries(root: Element): Array<MenuEntry> {
  const sections = new Sections();
  for (const element of elements(root)) {
    const role = element.dataset.nativiumMenu;
    switch (role) {
      case "item":
      case "checkbox":
      case "radio": {
        sections.add(item(element, role));
        break;
      }
      case "separator": {
        sections.start();
        break;
      }
      case "label": {
        sections.start(textOf(element).title);
        break;
      }
      case "sub": {
        const entry = submenu(element);
        if (entry != null) sections.add(entry);

        break;
      }
      default: {
        sections.nest(entries(element));
      }
    }
  }
  return sections.entries();
}

export function findById(root: Element, id: string): HTMLElement | null {
  for (const candidate of elements(root)) {
    if (candidate.id === id) return candidate;
    const nested = findById(candidate, id);
    if (nested != null) return nested;
  }
  return null;
}

type Handler = (event: Event) => boolean;

export class Handlers {
  private readonly handlers = new Map<string, Handler>();

  register(id: string, shouldKeepOpen: Handler): () => void {
    this.handlers.set(id, shouldKeepOpen);
    return () => {
      if (this.handlers.get(id) === shouldKeepOpen) this.handlers.delete(id);
    };
  }

  get(id: string): Handler | undefined {
    return this.handlers.get(id);
  }
}

export { type MenuEntry } from "@nativium/core/internal/native";
