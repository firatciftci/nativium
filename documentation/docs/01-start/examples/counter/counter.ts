import "./counter.css";

const output = document.querySelector("output")!;

for (const button of document.querySelectorAll("button"))
  button.addEventListener("click", () => {
    output.value = String(Number(output.value) + Number(button.value));
  });
