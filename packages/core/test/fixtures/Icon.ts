import { mount, one } from "./mount.ts";

const CSS = `
  .icon { color: rgb(0, 0, 255); }
  .active { color: rgb(255, 0, 0); }
`;

export default function Icon(body: HTMLElement): () => void {
  const cleanup = mount(
    body,
    [
      '<button><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon"><circle cx="12" cy="12" r="10"></circle><path d="m9 12 2 2 4-4"></path><defs><linearGradient id="badge" x1="0" x2="1"><stop offset="0" stop-color="red"></stop><stop offset="1" stop-color="orange"></stop></linearGradient></defs></svg></button>',
      '<button class="badge">badge</button>',
    ],
    CSS,
  );
  const svg = one(body, "svg");
  const defs = one(body, "defs");
  let badge: SVGCircleElement | null = null;
  one(body, "button").addEventListener("click", () =>
    svg.classList.toggle("active"),
  );
  one(body, ".badge").addEventListener("click", () => {
    if (badge != null) {
      badge.remove();
      badge = null;
      return;
    }
    badge = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    const attributes = {
      cx: "20",
      cy: "4",
      r: "3",
      fill: "url(#badge)",
      stroke: "none",
    };
    for (const [name, value] of Object.entries(attributes))
      badge.setAttribute(name, value);
    defs.before(badge);
  });
  return cleanup;
}
