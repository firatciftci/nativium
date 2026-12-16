import { mount, one } from "./mount.ts";

const CSS = `
  td { border: 3px solid; }
  .collapsed { border-collapse: collapse; }
`;

export default function TableEdit(body: HTMLElement): () => void {
  const cleanup = mount(
    body,
    [
      '<table><caption>Short</caption><tbody><tr><td>One</td><td class="wide">Short</td></tr><tr><td>Two</td><td class="wide">Short</td></tr><tr><td colspan="1">Span</td><td>Tail</td></tr></tbody></table>',
      '<button class="edit">Edit</button>',
    ],
    CSS,
  );
  one(body, ".edit").addEventListener("click", () => {
    const note = "A much longer note";
    const last = one(body, "tbody > tr:last-child");
    last.insertAdjacentHTML(
      "beforebegin",
      `<tr><td>Three</td><td class="wide">${note}</td></tr>`,
    );
    one(last, "td").setAttribute("colspan", "2");
    one(body, "table").className = "collapsed";
    one(body, "caption").textContent = note;
    for (const cell of body.querySelectorAll(".wide")) cell.textContent = note;
  });
  return cleanup;
}
