import names, { third } from "./names.module.css";
import "./first.css";
import "./second.css";

document.querySelector("#third").className = third;
document.querySelector("#dash").className = names["with-dash"];

const before = getComputedStyle(document.querySelector(".second")).marginLeft;
const sheet = [...document.styleSheets].at(-1);
sheet.insertRule(".second { margin-left: 7px; }", sheet.cssRules.length);
Reflect.set(globalThis, "edited", [
  before,
  getComputedStyle(document.querySelector(".second")).marginLeft,
]);
Reflect.set(globalThis, "ready", true);
