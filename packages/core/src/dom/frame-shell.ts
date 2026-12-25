import RELAY from "./frame-relay.js?web-view";
import { ERRORS, VIEWS } from "./frame-wire.ts";

function escapeAttribute(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
}

export function shell(
  attributes: Array<[string, string]>,
  key: string,
  origin: string,
  policies: Array<string>,
): string {
  const config = escapeAttribute(
    JSON.stringify({
      attributes,
      key,
      origin,
      policies,
      views: VIEWS,
      errors: ERRORS,
    }),
  );
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}iframe{display:block;box-sizing:border-box;border:0;width:100%;height:100%}</style></head><body><script data-config="${config}">${RELAY}</script></body></html>`;
}
