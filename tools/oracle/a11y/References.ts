import { shadow } from "#shadow";

const inner = shadow({
  html: `<div role="dialog" class="inner"></div><span id="hidden-inner">Inner text</span>`,
});

function byId(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`#${id}`);
}

class Labeled extends HTMLElement {
  constructor() {
    super();
    const internals = this.attachInternals();
    internals.role = "button";
    const heading = byId("internal-label");
    const hint = byId("internal-hint");
    if (heading != null) internals.ariaLabelledByElements = [heading];
    if (hint != null) internals.ariaDescribedByElements = [hint];
  }
}

function buttons(root: HTMLElement): void {
  const [both, described, replaced, cleared] =
    root.querySelectorAll<HTMLElement>(":scope > button");
  const first = byId("first");
  const hint = byId("hint");
  if (both != null)
    both.ariaLabelledByElements = ["first", "second"]
      .map((id) => byId(id))
      .filter((found) => found != null);
  if (hint != null && described != null)
    described.ariaDescribedByElements = [hint];
  if (replaced != null) {
    replaced.ariaLabelledByElements = first == null ? null : [first];
    replaced.setAttribute("aria-labelledby", "second");
  }
  if (cleared == null) {
    return;
  }

  cleared.ariaLabelledByElements = first == null ? null : [first];
  cleared.ariaLabelledByElements = null;
}

function hosts(root: HTMLElement): void {
  const group = root.querySelector<HTMLElement>(':scope > [role="group"]');
  if (group != null) {
    inner(group);
    const dialog = group.shadowRoot?.querySelector<HTMLElement>(".inner");
    const heading = byId("outer-heading");
    if (heading != null && dialog != null)
      dialog.ariaLabelledByElements = [heading];
  }
  const wrap = root.querySelector<HTMLElement>(":scope > sn-wrap");
  if (wrap == null) return;
  inner(wrap);
  const target = wrap.shadowRoot?.querySelector<HTMLElement>("#hidden-inner");
  const button = byId("outward");
  if (target != null && button != null)
    button.ariaLabelledByElements = [target];
}

export default function setup(root: HTMLElement): void {
  buttons(root);
  hosts(root);
  if (customElements.get("sn-internal-labeled") == null)
    customElements.define("sn-internal-labeled", Labeled);
  root
    .querySelector(":scope > div:not([role])")
    ?.append(document.createElement("sn-internal-labeled"));
}
