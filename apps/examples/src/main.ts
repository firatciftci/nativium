const pages = import.meta.glob<string>(
  "../../../documentation/docs/*/examples/*/*.html",
  { query: "?raw", import: "default", eager: true },
);
const scripts = import.meta.glob(
  "../../../documentation/docs/*/examples/*/*.ts",
);

const name = String(import.meta.env.VITE_EXAMPLE ?? "daylight");
const file = Object.keys(pages).find((key) => key.endsWith(`/${name}.html`));
if (file == null) throw new Error(`The docs have no example named ${name}`);

document.body.innerHTML = pages[file] ?? "";
await scripts[file.replace(/\.html$/, ".ts")]?.();
