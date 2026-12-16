import { settings } from "./worker-host.ts";
import "./worker-intl.ts";

if ("worklet" in settings) void import("./worklet-scope.ts");
else void import("./worker-scope.ts");
