import { mount, one } from "./mount.ts";

const CSS = `
  @property --tw-content { syntax: "*"; inherits: false; initial-value: ""; }
  .label::before { content: attr(data-label) ": "; }
  .wide::before { content: "Before"; display: block; height: 40px; }
  .tw::after { content: var(--tw-content); }
  .large::after { --tw-content: "!"; }
`;

export default function Generated(body: HTMLElement): () => void {
  const cleanup = mount(
    body,
    [
      '<ol class="list"><li>One</li><li>Two</li><li>Three</li></ol>',
      '<button class="add">Add</button>',
      '<button class="remove">Remove</button>',
      '<p class="label" data-label="First">Body</p>',
      '<button class="rename">Rename</button>',
      '<p class="wide">Wide</p>',
      '<details><summary>More</summary> <p class="secret">Secret</p></details>',
      '<button class="toggle">Toggle</button>',
      '<p class="tw">Tailwind</p>',
      '<button class="grow">Grow</button>',
    ],
    CSS,
  );
  const list = one(body, ".list");
  const details = one<HTMLDetailsElement>(body, "details");
  one(body, ".add").addEventListener("click", () => {
    const item = document.createElement("li");
    item.textContent = "Zero";
    list.prepend(item);
  });
  one(body, ".remove").addEventListener("click", () =>
    list.firstElementChild?.remove(),
  );
  one(body, ".rename").addEventListener(
    "click",
    () => (one(body, ".label").dataset.label = "Second"),
  );
  one(body, ".toggle").addEventListener("click", () => {
    details.open = !details.open;
  });
  one(body, ".grow").addEventListener("click", () =>
    one(body, ".tw").classList.add("large"),
  );
  return cleanup;
}
