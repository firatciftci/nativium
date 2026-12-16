import { mount, one, show } from "./mount.ts";

const CSS = `
  .scroller { height: 200px; overflow: auto; transform: translateX(0); }
  .tall { height: 1000px; padding-top: 600px; }
  .modal { width: 200px; height: 100px; padding: 0; }
  .spacer { height: 2000px; }
`;

export default function TopLayer(body: HTMLElement): () => void {
  const cleanup = mount(
    body,
    [
      '<button class="outside">Outside</button>',
      '<p class="outside-taps">0</p>',
      '<div class="scroller"><div class="tall"><dialog class="modal" closedby="any"><button class="inside">Inside</button></dialog></div></div>',
      '<div class="spacer"></div>',
    ],
    CSS,
  );
  let outsideTaps = 0;
  one(body, ".outside").addEventListener("click", () => {
    outsideTaps++;
    show(one(body, ".outside-taps"), outsideTaps);
  });
  return cleanup;
}
