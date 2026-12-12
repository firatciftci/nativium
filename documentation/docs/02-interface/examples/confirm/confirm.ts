import "./confirm.css";

const dialog = document.querySelector("dialog")!;
const list = document.querySelector("ul")!;

dialog.addEventListener("close", () => {
  if (dialog.returnValue === "delete") list.replaceChildren();
});
