import type { MenuEntry } from "@nativium/core/internal/native";
import { NativeView, nodeIdOf } from "@nativium/core/internal/native";
import type { AttachMenu, MenuHost } from "./overlay.ts";

const KINDS: Record<string, "item" | "checkbox" | "radio"> = {
  "nv-menuitem": "item",
  "nv-menuitemcheckbox": "checkbox",
  "nv-menuitemradio": "radio",
};

const keys = new WeakMap<Element, string>();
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
  icon: number | null;
} {
  let title = "";
  let shortcut = "";
  let icon: number | null = null;
  const visit = (parent: Element): void => {
    for (const node of parent.childNodes) {
      if (!(node instanceof Element)) title += node.textContent;
      else if (node.localName === "svg") {
        if (icon == null && title.trim() === "") icon = nodeIdOf(node);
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
  return {
    ...(legend != null && { title: textOf(legend).title }),
    children: entries(element).flatMap((entry) =>
      entry.kind === "section" ? entry.children : [entry],
    ),
  };
}

export function entries(root: Element): Array<MenuEntry> {
  const sections: Array<Section> = [{ children: [] }];
  for (const element of root.children) {
    const name = element.localName;
    const current = sections.at(-1)?.children;
    if (Object.hasOwn(KINDS, name)) current?.push(item(element));
    else
      switch (name) {
        case "hr": {
          sections.push({ children: [] });
          break;
        }
        case "fieldset": {
          sections.push(group(element), { children: [] });
          break;
        }
        case "nv-submenu": {
          const entry = submenu(element);
          if (entry != null) current?.push(entry);

          break;
        }
        // No default
      }
  }
  const filled = sections.filter((section) => section.children.length > 0);
  const [only] = filled;
  if (filled.length === 1 && only?.title == null) return only?.children ?? [];
  return filled.map((section) => ({ kind: "section", ...section }));
}

function find(root: Element, key: string): HTMLElement | null {
  for (const element of root.querySelectorAll<HTMLElement>(
    "nv-menuitem, nv-menuitemcheckbox, nv-menuitemradio",
  ))
    if (keys.get(element) === key) return element;
  return null;
}

export const attachMenu: AttachMenu = (host: MenuHost) => {
  let isShown = false;
  const view = new NativeView(
    "menu",
    { anchor: nodeIdOf(host.anchor), mode: host.mode, open: false },
    (type, detail) => {
      switch (type) {
        case "menu-request": {
          isShown = true;
          view.update({ open: true });
          host.opened();
          return entries(host.root);
        }
        case "select": {
          const element = find(host.root, String(detail.id ?? ""));
          const isKept = element != null && host.select(element);
          if (!isKept) {
            isShown = false;
            view.update({ open: false });
            host.closed();
            return { keep: false };
          }
          return { keep: true, items: entries(host.root) };
        }
        case "dismissed": {
          isShown = false;
          host.closed();
          return null;
        }
        default: {
          return null;
        }
      }
    },
  );
  return {
    show: () => {
      if (isShown) return;
      isShown = true;
      view.update({ open: true });
      view.call("present", { items: entries(host.root) });
    },
    hide: () => {
      if (!isShown) return;
      isShown = false;
      view.update({ open: false });
      view.call("dismiss");
    },
    destroy: () => {
      view.destroy();
    },
  };
};
