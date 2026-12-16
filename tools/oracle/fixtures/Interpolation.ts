const frames: Array<Keyframe> = [
  {
    transform: "translateX(20px) rotate(10deg)",
    opacity: 0.2,
    filter: "blur(3px)",
    boxShadow: "2px 2px 4px blue",
    scale: "1.5",
  },
  {
    transform: "translateX(40px) rotate(20deg)",
    opacity: 0.4,
    filter: "blur(5px)",
    boxShadow: "4px 4px 6px blue",
    scale: "3",
  },
];

function accumulate(element: HTMLElement): void {
  element.animate(frames, {
    duration: 1000,
    fill: "both",
    composite: "accumulate",
  });
}

function mixed(element: HTMLElement): void {
  element.animate(
    [
      { transform: "scale(2)", composite: "accumulate" },
      { transform: "scale(3)" },
    ],
    { duration: 1000, fill: "both" },
  );
}

export default function setup(root: HTMLElement): void {
  const [accumulated, mixedUp] =
    root.querySelectorAll<HTMLElement>(".under:not(.add)");
  if (accumulated != null) accumulate(accumulated);
  if (mixedUp != null) mixed(mixedUp);
}
