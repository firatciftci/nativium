import type { BarElement } from "chart.js";
import { Chart } from "chart.js/auto";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  const canvas = document.createElement("canvas");
  canvas.width = 300;
  canvas.height = 200;
  root.append(canvas);
  const clicks: Array<number> = [];
  const chart = new Chart(canvas, {
    type: "bar",
    data: {
      labels: ["Red", "Green", "Blue"],
      datasets: [
        {
          label: "Votes",
          data: [12, 19, 3],
          backgroundColor: ["#ff0000", "#00ff00", "#0000ff"],
        },
      ],
    },
    options: {
      responsive: false,
      animation: false,
      devicePixelRatio: 1,
      onClick: (_, elements) => {
        for (const element of elements) clicks.push(element.index);
      },
    },
  });
  probe.equal("size", [canvas.width, canvas.height], [300, 200]);
  const bars = chart.getDatasetMeta(0).data as Array<BarElement>;
  probe.equal("bars", bars.length, 3);
  const green = bars[1];
  if (green == null) return;
  const props = green.getProps(["x", "y", "base"], true) as {
    x: number;
    y: number;
    base: number;
  };
  const middle = (props.y + props.base) / 2;
  probe.color(
    "green bar",
    canvas,
    Math.round(props.x),
    Math.round(middle),
    [0, 255, 0],
  );
  probe.ok("ordered heights", (bars[0]?.y ?? 0) > props.y);
  const rect = canvas.getBoundingClientRect();
  canvas.dispatchEvent(
    new MouseEvent("click", {
      clientX: rect.left + props.x,
      clientY: rect.top + middle,
      bubbles: true,
    }),
  );
  await probe.waitFor("click on bar", () => clicks.length > 0);
  probe.equal("clicked index", clicks, [1]);
  chart.data.datasets[0]?.data.push(7);
  chart.data.labels?.push("Gray");
  chart.update();
  probe.equal("updated bars", chart.getDatasetMeta(0).data.length, 4);
  chart.destroy();
};

export default route;
