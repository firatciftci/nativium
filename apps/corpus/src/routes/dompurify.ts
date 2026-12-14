import DOMPurify from "dompurify";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  probe.equal("supported", DOMPurify.isSupported, true);
  const removed: Array<string> = [];
  DOMPurify.addHook("uponSanitizeElement", (node, data) => {
    if (data.tagName === "script") removed.push(node.nodeName.toLowerCase());
  });
  const dirty = `<p id="x" onclick="alert(1)">Hi <b>there</b><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">link</a><script>alert(4)</script><svg><g onload="alert(5)"><circle r="2"></circle></g></svg><style>p{color:red}</style><math><mi>x</mi></math></p>`;
  const clean = DOMPurify.sanitize(dirty);
  probe.observe("clean", clean);
  probe.ok("no handlers", !/onclick|onerror|onload/.test(clean), clean);
  probe.ok("no script", !clean.includes("<script"), clean);
  probe.ok("no javascript url", !clean.includes("javascript:"), clean);
  probe.ok(
    "kept markup",
    clean.includes("<b>there</b>") && clean.includes("<circle"),
    clean,
  );
  probe.equal("hook saw script", removed, ["script"]);
  DOMPurify.removeAllHooks();
  const fragment = DOMPurify.sanitize("<em>a</em><iframe src=x></iframe>", {
    RETURN_DOM_FRAGMENT: true,
  });
  if (fragment != null) root.append(fragment);
  probe.equal("fragment", root.getHTML(), "<em>a</em>");
  probe.equal(
    "allowed tags",
    DOMPurify.sanitize("<p><b>b</b><i>i</i></p>", { ALLOWED_TAGS: ["b"] }),
    "<b>b</b>i",
  );
  const mxss = DOMPurify.sanitize(
    '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>">',
  );
  probe.observe("mxss", mxss);
  probe.ok("mxss neutralized", !mxss.includes("onerror"), mxss);
};

export default route;
