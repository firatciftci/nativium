import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import { internals, nodeIdOf } from "#headless-internals";
import TableEdit from "./fixtures/TableEdit.svelte";
import TableEdited from "./fixtures/TableEdited.svelte";

type App = ReturnType<typeof render>;

function geometry(app: App): Array<string> {
  const out: Array<string> = [];
  for (const element of app.elements()) {
    const { x, y, width, height } = app.rect(element);
    out.push(`${element.localName} ${x} ${y} ${width} ${height}`);
  }
  return out;
}

it("relays out a table after rows, spans, borders, and text change", async () => {
  const edited = render(TableEdited);
  const expected = geometry(edited);
  await edited.destroy();
  const app = render(TableEdit);
  const before = geometry(app);
  app.tap(app.find((element) => element.localName === "button"));
  expect(geometry(app)).toEqual(expected);
  expect(before).not.toEqual(expected);
  await app.destroy();
});

it("hit tests the table through border spacing and cells", async () => {
  const app = render(TableEdited);
  const cell = app.find((element) => element.localName === "td");
  const { x, y, width, height } = app.rect(cell);
  expect(internals(app).core.hitTest(x + width / 2, y + height / 2)).toBe(
    nodeIdOf(cell),
  );
  const row = app.find((element) => element.localName === "tr");
  const area = app.rect(row);
  expect(
    internals(app).core.hitTest(area.x + area.width - 1, area.y + 1),
  ).not.toBe(nodeIdOf(row));
  await app.destroy();
});
