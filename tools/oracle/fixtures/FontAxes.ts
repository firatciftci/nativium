export default function setup(root: HTMLElement): void {
  const [axes, unmatched] = [
    ...root.querySelectorAll<HTMLElement>(":scope > div"),
  ].slice(-2);
  axes?.animate(
    [
      { fontVariationSettings: "'wght' 100, 'wdth' 50", fontStretch: "50%" },
      { fontVariationSettings: "'wdth' 150, 'wght' 900", fontStretch: "150%" },
    ],
    { duration: 1000, fill: "both" },
  );
  unmatched?.animate(
    [
      { fontVariationSettings: "'wght' 100" },
      { fontVariationSettings: "'wdth' 150" },
    ],
    { duration: 1000, fill: "both" },
  );
}
