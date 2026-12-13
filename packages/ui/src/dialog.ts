import { present } from "#present";
import type { Overlay, Presented } from "./present/overlay.ts";
import { adopt, Base, define, upgrade } from "./element.ts";

const BOX = [
  "background",
  "border",
  "border-radius",
  "box-shadow",
  "box-sizing",
  "padding",
  "width",
  "min-width",
  "max-width",
  "height",
  "min-height",
  "max-height",
  "overflow",
  "opacity",
];

const STYLE = `
:host {
  display: contents !important;
  width: fit-content;
  height: fit-content;
  max-width: calc(100% - 6px - 2em);
  max-height: calc(100% - 6px - 2em);
  padding: 1em;
  border: solid;
  background-color: Canvas;
  color: CanvasText;
  overflow: auto;
}
dialog {
  color: inherit;
  ${BOX.map((property) => `${property}: inherit;`).join("\n  ")}
}
dialog::backdrop {
  background: var(--nv-backdrop, rgb(0 0 0 / 0.1));
}
dialog[data-nativium-surface] {
  width: auto;
  height: auto;
}
dialog[data-nativium-surface]:not([open]) {
  display: block;
}
dialog[data-nativium-surface]::backdrop {
  display: none;
}
`;

const FORWARDED = ["beforetoggle", "toggle", "cancel", "close"];
const LABELS = new Set(["aria-label", "aria-labelledby", "aria-describedby"]);
const CLOSED_BY = ["any", "closerequest", "none"] as const;
const dialogs: { HTMLDialogElement?: typeof HTMLDialogElement } = globalThis;
const hasClosedBy =
  dialogs.HTMLDialogElement != null &&
  "closedBy" in dialogs.HTMLDialogElement.prototype;

export type ClosedBy = (typeof CLOSED_BY)[number];

function forward(event: Event): Event {
  if (event instanceof ToggleEvent)
    return new ToggleEvent(event.type, {
      oldState: event.oldState,
      newState: event.newState,
      cancelable: event.cancelable,
    });
  return new Event(event.type, { cancelable: event.cancelable });
}

