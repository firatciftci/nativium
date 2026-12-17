(async () => {
  const out = {};
  const keys = (type) => Object.getOwnPropertyNames(type.prototype).sort();
  out.keys = [
    keys(AnimationEffect),
    keys(KeyframeEffect),
    Object.hasOwn(Animation.prototype, "overallProgress"),
  ];
  const element = document.createElement("div");
  document.body.append(element);
  const frames = [{ opacity: 0 }, { opacity: 1 }];
  out.progress = [
    new Animation().overallProgress,
    new Animation(new KeyframeEffect(element, frames, 1000)).overallProgress,
  ];
  const at = (timing, times) => {
    const animation = element.animate(frames, timing);
    animation.pause();
    const values = times.map((time) => {
      animation.currentTime = time;
      return animation.overallProgress;
    });
    animation.cancel();
    return values;
  };
  out.progress.push(
    at(
      { duration: 1000, delay: 100, iterations: 2, endDelay: 50 },
      [0, 500, 1000, 2150, 3000, -100],
    ),
    at({ duration: 0 }, [0, -10, 10]),
    at({ duration: 1000, iterations: Infinity }, [0, 500]),
    at({ duration: 1000, endDelay: -2000 }, [0, 500]),
  );
  const effect = new KeyframeEffect(element, frames, {
    duration: 1000,
    delay: 5,
  });
  out.timing = [
    AnimationEffect.prototype.getComputedTiming.call(effect),
    AnimationEffect.prototype.getTiming.call(effect),
  ];
  effect.updateTiming({ duration: 2000, easing: "ease-in" });
  out.timing.push(effect.getTiming(), effect.getComputedTiming());
  try {
    effect.updateTiming({ duration: -1 });
  } catch (error) {
    out.timing.push([error.name, error.message]);
  }
  try {
    AnimationEffect.prototype.getTiming.call({});
  } catch (error) {
    out.timing.push([error.name, error.message]);
  }
  element.remove();
  return out;
})();
