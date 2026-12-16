(async () => {
  const attempt = (f) => {
    try {
      const v = f();
      return v === undefined ? "undefined" : v;
    } catch (e) {
      return [e.name, e.message];
    }
  };
  const show = (ranges) =>
    Array.isArray(ranges)
      ? ranges.map((r) => [
          Object.prototype.toString.call(r),
          r.startContainer.nodeName,
          r.startOffset,
          r.endContainer.nodeName,
          r.endOffset,
          r.collapsed,
        ])
      : ranges;
  const host = document.createElement("div");
  document.body.append(host);
  host.innerHTML = "<p>outer</p>";
  const shadowHost = document.createElement("span");
  host.append(shadowHost);
  const root = shadowHost.attachShadow({ mode: "open" });
  root.innerHTML = "<b>inner text</b>";
  const closed = document.createElement("section");
  host.append(closed);
  const closedRoot = closed.attachShadow({ mode: "closed" });
  closedRoot.innerHTML = "<u>hidden</u>";
  const sel = getSelection();
  const out = { length: Selection.prototype.getComposedRanges.length };
  sel.removeAllRanges();
  out.empty = [
    show(sel.getComposedRanges()),
    sel.getComposedRanges() === sel.getComposedRanges(),
  ];
  sel.setBaseAndExtent(
    host.firstChild.firstChild,
    1,
    host.firstChild.firstChild,
    3,
  );
  out.light = show(sel.getComposedRanges());
  sel.setBaseAndExtent(
    root.firstChild.firstChild,
    1,
    root.firstChild.firstChild,
    4,
  );
  out.shadow = [
    show(sel.getComposedRanges()),
    show(sel.getComposedRanges({ shadowRoots: [root] })),
    show(sel.getComposedRanges(root)),
    attempt(() => show(sel.getComposedRanges({ shadowRoots: [5] }))),
    attempt(() => show(sel.getComposedRanges(5))),
    show(sel.getComposedRanges({})),
    show(sel.getComposedRanges(undefined)),
  ];
  sel.setBaseAndExtent(
    host.firstChild.firstChild,
    1,
    root.firstChild.firstChild,
    4,
  );
  out.cross = [
    show(sel.getComposedRanges()),
    show(sel.getComposedRanges({ shadowRoots: [root] })),
    sel.rangeCount,
    sel.rangeCount
      ? [
          sel.getRangeAt(0).startContainer.textContent,
          sel.getRangeAt(0).startOffset,
          sel.getRangeAt(0).endContainer.textContent,
          sel.getRangeAt(0).collapsed,
          sel.anchorNode.textContent,
          sel.anchorOffset,
          sel.focusNode.textContent,
          sel.focusOffset,
        ]
      : null,
  ];
  sel.setBaseAndExtent(
    root.firstChild.firstChild,
    4,
    host.firstChild.firstChild,
    1,
  );
  out.backward = [
    show(sel.getComposedRanges()),
    show(sel.getComposedRanges({ shadowRoots: new Set([root]) })),
    sel.direction,
  ];
  sel.setBaseAndExtent(
    root.firstChild.firstChild,
    2,
    closedRoot.firstChild.firstChild,
    1,
  );
  out.twoRoots = [
    show(sel.getComposedRanges()),
    show(sel.getComposedRanges({ shadowRoots: [closedRoot] })),
    show(sel.getComposedRanges({ shadowRoots: [root, closedRoot] })),
  ];
  sel.collapse(host, 0);
  out.collapsed = show(sel.getComposedRanges({ shadowRoots: [root] }));
  sel.setBaseAndExtent(
    closedRoot.firstChild.firstChild,
    2,
    closedRoot.firstChild.firstChild,
    5,
  );
  out.closed = [
    show(sel.getComposedRanges()),
    show(sel.getComposedRanges({ shadowRoots: [closedRoot] })),
  ];
  sel.removeAllRanges();
  host.remove();
  return out;
})();
