import { shadow } from "#shadow";

const box = shadow({
  css: `
    :host { display: block; padding: 4px; margin: 3px !important; color: rgb(0, 0, 200); background-color: rgb(240, 240, 240); }
    :host(.accent) { border: 2px solid rgb(200, 0, 0); font-weight: 700; }
    :host(:not(.accent)) { opacity: 0.9; }
    :host-context(.dark) { background-color: rgb(20, 20, 20); color: rgb(250, 250, 250); }
    :host-context(.dark) .inside { outline: 1px solid rgb(0, 200, 0); }
    p { color: rgb(120, 0, 120); margin: 2px; }
    .inside { padding: 3px; }
    .leak { font-style: normal; }
  `,
  html: `<p class="inside">Inside</p><div class="leak">Sealed</div><slot></slot>`,
});

const slotted = shadow({
  css: `
    :host { display: block; width: 280px; }
    .wrap { font-size: 20px; line-height: 24px; color: rgb(0, 120, 0); }
    ::slotted(p) { color: rgb(200, 0, 0); font-weight: 700; margin: 0; }
    ::slotted(.tagged) { text-decoration-line: underline; padding-left: 6px; }
    ::slotted(*) { background-color: rgb(255, 255, 200) !important; }
    ::slotted(span) span { color: rgb(1, 2, 3); }
    span { opacity: 0.5; }
  `,
  html: `<div class="wrap"><slot></slot></div>`,
});

const parts = shadow({
  css: `
    :host { display: block; }
    .middle { display: block; padding: 2px; }
  `,
  html: `<span part="title" class="title">Outer title</span><div class="middle" exportparts="label: inner-label, box"></div>`,
  hosts: {
    ".middle": {
      css: `
        [part~="label"] { color: rgb(0, 0, 255); }
        [part~="box"] { height: 10px; background-color: rgb(0, 0, 0); }
      `,
      html: `<span part="label">Label</span><div part="box"></div><div part="hidden">Hidden part</div>`,
    },
  },
});

const adopted = shadow({
  adopted: [
    `:host { display: flex; gap: 4px; } .chip { padding: 2px 4px; border-radius: 4px; }`,
    `.chip { background-color: rgb(0, 100, 200); }`,
  ],
  html: `<span class="chip">One</span><span class="chip">Two</span>`,
});

export default function setup(root: HTMLElement): void {
  const hosts = root.querySelectorAll<HTMLElement>(
    "sn-adopted, sn-box, sn-parts, sn-slotted",
  );
  const attachments = [box, box, box, slotted, parts, adopted];
  for (const [index, host] of [...hosts].entries()) attachments[index]?.(host);
}
