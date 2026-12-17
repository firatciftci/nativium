import { afterAll, describe, expect, it } from "vitest";
import { ORACLE_TIMEOUT, renderFixture, startOracle } from "./harness.ts";

const FIXTURE = "BackdropStyles";

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

function probe(): Array<string> {
  const out: Array<string> = [];
  const read = (label: string, element: Element): void => {
    const computed = getComputedStyle(element, "::backdrop");
    out.push(
      `${label}: ${["background-color", "display", "position", "top", "pointer-events"].map((name) => computed.getPropertyValue(name)).join(" ")}`,
    );
  };
  const closed = document.querySelector("dialog.closed");
  const plain = document.querySelector(".plain");
  if (plain == null || !(closed instanceof HTMLDialogElement)) return out;
  read("closed dialog", closed);
  const marked = document.querySelector("dialog.marked");
  if (marked != null) read("dialog open from markup", marked);
  closed.setAttribute("open", "");
  read("dialog opened by its attribute", closed);
  closed.removeAttribute("open");
  read("plain div with an author rule", plain);
  closed.show();
  read("non-modal dialog", closed);
  closed.close();
  closed.showModal();
  read("modal dialog", closed);
  closed.close();
  read("closed after modal", closed);
  const popover = document.createElement("div");
  popover.popover = "manual";
  document.body.append(popover);
  read("hidden popover", popover);
  popover.showPopover();
  read("open popover", popover);
  popover.hidePopover();
  popover.remove();
  return out;
}

async function chromium(): Promise<Array<string>> {
  await oracle.open(FIXTURE);
  return page.evaluate(`(${probe.toString()})()`);
}

async function headless(): Promise<Array<string>> {
  const app = await renderFixture(FIXTURE, { viewport: oracle.viewport });
  app.settle();
  const result = probe();
  await app.destroy();
  return result;
}

describe("::backdrop", () => {
  it(
    "computes only for elements in the top layer, as Chromium does",
    async () => {
      const expected = await chromium();
      expect(expected).toHaveLength(9);
      expect(await headless()).toEqual(expected);
    },
    ORACLE_TIMEOUT,
  );
});
