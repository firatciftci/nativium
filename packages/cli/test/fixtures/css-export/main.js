import "styled-export/css";

const styled = document.querySelector(".styled");
styled.title = JSON.stringify([
  getComputedStyle(styled).color,
  getComputedStyle(styled).marginLeft,
]);
Reflect.set(globalThis, "ready", true);
