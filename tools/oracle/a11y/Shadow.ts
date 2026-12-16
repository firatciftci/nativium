import { shadow } from "#shadow";

const card = shadow({
  html: `<slot name="heading"></slot><label for="field">Name</label><input id="field" type="text"><ul><slot></slot></ul><button aria-describedby="hint">Save</button><span id="hint">Saves the card</span>`,
});

const labeled = shadow({
  html: `<span id="own">Inner name</span><div role="button" tabindex="0" aria-labelledby="own"></div><slot></slot>`,
});

const outer = shadow({
  html: `<nav class="inner" aria-label="Inner nav"><slot name="link" slot="item"></slot></nav>`,
  hosts: {
    ".inner": { html: `<h3>Nested heading</h3><slot name="item"></slot>` },
  },
});

export default function setup(root: HTMLElement): void {
  const pairs: Array<[string, (node: HTMLElement) => void]> = [
    ["sn-card", card],
    ["sn-labeled", labeled],
    ["sn-outer", outer],
    ["sn-plain", card],
  ];
  for (const [tag, attach] of pairs) {
    const host = root.querySelector<HTMLElement>(tag);
    if (host != null) attach(host);
  }
}
