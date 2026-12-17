import type { Emit, Nodes, Quad } from "./dom.ts";
import type { Objects } from "./objects.ts";
import { backendIdOf, boxModel, nodeOf, own } from "./dom.ts";

type Color = { r: number; g: number; b: number; a?: number };
type Config = Partial<
  Record<"contentColor" | "paddingColor" | "borderColor" | "marginColor", Color>
>;

const DEFAULTS: Required<Config> = {
  contentColor: { r: 111, g: 168, b: 220, a: 0.66 },
  paddingColor: { r: 147, g: 196, b: 125, a: 0.55 },
  borderColor: { r: 255, g: 229, b: 153, a: 0.66 },
  marginColor: { r: 246, g: 178, b: 107, a: 0.66 },
};

function rgba({ r, g, b, a = 1 }: Color): string {
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function box(quad: Quad, color: Color): HTMLElement {
  const [left = 0, top = 0, right = 0] = quad;
  const bottom = quad[5] ?? 0;
  const element = own(document.createElement("div"));
  element.style.cssText = `position: fixed; left: ${left - scrollX}px; top: ${top - scrollY}px; width: ${Math.max(0, right - left)}px; height: ${Math.max(0, bottom - top)}px; background: ${rgba(color)}; pointer-events: none; margin: 0; padding: 0; border: 0; box-sizing: border-box;`;
  return element;
}

type Outlined = { element: Element; color: Color };

const LAYOUT_COLORS = {
  grid: { r: 255, g: 0, b: 255 },
  flex: { r: 154, g: 75, b: 255 },
};

function outline(element: Element, color: Color, style: string): HTMLElement {
  const rect = element.getBoundingClientRect();
  const frame = own(document.createElement("div"));
  frame.style.cssText = `position: absolute; left: ${rect.left + scrollX}px; top: ${rect.top + scrollY}px; width: ${rect.width}px; height: ${rect.height}px; border: 1px ${style} ${rgba(color)}; box-sizing: border-box; pointer-events: none; margin: 0; padding: 0;`;
  return frame;
}

export class Overlay {
  private readonly layouts = new Map<"grid" | "flex", HTMLElement>();
  private layer: HTMLElement | null = null;
  private isInspecting = false;
  private config: Config = {};
  private readonly emit: Emit;
  private readonly pick = (event: Event): void => {
    if (!this.isInspecting || !(event.target instanceof Element)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "pointermove" || event.type === "pointerdown") {
      this.highlight(event.target, this.config);
      return;
    }
    if (event.type !== "click") return;
    this.isInspecting = false;
    this.hide();
    this.emit("Overlay.inspectNodeRequested", {
      backendNodeId: backendIdOf(event.target),
    });
  };

  constructor(emit: Emit) {
    this.emit = emit;
  }

  highlight(element: Element, config: Config): void {
    this.hide();
    const model = boxModel(element);
    const colors = { ...DEFAULTS, ...config };
    const layer = own(document.createElement("div"));
    layer.style.cssText =
      "position: fixed; left: 0; top: 0; width: 0; height: 0; z-index: 2147483647; pointer-events: none;";
    layer.append(
      box(model.margin, colors.marginColor),
      box(model.border, colors.borderColor),
      box(model.padding, colors.paddingColor),
      box(model.content, colors.contentColor),
    );
    document.documentElement.append(layer);
    this.layer = layer;
  }

  hide(): void {
    this.layer?.remove();
    this.layer = null;
  }

  showLayouts(kind: "grid" | "flex", containers: Array<Outlined>): void {
    this.layouts.get(kind)?.remove();
    this.layouts.delete(kind);
    if (containers.length === 0) return;
    const layer = own(document.createElement("div"));
    layer.style.cssText =
      "position: absolute; left: 0; top: 0; width: 0; height: 0; z-index: 2147483646; pointer-events: none;";
    for (const { element, color } of containers) {
      layer.append(outline(element, color, "dashed"));
      for (const child of element.children)
        layer.append(outline(child, color, "dotted"));
    }
    document.documentElement.append(layer);
    this.layouts.set(kind, layer);
  }

  inspect(mode: string, config: Config): void {
    this.isInspecting = mode !== "none";
    this.config = config;
    if (!this.isInspecting) this.hide();
    for (const type of ["pointermove", "pointerdown", "pointerup", "click"])
      if (this.isInspecting)
        document.addEventListener(type, this.pick, { capture: true });
      else document.removeEventListener(type, this.pick, true);
  }

  close(): void {
    this.inspect("none", {});
    for (const layer of this.layouts.values()) layer.remove();
    this.layouts.clear();
  }
}

function outlined(
  nodes: Nodes,
  configs: unknown,
  colorOf: (entry: Record<string, unknown>) => Color | undefined,
  fallback: Color,
): Array<Outlined> {
  const found: Array<Outlined> = [];
  const entries = Array.isArray(configs)
    ? (configs as Array<Record<string, unknown>>)
    : [];
  for (const entry of entries) {
    const element = nodes.node(Number(entry.nodeId));
    if (element instanceof Element)
      found.push({ element, color: colorOf(entry) ?? fallback });
  }
  return found;
}

export function overlayCommand(
  overlay: Overlay,
  nodes: Nodes,
  objects: Objects,
  method: string,
  params: Record<string, unknown>,
): object | undefined {
  const config = (params.highlightConfig as Config | undefined) ?? {};
  switch (method) {
    case "highlightNode": {
      const node = nodeOf(nodes, objects, params);
      const element = node instanceof Element ? node : node.parentElement;
      if (element == null) overlay.hide();
      else overlay.highlight(element, config);
      return {};
    }
    case "hideHighlight": {
      overlay.hide();
      return {};
    }
    case "setInspectMode": {
      overlay.inspect(String(params.mode), config);
      return {};
    }
    case "setShowGridOverlays": {
      overlay.showLayouts(
        "grid",
        outlined(
          nodes,
          params.gridNodeHighlightConfigs,
          (entry) => {
            const grid = entry.gridHighlightConfig as
              | Partial<Record<"gridBorderColor" | "cellBorderColor", Color>>
              | undefined;
            return grid?.gridBorderColor ?? grid?.cellBorderColor;
          },
          LAYOUT_COLORS.grid,
        ),
      );
      return {};
    }
    case "setShowFlexOverlays": {
      overlay.showLayouts(
        "flex",
        outlined(
          nodes,
          params.flexNodeHighlightConfigs,
          (entry) => {
            const flex = entry.flexContainerHighlightConfig as
              | { containerBorder?: { color?: Color } }
              | undefined;
            return flex?.containerBorder?.color;
          },
          LAYOUT_COLORS.flex,
        ),
      );
      return {};
    }
    case "enable":
    case "disable":
    case "setShowViewportSizeOnResize":
    case "setShowScrollSnapOverlays":
    case "setShowContainerQueryOverlays":
    case "setShowIsolatedElements":
    case "setPausedInDebuggerMessage":
    case "highlightRect": {
      return {};
    }
    default: {
      return undefined;
    }
  }
}
