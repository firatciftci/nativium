import { hasWpt, WPT_ROOT, wptCases } from "#core-test/wasm-wpt";
import { InfraError } from "./infra.ts";

export const WASM_FILES = 64;

export function wasmFiles(): Array<string> {
  if (!hasWpt())
    throw new InfraError(
      `no WPT checkout in ${WPT_ROOT}, so none of its ${WASM_FILES} files can run: run pnpm wasm:wpt on this worker`,
    );
  return wptCases();
}

export function judgeWasmFiles(
  ran: Array<string>,
  mismatches: Array<string>,
): { failures: number; lines: Array<string> } {
  const isWhole = ran.length === WASM_FILES;
  return {
    failures: mismatches.length + (isWhole ? 0 : 1),
    lines: [
      `wpt ${ran.length - mismatches.length}/${WASM_FILES} match Chromium, ${ran.length} of ${WASM_FILES} files ran${isWhole ? "" : " FAILED"}`,
      ...mismatches.map((line) => `  ${line}`),
    ],
  };
}
