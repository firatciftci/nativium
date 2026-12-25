import { mount, one, show } from "./mount.ts";

export default function Frames(body: HTMLElement): () => void {
  const cleanup = mount(
    body,
    [
      '<iframe class="remote" title="Widget" src="https://frames.example/widget?id=1" sandbox="allow-scripts allow-same-origin allow-popups" allow="fullscreen" referrerpolicy="no-referrer"></iframe>',
      '<iframe class="local" title="Local" srcdoc="<p>hi</p>"></iframe>',
      '<p class="loads">0</p>',
      '<button class="next">next</button>',
      '<button class="hide">hide</button>',
      '<div class="spacer"></div>',
      '<iframe class="lazy" title="Lazy" loading="lazy" src="https://frames.example/lazy"></iframe>',
    ],
    ".spacer { height: 9000px; }",
  );
  const remote = one<HTMLIFrameElement>(body, ".remote");
  let id = 1;
  let loads = 0;
  remote.addEventListener("load", () => {
    loads++;
    show(one(body, ".loads"), loads);
  });
  one(body, ".next").addEventListener("click", () => {
    id++;
    remote.src = `https://frames.example/widget?id=${id}`;
  });
  one(body, ".hide").addEventListener("click", () => remote.remove());
  return cleanup;
}
