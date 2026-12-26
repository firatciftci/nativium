import Files from "./files.native.ts";

function nameOf(requested: string, disposition: string, url: URL): string {
  const suggested = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(
    disposition,
  )?.[1];
  const segment =
    url.protocol === "data:" ? "" : (url.pathname.split("/").pop() ?? "");
  for (const candidate of [requested, suggested ?? "", segment]) {
    let name = candidate;
    try {
      name = decodeURIComponent(candidate);
    } catch {}
    name = name.replaceAll(/[/\\:]/g, "_").trim();
    if (name !== "" && name !== "." && name !== "..") return name;
  }
  return "download";
}

export function saveAnswer(
  bytes: ArrayBuffer,
  { headers }: Response,
  url: URL,
  requested = "",
): void {
  if (!Files.supported) return;
  const name = nameOf(requested, headers.get("content-disposition") ?? "", url);
  const type = headers.get("content-type") ?? "";
  Files.save(new File([bytes], name, { type }));
}
