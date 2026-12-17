import { mount, one, show } from "./mount.ts";

export default function Dialogs(body: HTMLElement): () => void {
  const cleanup = mount(body, [
    '<button class="opener">Open</button>',
    '<button class="outside">Outside</button>',
    '<p class="closes">0</p>',
    '<p class="outside-taps">0</p>',
    '<dialog><input class="field" autofocus> <button class="close">Close</button></dialog>',
    '<button class="menu-button" popovertarget="menu">Menu</button>',
    '<div id="menu" popover><button class="item">Item</button></div>',
  ]);
  const dialog = one<HTMLDialogElement>(body, "dialog");
  let closes = 0;
  let outsideTaps = 0;
  one(body, ".opener").addEventListener("click", () => dialog.showModal());
  one(body, ".outside").addEventListener("click", () => {
    outsideTaps++;
    show(one(body, ".outside-taps"), outsideTaps);
  });
  dialog.addEventListener("close", () => {
    closes++;
    show(one(body, ".closes"), closes);
  });
  one(body, ".close").addEventListener("click", () => dialog.close("done"));
  return cleanup;
}
