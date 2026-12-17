import type { ViewProps } from "@nativium/core/native";
import { trackView } from "#platform";
import type { NvDialog as DialogSpec } from "./dialog.native.ts";
import DialogView from "./dialog.native.ts";
import { adopt, BOX, define, forward, upgrade } from "./element.ts";
import { NativeElement } from "./native-element.ts";

const STYLE = `
:host {
  display: contents !important;
  width: fit-content;
  height: fit-content;
  max-width: calc(100% - 6px - 2em);
  max-height: calc(100% - 6px - 2em);
  overflow: auto;
}
dialog {
  color: inherit;
  ${BOX.map((property) => `${property}: inherit;`).join("\n  ")}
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

export type Presentation = Pick<
  ViewProps<DialogSpec>,
  | "detents"
  | "selected"
  | "fade"
  | "grabber"
  | "modal"
  | "dismissible"
  | "backdrop"
>;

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

export class NvDialog extends NativeElement<DialogSpec> {
  static override readonly view = DialogView;
  static override readonly presents = true;

  static override get observedAttributes(): Array<string> {
    return [...super.observedAttributes, "open", "closedby", ...LABELS];
  }

  #isReflecting = false;
  #isPresenting = false;
  #isShown = false;
  #isRequested = false;
  #untrack: (() => void) | null = null;
  protected readonly kind: "dialog" | "alert" | "sheet" = "dialog";
  protected readonly dialog: HTMLDialogElement;

  constructor() {
    super();
    const root = this.shadowRoot;
    if (root == null) throw new Error("nv-dialog has no shadow root");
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
    if (this.dialog.open) this.#present();
    else this.#reflect(false);
  }

  #present(): void {
    if (!this.dialog.open || !this.isNative || this.#isShown) return;
    if (!this.#isPresenting)
      this.dialog.dataset.nativiumSurface =
        this.kind === "alert" ? "fit" : "fill";
    this.#isPresenting = true;
    this.#isShown = true;
    this.#isRequested = false;
    this.#untrack ??= trackView({
      name: this.kind,
      surface: this.dialog,
      anchor: null,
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

  #dismissed(): void {
    this.#reset();
    this.refresh();
    this.#present();
  }

  #request(reason: string): boolean {
    this.#isRequested = true;
    this.#isRequested = this.request(reason);
    return this.#isRequested;
  }

  #inner(event: Event): void {
    if (
      event.type === "beforetoggle" &&
      event instanceof ToggleEvent &&
      event.newState === "closed"
    ) {
      this.#reflect(false);
      if (this.#isShown && !this.#isRequested) {
        this.#isShown = false;
        this.refresh();
      }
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

  override connectedCallback(): void {
    upgrade(this, ["open", "closedBy", "returnValue"]);
    super.connectedCallback();
    this.#closedBy();
    if (this.kind === "alert") this.dialog.setAttribute("role", "alertdialog");
    this.#sync();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#reset();
  }

  override attributeChangedCallback(
    name: string,
    previous: string | null,
    next: string | null,
  ): void {
    if (name === "open") {
      if (!this.#isReflecting) this.#sync();
    } else if (name === "closedby") this.#closedBy();
    else if (LABELS.has(name)) this.#label(name);
    else if (name === "class" || name === "style")
      super.attributeChangedCallback(name, previous, next);
    else this.updated(name);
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

  protected presentation(): Presentation {
    return {
      detents: [],
      selected: -1,
      fade: 0,
      grabber: false,
      modal: this.isModal(),
      dismissible: true,
      backdrop: [],
    };
  }

  protected snapped(_index: number): void {}

  protected override viewProps(): Partial<ViewProps<DialogSpec>> {
    return {
      kind: this.kind,
      presented: this.#isShown,
      content: this.#isPresenting ? this.dialog : null,
      ...this.presentation(),
      ondismissrequest: ({ reason }) => this.#request(reason),
      ondismissed: () => {
        this.#dismissed();
      },
      ondetent: ({ index }) => {
        this.snapped(index);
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
}

define("nv-dialog", NvDialog);

declare global {
  interface HTMLElementTagNameMap {
    "nv-dialog": NvDialog;
  }
}
