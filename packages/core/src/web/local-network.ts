import { nativeHost } from "#connection";
import { hasFamily, reportFamily } from "#native/linked";
import { sourceRequest, sourceState } from "#native/permissions";

const FAMILY = "local-network";
const HOST = [
  String.raw`(?:10|192\.168|169\.254|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(?:\.\d{1,3}){2,3}(?![\w.-])`,
  String.raw`\[?(?:fe[89ab][\da-f]|f[cd][\da-f]{2}):`,
  String.raw`[\w.-]+\.local(?![\w.-])`,
].join("|");
const URL_ON_LAN = new RegExp(String.raw`^\w+:\/\/(?:${HOST})`, "i");
const CANDIDATE_ON_LAN = new RegExp(
  String.raw`candidate:\S+ \d+ \S+ \d+ (?:${HOST})`,
  "i",
);

export function noteLocalURL(url: string, page: string | undefined): void {
  if (!URL_ON_LAN.test(url)) return;
  if (page != null && new URL(page).hostname === new URL(url).hostname) return;
  reportFamily(FAMILY);
}

export function explainLocalFailure(url: string): void {
  if (URL_ON_LAN.test(url) && !hasFamily(FAMILY))
    console.warn(
      `${url} is on the local network, and this app doesn't declare that it uses it; add "${FAMILY}" to capabilities.include in nativium()`,
    );
}

export function hasLocalCandidate(text: string): boolean {
  return CANDIDATE_ON_LAN.test(text);
}

export async function askForLocalNetwork(): Promise<void> {
  reportFamily(FAMILY);
  const host = nativeHost();
  if ((host?.profile ?? host?.platform) !== "android") return;
  try {
    if ((await sourceState(FAMILY, "prompt")) === "prompt")
      await sourceRequest(FAMILY, "prompt");
  } catch (error) {
    console.warn(`the local network question failed: ${String(error)}`);
  }
}
