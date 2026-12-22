import "@nativium/ui/elements.css";
import "@nativium/ui/baseline.css";
import "./app.css";
import "./held-file.ts";

const start = new URLSearchParams(location.search).has("draw")
  ? import("./draw.ts")
  : import("./app.ts");
void start.then(({ default: app }) => app(document.body));
