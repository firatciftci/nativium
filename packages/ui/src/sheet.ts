import type { ClosedBy } from "./dialog.ts";
import type { Overlay } from "./present/overlay.ts";
import { NvDialog } from "./dialog.ts";
import { adopt, define } from "./element.ts";

const STYLE = `
:host {
  width: 100%;
  max-width: 100%;
  max-height: calc(100% - 2em);
  border: none;
  border-radius: 12px 12px 0 0;
  box-sizing: border-box;
}
dialog {
  position: fixed;
  inset: 0;
  margin: auto 0 0;
  transition: translate 0.3s ease, height 0.3s ease;
}
dialog.dragging {
  transition: none;
}
.handle {
  display: block;
  box-sizing: content-box;
  width: 36px;
  height: 5px;
  margin: -0.5em auto 0.5em;
  padding: 0.5em 2em;
  background: currentColor content-box;
  border-radius: 999px;
  opacity: 0.3;
  touch-action: none;
  cursor: grab;
}
.shade {
  position: fixed;
  width: 0;
  height: 0;
  background: var(--nv-backdrop, rgb(0 0 0 / 0.1));
}
dialog[data-nativium-surface] .handle {
  display: none;
}
`;

const RECENT = 100;

type Detent = { height: number } | { fraction: number };

function detentOf(point: string): Detent {
  return point.endsWith("px")
    ? { height: Number(point.slice(0, -2)) }
    : { fraction: Number(point) };
}

function cssOf(detent: Detent): string {
  return "height" in detent
    ? `${detent.height}px`
    : `calc(${detent.fraction} * 100dvh)`;
}

function pixelsOf(detent: Detent): number {
  return "height" in detent ? detent.height : detent.fraction * innerHeight;
}

export class NvSheet extends NvDialog {
  static override readonly observedAttributes = [
    ...NvDialog.observedAttributes,
    "snap-points",
    "snap-point",
    "modal",
    "backdrop-from",
  ];

  #shade = document.createElement("div");
  #drag: {
    y: number;
    height: number;
    dy: number;
    samples: Array<{ y: number; time: number }>;
  } | null = null;

  protected override readonly kind: Overlay["name"] = "sheet";

  constructor() {
    super();
    const root = this.shadowRoot;
    if (root == null) return;
    adopt(root, STYLE);
    this.#shade.className = "shade";
    root.prepend(this.#shade);
    const handle = document.createElement("div");
    handle.className = "handle";
    handle.part.add("handle");
    this.dialog.prepend(handle);
    handle.addEventListener("pointerdown", (event) => {
      this.#start(event, handle);
    });
    handle.addEventListener("pointermove", (event) => {
      this.#move(event);
    });
    handle.addEventListener("pointerup", (event) => {
      this.#end(event);
    });
    handle.addEventListener("pointercancel", () => {
      this.#settle();
    });
  }

  #points(): Array<string> {
    return (this.getAttribute("snap-points") ?? "")
      .split(/\s+/)
      .filter((point) => point !== "");
  }

  #selected(): number {
    const points = this.#points();
    const index = points.indexOf(this.snapPoint ?? "");
    return index === -1 && points.length > 0 ? 0 : index;
  }

  #snap(index: number): void {
    const point = this.#points()[index];
    if (point == null || point === this.snapPoint) return;
    this.snapPoint = point;
    this.dispatchEvent(new Event("snap"));
  }

  #layout(): void {
    const point = this.#points()[this.#selected()];
    this.dialog.style.height = point == null ? "" : cssOf(detentOf(point));
  }

  #start(event: PointerEvent, handle: HTMLElement): void {
    handle.setPointerCapture(event.pointerId);
    this.dialog.classList.add("dragging");
    this.#drag = {
      y: event.clientY,
      height: this.dialog.getBoundingClientRect().height,
      dy: 0,
      samples: [{ y: event.clientY, time: event.timeStamp }],
    };
  }

  #move(event: PointerEvent): void {
    const drag = this.#drag;
    if (drag == null) return;
    drag.dy = event.clientY - drag.y;
    drag.samples.push({ y: event.clientY, time: event.timeStamp });
    if (this.#points().length === 0)
      this.dialog.style.translate = `0 ${Math.max(0, drag.dy)}px`;
    else this.dialog.style.height = `${Math.max(0, drag.height - drag.dy)}px`;
  }

  #end(event: PointerEvent): void {
    const drag = this.#drag;
    if (drag == null) return;
    const first = drag.samples.find(
      (sample) => event.timeStamp - sample.time <= RECENT,
    );
    const velocity =
      first == null
        ? 0
        : (event.clientY - first.y) /
          Math.max(RECENT, event.timeStamp - first.time);
    const projected = drag.height - drag.dy - velocity * 200;
    const heights = this.#points().map((point) => pixelsOf(detentOf(point)));
    const lowest = Math.min(...heights, drag.height);
    if (projected < lowest / 2 && this.request("outside")) {
      this.#settle();
      return;
    }
    let nearest = this.#selected();
    for (const [index, height] of heights.entries())
      if (
        Math.abs(height - projected) <
        Math.abs((heights[nearest] ?? 0) - projected)
      )
        nearest = index;
    this.#snap(nearest);
    this.#settle();
  }

  #settle(): void {
    this.#drag = null;
    this.dialog.classList.remove("dragging");
    this.dialog.style.translate = "";
    this.#layout();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#layout();
  }

  get snapPoint(): string | null {
    return this.getAttribute("snap-point");
  }

  set snapPoint(value: string | null) {
    if (value == null) {
      this.removeAttribute("snap-point");
      return;
    }
    this.setAttribute("snap-point", value);
  }

  protected override defaultClosedBy(): ClosedBy {
    return this.isModal() ? "any" : "closerequest";
  }

  protected override isModal(): boolean {
    return this.getAttribute("modal") !== "false";
  }

  protected override props(): Record<string, unknown> {
    const points = this.#points();
    return {
      detents: points.map((point) => detentOf(point)),
      selected: this.#selected(),
      modal: this.isModal(),
      overlay: this.#shade,
      fade: Number(this.getAttribute("backdrop-from") ?? points.length - 1),
      grabber: true,
      dismissible: this.closedBy !== "none",
    };
  }

  protected override nativeEvent(
    type: string,
    detail: Record<string, unknown>,
  ): unknown {
    if (type === "detent" && typeof detail.index === "number")
      this.#snap(detail.index);
    return null;
  }

  protected override updated(): void {
    this.#layout();
    super.updated();
  }
}

define("nv-sheet", NvSheet);

declare global {
  interface HTMLElementTagNameMap {
    "nv-sheet": NvSheet;
  }
}
