import type { MountedView, ViewProps } from "@nativium/core/native";
import type { Gauge } from "./gauge.native.ts";

export default function mount(
  element: HTMLElement,
  props: ViewProps<Gauge>,
): MountedView<Gauge> {
  const meter = document.createElement("meter");
  meter.max = 100;
  element.append(meter);
  const update = ({ level, caption }: ViewProps<Gauge>): void => {
    meter.value = level;
    meter.ariaLabel = caption ?? null;
  };
  update(props);
  return {
    methods: { nudge: () => {}, measure: async () => meter.value },
    update,
    close: () => {
      meter.remove();
    },
  };
}
