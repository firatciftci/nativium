export default function setup(root: HTMLElement): void {
  const first = root.querySelector<HTMLElement>(".b1") ?? undefined;
  const second = root.querySelector<HTMLElement>(".b2") ?? undefined;
  const show = (name: string, source?: HTMLElement): void =>
    root
      .querySelector<HTMLElement>(name)
      ?.showPopover(source == null ? undefined : { source });
  show(".p1", first);
  show(".p2", second);
  show(".p3");
  show(".p4", first);
  for (const name of [".b3", ".b4"])
    root.querySelector<HTMLButtonElement>(name)?.click();
  root.querySelector("dialog")?.showModal();
}
