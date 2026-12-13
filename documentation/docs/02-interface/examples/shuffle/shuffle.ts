import "./shuffle.css";

const list = document.querySelector("ul")!;
const tiles: Array<HTMLLIElement> = [];

for (let index = 0; index < 15; index++) {
  const tile = document.createElement("li");
  tile.style.setProperty("--mix", `${(index / 14) * 100}%`);
  tiles.push(tile);
}
list.append(...tiles);

document.querySelector("button")!.addEventListener("click", () => {
  const before = tiles.map((tile) => tile.getBoundingClientRect());
  list.append(...tiles.toSorted(() => Math.random() - 0.5));
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const [index, tile] of tiles.entries()) {
    const from = before[index]!;
    const to = tile.getBoundingClientRect();
    tile.animate(
      {
        transform: [
          `translate(${from.x - to.x}px, ${from.y - to.y}px)`,
          "none",
        ],
      },
      { duration: 600, easing: "cubic-bezier(0.3, 1.2, 0.4, 1)" },
    );
  }
});
