export default function setup(root: HTMLElement): void {
  root.querySelector<HTMLElement>(".scripted")?.animate(
    [
      { transform: "translateY(0px)", opacity: 1 },
      { transform: "translateY(40px)", opacity: 0.4, offset: 0.7 },
      { transform: "translateY(60px) rotate(10deg)", opacity: 0.1 },
    ],
    { duration: 800, easing: "ease-out", fill: "both" },
  );
}
