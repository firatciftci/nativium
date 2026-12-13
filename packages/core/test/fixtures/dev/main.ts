import { mount } from "svelte";
import App from "./App.svelte";
import "./workers.ts";

mount(App, { target: document.body });
