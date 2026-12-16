import { shadow } from "#shadow";

const row = shadow({
  css: `
    :host { display: flex; gap: 6px; align-items: flex-start; width: 300px; }
    .edge { width: 20px; height: 30px; flex: none; }
  `,
  html: `<div class="edge"></div><slot></slot><div class="edge"></div>`,
});

const card = shadow({
  css: `
    :host { display: block; width: 260px; padding: 4px; border: 2px solid black; }
    header { height: 24px; }
    main { padding: 5px 10px; }
    footer { margin-top: 8px; }
    .fallback { display: block; height: 14px; width: 50px; }
  `,
  html: `<header><slot name="title"></slot></header><main><slot></slot></main><footer><slot name="footer"><span class="fallback">Fall</span></slot></footer>`,
});

const columns = shadow({
  css: `
    :host { display: flex; flex-direction: column; width: 200px; }
    slot[name="end"] { display: block; padding: 3px; }
  `,
  html: `<slot name="start"></slot><slot></slot><slot name="end"><p>End fallback</p></slot>`,
});

const outer = shadow({
  css: `
    :host { display: block; width: 280px; padding: 6px; }
    .inner { display: block; margin-left: 12px; }
  `,
  html: `<div class="inner"><slot name="forwarded" slot="item"></slot><span>Inner light</span></div>`,
  hosts: {
    ".inner": {
      css: `
        :host { display: flex; gap: 4px; }
        .frame { padding: 2px; border: 1px solid gray; }
      `,
      html: `<div class="frame"><slot name="item"></slot></div><slot></slot>`,
    },
  },
});

export default function setup(root: HTMLElement): void {
  const hosts = root.querySelectorAll<HTMLElement>(
    "sn-card, sn-columns, sn-outer, sn-row",
  );
  const attachments = [row, card, card, columns, outer];
  for (const [index, host] of [...hosts].entries()) attachments[index]?.(host);
}
