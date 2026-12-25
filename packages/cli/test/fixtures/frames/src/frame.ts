export function frame(): HTMLIFrameElement {
  const element = document.createElement("iframe");
  element.srcdoc = "<p>framed</p>";
  return element;
}
