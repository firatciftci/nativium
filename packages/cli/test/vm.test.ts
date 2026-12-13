import { testOnVm } from "./frameworks/vm.ts";

for (const name of ["counter", "todo", "feed", "notes", "kit"])
  testOnVm(`apps/${name}`);
