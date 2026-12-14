import { HeadingNode, QuoteNode, registerRichText } from "@lexical/rich-text";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  createEditor,
  FORMAT_TEXT_COMMAND,
} from "lexical";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  const element = document.createElement("div");
  element.contentEditable = "true";
  root.append(element);
  const errors: Array<string> = [];
  const editor = createEditor({
    namespace: "corpus",
    nodes: [HeadingNode, QuoteNode],
    onError: (error) => errors.push(error.message),
    theme: { text: { bold: "bold" } },
  });
  editor.setRootElement(element);
  const unregister = registerRichText(editor);
  await new Promise<void>((resolve) => {
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        paragraph.append($createTextNode("Hello Lexical"));
        $getRoot().clear().append(paragraph);
        paragraph.select();
      },
      { onUpdate: resolve },
    );
  });
  probe.equal("dom text", element.textContent, "Hello Lexical");
  probe.equal("paragraphs", element.querySelectorAll("p").length, 1);
  await new Promise<void>((resolve) => {
    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if ($isTextNode(text)) text.select(0, 5);
      },
      { onUpdate: resolve },
    );
  });
  editor.dispatchCommand(FORMAT_TEXT_COMMAND, "bold");
  await probe.waitFor("bold", () => element.querySelector(".bold") != null);
  probe.equal(
    "bold text",
    element.querySelector(".bold")?.textContent,
    "Hello",
  );
  const state = editor.getEditorState().read(() => {
    const selection = $getSelection();
    return {
      text: $getRoot().getTextContent(),
      isRange: $isRangeSelection(selection),
    };
  });
  probe.equal("state", state, { text: "Hello Lexical", isRange: true });
  element.focus();
  await new Promise<void>((resolve) => {
    editor.update(() => $getRoot().selectEnd(), { onUpdate: resolve });
  });
  document.execCommand("insertText", false, "!");
  await probe.waitFor(
    "typed through the DOM",
    () =>
      editor.getEditorState().read(() => $getRoot().getTextContent()) ===
      "Hello Lexical!",
  );
  probe.equal("errors", errors, []);
  return {
    selector: "[data-lexical-editor]",
    text: " typed",
    verify: async (after) => {
      await after.waitFor("typed with the keyboard", () =>
        editor
          .getEditorState()
          .read(() => $getRoot().getTextContent())
          .endsWith(" typed"),
      );
      after.equal("errors after typing", errors, []);
      unregister();
      editor.setRootElement(null);
    },
  };
};

export default route;
