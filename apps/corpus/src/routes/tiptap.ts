import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  const updates: Array<string> = [];
  const editor = new Editor({
    element: root,
    extensions: [StarterKit],
    content: "<p>Hello <strong>world</strong></p>",
    onUpdate: ({ editor: instance }) => updates.push(instance.getHTML()),
  });
  probe.equal("html", editor.getHTML(), "<p>Hello <strong>world</strong></p>");
  probe.equal(
    "contenteditable",
    root.querySelector(".ProseMirror")?.getAttribute("contenteditable"),
    "true",
  );
  editor.chain().focus("end").insertContent(" again").run();
  probe.equal("insert", editor.getText(), "Hello world again");
  editor.chain().selectAll().toggleItalic().run();
  probe.equal(
    "italic",
    root.querySelectorAll(".ProseMirror em").length > 0,
    true,
  );
  editor.commands.setContent("<h2>Title</h2><ul><li><p>one</p></li></ul>");
  probe.equal(
    "set content",
    root.querySelectorAll(".ProseMirror li").length,
    1,
  );
  editor.chain().focus("end").run();
  probe.equal("focused", editor.isFocused, true);
  document.execCommand("insertText", false, "!");
  await probe.waitFor("typed through the DOM", () =>
    editor.getText().endsWith("!"),
  );
  editor.commands.undo();
  probe.equal("undo", editor.getText().endsWith("!"), false);
  probe.ok("update events", updates.length >= 3, updates.length);
  probe.equal("json", editor.getJSON().content[0]?.type, "heading");
  editor.chain().focus("end").run();
  return {
    selector: ".ProseMirror",
    text: "typed",
    verify: async (after) => {
      await after.waitFor("typed with the keyboard", () =>
        editor.getText().endsWith("typed"),
      );
      editor.destroy();
    },
  };
};

export default route;
