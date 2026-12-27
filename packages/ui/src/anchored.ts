import type { ViewProps } from "@nativium/core/native";
import { trackView } from "#platform";
import type { NvPopover as PopoverSpec } from "./popover.native.ts";
import { describe, describeAll } from "./describe.ts";
import { adopt, BOX, forward, reflect, writeAttribute } from "./element.ts";
import { NativeElement } from "./native-element.ts";
import PopoverView from "./popover.native.ts";

const STYLE = `
:host {
  display: contents !important;
  width: fit-content;
  height: fit-content;
  overflow: auto;
}
[popover] {
  color: inherit;
  ${BOX.map((property) => `${property}: inherit;`).join("\n  ")}
  inset: auto;
  margin: 0;
  position-try-fallbacks: flip-block, flip-inline;
}
[popover][data-nativium-surface] {
  width: auto;
  height: auto;
  translate: none;
}
[popover][data-nativium-surface]:not(:popover-open) {
  display: block;
}
`;

const ROLES: Record<string, string> = { popover: "dialog", tooltip: "tooltip" };
const LONG_PRESS = 500;
const HOVER_OPEN = 500;
const HOVER_CLOSE = 250;

export const PLACEMENTS = [
  "top",
  "top-start",
  "top-end",
  "bottom",
  "bottom-start",
  "bottom-end",
  "left",
  "left-start",
  "left-end",
  "right",
  "right-start",
  "right-end",
] as const;

export type Placement = (typeof PLACEMENTS)[number];
type Side = "top" | "bottom" | "left" | "right";
type Align = "start" | "center" | "end";

const AREAS: Record<Side, Record<Align, string>> = {
  top: {
    start: "block-start span-inline-end",
    center: "block-start",
    end: "block-start span-inline-start",
  },
  bottom: {
    start: "block-end span-inline-end",
    center: "block-end",
    end: "block-end span-inline-start",
  },
  left: { start: "left span-bottom", center: "left", end: "left span-top" },
  right: { start: "right span-bottom", center: "right", end: "right span-top" },
};

const MARGINS: Record<Side, string> = {
  top: "margin-bottom",
  bottom: "margin-top",
  left: "margin-right",
  right: "margin-left",
};

export class NvAnchored extends NativeElement<PopoverSpec> {
  static override readonly view = PopoverView;
  static override readonly presents = true;

  static override get observedAttributes(): Array<string> {
    return [
      ...super.observedAttributes,
      "open",
      "for",
      "placement",
      "distance",
      "skidding",
    ];
  }

