import { mount, one, show } from "./mount.ts";

const CSS = `
  p, button { margin: 0; font-size: 10px; line-height: 10px; }
  .painted::selection { background-color: rgb(255, 0, 0); }
  .none { user-select: none; }
  .tall { line-height: 30px; }
  .styled::selection { color: rgb(255, 255, 255); background-color: rgb(0, 0, 255); }
  .tinted { color: rgb(0, 128, 0); color-scheme: light dark; }
  .scroller { height: 10px; overflow: hidden; }
  .scroller p { margin-top: 5px; }
`;

export default function TextSelection(body: HTMLElement): () => void {
  const cleanup = mount(
    body,
    [
      '<p class="plain">alpha beta gamma</p>',
      '<p class="painted">red text</p>',
      '<p class="none">no touch</p>',
      '<p class="menu">own menu</p>',
      '<div class="scroller"><p>hidden words here</p></div>',
      '<button class="counter">clicks 0</button>',
      '<input value="field">',
      '<p class="cjk">中华人民共和国成立了</p>',
      '<p class="styled">white on blue</p>',
      '<p class="tinted">tinted</p>',
      '<p><a href="#here">a link</a></p>',
      '<p class="tall">tall line</p>',
    ],
    CSS,
  );
  one(body, ".menu").addEventListener("contextmenu", (event) =>
    event.preventDefault(),
  );
  const counter = one(body, ".counter");
  let clicks = 0;
  counter.addEventListener("click", () => {
    clicks++;
    show(counter, `clicks ${clicks}`);
  });
  return cleanup;
}
