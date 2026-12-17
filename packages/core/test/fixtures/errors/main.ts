import { fail } from "./fail.ts";

document.body.innerHTML = `<p>errors</p>`;
setTimeout(() => {
  fail("boom");
}, 0);
