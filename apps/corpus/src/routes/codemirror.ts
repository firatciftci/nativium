import { javascript } from "@codemirror/lang-javascript";
import { basicSetup, EditorView } from "codemirror";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  const changes: Array<string> = [];
  const view = new EditorView({
    doc: "function add(a, b) {\n  return a + b;\n}\n",
    extensions: [
      basicSetup,
      javascript(),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) changes.push(update.state.doc.toString());
      }),
    ],
    parent: root,
  });
  probe.equal("lines", view.dom.querySelectorAll(".cm-line").length, 4);
  probe.equal(
    "gutter",
    view.dom.querySelectorAll(".cm-lineNumbers .cm-gutterElement").length > 3,
    true,
  );
  await probe.waitFor("highlighted", () => {
    const keyword = [...view.dom.querySelectorAll(".cm-line span")].find(
      (span) => span.textContent === "function",
    );
    return (
      keyword != null &&
      getComputedStyle(keyword).color !==
        getComputedStyle(view.contentDOM).color
    );
  });
  view.dispatch({ changes: { from: 0, insert: "// sum\n" } });
  probe.equal("dispatch", view.state.doc.line(1).text, "// sum");
  probe.equal("update listener", changes.length, 1);
  const coords = view.coordsAtPos(view.state.doc.line(2).from);
  probe.ok("coordsAtPos", coords != null && coords.bottom > coords.top, coords);
  if (coords != null) {
    const position = view.posAtCoords({
      x: coords.left + 1,
      y: (coords.top + coords.bottom) / 2,
    });
    probe.equal("posAtCoords", position, view.state.doc.line(2).from);
  }
  view.dispatch({ selection: { anchor: 0, head: 6 } });
  const selection = view.state.selection.main;
  probe.equal("selection", [selection.from, selection.to], [0, 6]);
  view.focus();
  probe.equal("focused", view.hasFocus, true);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  return {
    selector: ".cm-content",
    text: "let typed = 1",
    verify: async (after) => {
      await after.waitFor("typed with the keyboard", () =>
        view.state.doc.toString().endsWith("let typed = 1"),
      );
      after.equal(
        "typed line",
        view.state.doc.line(view.state.doc.lines).text,
        "let typed = 1",
      );
      view.destroy();
    },
  };
};

export default route;
