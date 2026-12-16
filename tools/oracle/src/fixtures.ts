export type Setup = (root: HTMLElement) => (() => void) | void;

export type Fixture = { html: string; setup: Setup | null };

const markup = import.meta.glob<string>(
  ["../fixtures/*.html", "../a11y/*.html"],
  { import: "default", query: "?raw" },
);

const setups = import.meta.glob<Setup>(["../fixtures/*.ts", "../a11y/*.ts"], {
  import: "default",
});

const apps = import.meta.glob<Setup>(
  [
    "../../../apps/*/src/app.ts",
    "!../../../apps/native/src/app.ts",
    "!../../../apps/lab/src/app.ts",
  ],
  { import: "default" },
);

const styles = import.meta.glob<string>("../../../apps/*/src/app.css", {
  import: "default",
  query: "?inline",
});

function nameOf(file: string): string {
  const stem = file.slice(file.lastIndexOf("/") + 1, file.lastIndexOf("."));
  return file.startsWith("../a11y/") ? `a11y:${stem}` : stem;
}

const loaders = new Map<string, () => Promise<Fixture>>();
for (const [file, load] of Object.entries(markup)) {
  const setup = setups[file.replace(/\.html$/, ".ts")];
  loaders.set(nameOf(file), async () => ({
    html: await load(),
    setup: setup == null ? null : await setup(),
  }));
}
for (const [file, load] of Object.entries(apps)) {
  const style = styles[file.replace(/app\.ts$/, "app.css")];
  loaders.set(`app:${file.split("/").at(-3) ?? file}`, async () => ({
    html: style == null ? "" : `<style>${await style()}</style>`,
    setup: await load(),
  }));
}

export const fixtureNames: ReadonlyArray<string> = [...loaders.keys()];

export async function loadFixture(name: string): Promise<Fixture> {
  const load = loaders.get(name);
  if (load == null) throw new Error(`unknown fixture ${name}`);
  return load();
}

export function mountFixture(fixture: Fixture, root: HTMLElement): () => void {
  const parsed = document.createElement("div");
  parsed.innerHTML = fixture.html;
  const head = [...parsed.querySelectorAll(":scope > title, :scope > style")];
  document.head.append(...head);
  root.append(...parsed.childNodes);
  const cleanup = fixture.setup?.(root);
  return () => {
    cleanup?.();
    for (const element of head) element.remove();
    root.replaceChildren();
  };
}