  #isPresenting = false;
  #isShown = false;
  #isRequested = false;
  #untrack: (() => void) | null = null;
  #anchor: HTMLElement | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #isLongPressed = false;
  #isHeld = false;
  #pressedOpen: boolean | null = null;
  #isReflecting = false;
  #listeners: Array<[string, (event: Event) => void]> = [];
  readonly #surface: HTMLElement;
  readonly #outside = (event: Event): void => {
    if (!event.composedPath().includes(this.#surface)) this.open = false;
  };
  protected readonly kind: "popover" | "tooltip" | "link-preview" = "popover";

  declare open: boolean;
  declare htmlFor: string;
  declare distance: number;
  declare skidding: number;

  constructor() {
    super();
    const root = this.shadowRoot;
    if (root == null) throw new Error("the element has no shadow root");
    adopt(root, STYLE);
    this.#surface = document.createElement("div");
    this.#surface.append(document.createElement("slot"));
    root.append(this.#surface);
    for (const type of ["beforetoggle", "toggle"])
      this.#surface.addEventListener(type, (event) => {
        this.#inner(event);
      });
    this.#surface.addEventListener("pointerenter", () => {
      this.#cancel();
    });
    this.#surface.addEventListener("pointerleave", (event) => {
      if (this.kind !== "popover" && event.pointerType === "mouse")
        this.#later(false, HOVER_CLOSE);
    });
    this.addEventListener("command", (event) => {
      this.#command(event);
    });
  }

  #hold(isHeld: boolean): void {
    if (this.#isHeld === isHeld) return;
    this.#isHeld = isHeld;
    if (isHeld)
      document.addEventListener("pointerdown", this.#outside, {
        capture: true,
      });
    else
      document.removeEventListener("pointerdown", this.#outside, {
        capture: true,
      });
  }

  #inner(event: Event): void {
    if (
      event instanceof ToggleEvent &&
      event.type === "beforetoggle" &&
      event.newState === "closed"
    ) {
      this.#reflect(false);
      this.#hold(false);
      if (this.#isShown && !this.#isRequested) {
        this.#isShown = false;
        this.refresh();
      }
    }
    if (!this.dispatchEvent(forward(event))) event.preventDefault();
    if (!(event instanceof ToggleEvent && event.type === "toggle")) {
      return;
    }

    if (event.newState === "open") this.#reflect(true);
    this.#expanded();
  }

  #reflect(isOpen: boolean): void {
    if (this.open === isOpen) return;
    this.#isReflecting = true;
    this.toggleAttribute("open", isOpen);
    this.#isReflecting = false;
  }

  #sync(): void {
    if (!this.isConnected) return;
    const isShown = this.#surface.matches(":popover-open");
    if (this.open === isShown) return;
    if (!this.open) {
      this.#surface.hidePopover();
      return;
    }
    this.#layout();
    this.#surface.popover = this.#mode();
    describeAll();
    this.#surface.showPopover(
      this.#anchor == null ? {} : { source: this.#anchor },
    );
    if (!this.#surface.matches(":popover-open")) {
      this.#reflect(false);
      this.#hold(false);
      return;
    }
    this.#present();
  }

  #present(): void {
    if (
      !this.#surface.matches(":popover-open") ||
      !this.isNative ||
      this.#isShown
    )
      return;
    if (!this.#isPresenting) this.#surface.dataset.nativiumSurface = "fit";
    this.#isPresenting = true;
    this.#isShown = true;
    this.#isRequested = false;
    this.#untrack ??= trackView({
      name: "popover",
      surface: this.#surface,
      anchor: this.#anchor,
      mode: null,
      isOpen: () => this.#isPresenting,
      userDismiss: (reason) => this.methods?.userDismiss(reason) ?? false,
    });
    this.refresh();
  }

  #reset(): void {
    this.#untrack?.();
    this.#untrack = null;
    this.#isPresenting = false;
    this.#isShown = false;
    this.#isRequested = false;
  }

  #request(): boolean {
    this.#isRequested = true;
    this.#surface.hidePopover();
    this.#isRequested = !this.#surface.matches(":popover-open");
    return this.#isRequested;
  }

  #mode(): string {
    if (this.#isHeld) return "manual";
    return this.kind === "popover" ? "auto" : "hint";
  }

  #placement(): { side: Side; align: Align } {
    const [side, align = "center"] = this.placement.split("-") as [
      Side,
      Align?,
    ];
    return { side, align };
  }

  #layout(): void {
    const { side, align } = this.#placement();
    const style = this.#surface.style;
    style.setProperty("position-area", AREAS[side][align]);
    style.margin = "";
    style.setProperty(MARGINS[side], `${this.distance}px`);
    const { skidding } = this;
    style.translate =
      side === "top" || side === "bottom"
        ? `${skidding}px 0`
        : `0 ${skidding}px`;
  }

  #expanded(): void {
    if (this.kind === "tooltip" || this.#anchor == null) return;
    describe(this.#anchor, { "aria-expanded": String(this.open) });
  }

  #cancel(): void {
    if (this.#timer != null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #later(isOpen: boolean, delay: number): void {
    this.#cancel();
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.open = isOpen;
    }, delay);
  }

  #bind(): void {
    for (const [type, listener] of this.#listeners)
      this.#anchor?.removeEventListener(type, listener, true);
    this.#listeners = [];
    const id = this.htmlFor;
    const root = this.getRootNode();
    this.#anchor =
      id === "" || !(root instanceof Document || root instanceof ShadowRoot)
        ? null
        : root.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    const anchor = this.#anchor;
    if (anchor == null || !this.isConnected) return;
    if (this.kind !== "tooltip")
      describe(anchor, { "aria-haspopup": "dialog" });
    this.#expanded();
    const on = (type: string, listener: (event: Event) => void): void => {
      anchor.addEventListener(type, listener, { capture: true });
      this.#listeners.push([type, listener]);
    };
    on("click", (event) => {
      if (this.#isLongPressed) {
        this.#isLongPressed = false;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      const wasOpen = this.#pressedOpen ?? this.open;
      this.#pressedOpen = null;
      if (this.kind === "popover") this.open = !wasOpen;
    });
    on("pointerdown", (event) => {
      this.#isLongPressed = false;
      this.#pressedOpen = this.open;
      if (
        this.kind === "popover" ||
        !(event instanceof PointerEvent) ||
        event.pointerType === "mouse"
      )
        return;
      this.#cancel();
      this.#timer = setTimeout(() => {
        this.#timer = null;
        this.#isLongPressed = true;
        this.#hold(!this.open);
        this.open = true;
      }, LONG_PRESS);
    });
    for (const type of ["pointerup", "pointercancel"])
      on(type, (event) => {
        if (event instanceof PointerEvent && event.pointerType !== "mouse")
          this.#cancel();
      });
    on("pointerenter", (event) => {
      if (
        this.kind !== "popover" &&
        event instanceof PointerEvent &&
        event.pointerType === "mouse"
      )
        this.#later(true, HOVER_OPEN);
    });
    on("pointerleave", (event) => {
      if (
        this.kind !== "popover" &&
        event instanceof PointerEvent &&
        event.pointerType === "mouse"
      )
        this.#later(false, HOVER_CLOSE);
    });
    on("focusin", () => {
      if (this.kind !== "popover" && anchor.matches(":focus-visible"))
        this.open = true;
    });
    on("focusout", () => {
      if (this.kind !== "popover") this.open = false;
    });
  }

  #command(event: Event): void {
    const command = Reflect.get(event, "command") as unknown;
    switch (command) {
      case "--show": {
        this.show();
        break;
      }
      case "--close": {
        this.close();
        break;
      }
      case "--toggle": {
        this.toggle();
        break;
      }
      // No default
    }
  }

  protected override viewProps(): Partial<ViewProps<PopoverSpec>> {
    const { side, align } = this.#placement();
    return {
      presented: this.#isShown,
      content: this.#isPresenting ? this.#surface : null,
      anchor: this.#anchor,
      side,
      align,
      sideOffset: this.distance,
      alignOffset: this.skidding,
      haptic: this.kind !== "popover",
      ondismissrequest: () => this.#request(),
      ondismissed: () => {
        this.#reset();
        this.refresh();
        this.#present();
      },
    };
  }

  protected override wantsView(): boolean {
    return this.open;
  }

  protected override updated(name: string | null): void {
    if (name != null) this.refresh();
    else if (this.isNative) this.#present();
    else if (this.#isPresenting) this.#reset();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#surface.setAttribute(
      "part",
      this.kind === "tooltip" ? "tooltip" : "popover",
    );
    this.#surface.popover = this.#mode();
    const role = ROLES[this.kind];
    if (role != null) this.#surface.setAttribute("role", role);
    this.#bind();
    this.#sync();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#reset();
    this.#cancel();
    this.#hold(false);
    for (const [type, listener] of this.#listeners)
      this.#anchor?.removeEventListener(type, listener, true);
    this.#listeners = [];
  }

  override attributeChangedCallback(
    name: string,
    previous: string | null,
    next: string | null,
  ): void {
    if (name === "open") {
      if (!this.#isReflecting) this.#sync();
      return;
    }
    if (name === "class" || name === "style") {
      super.attributeChangedCallback(name, previous, next);
      return;
    }
    if (name === "for") this.#bind();
    this.#layout();
    this.updated(name);
  }

  get placement(): Placement {
    const value = this.getAttribute("placement")?.toLowerCase();
    return (
      PLACEMENTS.find((placement) => placement === value) ??
      (this.kind === "tooltip" ? "top" : "bottom")
    );
  }

  set placement(value: string | null) {
    writeAttribute(this, "placement", value);
  }

  show(): void {
    this.open = true;
  }

  close(): void {
    this.open = false;
  }

  toggle(isOpen?: boolean): boolean {
    this.open = isOpen ?? !this.open;
    return this.open;
  }
}

reflect(NvAnchored, {
  open: false,
  htmlFor: "",
  placement: "",
  distance: 0,
  skidding: 0,
});
