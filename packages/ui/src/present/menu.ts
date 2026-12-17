import type { MenuEntry, PresentedView } from "@nativium/core/internal/native";
import {
  menuItems,
  MenuView,
  mountView,
  raiseView,
  trackView,
} from "@nativium/core/internal/native";
import type { AttachMenu, MenuHost } from "./overlay.ts";

const KINDS: Record<string, "item" | "checkbox" | "radio"> = {
  "nv-menuitem": "item",
  "nv-menuitemcheckbox": "checkbox",
  "nv-menuitemradio": "radio",
};

const keys = new WeakMap<Element, string>();
const checkers = new WeakMap<Element, (item: HTMLElement) => boolean>();
const counter = { next: 0 };

function keyOf(element: Element): string {
  const known = keys.get(element);
  if (known != null) return known;
  counter.next += 1;
  const key = `nv-${counter.next}`;
  keys.set(element, key);
  return key;
}

function collapse(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}

function textOf(element: Element): {
  title: string;
  shortcut: string;
  icon: Element | null;
} {
  let title = "";
  let shortcut = "";
  let icon: Element | null = null;
  const visit = (parent: Element): void => {
    for (const node of parent.childNodes) {
      if (!(node instanceof Element)) title += node.textContent;
      else if (node.localName === "svg") {
        if (icon == null && title.trim() === "") icon = node;
      } else if (node.localName === "kbd") shortcut += node.textContent;
      else if (node.getAttribute("aria-hidden") !== "true") visit(node);
    }
  };
  visit(element);
  return { title: collapse(title), shortcut: collapse(shortcut), icon };
}

function item(element: Element): MenuEntry {
  const kind = KINDS[element.localName] ?? "item";
  const { title, shortcut, icon } = textOf(element);
  return {
    kind,
    id: keyOf(element),
    title: element.getAttribute("label") ?? title,
    ...(element.hasAttribute("disabled") && { disabled: true }),
    ...(element.getAttribute("variant") === "destructive" && {
      destructive: true,
    }),
    ...(kind !== "item" && { checked: element.hasAttribute("checked") }),
    ...(shortcut !== "" && { shortcut }),
    ...(kind === "item" && icon != null && { icon }),
  };
}

type Section = { title?: string; children: Array<MenuEntry> };

function option(element: HTMLElement): MenuEntry {
  const owner = element.closest("nv-select");
  const isChecked = owner == null ? undefined : checkers.get(owner);
  return {
    kind: owner?.hasAttribute("multiple") === true ? "checkbox" : "radio",
    id: keyOf(element),
    title: element.getAttribute("label") ?? textOf(element).title,
    ...(element.hasAttribute("disabled") && { disabled: true }),
    checked: isChecked?.(element) ?? false,
  };
}

function submenu(element: Element): MenuEntry | null {
  const trigger = element.querySelector(":scope > nv-menuitem");
  if (trigger == null) return null;
  const menu = element.querySelector(":scope > nv-menu");
  const { title, icon } = textOf(trigger);
  return {
    kind: "submenu",
    id: keyOf(trigger),
    title: trigger.getAttribute("label") ?? title,
    ...(trigger.hasAttribute("disabled") && { disabled: true }),
    ...(icon != null && { icon }),
    children: menu == null ? [] : entries(menu),
  };
}

function group(element: Element): Section {
  const legend = element.querySelector(":scope > legend");
  const title =
    element.getAttribute("label") ??
    (legend == null ? null : textOf(legend).title);
  return {
    ...(title != null && { title }),
    children: entries(element).flatMap((entry) =>
      entry.kind === "section" ? entry.children : [entry],
    ),
  };
}

function place(element: Element, sections: Array<Section>): void {
  const current = sections.at(-1)?.children;
  switch (element.localName) {
    case "hr": {
      sections.push({ children: [] });
      break;
    }
    case "fieldset":
    case "optgroup": {
      sections.push(group(element), { children: [] });
      break;
    }
    case "option": {
      if (element instanceof HTMLElement) current?.push(option(element));
      break;
    }
    case "nv-submenu": {
      const entry = submenu(element);
      if (entry != null) current?.push(entry);
      break;
    }
    default: {
      if (Object.hasOwn(KINDS, element.localName)) current?.push(item(element));
    }
  }
}

export function entries(root: Element): Array<MenuEntry> {
  const sections: Array<Section> = [{ children: [] }];
  for (const element of root.children) place(element, sections);
  const filled = sections.filter((section) => section.children.length > 0);
  const [only] = filled;
  if (filled.length === 1 && only?.title == null) return only?.children ?? [];
  return filled.map((section) => ({ kind: "section", ...section }));
}

function find(root: Element, key: string): HTMLElement | null {
  for (const element of root.querySelectorAll<HTMLElement>(
    "nv-menuitem, nv-menuitemcheckbox, nv-menuitemradio, option",
  ))
    if (keys.get(element) === key) return element;
  return null;
}

export const attachMenu: AttachMenu = (host: MenuHost) => {
  let isShown = false;
  const raised: { view: PresentedView | null } = { view: null };
  if (host.isChecked != null) checkers.set(host.root, host.isChecked);
  const view = mountView(MenuView, host.root, {
    anchor: host.anchor,
    mode: host.mode,
    onrequest: () => {
      isShown = true;
      if (raised.view != null) raiseView(raised.view);
      host.opened();
      return menuItems(entries(host.root));
    },
    onselect: ({ id }) => {
      const element = find(host.root, id);
      if (element != null && host.select(element))
        return { keep: true, items: menuItems(entries(host.root)) };
      isShown = false;
      host.closed();
      return { keep: false, items: [] };
    },
    ondismissed: () => {
      isShown = false;
      host.closed();
    },
  });
  if (view == null) return null;
  const tracked: PresentedView = {
    name: "menu",
    surface: null,
    anchor: host.anchor,
    mode: host.mode,
    isOpen: () => isShown,
    userDismiss: () => view.methods.userDismiss(),
    userOpen: () => {
      view.methods.userOpen();
    },
    userSelect: (id, title) => {
      view.methods.userSelect(id, title);
    },
  };
  raised.view = tracked;
  const untrack = trackView(tracked);
  return {
    show: () => {
      if (isShown) return;
      isShown = true;
      raiseView(tracked);
      view.methods.show(menuItems(entries(host.root)));
    },
    hide: () => {
      if (!isShown) return;
      isShown = false;
      view.methods.dismiss();
    },
    destroy: () => {
      untrack();
      view.close();
    },
  };
};
