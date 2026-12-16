import css from "./draw.css?inline";
import markup from "./draw.html?raw";

export default function draw(body: HTMLElement): () => void {
  const params = new URLSearchParams(location.search);
  const page = params.get("draw") ?? "backgrounds";
  const templates = document.createElement("div");
  templates.innerHTML = markup;
  const content = (selector: string): Node | null =>
    templates
      .querySelector<HTMLTemplateElement>(selector)
      ?.content.cloneNode(true) ?? null;
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  const main = document.createElement("main");
  main.className = "draw";
  const found = content(`template[data-page="${page}"]`);
  if (found != null) main.append(found);
  body.append(main);
  if (page === "reuse") {
    let stage = Number(params.get("stage") ?? 0);
    const show = (): void => {
      main.querySelector(".grid")?.remove();
      const grid = content(`template[data-stage="${stage}"]`);
      if (grid != null) main.append(grid);
    };
    main.querySelector(".reuse-next")?.addEventListener("click", () => {
      stage += 1;
      show();
    });
    show();
  }
  return () => {
    style.remove();
    body.replaceChildren();
  };
}
