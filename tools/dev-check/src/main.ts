import { message } from "./message.ts";

function show(text: string): void {
  const element = document.querySelector("#message");
  if (element != null) element.textContent = text;
}

show(message);

if (import.meta.hot != null)
  import.meta.hot.accept("./message.ts", (next) => {
    if (next != null) show(String(next.message));
  });
