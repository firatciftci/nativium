import { start } from "computed-lib";

start((answer) => {
  document.title = String(answer);
});
