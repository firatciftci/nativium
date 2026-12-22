import type { MountedView, ViewProps } from "@nativium/core/native";
import type { Meter } from "./meter.native.ts";

export default function mount(
  element: HTMLElement,
  initial: ViewProps<Meter>,
): MountedView<Meter> {
  let props = initial;
  const meter = document.createElement("meter");
  meter.min = 0;
  meter.max = 100;
  meter.style.width = "100%";
  const update = (next: ViewProps<Meter>): void => {
    props = next;
    meter.value = next.level;
    meter.ariaLabel = next.label ?? null;
  };
  update(props);
  element.append(meter);
  const ping = (): number => props.onpinged?.({ level: props.level }) ?? 0;
  return {
    methods: {
      ping,
      shade: ping,
      currentWidth: async () => meter.getBoundingClientRect().width,
    },
    update,
    close: () => meter.remove(),
  };
}