function isOutside(dialog: HTMLDialogElement, event: MouseEvent): boolean {
  if (event.target !== dialog) return false;
  const rect = dialog.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

export class NvDialog extends Base {
  static readonly observedAttributes = ["open", "closedby", ...LABELS];
  #presented: Presented | null = null;
  #isReflecting = false;
  protected readonly kind: Overlay["name"] = "dialog";
  protected readonly dialog: HTMLDialogElement;

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    adopt(root, STYLE);
    this.dialog = document.createElement("dialog");
    this.dialog.part.add("dialog");
    this.dialog.append(document.createElement("slot"));
    root.append(this.dialog);
    for (const type of FORWARDED)
      this.dialog.addEventListener(type, (event) => {
        this.#inner(event);
      });
    this.dialog.addEventListener("click", (event) => {
      if (
        !hasClosedBy &&
        this.closedBy === "any" &&
        isOutside(this.dialog, event)
      )
        this.dialog.requestClose();
    });
    this.addEventListener("submit", (event) => {
      this.#submit(event);
    });
    this.addEventListener("command", (event) => {
      this.#command(event);
    });
  }

  #sync(): void {
    if (!this.isConnected || this.open === this.dialog.open) return;
    if (!this.open) {
      this.dialog.close();
      return;
    }
    if (this.isModal()) this.dialog.showModal();
    else this.dialog.show();
    if (this.dialog.open) this.#presented = present(this.#overlay());
    else this.#reflect(false);
  }

  #overlay(): Overlay {
    return {
      name: this.kind,
      surface: this.dialog,
      props: () => this.props(),
      request: (reason) => this.request(reason),
      dismissed: () => {
        this.#presented = null;
        if (this.dialog.open) this.dialog.close();
      },
      event: (type, detail) => this.nativeEvent(type, detail),
    };
  }

  #inner(event: Event): void {
    if (
      event.type === "beforetoggle" &&
      event instanceof ToggleEvent &&
      event.newState === "closed"
    ) {
      this.#reflect(false);
      this.#presented?.dismiss();
    }
    const outer = forward(event);
    if (!this.dispatchEvent(outer)) event.preventDefault();
    if (
      event.type === "beforetoggle" &&
      event instanceof ToggleEvent &&
      event.newState === "open" &&
      !event.defaultPrevented
    )
      this.#reflect(true);
  }

  #reflect(isOpen: boolean): void {
    if (this.open === isOpen) return;
    this.#isReflecting = true;
    this.toggleAttribute("open", isOpen);
    this.#isReflecting = false;
  }

  #closedBy(): void {
    this.dialog.setAttribute("closedby", this.closedBy);
  }

  #label(name: string): void {
    const value = this.getAttribute(name);
    if (name === "aria-label") {
      this.dialog.ariaLabel = value;
      return;
    }
    const root = this.getRootNode();
    const ids = value?.split(/\s+/) ?? [];
    const elements: Array<Element> = [];
    if (root instanceof Document || root instanceof ShadowRoot)
      for (const id of ids) {
        const element =
          id === "" ? null : root.querySelector(`#${CSS.escape(id)}`);
        if (element != null) elements.push(element);
      }
    if (name === "aria-labelledby")
      this.dialog.ariaLabelledByElements = elements;
    else this.dialog.ariaDescribedByElements = elements;
  }

  #submit(event: SubmitEvent): void {
    const form = event.target;
    if (
      event.defaultPrevented ||
      !(form instanceof HTMLFormElement) ||
      form.method !== "dialog" ||
      !this.dialog.open
    )
      return;
    const submitter = event.submitter;
    this.close(
      submitter instanceof HTMLButtonElement ||
        submitter instanceof HTMLInputElement
        ? submitter.value
        : undefined,
    );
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
      case "--request-close": {
        this.requestClose();
        break;
      }
      case "--toggle": {
        this.toggle();
        break;
      }
      default: {
        break;
      }
    }
  }

  connectedCallback(): void {
    upgrade(this, ["open", "closedBy", "returnValue"]);
    this.#closedBy();
    if (this.kind === "alert") this.dialog.setAttribute("role", "alertdialog");
    this.#sync();
  }

  disconnectedCallback(): void {
    this.#presented?.destroy();
    this.#presented = null;
  }

  attributeChangedCallback(name: string): void {
    if (name === "open") {
      if (!this.#isReflecting) this.#sync();
    } else if (name === "closedby") this.#closedBy();
    else if (LABELS.has(name)) this.#label(name);
    else this.updated();
  }

  get open(): boolean {
    return this.hasAttribute("open");
  }

  set open(isOpen: boolean) {
    this.toggleAttribute("open", isOpen);
  }

  get closedBy(): ClosedBy {
    const value = this.getAttribute("closedby")?.toLowerCase();
    return (
      CLOSED_BY.find((candidate) => candidate === value) ??
      this.defaultClosedBy()
    );
  }

  set closedBy(value: string) {
    this.setAttribute("closedby", value);
  }

  get returnValue(): string {
    return this.dialog.returnValue;
  }

  set returnValue(value: string) {
    this.dialog.returnValue = value;
  }

  show(): void {
    this.open = true;
  }

  close(returnValue?: string): void {
    if (this.dialog.open) this.dialog.close(returnValue);
    else this.open = false;
  }

  requestClose(returnValue?: string): void {
    if (this.dialog.open) this.dialog.requestClose(returnValue);
  }

  toggle(isOpen?: boolean): boolean {
    this.open = isOpen ?? !this.open;
    return this.open;
  }

  protected request(reason: string): boolean {
    const closedBy = this.closedBy;
    if (closedBy === "none" || (reason === "outside" && closedBy !== "any"))
      return false;
    this.dialog.requestClose();
    return !this.dialog.open;
  }

  protected defaultClosedBy(): ClosedBy {
    return "any";
  }

  protected isModal(): boolean {
    return true;
  }

  protected props(): Record<string, unknown> {
    return {};
  }

  protected nativeEvent(
    _type: string,
    _detail: Record<string, unknown>,
  ): unknown {
    return null;
  }

  protected updated(): void {
    this.#presented?.update();
  }
}

define("nv-dialog", NvDialog);

declare global {
  interface HTMLElementTagNameMap {
    "nv-dialog": NvDialog;
  }
}
