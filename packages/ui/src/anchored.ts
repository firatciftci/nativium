import { present } from "#present";
import type { OverlayProps, Presented } from "./present/overlay.ts";
import { adopt, Base, BOX, forward, upgrade } from "./element.ts";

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
  left: {
    start: "inline-start span-block-end",
    center: "inline-start",
    end: "inline-start span-block-start",
  },
  right: {
    start: "inline-end span-block-end",
    center: "inline-end",
    end: "inline-end span-block-start",
  },
};

const MARGINS: Record<Side, string> = {
  top: "margin-block-end",
  bottom: "margin-block-start",
  left: "margin-inline-end",
  right: "margin-inline-start",
};

const SIDES: ReadonlyArray<Side> = ["top", "bottom", "left", "right"];

function sideOf(value: string): Side {
  return SIDES.find((side) => side === value) ?? "bottom";
}

function alignOf(value: string | undefined): Align {
  return value === "start" || value === "end" ? value : "center";
}

export class NvAnchored extends Base {
  static readonly observedAttributes = [
    "open",
    "for",
    "placement",
    "distance",
    "skidding",
    "arrow",
  ];

  #presented: Presented | null = null;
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

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    adopt(root, STYLE);
    this.#surface = document.createElement("div");
    this.#surface.part.add("popover");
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
      this.#presented?.dismiss();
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
    this.#surface.showPopover(
      this.#anchor == null ? {} : { source: this.#anchor },
    );
    if (!this.#surface.matches(":popover-open")) {
      this.#reflect(false);
      this.#hold(false);
      return;
    }
    this.#presented = present({
      name: "popover",
      host: this,
      surface: this.#surface,
      props: () => this.#props(),
      request: () => {
        this.#surface.hidePopover();
        return !this.#surface.matches(":popover-open");
      },
      dismissed: () => {
        this.#presented = null;
        if (this.#surface.matches(":popover-open")) this.#surface.hidePopover();
      },
    });
  }

  #mode(): string {
    if (this.#isHeld) return "manual";
    return this.kind === "popover" ? "auto" : "hint";
  }

  #placement(): { side: Side; align: Align } {
    const fallback = this.kind === "tooltip" ? "top" : "bottom";
    const [side = fallback, align] = (
      this.getAttribute("placement") ?? fallback
    ).split("-", 2);
    return { side: sideOf(side), align: alignOf(align) };
  }

  #number(name: string): number {
    const value = Number(this.getAttribute(name) ?? 0);
    return Number.isFinite(value) ? value : 0;
  }

  #layout(): void {
    const { side, align } = this.#placement();
    const style = this.#surface.style;
    style.setProperty("position-area", AREAS[side][align]);
    style.setProperty(MARGINS[side], `${this.#number("distance")}px`);
    const skidding = this.#number("skidding");
    style.translate =
      side === "top" || side === "bottom"
        ? `${skidding}px 0`
        : `0 ${skidding}px`;
  }

  #props(): OverlayProps {
    const { side, align } = this.#placement();
    return {
      anchor: this.#anchor,
      side,
      align,
      sideOffset: this.#number("distance"),
      alignOffset: this.#number("skidding"),
      haptic: this.kind !== "popover",
    };
  }

  #expanded(): void {
    if (this.kind === "tooltip" || this.#anchor == null) return;
    this.#anchor.setAttribute("aria-expanded", String(this.open));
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
    const id = this.getAttribute("for");
    const root = this.getRootNode();
    this.#anchor =
      id == null || !(root instanceof Document || root instanceof ShadowRoot)
        ? null
        : root.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    const anchor = this.#anchor;
    if (anchor == null || !this.isConnected) return;
    if (this.kind !== "tooltip") anchor.setAttribute("aria-haspopup", "dialog");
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

  connectedCallback(): void {
    upgrade(this, ["open"]);
    this.#surface.popover = this.#mode();
    const role = ROLES[this.kind];
    if (role != null) this.#surface.setAttribute("role", role);
    this.#bind();
    this.#sync();
  }

  disconnectedCallback(): void {
    this.#cancel();
    this.#hold(false);
    this.#presented?.destroy();
    this.#presented = null;
    for (const [type, listener] of this.#listeners)
      this.#anchor?.removeEventListener(type, listener, true);
    this.#listeners = [];
  }

  attributeChangedCallback(name: string): void {
    if (name === "open") {
      if (!this.#isReflecting) this.#sync();
      return;
    }
    if (name === "for") this.#bind();
    this.#layout();
    this.#presented?.update();
  }

  get open(): boolean {
    return this.hasAttribute("open");
  }

  set open(isOpen: boolean) {
    this.toggleAttribute("open", isOpen);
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
