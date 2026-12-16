import { settings } from "./worker-host.ts";
import "./worker-intl.ts";
import { installWorkerScope } from "./worker-scope.ts";
import { installWorkletScope } from "./worklet-scope.ts";

if ("worklet" in settings) installWorkletScope();
else installWorkerScope();
