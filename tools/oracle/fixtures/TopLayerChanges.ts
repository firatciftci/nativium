export default function setup(root: HTMLElement): void {
  const find = <T extends HTMLElement>(selector: string): T => {
    const found = root.querySelector<T>(selector);
    if (found == null) throw new Error(`the fixture has no ${selector}`);
    return found;
  };
  const popover = (name: string): HTMLElement => find(`.${name} [popover]`);
  const names = ["own", "parent", "appended", "attribute", "kept"];
  const shown = names.map((name) => popover(name));
  for (const element of shown) element.showPopover();
  const modal = find<HTMLDialogElement>(".modal > dialog");
  const unseen = find<HTMLDialogElement>(".unseen > dialog");
  unseen.showModal();
  modal.showModal();
  root.getBoundingClientRect();
  popover("own").style.display = "none";
  find(".parent").hidden = true;
  find(".unseen").hidden = true;
  popover("attribute").removeAttribute("popover");
  const target = find(".target");
  target.moveBefore(popover("kept"), null);
  target.append(popover("appended"), unseen, modal);
}
