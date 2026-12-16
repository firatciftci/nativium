import "./first.css";
import "./second.css";

const before = getComputedStyle(document.querySelector(".second")).marginLeft;
const sheet = [...document.styleSheets].at(-1);
sheet.insertRule(".second { margin-left: 7px; }", sheet.cssRules.length);
Reflect.set(globalThis, "edited", [
  before,
  getComputedStyle(document.querySelector(".second")).marginLeft,
]);
Reflect.set(globalThis, "ready", true);
