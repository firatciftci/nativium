const ORIGIN = /^[a-z][\w+.-]*:\/\/[^/?#]*/iu;
const SCHEME = /^[a-z][\w+.-]*:/iu;

export function moduleURLs(
  base: string,
  url: string,
  maps: string,
): { url: string; map: string } {
  const origin = ORIGIN.exec(base)?.[0] ?? "";
  return {
    url: SCHEME.test(url)
      ? url
      : `${origin}${url.startsWith("/") ? "" : "/"}${url}`,
    map: `${origin}${maps}?url=${encodeURIComponent(url)}`,
  };
}
