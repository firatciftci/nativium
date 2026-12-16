export type ShadowTree = {
  html: string;
  css?: string;
  adopted?: Array<string>;
  hosts?: Record<string, ShadowTree>;
};

function attach(host: Element, tree: ShadowTree): void {
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    tree.css == null ? tree.html : `<style>${tree.css}</style>${tree.html}`;
  if (tree.adopted != null)
    root.adoptedStyleSheets = tree.adopted.map((text) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(text);
      return sheet;
    });
  const hosts = Object.entries(tree.hosts ?? {});
  for (const [selector, inner] of hosts) {
    const found = root.querySelector(selector);
    if (found == null) throw new Error(`no shadow host ${selector}`);
    attach(found, inner);
  }
}

export function shadow(tree: ShadowTree): (host: HTMLElement) => void {
  return (host) => {
    attach(host, tree);
  };
}
