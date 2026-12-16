import type { MountedView, ViewProps } from "@nativium/core/native";
import type { Slider } from "./slider.native.ts";

export default function mount(
  element: HTMLElement,
  initial: ViewProps<Slider>,
): MountedView<Slider> {
  let props = initial;
  const input = document.createElement("input");
  input.type = "range";
  input.style.width = "100%";
  input.style.margin = "0";
  const update = (next: ViewProps<Slider>): void => {
    props = next;
    input.min = String(next.min);
    input.max = String(next.max);
    input.step = String(next.step);
    input.value = String(next.value);
    input.ariaLabel = next.label;
  };
  update(props);
  input.addEventListener("input", () =>
    props.onchange?.({ value: input.valueAsNumber }),
  );
  element.append(input);
  return {
    methods: { reset: () => props.onchange?.({ value: props.min }) },
    update,
    close: () => input.remove(),
  };
}
