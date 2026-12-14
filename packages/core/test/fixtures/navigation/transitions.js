(() => {
  const step = Number(sessionStorage.getItem("step") ?? "0") + 1;
  sessionStorage.setItem("step", String(step));
  const events = [];
  const save = () => {
    sessionStorage.setItem(`events${step}`, JSON.stringify(events));
  };
  const path = (url) => (url == null ? null : new URL(url).pathname);
  const style = document.createElement("style");
  const types = step === 1 ? "slide up" : "fade";
  style.textContent = `${step === 3 ? "" : `@view-transition { navigation: auto; types: ${types}; }`}
    #vt-box { position: absolute; left: ${step * 30}px; top: ${step * 40}px; width: ${step * 20}px; height: 10px; background: rgb(0 0 200); view-transition-name: box; }`;
  document.head.append(style);
  const box = document.createElement("div");
  box.id = "vt-box";
  document.body.append(box);
  addEventListener("pageswap", (event) => {
    const transition = event.viewTransition;
    events.push(
      `pageswap ${transition != null} ${transition == null ? "" : [...transition.types].join("|")} ${event.activation?.navigationType} ${path(event.activation?.from?.url)} ${path(event.activation?.entry.url)}`,
    );
    save();
  });
  addEventListener("pagehide", () => {
    events.push("pagehide");
    save();
  });
  addEventListener("pagereveal", (event) => {
    setTimeout(() => {
      if (step === 1) location.href = "/b";
      else if (step === 2) location.href = "/c";
    }, 100);
    const transition = event.viewTransition;
    events.push(
      `pagereveal ${transition != null} ${transition == null ? "" : [...transition.types].join("|")} ${document.activeViewTransition === transition}`,
    );
    save();
    if (transition == null) return;
    void transition.updateCallbackDone.then(() => {
      events.push("updated");
      save();
    });
    void transition.ready.then(() => {
      const animations = document
        .getAnimations()
        .filter((animation) =>
          animation.effect?.pseudoElement?.startsWith("::view-transition"),
        );
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = 0;
      }
      const group = getComputedStyle(
        document.documentElement,
        "::view-transition-group(box)",
      );
      events.push(
        `ready ${group.transform} ${group.width} ${group.height}`,
        animations
          .map(
            (animation) =>
              `${animation.animationName} ${animation.effect.pseudoElement}`,
          )
          .toSorted()
          .join(", "),
      );
      for (const animation of animations) animation.finish();
      save();
    });
    void transition.finished.then(() => {
      events.push(`finished ${document.activeViewTransition}`);
      save();
    });
  });
})();
