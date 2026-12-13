import { parentPort } from "node:worker_threads";
import { workerRuntime } from "./script-build.ts";

parentPort?.postMessage(await workerRuntime());
