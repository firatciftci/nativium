async (a, b) => {
  const out = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    out.push([
      e.target === document ? "document" : e.target.nodeName,
      e.effectiveDirective,
      e.blockedURI,
    ]);
  });
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = `media-src 'self'; child-src 'self'`;
  document.head.append(meta);
  const result = {};
  const video = document.createElement("video");
  const failed = new Promise((resolve) => {
    video.addEventListener("error", () =>
      resolve([video.error?.code, video.error?.message, video.networkState]),
    );
  });
  video.src = `${b}/clip.mp4`;
  document.body.append(video);
  result.video = await failed;
  video.remove();
  const frame = document.createElement("iframe");
  const loaded = new Promise((resolve) => {
    frame.addEventListener("load", () => resolve("load"));
    setTimeout(() => resolve("timeout"), 1000);
  });
  frame.src = `${b}/frame.html`;
  document.body.append(frame);
  result.frame = await loaded;
  frame.remove();
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { result, out };
};
