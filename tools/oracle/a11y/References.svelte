<script lang="ts">
  import { shadow } from "#shadow";

  function labeledBy(...ids: Array<string>) {
    return (node: HTMLElement) => {
      node.ariaLabelledByElements = ids
        .map((id) => document.getElementById(id))
        .filter((found) => found != null);
    };
  }

  function describedBy(id: string) {
    return (node: HTMLElement) => {
      const found = document.getElementById(id);
      if (found != null) node.ariaDescribedByElements = [found];
    };
  }

  function replaced(node: HTMLElement) {
    const found = document.getElementById("first");
    if (found != null) node.ariaLabelledByElements = [found];
    node.setAttribute("aria-labelledby", "second");
  }

  function cleared(node: HTMLElement) {
    const found = document.getElementById("first");
    if (found != null) node.ariaLabelledByElements = [found];
    node.ariaLabelledByElements = null;
  }

  const inner = shadow({
    html: `<div role="dialog" class="inner"></div><span id="hidden-inner">Inner text</span>`,
  });

  function innerLabeled(node: HTMLElement) {
    const dialog = node.shadowRoot?.querySelector(".inner");
    const heading = document.getElementById("outer-heading");
    if (dialog instanceof HTMLElement && heading != null)
      dialog.ariaLabelledByElements = [heading];
  }

  function outward(node: HTMLElement) {
    const target = node.shadowRoot?.getElementById("hidden-inner");
    const button = document.getElementById("outward");
    if (button != null && target != null)
      button.ariaLabelledByElements = [target];
  }

  class Labeled extends HTMLElement {
    constructor() {
      super();
      const internals = this.attachInternals();
      internals.role = "button";
      const heading = document.getElementById("internal-label");
      const hint = document.getElementById("internal-hint");
      if (heading != null) internals.ariaLabelledByElements = [heading];
      if (hint != null) internals.ariaDescribedByElements = [hint];
    }
  }

  function defined(node: HTMLElement) {
    if (customElements.get("sn-internal-labeled") == null)
      customElements.define("sn-internal-labeled", Labeled);
    node.append(document.createElement("sn-internal-labeled"));
  }
</script>

<span id="first">First name</span>
<span id="second">Second name</span>
<span id="hint">A hint</span>
<h2 id="outer-heading">Outer heading</h2>
<span id="internal-label">Internal label</span>
<span id="internal-hint">Internal hint</span>

<button {@attach labeledBy("first", "second")}>Both</button>
<button {@attach describedBy("hint")}>Described</button>
<button {@attach replaced}>Replaced</button>
<button {@attach cleared}>Cleared</button>
<div
  role="group"
  aria-label="Host"
  {@attach inner}
  {@attach innerLabeled}
></div>
<button id="outward">Outward</button>
<sn-wrap {@attach inner} {@attach outward}></sn-wrap>
<div {@attach defined}></div>
