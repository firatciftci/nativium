import "./daylight.css";

const time = document.querySelector("time")!;
const slider = document.querySelector("input")!;

function show(hour: number): void {
  const clock = [Math.floor(hour), (hour % 1) * 60];
  time.textContent = clock
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  slider.valueAsNumber = hour;
  document.body.style.setProperty("--hour", String(hour));
}

slider.addEventListener("input", () => show(slider.valueAsNumber));
document.addEventListener("click", ({ target }) => {
  if (target instanceof HTMLButtonElement) show(Number(target.value));
});
show(6.5);
