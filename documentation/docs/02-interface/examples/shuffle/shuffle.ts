import "./shuffle.css";

const list = document.querySelector("ul")!;
const tiles: Array<HTMLLIElement> = [];

for (let index = 0; index < 15; index++) {
  const tile = document.createElement("li");
  tile.style.setProperty("--mix", `${(index / 14) * 100}%`);
  tile.style.viewTransitionName = `tile-${index}`;
  tiles.push(tile);
}
list.append(...tiles);

document.querySelector("button")!.addEventListener("click", () => {
  document.startViewTransition(() => {
    list.append(...tiles.toSorted(() => Math.random() - 0.5));
  });
});
