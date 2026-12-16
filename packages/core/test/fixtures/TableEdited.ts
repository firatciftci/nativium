import { mount } from "./mount.ts";

const CSS = `
  td { border: 3px solid; }
  .collapsed { border-collapse: collapse; }
`;

const NOTE = "A much longer note";

export default function TableEdited(body: HTMLElement): () => void {
  return mount(
    body,
    [
      `<table class="collapsed"><caption>${NOTE}</caption><tbody><tr><td>One</td><td class="wide">${NOTE}</td></tr><tr><td>Two</td><td class="wide">${NOTE}</td></tr><tr><td>Three</td><td class="wide">${NOTE}</td></tr><tr><td colspan="2">Span</td><td>Tail</td></tr></tbody></table>`,
      '<button class="edit">Edit</button>',
    ],
    CSS,
  );
}
