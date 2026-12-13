import "@nativium/ui/elements.css";
import { mount } from "svelte";
import Draw from "./Draw.svelte";
import Lab from "./Lab.svelte";
import "./app.css";

mount(new URLSearchParams(location.search).has("draw") ? Draw : Lab, {
  target: document.body,
});
